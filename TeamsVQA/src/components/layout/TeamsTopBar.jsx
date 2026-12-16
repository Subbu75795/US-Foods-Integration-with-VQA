import React, { useState } from 'react';
import { useTeamsAuth } from '../../context/TeamsAuthContext';
import { Search, Bell, MoreHorizontal, LogOut, Shield, PhoneCall, Radio, Check, ChevronDown } from 'lucide-react';

export default function TeamsTopBar({ onStartCall, vqaStatus = 'Connected' }) {
  const { user, logout, status, setStatus } = useTeamsAuth();
  const [profileOpen, setProfileOpen] = useState(false);

  const statusColors = {
    Available: 'bg-emerald-500',
    Busy: 'bg-rose-500',
    'In a call': 'bg-amber-500',
    'Do not disturb': 'bg-red-600'
  };

  return (
    <header className="flex h-12 w-full flex-shrink-0 items-center justify-between bg-[#38374a] px-3 text-white border-b border-[#2d2c3c] z-30 select-none">
      {/* Left: Organization / App */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          {/* Teams Icon */}
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#5b5fc7] text-white font-bold text-xs shadow-sm">
            T
          </div>
          <span className="text-sm font-semibold tracking-tight text-white hidden sm:inline">
            Microsoft Teams
          </span>
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200">
            Wipro VQA
          </span>
        </div>
      </div>

      {/* Middle: Universal Search Bar */}
      <div className="flex max-w-md flex-1 items-center justify-center px-4">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-3 top-2 h-3.5 w-3.5 text-gray-400" />
          <input
            type="text"
            placeholder="Search messages, agents, or type a command (/vqa)..."
            className="h-7 w-full rounded-md bg-[#242331] pl-8 pr-4 text-xs text-white placeholder-gray-400 focus:bg-[#1f1e29] focus:outline-none focus:ring-1 focus:ring-[#7b7fda]"
          />
        </div>
      </div>

      {/* Right: Actions, VQA Bridge status, & User Avatar */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Quick Call Button */}
        <button
          onClick={onStartCall}
          title="Start Live Voice Call with VQA Agent"
          className="flex items-center gap-1.5 rounded-md bg-[#5b5fc7] hover:bg-[#4f52b2] px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition-colors"
        >
          <PhoneCall size={13} />
          <span className="hidden md:inline">Voice Call</span>
        </button>

        {/* VQA Bridge Indicator */}
        <div className="hidden lg:flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
          <Radio size={11} className="animate-pulse text-emerald-400" />
          <span>VQA Bridge: {vqaStatus}</span>
        </div>

        {/* User Profile dropdown */}
        <div className="relative">
          <button
            onClick={() => setProfileOpen(!profileOpen)}
            className="flex items-center gap-2 rounded-full p-0.5 hover:bg-white/10 transition-colors"
          >
            <div className="relative flex h-7 w-7 items-center justify-center rounded-full bg-[#5b5fc7] text-xs font-bold text-white ring-1 ring-white/30">
              {user?.avatarInitials || 'SA'}
              <span
                className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#38374a] ${
                  statusColors[status] || 'bg-emerald-500'
                }`}
              />
            </div>
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-64 rounded-xl bg-white p-3 text-gray-800 shadow-2xl border border-gray-200 z-50">
              <div className="flex items-center gap-3 pb-3 border-b border-gray-100">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#5b5fc7] text-white font-bold text-sm">
                  {user?.avatarInitials || 'SA'}
                </div>
                <div className="overflow-hidden">
                  <div className="font-semibold text-xs text-gray-900 truncate">
                    {user?.displayName || 'SA20608882'}
                  </div>
                  <div className="text-[11px] text-gray-500 truncate">{user?.email}</div>
                  <div className="text-[10px] text-[#5b5fc7] font-medium">{user?.organization}</div>
                </div>
              </div>

              {/* Status Selector */}
              <div className="py-2 border-b border-gray-100">
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                  Availability
                </div>
                {['Available', 'Busy', 'In a call', 'Do not disturb'].map((st) => (
                  <button
                    key={st}
                    onClick={() => {
                      setStatus(st);
                      setProfileOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-xs hover:bg-gray-50"
                  >
                    <span className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${statusColors[st]}`} />
                      {st}
                    </span>
                    {status === st && <Check size={12} className="text-[#5b5fc7]" />}
                  </button>
                ))}
              </div>

              <button
                onClick={() => {
                  setProfileOpen(false);
                  logout();
                }}
                className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-red-600 hover:bg-red-50"
              >
                <LogOut size={13} /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
