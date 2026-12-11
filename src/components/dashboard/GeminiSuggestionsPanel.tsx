import React from 'react';
import { Lightbulb } from 'lucide-react';

interface GeminiSuggestionProps {
  suggestions?: Array<string | { id: number; text: string }>;
  position?: 'inline' | 'side';
}

const GeminiSuggestionsPanel: React.FC<GeminiSuggestionProps> = ({ 
  suggestions = [],
  position = 'inline'
}) => {
  if (!suggestions || suggestions.length === 0) return null;

  if (position === 'side') {
    return (
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="flex items-center gap-2 mb-3">
          <Lightbulb className="w-5 h-5 text-violet-500" />
          <h3 className="font-medium text-gray-900">AI Suggestions</h3>
        </div>
        <div className="space-y-2">
          {suggestions.map((s, index) => (
            <div
              key={typeof s === 'string' ? index : (s as { id: number }).id}
              className="bg-gradient-to-r from-violet-500/10 to-fuchsia-500/10 rounded-lg p-3 text-sm text-gray-800"
            >
              {typeof s === 'string' ? s : (s as { text: string }).text}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-2 my-4">
      {suggestions.map((s, index) => (
        <div
          key={typeof s === 'string' ? index : (s as { id: number }).id}
          className="flex justify-center"
        >
          <div className="max-w-[85%] bg-gradient-to-r from-violet-500 to-fuchsia-600 text-white rounded-lg shadow-lg p-3">
            <div className="flex items-start gap-2">
              <Lightbulb className="w-5 h-5 text-white/90 mt-0.5 flex-shrink-0" />
              <div>
                <div className="font-medium text-sm mb-0.5">AI Suggestion</div>
                <div className="text-sm opacity-90">{typeof s === 'string' ? s : s.text}</div>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export default GeminiSuggestionsPanel;