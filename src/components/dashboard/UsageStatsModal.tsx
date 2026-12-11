import React, { useState, useEffect } from 'react';
import { X, RefreshCw, Search, Clock, Mic, Database, DollarSign } from 'lucide-react';

interface SessionLog {
  session_id: string;
  user_email: string;
  login_time: string;
  logout_time: string;
  total_duration_seconds: number;
  mic_on_duration_seconds: number;
  idle_duration_seconds: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  azure_credits_usd: number;
}

interface DailyLog {
  date: string;
  user_email: string;
  session_count: number;
  total_duration_seconds: number;
  mic_on_duration_seconds: number;
  idle_duration_seconds: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  azure_credits_usd: number;
}

interface WeeklyLog {
  year: number;
  week: number;
  user_email: string;
  session_count: number;
  total_duration_seconds: number;
  mic_on_duration_seconds: number;
  idle_duration_seconds: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  azure_credits_usd: number;
}

interface MonthlyLog {
  year: number;
  month: number;
  user_email: string;
  session_count: number;
  total_duration_seconds: number;
  mic_on_duration_seconds: number;
  idle_duration_seconds: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  azure_credits_usd: number;
}

interface UsageStatsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserEmail?: string;
}

const UsageStatsModal: React.FC<UsageStatsModalProps> = ({ isOpen, onClose, currentUserEmail }) => {
  const [activeTab, setActiveTab] = useState<'sessions' | 'daily' | 'weekly' | 'monthly'>('sessions');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<string>('');
  
  const [sessionsData, setSessionsData] = useState<SessionLog[]>([]);
  const [dailyData, setDailyData] = useState<DailyLog[]>([]);
  const [weeklyData, setWeeklyData] = useState<WeeklyLog[]>([]);
  const [monthlyData, setMonthlyData] = useState<MonthlyLog[]>([]);

  const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';

  const fetchStats = async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${backendUrl}/api/usage-stats`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      if (data.success) {
        setSessionsData(data.sessions || []);
        setDailyData(data.daily || []);
        setWeeklyData(data.weekly || []);
        setMonthlyData(data.monthly || []);
        setLastRefresh(new Date().toLocaleTimeString());
      } else {
        throw new Error(data.error || 'Failed to fetch logs');
      }
    } catch (err: any) {
      console.error('[UsageStatsModal] Error fetching stats:', err);
      if (!silent) setError(err.message || 'Error loading logs from server');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Initial fetch + auto-refresh every 5s while modal is open
  useEffect(() => {
    if (isOpen) {
      fetchStats();
      let interval: ReturnType<typeof setInterval> | null = null;
      if (autoRefresh) {
        interval = setInterval(() => fetchStats(true), 5000);
      }
      return () => {
        if (interval) clearInterval(interval);
      };
    }
  }, [isOpen, autoRefresh]);

  if (!isOpen) return null;

  const formatDuration = (sec: number) => {
    if (sec < 0) return '0s';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  // Filter calculations based on active tab and search
  const filteredSessions = sessionsData.filter(s => 
    s.user_email.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const filteredDaily = dailyData.filter(d => 
    d.user_email.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const filteredWeekly = weeklyData.filter(w => 
    w.user_email.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const filteredMonthly = monthlyData.filter(m => 
    m.user_email.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // General summaries
  const totalDuration = sessionsData.reduce((acc, s) => acc + s.total_duration_seconds, 0);
  const totalMicDuration = sessionsData.reduce((acc, s) => acc + s.mic_on_duration_seconds, 0);
  const totalTokens = sessionsData.reduce((acc, s) => acc + s.total_tokens, 0);
  const totalAzureCredits = sessionsData.reduce((acc, s) => acc + s.azure_credits_usd, 0);

  const getMonthName = (mNum: number) => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return months[mNum - 1] || mNum.toString();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={onClose} />
      
      {/* Modal Container */}
      <div 
        className="relative rounded-2xl shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
        style={{ 
          background: 'linear-gradient(165deg, #0f172a 0%, #1e293b 100%)', 
          border: '1px solid rgba(255,255,255,0.08)',
          boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)'
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-white/5 flex-shrink-0">
          <div>
            <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              📊 Usage Analytics Dashboard
              {autoRefresh && (
                <span className="flex items-center gap-1.5 ml-2 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider"
                  style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.25)' }}>
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
                  </span>
                  Live
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Track logins, microphone durations, LLM token usages, and estimated Azure credit costs.
              {lastRefresh && <span className="ml-2 text-slate-500">Last updated: {lastRefresh}</span>}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {/* Auto-refresh toggle */}
            <button
              onClick={() => setAutoRefresh(!autoRefresh)}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all border"
              style={{
                background: autoRefresh ? 'rgba(34,197,94,0.15)' : 'rgba(255,255,255,0.03)',
                color: autoRefresh ? '#4ade80' : '#94a3b8',
                border: autoRefresh ? '1px solid rgba(34,197,94,0.25)' : '1px solid rgba(255,255,255,0.1)'
              }}
              title={autoRefresh ? 'Auto-refresh ON (every 5s)' : 'Auto-refresh OFF'}
            >
              {autoRefresh ? '⏸ Pause' : '▶ Auto'}
            </button>
            <button 
              onClick={() => fetchStats()}
              disabled={loading}
              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition-all disabled:opacity-50"
              title="Refresh Stats"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button 
              onClick={onClose}
              className="p-2 rounded-lg bg-white/5 hover:bg-red-500/20 hover:text-red-300 border border-white/10 text-slate-400 transition-all"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-hidden p-5 flex flex-col gap-5">
          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 flex-shrink-0">
            {[
              { label: 'Total Active Time', val: formatDuration(totalDuration), icon: <Clock className="w-5 h-5 text-blue-400" />, desc: 'Combined login duration' },
              { label: 'Total Mic Duration', val: formatDuration(totalMicDuration), icon: <Mic className="w-5 h-5 text-emerald-400" />, desc: 'Speech recognition active' },
              { label: 'Total Tokens Used', val: totalTokens.toLocaleString(), icon: <Database className="w-5 h-5 text-purple-400" />, desc: 'AI assistant tokens' },
              { label: 'Est. Azure Credits', val: `$${totalAzureCredits.toFixed(4)}`, icon: <DollarSign className="w-5 h-5 text-yellow-400" />, desc: 'STT + LLM calculated cost' }
            ].map((c, i) => (
              <div 
                key={i} 
                className="rounded-xl p-3.5 flex items-start gap-3.5 transition-all duration-300 hover:scale-[1.01]"
                style={{ 
                  background: 'rgba(255,255,255,0.03)', 
                  border: '1px solid rgba(255,255,255,0.05)',
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.02)'
                }}
              >
                <div className="p-2.5 rounded-lg bg-white/5 flex-shrink-0">
                  {c.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">{c.label}</div>
                  <div className="text-lg font-bold text-slate-200 mt-1 truncate">{c.val}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5 truncate">{c.desc}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Filtering and Tabs Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 flex-shrink-0">
            {/* Search Input */}
            <div className="relative max-w-xs w-full">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Search className="h-4 w-4 text-slate-500" />
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Filter by agent email..."
                className="w-full pl-9 pr-4 py-1.5 bg-white/5 border border-white/10 rounded-lg text-sm text-slate-300 placeholder-slate-500 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/30 transition-all"
              />
            </div>

            {/* Tab buttons */}
            <div className="flex bg-slate-900/60 p-1 rounded-lg border border-white/5">
              {[
                { id: 'sessions', label: 'Sessions' },
                { id: 'daily', label: 'Daily' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'monthly', label: 'Monthly' }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className="px-3.5 py-1 text-xs font-semibold rounded-md transition-all whitespace-nowrap"
                  style={{
                    background: activeTab === tab.id ? 'rgba(59,130,246,0.2)' : 'transparent',
                    color: activeTab === tab.id ? '#60a5fa' : '#94a3b8',
                    border: activeTab === tab.id ? '1px solid rgba(59,130,246,0.25)' : '1px solid transparent'
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Table Container */}
          <div className="flex-1 overflow-auto rounded-xl border border-white/5 bg-slate-950/20 custom-scrollbar">
            {loading ? (
              <div className="flex flex-col items-center justify-center h-full py-10 gap-3">
                <RefreshCw className="w-8 h-8 text-blue-500 animate-spin" />
                <p className="text-sm text-slate-400">Fetching usage statistics...</p>
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center h-full py-10 text-center px-4">
                <div className="text-3xl mb-2">⚠️</div>
                <p className="text-sm font-semibold text-red-400">{error}</p>
                <button 
                  onClick={fetchStats}
                  className="mt-4 px-4 py-2 bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-blue-300 text-xs font-semibold rounded-lg transition-all"
                >
                  Try Again
                </button>
              </div>
            ) : (
              <>
                {/* 1. SESSIONS VIEW */}
                {activeTab === 'sessions' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-900/80 sticky top-0 z-10 border-b border-white/10 text-slate-400 text-[10px] font-bold uppercase tracking-wider">
                        <th className="p-3">Agent Email</th>
                        <th className="p-3">Login / Logout Time</th>
                        <th className="p-3 text-right">Active Duration</th>
                        <th className="p-3 text-right">Mic On Duration</th>
                        <th className="p-3 text-right">Idle Duration</th>
                        <th className="p-3 text-right">Tokens Used (In/Out)</th>
                        <th className="p-3 text-right">Azure Credit Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-xs text-slate-300">
                      {filteredSessions.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="text-center p-8 text-slate-500 italic">No session logs found.</td>
                        </tr>
                      ) : (
                        filteredSessions.map((row, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                            <td className="p-3 font-medium text-slate-200">{row.user_email}</td>
                            <td className="p-3 text-slate-400 leading-normal">
                              <div>In: {row.login_time}</div>
                              <div className="mt-0.5">Out: {row.logout_time}</div>
                            </td>
                            <td className="p-3 text-right font-semibold">{formatDuration(row.total_duration_seconds)}</td>
                            <td className="p-3 text-right text-emerald-400 font-medium">{formatDuration(row.mic_on_duration_seconds)}</td>
                            <td className="p-3 text-right text-slate-400">{formatDuration(row.idle_duration_seconds)}</td>
                            <td className="p-3 text-right leading-normal">
                              <div className="font-semibold text-slate-200">{row.total_tokens.toLocaleString()}</div>
                              <div className="text-[10px] text-slate-500">({row.prompt_tokens}/{row.completion_tokens})</div>
                            </td>
                            <td className="p-3 text-right text-yellow-400 font-bold">${row.azure_credits_usd.toFixed(4)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {/* 2. DAILY VIEW */}
                {activeTab === 'daily' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-900/80 sticky top-0 z-10 border-b border-white/10 text-slate-400 text-[10px] font-bold uppercase tracking-wider">
                        <th className="p-3">Log Date</th>
                        <th className="p-3">Agent Email</th>
                        <th className="p-3 text-center">Sessions</th>
                        <th className="p-3 text-right">Active Duration</th>
                        <th className="p-3 text-right">Mic On Duration</th>
                        <th className="p-3 text-right">Idle Duration</th>
                        <th className="p-3 text-right">Total Tokens</th>
                        <th className="p-3 text-right">Total Azure Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-xs text-slate-300">
                      {filteredDaily.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="text-center p-8 text-slate-500 italic">No daily aggregations found.</td>
                        </tr>
                      ) : (
                        filteredDaily.map((row, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                            <td className="p-3 font-semibold text-slate-200">{row.date}</td>
                            <td className="p-3 font-medium text-slate-400">{row.user_email}</td>
                            <td className="p-3 text-center font-semibold text-blue-400">{row.session_count}</td>
                            <td className="p-3 text-right font-semibold">{formatDuration(row.total_duration_seconds)}</td>
                            <td className="p-3 text-right text-emerald-400 font-medium">{formatDuration(row.mic_on_duration_seconds)}</td>
                            <td className="p-3 text-right text-slate-400">{formatDuration(row.idle_duration_seconds)}</td>
                            <td className="p-3 text-right text-purple-400 font-semibold">{row.total_tokens.toLocaleString()}</td>
                            <td className="p-3 text-right text-yellow-400 font-bold">${row.azure_credits_usd.toFixed(4)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {/* 3. WEEKLY VIEW */}
                {activeTab === 'weekly' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-900/80 sticky top-0 z-10 border-b border-white/10 text-slate-400 text-[10px] font-bold uppercase tracking-wider">
                        <th className="p-3">Year / Week</th>
                        <th className="p-3">Agent Email</th>
                        <th className="p-3 text-center">Sessions</th>
                        <th className="p-3 text-right">Active Duration</th>
                        <th className="p-3 text-right">Mic On Duration</th>
                        <th className="p-3 text-right">Idle Duration</th>
                        <th className="p-3 text-right">Total Tokens</th>
                        <th className="p-3 text-right">Total Azure Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-xs text-slate-300">
                      {filteredWeekly.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="text-center p-8 text-slate-500 italic">No weekly aggregations found.</td>
                        </tr>
                      ) : (
                        filteredWeekly.map((row, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                            <td className="p-3 font-semibold text-slate-200">Year {row.year}, Wk {row.week}</td>
                            <td className="p-3 font-medium text-slate-400">{row.user_email}</td>
                            <td className="p-3 text-center font-semibold text-blue-400">{row.session_count}</td>
                            <td className="p-3 text-right font-semibold">{formatDuration(row.total_duration_seconds)}</td>
                            <td className="p-3 text-right text-emerald-400 font-medium">{formatDuration(row.mic_on_duration_seconds)}</td>
                            <td className="p-3 text-right text-slate-400">{formatDuration(row.idle_duration_seconds)}</td>
                            <td className="p-3 text-right text-purple-400 font-semibold">{row.total_tokens.toLocaleString()}</td>
                            <td className="p-3 text-right text-yellow-400 font-bold">${row.azure_credits_usd.toFixed(4)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {/* 4. MONTHLY VIEW */}
                {activeTab === 'monthly' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-900/80 sticky top-0 z-10 border-b border-white/10 text-slate-400 text-[10px] font-bold uppercase tracking-wider">
                        <th className="p-3">Year / Month</th>
                        <th className="p-3">Agent Email</th>
                        <th className="p-3 text-center">Sessions</th>
                        <th className="p-3 text-right">Active Duration</th>
                        <th className="p-3 text-right">Mic On Duration</th>
                        <th className="p-3 text-right">Idle Duration</th>
                        <th className="p-3 text-right">Total Tokens</th>
                        <th className="p-3 text-right">Total Azure Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-xs text-slate-300">
                      {filteredMonthly.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="text-center p-8 text-slate-500 italic">No monthly aggregations found.</td>
                        </tr>
                      ) : (
                        filteredMonthly.map((row, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                            <td className="p-3 font-semibold text-slate-200">Year {row.year}, {getMonthName(row.month)}</td>
                            <td className="p-3 font-medium text-slate-400">{row.user_email}</td>
                            <td className="p-3 text-center font-semibold text-blue-400">{row.session_count}</td>
                            <td className="p-3 text-right font-semibold">{formatDuration(row.total_duration_seconds)}</td>
                            <td className="p-3 text-right text-emerald-400 font-medium">{formatDuration(row.mic_on_duration_seconds)}</td>
                            <td className="p-3 text-right text-slate-400">{formatDuration(row.idle_duration_seconds)}</td>
                            <td className="p-3 text-right text-purple-400 font-semibold">{row.total_tokens.toLocaleString()}</td>
                            <td className="p-3 text-right text-yellow-400 font-bold">${row.azure_credits_usd.toFixed(4)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-white/5 bg-slate-950/40 flex justify-end flex-shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-lg shadow-lg hover:shadow-blue-500/20 transition-all duration-200"
          >
            Close Dashboard
          </button>
        </div>
      </div>
    </div>
  );
};

export default UsageStatsModal;
