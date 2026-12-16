import React from 'react';
import {
  Bell,
  MessageSquare,
  Users,
  Calendar,
  Phone,
  FolderOpen,
  Sparkles,
  HelpCircle,
  Settings,
  MoreHorizontal
} from 'lucide-react';

export default function TeamsIconRail({ activeTab = 'chat', onTabChange, onStartCall }) {
  const items = [
    { id: 'activity', icon: Bell, label: 'Activity', badge: '2' },
    { id: 'chat', icon: MessageSquare, label: 'Chat', active: true },
    { id: 'teams', icon: Users, label: 'Teams' },
    { id: 'calendar', icon: Calendar, label: 'Calendar' },
    { id: 'calls', icon: Phone, label: 'Calls', action: onStartCall },
    { id: 'files', icon: FolderOpen, label: 'Files' }
  ];

  return (
    <aside className="flex h-full w-[68px] flex-shrink-0 flex-col items-center justify-between bg-[#2d2c38] py-2.5 text-white select-none border-r border-[#24232e]">
      {/* Top Section */}
      <div className="flex w-full flex-col items-center gap-1">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                if (item.action) {
                  item.action();
                } else if (onTabChange) {
                  onTabChange(item.id);
                }
              }}
              title={item.label}
              className={`group relative flex w-full flex-col items-center justify-center py-2 transition-all ${
                isActive
                  ? 'text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              {/* Active Indicator Bar */}
              {isActive && (
                <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-md bg-[#5b5fc7]" />
              )}
              <div className="relative">
                <Icon size={20} strokeWidth={isActive ? 2.2 : 1.8} />
                {item.badge && (
                  <span className="absolute -top-1 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white shadow-sm">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className="mt-1 text-[10px] font-medium leading-none tracking-tight">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Bottom Section: VQA Bridge Shortcut & Apps */}
      <div className="flex w-full flex-col items-center gap-2 pt-2 border-t border-white/10">
        {/* VQA Bridge Button */}
        <a
          href="http://localhost:5173"
          target="_blank"
          rel="noopener noreferrer"
          title="Open VQA Agent Dashboard (Port 5173)"
          className="group flex flex-col items-center justify-center py-1 text-emerald-400 hover:text-emerald-300 transition-colors"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 group-hover:bg-emerald-500/25">
            <Sparkles size={16} />
          </div>
          <span className="mt-1 text-[9px] font-semibold text-emerald-300">VQA</span>
        </a>

        <button
          title="More Apps"
          className="p-1.5 text-gray-400 hover:text-white transition-colors"
        >
          <MoreHorizontal size={18} />
        </button>
        <button
          title="Settings"
          className="p-1.5 text-gray-400 hover:text-white transition-colors"
        >
          <Settings size={18} />
        </button>
      </div>
    </aside>
  );
}
