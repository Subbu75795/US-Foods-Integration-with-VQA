import React, { useState, useEffect, useCallback } from 'react';
import { X, Download, FileSpreadsheet, CheckCircle2, AlertTriangle, RefreshCw, Save, ExternalLink, Table, ClipboardList } from 'lucide-react';

export interface AuditQuestionDef {
  key: string;
  label: string;
  critical: boolean;
  weight: number;
  inverse?: boolean;
}

export const AUDIT_QUESTIONS_META: AuditQuestionDef[] = [
  { key: 'q1_acknowledge', label: 'Did the engineer acknowledge the chat and greated the user?', critical: false, weight: 5 },
  { key: 'q2_timely_sl', label: 'Did the analyst respond to the user in a timely manner (without exceeding SL)?', critical: true, weight: 10 },
  { key: 'q3_existing_tickets', label: 'Did the analyst look up existing tickets with the customer information or type of issue?', critical: false, weight: 5 },
  { key: 'q4_create_ticket', label: 'Did the analyst create ticket for the Chat?', critical: true, weight: 10 },
  { key: 'q5_tech_sophistication', label: "Match the end user's level of technical sophistication.", critical: false, weight: 5 },
  { key: 'q6_grammar_spelling', label: 'Did the analyst use correct spelling, grammar, and punctuation?', critical: false, weight: 5 },
  { key: 'q7_case_type', label: 'Did the analyst choose correct Case Type?', critical: true, weight: 10 },
  { key: 'q8_ci_categories', label: 'Did the analyst choose the correct CI, Categories and Sub Categories?', critical: false, weight: 5 },
  { key: 'q9_priority', label: 'Did the analyst choose the correct Priority?', critical: true, weight: 10 },
  { key: 'q10_case_status', label: 'Did the analyst choose the correct case status (Assigned/WIP/Pending/Resolved/Closed)?', critical: false, weight: 5 },
  { key: 'q11_pending_3days', label: 'Was the ticket in pending state for more than 3 days w/o any update / valid justification documented?', critical: false, weight: 5, inverse: true },
  { key: 'q12_resolver_group', label: 'Did the analyst Route the ticket to the correct resolver group, if required?', critical: true, weight: 10 },
  { key: 'q13_escalation_info', label: 'If the fix was unsuccessful, before escalating the issue to the Resolver Group, were all required information documented/captured in the ticket?', critical: false, weight: 5 },
  { key: 'q14_template_summary', label: 'Did the analyst choose correct Template/Summary?', critical: false, weight: 5 },
  { key: 'q15_worklog', label: 'Did the analyst fully document the required information in the worklog?', critical: true, weight: 10 },
  { key: 'q16_probing', label: 'Did the analyst ask logical probing questions to understand the issue?', critical: false, weight: 5 },
  { key: 'q17_troubleshooting', label: 'Did the analyst follow logical troubleshooting steps to resolve the issue?', critical: true, weight: 10 },
  { key: 'q18_timely_routing', label: 'Was the ticket routed in timely manner following a defined procedure for reassignment of ticket?', critical: false, weight: 5 },
  { key: 'q19_kb_used', label: 'Did the analyst use the Knowledge Base or scripts to find the resolution steps?', critical: false, weight: 5 },
  { key: 'q20_kb_correct', label: 'Did the analyst use correct Knowledge Base?', critical: false, weight: 5 },
  { key: 'q21_resolution_provided', label: 'Was any resolution or workaround provided to user for the issue?', critical: true, weight: 10 },
  { key: 'q22_resolution_code', label: 'Did the analyst choose the correct Resolution Code?', critical: false, weight: 4 },
  { key: 'q23_confirm_resolved', label: 'Did the analyst confirm the issue is resolved before closing the ticket?', critical: true, weight: 10 },
  { key: 'q24_three_strike', label: 'Did the analyst follow the 3 strike policy,if user was not responsive?', critical: false, weight: 5 },
  { key: 'q25_give_ticket_num', label: 'Did the analyst give the ticket number to the user at the end of the chat?', critical: false, weight: 5 },
];

