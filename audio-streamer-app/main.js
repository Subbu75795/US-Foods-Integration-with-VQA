const { app, BrowserWindow, desktopCapturer, ipcMain, Menu, session } = require('electron');

// ── Custom Protocol Registration ─────────────────────────────────────────────
// Register 'audiostreamer://' so Windows routes audiostreamer://launch → this app.
// Must be called before app.whenReady().
if (process.defaultApp) {
  // Running via `electron .` in dev — register with the exe path + script path args
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('audiostreamer', process.execPath, [require('path').resolve(process.argv[1])]);
  }
} else {
  // Running as a packaged .exe — register with the exe path directly
  app.setAsDefaultProtocolClient('audiostreamer');
}
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');

let pythonBackendProcess = null;
let vqaBackendProcess = null;

function launchBackend(cmd, args, cwd) {
  const proc = spawn(cmd, args, { cwd, detached: false });
  const logFile = path.join(__dirname, 'backend_debug.log');
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });
  
  const logMsg = (msg) => {
    const ts = new Date().toISOString();
    logStream.write(`[${ts}] ${msg}\n`);
    console.log(`[Linguera Backend]: ${msg}`);
  };

  logMsg(`Starting backend with cmd: ${cmd} args: ${args.join(' ')} cwd: ${cwd}`);

  proc.on('error', (err) => {
    logMsg(`Failed to launch backend process: ${err.message}`);
  });
  
  proc.stdout?.on('data', (data) => logMsg(data.toString().trim()));
  proc.stderr?.on('data', (data) => logMsg(data.toString().trim()));
  
  proc.on('close', (code) => {
    logMsg(`Python backend exited with code ${code}`);
    logStream.end();
  });
  
  pythonBackendProcess = proc;
}

function startPythonBackend() {
  try {
    const isPackaged = app.isPackaged;
    
    if (isPackaged) {
      // Production: run the compiled .exe from the resources folder
      const backendExe = path.join(process.resourcesPath, 'api_server.exe');
      console.log('[Main] Starting production Python backend:', backendExe);
      launchBackend(backendExe, [], undefined);
      return;
    }
    
    // Development: run the optional python script only if linguera/backend exists
    const cwd = path.join(__dirname, '..', 'linguera', 'backend');
    const backendScript = path.join(cwd, 'api_server.py');
    const venvDir = path.join(cwd, 'venv');

    if (!fs.existsSync(backendScript)) {
      console.log('[Main] Optional Linguera backend not present; running VQA Audio Streamer standalone.');
      return;
    }
    
    // Use the python from the virtual environment
    const pythonCmd = process.platform === 'win32' 
      ? path.join(venvDir, 'Scripts', 'python.exe')
      : path.join(venvDir, 'bin', 'python');

    if (!fs.existsSync(pythonCmd)) {
      console.log('=========================================================');
      console.log('[Main] Python executable not found in virtual environment. Creating it now...');
      console.log('=========================================================');
      
      const globalPython = process.platform === 'win32' ? 'python' : 'python3';
      
      const venvProc = spawn(globalPython, ['-m', 'venv', 'venv'], { cwd });
      venvProc.on('error', (err) => console.error('[Main] Error creating venv:', err.message));
      venvProc.on('close', (code) => {
        if (code !== 0) {
          return console.error('[Main] Failed to create virtual environment.');
        }
        
        console.log('[Main] Virtual environment created. Installing dependencies...');
        const pipProc = spawn(pythonCmd, ['-m', 'pip', 'install', '-r', 'requirements.txt'], { cwd });
        
        pipProc.on('error', (err) => console.error('[Main] Error running pip:', err.message));
        pipProc.stdout?.on('data', d => process.stdout.write(d.toString()));
        pipProc.stderr?.on('data', d => process.stderr.write(d.toString()));
        
        pipProc.on('close', (pipCode) => {
          if (pipCode !== 0) {
            return console.error('[Main] Failed to install dependencies.');
          }
          console.log('[Main] Dependencies installed! Starting backend...');
          // Use -u for unbuffered Python output
          launchBackend(pythonCmd, ['-u', backendScript], cwd);
        });
      });
    } else {
      console.log('[Main] Starting development Python backend:', backendScript);
      launchBackend(pythonCmd, ['-u', backendScript], cwd);
    }
  } catch (error) {
    console.error('[Main] Failed to start Python backend:', error);
  }
}

