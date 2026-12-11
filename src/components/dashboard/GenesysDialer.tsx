import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Phone, PhoneOff, Mic, MicOff, Delete, User, LogIn, AlertCircle, Minus, GripHorizontal, X, Settings } from 'lucide-react';
import platformClient from 'purecloud-platform-client-v2';
import { GenesysCloudWebrtcSdk } from 'genesys-cloud-webrtc-sdk';

interface GenesysDialerProps {
  onClose?: () => void;
  onPendingSession?: (session: any, callerId: string, sdk: GenesysCloudWebrtcSdk) => void;
  onCallCleared?: () => void;  // fired when inbound call ends/is rejected
  onConversationActive?: (conversationId: string) => void; // fired when a call session starts
  isOpen?: boolean;
  queueStatus?: 'on_queue' | 'off_queue';
}

type CallState = 'idle' | 'dialing' | 'connected' | 'ended';

const CLIENT_ID = import.meta.env.VITE_GENESYS_CLIENT_ID || 'b49f8857-37d8-4180-adc1-3bb753d6f1c6';
const ENVIRONMENT = import.meta.env.VITE_GENESYS_ENVIRONMENT || 'aps1.pure.cloud';

const GenesysDialer: React.FC<GenesysDialerProps> = ({ onClose, onPendingSession, onCallCleared, onConversationActive, isOpen = true, queueStatus }) => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [callState, setCallState] = useState<CallState>('idle');
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isSdkReady, setIsSdkReady] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [isConferencing, setIsConferencing] = useState(false);
  const [conferenceStatus, setConferenceStatus] = useState<'idle' | 'success' | 'error'>('idle');
  // Store the active conversationId so the conference button always has it
  const activeConversationIdRef = useRef<string>('');

  // Drag state
  const [position, setPosition] = useState({ x: window.innerWidth - 380, y: 80 });
  const isDragging = useRef(false);
  const dragStart = useRef({ mouseX: 0, mouseY: 0, posX: 0, posY: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const sdkRef = useRef<GenesysCloudWebrtcSdk | null>(null);
  const activeSessionRef = useRef<any>(null);

  // ── Inbound call state ─────────────────────────────────────────────────
  const [pendingSession, setPendingSession] = useState<any>(null);  // incoming session awaiting accept
  const [incomingCallerId, setIncomingCallerId] = useState<string>('');

  const [showSettings, setShowSettings] = useState(false);
  const [browserDevices, setBrowserDevices] = useState<{inputs: MediaDeviceInfo[], outputs: MediaDeviceInfo[]}>({ inputs: [], outputs: [] });
  const [selectedMicId, setSelectedMicId] = useState('');
  const [selectedSpeakerId, setSelectedSpeakerId] = useState('');

  const fetchBrowserDevices = async () => {
    try {
      // Ensure we have permissions first, otherwise labels are blank
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const devices = await navigator.mediaDevices.enumerateDevices();
      setBrowserDevices({
        inputs: devices.filter(d => d.kind === 'audioinput'),
        outputs: devices.filter(d => d.kind === 'audiooutput')
      });
    } catch (err) {
      console.warn('[Genesys Dialer] Could not fetch browser audio devices', err);
    }
  };

  const applyDeviceSettings = async () => {
    try {
      if (sdkRef.current) {
        await sdkRef.current.updateDefaultDevices({
          audioDeviceId: selectedMicId || null,
          outputDeviceId: selectedSpeakerId || null
        });
        console.log('[Genesys Dialer] Updated SDK default devices');

        const session = activeSessionRef.current;
        if (session) {
          console.log('[Genesys Dialer] Active call detected. Attempting to apply audio routing mid-call.');
          
          // 1. Dynamic speaker (output) switch using WebRTC SDK
          if (typeof sdkRef.current.updateOutputDevice === 'function') {
            await sdkRef.current.updateOutputDevice(selectedSpeakerId || null);
            console.log('[Genesys Dialer] Updated active session speaker.');
          }

          // 2. Dynamic microphone (input) switch using WebRTC replaceTrack
          const pc: RTCPeerConnection | undefined =
            session.pc || session._pc || session.peerConnection;
          if (pc && selectedMicId) {
            const sender = pc.getSenders().find(s => s.track && s.track.kind === 'audio');
            if (sender) {
              const newStream = await navigator.mediaDevices.getUserMedia({
                audio: { deviceId: { exact: selectedMicId } }
              });
              const newTrack = newStream.getAudioTracks()[0];
              const oldTrack = sender.track;
              await sender.replaceTrack(newTrack);
              if (oldTrack) {
                oldTrack.stop();
              }
              console.log('[Genesys Dialer] Swapped active call microphone track.');
            }
          }
        }
      }
      setShowSettings(false);
    } catch (err) {
      console.error('[Genesys Dialer] Error applying device config', err);
    }
  };

  useEffect(() => {
    if (showSettings && browserDevices.inputs.length === 0) {
      fetchBrowserDevices();
    }
  }, [showSettings]);

  // ── Drag handlers ──────────────────────────────────────────────────────
  const onMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;
    dragStart.current = { mouseX: e.clientX, mouseY: e.clientY, posX: position.x, posY: position.y };
  };

  const onMouseMove = useCallback((e: MouseEvent) => {
    if (!isDragging.current) return;
    const dx = e.clientX - dragStart.current.mouseX;
    const dy = e.clientY - dragStart.current.mouseY;
    setPosition({ x: dragStart.current.posX + dx, y: dragStart.current.posY + dy });
  }, []);

  const onMouseUp = useCallback(() => { isDragging.current = false; }, []);

  useEffect(() => {
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [onMouseMove, onMouseUp]);

  // ── Parse Genesys token from URL or localStorage on mount ──────────────
  useEffect(() => {
    const hashParams = new URLSearchParams(window.location.hash.substring(1));
    const tokenFromUrl = hashParams.get('access_token');
    if (tokenFromUrl) {
      localStorage.setItem('genesys_token', tokenFromUrl);
      window.history.replaceState(null, '', window.location.pathname);
      setupGenesys(tokenFromUrl);
    } else {
      const storedToken = localStorage.getItem('genesys_token');
      if (storedToken) setupGenesys(storedToken);
    }
  }, []);

  // ── Re-initialize WebRTC SDK when going On Queue to bind associated station ──
  useEffect(() => {
    if (queueStatus === 'on_queue') {
      const storedToken = localStorage.getItem('genesys_token');
      if (storedToken) {
        console.log('[Genesys Dialer] On Queue active. Re-initializing WebRTC SDK to bind new station association.');
        setupGenesys(storedToken);
      }
    }
  }, [queueStatus]);

  // ── SDK Setup ──────────────────────────────────────────────────────────
  const setupGenesys = async (token: string) => {
    try {
      if (sdkRef.current) {
        console.log('[Genesys] Clean up/destroy previous WebRTC SDK instance before fresh initialization.');
        try {
          await sdkRef.current.destroy();
        } catch (destroyErr) {
          console.warn('[Genesys] Non-fatal error destroying SDK:', destroyErr);
        }
        sdkRef.current = null;
        setIsSdkReady(false);
      }

      const client = platformClient.ApiClient.instance;
      client.setEnvironment(ENVIRONMENT);
      client.setAccessToken(token);
      setIsAuthenticated(true);
      setError(null);

      const sdk = new GenesysCloudWebrtcSdk({
        accessToken: token,
        environment: ENVIRONMENT,
        logLevel: 'warn',
        optOutOfTelemetry: true,
        logger: {
          log: () => {},
          debug: () => {},
          info: (msg: string, ...args: any[]) => console.info('[Genesys SDK]', msg, ...args),
          warn: (msg: string, ...args: any[]) => console.warn('[Genesys SDK]', msg, ...args),
          error: (msg: string, ...args: any[]) => console.error('[Genesys SDK]', msg, ...args),
        }
      });

      sdk.on('pendingSession', (session: any) => {
        // Inbound call from queue
        console.log('[Genesys] Incoming call (pendingSession)', session);
        const callerId =
          session.address ||
          session.fromJid ||
          session.remoteAlias ||
          session.conversationId ||
          'Queue Call';
        setIncomingCallerId(callerId);
        setPendingSession(session);
        // Notify parent (Index.tsx) so the global banner can show
        onPendingSession?.(session, callerId, sdk);
      });

      sdk.on('sessionStarted', (session: any) => {
        // Log the FULL session to see all available IDs
        console.log('[Genesys] Session Started — FULL session object:', JSON.stringify({
          id: session?.id,
          sessionId: session?.sessionId,
          sid: session?.sid,
          conversationId: session?.conversationId,
          peerID: session?.peerID,
          fromJid: session?.fromJid,
          remotePeerID: session?.remotePeerID,
        }, null, 2));
        activeSessionRef.current = session;
        setPendingSession(null);
        onCallCleared?.();   // banner dismissed — call is now live
        setCallState('connected');
        setIsMuted(false);
        setConferenceStatus('idle');
        // Capture conversationId from session — try all known property names
        const convId = session?.conversationId || session?.id || session?.sessionId || session?.sid || '';
        console.log('[Genesys] Extracted conversationId:', convId);
        if (convId) {
          activeConversationIdRef.current = convId;
          onConversationActive?.(convId);
        }
      });

      sdk.on('sessionEnded', (_session: any, reason: any) => {
        console.log('[Genesys] Session Ended', reason);
        activeSessionRef.current = null;
        activeConversationIdRef.current = '';
        setPendingSession(null);
        onCallCleared?.();
        setCallState('ended');
        setIsMuted(false);
        setConferenceStatus('idle');
        setTimeout(() => {
          setCallState('idle');
          setDuration(0);
          setPhoneNumber('');
        }, 2000);
      });

      sdk.on('cancelPendingSession', (id: any) => {
        console.log('[Genesys] Pending Session Cancelled/Retracted', id);
        setPendingSession(null);
        onCallCleared?.();
      });

      sdk.on('disconnected', () => {
        console.warn('[Genesys] SDK disconnected');
        setIsSdkReady(false);
        setError('Genesys connection lost. Please login again.');
      });

      try {
        await sdk.initialize();
        sdkRef.current = sdk;
        setIsSdkReady(true);
        console.log('[Genesys] SDK initialized and ready!');
      } catch (initErr: any) {
        const failingUrl = initErr?.details?.config?.url || initErr?.config?.url || 'unknown';
        const errorType = initErr?.type || 'unknown';
        const status = initErr?.details?.response?.status || initErr?.status;

        console.error('[Genesys] ⚠ sdk.initialize() failed:', { failingUrl, errorType, status, initErr });

        if (status === 403 || errorType === 'invalid_token' || errorType === 'http') {
          // Token is expired or invalid — clear it and drop back to login screen
          console.warn('[Genesys] Token expired/invalid. Clearing and showing login screen.');
          localStorage.removeItem('genesys_token');
          setIsAuthenticated(false);
          setIsSdkReady(false);
          setError('Your Genesys session expired. Please login again.');
        } else {
          throw initErr;
        }
      }
    } catch (err: any) {
      console.error('[Genesys] Setup failed:', err);
      localStorage.removeItem('genesys_token');
      setIsAuthenticated(false);
      const status = err?.status || err?.statusCode;
      if (status === 401 || err?.message?.includes('401')) {
        setError('Session expired. Please login again.');
      } else {
        setError(err.message || 'Failed to initialize Genesys SDK');
      }
    }
  };

  // ── Login via Popup ────────────────────────────────────────────────────
  const handleLogin = () => {
    const redirectUri = window.location.origin;
    // Build the Genesys OAuth URL for implicit grant
    const oauthUrl =
      `https://login.${ENVIRONMENT}/oauth/authorize` +
      `?response_type=token` +
      `&client_id=${CLIENT_ID}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&state=genesys-dialer`;

    const popup = window.open(
      oauthUrl,
      'genesys-login',
      'width=520,height=680,left=300,top=80,resizable=yes,scrollbars=yes'
    );

    if (!popup) {
      setError('Popup was blocked. Please allow popups for this site and try again.');
      return;
    }

    setError('Waiting for Genesys login in popup...');

    // Listen for token sent back from the popup via postMessage
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.genesys_token) {
        const token = event.data.genesys_token as string;
        window.removeEventListener('message', handleMessage);
        clearInterval(closedCheck);
        localStorage.setItem('genesys_token', token);
        setError(null);
        setupGenesys(token);
      }
    };
    window.addEventListener('message', handleMessage);

    // Detect if user closes popup without completing login
    const closedCheck = setInterval(() => {
      if (popup.closed) {
        clearInterval(closedCheck);
        window.removeEventListener('message', handleMessage);
        setError(null); // clear waiting message
      }
    }, 1000);
  };

  // ── Call Timer ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (callState === 'connected') {
      timerRef.current = setInterval(() => setDuration(prev => prev + 1), 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [callState]);

  const formatDuration = (s: number) =>
    `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

  // ── Keypad ─────────────────────────────────────────────────────────────
  const handleKeyPress = (key: string) => {
    if (callState === 'idle') { setPhoneNumber(prev => prev + key); setError(null); }
  };
  const handleDelete = () => {
    if (callState === 'idle') { setPhoneNumber(prev => prev.slice(0, -1)); setError(null); }
  };
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (callState === 'idle') {
      // Allow only digits, +, -, spaces, ()
      const val = e.target.value.replace(/[^0-9+\-\s()#*]/g, '');
      setPhoneNumber(val);
      setError(null);
    }
  };

  // ── Call Actions ───────────────────────────────────────────────────────
  const startCall = async () => {
    if (!phoneNumber) { setError('Please enter a phone number'); return; }
    if (!sdkRef.current || !isSdkReady) { setError('SDK is not ready yet'); return; }
    setCallState('dialing');
    setError(null);
    try {
      await sdkRef.current.startSoftphoneSession({ phoneNumber });
    } catch (err: any) {
      console.error('[Genesys] Call Error:', err);
      setError(err.message || 'Failed to initiate WebRTC call');
      setCallState('idle');
    }
  };

  // ── Accept/Reject inbound call ─────────────────────────────────────────
  const acceptCall = async () => {
    if (!pendingSession || !sdkRef.current) return;
    try {
      await sdkRef.current.acceptPendingSession({ 
        id: pendingSession.id || pendingSession.sessionId,
        conversationId: pendingSession.conversationId 
      });
      console.log('[Genesys] Inbound call accepted');
    } catch (err) {
      console.error('[Genesys] Accept call error:', err);
      setError('Failed to accept call');
    }
  };

  const rejectCall = async () => {
    if (!pendingSession || !sdkRef.current) return;
    try {
      await sdkRef.current.rejectPendingSession({ 
        id: pendingSession.id || pendingSession.sessionId,
        conversationId: pendingSession.conversationId 
      });
      console.log('[Genesys] Inbound call rejected');
    } catch (err) {
      console.error('[Genesys] Reject call error:', err);
    } finally {
      setPendingSession(null);
      setIncomingCallerId('');
      onCallCleared?.();
    }
  };

  const endCall = async () => {
    try {
      const session = activeSessionRef.current;
      const sdk = sdkRef.current;
      if (session && sdk) {
        // Try the session's native end first, then fall back to SDK method
        if (typeof session.end === 'function') {
          await session.end();
        } else if (typeof session.terminate === 'function') {
          await session.terminate();
        } else {
          await sdk.endSession({ id: session.id || session.sid });
        }
      }
    } catch (err) {
      console.error('[Genesys] End call error:', err);
    } finally {
      activeSessionRef.current = null;
      setCallState('ended');
      setTimeout(() => { setCallState('idle'); setDuration(0); setPhoneNumber(''); }, 2000);
    }
  };

  const toggleMute = async () => {
    const session = activeSessionRef.current;
    const sdk = sdkRef.current;
    if (!session || !sdk) return;
    const newMute = !isMuted;
    try {
      // Mute directly via the WebRTC peer connection audio sender track.
      const pc: RTCPeerConnection | undefined =
        session.pc || session._pc || session.peerConnection;
      if (pc) {
        pc.getSenders().forEach((sender: RTCRtpSender) => {
          if (sender.track && sender.track.kind === 'audio') {
            sender.track.enabled = !newMute;
          }
        });
        console.log(`[Genesys] Audio ${newMute ? 'muted' : 'unmuted'} via RTCPeerConnection`);
      } else {
        if (typeof session.mute === 'function') session.mute(session, 'self');
        else if (typeof session.unmute === 'function' && !newMute) session.unmute(session, 'self');
      }
    } catch (err) {
      console.error('[Genesys] Mute error:', err);
    }
    setIsMuted(newMute);
  };

  // ── Conference Supervisor (+1 214-396-0421) ────────────────────────────
  const addConferenceSupervisor = async () => {
    const SUPERVISOR_NUMBER = '+12143960421';
    setIsConferencing(true);
    setConferenceStatus('idle');
    setError(null);

    const token = localStorage.getItem('genesys_token');
    if (!token) {
      setError('No Genesys token — please login again.');
      setIsConferencing(false);
      return;
    }

    // Try to get conversationId from multiple sources
    const session = activeSessionRef.current;
    let conversationId = activeConversationIdRef.current ||
      session?.conversationId || session?.id || session?.sessionId || '';

    console.log('[Conference] Attempting conference with conversationId:', conversationId);
    console.log('[Conference] Active session keys:', session ? Object.keys(session) : 'null');
    try {
      const { default: pc } = await import('purecloud-platform-client-v2');
      const client = pc.ApiClient.instance;
      client.setEnvironment(ENVIRONMENT);
      client.setAccessToken(token);
      const conversationsApi = new pc.ConversationsApi();

      if (!conversationId) {
        const callsData: any = await conversationsApi.getConversationsCalls();
        const calls = callsData?.entities || [];
        const activeCall = calls.find((c: any) => c.state === 'connected');
        conversationId = activeCall?.id || '';
      }

      if (!conversationId) {
        setError('No active Genesys call found.');
        setConferenceStatus('error');
        return;
      }

      // ── Step 1: Get current user ID to find OUR participant exactly ──
      const usersApi = new pc.UsersApi();
      const me: any = await usersApi.getUsersMe();
      const myUserId = me?.id;
      console.log('[Conference] Current user ID:', myUserId);

      // ── Step 2: Get conversation details & log all participants ──
      const convData: any = await conversationsApi.getConversationsCall(conversationId);
      const allParticipants = convData?.participants || [];
      console.log('[Conference] All participants:', allParticipants.map((p: any) => ({
        id: p.id, purpose: p.purpose, userId: p.user?.id,
        callState: p.calls?.[0]?.state, state: p.state,
      })));

      // ── Approach 1: Add participant directly (correct body structure) ──
      let succeeded = false;
      try {
        console.log('[Conference] Trying postConversationsCallParticipants with wrapper object...');
        await (conversationsApi as any).postConversationsCallParticipants(conversationId, {
          participants: [
            {
              address: SUPERVISOR_NUMBER,
            }
          ]
        });
        succeeded = true;
        console.log('[Conference] ✅ postConversationsCallParticipants succeeded');
      } catch (err1: any) {
        const errText = err1?.response?.text || err1?.message || JSON.stringify(err1);
        console.warn('[Conference] postConversationsCallParticipants failed:', errText);
      }

      // ── Approach 2: Consult transfer fallback if Approach 1 failed ──
      if (!succeeded) {
        console.log('[Conference] Falling back to consult transfer method...');
        // Priority: match by user ID → connected agent → any agent
        const agentParticipant =
          allParticipants.find((p: any) => myUserId && p.user?.id === myUserId) ||
          allParticipants.find((p: any) =>
            (p.purpose === 'agent' || p.purpose === 'user') &&
            (p.calls?.[0]?.state === 'connected' || p.state === 'connected')
          ) ||
          allParticipants.find((p: any) => p.purpose === 'agent' || p.purpose === 'user');

        console.log('[Conference] Using participant for consult:', {
          id: agentParticipant?.id, purpose: agentParticipant?.purpose,
          callState: agentParticipant?.calls?.[0]?.state, userId: agentParticipant?.user?.id,
        });

        if (!agentParticipant?.id) {
          throw new Error('No agent participant found for consult transfer fallback');
        }

        try {
          const consultRes: any = await (conversationsApi as any).postConversationsCallParticipantConsult(
            conversationId, agentParticipant.id,
            {
              speakTo: 'DESTINATION',
              destination: { address: SUPERVISOR_NUMBER, type: 'EXTERNAL' },
            }
          );
          console.log('[Conference] ✅ Consult initiated — supervisor is ringing', consultRes);

          // Patch to conference after brief delay
          await new Promise(resolve => setTimeout(resolve, 1500));
          try {
            await (conversationsApi as any).patchConversationsCallParticipantConsult(
              conversationId, agentParticipant.id,
              { action: 'conference' }
            );
            console.log('[Conference] ✅ Merged all parties to conference');
          } catch (patchErr: any) {
            const patchBody = patchErr?.response?.text || patchErr?.message || '';
            console.warn('[Conference] Conference merge deferred (supervisor still ringing):', patchBody);
          }
          succeeded = true;
        } catch (consultErr: any) {
          const genesysBody = consultErr?.response?.text || consultErr?.response?.body ||
            consultErr?.body || consultErr?.message || JSON.stringify(consultErr);
          console.error('[Conference] ❌ postConversationsCallParticipantConsult failed:',
            consultErr?.status, genesysBody);
          throw new Error(`Consult API ${consultErr?.status || '?'}: ${String(genesysBody).substring(0, 300)}`);
        }
      }

      if (succeeded) {
        setConferenceStatus('success');
      }
    } catch (err: any) {
      const msg = err?.message || err?.response?.text || JSON.stringify(err) || String(err);
      setConferenceStatus('error');
      setError(`Conference failed: ${String(msg).substring(0, 250)}`);
      console.error('[Conference] ❌ Failed:', err?.status, err?.response?.text || err);
    } finally {
      setIsConferencing(false);
    }
  };

  // ── Keypad renderer ────────────────────────────────────────────────────
  const renderKeypad = () => {
    const keys = [
      { num: '1', sub: '' }, { num: '2', sub: 'ABC' }, { num: '3', sub: 'DEF' },
      { num: '4', sub: 'GHI' }, { num: '5', sub: 'JKL' }, { num: '6', sub: 'MNO' },
      { num: '7', sub: 'PQRS' }, { num: '8', sub: 'TUV' }, { num: '9', sub: 'WXYZ' },
      { num: '*', sub: '' }, { num: '0', sub: '+' }, { num: '#', sub: '' }
    ];
    return (
      <div className="grid grid-cols-3 gap-3 mb-5">
        {keys.map(k => (
          <button key={k.num} onClick={() => handleKeyPress(k.num)}
            disabled={callState !== 'idle'}
            className="flex flex-col items-center justify-center w-14 h-14 rounded-full bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-200 transition-all focus:outline-none disabled:opacity-40"
          >
            <span className="text-lg font-semibold text-slate-800">{k.num}</span>
            <span className="text-[9px] text-slate-400 h-3">{k.sub}</span>
          </button>
        ))}
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────
  // Draggable wrapper styles
  const wrapperStyle: React.CSSProperties = {
    position: 'fixed',
    left: position.x,
    top: position.y,
    zIndex: 9999,
    userSelect: 'none',
  };

  // ── Minimized pill ─────────────────────────────────────────────────────
  if (!isOpen) return null;

  if (isMinimized) {
    return (
      <div style={wrapperStyle} ref={containerRef}>
        <div
          onMouseDown={onMouseDown}
          onClick={() => setIsMinimized(false)}
          title="Click to expand dialer"
          className="flex items-center gap-2 bg-white border border-slate-200 rounded-full px-4 py-2 shadow-lg cursor-pointer hover:shadow-xl hover:bg-slate-50 transition-all select-none"
        >
          <GripHorizontal size={14} className="text-slate-400 cursor-grab" onMouseDown={(e) => { e.stopPropagation(); onMouseDown(e as any); }} />
          <div className={`w-2 h-2 rounded-full ${callState === 'connected' ? 'bg-green-500 animate-pulse' : callState === 'dialing' ? 'bg-yellow-500 animate-pulse' : isSdkReady ? 'bg-green-500' : 'bg-slate-300'}`} />
          <Phone size={14} className={callState === 'connected' ? 'text-green-500' : 'text-slate-500'} />
          <span className="text-sm font-medium text-slate-700">
            {callState === 'connected' ? `🟢 ${formatDuration(duration)}` : callState === 'dialing' ? '📞 Calling...' : 'Genesys Dialer'}
          </span>
          <span className="text-xs text-slate-400 ml-1">↑ expand</span>
          {onClose && (
            <button
              onClick={(e) => { e.stopPropagation(); onClose(); }}
              className="ml-1 text-slate-400 hover:text-red-500 transition-colors"
              title="Close dialer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── Login screen ───────────────────────────────────────────────────────
  if (!isAuthenticated) {
    return (
      <div style={wrapperStyle} ref={containerRef}>
        <div className="flex flex-col items-center bg-white border border-slate-200 rounded-2xl shadow-2xl w-[320px] overflow-hidden">
          {/* Drag handle */}
          <div onMouseDown={onMouseDown}
            className="w-full flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-100 cursor-grab active:cursor-grabbing select-none"
          >
            <div className="flex items-center gap-2">
              <GripHorizontal size={16} className="text-slate-400" />
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Genesys Dialer</span>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => setIsMinimized(true)} className="p-1 text-slate-400 hover:text-slate-700 transition-colors" title="Minimize">
                <Minus size={14} />
              </button>
              {onClose && (
                <button onClick={onClose} className="p-1 text-slate-400 hover:text-red-500 transition-colors" title="Close">
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col items-center px-6 py-8">
            <div className="w-14 h-14 rounded-full bg-blue-50 flex items-center justify-center mb-4">
              <Phone className="text-blue-500 w-7 h-7" />
            </div>
            <h2 className="text-lg font-semibold text-slate-800 mb-1">Genesys Cloud</h2>
            <p className="text-xs text-slate-500 text-center mb-6">
              Log in to activate the WebRTC dialer and place live calls.
            </p>
            {error && (
              <div className="w-full bg-red-50 text-red-600 text-xs p-3 rounded-md mb-4 flex items-start">
                <AlertCircle size={14} className="mr-2 flex-shrink-0 mt-0.5" />
                <span className="whitespace-pre-wrap">{error}</span>
              </div>
            )}
            <button onClick={handleLogin}
              className="flex items-center justify-center w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition-colors"
            >
              <LogIn size={16} className="mr-2" />
              Login to Genesys
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Main dialer ────────────────────────────────────────────────────────
  return (
    <div style={wrapperStyle} ref={containerRef}>
      <div className="flex flex-col bg-white border border-slate-200 rounded-2xl shadow-2xl w-[320px] overflow-hidden">

        {/* ── Incoming Call Banner ── */}
        {pendingSession && callState === 'idle' && (
          <div className="flex flex-col items-center px-5 py-5 bg-gradient-to-b from-blue-600 to-blue-700 text-white">
            <div className="w-14 h-14 rounded-full bg-white/20 flex items-center justify-center mb-3 animate-pulse">
              <Phone size={28} className="text-white" />
            </div>
            <span className="text-xs font-semibold uppercase tracking-wider text-blue-200 mb-1">Incoming Call</span>
            <span className="text-lg font-bold text-white mb-1 truncate max-w-full">{incomingCallerId}</span>
            <span className="text-xs text-blue-200 mb-4">Queue call — tap to answer</span>
            <div className="flex gap-6">
              <button
                onClick={rejectCall}
                className="flex flex-col items-center gap-1"
              >
                <div className="w-14 h-14 rounded-full bg-red-500 hover:bg-red-600 flex items-center justify-center shadow-lg transition-all hover:-translate-y-0.5">
                  <PhoneOff size={24} className="text-white" />
                </div>
                <span className="text-xs text-blue-100">Reject</span>
              </button>
              <button
                onClick={acceptCall}
                className="flex flex-col items-center gap-1"
              >
                <div className="w-14 h-14 rounded-full bg-green-400 hover:bg-green-500 flex items-center justify-center shadow-lg transition-all hover:-translate-y-0.5 animate-bounce">
                  <Phone size={24} className="text-white fill-current" />
                </div>
                <span className="text-xs text-blue-100">Answer</span>
              </button>
            </div>
          </div>
        )}

        {/* Drag handle / title bar */}
        <div onMouseDown={onMouseDown}
          className="w-full flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-100 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="flex items-center gap-2">
            <GripHorizontal size={16} className="text-slate-400" />
            <div className={`w-2 h-2 rounded-full ${isSdkReady ? 'bg-green-500 animate-pulse' : 'bg-yellow-400 animate-pulse'}`} />
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              {isSdkReady ? 'Ready' : 'Connecting...'}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => setShowSettings(!showSettings)} className={`p-1 transition-colors ${showSettings ? 'text-blue-500' : 'text-slate-400 hover:text-slate-700'}`} title="Audio Settings">
              <Settings size={14} />
            </button>
            <button onClick={() => setIsMinimized(true)} className="p-1 text-slate-400 hover:text-slate-700 transition-colors" title="Minimize">
              <Minus size={14} />
            </button>
            {onClose && (
              <button onClick={onClose} className="p-1 text-slate-400 hover:text-red-500 transition-colors" title="Close">
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col items-center p-5 relative">
          {/* Settings Panel Overlay */}
          {showSettings && (
            <div className="absolute inset-0 bg-white z-10 p-5 flex flex-col">
              <h3 className="text-sm font-semibold text-slate-700 mb-4 flex items-center gap-2">
                <Settings size={16} /> Translation Audio Routing
              </h3>
              
              <div className="flex-1 space-y-4 overflow-y-auto pr-1">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-500">Genesys Microphone</label>
                  <select 
                    value={selectedMicId} 
                    onChange={e => setSelectedMicId(e.target.value)}
                    className="w-full text-xs p-2 rounded border border-slate-200 focus:border-blue-400 focus:ring-1 focus:ring-blue-400 outline-none"
                  >
                    <option value="">-- System Default --</option>
                    {browserDevices.inputs.map(d => (
                      <option key={d.deviceId} value={d.deviceId}>{d.label || 'Unknown Audio Input'}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-400">Select "Linguera-Output" so the caller hears the translated voice.</p>
                </div>
                
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-500">Genesys Speaker</label>
                  <select 
                    value={selectedSpeakerId} 
                    onChange={e => setSelectedSpeakerId(e.target.value)}
                    className="w-full text-xs p-2 rounded border border-slate-200 focus:border-blue-400 focus:ring-1 focus:ring-blue-400 outline-none"
                  >
                    <option value="">-- System Default --</option>
                    {browserDevices.outputs.map(d => (
                      <option key={d.deviceId} value={d.deviceId}>{d.label || 'Unknown Audio Output'}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-400">Select "Linguera-Input" so the translator hears the caller.</p>
                </div>
              </div>
              
              <div className="flex gap-2 mt-4">
                <button 
                  onClick={() => setShowSettings(false)}
                  className="flex-1 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={applyDeviceSettings}
                  className="flex-1 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded transition-colors"
                >
                  Save & Apply
                </button>
              </div>
            </div>
          )}
          
          {/* Display */}
          <div className="w-full flex flex-col items-center justify-center min-h-[72px] mb-4">
            {callState === 'idle' ? (
              <div className="w-full relative flex items-center justify-center">
                <input
                  type="text"
                  value={phoneNumber}
                  onChange={handleInputChange}
                  onKeyDown={(e) => { if (e.key === 'Enter' && phoneNumber && isSdkReady) startCall(); }}
                  placeholder="Type or use keypad"
                  autoFocus
                  className="text-2xl font-light text-slate-800 text-center w-full bg-transparent border-none focus:outline-none placeholder:text-slate-300 tracking-wider"
                />
                {phoneNumber && (
                  <button onClick={handleDelete} className="absolute right-2 text-slate-400 hover:text-slate-600">
                    <Delete size={18} />
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center">
                <div className={`w-14 h-14 rounded-full flex items-center justify-center mb-2 ${callState === 'connected' ? 'bg-green-50' : callState === 'dialing' ? 'bg-yellow-50' : 'bg-slate-100'}`}>
                  <User size={28} className={callState === 'connected' ? 'text-green-500' : 'text-slate-400'} />
                </div>
                <span className="text-base font-medium text-slate-800">{phoneNumber}</span>
                <span className={`text-sm mt-0.5 font-medium ${callState === 'ended' ? 'text-slate-400' : callState === 'connected' ? 'text-green-500' : 'text-yellow-500'}`}>
                  {callState === 'dialing' && '📞 Calling...'}
                  {callState === 'connected' && `🟢 ${formatDuration(duration)}`}
                  {callState === 'ended' && 'Call Ended'}
                </span>
              </div>
            )}
            {error && (
              <div className="flex flex-col items-center gap-2 mt-2 w-full">
                <span className="text-xs text-red-500 text-center break-words max-w-full whitespace-pre-wrap">{error}</span>
                {error.toLowerCase().includes('login') && (
                  <button
                    onClick={handleLogin}
                    className="flex items-center justify-center px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium transition-colors"
                  >
                    <LogIn size={12} className="mr-1.5" />
                    Login
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Keypad — only in idle */}
          {callState === 'idle' && renderKeypad()}

          {/* In-call controls — mute + conference */}
          {callState === 'connected' && (
            <div className="flex flex-col items-center gap-3 mb-5 w-full">
              <div className="flex justify-center gap-6 w-full">
                <button onClick={toggleMute}
                  className={`flex flex-col items-center justify-center w-12 h-12 rounded-full border transition-all ${isMuted ? 'bg-red-50 border-red-200 text-red-500' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                  title={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
              </div>
              {/* Conference Supervisor Button */}
              <button
                onClick={addConferenceSupervisor}
                disabled={isConferencing || conferenceStatus === 'success'}
                className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold border transition-all ${
                  conferenceStatus === 'success'
                    ? 'bg-green-50 border-green-300 text-green-700 cursor-default'
                    : conferenceStatus === 'error'
                    ? 'bg-red-50 border-red-300 text-red-700 hover:bg-red-100'
                    : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100 active:bg-blue-200'
                } disabled:opacity-60`}
                title="Add Supervisor +1 214-396-0421 to conference"
              >
                {isConferencing ? (
                  <>
                    <svg className="animate-spin w-3 h-3" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                    </svg>
                    Conferencing...
                  </>
                ) : conferenceStatus === 'success' ? (
                  <>✅ Supervisor Conferenced In</>
                ) : (
                  <>📞 Conference Supervisor</>  
                )}
              </button>
              {conferenceStatus === 'success' && (
                <p className="text-[10px] text-green-600 text-center">
                  +1 214-396-0421 added to this call
                </p>
              )}
            </div>
          )}

          {/* Call / End button */}
          <div className="w-full flex justify-center">
            {callState === 'idle' ? (
              <button onClick={startCall} disabled={!phoneNumber || !isSdkReady}
                className="flex items-center justify-center w-14 h-14 rounded-full bg-green-500 hover:bg-green-600 text-white shadow-lg shadow-green-500/30 transition-all disabled:opacity-40 disabled:shadow-none hover:-translate-y-0.5"
              >
                <Phone size={24} className="fill-current" />
              </button>
            ) : (
              <button onClick={endCall}
                className="flex items-center justify-center w-14 h-14 rounded-full bg-red-500 hover:bg-red-600 text-white shadow-lg shadow-red-500/30 transition-all hover:-translate-y-0.5"
              >
                <PhoneOff size={24} className="fill-current" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default GenesysDialer;
