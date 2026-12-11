import React from 'react';
import KnowledgeBasePanel from './KnowledgeBasePanel';

interface KBArticle {
  id: number;
  title: string;
  content: string;
  category: string;
  sys_id?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  articles: KBArticle[];
  loading?: boolean;
  error?: string | null;
  onCopyLink?: (id: number) => void;
}

const KnowledgeBaseModal: React.FC<Props> = ({ open, onClose, articles, loading = false, error = null, onCopyLink }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black opacity-40" onClick={onClose}></div>
      <div className="relative bg-white rounded-lg shadow-lg w-full max-w-3xl mx-4">
        <div className="flex items-center justify-between p-4 border-b">
          <h3 className="font-semibold">Knowledge Base</h3>
          <div className="flex items-center gap-2">
            {loading && (
              <span className="text-sm text-gray-600">Loading...</span>
            )}
            <button onClick={onClose} className="text-sm text-gray-500 hover:text-gray-800">Close</button>
          </div>
        </div>
        <div className="p-4">
          {error && (
            <div className="text-sm text-red-600 mb-2">{error}</div>
          )}
          <KnowledgeBasePanel articles={articles} onCopyLink={(id) => onCopyLink && onCopyLink(id)} />
        </div>
      </div>
    </div>
  );
}

export default KnowledgeBaseModal;
