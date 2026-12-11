import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Mic, MicOff, CheckCircle, XCircle, Trash2, Play, Square,
  User, Shield, ShieldCheck, ShieldOff, Plus, Edit3, Volume2,
  ChevronLeft, ChevronRight, Info, AlertTriangle, Sparkles
} from 'lucide-react';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5989';

/* ─── Types ──────────────────────────────────────────────────────────────── */
export interface VoiceProfile {
  id: string;
  name: string;
  created_at: string;
  duration_seconds: number;
  is_active: boolean;
  is_legacy?: boolean;
}

interface VoiceProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  agentEmail: string;
  agentName?: string;
  /** Called when a profile is activated/deactivated so the parent can update status */
  onProfileChange?: (activeProfile: VoiceProfile | null) => void;
}

/* ─── Phonetically Rich Extended Sentences for Enrollment (10-18s reading) ─ */
const ENROLLMENT_SENTENCES = [
  "The quick brown fox jumps effortlessly over the lazy sleeping dog near the winding riverbank, while golden autumn leaves rustle in the gentle evening breeze. Quality customer support begins with clear, empathetic, and attentive communication on every call.",

  "Voice biometrics and advanced acoustic machine learning enable seamless, real-time speaker verification across modern enterprise contact centers. By isolating agent speech from ambient background noise, we guarantee superior audio clarity and conversational privacy.",

  "Peter Piper picked a peck of pickled peppers from the coastal orchard, and she sells beautiful seashells by the sunny seashore as ocean waves crash against the shore. I authorize this acoustic voice signature to verify and protect my identity during live customer assistance.",

  "Delivering exceptional service requires active listening, prompt issue diagnosis, and transparent troubleshooting steps. Our intelligent assistive systems empower support engineers by surfacing relevant knowledge articles and real-time sentiment analysis throughout the discussion.",

  "Every customer interaction represents an opportunity to build trust, resolve challenging inquiries efficiently, and deliver an outstanding personalized experience. Cutting-edge neural networks process incoming sound waves to isolate my genuine voice from any background chatter."
];

/* ─── Audio Helpers: Resample and Convert to 16kHz 16-bit Mono WAV ───────── */
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // 1 channel (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate (sampleRate * 1 channel * 2 bytes)
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([view], { type: 'audio/wav' });
}

async function convertBlobToWav16k(blob: Blob): Promise<Blob> {
  const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);

    // If already 16kHz mono:
    let channelData: Float32Array;
    if (audioBuffer.numberOfChannels > 1) {
      const c0 = audioBuffer.getChannelData(0);
      const c1 = audioBuffer.getChannelData(1);
      channelData = new Float32Array(c0.length);
      for (let i = 0; i < c0.length; i++) {
        channelData[i] = (c0[i] + c1[i]) / 2;
      }
    } else {
      channelData = audioBuffer.getChannelData(0);
    }

    // Resample if AudioContext wasn't granted 16kHz
    if (audioBuffer.sampleRate !== 16000) {
      const targetLength = Math.round(channelData.length * (16000 / audioBuffer.sampleRate));
      const resampled = new Float32Array(targetLength);
      const ratio = channelData.length / targetLength;
      for (let i = 0; i < targetLength; i++) {
        const idx = Math.min(Math.floor(i * ratio), channelData.length - 1);
        resampled[i] = channelData[idx];
      }
      return encodeWav(resampled, 16000);
    }

    return encodeWav(channelData, 16000);
  } finally {
    audioCtx.close().catch(() => {});
  }
}

const fmtDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return 'Recent';
  }
};

const fmtDur = (s: number) => `${(s || 0).toFixed(1)}s`;

/* ════════════════════════════════════════════════════════════════════════════
   VoiceProfileModal
   ════════════════════════════════════════════════════════════════════════════ */