export interface CqaAuditRecord {
  requestId: number;
  sNo: number;
  lead: string;
  engineerName: string;
  week: string;
  month: string;
  status: string;
  dateOfAudit: string;
  dateOfTicketCreation: string;
  ticketNumber: string;
  employeeName?: string;
  employeeEmail?: string;
  issue?: string;
  snUrl?: string | null;
  answers: Record<string, string>;
  evidence: Record<string, string>;
  fatal: number;
  defects: number;
  num: number;
  denom: number;
  qaScore: string;
  qaScoreNum: number;
  banding: string;
  transactionSummary: string;
  strength: string;
  areasOfImprovement: string;
  auditor: string;
}

interface ChatQualityAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
  serverBaseUrl?: string;
  initialRequestId?: number | null;
}

const ChatQualityAnalysisModal: React.FC<ChatQualityAnalysisModalProps> = ({
  isOpen,
  onClose,
  serverBaseUrl = 'http://127.0.0.1:3002',
  initialRequestId = null,
}) => {
  const [audits, setAudits] = useState<CqaAuditRecord[]>([]);
  const [selectedAudit, setSelectedAudit] = useState<CqaAuditRecord | null>(null);
  const [resolvedBaseUrl, setResolvedBaseUrl] = useState<string>(serverBaseUrl || 'http://127.0.0.1:3002');
  const [viewMode, setViewMode] = useState<'excel' | 'form'>('excel');
  const [excelScope, setExcelScope] = useState<'selected' | 'all'>('selected');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const loadAudits = useCallback(async () => {
    setLoading(true);
    const candidates = Array.from(new Set([
      serverBaseUrl || 'http://127.0.0.1:3002',
      'http://127.0.0.1:3002',
      'http://localhost:3002',
    ]));

    try {
      for (const base of candidates) {
        try {
          const res = await fetch(`${base}/api/cqa/audits`);
          if (res.ok) {
            const list: CqaAuditRecord[] = await res.json();
            if (Array.isArray(list)) {
              setResolvedBaseUrl(base);
              setAudits(list);
              if (initialRequestId) {
                const found = list.find(a => a.requestId === initialRequestId);
                setSelectedAudit(found || list[0] || null);
              } else {
                setSelectedAudit(prev => (prev ? (list.find(a => a.requestId === prev.requestId) || list[0] || null) : (list[0] || null)));
              }
              return;
            }
          }
        } catch {}
      }
    } finally {
      setLoading(false);
    }
  }, [serverBaseUrl, initialRequestId]);

  useEffect(() => {
    if (isOpen) {
      loadAudits();
    }
  }, [isOpen, loadAudits]);

  if (!isOpen) return null;

  const handleAnswerChange = (qKey: string, val: string) => {
    if (!selectedAudit) return;
    setSelectedAudit({
      ...selectedAudit,
      answers: { ...selectedAudit.answers, [qKey]: val }
    });
  };

  const handleSaveAudit = async () => {
    if (!selectedAudit) return;
    setSaving(true);
    setStatusNote(null);
    try {
      const res = await fetch(`${resolvedBaseUrl}/api/cqa/audits/${selectedAudit.requestId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead: selectedAudit.lead,
          engineerName: selectedAudit.engineerName,
          auditor: selectedAudit.auditor,
          transactionSummary: selectedAudit.transactionSummary,
          strength: selectedAudit.strength,
          areasOfImprovement: selectedAudit.areasOfImprovement,
          answers: selectedAudit.answers,
        })
      });
      if (res.ok) {
        const updated: CqaAuditRecord = await res.json();
        setSelectedAudit(updated);
        setAudits(prev => prev.map(a => a.requestId === updated.requestId ? updated : a));
        setStatusNote('Audit form saved and scores recalculated.');
      }
    } catch {
      setStatusNote('Failed to save audit form.');
    } finally {
      setSaving(false);
    }
  };

  const downloadExcel = async (audit?: CqaAuditRecord) => {
    setDownloading(true);
    try {
      const targetUrl = audit
        ? `${resolvedBaseUrl}/api/cqa/audits/export?requestId=${audit.requestId}`
        : `${resolvedBaseUrl}/api/cqa/audits/export`;
      const res = await fetch(targetUrl);
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const safeTicket = audit?.ticketNumber
        ? String(audit.ticketNumber).replace(/[^a-zA-Z0-9_-]/g, '')
        : '';
      const filename = safeTicket ? `${safeTicket}.xlsx` : 'All_Completed_Chats_QA_Report.xlsx';

      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      setStatusNote(`Downloaded ${filename}`);
    } catch (err) {
      console.error('Excel download error:', err);
      setStatusNote('Failed to generate Excel file.');
    } finally {
      setDownloading(false);
    }
  };

  const scoreColor = (pct: number) => {
    if (pct >= 90) return 'text-emerald-400 bg-emerald-500/15 border-emerald-500/30';
    if (pct >= 80) return 'text-amber-300 bg-amber-500/15 border-amber-500/30';
    return 'text-red-400 bg-red-500/15 border-red-500/30';
  };

  const rowsForSheet = excelScope === 'all' ? audits : (selectedAudit ? [selectedAudit] : []);

  const renderAnswerBadge = (val: string, inverse?: boolean) => {
    const isDefect = inverse ? val === 'Yes' : val === 'No';
    if (val === 'NA') {
      return <span className="inline-block px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold text-[11px]">NA</span>;
    }
    if (isDefect) {
      return <span className="inline-block px-2 py-0.5 rounded bg-red-100 text-red-700 font-bold text-[11px]">{val}</span>;
    }
    return <span className="inline-block px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[11px]">{val}</span>;
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-[96vw] h-[92vh] rounded-2xl border border-slate-700/80 bg-[#0d1117] text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-[#111827] flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white">Post Chat Quality Analysis (CQA Audit)</h2>
              <p className="text-xs text-slate-400">44-parameter automated A–Z evaluation • Live Excel sheet preview & ticket-named .xlsx export</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Switcher */}
            <div className="inline-flex rounded-lg bg-slate-900 border border-slate-700 p-0.5">
              <button
                onClick={() => setViewMode('excel')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  viewMode === 'excel' ? 'bg-emerald-600 text-white shadow' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Table className="w-3.5 h-3.5" />
                <span>Excel Sheet View</span>
              </button>
              <button
                onClick={() => setViewMode('form')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  viewMode === 'form' ? 'bg-blue-600 text-white shadow' : 'text-slate-300 hover:text-white'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>Audit Form View</span>
              </button>
            </div>

            <button
              onClick={loadAudits}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            {selectedAudit && (
              <button
                disabled={downloading}
                onClick={() => downloadExcel(selectedAudit)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download {selectedAudit.ticketNumber}.xlsx</span>
              </button>
            )}

            {audits.length > 0 && (
              <button
                disabled={downloading}
                onClick={() => downloadExcel()}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-slate-700 hover:bg-slate-600 text-white border border-slate-600 cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>All Calls ({audits.length}) .xlsx</span>
              </button>
            )}

            <button
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Sidebar: Audited Conversations List */}
          <div className="w-72 border-r border-slate-800 bg-[#0b0f17] flex flex-col min-h-0 flex-shrink-0">
            <div className="px-4 py-3 border-b border-slate-800 text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-between">
              <span>Completed Calls</span>
              <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-200">{audits.length}</span>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
              {audits.length === 0 ? (
                <div className="text-center py-12 px-4 text-xs text-slate-400 leading-relaxed">
                  No completed CQA chat audits yet. End a CQA conversation to automatically generate its Quality Analysis Excel sheet.
                </div>
              ) : (
                audits.map((a, index) => {
                  const isSel = selectedAudit?.requestId === a.requestId;
                  return (
                    <div
                      key={a.requestId}
                      onClick={() => { setSelectedAudit(a); setStatusNote(null); }}
                      className={`p-3 rounded-xl border transition-all cursor-pointer ${
                        isSel
                          ? 'bg-blue-500/15 border-blue-500/50 shadow'
                          : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-mono text-xs font-bold text-blue-300 flex items-center gap-1.5">
                          <span>{a.ticketNumber}</span>
                          {index === 0 && (
                            <span className="text-[9px] font-sans uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              Latest
                            </span>
                          )}
                        </span>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded border ${scoreColor(a.qaScoreNum)}`}>
                          {a.qaScore}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-200 truncate">{a.engineerName} • {a.employeeName || a.employeeEmail}</div>
                      <div className="text-[11px] text-slate-400 line-clamp-2 mt-1">{a.issue}</div>
                      <div className="flex items-center justify-between mt-2 text-[10px] text-slate-400">
                        <span>{a.dateOfAudit} • Defects: {a.defects}</span>
                        <span className="text-slate-300 font-medium">{a.banding}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#0d1117]">
            {!selectedAudit ? (
              <div className="flex flex-col items-center justify-center h-full text-slate-400 text-sm p-6 text-center">
                <FileSpreadsheet className="w-12 h-12 mb-3 text-slate-600" />
                Select a completed call or click End Conversation on a CQA ticket to view and download its Excel report.
              </div>
            ) : viewMode === 'excel' ? (
              <div className="flex-1 flex flex-col min-h-0 p-5 gap-4 overflow-hidden">
                {/* Summary Strip + Sheet Scope Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/90 border border-slate-800 rounded-xl px-4 py-3 flex-shrink-0">
                  <div className="flex flex-wrap items-center gap-5 text-xs">
                    <div>
                      <span className="text-slate-400 mr-1.5">Ticket:</span>
                      <span className="font-mono font-bold text-blue-300">{selectedAudit.ticketNumber}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 mr-1.5">QA Score:</span>
                      <span className={`font-bold ${selectedAudit.qaScoreNum >= 90 ? 'text-emerald-400' : selectedAudit.qaScoreNum >= 80 ? 'text-amber-300' : 'text-red-400'}`}>
                        {selectedAudit.qaScore} ({selectedAudit.banding})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 mr-1.5">Num/Denom:</span>
                      <span className="font-semibold text-slate-200">{selectedAudit.num} / {selectedAudit.denom}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 mr-1.5">Defects:</span>
                      <span className="font-semibold text-amber-300">{selectedAudit.defects}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 mr-1.5">Fatal:</span>
                      <span className="font-semibold text-emerald-400">{selectedAudit.fatal}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-xs">
                      <button
                        onClick={() => setExcelScope('selected')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          excelScope === 'selected' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Selected ({selectedAudit.ticketNumber})
                      </button>
                      <button
                        onClick={() => setExcelScope('all')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          excelScope === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        All Calls ({audits.length})
                      </button>
                    </div>
                    <button
                      onClick={() => downloadExcel(excelScope === 'selected' ? selectedAudit : undefined)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{excelScope === 'selected' ? `Download ${selectedAudit.ticketNumber}.xlsx` : 'Download All (.xlsx)'}</span>
                    </button>
                  </div>
                </div>

                {/* Live Spreadsheet Preview matching 44 Corporate Excel Columns */}
                <div className="flex-1 overflow-auto rounded-xl border border-slate-700 bg-white text-slate-900 shadow-inner">
                  <table className="border-collapse text-xs min-w-max">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-[#EEF2FF] text-slate-800 border-b-2 border-slate-300">
                        <th className="sticky left-0 z-20 bg-[#EEF2FF] px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[56px]">S. No</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[120px]">Lead</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[140px]">Engineer Name</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[85px]">Week</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[120px]">Month</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[85px]">Status</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[105px]">Date of Audit</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[115px]">Date of Ticket Creation</th>
                        <th className="sticky left-[56px] z-20 bg-[#EEF2FF] px-3 py-2.5 text-left font-bold border-r border-slate-300 min-w-[125px]">Ticket Number</th>
                        {AUDIT_QUESTIONS_META.map(q => (
                          <th
                            key={q.key}
                            className={`px-3 py-2.5 text-left font-semibold border-r border-slate-300 max-w-[200px] min-w-[155px] whitespace-normal align-bottom leading-snug ${
                              q.critical ? 'text-[#C8501E]' : 'text-slate-800'
                            }`}
                          >
                            {q.label}
                          </th>
                        ))}
                        <th className="px-3 py-2.5 text-center font-semibold border-r border-slate-300 min-w-[70px]">Fatal</th>
                        <th className="px-3 py-2.5 text-center font-semibold border-r border-slate-300 min-w-[75px]">Defects</th>
                        <th className="px-3 py-2.5 text-center font-semibold border-r border-slate-300 min-w-[70px]">Num</th>
                        <th className="px-3 py-2.5 text-center font-semibold border-r border-slate-300 min-w-[75px]">Denom</th>
                        <th className="px-3 py-2.5 text-center font-bold border-r border-slate-300 min-w-[90px]">QA Score</th>
                        <th className="px-3 py-2.5 text-center font-semibold border-r border-slate-300 min-w-[105px]">Banding</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[240px]">Transaction Summary</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[220px]">Strength</th>
                        <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-300 min-w-[260px]">Areas of Improvement</th>
                        <th className="px-3 py-2.5 text-left font-semibold min-w-[150px]">Auditor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {rowsForSheet.map((row, idx) => (
                        <tr key={row.requestId} className={idx % 2 === 0 ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/60 hover:bg-blue-50/40'}>
                          <td className="sticky left-0 z-10 bg-inherit px-3 py-2.5 font-mono border-r border-slate-200 align-top">{idx + 1}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 align-top">{row.lead}</td>
                          <td className="px-3 py-2.5 font-medium border-r border-slate-200 align-top">{row.engineerName}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 align-top">{row.week}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 align-top">{row.month}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 align-top">{row.status}</td>
                          <td className="px-3 py-2.5 font-mono border-r border-slate-200 align-top">{row.dateOfAudit}</td>
                          <td className="px-3 py-2.5 font-mono border-r border-slate-200 align-top">{row.dateOfTicketCreation}</td>
                          <td className="sticky left-[56px] z-10 bg-inherit px-3 py-2.5 font-mono font-bold text-blue-700 border-r border-slate-200 align-top">
                            {row.ticketNumber}
                          </td>
                          {AUDIT_QUESTIONS_META.map(q => (
                            <td
                              key={q.key}
                              title={row.evidence?.[q.key] || ''}
                              className="px-3 py-2.5 border-r border-slate-200 text-center align-top"
                            >
                              {renderAnswerBadge(row.answers?.[q.key] || 'NA', q.inverse)}
                            </td>
                          ))}
                          <td className="px-3 py-2.5 border-r border-slate-200 text-center font-semibold align-top">{row.fatal}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 text-center font-semibold align-top">{row.defects}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 text-center font-semibold align-top">{row.num}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 text-center font-semibold align-top">{row.denom}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 text-center font-bold align-top">{row.qaScore}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 text-center font-medium align-top">{row.banding}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 max-w-[260px] whitespace-normal align-top">{row.transactionSummary}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 max-w-[240px] whitespace-normal align-top">{row.strength}</td>
                          <td className="px-3 py-2.5 border-r border-slate-200 max-w-[280px] whitespace-normal align-top">{row.areasOfImprovement}</td>
                          <td className="px-3 py-2.5 align-top">{row.auditor}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {statusNote && <div className="text-xs text-emerald-400 font-medium">{statusNote}</div>}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
                {/* Scorecard Summary Bar */}
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 p-4 rounded-xl bg-slate-900/90 border border-slate-800">
                  <div>
                    <div className="text-[11px] text-slate-400">QA Score</div>
                    <div className={`text-xl font-bold mt-0.5 ${selectedAudit.qaScoreNum >= 90 ? 'text-emerald-400' : selectedAudit.qaScoreNum >= 80 ? 'text-amber-300' : 'text-red-400'}`}>
                      {selectedAudit.qaScore}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Banding</div>
                    <div className="text-sm font-bold text-white mt-1.5">{selectedAudit.banding}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Fatal</div>
                    <div className={`text-lg font-bold mt-0.5 ${selectedAudit.fatal > 0 ? 'text-red-400' : 'text-emerald-400'}`}>{selectedAudit.fatal}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Defects</div>
                    <div className={`text-lg font-bold mt-0.5 ${selectedAudit.defects > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>{selectedAudit.defects}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Num / Denom</div>
                    <div className="text-sm font-bold text-slate-200 mt-1.5">{selectedAudit.num} / {selectedAudit.denom}</div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={() => downloadExcel(selectedAudit)}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .xlsx</span>
                    </button>
                  </div>
                </div>

                {/* Metadata Grid (Columns 1-9) */}
                <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Ticket & Audit Metadata</h3>
                    {selectedAudit.snUrl && (
                      <a
                        href={selectedAudit.snUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                      >
                        <span>Open in ServiceNow ({selectedAudit.ticketNumber})</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                    <div>
                      <label className="text-slate-400 block mb-1">S. No</label>
                      <div className="px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 font-mono">{selectedAudit.sNo}</div>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Lead</label>
                      <input
                        value={selectedAudit.lead}
                        onChange={e => setSelectedAudit({ ...selectedAudit, lead: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-white outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Engineer Name</label>
                      <input
                        value={selectedAudit.engineerName}
                        onChange={e => setSelectedAudit({ ...selectedAudit, engineerName: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-white outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Week / Month</label>
                      <div className="px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800">{selectedAudit.week} • {selectedAudit.month}</div>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Status</label>
                      <div className="px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 text-emerald-300 font-semibold">{selectedAudit.status}</div>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Date of Audit</label>
                      <div className="px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 font-mono">{selectedAudit.dateOfAudit}</div>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Date of Ticket Creation</label>
                      <div className="px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 font-mono">{selectedAudit.dateOfTicketCreation}</div>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Ticket Number</label>
                      <div className="px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 font-mono text-blue-300 font-bold">{selectedAudit.ticketNumber}</div>
                    </div>
                    <div className="md:col-span-2">
                      <label className="text-slate-400 block mb-1">Auditor</label>
                      <input
                        value={selectedAudit.auditor}
                        onChange={e => setSelectedAudit({ ...selectedAudit, auditor: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-white outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>

                {/* 25 Quality Audit Parameters Table */}
                <div className="rounded-xl bg-slate-900/60 border border-slate-800 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">25 Quality Evaluation Parameters (Orange = High-Impact / Critical)</h3>
                    <span className="text-[11px] text-slate-400">Auto-populated from real CQA chat & live ServiceNow ticket</span>
                  </div>
                  <div className="divide-y divide-slate-800/80">
                    {AUDIT_QUESTIONS_META.map((q, idx) => {
                      const val = selectedAudit.answers?.[q.key] || 'NA';
                      const isDefect = q.inverse ? val === 'Yes' : val === 'No';
                      const ev = selectedAudit.evidence?.[q.key] || '';
                      return (
                        <div key={q.key} className="px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-800/30">
                          <div className="flex-1 min-w-0">
                            <div className={`text-xs font-semibold leading-snug ${q.critical ? 'text-orange-400' : 'text-slate-200'}`}>
                              {idx + 1}. {q.label} <span className="text-[10px] text-slate-500 font-normal">({q.weight} pts{q.inverse ? ', Pass=No' : ''})</span>
                            </div>
                            {ev && (
                              <div className="text-[11px] text-slate-400 mt-1 flex items-start gap-1.5">
                                {isDefect
                                  ? <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
                                  : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500/80 flex-shrink-0 mt-0.5" />}
                                <span>{ev}</span>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <select
                              value={val}
                              onChange={e => handleAnswerChange(q.key, e.target.value)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border outline-none cursor-pointer ${
                                val === 'NA'
                                  ? 'bg-slate-800 border-slate-700 text-slate-300'
                                  : isDefect
                                    ? 'bg-red-500/20 border-red-500/40 text-red-300'
                                    : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                              }`}
                            >
                              <option value="Yes" className="bg-slate-900 text-white">Yes</option>
                              <option value="No" className="bg-slate-900 text-white">No</option>
                              <option value="NA" className="bg-slate-900 text-white">NA</option>
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Narrative Summary Fields */}
                <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="text-slate-300 font-semibold block mb-1.5">Transaction Summary</label>
                    <textarea
                      rows={3}
                      value={selectedAudit.transactionSummary}
                      onChange={e => setSelectedAudit({ ...selectedAudit, transactionSummary: e.target.value })}
                      className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-semibold block mb-1.5">Strength</label>
                    <textarea
                      rows={3}
                      value={selectedAudit.strength}
                      onChange={e => setSelectedAudit({ ...selectedAudit, strength: e.target.value })}
                      className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-semibold block mb-1.5">Areas of Improvement</label>
                    <textarea
                      rows={3}
                      value={selectedAudit.areasOfImprovement}
                      onChange={e => setSelectedAudit({ ...selectedAudit, areasOfImprovement: e.target.value })}
                      className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* Save & Export Footer */}
                <div className="flex items-center justify-between pt-2 pb-4">
                  <div className="text-xs text-emerald-400">{statusNote}</div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={handleSaveAudit}
                      disabled={saving}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? 'Saving...' : 'Save & Recalculate Score'}</span>
                    </button>
                    <button
                      onClick={() => downloadExcel(selectedAudit)}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download {selectedAudit.ticketNumber}.xlsx</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ChatQualityAnalysisModal;
