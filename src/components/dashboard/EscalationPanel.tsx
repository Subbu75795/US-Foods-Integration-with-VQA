import React, { useState, useEffect, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';
const SOCKET_PATH = import.meta.env.VITE_SOCKET_PATH || '/socket.io/';
const MANAGER_EMAIL = 'ravula.reddy3@lwpcoe.com';

interface ChatMessage {
  sender_name: string;
  sender_email: string;
  text: string;
  timestamp: string;
  is_manager: boolean;
}

interface ConversationMessage {
  sender: string;
  text: string;
  timestamp: string;
  emotion?: string;
}

interface Escalation {
  id: string;
  session_id: string;
  agent_name: string;
  agent_email: string;
  ticket_id: string;
  employee_name: string;
  employee_email: string;
  risk_level: string;
  conversation_snippet: string;
  timestamp: string;
  status: 'active' | 'acknowledged' | 'resolved';
  chat_messages: ChatMessage[];
  conversation_messages?: ConversationMessage[];
}

interface EscalationPanelProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserEmail: string;
  currentUserName: string;
  sessionId: string;
}

const EscalationPanel: React.FC<EscalationPanelProps> = ({
  isOpen,
  onClose,
  currentUserEmail,
  currentUserName,
  sessionId,
}) => {
  const [escalations, setEscalations] = useState<Escalation[]>([]);
  const [selectedEsc, setSelectedEsc] = useState<Escalation | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [loading, setLoading] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const isManager = currentUserEmail === MANAGER_EMAIL;
  const [activeTab, setActiveTab] = useState<'transcript' | 'chat'>('transcript');

  useEffect(() => {
    setActiveTab('transcript');
  }, [selectedEsc?.id]);

  // Connect to socket and subscribe to escalation events
  useEffect(() => {
    if (!isOpen) return;

    const socket = io(SOCKET_URL, {
      path: SOCKET_PATH,
      transports: ['polling', 'websocket'],
      query: {
        session_id: sessionId,
        role: isManager ? 'manager' : 'agent',
        user_email: currentUserEmail,
      },
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      // Explicitly join manager room ONLY if manager
      if (isManager) {
        socket.emit('join_manager_room', { user_email: currentUserEmail });
      }
    });

    socket.on('disconnect', () => setSocketConnected(false));

    socket.on('all_escalations', (data: { escalations: Escalation[] }) => {
      setEscalations(data.escalations || []);
    });

    socket.on('new_escalation', (esc: Escalation) => {
      setEscalations(prev => {
        const exists = prev.find(e => e.id === esc.id);
        if (exists) {
          return prev.map(e => e.id === esc.id ? esc : e);
        }
        return [esc, ...prev];
      });
      setSelectedEsc(prev => (prev && prev.id === esc.id ? esc : prev));
    });

    socket.on('escalation_chat_message', (data: { escalation_id: string; message: ChatMessage }) => {
      setEscalations(prev =>
        prev.map(e =>
          e.id === data.escalation_id
            ? { ...e, chat_messages: [...e.chat_messages, data.message] }
            : e
        )
      );
      setSelectedEsc(prev =>
        prev && prev.id === data.escalation_id
          ? { ...prev, chat_messages: [...prev.chat_messages, data.message] }
          : prev
      );
    });

    socket.on('escalation_status_update', (data: { escalation_id: string; status: string }) => {
      setEscalations(prev =>
        prev.map(e => (e.id === data.escalation_id ? { ...e, status: data.status as any } : e))
      );
      setSelectedEsc(prev =>
        prev && prev.id === data.escalation_id ? { ...prev, status: data.status as any } : prev
      );
    });

    // Fetch existing escalations on open
    fetchEscalations();

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [isOpen, currentUserEmail, sessionId]);

  // Auto-scroll chat to bottom
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedEsc?.chat_messages]);

  const fetchEscalations = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/escalations?user_email=${encodeURIComponent(currentUserEmail)}`);
      const data = await res.json();
      if (data.success) setEscalations(data.escalations || []);
    } catch (e) {
      console.error('[EscalationPanel] Fetch error:', e);
    } finally {
      setLoading(false);
    }
  };

  const sendChatMessage = async () => {
    if (!chatInput.trim() || !selectedEsc) return;
    setSendingChat(true);
    try {
      await fetch(`${BACKEND_URL}/api/escalation-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          escalation_id: selectedEsc.id,
          sender_name: currentUserName,
          sender_email: currentUserEmail,
          text: chatInput.trim(),
          is_manager: isManager,
          timestamp: new Date().toISOString(),
        }),
      });
      setChatInput('');
    } catch (e) {
      console.error('[EscalationPanel] Chat send error:', e);
    } finally {
      setSendingChat(false);
    }
  };

  const acknowledgeEscalation = async (escId: string, status: string) => {
    try {
      await fetch(`${BACKEND_URL}/api/escalation-acknowledge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ escalation_id: escId, status }),
      });
    } catch (e) {
      console.error('[EscalationPanel] Acknowledge error:', e);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return { bg: 'rgba(239,68,68,0.2)', color: '#fca5a5', border: 'rgba(239,68,68,0.4)', text: '🔴 Active' };
      case 'acknowledged':
        return { bg: 'rgba(251,191,36,0.2)', color: '#fbbf24', border: 'rgba(251,191,36,0.4)', text: '🟡 Acknowledged' };
      case 'resolved':
        return { bg: 'rgba(34,197,94,0.2)', color: '#86efac', border: 'rgba(34,197,94,0.4)', text: '🟢 Resolved' };
      default:
        return { bg: 'rgba(100,116,139,0.2)', color: '#94a3b8', border: 'rgba(100,116,139,0.4)', text: status };
    }
  };

  const formatTime = (ts: string) => {
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return ts;
    }
  };

  const formatDate = (ts: string) => {
    try {
      return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return ts;
    }
  };

  if (!isOpen) return null;

  const activeCount = escalations.filter(e => e.status === 'active').length;

  return (
    <div
      className="fixed inset-0 z-[999] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(6px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="relative flex flex-col rounded-2xl overflow-hidden shadow-2xl"
        style={{
          width: '90vw',
          maxWidth: '1100px',
          height: '80vh',
          background: 'linear-gradient(160deg, #0f172a 0%, #1a2740 60%, #0f1e35 100%)',
          border: '1px solid rgba(59,130,246,0.25)',
          boxShadow: '0 0 60px rgba(59,130,246,0.15), 0 25px 50px rgba(0,0,0,0.5)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{ borderBottom: '1px solid rgba(255,255,255,0.08)', background: 'rgba(15,23,42,0.8)' }}
        >
          <div className="flex items-center gap-3">
            <div
              className="flex items-center justify-center w-9 h-9 rounded-lg"
              style={{ background: 'rgba(239,68,68,0.2)', border: '1px solid rgba(239,68,68,0.4)' }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fca5a5" strokeWidth="2">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </div>
            <div>
              <h2 className="text-lg font-bold" style={{ color: '#f1f5f9' }}>
                Escalation Center
              </h2>
              <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
                {isManager ? `Manager View • ${currentUserEmail}` : `Agent View`}
                {' · '}
                <span className={activeCount > 0 ? 'text-red-400' : 'text-emerald-400'}>
                  {activeCount} active escalation{activeCount !== 1 ? 's' : ''}
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div
              className="flex items-center gap-1.5 px-2 py-1 rounded-full text-xs"
              style={{
                background: socketConnected ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
                color: socketConnected ? '#86efac' : '#fca5a5',
                border: `1px solid ${socketConnected ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)'}`,
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: socketConnected ? '#22c55e' : '#ef4444', display: 'inline-block' }}
              />
              {socketConnected ? 'Live' : 'Connecting...'}
            </div>
            <button
              onClick={fetchEscalations}
              className="px-3 py-1.5 rounded-lg text-xs font-medium transition-all hover:opacity-80"
              style={{ background: 'rgba(59,130,246,0.2)', color: '#93c5fd', border: '1px solid rgba(59,130,246,0.3)' }}
            >
              ↻ Refresh
            </button>
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-lg transition-all hover:opacity-80"
              style={{ background: 'rgba(239,68,68,0.15)', color: '#fca5a5', border: '1px solid rgba(239,68,68,0.3)' }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Body: two-panel layout */}
        <div className="flex flex-1 overflow-hidden">
          {/* Left: Escalation list */}
          <div
            className="w-80 flex-shrink-0 flex flex-col overflow-hidden"
            style={{ borderRight: '1px solid rgba(255,255,255,0.08)' }}
          >
            <div className="px-4 py-3 text-xs font-semibold uppercase tracking-wider" style={{ color: 'rgba(255,255,255,0.4)' }}>
              Tenant Escalations ({escalations.length})
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-2">
              {loading ? (
                <div className="flex items-center justify-center h-32">
                  <div className="animate-spin w-6 h-6 rounded-full border-2 border-blue-400 border-t-transparent" />
                </div>
              ) : escalations.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-32 text-center px-4">
                  <div className="text-3xl mb-2">✅</div>
                  <p className="text-sm" style={{ color: 'rgba(255,255,255,0.4)' }}>No escalations in the tenant</p>
                </div>
              ) : (
                [...escalations].reverse().map(esc => {
                  const badge = getStatusBadge(esc.status);
                  const isSelected = selectedEsc?.id === esc.id;
                  const unreadCount = esc.chat_messages.length;
                  return (
                    <button
                      key={esc.id}
                      onClick={() => setSelectedEsc(esc)}
                      className="w-full text-left rounded-xl p-3 transition-all"
                      style={{
                        background: isSelected
                          ? 'rgba(59,130,246,0.18)'
                          : 'rgba(255,255,255,0.04)',
                        border: `1px solid ${isSelected ? 'rgba(59,130,246,0.5)' : 'rgba(255,255,255,0.07)'}`,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <span className="text-xs font-bold" style={{ color: '#93c5fd' }}>{esc.id}</span>
                        <span
                          className="text-[10px] px-2 py-0.5 rounded-full font-medium flex-shrink-0"
                          style={{ background: badge.bg, color: badge.color, border: `1px solid ${badge.border}` }}
                        >
                          {badge.text}
                        </span>
                      </div>
                      <div className="text-xs font-semibold mb-0.5" style={{ color: '#e2e8f0' }}>
                        Ticket: {esc.ticket_id}
                      </div>
                      <div className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
                        Agent: {esc.agent_name}
                      </div>
                      <div className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
                        Employee: {esc.employee_name}
                      </div>
                      <div className="flex items-center justify-between mt-1.5">
                        <span className="text-[10px]" style={{ color: 'rgba(255,255,255,0.35)' }}>
                          {formatDate(esc.timestamp)}
                        </span>
                        {unreadCount > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(59,130,246,0.3)', color: '#93c5fd' }}>
                            {unreadCount} msg{unreadCount !== 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Escalation detail + chat */}
          {selectedEsc ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Escalation detail header */}
              <div className="px-5 py-4 flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold" style={{ color: '#f1f5f9' }}>{selectedEsc.id}</h3>
                      {(() => {
                        const b = getStatusBadge(selectedEsc.status);
                        return (
                          <span className="text-xs px-2 py-0.5 rounded-full font-medium"
                            style={{ background: b.bg, color: b.color, border: `1px solid ${b.border}` }}>
                            {b.text}
                          </span>
                        );
                      })()}
                    </div>
                    <p className="text-xs mt-0.5" style={{ color: 'rgba(255,255,255,0.4)' }}>
                      Triggered {formatDate(selectedEsc.timestamp)}
                    </p>
                  </div>
                  {isManager && selectedEsc.status !== 'resolved' && (
                    <div className="flex gap-2">
                      {selectedEsc.status === 'active' && (
                        <button
                          onClick={() => acknowledgeEscalation(selectedEsc.id, 'acknowledged')}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium transition-all hover:opacity-80"
                          style={{ background: 'rgba(251,191,36,0.2)', color: '#fbbf24', border: '1px solid rgba(251,191,36,0.4)' }}
                        >
                          Acknowledge
                        </button>
                      )}
                      <button
                        onClick={() => acknowledgeEscalation(selectedEsc.id, 'resolved')}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium transition-all hover:opacity-80"
                        style={{ background: 'rgba(34,197,94,0.2)', color: '#86efac', border: '1px solid rgba(34,197,94,0.4)' }}
                      >
                        Mark Resolved
                      </button>
                    </div>
                  )}
                </div>

                {/* Info grid */}
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { label: 'Ticket', value: selectedEsc.ticket_id },
                    { label: 'Risk Level', value: selectedEsc.risk_level },
                    { label: 'Agent', value: `${selectedEsc.agent_name} (${selectedEsc.agent_email})` },
                    { label: 'Employee', value: `${selectedEsc.employee_name}` },
                  ].map(({ label, value }) => (
                    <div key={label} className="rounded-lg p-2" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                      <div className="text-[10px] uppercase tracking-wider mb-0.5" style={{ color: 'rgba(255,255,255,0.35)' }}>{label}</div>
                      <div className="text-xs font-medium" style={{ color: '#e2e8f0' }}>{value}</div>
                    </div>
                  ))}
                </div>

                {/* Tab selector buttons */}
                <div className="flex gap-2 mt-4 flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '8px' }}>
                  <button
                    onClick={() => setActiveTab('transcript')}
                    className="px-4 py-2 text-xs font-semibold rounded-lg transition-all"
                    style={{
                      background: activeTab === 'transcript' ? 'rgba(59,130,246,0.25)' : 'transparent',
                      color: activeTab === 'transcript' ? '#f1f5f9' : 'rgba(255,255,255,0.4)',
                      border: activeTab === 'transcript' ? '1px solid rgba(59,130,246,0.5)' : '1px solid transparent',
                      boxShadow: activeTab === 'transcript' ? '0 0 10px rgba(59,130,246,0.15)' : 'none'
                    }}
                  >
                    📝 Call Transcript
                  </button>
                  <button
                    onClick={() => setActiveTab('chat')}
                    className="px-4 py-2 text-xs font-semibold rounded-lg transition-all relative"
                    style={{
                      background: activeTab === 'chat' ? 'rgba(59,130,246,0.25)' : 'transparent',
                      color: activeTab === 'chat' ? '#f1f5f9' : 'rgba(255,255,255,0.4)',
                      border: activeTab === 'chat' ? '1px solid rgba(59,130,246,0.5)' : '1px solid transparent',
                      boxShadow: activeTab === 'chat' ? '0 0 10px rgba(59,130,246,0.15)' : 'none'
                    }}
                  >
                    💬 Manager Chat
                    {selectedEsc.chat_messages.length > 0 && activeTab !== 'chat' && (
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-blue-500 rounded-full animate-pulse border border-[#0f172a]" />
                    )}
                  </button>
                </div>
              </div>

              {/* Tab 1: Call Transcript */}
              {activeTab === 'transcript' && (
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                  {(!selectedEsc.conversation_messages || selectedEsc.conversation_messages.length === 0) ? (
                    <div className="flex flex-col items-center justify-center h-full text-center py-10">
                      <div className="text-4xl mb-2">🎙️</div>
                      <p className="text-sm" style={{ color: 'rgba(255,255,255,0.35)' }}>No transcript available yet.</p>
                    </div>
                  ) : (
                    selectedEsc.conversation_messages.map((msg, i) => {
                      const isEmployee = msg.sender === 'Employee';
                      const NEGATIVE_EMOTIONS = new Set([
                        'angry', 'anger', 'frustrated', 'frustration',
                        'sad', 'sadness', 'fear', 'disgust',
                        'anxious', 'anxiety', 'negative', 'distressed', 'annoyed'
                      ]);
                      const emotionLower = msg.emotion?.toLowerCase() || '';
                      const isNegative = NEGATIVE_EMOTIONS.has(emotionLower);
                      
                      return (
                        <div key={i} className={`flex ${isEmployee ? 'justify-start' : 'justify-end'}`}>
                          <div
                            className="max-w-[75%] rounded-2xl px-4 py-3"
                            style={{
                              background: isNegative
                                ? 'linear-gradient(135deg, rgba(239, 68, 68, 0.25), rgba(185, 28, 28, 0.15))'
                                : isEmployee
                                  ? 'rgba(255, 255, 255, 0.05)'
                                  : 'linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(30, 58, 138, 0.15))',
                              border: isNegative
                                ? '1px solid rgba(239, 68, 68, 0.5)'
                                : isEmployee
                                  ? '1px solid rgba(255, 255, 255, 0.08)'
                                  : '1px solid rgba(59, 130, 246, 0.3)',
                              boxShadow: isNegative
                                ? '0 0 15px rgba(239, 68, 68, 0.15)'
                                : 'none'
                            }}
                          >
                            <div className="flex items-center justify-between gap-4 mb-1">
                              <span className="text-[11px] font-semibold" style={{ color: isNegative ? '#fca5a5' : isEmployee ? '#d8b4fe' : '#93c5fd' }}>
                                {isEmployee ? '👤 Employee' : '🎧 Agent'}
                              </span>
                              {msg.emotion && (
                                <span
                                  className="text-[10px] px-2 py-0.5 rounded-full font-medium"
                                  style={{
                                    background: isNegative ? 'rgba(239, 68, 68, 0.3)' : 'rgba(255, 255, 255, 0.1)',
                                    color: isNegative ? '#fca5a5' : 'rgba(255, 255, 255, 0.6)',
                                    border: isNegative ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid transparent'
                                  }}
                                >
                                  {isNegative ? '⚠️ ' : ''}{msg.emotion}
                                </span>
                              )}
                            </div>
                            <p className="text-sm mt-1" style={{ color: '#f1f5f9', lineHeight: '1.4' }}>
                              {msg.text}
                            </p>
                            <div className="text-[9px] text-right mt-1.5" style={{ color: 'rgba(255,255,255,0.3)' }}>
                              {formatTime(msg.timestamp)}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* Tab 2: Manager Chat */}
              {activeTab === 'chat' && (
                <>
                  <div className="flex-1 overflow-y-auto px-5 py-3 space-y-3">
                    {selectedEsc.chat_messages.length === 0 ? (
                      <div className="flex flex-col items-center justify-center h-full text-center">
                        <div className="text-4xl mb-2">💬</div>
                        <p className="text-sm" style={{ color: 'rgba(255,255,255,0.35)' }}>No messages yet. Start the conversation.</p>
                      </div>
                    ) : (
                      selectedEsc.chat_messages.map((msg, i) => {
                        const isSelf = msg.sender_email === currentUserEmail;
                        return (
                          <div key={i} className={`flex ${isSelf ? 'justify-end' : 'justify-start'}`}>
                            <div
                              className="max-w-[70%] rounded-2xl px-4 py-2.5"
                              style={{
                                background: isSelf
                                  ? 'linear-gradient(135deg, rgba(59,130,246,0.5), rgba(99,102,241,0.4))'
                                  : msg.is_manager
                                    ? 'linear-gradient(135deg, rgba(251,191,36,0.2), rgba(245,158,11,0.15))'
                                    : 'rgba(255,255,255,0.07)',
                                border: isSelf
                                  ? '1px solid rgba(59,130,246,0.4)'
                                  : msg.is_manager
                                    ? '1px solid rgba(251,191,36,0.3)'
                                    : '1px solid rgba(255,255,255,0.1)',
                              }}
                            >
                              <div className="flex items-center gap-2 mb-1">
                                <span className="text-[11px] font-semibold" style={{ color: isSelf ? '#93c5fd' : msg.is_manager ? '#fbbf24' : '#94a3b8' }}>
                                  {msg.is_manager ? '👔 ' : ''}{msg.sender_name}
                                  {msg.is_manager && !isSelf ? ' (Manager)' : ''}
                                </span>
                                <span className="text-[10px]" style={{ color: 'rgba(255,255,255,0.3)' }}>{formatTime(msg.timestamp)}</span>
                              </div>
                              <p className="text-sm" style={{ color: '#e2e8f0' }}>{msg.text}</p>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Chat input */}
                  <div className="px-5 py-3 flex-shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={chatInput}
                        onChange={e => setChatInput(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); } }}
                        placeholder={isManager ? 'Reply as Manager...' : 'Message to manager...'}
                        className="flex-1 rounded-xl px-4 py-2.5 text-sm outline-none transition-all"
                        style={{
                          background: 'rgba(255,255,255,0.06)',
                          border: '1px solid rgba(255,255,255,0.12)',
                          color: '#f1f5f9',
                        }}
                        disabled={sendingChat}
                      />
                      <button
                        onClick={sendChatMessage}
                        disabled={sendingChat || !chatInput.trim()}
                        className="px-4 py-2.5 rounded-xl font-semibold text-sm transition-all flex items-center gap-2 disabled:opacity-40"
                        style={{
                          background: 'linear-gradient(135deg, rgba(59,130,246,0.8), rgba(99,102,241,0.7))',
                          color: '#fff',
                          border: '1px solid rgba(99,102,241,0.5)',
                        }}
                      >
                        {sendingChat ? (
                          <span className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        ) : (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="white">
                            <path d="M22 2L11 13M22 2L15 22 11 13 2 9l20-7z" stroke="white" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                        Send
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center" style={{ color: 'rgba(255,255,255,0.3)' }}>
              <div className="text-6xl mb-4">⚠️</div>
              <p className="text-base font-medium">Select an escalation to view details</p>
              <p className="text-sm mt-1">All tenant escalations are shown on the left</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default EscalationPanel;