const VoiceProfileModal: React.FC<VoiceProfileModalProps> = ({
  isOpen, onClose, agentEmail, agentName, onProfileChange,
}) => {
  /* ── State ── */
  const [profiles, setProfiles]           = useState<VoiceProfile[]>([]);
  const [loading, setLoading]             = useState(false);
  const [error, setError]                 = useState<string | null>(null);
  const [successMsg, setSuccessMsg]       = useState<string | null>(null);

  // Enrollment flow
  const [enrolling, setEnrolling]         = useState(false);
  const [recording, setRecording]         = useState(false);
  const [recordingDone, setRecordingDone] = useState(false);
  const [wavBlob, setWavBlob]             = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl]           = useState<string | null>(null);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [recSeconds, setRecSeconds]       = useState(0);
  const [profileName, setProfileName]     = useState('');
  const [uploading, setUploading]         = useState(false);
  const [sentenceIdx, setSentenceIdx]     = useState(0);
  const [verifying, setVerifying]         = useState<string | null>(null);
  const [verifyCountdown, setVerifyCountdown] = useState<number | null>(null);
  const [verifyResult, setVerifyResult]   = useState<{ profileId: string; isAgent: boolean; sim: number; confidence?: number } | null>(null);

  // Audio level visualizer during recording
  const [audioLevel, setAudioLevel]       = useState(0);

  // Loading states for individual actions
  const [activatingId, setActivatingId]   = useState<string | null>(null);
  const [deletingId, setDeletingId]       = useState<string | null>(null);

  // Edit / Rename
  const [editingId, setEditingId]         = useState<string | null>(null);
  const [editName, setEditName]           = useState('');

  const mediaRef       = useRef<MediaRecorder | null>(null);
  const chunksRef      = useRef<BlobPart[]>([]);
  const timerRef       = useRef<NodeJS.Timeout | null>(null);
  const recStartRef    = useRef<number>(0);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const animFrameRef   = useRef<number | null>(null);
  const liveCtxRef     = useRef<AudioContext | null>(null);

  const onProfileChangeRef = useRef(onProfileChange);
  useEffect(() => {
    onProfileChangeRef.current = onProfileChange;
  }, [onProfileChange]);

  const activeIdRef = useRef<string | null>(null);

  /* ── Fetch profiles (stable: only depends on agentEmail) ── */
  const fetchProfiles = useCallback(async () => {
    if (!agentEmail) return;
    setLoading(true);
    try {
      const r = await fetch(`${BACKEND_URL}/api/voice/profiles?email=${encodeURIComponent(agentEmail)}`);
      const d = await r.json();
      if (d.success) {
        setProfiles(d.profiles || []);
        const active = (d.profiles || []).find((p: VoiceProfile) => p.is_active) || null;
        const currentActiveId = active ? active.id : null;
        if (currentActiveId !== activeIdRef.current) {
          activeIdRef.current = currentActiveId;
          onProfileChangeRef.current?.(active);
        }
      } else {
        setError(d.error || 'Failed to load profiles');
      }
    } catch {
      setError('Network error loading voice profiles');
    } finally {
      setLoading(false);
    }
  }, [agentEmail]);

  // Only trigger on actual modal open transition
  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen && !prevOpenRef.current) {
      fetchProfiles();
      setVerifyResult(null);
    }
    prevOpenRef.current = isOpen;
  }, [isOpen, fetchProfiles]);

  /* ── Cleanup on unmount (runs ONLY when component unmounts) ── */
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      if (liveCtxRef.current) {
        liveCtxRef.current.close().catch(() => {});
        liveCtxRef.current = null;
      }
      if (mediaRef.current && mediaRef.current.state !== 'inactive') {
        try { mediaRef.current.stop(); } catch {}
      }
    };
  }, []);

  /* ── Clean up object URL when audioUrl changes or unmounts ── */
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  /* ── Flash message helper ── */
  const flash = (msg: string, isErr = false) => {
    if (isErr) setError(msg); else setSuccessMsg(msg);
    setTimeout(() => { setError(null); setSuccessMsg(null); }, 4500);
  };

  /* ────────────────────────────── Recording ──────────────────────────────── */
  const startRecording = async () => {
    setError(null);
    setVerifyResult(null);

    // Clean up any existing recording handles/timers before starting a fresh recording
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (liveCtxRef.current) {
      liveCtxRef.current.close().catch(() => {});
      liveCtxRef.current = null;
    }
    if (mediaRef.current && mediaRef.current.state !== 'inactive') {
      try { mediaRef.current.stop(); } catch {}
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true }
      });

      // Set up AudioContext for live visualizer
      const actx = new (window.AudioContext || (window as any).webkitAudioContext)();
      liveCtxRef.current = actx;
      const srcNode = actx.createMediaStreamSource(stream);
      const analyser = actx.createAnalyser();
      analyser.fftSize = 64;
      srcNode.connect(analyser);

      const pcmData = new Uint8Array(analyser.frequencyBinCount);
      const updateLevel = () => {
        analyser.getByteFrequencyData(pcmData);
        let sum = 0;
        for (let i = 0; i < pcmData.length; i++) sum += pcmData[i];
        const avg = sum / pcmData.length;
        setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
        animFrameRef.current = requestAnimationFrame(updateLevel);
      };
      updateLevel();

      // MediaRecorder captures the audio
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mr.onstop = async () => {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (animFrameRef.current) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = null;
        }
        setAudioLevel(0);
        actx.close().catch(() => {});
        stream.getTracks().forEach(t => t.stop());

        const rawBlob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        try {
          // Convert to clean 16kHz 16-bit Mono WAV
          const wav = await convertBlobToWav16k(rawBlob);
          setWavBlob(wav);
          const url = URL.createObjectURL(wav);
          setAudioUrl(url);
          setRecordingDone(true);
        } catch (convErr) {
          console.error("WAV conversion error:", convErr);
          // Fallback to raw blob
          setWavBlob(rawBlob);
          setRecordingDone(true);
        }
        setRecording(false);
      };

      mr.start(250);
      mediaRef.current = mr;
      setRecording(true);
      setRecordingDone(false);
      setWavBlob(null);
      setAudioUrl(null);
      setRecSeconds(0);

      // Start elapsed timer based on Date.now()
      recStartRef.current = Date.now();
      timerRef.current = setInterval(() => {
        if (recStartRef.current > 0) {
          const elapsed = Math.max(0, Math.floor((Date.now() - recStartRef.current) / 1000));
          setRecSeconds(elapsed);
        }
      }, 500);
    } catch {
      flash('Microphone access denied — please allow mic access in your browser settings.', true);
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recStartRef.current > 0) {
      const elapsed = Math.max(0, Math.floor((Date.now() - recStartRef.current) / 1000));
      setRecSeconds(elapsed);
    }
    if (mediaRef.current && mediaRef.current.state !== 'inactive') {
      mediaRef.current.stop();
    }
  };

  const togglePreview = () => {
    if (!audioPreviewRef.current || !audioUrl) return;
    if (isPlayingPreview) {
      audioPreviewRef.current.pause();
      setIsPlayingPreview(false);
    } else {
      audioPreviewRef.current.currentTime = 0;
      audioPreviewRef.current.play();
      setIsPlayingPreview(true);
    }
  };

  /* ────────────────────────────── Upload / Enroll ────────────────────────── */
  const handleEnroll = async () => {
    if (!wavBlob) return;
    if (!profileName.trim()) { flash('Please enter a profile name.', true); return; }
    if (recSeconds < 4) { flash('Recording too short — please speak for at least 5 seconds.', true); return; }

    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', wavBlob, 'enrollment.wav');
      fd.append('email', agentEmail);
      fd.append('profile_name', profileName.trim());

      const r = await fetch(`${BACKEND_URL}/api/voice/enroll`, { method: 'POST', body: fd });
      const d = await r.json();
      if (d.success) {
        flash(`✅ Profile "${profileName}" saved successfully (${d.duration_seconds?.toFixed(1)}s recorded)`);
        setEnrolling(false);
        setProfileName('');
        setWavBlob(null);
        setAudioUrl(null);
        setRecSeconds(0);
        setRecordingDone(false);
        await fetchProfiles();
      } else {
        flash(d.error || 'Enrollment failed', true);
      }
    } catch {
      flash('Network error during enrollment', true);
    } finally {
      setUploading(false);
    }
  };

  /* ────────────────────────────── Activate / Deactivate ─────────────────── */
  const handleActivate = async (profileId: string, activate: boolean) => {
    setActivatingId(profileId);
    try {
      const r = await fetch(`${BACKEND_URL}/api/voice/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: agentEmail, profile_id: profileId, activate }),
      });
      const d = await r.json();
      if (d.success) {
        await fetchProfiles();
        const active = profiles.find(p => p.id === profileId) ?? null;
        onProfileChange?.(activate ? { ...active!, is_active: true } : null);
        flash(activate ? '🛡️ Voice biometric gate is now ACTIVE for live calls' : 'Voice gate deactivated — standard passthrough mode');
      } else {
        flash(d.error || 'Failed to update activation', true);
      }
    } catch {
      flash('Network error updating voice profile', true);
    } finally {
      setActivatingId(null);
    }
  };

  /* ────────────────────────────── Rename ─────────────────────────────────── */
  const handleRename = async (profileId: string) => {
    if (!editName.trim()) return;
    try {
      const r = await fetch(`${BACKEND_URL}/api/voice/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: agentEmail, profile_id: profileId, name: editName.trim() }),
      });
      const d = await r.json();
      if (d.success) {
        setEditingId(null);
        await fetchProfiles();
        flash('Profile renamed');
      } else {
        flash(d.error || 'Rename failed', true);
      }
    } catch {
      flash('Network error', true);
    }
  };

  /* ────────────────────────────── Delete ─────────────────────────────────── */
  const handleDelete = async (profileId: string, name: string) => {
    if (!window.confirm(`Delete profile "${name}"? This cannot be undone.`)) return;
    setDeletingId(profileId);
    try {
      const r = await fetch(
        `${BACKEND_URL}/api/voice/delete?email=${encodeURIComponent(agentEmail)}&profile_id=${encodeURIComponent(profileId)}`,
        { method: 'DELETE' }
      );
      const d = await r.json();
      if (d.success) {
        flash('Profile deleted');
        await fetchProfiles();
      } else {
        flash(d.error || 'Delete failed', true);
      }
    } catch {
      flash('Network error', true);
    } finally {
      setDeletingId(null);
    }
  };

  /* ────────────────────────────── Test / Verify ──────────────────────────── */
  const handleVerify = async (profileId: string) => {
    setVerifying(profileId);
    setVerifyResult(null);
    setVerifyCountdown(5);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true }
      });
      const mr = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      mr.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };

      const stopPromise = new Promise<Blob>((resolve) => {
        mr.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          resolve(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
        };
      });

      mr.start(200);

      // 5-second spoken countdown
      for (let s = 5; s >= 1; s--) {
        setVerifyCountdown(s);
        await new Promise(res => setTimeout(res, 1000));
      }
      setVerifyCountdown(null);

      if (mr.state !== 'inactive') {
        mr.stop();
      }

      const rawBlob = await stopPromise;
      const wav = await convertBlobToWav16k(rawBlob);

      const fd = new FormData();
      fd.append('file', wav, 'verify.wav');
      fd.append('email', agentEmail);
      fd.append('profile_id', profileId);

      const r = await fetch(`${BACKEND_URL}/api/voice/verify`, { method: 'POST', body: fd });
      const d = await r.json();
      if (d.success) {
        if (d.is_legacy) {
          flash('⚠️ Legacy voice profile detected. Please click "Re-enroll" to record a fresh 5s sample for VoxLock neural isolation.', true);
          setVerifyResult({ profileId, isAgent: false, sim: 0, confidence: 0 });
          return;
        }
        const confVal = Math.max(0, Math.min(100, d.confidence !== undefined ? d.confidence : Math.round(Math.max(0, d.similarity || 0) * 100)));
        const simVal = Math.max(0, d.similarity || 0);
        setVerifyResult({ profileId, isAgent: d.is_agent, sim: simVal, confidence: confVal });
        flash(d.is_agent
          ? `✅ Voice Verified! Match Confidence: ${confVal}% (Cosine: ${simVal.toFixed(3)} ≥ ${d.threshold})`
          : `❌ Voice did not match (Confidence: ${confVal}%, Cosine: ${simVal.toFixed(3)} < ${d.threshold})`,
          !d.is_agent
        );
      } else {
        flash(d.error || 'Verification test failed', true);
      }
    } catch {
      flash('Microphone access required for verification test', true);
    } finally {
      setVerifying(null);
      setVerifyCountdown(null);
    }
  };

  if (!isOpen) return null;

  const activeProfile = profiles.find(p => p.is_active);

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" style={{ backdropFilter: 'blur(8px)', background: 'rgba(5, 10, 20, 0.75)' }}>
      <div
        className="relative flex flex-col w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden border transition-all animate-in fade-in zoom-in-95 duration-200"
        style={{
          background: 'linear-gradient(135deg, #0b1120 0%, #111827 50%, #1e1b4b 100%)',
          borderColor: 'rgba(99, 102, 241, 0.35)',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7), 0 0 40px rgba(99, 102, 241, 0.15)',
          maxHeight: '92vh',
        }}
      >
        {/* ── Modal Header ── */}
        <div className="flex items-center justify-between px-6 py-4 border-b relative" style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, rgba(99,102,241,0.25), rgba(168,85,247,0.25))', border: '1px solid rgba(168,85,247,0.3)' }}>
              <ShieldCheck className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-bold text-white text-base tracking-wide">Voice Biometric Isolation</h2>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  VoxLock Neural Isolator
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">{agentName ? `${agentName} (${agentEmail})` : agentEmail}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            ✕
          </button>
        </div>

        {/* ── Active Status Banner ── */}
        <div className="px-6 pt-4">
          {activeProfile ? (
            <div className="p-3 rounded-xl flex items-center justify-between gap-3 border shadow-inner" style={{ background: 'rgba(34,197,94,0.1)', borderColor: 'rgba(34,197,94,0.3)' }}>
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                <div>
                  <span className="text-xs font-bold text-emerald-300 uppercase tracking-wider block">Voice Isolation Gate: ACTIVE</span>
                  <span className="text-xs text-emerald-100">Filtering calls using profile: <strong>{activeProfile.name}</strong></span>
                </div>
              </div>
              <button
                onClick={() => handleActivate(activeProfile.id, false)}
                className="text-xs px-2.5 py-1 rounded-lg font-medium transition-all bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40"
              >
                Turn Gate Off
              </button>
            </div>
          ) : (
            <div className="p-3 rounded-xl flex items-center justify-between gap-3 border" style={{ background: 'rgba(100,116,139,0.12)', borderColor: 'rgba(100,116,139,0.25)' }}>
              <div className="flex items-center gap-2.5">
                <ShieldOff className="w-4 h-4 text-slate-400" />
                <div>
                  <span className="text-xs font-semibold text-slate-300 block">Voice Gate: INACTIVE (Passthrough Mode)</span>
                  <span className="text-xs text-slate-400">All audio passes to transcription without biometric speaker gating.</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Flash Feedback Messages ── */}
        {(error || successMsg) && (
          <div className="mx-6 mt-3 px-4 py-2.5 rounded-xl text-xs font-medium flex items-center gap-2 animate-in fade-in"
            style={{
              background: error ? 'rgba(239,68,68,0.15)' : 'rgba(34,197,94,0.15)',
              border: `1px solid ${error ? 'rgba(239,68,68,0.35)' : 'rgba(34,197,94,0.35)'}`,
              color: error ? '#fca5a5' : '#86efac',
            }}>
            {error ? <AlertTriangle className="w-4 h-4 flex-shrink-0" /> : <CheckCircle className="w-4 h-4 flex-shrink-0" />}
            <span>{error || successMsg}</span>
          </div>
        )}

        {/* ── Modal Scrollable Body ── */}
        <div className="overflow-y-auto px-6 pb-6 pt-2 flex-1 space-y-5" style={{ scrollbarWidth: 'thin' }}>

          {/* ─── Profile Management List ───────────────────────────────────── */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {loading
                  ? <span className="inline-block w-20 h-3 rounded bg-slate-700/60 animate-pulse align-middle" />
                  : `Your Profiles (${profiles.length})`
                }
              </span>
              {!enrolling && (
                <button
                  onClick={() => {
                    setEnrolling(true);
                    setSentenceIdx(0);
                    setProfileName(`Profile ${profiles.length + 1}`);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all shadow-sm"
                  style={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', color: '#ffffff' }}
                >
                  <Plus className="w-3.5 h-3.5" /> New Voice Profile
                </button>
              )}
            </div>

            {/* ── Loading: skeleton shimmer cards ── */}
            {loading && (
              <div className="space-y-2.5">
                {[1, 2].map(i => (
                  <div key={i} className="rounded-xl p-3.5 border border-slate-800/80 bg-slate-900/40 animate-pulse">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-slate-700/60" />
                        <div className="space-y-1.5">
                          <div className="h-3.5 w-32 rounded bg-slate-700/60" />
                          <div className="h-2.5 w-20 rounded bg-slate-800/80" />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="h-7 w-20 rounded-lg bg-slate-700/60" />
                        <div className="h-7 w-20 rounded-lg bg-slate-700/60" />
                        <div className="h-7 w-24 rounded-lg bg-slate-700/60" />
                        <div className="h-7 w-7 rounded-lg bg-slate-800/80" />
                      </div>
                    </div>
                    <div className="mt-2.5 pt-1 border-t border-slate-800/60 flex gap-3">
                      <div className="h-2.5 w-28 rounded bg-slate-800/80" />
                      <div className="h-2.5 w-3 rounded bg-slate-800/60" />
                      <div className="h-2.5 w-24 rounded bg-slate-800/80" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!loading && profiles.length === 0 && !enrolling && (
              <div className="text-center py-8 px-4 rounded-xl border border-dashed border-slate-700/60 bg-slate-900/40">
                <Shield className="w-10 h-10 text-slate-600 mx-auto mb-2" />
                <h3 className="text-sm font-semibold text-slate-300">No Voice Profiles Enrolled</h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 mb-4">
                  Enroll your voice once by reading sample sentences. Your 512-D embedding is stored securely as a BLOB in MSSQL.
                </p>
                <button
                  onClick={() => {
                    setEnrolling(true);
                    setSentenceIdx(0);
                    setProfileName("Main Voice Profile");
                  }}
                  className="px-4 py-2 rounded-lg text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 transition-all shadow-md"
                >
                  Create Your First Profile
                </button>
              </div>
            )}

            <div className="space-y-2.5">
              {profiles.map(p => (
                <div
                  key={p.id}
                  className={`rounded-xl p-3.5 flex flex-col gap-2 transition-all border ${
                    p.is_active
                      ? 'bg-emerald-950/20 border-emerald-500/40 shadow-sm'
                      : 'bg-slate-900/40 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    {/* Profile Name & Edit */}
                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                      {p.is_active ? (
                        <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center flex-shrink-0">
                          <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        </div>
                      ) : (
                        <div className="w-7 h-7 rounded-lg bg-slate-800 flex items-center justify-center flex-shrink-0">
                          <User className="w-4 h-4 text-slate-400" />
                        </div>
                      )}

                      {editingId === p.id ? (
                        <div className="flex items-center gap-1.5 flex-1 max-w-xs">
                          <input
                            autoFocus
                            value={editName}
                            onChange={e => setEditName(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') handleRename(p.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="flex-1 bg-slate-950 border border-indigo-500/60 rounded px-2 py-1 text-xs text-white outline-none"
                            placeholder="Profile name"
                          />
                          <button
                            onClick={() => handleRename(p.id)}
                            className="text-xs px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => setEditingId(null)}
                            className="text-xs px-1.5 text-slate-400 hover:text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-semibold text-white truncate">{p.name}</span>
                          {p.is_legacy && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/35 flex-shrink-0">
                              ⚠️ Legacy (Re-enroll needed)
                            </span>
                          )}
                          <button
                            onClick={() => { setEditingId(p.id); setEditName(p.name); }}
                            className="opacity-40 hover:opacity-100 transition-opacity p-0.5 text-slate-400 hover:text-white"
                            title="Rename profile"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {/* 1-Click Re-enroll button for legacy or updating profile */}
                      <button
                        onClick={() => {
                          setProfileName(p.name);
                          setEnrolling(true);
                          setRecordingDone(false);
                          setWavBlob(null);
                          setAudioUrl(null);
                        }}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all border ${
                          p.is_legacy
                            ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/40 animate-pulse'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                        }`}
                        title="Re-record voice profile with VoxLock neural fingerprint"
                      >
                        <Mic className="w-3.5 h-3.5" /> {p.is_legacy ? 'Re-enroll (VoxLock)' : 'Re-record'}
                      </button>

                      {/* Test Voice Similarity */}
                      <button
                        onClick={() => {
                          if (p.is_legacy) {
                            flash('⚠️ This profile is from the legacy voice engine. Please click "Re-enroll (VoxLock)" to record a fresh sample.', true);
                            return;
                          }
                          handleVerify(p.id);
                        }}
                        disabled={verifying !== null}
                        title="Speak for 5 seconds to test your voice similarity against this profile"
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-all disabled:opacity-50 bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/30"
                      >
                        {verifying === p.id ? (
                          <span className="flex items-center gap-1 text-emerald-300 font-semibold animate-pulse">
                            <span className="animate-spin text-xs">⟳</span> Speak now: {verifyCountdown}s
                          </span>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5" /> Test Voice
                          </>
                        )}
                      </button>

                      {/* Activate / Deactivate Toggle */}
                      <button
                        onClick={() => handleActivate(p.id, !p.is_active)}
                        disabled={activatingId === p.id}
                        className={`flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold transition-all border ${
                          p.is_active
                            ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40'
                            : 'bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border-indigo-500/40'
                        } disabled:opacity-60 disabled:cursor-not-allowed`}
                      >
                        {activatingId === p.id ? (
                          <span className="flex items-center gap-1.5">
                            <svg className="animate-spin w-3.5 h-3.5" viewBox="0 0 24 24" fill="none">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"/>
                            </svg>
                            {p.is_active ? 'Deactivating…' : 'Activating…'}
                          </span>
                        ) : p.is_active ? (
                          <><ShieldOff className="w-3.5 h-3.5" /> Deactivate</>
                        ) : (
                          <><ShieldCheck className="w-3.5 h-3.5" /> Use This Profile</>
                        )}
                      </button>

                      {/* Delete */}
                      <button
                        onClick={() => handleDelete(p.id, p.name)}
                        disabled={deletingId === p.id}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Delete voice profile"
                      >
                        {deletingId === p.id ? (
                          <svg className="animate-spin w-3.5 h-3.5 text-red-400" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"/>
                          </svg>
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Profile Metadata */}
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800/60">
                    <div className="flex items-center gap-2">
                      <span>Created {fmtDate(p.created_at)}</span>
                      <span>•</span>
                      <span>Audio length: {fmtDur(p.duration_seconds)}</span>
                    </div>
                    {verifyResult && verifyResult.profileId === p.id && (
                      <span className={`font-semibold flex items-center gap-1.5 ${verifyResult.isAgent ? 'text-emerald-400' : 'text-red-400'}`}>
                        <span>Confidence: {Math.max(0, verifyResult.confidence)}%</span>
                        <span className="text-[10px] text-slate-400">(Cosine: {Math.max(0, verifyResult.sim).toFixed(3)})</span>
                        <span>{verifyResult.isAgent ? '✓ Match' : '✗ No Match'}</span>
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* ─── Guided Enrollment Panel ───────────────────────────────────── */}
          {enrolling && (
            <div className="rounded-2xl overflow-hidden border border-indigo-500/40 shadow-xl bg-slate-900/80">
              {/* Header */}
              <div className="px-5 py-3 flex items-center justify-between bg-indigo-950/40 border-b border-indigo-500/20">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-400" />
                  <span className="text-sm font-bold text-white">Enroll New Voice Profile</span>
                </div>
                <button
                  onClick={() => {
                    setEnrolling(false);
                    stopRecording();
                    setRecordingDone(false);
                    setWavBlob(null);
                    setAudioUrl(null);
                  }}
                  className="text-xs text-slate-400 hover:text-white transition-colors"
                >
                  Cancel
                </button>
              </div>

              <div className="p-5 space-y-4">
                {/* Profile Name Input */}
                <div>
                  <label className="block text-xs font-semibold mb-1 text-slate-300">
                    Profile Name
                  </label>
                  <input
                    value={profileName}
                    onChange={e => setProfileName(e.target.value)}
                    placeholder="e.g., Laptop Mic, Plantronics Headset, Morning Voice"
                    className="w-full bg-slate-950 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-sm text-white outline-none transition-all"
                  />
                </div>

                {/* Sentence Reader Carousel */}
                <div className="rounded-xl p-4 bg-indigo-950/30 border border-indigo-500/25 relative">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-indigo-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5 text-indigo-400" /> Read sentence aloud ({sentenceIdx + 1}/{ENROLLMENT_SENTENCES.length}):
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setSentenceIdx(i => (i - 1 + ENROLLMENT_SENTENCES.length) % ENROLLMENT_SENTENCES.length)}
                        className="p-1 rounded hover:bg-indigo-500/20 text-slate-400 hover:text-white transition-colors"
                        title="Previous sentence"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setSentenceIdx(i => (i + 1) % ENROLLMENT_SENTENCES.length)}
                        className="p-1 rounded hover:bg-indigo-500/20 text-slate-400 hover:text-white transition-colors"
                        title="Next sentence"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <p className="text-sm font-medium text-white italic leading-relaxed py-1 px-2 rounded bg-black/20 border border-white/5">
                    "{ENROLLMENT_SENTENCES[sentenceIdx]}"
                  </p>

                  <p className="text-[11px] text-slate-400 mt-2 flex items-center gap-1">
                    <Info className="w-3.5 h-3.5 text-indigo-400" /> Speak naturally. Record for 5–15 seconds to create a high-fidelity biometric embedding.
                  </p>
                </div>

                {/* Recording Controls & Visualizer */}
                <div className="flex flex-col items-center justify-center p-4 rounded-xl bg-slate-950/60 border border-slate-800">
                  {/* Visualizer bar when recording */}
                  {recording && (
                    <div className="w-full flex items-center justify-center gap-1 h-8 mb-3">
                      {[...Array(16)].map((_, i) => {
                        const height = Math.max(15, Math.min(100, audioLevel * (0.5 + Math.sin(i * 0.4) * 0.5)));
                        return (
                          <div
                            key={i}
                            className="w-1.5 rounded-full bg-gradient-to-t from-indigo-500 to-emerald-400 transition-all duration-75"
                            style={{ height: `${height}%` }}
                          />
                        );
                      })}
                    </div>
                  )}

                  {!recording && !recordingDone && (
                    <button
                      onClick={startRecording}
                      className="flex items-center gap-2 px-6 py-2.5 rounded-full font-bold text-sm text-white shadow-lg transition-all hover:scale-105 active:scale-95"
                      style={{
                        background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                        boxShadow: '0 0 25px rgba(99, 102, 241, 0.45)'
                      }}
                    >
                      <Mic className="w-4 h-4 animate-bounce" /> Start Voice Recording
                    </button>
                  )}

                  {recording && (
                    <div className="flex flex-col items-center gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold text-red-400">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                        Recording... {recSeconds}s
                        {recSeconds < 5 && <span className="text-xs text-slate-400 font-normal">({5 - recSeconds}s minimum)</span>}
                      </div>
                      <button
                        onClick={stopRecording}
                        className="flex items-center gap-1.5 px-5 py-2 rounded-full font-bold text-xs bg-red-500/20 hover:bg-red-500/30 text-red-200 border border-red-500/40 transition-all"
                      >
                        <Square className="w-3.5 h-3.5" /> Finish Recording
                      </button>
                    </div>
                  )}

                  {recordingDone && !uploading && (
                    <div className="flex flex-col items-center gap-3 w-full">
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                        <CheckCircle className="w-4 h-4" /> Captured {recSeconds} seconds of speech
                      </div>

                      {/* Preview Player */}
                      {audioUrl && (
                        <div className="flex items-center gap-2 w-full max-w-xs justify-center">
                          <button
                            onClick={togglePreview}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
                          >
                            {isPlayingPreview ? <Square className="w-3 h-3 text-red-400" /> : <Play className="w-3 h-3 text-emerald-400" />}
                            {isPlayingPreview ? 'Stop Preview' : 'Listen Preview'}
                          </button>
                          <audio
                            ref={audioPreviewRef}
                            src={audioUrl}
                            onEnded={() => setIsPlayingPreview(false)}
                            className="hidden"
                          />
                        </div>
                      )}

                      <div className="flex items-center gap-2 mt-1">
                        <button
                          onClick={startRecording}
                          className="px-4 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition-colors border border-slate-700"
                        >
                          <MicOff className="w-3 h-3 inline mr-1" /> Re-record
                        </button>
                        <button
                          onClick={handleEnroll}
                          disabled={recSeconds < 4 || !profileName.trim()}
                          className="flex items-center gap-1.5 px-5 py-1.5 rounded-lg text-xs font-bold text-white transition-all disabled:opacity-40 shadow-md"
                          style={{ background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)' }}
                        >
                          <CheckCircle className="w-3.5 h-3.5" /> Save &amp; Enrol Profile
                        </button>
                      </div>
                    </div>
                  )}

                  {uploading && (
                    <div className="flex items-center gap-2 text-sm text-indigo-300 animate-pulse">
                      <span className="animate-spin text-base">⟳</span> Computing 512-D embedding &amp; saving to MSSQL...
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ─── Explanatory Info Card ─────────────────────────────────────── */}
          <div className="rounded-xl p-4 bg-slate-900/40 border border-slate-800 text-xs text-slate-400 space-y-2">
            <h4 className="font-semibold text-slate-300 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-indigo-400" /> How Voice Biometrics Works in Ai-Voice-Analysis-Agent
            </h4>
            <ul className="space-y-1.5 list-disc list-inside text-slate-400 leading-relaxed">
              <li><strong className="text-slate-300">Zero Session Overhead:</strong> Once enrolled, your voice vector is cached directly into session memory in 0ms — no calibration needed on each call.</li>
              <li><strong className="text-slate-300">Multiple Profiles:</strong> Create distinct profiles for different headsets or work environments and switch between them at will.</li>
              <li><strong className="text-slate-300">Credit Protection:</strong> Background chatter and side-conversations are dropped at the frame boundary before reaching Azure STT, saving transcription tokens.</li>
              <li><strong className="text-slate-300">Selective Activation:</strong> When a profile is selected, biometric gating is ON; when deactivated, audio passes normally.</li>
            </ul>
          </div>

        </div>
      </div>
    </div>
  );
};

export default VoiceProfileModal;