function startVqaBackend() {
  try {
    if (app.isPackaged) return;
    const vqaDir = path.join(__dirname, '..', 'backend copy');
    const vqaScript = path.join(vqaDir, 'app.py');
    if (!fs.existsSync(vqaScript)) return;

    const sock = net.createConnection({ port: 5989, host: '127.0.0.1' });
    sock.setTimeout(1000);
    sock.on('connect', () => {
      sock.destroy();
      console.log('[Main] VQA Backend already running on port 5989.');
    });
    const launchVqa = () => {
      if (vqaBackendProcess) return;
      const venvPy = process.platform === 'win32'
        ? path.join(vqaDir, 'venv', 'Scripts', 'python.exe')
        : path.join(vqaDir, 'venv', 'bin', 'python');
      const pyExe = fs.existsSync(venvPy) ? venvPy : (process.platform === 'win32' ? 'python' : 'python3');
      console.log('[Main] Auto-starting VQA Backend (5989):', vqaScript);
      vqaBackendProcess = spawn(pyExe, ['-u', 'app.py'], {
        cwd: vqaDir,
        windowsHide: true,
        stdio: 'ignore'
      });
      vqaBackendProcess.on('exit', () => { vqaBackendProcess = null; });
    };
    sock.on('error', () => { sock.destroy(); launchVqa(); });
    sock.on('timeout', () => { sock.destroy(); launchVqa(); });
  } catch (err) {
    console.warn('[Main] VQA Backend auto-start warning:', err.message);
  }
}

function stopVqaBackend() {
  if (!vqaBackendProcess) return;
  try {
    if (process.platform === 'win32') {
      require('child_process').execSync(`taskkill /F /T /PID ${vqaBackendProcess.pid}`, { stdio: 'ignore' });
    } else {
      vqaBackendProcess.kill('SIGKILL');
    }
  } catch {}
  vqaBackendProcess = null;
}

function stopPythonBackend() {
  if (pythonBackendProcess) {
    console.log('[Main] Terminating Python backend...');
    try {
      if (process.platform === 'win32') {
        require('child_process').execSync(`taskkill /F /T /PID ${pythonBackendProcess.pid}`);
      } else {
        pythonBackendProcess.kill('SIGKILL');
      }
    } catch (e) {
      console.error('[Main] Failed to forcefully kill python process', e.message);
      // Fallback
      pythonBackendProcess.kill();
    }
    pythonBackendProcess = null;
  }
}

// Initialize audio loopback for system audio capture
const { initMain } = require('electron-audio-loopback');

// Express server for session bridge
const express = require('express');
const cors = require('cors');

let currentSessionId = null;

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 700,
    minWidth: 400,
    minHeight: 400,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      webSecurity: true,
    },
    icon: path.join(__dirname, 'assets', 'wiproLogoBig.png'),
    title: 'Wipro Audio Streamer - GenAI Foundry',
    show: false,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
  });

  mainWindow.loadFile('index.html');

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  createMenu();
  setupAudioHandlers();
}

function createMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Quit',
          accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q',
          click: () => app.quit(),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About',
          click: () => {
            const { dialog } = require('electron');
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About Wipro Audio Streamer',
              message: 'Wipro Audio Streamer v1.0.0',
              detail:
                'Desktop audio streaming application\nDeveloped by Wipro GenAI Foundry\n\n© 2025 Wipro Limited',
            });
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function setupAudioHandlers() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen', 'window'] }).then((sources) => {
      const primaryScreen =
        sources.find((source) => source.name.includes('Entire Screen')) || sources[0];
      callback({
        video: primaryScreen,
        audio: 'loopback',
      });
    });
  });
}

