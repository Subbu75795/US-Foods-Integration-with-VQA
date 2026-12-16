import React, { useState } from 'react';
import { Search, SquarePen, Filter, Bot, User, CheckCircle2, ShieldAlert, Sparkles, Radio } from 'lucide-react';

export default function TeamsChatList({
  sessions = [],
  selectedSessionId,
  onSelectSession,
  onNewChat,
  liveTransferActive = false
}) {
  const [searchTerm, setSearchTerm] = useState('');

  const defaultChats = [
    {
      id: 'vqa-bot',
      title: 'VQA Support Assistant',
      subtitle: liveTransferActive ? '🎧 Live Agent Connected' : 'How can I assist your enterprise queries?',
      time: 'Just now',
      isBot: true,
      unread: false,
      pinned: true,
      liveTransfer: liveTransferActive
    },
    {
      id: 'it-helpdesk',
      title: 'Wipro IT Service Desk',
      subtitle: 'Ticket INC0010042 status updated',
      time: '11:42 AM',
      isBot: false,
      unread: false,
      pinned: true
    },
    {
      id: 'hr-support',
      title: 'HR Connect Bot',
      subtitle: 'Your leave balance is 18 days',
      time: 'Yesterday',
      isBot: true,
      unread: false,
      pinned: false
    },
    {
      id: 'teams-collab',
      title: 'Cloud Infrastructure Group',
      subtitle: 'Deployment review at 4:00 PM',
      time: 'Monday',
      isBot: false,
      unread: false,
      pinned: false
    }
  ];

  return (
    <div className="flex h-full w-[280px] sm:w-[310px] flex-shrink-0 flex-col border-r border-[#e1dfdd] bg-white select-none">
      {/* Top Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        <h2 className="text-lg font-bold text-[#242424]">Chat</h2>
        <div className="flex items-center gap-1">
          <button
            onClick={onNewChat}
            title="New Chat"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 hover:text-[#5b5fc7] transition-colors"
          >
            <SquarePen size={17} />
          </button>
          <button
            title="Filter Chats"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 transition-colors"
          >
            <Filter size={16} />
          </button>
        </div>
      </div>

      {/* Search Input */}
      <div className="px-3 py-2">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-gray-400" />
          <input
            type="text"
            placeholder="Filter by name"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full rounded-md border border-gray-200 bg-gray-50 py-1.5 pl-8 pr-3 text-xs text-gray-800 placeholder-gray-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5b5fc7]"
          />
        </div>
      </div>

      {/* Chats List */}
      <div className="flex-1 overflow-y-auto px-1.5 py-1 space-y-0.5">
        <div className="px-3 pt-2 pb-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider">
          Pinned
        </div>

        {defaultChats.filter((c) => c.pinned).map((chat) => (
          <button
            key={chat.id}
            onClick={() => onSelectSession(chat.id)}
            className={`group flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
              selectedSessionId === chat.id || (chat.id === 'vqa-bot' && !selectedSessionId)
                ? 'bg-[#ebebeb] text-[#242424]'
                : 'hover:bg-gray-50 text-gray-700'
            }`}
          >
            {/* Avatar */}
            <div className="relative flex-shrink-0">
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold text-white shadow-sm ${
                  chat.liveTransfer
                    ? 'bg-gradient-to-tr from-emerald-600 to-teal-500 ring-2 ring-emerald-400'
                    : chat.isBot
                    ? 'bg-gradient-to-tr from-[#5b5fc7] to-[#444791]'
                    : 'bg-gradient-to-tr from-blue-600 to-indigo-600'
                }`}
              >
                {chat.isBot ? <Bot size={18} /> : <User size={18} />}
              </div>
              {chat.liveTransfer && (
                <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-white">
                  <Radio size={9} className="animate-pulse" />
                </span>
              )}
            </div>

            {/* Title & Preview */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <span className="truncate text-xs font-semibold text-[#242424] flex items-center gap-1">
                  {chat.title}
                  {chat.isBot && (
                    <span className="rounded bg-violet-100 px-1 text-[9px] font-bold text-[#5b5fc7]">
                      BOT
                    </span>
                  )}
                </span>
                <span className="text-[10px] text-gray-400 flex-shrink-0">{chat.time}</span>
              </div>
              <p className={`truncate text-[11px] mt-0.5 ${chat.liveTransfer ? 'text-emerald-700 font-semibold' : 'text-gray-500'}`}>
                {chat.subtitle}
              </p>
            </div>
          </button>
        ))}

        <div className="px-3 pt-3 pb-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider">
          Recent
        </div>

        {defaultChats.filter((c) => !c.pinned).map((chat) => (
          <button
            key={chat.id}
            onClick={() => onSelectSession(chat.id)}
            className={`group flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
              selectedSessionId === chat.id
                ? 'bg-[#ebebeb] text-[#242424]'
                : 'hover:bg-gray-50 text-gray-700'
            }`}
          >
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-600">
              {chat.isBot ? <Bot size={17} /> : <User size={17} />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <span className="truncate text-xs font-semibold text-[#242424]">{chat.title}</span>
                <span className="text-[10px] text-gray-400 flex-shrink-0">{chat.time}</span>
              </div>
              <p className="truncate text-[11px] text-gray-500 mt-0.5">{chat.subtitle}</p>
            </div>
          </button>
        ))}
      </div>

      {/* Bottom Live Transfer Status Pill */}
      <div className="p-3 border-t border-gray-100 bg-gray-50/70 text-xs">
        <div className="flex items-center justify-between text-[11px] text-gray-500">
          <span className="flex items-center gap-1.5 font-medium text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            VQA Agent Hub: 5173
          </span>
          <span className="text-gray-400 font-mono">Port 3002</span>
        </div>
      </div>
    </div>
  );
}
