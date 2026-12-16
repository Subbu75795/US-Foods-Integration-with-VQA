import React from 'react';
import { AlertTriangle, Calendar, CheckCircle2, Headphones, Server, ExternalLink, ArrowRight, ShieldCheck } from 'lucide-react';

export default function TeamsAdaptiveCard({ type, data = {}, onAction }) {
  if (type === 'outage') {
    return (
      <div className="w-full max-w-md rounded-xl border border-amber-200 bg-amber-50/70 p-4 shadow-sm text-gray-800 my-2">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 text-white flex-shrink-0">
            <AlertTriangle size={20} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-gray-900">System Notification — Outage Alert</h4>
              <span className="rounded bg-amber-200/80 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                ACTIVE
              </span>
            </div>
            <p className="mt-1 text-xs text-gray-700 leading-relaxed">
              Scheduled maintenance and database optimization on server <strong>APPS2345CA</strong>. Impacting HR &amp; SAP portal logins between 10:00 PM and 4:00 AM IST.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button
                onClick={() => onAction?.('Check Server Status')}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 transition-colors"
              >
                Check Server Status
              </button>
              <button
                onClick={() => onAction?.('Connect to VQA Live Agent')}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-amber-100 transition-colors"
              >
                Ask Live Agent
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (type === 'handoff') {
    return (
      <div className="w-full max-w-md rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 shadow-sm text-gray-800 my-2">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-white flex-shrink-0 animate-pulse">
            <Headphones size={20} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-emerald-950">VQA Live Transfer Active</h4>
              <span className="rounded bg-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                CONNECTED
              </span>
            </div>
            <p className="mt-1 text-xs text-emerald-800 leading-relaxed">
              You are connected with a Live Support Agent from the VQA Quality Assurance Dashboard. Your voice and chat sentiment are actively monitored.
            </p>
            <div className="mt-2 text-[11px] text-emerald-700 font-mono">
              Ticket: {data.ticketId || 'INC0010001'} • Channel: Microsoft Teams
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (type === 'meeting') {
    return (
      <div className="w-full max-w-md rounded-xl border border-blue-200 bg-blue-50/70 p-4 shadow-sm text-gray-800 my-2">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white flex-shrink-0">
            <Calendar size={20} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-gray-900">{data.title || 'Teams IT Consultation'}</h4>
              <span className="text-[10px] text-blue-800 font-bold bg-blue-200/70 px-2 py-0.5 rounded">
                TODAY
              </span>
            </div>
            <p className="mt-1 text-xs text-gray-600">
              {data.time || 'Today, 2:30 PM - 3:00 PM (IST)'} • Organizer: VQA IT Operations
            </p>
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => onAction?.('Join Teams Call')}
                className="rounded-lg bg-[#5b5fc7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#4f52b2] transition-colors"
              >
                Join Teams Meeting
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
