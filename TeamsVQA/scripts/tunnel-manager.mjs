import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { rootCertificates } from 'node:tls';

let tunnelState = {
  provider: 'none',
  url: '',
  online: false,
  lastError: null,
  updatedAt: null
};

export function getTunnelStatus() {
  return { ...tunnelState };
}

function findExecutable(name) {
  try {
    const out = execSync(`where.exe ${name}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const first = out.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    if (first && existsSync(first)) return first;
  } catch {}
  return null;
}

function findDevTunnelBinary() {
  const fromPath = findExecutable('devtunnel');
  if (fromPath) return fromPath;
  const localAppData = process.env.LOCALAPPDATA || '';
  if (localAppData) {
    const wingetCandidate = join(localAppData, 'Microsoft', 'WinGet', 'Links', 'devtunnel.exe');
    if (existsSync(wingetCandidate)) return wingetCandidate;
    try {
      const pkgsDir = join(localAppData, 'Microsoft', 'WinGet', 'Packages');
      if (existsSync(pkgsDir)) {
        for (const entry of readdirSync(pkgsDir)) {
          if (entry.toLowerCase().startsWith('microsoft.devtunnel')) {
            const p = join(pkgsDir, entry, 'devtunnel.exe');
            if (existsSync(p)) return p;
          }
        }
      }
    } catch {}
  }
  return null;
}

function findCloudflaredBinary(teamsVqaDir = '') {
  if (teamsVqaDir) {
    const localBin = join(teamsVqaDir, 'node_modules', 'cloudflared', 'bin', 'cloudflared.exe');
    if (existsSync(localBin)) return localBin;
  }

  const fromPath = findExecutable('cloudflared');
  if (fromPath) return fromPath;

  const localAppData = process.env.LOCALAPPDATA || '';
  if (localAppData) {
    const npxCache = join(localAppData, 'npm-cache', '_npx');
    if (existsSync(npxCache)) {
      try {
        for (const entry of readdirSync(npxCache)) {
          const candidate = join(npxCache, entry, 'node_modules', 'cloudflared', 'bin', 'cloudflared.exe');
          if (existsSync(candidate)) return candidate;
        }
      } catch {}
    }
  }
  return null;
}

function updateEnvUrlKeys(envPath, publicUrl) {
  if (!existsSync(envPath)) return;
  let content = readFileSync(envPath, 'utf8');
  const cleanUrl = publicUrl.replace(/\/$/, '');

  if (/^PUBLIC_BASE_URL=.*/m.test(content)) {
    content = content.replace(/^PUBLIC_BASE_URL=.*/m, `PUBLIC_BASE_URL=${cleanUrl}`);
  } else {
    content += `\nPUBLIC_BASE_URL=${cleanUrl}\n`;
  }

  writeFileSync(envPath, content, 'utf8');
  process.env.PUBLIC_BASE_URL = cleanUrl;
}

function syncTeamsZipIfUrlChanged(teamsVqaDir, publicUrl) {
  try {
    if (String(process.env.LOCK_TEAMS_ZIP || '').trim().toLowerCase() === 'true') {
      return false;
    }
    const manifestPath = join(teamsVqaDir, 'usfoods-teams-app', 'manifest.json');
    if (!existsSync(manifestPath)) return false;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const currentContentUrl = String(manifest?.staticTabs?.[0]?.contentUrl || '');
    const cleanHost = new URL(publicUrl).hostname;
    if (currentContentUrl.includes(cleanHost)) {
      return false;
    }
    const packScript = join(teamsVqaDir, 'scripts', 'pack-usfoods.mjs');
    execSync(`node "${packScript}" "${publicUrl}" --bump`, { stdio: 'inherit' });
    return true;
  } catch (err) {
    console.error('  [Tunnel Manager] Failed updating US-Foods-IT-Help.zip:', err.message);
    return false;
  }
}

async function isUrlHealthy(url, retries = 2, delayMs = 700) {
  if (!url) return false;
  const clean = url.replace(/\/$/, '');
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${clean}/api/health`, {
        signal: AbortSignal.timeout(7000)
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && data.status === 'healthy') return true;
      }
    } catch {}
    if (i + 1 < retries) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return false;
}

