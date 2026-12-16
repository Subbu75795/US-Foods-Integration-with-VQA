import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Bold,
  Italic,
  Paperclip,
  Smile,
  AlertCircle,
  Headphones,
  PhoneCall,
  Sparkles,
  RefreshCw
} from 'lucide-react';

export default function TeamsChatInput({
  onSendMessage,
  onRequestLiveTransfer,
  onStartCall,
  isLiveTransferActive = false,
  disabled = false
}) {
  const [text, setText] = useState('');
  const textareaRef = useRef(null);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (text.trim() && !disabled) {
        onSendMessage(text.trim());
        setText('');
      }
    }
  };

  const handleSend = () => {
    if (text.trim() && !disabled) {
      onSendMessage(text.trim());
      setText('');
    }
  };

  const quickPrompts = [
    { label: '🎧 Connect Live Agent', action: () => onRequestLiveTransfer?.('I would like to speak to a live support agent regarding an urgent issue.') },
    { label: 'Clear Teams cache', text: 'How do I clear my Microsoft Teams cache on Windows?' },
    { label: 'Reset Password', text: 'I need instructions to reset my enterprise SSO password.' },
    { label: 'VPN Connection issue', text: 'My VPN client keeps disconnecting when working remotely.' }
  ];

  return (
    <div className="flex-shrink-0 bg-white border-t border-[#e1dfdd] p-3 select-none">
      {/* Quick Prompts Row */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-2 custom-scrollbar">
        {quickPrompts.map((q, idx) => (
          <button
            key={idx}
            onClick={() => {
              if (q.action) q.action();
              else if (q.text) onSendMessage(q.text);
            }}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors shadow-sm ${
              q.label.includes('Live Agent')
                ? 'bg-[#5b5fc7]/10 text-[#5b5fc7] hover:bg-[#5b5fc7]/20 border border-[#5b5fc7]/30'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-200'
            }`}
          >
            {q.label}
          </button>
        ))}
      </div>

      {/* Main Composer Box */}
      <div className="rounded-xl border border-gray-300 focus-within:border-[#5b5fc7] focus-within:ring-2 focus-within:ring-[#5b5fc7]/20 bg-white transition-all shadow-sm">
        {/* Text Input */}
        <textarea
          ref={textareaRef}
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder={
            isLiveTransferActive
              ? "Type your message to the VQA Live Agent (Enter to send)..."
              : "Type a new message or question for VQA Copilot..."
          }
          className="w-full resize-none border-none p-3 text-sm text-[#242424] placeholder-gray-400 focus:outline-none custom-scrollbar"
        />

        {/* Toolbar & Send Actions */}
        <div className="flex items-center justify-between border-t border-gray-100 px-3 py-2">
          {/* Format Tools */}
          <div className="flex items-center gap-1 text-gray-500">
            <button
              type="button"
              title="Bold"
              onClick={() => setText((prev) => `**${prev}**`)}
              className="p-1 rounded hover:bg-gray-100 hover:text-gray-800 transition-colors"
            >
              <Bold size={15} />
            </button>
            <button
              type="button"
              title="Italic"
              onClick={() => setText((prev) => `*${prev}*`)}
              className="p-1 rounded hover:bg-gray-100 hover:text-gray-800 transition-colors"
            >
              <Italic size={15} />
            </button>
            <button
              type="button"
              title="Attach File"
              className="p-1 rounded hover:bg-gray-100 hover:text-gray-800 transition-colors"
            >
              <Paperclip size={15} />
            </button>
            <button
              type="button"
              title="Emoji"
              className="p-1 rounded hover:bg-gray-100 hover:text-gray-800 transition-colors"
            >
              <Smile size={15} />
            </button>

            {/* Live Handoff Action Button */}
            {!isLiveTransferActive && (
              <button
                type="button"
                onClick={() => onRequestLiveTransfer?.(text || 'Transfer live agent request')}
                title="Transfer chat to live agent in VQA"
                className="ml-2 flex items-center gap-1 rounded-md bg-emerald-50 text-emerald-700 hover:bg-emerald-100 px-2 py-0.5 text-xs font-semibold border border-emerald-200 transition-colors"
              >
                <Headphones size={13} />
                <span>Live Agent Handoff</span>
              </button>
            )}

            {/* Voice Call */}
            <button
              type="button"
              onClick={onStartCall}
              title="Start Voice Call"
              className="flex items-center gap-1 rounded-md bg-violet-50 text-[#5b5fc7] hover:bg-violet-100 px-2 py-0.5 text-xs font-semibold border border-violet-200 transition-colors"
            >
              <PhoneCall size={13} />
              <span>Voice Call</span>
            </button>
          </div>

          {/* Send Button */}
          <button
            onClick={handleSend}
            disabled={!text.trim() || disabled}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              text.trim() && !disabled
                ? 'bg-[#5b5fc7] text-white hover:bg-[#4f52b2] shadow-sm'
                : 'bg-gray-100 text-gray-400 cursor-not-allowed'
            }`}
            title="Send (Enter)"
          >
            <Send size={15} />
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between mt-1 text-[11px] text-gray-400 px-1">
        <span>Microsoft Teams Direct Line × VQA Speech &amp; Sentiment Engine</span>
        <span>Press Enter to send</span>
      </div>
    </div>
  );
}
