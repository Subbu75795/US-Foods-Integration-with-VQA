import React from 'react';
import { PhoneCall, Clock, Check, X, MessageSquare, Headphones, Users, AlertCircle } from 'lucide-react';
import { LiveTransferRequest } from '@/hooks/useTransferRequests';

interface LiveCallQueueProps {
  queue: LiveTransferRequest[];
  onAccept: (request: LiveTransferRequest) => void;
  onReject: (id: number) => void;
  onSwitchToConversation?: () => void;
}

export const LiveCallQueue: React.FC<LiveCallQueueProps> = ({
  queue,
  onAccept,
  onReject,
}) => {
  const pendingItems = [...queue.filter(r => r.status === 'pending')].sort((a, b) => a.id - b.id);

  const getCleanName = (rawName?: string, rawEmail?: string) => {
    if (rawName) {
      const trimmed = rawName.trim();
      const lower = trimmed.toLowerCase();
      if (lower !== 'employee' && lower !== 'employee@enterprise.com' && !lower.startsWith('employee')) {
        if (lower === 'sai.m' || lower === 'saim') return 'sai m';
        if (!trimmed.toUpperCase().startsWith('SA206') && !trimmed.toUpperCase().startsWith('EMP')) {
          return trimmed;
        }
      }
    }
    if (rawEmail) {
      const prefix = rawEmail.split('@')[0].trim();
      const lowerPrefix = prefix.toLowerCase();
      if (lowerPrefix === 'sai.m' || lowerPrefix === 'saim' || lowerPrefix.startsWith('sa206') || lowerPrefix === 'employee') {
        return 'sai m';
      }
      return prefix;
    }
    return 'sai m';
  };

  const getCleanEmail = (rawEmail?: string, rawName?: string) => {
    if (rawEmail && rawEmail !== 'employee@enterprise.com' && rawEmail.includes('@')) {
      return rawEmail.trim();
    }
    if (rawName && rawName.includes('@')) {
      return rawName.trim();
    }
    return 'sai.m@LWPCOE.com';
  };

  const getCleanIssue = (issue?: string) => {
    if (!issue || issue.trim() === '') return 'VPN and network connectivity inquiry';
    const lower = issue.toLowerCase();
    if (lower.includes('transfer') || lower.includes('vqa') || lower.includes('live agent') || lower.includes('handoff')) {
      return 'Inquiry regarding IT enterprise services & access';
    }
    return issue;
  };

  const formatTicketNumber = (id: number) => {
    return `INC${String(id).padStart(7, '0')}`;
  };

  return (
    <div className="flex flex-col h-full w-full rounded-md p-3 overflow-hidden"
         style={{ background: 'linear-gradient(160deg, #0d1117 0%, #161f30 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
      
      {/* Header bar */}
      <div className="flex items-center justify-between pb-3 border-b mb-3 flex-shrink-0"
           style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <h3 className="text-base font-semibold tracking-wide" style={{ color: '#f1f5f9' }}>
            Live Call Queue
          </h3>
        </div>

        <span className="text-xs px-2.5 py-0.5 rounded-full font-semibold"
              style={{
                background: pendingItems.length > 0 ? 'rgba(59,130,246,0.2)' : 'rgba(100,116,139,0.2)',
                color: pendingItems.length > 0 ? '#93c5fd' : '#94a3b8',
                border: '1px solid rgba(255,255,255,0.1)'
              }}>
          {pendingItems.length === 0 ? '0 Queues' : `No.of Live agents in queue: ${pendingItems.length}`}
        </span>
      </div>

      {/* Main Queue Cards Container */}
      <div className="flex-1 overflow-y-auto pr-1 space-y-3 custom-scrollbar min-h-0">
        {pendingItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full py-12 text-center px-4">
            <div className="w-14 h-14 rounded-full flex items-center justify-center mb-3 shadow-inner"
                 style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
              <Users className="w-7 h-7 text-slate-400" />
            </div>
            <h4 className="text-sm font-semibold text-slate-200 mb-1">
              No Callers in Queue
            </h4>
            <p className="text-xs text-slate-400 max-w-[240px] leading-relaxed">
              Incoming transfer calls from Microsoft Teams will appear here in queue order.
            </p>
          </div>
        ) : (
          pendingItems.map((req, index) => {
            const isFirst = index === 0;
            const ticketNum = req.ticketId || formatTicketNumber(req.id);
            const empName = getCleanName(req.employeeName, req.employeeEmail);
            const empEmail = getCleanEmail(req.employeeEmail, req.employeeName);
            const isVoice = Boolean((req as any).isVoice || (req as any).type === 'voice');

            // Wait time estimation based on queue position
            const waitTimeText = isFirst
              ? 'Next Up • Ready to accept'
              : `Please wait in queue • Est. wait: ~${index * 2} minutes`;

            return (
              <div
                key={req.id}
                className="w-full rounded-xl p-3.5 transition-all duration-200 relative overflow-hidden"
                style={{
                  background: isFirst
                    ? 'linear-gradient(135deg, rgba(30,58,95,0.5) 0%, rgba(15,23,42,0.8) 100%)'
                    : 'rgba(255,255,255,0.04)',
                  border: isFirst
                    ? '1px solid rgba(59,130,246,0.4)'
                    : '1px solid rgba(255,255,255,0.08)',
                  boxShadow: isFirst ? '0 4px 16px rgba(59,130,246,0.15)' : 'none'
                }}
              >
                {/* Top Badge Row */}
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="px-2 py-0.5 rounded text-[11px] font-bold tracking-tight uppercase"
                      style={{
                        background: isFirst ? 'rgba(234,179,8,0.2)' : 'rgba(59,130,246,0.2)',
                        color: isFirst ? '#facc15' : '#93c5fd',
                        border: isFirst ? '1px solid rgba(234,179,8,0.4)' : '1px solid rgba(59,130,246,0.3)'
                      }}
                    >
                      {isFirst ? '⭐ Queue #1 (Next Up)' : `Queue #${index + 1}`}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="flex items-center gap-1 text-[11px] text-slate-300 font-medium px-2 py-0.5 rounded bg-slate-800/80 border border-slate-700/50" title={req.chatName || 'Teams Channel'}>
                      {isVoice ? <Headphones className="w-3 h-3 text-emerald-400" /> : <MessageSquare className="w-3 h-3 text-blue-400" />}
                      <span className="max-w-[130px] truncate">{isVoice ? 'Voice Call' : (req.chatName || 'Teams Channel')}</span>
                    </span>
                  </div>
                </div>

                {/* Ticket & Employee Details */}
                <div className="mb-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-sm font-bold text-blue-400">
                      {ticketNum}
                    </span>
                    <span className="text-[10px] text-slate-400 font-medium px-1.5 py-0.5 rounded bg-slate-800/60 border border-white/5">
                      {req.chatName ? req.chatName.split('•')[0].trim() : 'Teams Channel'}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-100 leading-tight">
                    {empName}
                  </div>
                  <div className="text-xs text-slate-400">
                    {empEmail}
                  </div>
                  {req.issue && (
                    <div className="text-xs text-slate-300 mt-1.5 line-clamp-2 bg-slate-800/50 p-1.5 rounded border border-white/5 leading-snug">
                      <span className="font-semibold text-sky-300">Issue: </span>
                      {getCleanIssue(req.issue)}
                    </div>
                  )}
                </div>

                {/* Estimated Wait Time Indicator */}
                <div className="flex items-center gap-1.5 mb-3 text-xs font-medium"
                     style={{ color: isFirst ? '#38bdf8' : '#94a3b8' }}>
                  <Clock className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{waitTimeText}</span>
                </div>

                {/* Action Buttons: Accept / Decline */}
                <div className="flex items-center gap-2 pt-1 border-t border-white/5">
                  <button
                    onClick={() => onReject(req.id)}
                    className="flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold text-red-400 hover:text-white bg-red-500/10 hover:bg-red-600 border border-red-500/30 hover:border-red-600 transition-all flex items-center justify-center gap-1 cursor-pointer"
                    title="Decline request"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Decline</span>
                  </button>

                  <button
                    onClick={() => onAccept(req)}
                    className="flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 shadow-md hover:shadow-emerald-500/20 transition-all flex items-center justify-center gap-1 cursor-pointer active:scale-95"
                    title="Accept and start conversation"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Accept {isVoice ? 'Call' : 'Chat'}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer Status Bar */}
      <div className="pt-2 border-t mt-2 flex items-center justify-between text-xs text-slate-400 flex-shrink-0"
           style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>Active Queuing Engine</span>
        </div>
        <span className="text-slate-500 font-mono text-[11px]">
          {pendingItems.length === 0 ? '0 Queues Active' : `${pendingItems.length} Waiting`}
        </span>
      </div>
    </div>
  );
};

export default LiveCallQueue;