function readCapturedTryCloudflareUrl(logPath) {
  if (!existsSync(logPath)) return '';
  try {
    const content = readFileSync(logPath, 'utf8');
    const matches = content.match(/https:\/\/(?!(?:api|www)\.)[a-z0-9-]+\.trycloudflare\.com/gi);
    return matches && matches.length > 0 ? matches[matches.length - 1].trim() : '';
  } catch {
    return '';
  }
}

export async function startManagedTunnel({ port, teamsVqaDir }) {
  const envPath = join(teamsVqaDir, '.env');
  const devTunnelId = String(process.env.DEVTUNNEL_ID || '').trim();
  const enableNgrok = String(process.env.ENABLE_NGROK || 'false').trim().toLowerCase() === 'true';
  const ngrokToken = String(process.env.NGROK_AUTHTOKEN || '').trim();
  const ngrokDomain = String(process.env.NGROK_DOMAIN || '').trim();
  const cfToken = String(process.env.CLOUDFLARE_TUNNEL_TOKEN || '').trim();
  const existingPublicUrl = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');

  // Cloud / Production Deployment Mode (Azure App Service, Render, Railway, or company reverse proxy)
  const cloudUrl = (
    process.env.RENDER_EXTERNAL_URL ||
    (process.env.WEBSITE_HOSTNAME ? `https://${process.env.WEBSITE_HOSTNAME}` : '') ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '')
  ).trim().replace(/\/$/, '');

  if (cloudUrl) {
    tunnelState = {
      provider: 'cloud-permanent',
      url: cloudUrl,
      online: true,
      lastError: null,
      updatedAt: new Date().toISOString()
    };
    updateEnvUrlKeys(envPath, cloudUrl);
    syncTeamsZipIfUrlChanged(teamsVqaDir, cloudUrl);
    console.log(`  Permanent Cloud Host Active (No Tunnel Needed) -> ${cloudUrl}`);
    return;
  }

  // 0. Permanent Microsoft Dev Tunnel mode (free fixed URL across restarts AND laptop reboots)
  if (devTunnelId) {
    const devTunnelBin = findDevTunnelBinary();
    if (!devTunnelBin) {
      console.warn('  [Tunnel] DEVTUNNEL_ID is set, but `devtunnel` CLI is not installed yet.');
      console.warn('  [Tunnel] Run: npm run teams:permanent-tunnel');
    } else {
      const launchDevTunnel = () => {
        tunnelState.provider = 'devtunnel';
        console.log(`  [Tunnel] Starting permanent Microsoft Dev Tunnel (${devTunnelId})...`);
        const dtChild = spawn(devTunnelBin, ['host', devTunnelId], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        });
        let captured = false;
        const onChunk = (buf) => {
          const text = buf.toString('utf8');
          if (!captured) {
            const match = text.match(/https:\/\/[a-z0-9-]+-\d+\.[a-z0-9-]+\.devtunnels\.ms/i)
              || text.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.devtunnels\.ms/i);
            if (match) {
              captured = true;
              const liveUrl = match[0].trim().replace(/\/$/, '');
              tunnelState = {
                provider: 'devtunnel',
                url: liveUrl,
                online: true,
                lastError: null,
                updatedAt: new Date().toISOString()
              };
              updateEnvUrlKeys(envPath, liveUrl);
              const rebuilt = syncTeamsZipIfUrlChanged(teamsVqaDir, liveUrl);
              console.log(`  ================================================================`);
              console.log(`  Permanent Dev Tunnel Online -> ${liveUrl}`);
              if (rebuilt) {
                console.log(`  Updated Teams Package -> US-Foods-IT-Help.zip`);
              }
              console.log(`  ================================================================`);
            }
          }
        };
        dtChild.stdout.on('data', onChunk);
        dtChild.stderr.on('data', (buf) => {
          const text = buf.toString('utf8');
          if (/error:/i.test(text)) console.error(`  [DevTunnel] ${text.trim()}`);
          onChunk(buf);
        });
        dtChild.on('exit', (code) => {
          tunnelState = {
            ...tunnelState,
            online: false,
            lastError: `devtunnel exited with code ${code}`,
            updatedAt: new Date().toISOString()
          };
          console.warn(`  [Tunnel] devtunnel exited (code ${code}). Restarting in 5s...`);
          setTimeout(launchDevTunnel, 5000).unref();
        });
      };

      if (existingPublicUrl && await isUrlHealthy(existingPublicUrl, 1)) {
        tunnelState = {
          provider: 'devtunnel',
          url: existingPublicUrl,
          online: true,
          lastError: null,
          updatedAt: new Date().toISOString()
        };
        console.log(`  Permanent Dev Tunnel Already Online -> ${existingPublicUrl}`);
        return;
      }
      launchDevTunnel();
      return;
    }
  }

  // 1. Dedicated permanent Ngrok domain mode (when configured with its own account/domain)
  if (enableNgrok && ngrokToken && ngrokDomain) {
    tunnelState.provider = 'ngrok';
    const permanentUrl = `https://${ngrokDomain}`;
    let ngrokModule = null;
    let currentListener = null;
    let isConnecting = false;

    const connectNgrok = async () => {
      if (isConnecting) return;
      isConnecting = true;
      try {
        if (!ngrokModule) ngrokModule = (await import('@ngrok/ngrok')).default;
        if (currentListener) {
          try { await currentListener.close(); } catch {}
          currentListener = null;
        }
        try { await ngrokModule.disconnect(); } catch {}
        console.log(`  [Tunnel] Connecting permanent ngrok domain ${ngrokDomain}...`);
        currentListener = await ngrokModule.forward({ addr: port, authtoken: ngrokToken, domain: ngrokDomain });
        const liveUrl = currentListener.url();
        tunnelState = { provider: 'ngrok', url: liveUrl, online: true, lastError: null, updatedAt: new Date().toISOString() };
        updateEnvUrlKeys(envPath, liveUrl);
        syncTeamsZipIfUrlChanged(teamsVqaDir, liveUrl);
        console.log(`  Permanent Tunnel Online -> ${liveUrl}`);
      } catch (err) {
        tunnelState = { ...tunnelState, online: false, lastError: err.message, updatedAt: new Date().toISOString() };
        console.error(`  [Ngrok Error] ${err.message}`);
        setTimeout(connectNgrok, 10000).unref();
      } finally {
        isConnecting = false;
      }
    };

    await connectNgrok();
    setInterval(async () => {
      if (!ngrokModule || isConnecting) return;
      try {
        const active = await ngrokModule.listeners().catch(() => []);
        if (active.length === 0) {
          console.warn('  [Tunnel Watchdog] Reconnecting ngrok listener...');
          await connectNgrok();
        }
      } catch {}
    }, 30000).unref();
    return;
  }

  // 2. Auto-launch or reuse persistent detached Cloudflare Tunnel
  const autoCloudflare = String(process.env.AUTO_CLOUDFLARE ?? 'true').trim().toLowerCase() !== 'false';
  const dataDir = join(teamsVqaDir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const logPath = join(dataDir, 'cloudflared.log');
  const pidPath = join(dataDir, 'cloudflared.pid');

  let restarting = false;
  let watchdogStarted = false;
  let consecutiveFailures = 0;
  let tunnelReadyAt = Date.now();

  const isSavedPidAlive = () => {
    try {
      if (!existsSync(pidPath)) return false;
      const pid = Number(readFileSync(pidPath, 'utf8').trim());
      if (!Number.isInteger(pid) || pid <= 0) return false;
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  const stopSavedPid = () => {
    try {
      if (!existsSync(pidPath)) return;
      const pid = Number(readFileSync(pidPath, 'utf8').trim());
      if (!Number.isInteger(pid) || pid <= 0) return;
      if (process.platform === 'win32') {
        execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' });
      } else {
        process.kill(pid, 'SIGKILL');
      }
    } catch {}
  };

  const startWatchdog = () => {
    if (watchdogStarted) return;
    watchdogStarted = true;
    setInterval(async () => {
      if (restarting || !tunnelState.url) return;
      const pidAlive = isSavedPidAlive();
      if (tunnelState.provider === 'cloudflare-quick') {
        // Never kill/rotate a running quick tunnel process (that invalidates Teams .zip!).
        // Only relaunch if the cloudflared process itself exited.
        if (pidAlive) return;
        console.warn(`  [Tunnel Watchdog] cloudflared process exited for ${tunnelState.url}. Restarting...`);
        tunnelState = {
          ...tunnelState,
          online: false,
          lastError: 'cloudflared process exited',
          updatedAt: new Date().toISOString()
        };
        if (autoCloudflare) launchCloudflare();
        return;
      }

      if (Date.now() - tunnelReadyAt < 60000) return;
      const ok = await isUrlHealthy(tunnelState.url, 3);
      if (ok) {
        consecutiveFailures = 0;
        if (!tunnelState.online) {
          tunnelState = { ...tunnelState, online: true, lastError: null, updatedAt: new Date().toISOString() };
        }
        return;
      }

      consecutiveFailures++;
      if (!pidAlive || consecutiveFailures >= 4) {
        consecutiveFailures = 0;
        tunnelState = { ...tunnelState, online: false, lastError: 'Tunnel health check failed', updatedAt: new Date().toISOString() };
        if (autoCloudflare) launchCloudflare();
      }
    }, 30000).unref();
  };

  const launchCloudflare = () => {
    if (restarting) return;
    restarting = true;
    stopSavedPid();
    const cfBin = findCloudflaredBinary(teamsVqaDir);
    const args = cfToken
      ? ['tunnel', '--no-autoupdate', '--protocol', 'http2', 'run', '--token', cfToken]
      : ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://localhost:${port}`];

    const cmd = cfBin || (process.platform === 'win32' ? 'npx.cmd' : 'npx');
    const finalArgs = cfBin ? args : ['--yes', 'cloudflared', ...args];

    tunnelState.provider = cfToken ? 'cloudflare-named' : 'cloudflare-quick';
    console.log(`  [Tunnel] Starting persistent ${tunnelState.provider} (${cfBin ? 'cached binary' : 'npx cloudflared'})...`);

    const childEnv = { ...process.env };
    if (process.env.NODE_EXTRA_CA_CERTS && existsSync(process.env.NODE_EXTRA_CA_CERTS)) {
      try {
        const caPath = join(dataDir, 'ca-bundle.pem');
        const roots = [...rootCertificates, readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8')];
        if (childEnv.SSL_CERT_FILE && existsSync(childEnv.SSL_CERT_FILE)) {
          roots.push(readFileSync(childEnv.SSL_CERT_FILE, 'utf8'));
        }
        writeFileSync(caPath, roots.join('\n'), 'utf8');
        childEnv.SSL_CERT_FILE = caPath;
      } catch (caErr) {
        console.warn('  [Tunnel] CA bundle setup warning:', caErr.message);
      }
    }

    // Named Cloudflare tunnels can stay attached; quick tunnels spawn detached so server restarts keep the same URL
    if (!cfToken) {
      try { writeFileSync(logPath, '', 'utf8'); } catch {}
      const outFd = openSync(logPath, 'a');
      const errFd = openSync(logPath, 'a');
      const cfChild = spawn(cmd, finalArgs, {
        detached: true,
        stdio: ['ignore', outFd, errFd],
        windowsHide: true,
        env: childEnv
      });
      closeSync(outFd);
      closeSync(errFd);
      try { writeFileSync(pidPath, String(cfChild.pid || ''), 'utf8'); } catch {}
      cfChild.unref();

      let pollAttempts = 0;
      const pollTimer = setInterval(async () => {
        pollAttempts++;
        const liveUrl = readCapturedTryCloudflareUrl(logPath);
        if (liveUrl) {
          clearInterval(pollTimer);
          updateEnvUrlKeys(envPath, liveUrl);
          const rebuilt = syncTeamsZipIfUrlChanged(teamsVqaDir, liveUrl);
          restarting = false;
          tunnelReadyAt = Date.now();
          consecutiveFailures = 0;
          tunnelState = {
            provider: 'cloudflare-quick',
            url: liveUrl,
            online: false,
            lastError: 'Waiting for Cloudflare DNS propagation...',
            updatedAt: new Date().toISOString()
          };
          console.log(`  ================================================================`);
          console.log(`  Cloudflare Tunnel Active (Detached Persistent) -> ${liveUrl}`);
          if (rebuilt) {
            console.log(`  Updated Teams Package -> US-Foods-IT-Help.zip (re-upload in Teams once)`);
          }
          console.log(`  [Tunnel] Waiting 20s before first DNS check so router does not cache NXDOMAIN...`);
          console.log(`  ================================================================`);
          startWatchdog();

          // Wait 20s so upstream DNS does not negatively cache NXDOMAIN before Cloudflare finishes publishing
          const checkDnsReady = async () => {
            if (tunnelState.url !== liveUrl || !isSavedPidAlive()) return;
            const ok = await isUrlHealthy(liveUrl, 1);
            if (ok) {
              tunnelState = {
                ...tunnelState,
                online: true,
                lastError: null,
                updatedAt: new Date().toISOString()
              };
              console.log(`  [Tunnel] Cloudflare DNS Verified Live (200 OK) -> ${liveUrl}`);
              return;
            }
            setTimeout(checkDnsReady, 15000).unref();
          };
          setTimeout(checkDnsReady, 20000).unref();
        } else if (pollAttempts > 75) {
          clearInterval(pollTimer);
          restarting = false;
          tunnelState = {
            ...tunnelState,
            online: false,
            lastError: 'Timed out waiting for trycloudflare URL',
            updatedAt: new Date().toISOString()
          };
        }
      }, 400);
      return;
    }

    const cfChild = spawn(cmd, finalArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: childEnv
    });
    restarting = false;

    const handleChunk = (buf) => {
      const text = buf.toString('utf8');
      if (text.includes('Registered tunnel connection') && existingPublicUrl) {
        tunnelState = {
          provider: 'cloudflare-named',
          url: existingPublicUrl,
          online: true,
          lastError: null,
          updatedAt: new Date().toISOString()
        };
        console.log(`  Permanent Cloudflare Named Tunnel Online -> ${existingPublicUrl}`);
      }
    };

    cfChild.stdout.on('data', handleChunk);
    cfChild.stderr.on('data', handleChunk);
    cfChild.on('exit', (code) => {
      tunnelState = {
        ...tunnelState,
        online: false,
        lastError: `cloudflared exited with code ${code}`,
        updatedAt: new Date().toISOString()
      };
      console.warn(`  [Tunnel] cloudflared exited (code ${code}). Restarting in 5s...`);
      setTimeout(launchCloudflare, 5000).unref();
    });
  };

  if (existingPublicUrl && ((isSavedPidAlive() && existingPublicUrl.includes('trycloudflare.com')) || await isUrlHealthy(existingPublicUrl, 2))) {
    tunnelState = {
      provider: cfToken ? 'cloudflare-named' : 'cloudflare-quick',
      url: existingPublicUrl,
      online: true,
      lastError: null,
      updatedAt: new Date().toISOString()
    };
    const rebuilt = syncTeamsZipIfUrlChanged(teamsVqaDir, existingPublicUrl);
    console.log(`  Live Public Tunnel Reused (No URL Change) -> ${existingPublicUrl}`);
    if (rebuilt) {
      console.log(`  Synced Teams Package -> US-Foods-IT-Help.zip to ${existingPublicUrl}`);
    }
    startWatchdog();
    return;
  }

  if (!autoCloudflare) {
    console.log('  [Tunnel] AUTO_CLOUDFLARE=false and ENABLE_NGROK=false; skipping automatic tunnel startup.');
    return;
  }

  launchCloudflare();
}
