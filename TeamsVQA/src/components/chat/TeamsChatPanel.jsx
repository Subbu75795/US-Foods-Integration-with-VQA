import React, { useState, useEffect, useRef } from 'react';
import {
  Bot,
  User,
  PhoneCall,
  Headphones,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  Clock,
  MoreHorizontal,
  RefreshCw,
  Info,
  Radio,
  X
} from 'lucide-react';
import TeamsChatInput from './TeamsChatInput';
import TeamsAdaptiveCard from '../cards/TeamsAdaptiveCard';
import { teamsApi } from '../../data/teamsApi';

export default function TeamsChatPanel({
  session,
  user,
  onStartCall,
  onNotify
}) {
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTransfer, setActiveTransfer] = useState(null);
  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Poll for new messages (especially live agent replies from VQA dashboard)
  useEffect(() => {
    let timer;
    const fetchLatest = async () => {
      if (!session?.id) return;
      try {
        const msgs = await teamsApi.getSession(session.id);
        if (msgs?.messages) {
          setMessages(msgs.messages);
        }
      } catch { }

      // Check active CQA transfers
      try {
        const transfers = await teamsApi.getCqaRequests();
        const active = (transfers || []).find((t) => t.sessionId === session?.id && t.status !== 'closed');
        setActiveTransfer(active || null);
      } catch { }
    };

    fetchLatest();
    timer = setInterval(fetchLatest, 1800);
    return () => clearInterval(timer);
  }, [session?.id]);

  useEffect(() => {
    scrollToBottom();
  }, [messages, activeTransfer]);

  // Initial welcome message if conversation is fresh
  useEffect(() => {
    if (messages.length === 0 && session?.id) {
      setMessages([
        {
          id: 'welcome',
          role: 'assistant',
          senderName: 'VQA Support Bot',
          createdAt: new Date().toISOString(),
          text: `**Hi ${user?.name || 'SA20608882'} 👋**\n\nI am your **Microsoft Teams VQA Assistant**. I can help you resolve IT hardware, network, software, and HR queries directly inside Teams, or seamlessly connect you with a **VQA Live Quality Assurance Agent** with live speech, pitch, and emotion monitoring.\n\nType your query below or click **Connect Live Agent** to test the VQA handoff!`,
          quickActions: ['🎧 Connect to VQA Live Agent', 'Clear Teams Cache', 'Password Reset']
        }
      ]);
    }
  }, [session?.id]);

  const handleSendMessage = async (text) => {
    if (!text.trim()) return;

    // Optimistic UI update
    const tempUserMsg = {
      id: Date.now(),
      role: 'user',
      senderName: user?.name || 'SA20608882',
      text: text.trim(),
      createdAt: new Date().toISOString()
    };
    setMessages((prev) => [...prev, tempUserMsg]);
    setIsLoading(true);

    try {
      if (activeTransfer && activeTransfer.status === 'accepted') {
        // Send directly into CQA transfer thread
        await teamsApi.sendCqaMessage(activeTransfer.id, text.trim(), 'employee');
        onNotify?.('Message sent to VQA Live Agent');
      } else {
        const res = await teamsApi.respond(session?.id || 1, text.trim());
        if (res?.assistantMessage) {
          setMessages((prev) => [...prev, res.assistantMessage]);
        }
        if (res?.session) {
          // Check if handoff was triggered
          const transfers = await teamsApi.getCqaRequests();
          const active = (transfers || []).find((t) => t.sessionId === (session?.id || 1) && t.status !== 'closed');
          setActiveTransfer(active || null);
        }
      }
    } catch (err) {
      console.error(err);
      onNotify?.(`Error: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRequestLiveTransfer = async (issueText = 'Employee requesting live assistance') => {
    try {
      setIsLoading(true);
      const transfer = await teamsApi.createCqaTransfer(
        session?.id || 1,
        issueText,
        user?.name || 'SA20608882',
        user?.email || 'SA20608882@wipro.com'
      );
      setActiveTransfer(transfer);
      onNotify?.('Live transfer request sent to VQA Dashboard (Port 5173)!');

      // Add system confirmation message in chat
      const sysMsg = {
        id: Date.now(),
        role: 'assistant',
        senderName: 'VQA Transfer System',
        createdAt: new Date().toISOString(),
        text: `🎧 **Live Agent Transfer Initiated**\n\nTicket **${transfer?.ticketId || 'INC0010001'}** created.\nYour request has been delivered to the **VQA Agent Dashboard** at **http://localhost:5173**.\n\nPlease wait a moment for the VQA agent to click **Accept** on the Incoming Transfer banner.`,
        quickActions: ['Check Transfer Status', 'Open VQA Dashboard']
      };
      setMessages((prev) => [...prev, sysMsg]);
    } catch (err) {
      onNotify?.(`Transfer failed: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCloseTransfer = async () => {
    if (!activeTransfer) return;
    try {
      await teamsApi.closeCqaTransfer(activeTransfer.id);
      setActiveTransfer(null);
      onNotify?.('Live transfer session concluded');
    } catch (err) {
      onNotify?.(`Close error: ${err.message}`);
    }
  };

  return (
    <div className="flex flex-1 flex-col h-full bg-[#f5f5f7] min-w-0 select-text">
      {/* Teams Chat Header */}
      <div className="flex h-14 flex-shrink-0 items-center justify-between border-b border-[#e1dfdd] bg-white px-5 select-none">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-tr from-[#5b5fc7] to-[#444791] text-white shadow-sm font-bold text-xs">
              <Bot size={20} />
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate font-bold text-sm text-[#242424]">
                VQA Support Assistant
              </h3>
              <span className="flex items-center gap-0.5 rounded bg-violet-100 px-1.5 py-0.2 text-[10px] font-bold text-[#5b5fc7]">
                <ShieldCheck size={11} /> TEAMS BOT
              </span>
            </div>
            <p className="text-[11px] text-gray-500">
              Active in Teams • Direct Line Connected to Copilot &amp; VQA Agent
            </p>
          </div>
        </div>

        {/* Header Action Buttons */}
        <div className="flex items-center gap-2">
          {/* Live Agent Status */}
          {activeTransfer ? (
            <div className="flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-300 px-3 py-1 text-xs text-emerald-800 font-semibold shadow-sm animate-pulse">
              <Radio size={13} className="text-emerald-600" />
              <span>
                {activeTransfer.status === 'accepted'
                  ? 'Live Agent Connected'
                  : 'Transfer Pending VQA Acceptance...'}
              </span>
              <button
                onClick={handleCloseTransfer}
                title="End Live Transfer"
                className="ml-1 text-emerald-700 hover:text-red-600 cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            <button
              onClick={() => handleRequestLiveTransfer('Request to speak with live agent')}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors cursor-pointer"
              title="Escalate chat to a Live Agent on VQA Dashboard"
            >
              <Headphones size={13} />
              <span className="hidden sm:inline">Connect VQA Agent</span>
            </button>
          )}

          {/* Voice Call Button */}
          <button
            onClick={onStartCall}
            className="flex items-center gap-1.5 rounded-lg bg-[#5b5fc7] hover:bg-[#4f52b2] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors cursor-pointer"
            title="Start live audio voice call with VQA"
          >
            <PhoneCall size={13} />
            <span className="hidden sm:inline">Teams Voice Call</span>
          </button>
        </div>
      </div>

      {/* Live Agent Banner when Transfer is Active */}
      {activeTransfer && (
        <div className="bg-gradient-to-r from-emerald-600 to-teal-700 px-4 py-2 text-white text-xs font-medium flex items-center justify-between shadow-md">
          <div className="flex items-center gap-2">
            <Radio size={14} className="animate-ping" />
            <span>
              <strong>VQA Contact Quality Assurance Live Channel:</strong>{' '}
              {activeTransfer.status === 'accepted'
                ? 'An agent is chatting with you live from the VQA Dashboard.'
                : 'Routing your request to the next available VQA Agent...'}
            </span>
          </div>
          <a
            href="http://localhost:5173"
            target="_blank"
            rel="noopener noreferrer"
            className="underline text-emerald-100 hover:text-white font-bold"
          >
            View in VQA Dashboard ↗
          </a>
        </div>
      )}

      {/* Messages Thread */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
        {messages.map((msg, index) => {
          const isUser = msg.role === 'user';
          const isAgent = msg.role === 'assistant' && (msg.senderName?.includes('Agent') || msg.text?.includes('Live Agent'));
          const formattedTime = msg.createdAt
            ? new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : 'Just now';

          return (
            <div
              key={msg.id || index}
              className={`flex w-full ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`flex max-w-[85%] sm:max-w-[75%] gap-2.5 ${
                  isUser ? 'flex-row-reverse' : 'flex-row'
                }`}
              >
                {/* Avatar */}
                <div className="flex-shrink-0 mt-1">
                  {isUser ? (
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#5b5fc7] text-white text-xs font-bold shadow-sm">
                      {user?.avatarInitials || 'SA'}
                    </div>
                  ) : isAgent ? (
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white text-xs font-bold shadow-md ring-2 ring-emerald-400">
                      QA
                    </div>
                  ) : (
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#444791] text-white text-xs font-bold shadow-sm">
                      <Bot size={16} />
                    </div>
                  )}
                </div>

                {/* Message Content Bubble */}
                <div className="flex flex-col">
                  {/* Sender Name & Timestamp */}
                  <div
                    className={`flex items-center gap-2 mb-1 px-1 text-[11px] ${
                      isUser ? 'justify-end text-gray-500' : 'justify-start text-gray-600'
                    }`}
                  >
                    <span className="font-semibold text-gray-800">
                      {isUser ? user?.name || 'You' : isAgent ? '🎧 VQA Live Agent' : 'VQA Teams Copilot'}
                    </span>
                    <span>{formattedTime}</span>
                  </div>

                  {/* Bubble Box */}
                  <div
                    className={`rounded-2xl p-3.5 text-[13.5px] leading-relaxed shadow-sm ${
                      isUser
                        ? 'bg-[#5b5fc7] text-white rounded-tr-none'
                        : isAgent
                        ? 'bg-emerald-50/90 text-gray-900 border border-emerald-300 rounded-tl-none shadow-md ring-1 ring-emerald-200'
                        : 'bg-white text-gray-900 border border-gray-200/90 rounded-tl-none'
                    }`}
                  >
                    {/* Message Text with simple Markdown formatting */}
                    <div className="whitespace-pre-wrap space-y-1">
                      {renderFormattedMessage(msg.text || '')}
                    </div>

                    {/* Sample Adaptive Cards based on keywords */}
                    {!isUser && msg.text?.toLowerCase().includes('outage') && (
                      <TeamsAdaptiveCard
                        type="outage"
                        onAction={(act) => handleSendMessage(act)}
                      />
                    )}

                    {!isUser && msg.text?.toLowerCase().includes('meeting') && (
                      <TeamsAdaptiveCard
                        type="meeting"
                        onAction={() => onStartCall?.()}
                      />
                    )}

                    {/* Quick Action Chips attached to message */}
                    {!isUser && msg.quickActions && msg.quickActions.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5 pt-2 border-t border-gray-100">
                        {msg.quickActions.map((action, i) => (
                          <button
                            key={i}
                            onClick={() => {
                              if (action.includes('Live Agent')) {
                                handleRequestLiveTransfer('Connect with live agent for immediate assistance');
                              } else {
                                handleSendMessage(action);
                              }
                            }}
                            className="rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 px-2.5 py-1 text-xs font-medium transition-colors"
                          >
                            {action}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="flex items-center gap-2 text-xs text-gray-500 pl-11">
            <span className="h-2 w-2 rounded-full bg-[#5b5fc7] animate-ping" />
            <span>VQA Copilot is typing...</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Composer Input */}
      <TeamsChatInput
        onSendMessage={handleSendMessage}
        onRequestLiveTransfer={handleRequestLiveTransfer}
        onStartCall={onStartCall}
        isLiveTransferActive={Boolean(activeTransfer && activeTransfer.status === 'accepted')}
        disabled={isLoading}
      />
    </div>
  );
}

// Simple Markdown parser for bold, headers, and bullet points
function renderFormattedMessage(text) {
  if (!text) return null;
  const lines = text.split('\n');
  return lines.map((line, idx) => {
    // Bold
    let formatted = line;
    if (formatted.startsWith('### ')) {
      return (
        <h4 key={idx} className="font-bold text-sm text-[#242424] mt-1 mb-0.5">
          {formatted.replace('### ', '')}
        </h4>
      );
    }
    if (formatted.startsWith('- ') || formatted.startsWith('* ')) {
      return (
        <div key={idx} className="flex items-start gap-1.5 pl-2">
          <span className="text-[#5b5fc7] font-bold">•</span>
          <span>{replaceBold(formatted.slice(2))}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="mb-0.5">
        {replaceBold(formatted)}
      </p>
    );
  });
}

function replaceBold(str) {
  const parts = str.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}
