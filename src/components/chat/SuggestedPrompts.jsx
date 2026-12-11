import React from 'react';
import { ClipboardList, UserCog, ShieldPlus, GraduationCap, ChevronRight } from 'lucide-react';

const icons = [ClipboardList, UserCog, ShieldPlus, GraduationCap];

export default function SuggestedPrompts({ prompts = [], onPick }) {
  return (
    <div className="thin-scroll flex items-center gap-2 overflow-x-auto border-t border-gray-100 px-6 py-2.5">
      {prompts.map((prompt, i) => {
        const Icon = icons[i % icons.length];
        return (
          <button
            key={prompt}
            onClick={() => onPick?.(prompt)}
            className="flex flex-shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-[12.5px] font-medium text-gray-600 hover:bg-gray-50"
          >
            <Icon size={13} className="text-gray-400" />
            {prompt}
          </button>
        );
      })}
      <button className="ml-auto flex-shrink-0 text-gray-300">
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