ipcMain.handle('get-desktop-sources', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window', 'screen'],
      fetchWindowIcons: true,
    });
    return sources;
  } catch (error) {
    console.error('Error getting desktop sources:', error);
    return [];
  }
});

// Session Bridge Server on Port 4545
function startSessionBridge() {
  const sessionApp = express();
  sessionApp.use(cors());
  sessionApp.use(express.json());

  sessionApp.post('/session', (req, res) => {
    const { session_id } = req.body;

    if (!session_id) {
      return res.status(400).json({ success: false, error: 'session_id required' });
    }

    // Check for duplicate session_id
    if (session_id === currentSessionId) {
      console.log('[Session Bridge] Ignoring duplicate session_id:', session_id);
      return res.json({ success: true, session_id, message: 'Duplicate session ignored' });
    }

    currentSessionId = session_id;
    console.log('[Session Bridge] Received new session_id:', session_id);

    // Send to renderer process
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('session-id-updated', session_id);
      console.log('[Session Bridge] Sent session_id to renderer');
    }

    res.json({ success: true, session_id });
  });

  // ✅ GET /session — frontend polls this to verify Electron still holds the correct session ID.
  // If Electron restarts, currentSessionId resets to null and the frontend detects the mismatch.
  sessionApp.get('/session', (req, res) => {
    res.json({ session_id: currentSessionId || null });
  });

  // ✅ POST /translation — main app sends 'start' or 'stop' to trigger lingueraToggle() in the renderer.
  sessionApp.post('/translation', (req, res) => {
    const { action } = req.body; // 'start' or 'stop'
    if (!action || !['start', 'stop'].includes(action)) {
      return res.status(400).json({ success: false, error: "action must be 'start' or 'stop'" });
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('toggle-translation', action);
      console.log(`[Session Bridge] Forwarded translation action to renderer: ${action}`);
    }
    res.json({ success: true, action });
  });

  const PORT = 4545;
  sessionApp.listen(PORT, () => {
    console.log(`[Session Bridge] Listening on port ${PORT}`);
  }).on('error', (err) => {
    console.error(`[Session Bridge] Failed to start on port ${PORT}:`, err.message);
  });
}


function killOrphanedProcesses() {
  if (process.platform === 'win32') {
    const ports = [4545, 6789];
    const { execSync } = require('child_process');
    for (const port of ports) {
      try {
        const output = execSync(`netstat -ano | findstr :${port}`).toString();
        const lines = output.trim().split('\n');
        for (const line of lines) {
          if (line.includes('LISTENING')) {
            const parts = line.trim().split(/\s+/);
            const pid = parts[parts.length - 1];
            if (pid && pid !== '0') {
              console.log(`[Main] Killing orphaned process ${pid} on port ${port}...`);
              execSync(`taskkill /F /T /PID ${pid}`);
            }
          }
        }
      } catch (e) {
        // Ignore if no process found or fails
      }
    }
  }
}

// ── Single-instance lock (required for protocol handling on Windows) ──────────
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  // Another instance is already running — quit this one.
  app.quit();
} else {
  // A second instance was launched (e.g., via audiostreamer:// URL).
  // Focus the existing window instead.
  app.on('second-instance', (_event, _commandLine, _workingDirectory) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    killOrphanedProcesses(); // Clear any orphaned processes holding our ports
    initMain(); // call once
    startSessionBridge(); // Start session bridge on port 4545
    startVqaBackend(); // Ensure VQA Backend (port 5989) is running
    startPythonBackend(); // Auto-start the Linguera translation backend

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  stopVqaBackend();
  stopPythonBackend();
});

app.on('web-contents-created', (event, contents) => {
  contents.on('new-window', (event) => {
    event.preventDefault();
  });
});
