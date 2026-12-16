import React, { useState, useEffect } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Monitor,
  MessageSquare,
  Sparkles,
  Activity,
  Volume2,
  Users
} from 'lucide-react';

export default function TeamsCallModal({ isOpen, onClose, user, agentName = 'VQA Support Agent' }) {
  if (!isOpen) return null;

  const [callDuration, setCallDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOn, setIsVideoOn] = useState(false);
  const [sentiment, setSentiment] = useState('Positive');
  const [speakingRate, setSpeakingRate] = useState(140);
  const [energy, setEnergy] = useState(58);

  useEffect(() => {
    const timer = setInterval(() => {
      setCallDuration((prev) => prev + 1);
      // Realistic simulation of speech metrics
      setEnergy(Math.floor(45 + Math.random() * 25));
      setSpeakingRate(Math.floor(130 + Math.random() * 20));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatTime = (secs) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
      <div className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-[#1f1f28] text-white shadow-2xl border border-gray-700/60">
        {/* Teams Call Top Header */}
        <div className="flex h-14 items-center justify-between border-b border-gray-800 bg-[#292838] px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-3 w-3 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-semibold text-sm text-gray-200">
              Microsoft Teams Audio Call • VQA Quality Assurance Stream
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-black/30 px-3 py-1 font-mono text-xs font-bold text-emerald-400 border border-emerald-500/20">
              {formatTime(callDuration)}
            </span>
          </div>
        </div>

        {/* Call Stage Area */}
        <div className="relative flex flex-1 flex-col items-center justify-center p-8 bg-gradient-to-b from-[#1b1a24] to-[#121118]">
          {/* Avatar Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 w-full max-w-2xl">
            {/* Employee Card */}
            <div className="flex flex-col items-center justify-center rounded-2xl bg-white/5 border border-white/10 p-6 shadow-inner relative overflow-hidden">
              <div className="relative mb-4">
                <div className="flex h-24 w-24 items-center justify-center rounded-full bg-[#5b5fc7] text-2xl font-bold text-white shadow-lg ring-4 ring-[#5b5fc7]/40">
                  {user?.avatarInitials || 'SA'}
                </div>
                {!isMuted && (
                  <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-white shadow">
                    <Mic size={14} />
                  </span>
                )}
              </div>
              <h3 className="font-bold text-base text-white">{user?.displayName || 'SA20608882'}</h3>
              <p className="text-xs text-gray-400 mt-0.5">{user?.email}</p>
              <span className="mt-2 text-[10px] uppercase font-bold tracking-wider text-violet-300 bg-violet-900/40 px-2.5 py-0.5 rounded-full border border-violet-500/20">
                Employee (Caller)
              </span>

              {/* Dynamic Waveform */}
              <div className="mt-5 flex items-center gap-1 h-6">
                {[1, 2, 3, 4, 5, 6, 7].map((i) => (
                  <span
                    key={i}
                    className="w-1 rounded-full bg-emerald-400"
                    style={{
                      height: isMuted ? '4px' : `${Math.sin((callDuration + i) * 1.5) * 12 + 14}px`,
                      transition: 'height 0.2s ease'
                    }}
                  />
                ))}
              </div>
            </div>

            {/* VQA Live Agent Card */}
            <div className="flex flex-col items-center justify-center rounded-2xl bg-white/5 border border-white/10 p-6 shadow-inner relative overflow-hidden">
              <div className="relative mb-4">
                <div className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-tr from-emerald-600 to-teal-500 text-2xl font-bold text-white shadow-lg ring-4 ring-emerald-500/30">
                  QA
                </div>
                <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-white shadow">
                  <Headphones size={14} />
                </span>
              </div>
              <h3 className="font-bold text-base text-white">{agentName}</h3>
              <p className="text-xs text-emerald-400 mt-0.5">VQA Quality Assurance Agent</p>
              <span className="mt-2 text-[10px] uppercase font-bold tracking-wider text-emerald-300 bg-emerald-900/40 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                Agent (Connected)
              </span>

              {/* Dynamic Waveform */}
              <div className="mt-5 flex items-center gap-1 h-6">
                {[1, 2, 3, 4, 5, 6, 7].map((i) => (
                  <span
                    key={i}
                    className="w-1 rounded-full bg-[#5b5fc7]"
                    style={{
                      height: `${Math.cos((callDuration + i) * 1.3) * 10 + 13}px`,
                      transition: 'height 0.2s ease'
                    }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Real-time VQA Telemetry Bar */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4 rounded-xl bg-black/40 border border-white/10 px-5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <Sparkles size={14} className="text-amber-400" />
              <span className="text-gray-400">Live Sentiment:</span>
              <span className="font-bold text-emerald-400">{sentiment} (92%)</span>
            </div>
            <span className="text-gray-600">|</span>
            <div className="flex items-center gap-2">
              <Volume2 size={14} className="text-blue-400" />
              <span className="text-gray-400">Energy:</span>
              <span className="font-mono text-white">{energy} dB</span>
            </div>
            <span className="text-gray-600">|</span>
            <div className="flex items-center gap-2">
              <Activity size={14} className="text-purple-400" />
              <span className="text-gray-400">Rate:</span>
              <span className="font-mono text-white">{speakingRate} WPM</span>
            </div>
          </div>
        </div>

        {/* Bottom Call Controls Toolbar */}
        <div className="flex h-20 items-center justify-center gap-4 border-t border-gray-800 bg-[#292838] px-6">
          <button
            onClick={() => setIsMuted(!isMuted)}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
              isMuted
                ? 'bg-rose-500/20 text-rose-400 border border-rose-500/50 hover:bg-rose-500/30'
                : 'bg-white/10 text-white hover:bg-white/20'
            }`}
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? <MicOff size={18} /> : <Mic size={18} />}
          </button>

          <button
            onClick={() => setIsVideoOn(!isVideoOn)}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
              isVideoOn
                ? 'bg-white/20 text-white hover:bg-white/30'
                : 'bg-white/10 text-gray-400 hover:bg-white/20'
            }`}
            title={isVideoOn ? 'Turn Camera Off' : 'Turn Camera On'}
          >
            {isVideoOn ? <Video size={18} /> : <VideoOff size={18} />}
          </button>

          <button
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-gray-400 hover:bg-white/20 transition-colors"
            title="Share Screen"
          >
            <Monitor size={18} />
          </button>

          {/* End Call Button */}
          <button
            onClick={onClose}
            className="flex h-11 items-center gap-2 rounded-full bg-red-600 hover:bg-red-700 px-6 font-semibold text-white shadow-lg shadow-red-600/30 transition-all cursor-pointer"
            title="End Call"
          >
            <PhoneOff size={18} />
            <span className="text-xs">End Call</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function Headphones(props) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" />
    </svg>
  );
}
