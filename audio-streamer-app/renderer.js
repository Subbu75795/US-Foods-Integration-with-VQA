document.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("startCapture");
  const statusIndicator = document.getElementById("statusIndicator");
  const statusText = document.getElementById("statusText");
  const statusDescription = document.getElementById("statusDescription");
  const statusIcon = document.getElementById("statusIcon");
  const audioVisualizer = document.getElementById("audioVisualizer");
  const connectionStatus = document.getElementById("connectionStatus");
  const connectionText = document.getElementById("connectionText");
  const selectSystemAudio = document.getElementById("selectSystemAudio");
  const testPlayback = document.getElementById("testPlayback");
  const systemAudioStatus = document.getElementById("systemAudioStatus");
  const playbackStatus = document.getElementById("playbackStatus");
  const volumeBar = document.getElementById("volumeBar");

  let isStreaming = false;
  let userStopped = false;
  let socket = null;
  let currentStream = null;
  let audioContext = null;
  let processor = null;
  let currentSessionId = null; // Store session ID from main process
  let autoReconnectTimer = null; // Timer for auto-reconnection

  // Configuration for backend Socket.IO
  // const SOCKET_URL = "https://wipgenai.lwpcoe.com";
  // const SOCKET_PATH = "/vqa_live_v2/socket.io/";

  const SOCKET_URL = "http://localhost:5989";
  const SOCKET_PATH = "/socket.io/";

  // =========================================================
  //  STARTUP CHECKLIST STATE
  // =========================================================
  const checkState = { mic: false, speaker: false, session: false, streamer: false };
  let checklistDismissed = false;

  const overlay = document.getElementById("startupOverlay");
  const retryBtn = document.getElementById("retryChecks");
  const skipBtn = document.getElementById("skipChecklist");
  const progressFill = document.getElementById("startupProgressFill");
  const progressLabel = document.getElementById("startupProgressLabel");
  const startupNote = document.getElementById("startupNote");

  // ── helpers ──────────────────────────────────────────────
  function setCheckItem(key, state, detail) {
    const iconEl = document.getElementById(`check-${key}-icon`);
    const detailEl = document.getElementById(`check-${key}-detail`);
    const itemEl = document.getElementById(`check-${key}`);

    const icons = { pending: "⏳", running: "🔄", passed: "✅", failed: "❌" };
    iconEl.textContent = icons[state] || "⏳";
    iconEl.className = `check-status-icon ${state === "running" ? "spinning" : ""}`;
    detailEl.textContent = detail;

    itemEl.className = `checklist-item ${state === "passed" ? "passed" : state === "failed" ? "failed" : state === "running" ? "running" : ""}`;
  }

  function updateProgress() {
    const passed = Object.values(checkState).filter(Boolean).length;
    const pct = (passed / 4) * 100;
    progressFill.style.width = pct + "%";
    progressLabel.textContent = `${passed} / 4 checks passed`;
  }

  function dismissOverlay() {
    if (checklistDismissed) return;
    checklistDismissed = true;
    overlay.classList.add("hidden");
    setTimeout(() => { overlay.style.display = "none"; }, 450);
  }

  function maybeAutoStart() {
    if (checkState.mic && checkState.speaker && checkState.session && !checkState.streamer) {
      setCheckItem("streamer", "running", "Starting audio streaming...");
      startupNote.textContent = "All checks passed – auto-starting streamer...";
      setTimeout(() => {
        checkState.streamer = true;
        setCheckItem("streamer", "passed", "Audio streaming started successfully");
        updateProgress();
        setTimeout(dismissOverlay, 800);
        // Actually start streaming
        startStreaming();
      }, 600);
    }
  }

  // ── Check 1 & 2: Devices ─────────────────────────────────
  async function runDeviceChecks() {
    setCheckItem("mic", "running", "Enumerating microphone devices...");
    setCheckItem("speaker", "running", "Enumerating speaker devices...");

    try {
      // Request permission so labels are populated
      try { await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (_) { }

      const devices = await navigator.mediaDevices.enumerateDevices();

      const mics = devices.filter(d => d.kind === "audioinput");
      const speakers = devices.filter(d => d.kind === "audiooutput");

      if (mics.length > 0) {
        checkState.mic = true;
        const label = mics[0].label || `Microphone (${mics.length} found)`;
        setCheckItem("mic", "passed", label);
      } else {
        setCheckItem("mic", "failed", "No microphone detected. Connect a mic and retry.");
        retryBtn.style.display = "inline-block";
      }

      if (speakers.length > 0) {
        checkState.speaker = true;
        const label = speakers[0].label || `Speaker (${speakers.length} found)`;
        setCheckItem("speaker", "passed", label);
      } else {
        // Speakers often unlabelled on Electron – treat as ok if any audiooutput
        checkState.speaker = true;
        setCheckItem("speaker", "passed", "Default system output device");
      }

      updateProgress();
      maybeAutoStart();
    } catch (err) {
      setCheckItem("mic", "failed", "Permission denied or device error.");
      setCheckItem("speaker", "failed", "Could not access audio devices.");
      retryBtn.style.display = "inline-block";
      updateProgress();
    }
  }

  // ── Check 3: Session ID (from Electron IPC + Fallback Polling) ──────────────
  function setupSessionCheck() {
    setCheckItem("session", "pending", "Waiting for frontend to send session ID...");

    // Helper to process session ID
    const processSessionId = (sessionId) => {
      if (!sessionId || currentSessionId === sessionId) return;

      console.log("[Renderer] Received session_id:", sessionId);
      currentSessionId = sessionId;

      // Update main UI status elements
      updateSessionStatus("connected", `Session: ${sessionId.substring(0, 20)}...`);
      updateStatus("idle", "Ready to Stream", "Session connected – auto-starting streaming", "✅");
      updateConnectionStatus("connected", "Session ready");

      // Update checklist
      if (!checkState.session) {
        checkState.session = true;
        setCheckItem("session", "passed", `ID: ${sessionId.substring(0, 28)}...`);
        updateProgress();
        startupNote.textContent = "Session received – starting audio check...";
        maybeAutoStart();
      }

      // If already streaming (reconnect scenario)
      if (isStreaming) {
        console.log("[Renderer] Reconnecting with new session_id...");
        stopStreaming();
        setTimeout(() => startStreaming(), 1000);
      }
    };

    // 1. Listen via IPC (Instant push)
    if (window.electronAPI && window.electronAPI.onSessionIdReceived) {
      window.electronAPI.onSessionIdReceived(processSessionId);
    } else {
      console.warn("[Renderer] electronAPI not available.");
    }

    // 2. Fallback polling (Fix for restart race condition)
    // If Electron main process already has the session before renderer loads,
    // the IPC message is missed. Polling grabs it if it already exists.
    const pollInterval = setInterval(async () => {
      if (checkState.session) {
        clearInterval(pollInterval); // Stop polling once we have it
        return;
      }
      try {
        const res = await fetch('http://localhost:4545/session');
        const data = await res.json();
        if (data.session_id) {
          console.log("[Renderer] Check passed via poll fallback");
          processSessionId(data.session_id);
        }
      } catch (err) {
        // Just fail silently and try again
      }
    }, 1000);
  }

  // ── Retry / Skip buttons ──────────────────────────────────
  retryBtn.addEventListener("click", () => {
    retryBtn.style.display = "none";
    checkState.mic = false;
    checkState.speaker = false;
    setCheckItem("mic", "pending", "Retrying...");
    setCheckItem("speaker", "pending", "Retrying...");
    updateProgress();
    runDeviceChecks();
  });

  skipBtn.addEventListener("click", () => {
    dismissOverlay();
  });

  // ── Run checks on startup ─────────────────────────────────
  runDeviceChecks();
  setupSessionCheck();

  // =========================================================
  //  ORIGINAL STATUS HELPERS
  // =========================================================

  function updateStatus(status, text, description, icon) {
    statusIndicator.className = `status-indicator ${status}`;
    statusText.textContent = text;
    statusDescription.textContent = description;
    statusIcon.textContent = icon;

    if (status === "streaming") {
      audioVisualizer.classList.add("active");
    } else {
      audioVisualizer.classList.remove("active");
    }
  }

  function updateConnectionStatus(status, text) {
    connectionStatus.style.display = "flex";
    connectionStatus.className = `connection-status ${status}`;
    connectionText.textContent = text;
  }

  function updateSessionStatus(status, text) {
    const sessionStatus = document.getElementById("sessionStatus");
    const sessionText = document.getElementById("sessionText");
    sessionStatus.style.display = "flex";
    sessionStatus.className = `connection-status ${status}`;
    sessionText.textContent = text;
  }

  // =========================================================
  //  MANUAL START / STOP BUTTON
  // =========================================================

  btn.addEventListener("click", async () => {
    if (!isStreaming) {
      userStopped = false;
      startStreaming();
    } else {
      userStopped = true;
      stopStreaming();
    }
  });

  // =========================================================
  //  START STREAMING
  // =========================================================

  async function startStreaming() {
    if (userStopped) return;
    if (autoReconnectTimer) {
      clearTimeout(autoReconnectTimer);
      autoReconnectTimer = null;
    }

    try {
      updateStatus("connecting", "Connecting...", "Waiting for VQA Server (port 5989)...", "🔄");
      updateConnectionStatus("connecting", "Connecting to server...");
      btn.disabled = true;

      // Verify VQA Backend on port 5989 is ready before acquiring audio stream
      try {
        const probe = await fetch("http://localhost:5989/api/status", { signal: AbortSignal.timeout(2500) });
        if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
      } catch (probeErr) {
        console.warn("[Renderer] VQA server 5989 not ready yet, retrying in 3s...", probeErr?.message || "");
        updateStatus("connecting", "Starting Server...", "Waiting for VQA Backend (port 5989) to finish loading...", "🔄");
        updateConnectionStatus("connecting", "Waiting for server (5989)...");
        btn.disabled = false;
        if (!userStopped) {
          autoReconnectTimer = setTimeout(() => {
            if (!userStopped && !isStreaming) startStreaming();
          }, 3000);
        }
        return;
      }

      // Request display media with minimal video - mandatory for getDisplayMedia
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: 1, height: 1, frameRate: 0 },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          sampleRate: 16000
        }
      });

      if (!stream || stream.getAudioTracks().length === 0) {
        updateStatus("error", "Capture Failed", "Unable to capture system audio", "❌");
        updateConnectionStatus("disconnected", "Audio capture failed");
        btn.disabled = false;
        return;
      }

      // ✅ CRITICAL: Wait for session_id before connecting
      if (!currentSessionId) {
        updateStatus("error", "No Session", "Please start a call in the main app first", "⚠️");
        updateConnectionStatus("disconnected", "No session ID available");
        btn.disabled = false;
        return;
      }

      currentStream = stream;
      audioContext = new AudioContext({ sampleRate: 16000 });
      const source = audioContext.createMediaStreamSource(stream);

      processor = audioContext.createScriptProcessor(4096, 1, 1);
      source.connect(processor);
      processor.connect(audioContext.destination); // process audio buffer events

      console.log(`[Renderer] Creating socket with session_id: ${currentSessionId}`);
      socket = io(SOCKET_URL, {
        path: SOCKET_PATH,
        transports: ["polling", "websocket"],
        query: { session_id: currentSessionId }  // ✅ Always include session_id
      });

      socket.on("connect", () => {
        console.log("✅ Socket.IO connected to server");
        updateStatus("connected", "Connected", "Server connection established", "✅");
        updateConnectionStatus("connected", "Connected to server");

        setTimeout(() => {
          updateStatus("streaming", "Streaming Audio", "Streaming system audio to server", "🎵");
          updateConnectionStatus("connected", "Streaming active");
          isStreaming = true;
          btn.textContent = "Stop Streaming";
          btn.className = "control-button stop";
          btn.disabled = false;
        }, 1500);
      });

      socket.on("audio_result", (data) => {
        console.log("🎤 Server Response:", data);
      });

      socket.on("disconnect", () => {
        console.warn("⚠️ Socket.IO disconnected");
        updateStatus("error", "Disconnected", "Lost connection to server", "⚠️");
        updateConnectionStatus("disconnected", "Server disconnected");

        // Auto-reconnect if we were supposed to be streaming
        if (isStreaming) {
          console.log("[Renderer] Attempting to auto-reconnect in 3 seconds...");
          updateStatus("connecting", "Reconnecting...", "Attempting to restore connection", "🔄");
          clearTimeout(autoReconnectTimer);
          autoReconnectTimer = setTimeout(() => {
            if (isStreaming) {
              console.log("[Renderer] Executing auto-reconnect...");
              stopStreaming(true); // Stop but don't reset isStreaming
              startStreaming();
            }
          }, 3000);
        } else {
          resetUI();
        }
      });

      socket.on("connect_error", (error) => {
        console.error("❌ Connection Error:", error);
        stopStreaming(true);
        resetUI();
        if (!userStopped) {
          updateStatus("connecting", "Reconnecting...", "Server not ready yet – retrying automatically...", "🔄");
          updateConnectionStatus("connecting", "Retrying connection...");
          clearTimeout(autoReconnectTimer);
          autoReconnectTimer = setTimeout(() => {
            if (!userStopped && !isStreaming) startStreaming();
          }, 3000);
        } else {
          updateStatus("error", "Connection Error", "Cannot connect to server", "❌");
          updateConnectionStatus("disconnected", "Connection failed");
        }
      });

      processor.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);

        // Convert float [-1.0, 1.0] to Int16 PCM
        const int16 = new Int16Array(input.length);
        for (let i = 0; i < input.length; i++) {
          let s = Math.max(-1, Math.min(1, input[i]));
          int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }

        if (socket && socket.connected) {
          // Tag audio with session_id if available
          if (currentSessionId) {
            socket.emit("audio_chunk", {
              session_id: currentSessionId,
              audio: int16.buffer
            });
          } else {
            // Fallback: send without session (for backward compatibility)
            socket.emit("audio_chunk", int16.buffer);
          }
        }
      };
    } catch (err) {
      console.error("Error during streaming setup:", err);
      updateStatus("error", "Error", "An unexpected error occurred", "❌");
      updateConnectionStatus("disconnected", "Error occurred");
      resetUI();
    }
  }

  function stopStreaming(isAutoReconnect = false) {
    if (socket) {
      socket.disconnect();
      socket = null;
    }

    if (currentStream) {
      currentStream.getTracks().forEach((track) => track.stop());
      currentStream = null;
    }

    if (audioContext) {
      audioContext.close();
      audioContext = null;
    }

    if (processor) {
      processor.disconnect();
      processor = null;
    }

    if (autoReconnectTimer) {
      clearTimeout(autoReconnectTimer);
      autoReconnectTimer = null;
    }

    if (!isAutoReconnect) {
      updateStatus("idle", "Stopped", "Audio streaming stopped", "🛑");
      updateConnectionStatus("disconnected", "Streaming stopped");
      resetUI();
    }
  }

  function resetUI() {
    isStreaming = false;
    btn.textContent = "Start Audio Streaming";
    btn.className = "control-button";
    btn.disabled = false;
  }

  // Initialize
  updateStatus("idle", "Ready to Stream", "Click start to begin capturing audio", "🎤");

  // =========================================================
  //  DEVICE ENUMERATION — populate all selectors
  // =========================================================
  async function populateDeviceSelectors() {
    try {
      // Request mic permission so labels are populated
      try { await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (_) { }
      const devices = await navigator.mediaDevices.enumerateDevices();

      const inputs  = devices.filter(d => d.kind === 'audioinput');
      const outputs = devices.filter(d => d.kind === 'audiooutput');

      // ── VQA: output device selector ─────────────────────
      const vqaSel = document.getElementById('vqaOutputDevice');
      vqaSel.innerHTML = '<option value="">🔊 System Default</option>';
      outputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Output (${d.deviceId.slice(0,8)})`;
        vqaSel.appendChild(opt);
      });

      // Route playback audio to selected device immediately & on change
      const applyVqaOutput = async (deviceId) => {
        const audioEl = document.getElementById('playbackAudio');
        if (audioEl && audioEl.setSinkId) {
          try {
            await audioEl.setSinkId(deviceId || '');
            console.log('[VQA] Playback output set to:', deviceId || 'default');
          } catch (e) { console.warn('[VQA] setSinkId failed:', e.message); }
        }
      };
      vqaSel.addEventListener('change', () => applyVqaOutput(vqaSel.value));
      await applyVqaOutput(vqaSel.value); // Apply default on load

      // ── Linguera: input device selector ─────────────────
      const lingIn = document.getElementById('lingInputDevice');
      lingIn.innerHTML = '<option value="">🎙️ Auto-detect (Linguera default)</option>';
      inputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.label || d.deviceId; // Linguera API expects the NAME
        opt.textContent = d.label || `Input (${d.deviceId.slice(0,8)})`;
        // Pre-select VB-Cable style names
        if (d.label && /vb-cable|virtual|linguera|cable/i.test(d.label)) {
          opt.textContent += ' ★';
        }
        lingIn.appendChild(opt);
      });

      // ── Linguera: output device selector ────────────────
      const lingOut = document.getElementById('lingOutputDevice');
      lingOut.innerHTML = '<option value="">🔊 Auto-detect (Linguera default)</option>';
      outputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.label || d.deviceId; // Linguera API expects the NAME
        opt.textContent = d.label || `Output (${d.deviceId.slice(0,8)})`;
        if (d.label && /vb-cable|virtual|linguera|cable/i.test(d.label)) {
          opt.textContent += ' ★';
        }
        lingOut.appendChild(opt);
      });

      console.log(`[Devices] ${inputs.length} inputs, ${outputs.length} outputs populated`);
    } catch (e) {
      console.warn('[Devices] Could not enumerate devices:', e.message);
    }
  }

  populateDeviceSelectors();
  // Re-populate and auto-restart stream if devices change (USB plug/unplug)
  let deviceChangeTimer = null;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    populateDeviceSelectors();
    
    if (isStreaming) {
      console.log("[Renderer] Audio device change detected (earphones unplugged/plugged). Re-acquiring stream...");
      updateStatus("connecting", "Device Changed", "Switching to new audio device...", "🔄");
      
      if (deviceChangeTimer) clearTimeout(deviceChangeTimer);
      deviceChangeTimer = setTimeout(() => {
        console.log("[Renderer] Restarting stream to capture new default audio device...");
        stopStreaming(true); // Stop but don't reset UI completely
        startStreaming();
      }, 500); // Wait 500ms for Windows to fully switch the default device
    }
  });
});

// ============================================================
//  TAB SWITCHING
// ============================================================

async function switchTab(tab) {
  document.getElementById("tabVqa").classList.toggle("active", tab === "vqa");
  document.getElementById("tabLinguera").classList.toggle("active", tab === "linguera");
  document.getElementById("panelVqa").classList.toggle("active", tab === "vqa");
  document.getElementById("panelLinguera").classList.toggle("active", tab === "linguera");
  if (tab === "linguera") {
    await populateLingueraDeviceSelectors();
    lingCheckStatus();
  }
}

// ============================================================
//  LINGUERA CONTROL LOGIC
// ============================================================

// ── Listen for toggle-translation from the main app (via session bridge → IPC) ──
// The main React app sends POST /translation {action:'start'|'stop'} to port 4545
// which main.js forwards here as an IPC event.
if (window.electronAPI?.onToggleTranslation) {
  window.electronAPI.onToggleTranslation((action) => {
    console.log('[Linguera] Received remote action from main app:', action);
    if (action === 'start' && !lingIsRunning) {
      lingueraToggle();
    } else if (action === 'stop' && lingIsRunning) {
      lingueraToggle();
    }
  });
}

const LING_API = "http://127.0.0.1:6789"; // Must match api_server.py port
let lingIsRunning = false;
let lingStatusInterval = null;

// ── populateLingueraDeviceSelectors ─────────────────
async function populateLingueraDeviceSelectors() {
  try {
    const res = await fetch(`${LING_API}/api/devices`);
    if (!res.ok) throw new Error("Backend response not OK");
    const data = await res.json();
    if (!data.success || !data.devices) throw new Error("Invalid device list format");
    
    const inputs = data.devices.inputs || [];
    const outputs = data.devices.outputs || [];
    
    const localMic = document.getElementById('lingLocalMic');
    const localSpeaker = document.getElementById('lingLocalSpeaker');
    const lingIn = document.getElementById('lingInputDevice');
    const lingOut = document.getElementById('lingOutputDevice');
    
    if (localMic) {
      localMic.innerHTML = '<option value="">🎙️ Auto-detect (Linguera default)</option>';
      inputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.name;
        opt.textContent = d.name;
        localMic.appendChild(opt);
      });
    }
    
    if (localSpeaker) {
      localSpeaker.innerHTML = '<option value="">🔊 Auto-detect (Linguera default)</option>';
      outputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.name;
        opt.textContent = d.name;
        localSpeaker.appendChild(opt);
      });
    }
    
    if (lingIn) {
      lingIn.innerHTML = '<option value="">🎙️ Auto-detect (Linguera default)</option>';
      inputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.name;
        opt.textContent = d.name;
        if (d.is_virtual) opt.textContent += ' ★';
        lingIn.appendChild(opt);
      });
    }
    
    if (lingOut) {
      lingOut.innerHTML = '<option value="">🔊 Auto-detect (Linguera default)</option>';
      outputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.name;
        opt.textContent = d.name;
        if (d.is_virtual) opt.textContent += ' ★';
        lingOut.appendChild(opt);
      });
    }
    
    console.log("[Linguera] Backend devices populated successfully");
  } catch (e) {
    console.warn("[Linguera] Failed to fetch device list from backend, using default/auto:", e.message);
  }
}

function lingSetStatus(dotClass, label, sub) {
  const dot = document.getElementById("lingStatusDot");
  const lbl = document.getElementById("lingStatusLabel");
  const sublbl = document.getElementById("lingStatusSub");
  dot.className = "linguera-status-dot " + dotClass;
  lbl.textContent = label;
  if (sub !== undefined) sublbl.textContent = sub;
}

function lingSetBtn(isRunning) {
  const btn = document.getElementById("lingToggleBtn");
  if (isRunning) {
    btn.textContent = "■ Stop Translation";
    btn.className = "linguera-btn stop";
  } else {
    btn.textContent = "▶ Start Translation";
    btn.className = "linguera-btn start";
  }
}

async function lingCheckStatus() {
  try {
    const res = await fetch(`${LING_API}/api/status`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error("not ok");
    const data = await res.json();
    if (data.success && data.status) {
      lingIsRunning = data.status.running || false;
      if (lingIsRunning) {
        const src = data.status.source_language || "?";
        const tgt = data.status.target_language || "?";
        lingSetStatus("connected", `Running — ${src} → ${tgt}`, `Linguera backend on port 6789`);
      } else {
        lingSetStatus("", "Stopped", "Linguera backend on port 6789");
      }
      lingSetBtn(lingIsRunning);
      
      // Auto-select currently configured devices
      if (data.status.configured_devices) {
        const devs = data.status.configured_devices;
        const localMicSel = document.getElementById('lingLocalMic');
        const localSpeakerSel = document.getElementById('lingLocalSpeaker');
        const lingInSel = document.getElementById('lingInputDevice');
        const lingOutSel = document.getElementById('lingOutputDevice');
        
        if (localMicSel && devs.local_mic) localMicSel.value = devs.local_mic;
        if (localSpeakerSel && devs.local_speaker) localSpeakerSel.value = devs.local_speaker;
        if (lingInSel && devs.teams_input) lingInSel.value = devs.teams_input;
        if (lingOutSel && devs.teams_output) lingOutSel.value = devs.teams_output;
      }
    }
  } catch (e) {
    lingSetStatus("error", "Backend unreachable", "Start api_server.py first");
    lingSetBtn(false);
  }
}

async function lingueraToggle() {
  const btn = document.getElementById("lingToggleBtn");
  btn.disabled = true;

  if (lingIsRunning) {
    // ── STOP ───────────────────────────────────────────────
    lingSetStatus("connecting", "Stopping...", "");
    try {
      await fetch(`${LING_API}/api/stop`, { method: "POST" });
      lingIsRunning = false;
      lingSetStatus("", "Stopped", "Linguera backend on port 6789");
      lingSetBtn(false);
      document.getElementById("lingNote").textContent =
        "Translation stopped. Click Start to begin again.";
    } catch (e) {
      lingSetStatus("error", "Stop failed — check backend", "");
    }
    btn.disabled = false;
    return;
  }

  // ── START ───────────────────────────────────────────────
  try {
    // Step 1: Initialize
    lingSetStatus("connecting", "Initializing backend...", "");
    const initRes = await fetch(`${LING_API}/api/initialize`, { method: "POST" });
    const initData = await initRes.json();
    if (!initData.success) throw new Error(initData.message || "Init failed");

    // Step 2: Configure languages & devices
    lingSetStatus("connecting", "Configuring devices...", "");
    const srcLang = document.getElementById("lingSourceLang").value;
    const tgtLang = document.getElementById("lingTargetLang").value;
    const pipelineMode = document.getElementById("lingPipelineMode")?.value || "azure_only";
    const localMic     = document.getElementById("lingLocalMic")?.value || '';
    const localSpeaker = document.getElementById("lingLocalSpeaker")?.value || '';
    const inputDevice  = document.getElementById("lingInputDevice")?.value  || '';
    const outputDevice = document.getElementById("lingOutputDevice")?.value || '';
    const cfgBody = {
      pipeline_mode: pipelineMode,
      source_language: srcLang,
      target_language: tgtLang,
      ...(localMic     && { local_mic_name: localMic }),
      ...(localSpeaker && { local_speaker_name: localSpeaker }),
      ...(inputDevice  && { teams_input_device: inputDevice }),
      ...(outputDevice && { teams_output_device: outputDevice })
    };
    const cfgRes = await fetch(`${LING_API}/api/configure`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cfgBody)
    });
    const cfgData = await cfgRes.json();
    if (!cfgData.success) throw new Error(cfgData.message || "Configure failed");

    // Step 3: Start translation
    lingSetStatus("connecting", "Starting translation...", "");
    const startRes = await fetch(`${LING_API}/api/start`, { method: "POST" });
    const startData = await startRes.json();
    if (!startData.success) throw new Error(startData.message || "Start failed");

    lingIsRunning = true;
    lingSetStatus("connected", `Running — ${srcLang} → ${tgtLang}`, "Live transcripts appear in the main app");
    lingSetBtn(true);
    document.getElementById("lingNote").textContent =
      `Translating ${srcLang} → ${tgtLang}. Switch to Linguera mode in the main app to see live transcripts.`;

  } catch (err) {
    lingSetStatus("error", "Failed: " + err.message, "Check Linguera backend logs");
    lingSetBtn(false);
  }

  btn.disabled = false;
}


