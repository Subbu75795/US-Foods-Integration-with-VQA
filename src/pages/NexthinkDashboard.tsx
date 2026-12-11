import React, { useState, useCallback, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, Cell } from 'recharts';
import { Monitor, Activity, Package, Trophy, Link as LinkIcon, HardDrive, Wifi } from 'lucide-react';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5989';

// ══════════════════════════════════════════════════════════════════════
// TABS config — queryId maps to the NQL query ids
// ══════════════════════════════════════════════════════════════════════
type TabId = 'properties' | 'performance' | 'apps' | 'connectivity' | 'dex' | 'memory' | 'compliance' | 'action_hub';

const CONNECTIVITY_NQL_QUERY = `devices during past 24h | where device.name == $device_name | include connection.events during past 24h | compute incoming_traffic_gb = incoming_traffic.sum() / 1073741824, outgoing_traffic_mb = outgoing_traffic.sum() / 1048576, total_connections = (number_of_established_connections.sum() + number_of_failed_connections.sum()), failed_connections = number_of_failed_connections.sum(), packet_loss_percent = (number_of_failed_connections.sum() * 100.0) / (number_of_established_connections.sum() + number_of_failed_connections.sum()) | include connectivity.events during past 24h | compute wifi_signal_strength = wifi.signal_strength.avg(), connectivity_type = primary_physical_adapter.type.last(), last_connectivity_type = last_connectivity_type.last() | list device.name, device.last_seen, connectivity_type, last_connectivity_type, incoming_traffic_gb, outgoing_traffic_mb, packet_loss_percent, wifi_signal_strength`;

// Both connectivity queries run in parallel when the Connectivity tab is active
const CONNECTIVITY_QUERY_1 = '#connection_status_report'; // custom NQL
const CONNECTIVITY_QUERY_2 = '#network_status_vqa';        // Nexthink built-in

const TABS: { id: TabId; label: string; icon: React.ReactNode; queryId: string; query?: string; color: string }[] = [
    { id: 'properties', label: 'Device Properties', icon: <Monitor size={18} strokeWidth={2.5} />, queryId: '#device_information_properties', color: '#3b82f6' },
    { id: 'performance', label: 'Performance', icon: <Activity size={18} strokeWidth={2.5} />, queryId: '#device_performance', color: '#06b6d4' },
    { id: 'memory', label: 'Storage & Memory', icon: <HardDrive size={18} strokeWidth={2.5} />, queryId: '#memory_gm', color: '#10b981' },
    { id: 'apps', label: 'Applications', icon: <Package size={18} strokeWidth={2.5} />, queryId: '#app_gm', color: '#8b5cf6' },
    // connectivity uses BOTH query IDs — see loadTab for dual-fetch logic
    { id: 'connectivity', label: 'Connectivity Status', icon: <Wifi size={18} strokeWidth={2.5} />, queryId: CONNECTIVITY_QUERY_1, query: CONNECTIVITY_NQL_QUERY, color: '#22d3ee' },
    { id: 'dex', label: 'DEX Score', icon: <Trophy size={18} strokeWidth={2.5} />, queryId: '#dex_device_score', color: '#f59e0b' },
    { id: 'compliance', label: 'Device Compliance Checklist', icon: <Monitor size={18} strokeWidth={2.5} />, queryId: 'none', color: '#10b981' },
    { id: 'action_hub', label: 'Action Hub', icon: <Activity size={18} strokeWidth={2.5} />, queryId: 'none', color: '#ef4444' },
];

// ══════════════════════════════════════════════════════════════════════
// API helper
// ══════════════════════════════════════════════════════════════════════
async function fetchNQL(queryId: string, deviceName: string, rawQuery?: string) {
    const body: Record<string, any> = { queryId, parameters: { device_name: deviceName } };
    if (rawQuery) body.query = rawQuery;
    const res = await fetch(`${BACKEND_URL}/api/nexthink/nql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json.success) throw new Error(json.error || 'Query failed');
    // data may be array of row-objects (already parsed by backend) or raw
    const rows: Record<string, any>[] = Array.isArray(json.data) ? json.data : [];
    return { rows, columns: json.columns || [], raw: json.raw };
}

// ══════════════════════════════════════════════════════════════════════
// Utility helpers
// ══════════════════════════════════════════════════════════════════════
function fmtKey(k: string): string {
    return k
        .replace(/^device\./i, '')
        .replace(/\./g, ' ')
        .replace(/_+$/g, '')
        .replace(/_/g, ' ')
        .replace(/(cpu|gpu|os|ip|id|ram|hdd|ssd)/gi, s => s.toUpperCase())
        .replace(/\w/g, c => c.toUpperCase())
        .trim();
}

function fmtVal(v: any): string {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (Array.isArray(v)) {
        // Render number arrays as version-like dots (e.g. 4.8.130.0), otherwise comma separate
        if (v.every(item => typeof item === 'number' || !isNaN(Number(item)))) return v.join('.');
        return v.join(', ');
    }
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
}

function isNumericLike(v: any): boolean {
    if (typeof v === 'number') return true;
    if (typeof v === 'string') return !isNaN(parseFloat(v)) && v.trim() !== '';
    return false;
}

function numVal(v: any): number {
    return typeof v === 'number' ? v : parseFloat(String(v)) || 0;
}

// Detect a score-like field (0-10 or 0-100)
function detectScore(rows: Record<string, any>[]): { key: string; val: number; max: number } | null {
    if (!rows.length) return null;
    for (const [k, v] of Object.entries(rows[0])) {
        if (isNumericLike(v)) {
            const n = numVal(v);
            if (n >= 0 && n <= 10) return { key: k, val: n, max: 10 };
            if (n >= 0 && n <= 100) return { key: k, val: n, max: 100 };
        }
    }
    return null;
}

// ══════════════════════════════════════════════════════════════════════
// Design tokens
// ══════════════════════════════════════════════════════════════════════
const C = {
    bg: '#0d1117',
    bgCard: '#161b27',
    bgCard2: '#1c2333',
    border: '#21293d',
    borderHi: '#2d3a52',
    blue: '#3b82f6',
    blueLight: '#60a5fa',
    cyan: '#06b6d4',
    text: '#e2e8f0',
    textMid: '#94a3b8',
    textDim: '#64748b',
    green: '#22c55e',
    yellow: '#eab308',
    red: '#ef4444',
    purple: '#8b5cf6',
};

const css = {
    card: {
        background: C.bgCard,
        border: `1px solid ${C.border}`,
        borderRadius: 12,
        padding: '16px 18px',
        transition: 'border-color .2s, transform .15s',
    } as React.CSSProperties,
};

// ══════════════════════════════════════════════════════════════════════
// Spinner
// ══════════════════════════════════════════════════════════════════════
const Spinner = ({ label = 'Loading data…' }: { label?: string }) => (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '60px 0', gap: 16 }}>
        <div style={{
            width: 40, height: 40, borderRadius: '50%',
            border: `3px solid ${C.border}`, borderTopColor: C.blue,
            animation: 'nxSpin .7s linear infinite',
        }} />
        <span style={{ color: C.textDim, fontSize: 13 }}>{label}</span>
    </div>
);

// ══════════════════════════════════════════════════════════════════════
// MetricCard
// ══════════════════════════════════════════════════════════════════════
function MetricCard({ label, value, accent = C.blue }: { label: string; value: string; accent?: string }) {
    return (
        <div
            style={{ ...css.card, cursor: 'default', overflow: 'hidden', position: 'relative' }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = accent; e.currentTarget.style.transform = 'translateY(-2px)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.transform = 'translateY(0)'; }}
        >
            <div style={{
                position: 'absolute', top: 0, left: 0, width: '100%', height: 2,
                background: accent, borderRadius: '12px 12px 0 0',
            }} />
            <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8, marginTop: 4 }}>
                {label}
            </div>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, wordBreak: 'break-all', lineHeight: 1.3 }}>
                {value}
            </div>
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// Progress bar row (for performance data)
// ══════════════════════════════════════════════════════════════════════
function ProgressRow({ label, value, max = 100, color = C.blue, unit = '%' }: {
    label: string; value: number; max?: number; color?: string; unit?: string;
}) {
    const pct = Math.min(100, Math.max(0, max ? (value / max) * 100 : value));
    return (
        <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 13, color: C.textMid }}>{label}</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: C.text }}>{value}{unit}</span>
            </div>
            <div style={{ height: 6, background: C.border, borderRadius: 3, overflow: 'hidden' }}>
                <div style={{
                    height: '100%', width: `${pct}%`, borderRadius: 3,
                    background: `linear-gradient(90deg, ${color}, ${color}cc)`,
                    transition: 'width .6s cubic-bezier(.4,0,.2,1)',
                    boxShadow: `0 0 8px ${color}55`,
                }} />
            </div>
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// DEX Gauge
// ══════════════════════════════════════════════════════════════════════
function DexGauge({ score, max = 10 }: { score: number; max?: number }) {
    const pct = Math.min(100, Math.max(0, (score / max) * 100));
    const color = pct >= 70 ? C.green : pct >= 40 ? C.yellow : C.red;
    const label = pct >= 70 ? 'Good' : pct >= 40 ? 'Fair' : 'Poor';
    const deg = (pct / 100) * 270; // 270° arc

    return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '32px 0' }}>
            <div style={{ position: 'relative', width: 180, height: 180 }}>
                {/* Background ring */}
                <svg viewBox="0 0 180 180" style={{ position: 'absolute', inset: 0, transform: 'rotate(-135deg)' }}>
                    <circle cx="90" cy="90" r="74" fill="none" stroke={C.border} strokeWidth="10" strokeDasharray={`${(270 / 360) * 2 * Math.PI * 74} ${2 * Math.PI * 74}`} />
                    <circle cx="90" cy="90" r="74" fill="none" stroke={color} strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={`${(deg / 360) * 2 * Math.PI * 74} ${2 * Math.PI * 74}`}
                        style={{ filter: `drop-shadow(0 0 8px ${color}88)`, transition: 'stroke-dasharray .8s cubic-bezier(.4,0,.2,1)' }}
                    />
                </svg>
                <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <span style={{ fontSize: 42, fontWeight: 800, color, letterSpacing: '-1px' }}>{score.toFixed(1)}</span>
                    <span style={{ fontSize: 12, color: C.textDim }}>/ {max}</span>
                </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 10, height: 10, borderRadius: '50%', background: color, boxShadow: `0 0 8px ${color}` }} />
                <span style={{ fontSize: 16, fontWeight: 700, color: C.text }}>DEX Score: {label}</span>
            </div>
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// Data Table
// ══════════════════════════════════════════════════════════════════════
function DataTable({ rows, accentColor = C.blue }: { rows: Record<string, any>[]; accentColor?: string }) {
    const [page, setPage] = useState(0);
    const PAGE_SIZE = 15;
    if (!rows.length) return <EmptyState message="No records found." />;
    const keys = Object.keys(rows[0]).filter(k => {
        const lower = k.toLowerCase();
        return !lower.includes('collector_uid') && !lower.includes('collector.uid');
    });
    const totalPages = Math.ceil(rows.length / PAGE_SIZE);
    const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

    return (
        <div>
            <div style={{ overflowX: 'auto', borderRadius: 10, border: `1px solid ${C.border}` }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                        <tr style={{ background: C.bgCard2 }}>
                            {keys.map(k => (
                                <th key={k} style={{
                                    padding: '11px 14px', textAlign: 'left', whiteSpace: 'nowrap',
                                    color: accentColor, fontSize: 11, fontWeight: 700,
                                    textTransform: 'uppercase', letterSpacing: '0.06em',
                                    borderBottom: `1px solid ${C.border}`,
                                }}>
                                    {fmtKey(k)}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {visible.map((row, i) => (
                            <tr
                                key={i}
                                style={{ background: i % 2 === 0 ? 'transparent' : 'rgba(255,255,255,0.015)', transition: 'background .12s' }}
                                onMouseEnter={e => (e.currentTarget.style.background = `${accentColor}0a`)}
                                onMouseLeave={e => (e.currentTarget.style.background = i % 2 === 0 ? 'transparent' : 'rgba(255,255,255,0.015)')}
                            >
                                {keys.map(k => (
                                    <td key={k} style={{
                                        padding: '10px 14px', color: C.textMid,
                                        borderBottom: `1px solid ${C.border}20`, whiteSpace: 'nowrap',
                                        maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis',
                                    }}>
                                        {fmtVal(row[k])}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {totalPages > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, padding: '0 4px' }}>
                    <span style={{ fontSize: 12, color: C.textDim }}>
                        {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, rows.length)} of {rows.length} records
                    </span>
                    <div style={{ display: 'flex', gap: 8 }}>
                        <PageBtn label="←" disabled={page === 0} onClick={() => setPage(p => p - 1)} />
                        {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => (
                            <PageBtn key={i} label={String(i + 1)} active={i === page} onClick={() => setPage(i)} />
                        ))}
                        <PageBtn label="→" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)} />
                    </div>
                </div>
            )}
        </div>
    );
}

function PageBtn({ label, onClick, disabled = false, active = false }: { label: string; onClick: () => void; disabled?: boolean; active?: boolean }) {
    return (
        <button onClick={onClick} disabled={disabled} style={{
            width: 30, height: 30, borderRadius: 6, border: `1px solid ${active ? C.blue : C.border}`,
            background: active ? C.blue : 'transparent', color: active ? '#fff' : disabled ? C.textDim : C.textMid,
            cursor: disabled ? 'default' : 'pointer', fontSize: 12, fontWeight: 600,
        }}>{label}</button>
    );
}

function EmptyState({ message }: { message: string }) {
    return (
        <div style={{ textAlign: 'center', padding: '60px 0', color: C.textDim }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>🔍</div>
            <p style={{ fontSize: 14, margin: 0 }}>{message}</p>
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// Per-tab specialized renderers
// ══════════════════════════════════════════════════════════════════════

function PropertiesView({ rows }: { rows: Record<string, any>[] }) {
    if (!rows.length) return <EmptyState message="No device properties returned." />;
    const obj = rows[0];
    return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
            {Object.entries(obj).map(([k, v]) => (
                <MetricCard key={k} label={fmtKey(k)} value={fmtVal(v)} accent={C.blue} />
            ))}
        </div>
    );
}

function PerformanceView({ rows }: { rows: Record<string, any>[] }) {
    if (!rows.length) return <EmptyState message="No performance data returned." />;

    // Sort time-series data if available
    const chartData = [...rows]
        .sort((a, b) => new Date(a.start_time || 0).getTime() - new Date(b.start_time || 0).getTime())
        .map(r => ({
            time: r.start_time ? new Date(r.start_time).toLocaleString(undefined, { month: 'short', day: 'numeric', ...r.bucket_duration < 86400 && { hour: '2-digit', minute: '2-digit' } }) : '',
            cpu: r.cpu_usage_ != null ? numVal(r.cpu_usage_) : null,
            memory: r.memory_usage_ != null ? numVal(r.memory_usage_) : null,
            disk: r.disk_usage_ != null ? numVal(r.disk_usage_) / (1024 * 1024 * 1024) : null,
            ...r
        }));

    // Find the most recent record that actually contains numeric data (ignores newly started empty buckets)
    const validRow = [...rows].reverse().find(r =>
        Object.entries(r).some(([k, v]) => isNumericLike(v) && !['start_time', 'end_time', 'bucket_duration'].includes(k))
    ) || rows[rows.length - 1];

    const numericEntries = Object.entries(validRow).filter(([k, v]) => isNumericLike(v) && !['start_time', 'end_time', 'bucket_duration'].includes(k));
    const textEntries = Object.entries(validRow).filter(([k, v]) => !isNumericLike(v) && !['start_time', 'end_time', 'bucket_duration'].includes(k));

    const colors = [C.blue, C.cyan, C.purple, C.green, C.yellow, C.red];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {/* Timeline Chart */}
            {rows.length > 1 && chartData.some(d => d.time) && (
                <div style={{ ...css.card, padding: '20px 24px', background: '#ffffff', borderColor: '#e2e8f0' }}>
                    <h3 style={{ fontSize: 14, fontWeight: 600, color: '#334155', textAlign: 'center', marginBottom: 20, marginTop: 0 }}>
                        {validRow['device.name']} - Daily Performance Metrics (Past {rows.length} Days)
                    </h3>
                    <div style={{ height: 350, width: '100%', fontSize: 12 }}>
                        <ResponsiveContainer>
                            <LineChart data={chartData} margin={{ top: 20, right: 140, left: 10, bottom: 10 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={true} horizontal={true} />
                                <XAxis dataKey="time" stroke="#64748b" tick={{ fill: '#64748b' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} tickMargin={10}>
                                    <text x="50%" y="30" textAnchor="middle" fill="#64748b" fontSize="13" fontWeight="500">Date</text>
                                </XAxis>

                                <YAxis yAxisId="left" stroke="#3b82f6" tick={{ fill: '#334155' }} tickLine={false} axisLine={false} label={{ value: 'Cpu Usage (%)', angle: -90, position: 'insideLeft', fill: '#334155', fontWeight: 600, dy: 45 }} />
                                <YAxis yAxisId="right1" orientation="right" stroke="#ec4899" tick={{ fill: '#334155' }} tickLine={false} axisLine={false} label={{ value: 'Memory Usage (%)', angle: 90, position: 'center', fill: '#334155', fontWeight: 600, dx: 25 }} />
                                <YAxis yAxisId="right2" orientation="right" stroke="#eab308" offset={75} tick={{ fill: '#334155' }} tickLine={false} axisLine={false} label={{ value: 'Disk Usage (Gb)', angle: 90, position: 'center', fill: '#334155', fontWeight: 600, dx: 30 }} />

                                <Tooltip
                                    contentStyle={{ background: '#ffffff', border: `1px solid #e2e8f0`, borderRadius: 8, color: '#334155', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}
                                    itemStyle={{ fontSize: 13, fontWeight: 600 }}
                                    labelStyle={{ color: '#64748b', marginBottom: 8, fontWeight: 600 }}
                                    formatter={(value: any, name: string) => [`${Number(value).toFixed(2)}${name.includes('%') ? '%' : ' GB'}`, name]}
                                />
                                <Line connectNulls yAxisId="left" type="monotone" dataKey="cpu" name="Cpu Usage (%)" stroke="#3b82f6" strokeWidth={2} dot={{ r: 4, fill: '#fff', strokeWidth: 2, stroke: '#3b82f6' }} activeDot={{ r: 6 }} />
                                <Line connectNulls yAxisId="right1" type="monotone" dataKey="memory" name="Memory Usage (%)" stroke="#ec4899" strokeWidth={2} dot={{ r: 4, fill: '#fff', strokeWidth: 2, stroke: '#ec4899' }} activeDot={{ r: 6 }} />
                                <Line connectNulls yAxisId="right2" type="monotone" dataKey="disk" name="Disk Usage (Gb)" stroke="#eab308" strokeWidth={2} dot={{ r: 4, fill: '#fff', strokeWidth: 2, stroke: '#eab308' }} activeDot={{ r: 6 }} />

                                <Legend wrapperStyle={{ paddingTop: 20 }} iconType="plainline" iconSize={16} />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                </div>
            )}

            {/* Progress bars for numeric fields */}
            {numericEntries.length > 0 && (
                <div style={{ ...css.card }}>
                    <h3 style={{ fontSize: 13, fontWeight: 700, color: C.textMid, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 20, marginTop: 0 }}>
                        Current Metrics
                    </h3>
                    {numericEntries.map(([k, v], i) => {
                        let n = numVal(v);
                        let unit = n <= 100 ? '%' : '';
                        if (n > 1024 * 1024 * 1024) {
                            n = n / (1024 * 1024 * 1024);
                            unit = 'GB';
                        } else if (k.toLowerCase().includes('queue') || k.toLowerCase().includes('count')) {
                            unit = '';
                        }
                        const col = colors[i % colors.length];
                        return (
                            <ProgressRow key={k} label={fmtKey(k)} value={n}
                                max={n > 100 && unit === '%' ? n * 1.2 : 100} color={col} unit={unit} />
                        );
                    })}
                </div>
            )}

            {/* Text fields as metric cards */}
            {textEntries.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                    {textEntries.map(([k, v]) => (
                        <MetricCard key={k} label={fmtKey(k)} value={fmtVal(v)} accent={C.cyan} />
                    ))}
                </div>
            )}

            {/* If multiple rows, show table too */}
            {rows.length > 1 && <DataTable rows={rows} accentColor={C.cyan} />}
        </div>
    );
}

function DexView({ rows }: { rows: Record<string, any>[] }) {
    if (!rows.length) return <EmptyState message="No DEX score data returned." />;
    const score = detectScore(rows);
    const obj = rows[0];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {score ? (
                <div style={{ ...css.card, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <DexGauge score={score.val} max={score.max} />
                </div>
            ) : null}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                {Object.entries(obj).map(([k, v]) => (
                    <MetricCard key={k} label={fmtKey(k)} value={fmtVal(v)} accent={C.yellow} />
                ))}
            </div>
            {rows.length > 1 && <DataTable rows={rows} accentColor={C.yellow} />}
        </div>
    );
}

// ── Applications View (combines binary + software via #app_gm) ──────────────
const BAR_COLORS = ['#8b5cf6', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#6366f1', '#14b8a6', '#f97316'];

function AppsView({ rows }: { rows: Record<string, any>[] }) {
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(0);
    const PAGE_SIZE = 20;

    if (!rows.length) return <EmptyState message="No application data returned." />;

    // Build product frequency map for bar chart
    const productMap: Record<string, number> = {};
    rows.forEach(r => {
        const prod = r['binary.product_name'] || r['product_name'] || 'Unknown';
        productMap[prod] = (productMap[prod] || 0) + 1;
    });
    const topProducts = Object.entries(productMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([name, count]) => ({ name: name.length > 28 ? name.slice(0, 26) + '…' : name, count, fullName: name }));

    // Filtered rows for table
    const q = search.trim().toLowerCase();
    const filtered = q
        ? rows.filter(r => Object.values(r).some(v => v && String(v).toLowerCase().includes(q)))
        : rows;
    const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
    const visible = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const keys = Object.keys(rows[0]).filter(k => !k.toLowerCase().includes('collector'));

    const handleSearch = (v: string) => { setSearch(v); setPage(0); };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {/* ── Summary pills ── */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
                <MetricCard label="Total Binaries" value={String(rows.length)} accent={C.purple} />
                <MetricCard label="Unique Products" value={String(Object.keys(productMap).length)} accent={C.blue} />
                <MetricCard label="Unknown Product" value={String(productMap['Unknown'] || 0)} accent={C.textDim} />
            </div>

            {/* ── Top Products Bar Chart ── */}
            {topProducts.length > 0 && (
                <div style={{ ...css.card, padding: '20px 24px', background: '#ffffff', borderColor: '#e2e8f0' }}>
                    <h3 style={{ fontSize: 14, fontWeight: 600, color: '#334155', marginBottom: 20, marginTop: 0 }}>
                        Top {topProducts.length} Products by Binary Count
                    </h3>
                    <div style={{ height: 280 }}>
                        <ResponsiveContainer>
                            <BarChart data={topProducts} layout="vertical" margin={{ top: 0, right: 30, left: 10, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                                <XAxis type="number" tick={{ fill: '#64748b' }} tickLine={false} axisLine={false} />
                                <YAxis type="category" dataKey="name" width={180} tick={{ fill: '#334155', fontSize: 12 }} tickLine={false} axisLine={false} />
                                <Tooltip
                                    contentStyle={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, color: '#334155' }}
                                    formatter={(v: any, _: any, props: any) => [v, props?.payload?.fullName || props?.payload?.name]}
                                    labelFormatter={() => ''}
                                />
                                <Bar dataKey="count" name="Binaries" radius={[0, 4, 4, 0]}>
                                    {topProducts.map((_, i) => <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />)}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>
            )}

            {/* ── Search + Table ── */}
            <div style={{ ...css.card }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
                    <div style={{ position: 'relative', flex: 1 }}>
                        <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.textDim }}>🔍</span>
                        <input
                            placeholder="Search binaries or product names…"
                            value={search}
                            onChange={e => handleSearch(e.target.value)}
                            style={{
                                width: '100%', padding: '8px 12px 8px 30px', borderRadius: 8,
                                border: `1px solid ${C.border}`, background: C.bg, color: C.text,
                                fontSize: 13, outline: 'none',
                            }}
                            onFocus={e => e.currentTarget.style.borderColor = C.purple}
                            onBlur={e => e.currentTarget.style.borderColor = C.border}
                        />
                    </div>
                    <span style={{ fontSize: 12, color: C.textDim, whiteSpace: 'nowrap' }}>
                        {filtered.length} of {rows.length} results
                    </span>
                </div>

                <div style={{ overflowX: 'auto', borderRadius: 8, border: `1px solid ${C.border}` }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                        <thead>
                            <tr style={{ background: C.bgCard2 }}>
                                {keys.map(k => (
                                    <th key={k} style={{
                                        padding: '10px 14px', textAlign: 'left',
                                        color: C.purple, fontSize: 11, fontWeight: 700,
                                        textTransform: 'uppercase', letterSpacing: '0.06em',
                                        borderBottom: `1px solid ${C.border}`, whiteSpace: 'nowrap',
                                    }}>{fmtKey(k)}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {visible.map((row, i) => (
                                <tr key={i}
                                    style={{ background: i % 2 === 0 ? 'transparent' : 'rgba(255,255,255,0.012)', transition: 'background .1s' }}
                                    onMouseEnter={e => e.currentTarget.style.background = `${C.purple}0d`}
                                    onMouseLeave={e => e.currentTarget.style.background = i % 2 === 0 ? 'transparent' : 'rgba(255,255,255,0.012)'}
                                >
                                    {keys.map(k => (
                                        <td key={k} style={{
                                            padding: '9px 14px', color: C.textMid,
                                            borderBottom: `1px solid ${C.border}18`, whiteSpace: 'nowrap',
                                            maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis',
                                        }}>
                                            {fmtVal(row[k])}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {totalPages > 1 && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, padding: '0 4px' }}>
                        <span style={{ fontSize: 12, color: C.textDim }}>
                            {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, filtered.length)} of {filtered.length}
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                            <PageBtn label="←" disabled={page === 0} onClick={() => setPage(p => p - 1)} />
                            {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => (
                                <PageBtn key={i} label={String(i + 1)} active={i === page} onClick={() => setPage(i)} />
                            ))}
                            <PageBtn label="→" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)} />
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

// Generic tab view
function GenericView({ rows, accent }: { rows: Record<string, any>[]; accent: string }) {
    if (!rows.length) return <EmptyState message="No data returned for this query." />;
    if (rows.length === 1) {
        return (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                {Object.entries(rows[0]).map(([k, v]) => (
                    <MetricCard key={k} label={fmtKey(k)} value={fmtVal(v)} accent={accent} />
                ))}
            </div>
        );
    }
    return <DataTable rows={rows} accentColor={accent} />;
}

function MemoryView({ rows }: { rows: Record<string, any>[] }) {
    if (!rows.length) return <EmptyState message="No storage data returned." />;
    const obj = rows[0];

    let disks: any[] = [];
    try {
        if (typeof obj['device.disks'] === 'string') {
            disks = JSON.parse(obj['device.disks']);
        } else if (Array.isArray(obj['device.disks'])) {
            disks = obj['device.disks'];
        }
    } catch (e) { }

    const freeBytes = obj['device.last_system_drive_free_space'] || 0;
    const freeGb = (freeBytes / (1024 ** 3)).toFixed(1);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ ...css.card, display: 'flex', alignItems: 'center', gap: 16 }}>
                <div style={{ width: 48, height: 48, borderRadius: 12, background: `${C.green}22`, color: C.green, display: 'flex', alignItems: 'center', justifyItems: 'center', justifyContent: 'center' }}>
                    <HardDrive size={24} />
                </div>
                <div>
                    <div style={{ fontSize: 13, color: C.textMid, fontWeight: 600, textTransform: 'uppercase' }}>System Drive Free Space</div>
                    <div style={{ fontSize: 24, color: C.text, fontWeight: 700 }}>{freeGb} GB</div>
                </div>
            </div>

            {disks.length > 0 && (
                <div style={{ ...css.card, padding: 0, overflow: 'hidden' }}>
                    <div style={{ padding: '20px 24px', borderBottom: `1px solid ${C.border}` }}>
                        <h3 style={{ fontSize: 14, margin: 0, color: C.text }}>Physical Volumes & Disks</h3>
                    </div>
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                            <thead>
                                <tr style={{ borderBottom: `1px solid ${C.border}`, color: C.textMid, background: C.bgCard2 }}>
                                    <th style={{ padding: '12px 24px', fontWeight: 600 }}>Name</th>
                                    <th style={{ padding: '12px 24px', fontWeight: 600 }}>Type</th>
                                    <th style={{ padding: '12px 24px', fontWeight: 600 }}>Size</th>
                                    <th style={{ padding: '12px 24px', fontWeight: 600 }}>Boot Disk</th>
                                    <th style={{ padding: '12px 24px', fontWeight: 600 }}>Serial Number</th>
                                </tr>
                            </thead>
                            <tbody>
                                {disks.map((d, i) => (
                                    <tr key={i} style={{ borderBottom: `1px solid ${C.border}55` }}>
                                        <td style={{ padding: '14px 24px', color: C.text, fontWeight: 500 }}>{d.name || 'Unknown'}</td>
                                        <td style={{ padding: '14px 24px', color: C.textMid }}>{d.type === 3 ? 'SSD/NVMe' : d.type === 2 ? 'HDD' : 'Unknown'}</td>
                                        <td style={{ padding: '14px 24px', color: C.textMid }}>{d.size ? (d.size / (1024 ** 3)).toFixed(1) + ' GB' : '-'}</td>
                                        <td style={{ padding: '14px 24px' }}>{d.bootDisk ? <span style={{ color: C.green, fontWeight: 600 }}>Yes</span> : <span style={{ color: C.textDim }}>No</span>}</td>
                                        <td style={{ padding: '14px 24px', color: C.textDim, fontFamily: 'monospace' }}>{d.serialNumber?.trim() || '-'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            <DataTable rows={rows.map(r => { const clone = { ...r }; delete clone['device.disks']; return clone; })} accentColor={C.green} />
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// Connectivity Status View
// ══════════════════════════════════════════════════════════════════════
type StatusLevel = 'good' | 'fair' | 'bad';

function getStatus(level: StatusLevel): { label: string; color: string; bg: string; dot: string } {
    switch (level) {
        case 'good': return { label: 'Good', color: '#22c55e', bg: 'rgba(34,197,94,0.12)', dot: '#22c55e' };
        case 'fair': return { label: 'Fair', color: '#eab308', bg: 'rgba(234,179,8,0.12)', dot: '#eab308' };
        case 'bad': return { label: 'Bad', color: '#ef4444', bg: 'rgba(239,68,68,0.12)', dot: '#ef4444' };
    }
}

function StatusBadge({ level }: { level: StatusLevel }) {
    const s = getStatus(level);
    return (
        <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 5,
            padding: '3px 10px', borderRadius: 20,
            background: s.bg, border: `1px solid ${s.color}33`,
            fontSize: 12, fontWeight: 700, color: s.color,
        }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: s.dot, boxShadow: `0 0 6px ${s.dot}` }} />
            {s.label}
        </span>
    );
}

function packetLossStatus(val: number): StatusLevel {
    if (val <= 2) return 'good';
    if (val <= 5) return 'fair';
    return 'bad';
}

function wifiSignalStatus(val: number): StatusLevel {
    if (val >= -67) return 'good';
    if (val >= -80) return 'fair';
    return 'bad';
}

function lastSeenStatus(val: string): StatusLevel {
    try {
        const diff = Date.now() - new Date(val).getTime();
        const hours = diff / 3600000;
        if (hours <= 2) return 'good';
        if (hours <= 24) return 'fair';
        return 'bad';
    } catch { return 'bad'; }
}

function WifiSignalBars({ dbm }: { dbm: number }) {
    const bars = dbm >= -67 ? 4 : dbm >= -70 ? 3 : dbm >= -80 ? 2 : 1;
    const color = wifiSignalStatus(dbm) === 'good' ? C.green : wifiSignalStatus(dbm) === 'fair' ? C.yellow : C.red;
    return (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 20 }}>
            {[1, 2, 3, 4].map(b => (
                <div key={b} style={{
                    width: 6,
                    height: 4 + b * 4,
                    borderRadius: 2,
                    background: b <= bars ? color : C.border,
                    boxShadow: b <= bars ? `0 0 4px ${color}88` : 'none',
                    transition: 'all .3s',
                }} />
            ))}
        </div>
    );
}

function ConnectivityMetricCard({
    label, value, unit = '', statusLevel, sublabel, icon,
}: {
    label: string; value: string | number; unit?: string; statusLevel?: StatusLevel; sublabel?: string; icon?: React.ReactNode;
}) {
    const s = statusLevel ? getStatus(statusLevel) : null;
    return (
        <div
            style={{
                ...css.card, position: 'relative', overflow: 'hidden',
                transition: 'border-color .2s, transform .15s',
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = s?.color || C.blue; e.currentTarget.style.transform = 'translateY(-2px)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.transform = 'none'; }}
        >
            {s && <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: 3, background: `linear-gradient(90deg, ${s.color}, ${s.color}88)` }} />}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 6 }}>
                <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>{label}</div>
                {icon}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                <div style={{ fontSize: 26, fontWeight: 800, color: s?.color || C.text, letterSpacing: '-0.5px', lineHeight: 1.1 }}>{value}</div>
                {unit && <span style={{ fontSize: 13, color: C.textMid, fontWeight: 500 }}>{unit}</span>}
            </div>
            {sublabel && <div style={{ fontSize: 11, color: C.textDim, marginTop: 4 }}>{sublabel}</div>}
            {s && (
                <div style={{ marginTop: 10 }}>
                    <StatusBadge level={statusLevel!} />
                </div>
            )}
        </div>
    );
}

// ════════════════════════════════════════════════════════════════════════
// Network Status VQA Chart — average_network_strength vs start_time
// ════════════════════════════════════════════════════════════════════════
function VqaNetworkChart({ rows }: { rows: Record<string, any>[] }) {
    const TEAL = '#14b8a6';
    if (!rows.length) return null;

    const hasStartTime = rows.some(r => r['start_time'] != null);
    const chartData = [...rows]
        .filter(r => hasStartTime ? r['start_time'] != null : true)
        .sort((a, b) => hasStartTime ? new Date(a['start_time']).getTime() - new Date(b['start_time']).getTime() : 0)
        .map((r, i) => ({
            time: hasStartTime
                ? new Date(r['start_time']).toLocaleString(undefined, { month: 'short', day: 'numeric' })
                : `#${i + 1}`,
            strength: r['average_network_strength'] != null
                ? (typeof r['average_network_strength'] === 'number' ? r['average_network_strength'] : parseFloat(r['average_network_strength']) || 0)
                : null,
            name: r['name'] || r['device.name'] || '',
        }));

    const hasStrength = chartData.some(d => d.strength != null);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ ...css.card, padding: '20px 24px', background: '#ffffff', borderColor: '#e2e8f0' }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, color: '#334155', textAlign: 'center', marginBottom: 20, marginTop: 0 }}>
                    Average Network Strength over Time
                </h3>
                {hasStrength ? (
                    <div style={{ height: 280, width: '100%' }}>
                        <ResponsiveContainer>
                            <LineChart data={chartData} margin={{ top: 10, right: 30, left: 10, bottom: 40 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                <XAxis dataKey="time" tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} tickMargin={8} angle={-30} textAnchor="end" height={55} />
                                <YAxis tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={false} label={{ value: 'Avg Strength', angle: -90, position: 'insideLeft', fill: '#94a3b8', fontSize: 11, dy: 50 }} />
                                <Tooltip
                                    contentStyle={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, color: '#334155', boxShadow: '0 4px 12px rgba(0,0,0,0.06)' }}
                                    itemStyle={{ fontSize: 13, fontWeight: 600 }}
                                    labelStyle={{ color: '#64748b', fontWeight: 600, marginBottom: 4 }}
                                    formatter={(v: any, name: string) => [v != null ? v : 'N/A', name]}
                                />
                                <Legend wrapperStyle={{ paddingTop: 10 }} iconType="plainline" iconSize={16} />
                                <Line connectNulls type="monotone" dataKey="strength" name="Avg Network Strength" stroke={TEAL} strokeWidth={2.5} dot={{ r: 4, fill: '#fff', strokeWidth: 2, stroke: TEAL }} activeDot={{ r: 7 }} />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                ) : (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: C.textDim, fontSize: 13 }}>
                        No average_network_strength data — device may have been offline.
                    </div>
                )}
            </div>

        </div>
    );
}


function ConnectivityView({ rows, rowsVqa = [] }: { rows: Record<string, any>[]; rowsVqa?: Record<string, any>[] }) {
    const CYAN = '#22d3ee';
    const TEAL = '#14b8a6';

    if (!rows.length && !rowsVqa.length) return <EmptyState message="No connectivity data found for this device." />;

    const row = rows.length > 0 ? rows[0] : {};
    const hasNetworkData = row['incoming_traffic_gb'] != null || row['outgoing_traffic_mb'] != null || row['packet_loss_percent'] != null || row['wifi_signal_strength'] != null;
    const packetLoss = typeof row['packet_loss_percent'] === 'number' ? row['packet_loss_percent'] : parseFloat(row['packet_loss_percent']) || 0;
    const wifiSignal = typeof row['wifi_signal_strength'] === 'number' ? row['wifi_signal_strength'] : parseFloat(row['wifi_signal_strength']) || 0;
    const incomingGb = typeof row['incoming_traffic_gb'] === 'number' ? row['incoming_traffic_gb'] : parseFloat(row['incoming_traffic_gb']) || 0;
    const outgoingMb = typeof row['outgoing_traffic_mb'] === 'number' ? row['outgoing_traffic_mb'] : parseFloat(row['outgoing_traffic_mb']) || 0;
    const connType = row['connectivity_type'] || row['current_connectivity_type'] || '—';
    const lastSeen = row['device.last_seen'] || '—';
    const plStatus: StatusLevel = hasNetworkData ? packetLossStatus(packetLoss) : 'bad';
    const wifiStatus: StatusLevel = hasNetworkData ? wifiSignalStatus(wifiSignal) : 'bad';
    const lsStatus: StatusLevel = lastSeen !== '—' ? lastSeenStatus(lastSeen) : 'bad';
    const trafficStatus: StatusLevel = incomingGb < 5 ? 'good' : incomingGb < 20 ? 'fair' : 'bad';

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {/* ── Summary banner ── */}
            <div style={{ ...css.card, background: 'linear-gradient(135deg, rgba(34,211,238,0.06), rgba(34,211,238,0.02))', borderColor: `${CYAN}44`, display: 'flex', alignItems: 'center', gap: 16, padding: '18px 24px' }}>
                <div style={{ width: 52, height: 52, borderRadius: 14, flexShrink: 0, background: `linear-gradient(135deg, ${CYAN}33, ${CYAN}11)`, border: `1px solid ${CYAN}44`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Wifi size={26} color={CYAN} strokeWidth={2} />
                </div>
                <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, color: C.textMid, marginBottom: 2, fontWeight: 500 }}>Connectivity Report · Past 24h</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: C.text }}>Network Health Overview</div>
                </div>
                <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                    <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 10, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Last Seen</div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: lsStatus === 'good' ? C.green : lsStatus === 'fair' ? C.yellow : C.red }}>{lastSeen}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 10, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Connection Type</div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: CYAN }}>{connType}</div>
                    </div>
                </div>
            </div>

            {/* ── connection_status_report: original metric cards (no extra gaps) ── */}
            {!hasNetworkData && rows.length > 0 && (
                <div style={{ ...css.card, padding: '16px 20px', borderColor: '#ef444455', background: 'rgba(239,68,68,0.04)' }}>
                    <div style={{ fontSize: 13, color: C.red, fontWeight: 600 }}>⚠ No network activity recorded in the past 24 hours</div>
                    <div style={{ fontSize: 12, color: C.textDim, marginTop: 4 }}>The device may have been offline.</div>
                </div>
            )}
            {hasNetworkData && (
                <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
                        <ConnectivityMetricCard label="Packet Loss" value={packetLoss.toFixed(2)} unit="%" statusLevel={plStatus} sublabel={plStatus === 'good' ? 'Excellent connectivity' : plStatus === 'fair' ? 'Moderate packet loss detected' : 'High packet loss — network issue'} />
                        <ConnectivityMetricCard label="WiFi Signal Strength" value={wifiSignal.toFixed(2)} unit="dBm" statusLevel={wifiStatus} sublabel={wifiStatus === 'good' ? 'Strong signal' : wifiStatus === 'fair' ? 'Acceptable signal' : 'Weak signal — consider roaming'} icon={<WifiSignalBars dbm={wifiSignal} />} />
                        <ConnectivityMetricCard label="Incoming Traffic" value={incomingGb.toFixed(2)} unit="GB" statusLevel={trafficStatus} sublabel="Downloaded in past 24h" />
                        <ConnectivityMetricCard label="Outgoing Traffic" value={outgoingMb.toFixed(1)} unit="MB" sublabel="Uploaded in past 24h" />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                        <div style={{ ...css.card }}>
                            <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Current Connectivity Type</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                <div style={{ width: 44, height: 44, borderRadius: 12, background: `${CYAN}22`, border: `1px solid ${CYAN}44`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Wifi size={22} color={CYAN} strokeWidth={2} /></div>
                                <div><div style={{ fontSize: 22, fontWeight: 800, color: CYAN }}>{connType}</div><StatusBadge level="good" /></div>
                            </div>
                        </div>
                        <div style={{ ...css.card }}>
                            <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Last Seen</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                <div style={{ width: 44, height: 44, borderRadius: 12, background: `${lsStatus === 'good' ? C.green : lsStatus === 'fair' ? C.yellow : C.red}22`, border: `1px solid ${lsStatus === 'good' ? C.green : lsStatus === 'fair' ? C.yellow : C.red}44`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }}>🕒</div>
                                <div><div style={{ fontSize: 14, fontWeight: 700, color: C.text }}>{lastSeen}</div><StatusBadge level={lsStatus} /></div>
                            </div>
                        </div>
                    </div>
                    <div style={{ ...css.card }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: C.textMid, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 16 }}>Network Quality Indicators</div>
                        {[
                            { label: 'Packet Loss', value: packetLoss, max: 20, unit: '%', status: plStatus },
                            { label: 'WiFi Signal (relative)', value: Math.max(0, 100 + wifiSignal), max: 100, unit: '', status: wifiStatus },
                            { label: 'Incoming Traffic', value: Math.min(incomingGb, 50), max: 50, unit: ' GB', status: trafficStatus },
                        ].map(({ label, value, max, unit, status }) => {
                            const pct = Math.min(100, Math.max(0, (value / max) * 100));
                            const color = status === 'good' ? C.green : status === 'fair' ? C.yellow : C.red;
                            return (
                                <div key={label} style={{ marginBottom: 16 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                                        <span style={{ fontSize: 13, color: C.textMid }}>{label}</span>
                                        <span style={{ fontSize: 13, fontWeight: 700, color }}>{value.toFixed(1)}{unit}</span>
                                    </div>
                                    <div style={{ height: 7, background: C.border, borderRadius: 4, overflow: 'hidden' }}>
                                        <div style={{ height: '100%', width: `${pct}%`, borderRadius: 4, background: `linear-gradient(90deg, ${color}, ${color}bb)`, boxShadow: `0 0 8px ${color}55`, transition: 'width .8s cubic-bezier(.4,0,.2,1)' }} />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    {rows.length > 1 && <DataTable rows={rows} accentColor={CYAN} />}
                </>
            )}

            {/* ── network_status_vqa: Average Network Strength chart ── */}
            {rowsVqa.length > 0 && (
                <>
                    <div style={{ borderTop: `1px solid ${C.border}` }} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ width: 8, height: 8, borderRadius: '50%', background: TEAL, boxShadow: `0 0 6px ${TEAL}` }} />
                    </div>
                    <VqaNetworkChart rows={rowsVqa} />
                </>
            )}
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// Device Compliance Checklist View
// ══════════════════════════════════════════════════════════════════════
const COMPLIANCE_CATEGORIES = [
    {
        "category": "Core System Health & Updates",
        "actions": [
            { "name": "Get Windows information", "id": "get_windows_information_windows", "purpose": "System overview and version info" },
            { "name": "Invoke Windows Update", "id": "invoke_windows_update_windows", "purpose": "Check and install updates" },
            //{ "name": "Get Windows Feature update diagnosis", "id": "get_windows_feature_update_diagnosis_windows", "purpose": "Diagnose update issues" },
            { "name": "Get Windows 11 readiness", "id": "get_windows11_readiness_windows", "purpose": "Check upgrade compatibility" }
        ]
    },
    {
        "category": "Security & Protection",
        "actions": [
            { "name": "Get Windows Defender information", "id": "get_windows_defender_information_windows", "purpose": "Check antivirus status" },
            { "name": "Start Windows Defender scan", "id": "start_windows_defender_scan_windows", "purpose": "Run security scan" },
            { "name": "Update Windows Defender definition", "id": "update_windows_defender_definition_windows", "purpose": "Update virus definitions" },
            { "name": "Get Windows Security Center health status", "id": "get_windows_security_center_health_status_windows", "purpose": "Overall security status" }
        ]
    },
    {
        "category": "Performance & Maintenance",
        "actions": [
            //{ "name": "Get Windows BSOD crash information", "id": "get_bsod_crash_driver_minidump_analysis", "purpose": "Check for system crashes" },
            { "name": "Free up disk space windows", "id": "disk_cleanup", "purpose": "Clean up storage" },
            { "name": "Get Windows disk configuration", "id": "get_windows_disk_configuration_windows", "purpose": "Check disk health" },
            { "name": "Restart Windows device", "id": "restart_windows_device_windows", "purpose": "Reboot if needed" }
        ]
    },
    {
        "category": "Registry & Configuration",
        "actions": [
            { "name": "Get Windows registry key values", "id": "get_windows_registry_key_values_windows", "purpose": "Check critical settings" },
            //{ "name": "Set Windows Registry key value", "id": "set_windows_registry_key_value_windows", "purpose": "Fix configuration issues" }
        ]
    },
    {
        "category": "Privacy & Telemetry",
        "actions": [
            { "name": "Get Windows telemetry status", "id": "get_windows_telemetry_status_windows", "purpose": "Check telemetry settings" },
            { "name": "Disable Windows telemetry", "id": "disable_windows_telemetry_windows", "purpose": "Reduce data collection" }
        ]
    }
];

function ComplianceView({ deviceName, deviceUid }: { deviceName: string; deviceUid: string }) {
    const [runningActions, setRunningActions] = useState<Record<string, boolean>>({});
    const [loadingMessages, setLoadingMessages] = useState<Record<string, string>>({});
    const [results, setResults] = useState<Record<string, { success: boolean, msg: string, rawData?: any }>>({});

    const LOADING_MSGS = ["Initializing...", "Contacting device...", "Running diagnostics...", "Waiting for response...", "Still executing..."];

    const renderActionDetails = (actionId: string, rawData: any) => {
        try {
            let outputs: any[] = [];
            if (Array.isArray(rawData)) {
                outputs = rawData;
            } else if (typeof rawData === 'object' && rawData !== null) {
                // Find the first array property (typically "outputs" or "Outputs")
                for (const key in rawData) {
                    if (Array.isArray(rawData[key])) {
                        outputs = rawData[key];
                        break;
                    }
                }
            }

            if (!outputs || outputs.length === 0) return null;

            let status = outputs.length > 0 ? String(outputs[0]).toLowerCase() : 'unknown';
            let message = outputs.length > 1 ? String(outputs[1]) : '';

            // Clean up generic boilerplate from PowerShell
            message = message.replace(/PowerShell exited with code 0\\n/gi, '')
                .replace(/PowerShell exited with code 0\n/gi, '')
                .replace(/PowerShell exited with code 0/gi, '')
                .trim();

            // Hide messy PowerShell error stack traces from the UI
            if (message.includes('+ CategoryInfo') || message.includes('.ps1:') || message.includes('Get-ScheduledTask')) {
                message = '';
            }

            let jsonStr = '';

            for (const item of outputs) {
                if (typeof item === 'string' && item.trim().startsWith('{')) {
                    jsonStr = item;
                    break;
                }
            }

            let parsedJson: any = null;
            if (jsonStr) {
                try { parsedJson = JSON.parse(jsonStr); } catch (e) { }
            }

            const renderGrid = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data).map(([key, value]) => (
                            <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                    {key.replace(/([A-Z])/g, ' $1').trim()}
                                </div>
                                <div style={{ fontSize: 13, fontWeight: 600, color: C.text, wordBreak: 'break-word' }}>
                                    {String(value)}
                                </div>
                            </div>
                        ))}
                    </div>
                );
            };

            const renderReadinessGrid = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data).map(([key, value]) => {
                            const isSuccess = Number(value) === 0;
                            const color = isSuccess ? C.green : C.red;
                            const text = isSuccess ? 'Success' : 'Failure';
                            return (
                                <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${color}33`, borderLeft: `3px solid ${color}` }}>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                        {key.replace(/([A-Z])/g, ' $1').trim()}
                                    </div>
                                    <div style={{ fontSize: 13, fontWeight: 700, color: color, display: 'flex', alignItems: 'center', gap: 6 }}>
                                        {isSuccess ? '✓ ' : '✗ '}{text}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                );
            };

            const renderDiskConfigGrid = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data).map(([key, value]) => {
                            let displayValue = String(value);
                            let textColor = C.text;

                            if (key.includes('Enabled')) {
                                if (Number(value) === 1) {
                                    displayValue = 'Not Enabled';
                                    textColor = C.red;
                                } else if (Number(value) === 0) {
                                    displayValue = 'Enabled';
                                    textColor = C.green;
                                }
                            }

                            return (
                                <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                        {key.replace(/([A-Z])/g, ' $1').trim()}
                                    </div>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: textColor, wordBreak: 'break-word' }}>
                                        {displayValue}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                );
            };

            const renderDiskCleanupGrid = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data).map(([key, value]) => {
                            let displayValue = String(value);
                            if (key === 'cleanup_space' && !isNaN(Number(value))) {
                                const bytes = Number(value);
                                if (bytes > 1024 * 1024 * 1024) {
                                    displayValue = (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
                                } else if (bytes > 1024 * 1024) {
                                    displayValue = (bytes / (1024 * 1024)).toFixed(2) + ' MB';
                                } else {
                                    displayValue = bytes + ' Bytes';
                                }
                            }
                            return (
                                <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                        {key.replace(/_/g, ' ').replace(/([A-Z])/g, ' $1').trim()}
                                    </div>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: C.text, wordBreak: 'break-word' }}>
                                        {displayValue}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                );
            };

            const renderSecurityCenterGrid = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data).map(([key, value]) => {
                            let displayValue = String(value);
                            let textColor = C.text;

                            if (displayValue.toLowerCase() === 'good') {
                                textColor = C.green;
                            } else if (displayValue.toLowerCase() === 'poor' || displayValue.toLowerCase() === 'not monitored') {
                                textColor = C.red;
                            } else if (displayValue.toLowerCase() === 'fair' || displayValue.toLowerCase() === 'snoozed') {
                                textColor = C.yellow;
                            }

                            return (
                                <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${textColor !== C.text ? textColor + '33' : C.border}`, borderLeft: textColor !== C.text ? `3px solid ${textColor}` : undefined }}>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                        {key.replace(/([A-Z])/g, ' $1').trim()}
                                    </div>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: textColor, wordBreak: 'break-word' }}>
                                        {displayValue}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                );
            };

            const renderDefenderInfoGrid = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data)
                            .filter(([key]) => !key.toLowerCase().includes('age'))
                            .map(([key, value]) => {
                                let displayValue = String(value);
                                let textColor = C.text;

                                const lowerKey = key.toLowerCase();
                                const isAgeOrVersion = lowerKey.includes('age') || lowerKey.includes('version');

                                if (!isAgeOrVersion) {
                                    if (lowerKey.includes('enabled') || lowerKey.includes('protection')) {
                                        if (Number(value) === 1) {
                                            displayValue = 'Not Enabled';
                                            textColor = C.red;
                                        } else if (Number(value) === 0) {
                                            displayValue = 'Enabled';
                                            textColor = C.green;
                                        }
                                    } else {
                                        if (Number(value) === 1) {
                                            displayValue = 'Failure';
                                            textColor = C.red;
                                        } else if (Number(value) === 0) {
                                            displayValue = 'Success';
                                            textColor = C.green;
                                        }
                                    }
                                }

                                return (
                                    <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${textColor !== C.text ? textColor + '33' : C.border}`, borderLeft: textColor !== C.text ? `3px solid ${textColor}` : undefined }}>
                                        <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                            {key.replace(/([A-Z])/g, ' $1').trim()}
                                        </div>
                                        <div style={{ fontSize: 13, fontWeight: 600, color: textColor, wordBreak: 'break-word' }}>
                                            {displayValue}
                                        </div>
                                    </div>
                                );
                            })}
                    </div>
                );
            };

            const renderConsoleOutput = (msg: string) => {
                if (!msg || msg.trim() === '') return null;
                return (
                    <div style={{
                        fontSize: 13, color: C.text, marginTop: 12, padding: '12px 16px',
                        background: C.bgCard2, borderRadius: 8, border: `1px solid ${C.border}`,
                        whiteSpace: 'pre-wrap', maxHeight: 250, overflowY: 'auto'
                    }}>
                        {msg.trim()}
                    </div>
                );
            };

            const renderExecutionStatus = () => {
                if (status !== 'success' && status !== 'failure') return null;
                return (
                    <div style={{ fontSize: 13, fontWeight: 600, color: C.text }}>
                        Script Execution: <span style={{ color: status === 'success' ? C.green : C.red }}>{status.toUpperCase()}</span>
                    </div>
                );
            };

            // Helper to render grid or fallback
            const renderGridOrFallback = (gridFn: (data: any) => any) => {
                if (parsedJson && Object.keys(parsedJson).length > 0) {
                    return gridFn(parsedJson);
                }
                // Fallback for when the payload is just {} or empty
                return null;
            };

            const execStatus = renderExecutionStatus();
            const consoleOut = renderConsoleOutput(message);

            const wrapOutput = (gridOrFallbackNode: any) => {
                if (!execStatus && !consoleOut && !gridOrFallbackNode) return null;
                return (
                    <div style={{ background: C.bgCard, padding: 16, borderRadius: 8, border: `1px solid ${C.border}`, marginTop: 12 }}>
                        {execStatus}
                        {consoleOut}
                        {gridOrFallbackNode}
                    </div>
                );
            };

            // Individually handle each action as requested
            switch (actionId) {
                case 'get_windows11_readiness_windows':
                    return wrapOutput(renderGridOrFallback(renderReadinessGrid));

                case 'get_windows_disk_configuration_windows':
                    return wrapOutput(renderGridOrFallback(renderDiskConfigGrid));

                case 'disk_cleanup':
                    return wrapOutput(renderGridOrFallback(renderDiskCleanupGrid));

                case 'get_windows_security_center_health_status_windows':
                    return wrapOutput(renderGridOrFallback(renderSecurityCenterGrid));

                case 'get_windows_defender_information_windows':
                    return wrapOutput(renderGridOrFallback(renderDefenderInfoGrid));

                case 'get_windows_telemetry_status_windows':
                case 'get_windows_information_windows':
                case 'get_windows_registry_key_values_windows':
                    return wrapOutput(renderGridOrFallback(renderGrid));

                case 'invoke_windows_update_windows':
                case 'disable_windows_telemetry_windows':
                case 'start_windows_defender_scan_windows':
                case 'update_windows_defender_definition_windows':
                    return wrapOutput(null);

                default:
                    // Generic fallback
                    return wrapOutput(renderGridOrFallback(renderGrid));
            }

        } catch (e: any) {
            return <div style={{ color: C.red, fontSize: 12, padding: 12 }}>Error parsing details: {e.message}</div>;
        }
    };

    const handleRun = async (actionId: string) => {
        const deviceTarget = deviceUid || deviceName;
        if (!deviceTarget) {
            alert('No device selected.');
            return;
        }

        setRunningActions(prev => ({ ...prev, [actionId]: true }));
        setResults(prev => { const next = { ...prev }; delete next[actionId]; return next; });

        let msgIndex = 0;
        setLoadingMessages(prev => ({ ...prev, [actionId]: LOADING_MSGS[msgIndex] }));
        const msgInterval = setInterval(() => {
            msgIndex = (msgIndex + 1) % LOADING_MSGS.length;
            setLoadingMessages(prev => ({ ...prev, [actionId]: LOADING_MSGS[msgIndex] }));
        }, 30000);

        const stopLoading = () => {
            clearInterval(msgInterval);
            setRunningActions(prev => ({ ...prev, [actionId]: false }));
        };

        try {
            const res = await fetch(`${BACKEND_URL}/api/nexthink/act/execute`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action_id: actionId, device_ids: [deviceTarget] })
            });
            const data = await res.json();

            if (data.success && data.data?.requestId) {
                const reqId = data.data.requestId;
                let attempts = 0;

                const checkStatus = async () => {
                    attempts++;
                    try {
                        const statusRes = await fetch(`${BACKEND_URL}/api/nexthink/act/status`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ request_id: reqId })
                        });
                        const statusData = await statusRes.json();
                        if (statusData.success && statusData.data) {
                            const finalData = statusData.data;
                            if (finalData.data && finalData.data.length > 0) {
                                const raw = finalData.data[0];
                                let isFinished = true;
                                let isOff = false;

                                if (Array.isArray(raw) && raw.length > 0) {
                                    const s = String(raw[0]).toLowerCase();
                                    if (s === 'in_progress' || s === 'pending') isFinished = false;
                                    if (s.includes('waiting')) isOff = true;
                                } else if (typeof raw === 'object' && raw !== null) {
                                    for (const key in raw) {
                                        if (Array.isArray(raw[key]) && raw[key].length > 0) {
                                            const s = String(raw[key][0]).toLowerCase();
                                            if (s === 'in_progress' || s === 'pending') isFinished = false;
                                            if (s.includes('waiting')) isOff = true;
                                            break;
                                        }
                                    }
                                }

                                if (isOff) {
                                    stopLoading();
                                    setResults(prev => ({ ...prev, [actionId]: { success: false, msg: 'Device is currently turned off', rawData: raw } }));
                                    return;
                                }

                                if (isFinished) {
                                    stopLoading();
                                    setResults(prev => ({ ...prev, [actionId]: { success: true, msg: 'Execution Completed', rawData: raw } }));
                                    return;
                                }
                            }
                        }
                    } catch (e) {
                        // ignore network errors during poll
                    }

                    if (attempts >= 20) {
                        stopLoading();
                        setResults(prev => ({ ...prev, [actionId]: { success: false, msg: 'Timeout: Device is not responding' } }));
                    } else {
                        setTimeout(checkStatus, 30000);
                    }
                };

                // start first check after 30 seconds
                setTimeout(checkStatus, 30000);
            } else {
                stopLoading();
                setResults(prev => ({ ...prev, [actionId]: { success: false, msg: data.error || 'Failed to start' } }));
            }
        } catch (e: any) {
            stopLoading();
            setResults(prev => ({ ...prev, [actionId]: { success: false, msg: e.message } }));
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

            {COMPLIANCE_CATEGORIES.map(cat => (
                <div key={cat.category} style={css.card}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 16px 0', color: C.text }}>{cat.category}</h3>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <tbody>
                            {cat.actions.map(act => (
                                <React.Fragment key={act.id}>
                                    <tr style={{ borderBottom: results[act.id]?.rawData && renderActionDetails(act.id, results[act.id].rawData) ? 'none' : `1px solid ${C.border}55` }}>
                                        <td style={{ padding: '12px 0', color: C.text, width: '35%' }}>{act.name}</td>
                                        <td style={{ padding: '12px 0', color: C.textMid, fontSize: 13, width: '35%' }}>{act.purpose}</td>
                                        <td style={{ padding: '12px 0', textAlign: 'right' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
                                                {runningActions[act.id] ? (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: C.blueLight }}>
                                                        <div style={{ width: 14, height: 14, border: `2px solid ${C.blueLight}44`, borderTopColor: C.blueLight, borderRadius: '50%', animation: 'nxSpin 1s linear infinite' }} />
                                                        <span style={{ fontSize: 12, fontWeight: 500 }}>{loadingMessages[act.id] || "Initializing..."}</span>
                                                    </div>
                                                ) : (
                                                    results[act.id] && (
                                                        <span style={{ fontSize: 12, color: results[act.id].success ? C.green : C.red }}>
                                                            {results[act.id].success ? '✓ ' : '✗ '}{results[act.id].msg}
                                                        </span>
                                                    )
                                                )}
                                                <button
                                                    onClick={() => handleRun(act.id)}
                                                    disabled={runningActions[act.id]}
                                                    style={{
                                                        padding: '6px 16px', borderRadius: 6, border: 'none',
                                                        background: runningActions[act.id] ? C.border : C.blue,
                                                        color: '#fff', cursor: runningActions[act.id] ? 'default' : 'pointer',
                                                        fontSize: 12, fontWeight: 600
                                                    }}
                                                >
                                                    {runningActions[act.id] ? 'Running...' : 'Run'}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                    {results[act.id]?.rawData && renderActionDetails(act.id, results[act.id].rawData) && (
                                        <tr style={{ borderBottom: `1px solid ${C.border}55` }}>
                                            <td colSpan={3} style={{ padding: '0 0 16px 0' }}>
                                                {renderActionDetails(act.id, results[act.id].rawData)}
                                            </td>
                                        </tr>
                                    )}
                                </React.Fragment>
                            ))}
                        </tbody>
                    </table>
                </div>
            ))}
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// Action Hub View
// ══════════════════════════════════════════════════════════════════════
const ACTION_HUB_CATEGORIES = [
    {
        "category": "Browser Management",
        "actions": [
            { "name": "Clear Chrome settings", "id": "clear_chrome_settings", "purpose": "Reset Chrome browser settings" },
            { "name": "Get Chrome plugins", "id": "get_chrome_plugins", "purpose": "List installed Chrome extensions" },
            { "name": "Get Microsoft Edge plugins", "id": "get_microsoft_edge_plugins_windows", "purpose": "List installed Edge extensions" },
            { "name": "Clear Microsoft Edge settings", "id": "clear_microsoft_edge_settings_windows", "purpose": "Reset Edge browser settings" },
            { "name": "Get Firefox plugins", "id": "get_firefox_plugins", "purpose": "List installed Firefox extensions" },
            { "name": "Get default browser", "id": "get_default_browser_windows", "purpose": "Check the default system browser" }
        ]
    },
    {
        "category": "System Information & Troubleshooting",
        "actions": [
            { "name": "Get GPO startup impact", "id": "get_gpo_startup_impact_windows", "purpose": "Analyze Group Policy startup time" },
            { "name": "Get Windows Experience index", "id": "get_windows_experience_index_windows", "purpose": "Check Windows Experience Score" },
            { "name": "Get secure boot status", "id": "get_secure_boot_status_windows", "purpose": "Check Secure Boot configuration" },
            { "name": "Get device manager information", "id": "get_device_manager_information_windows", "purpose": "Retrieve Device Manager details" },
            { "name": "Restart service", "id": "restart_service_windows", "purpose": "Restart a Windows service" },
            { "name": "Get USB audio device information", "id": "get_usb_audio_device_information_windows", "purpose": "Retrieve connected USB audio devices" }
        ]
    },
    {
        "category": "Application & Storage Management",
        "actions": [
            { "name": "Repair Office 365", "id": "repair_office_365_windows", "purpose": "Run Office 365 repair" },
            { "name": "Clear Microsoft Teams cache", "id": "clear_microsoft_teams_cache", "purpose": "Clear Teams application cache" },
            { "name": "Disk cleanup", "id": "clear_microsoft_teams_work_or_school_cache", "purpose": "Perform disk cleanup" },
            { "name": "Get OneDrive status", "id": "get_onedrive_status", "purpose": "Check OneDrive sync status" },
            { "name": "Uninstall application", "id": "uninstall_application_windows", "purpose": "Uninstall a specific application" },
            { "name": "Get Intune synchronization status", "id": "get_intune_synchronization_status", "purpose": "Check MDM sync status" },
            { "name": "Get disk health", "id": "get_disk_health_windows", "purpose": "Analyze hard drive health" },
            { "name": "Get Teams info", "id": "get_teams_info_windows", "purpose": "Retrieve Microsoft Teams configuration" },
            { "name": "Get folder size", "id": "get_folder_size_windows", "purpose": "Calculate size of a specific folder" }
        ]
    },
    {
        "category": "Security & Access",
        "actions": [
            { "name": "Get local administrators", "id": "get_local_administrators_windows", "purpose": "List users with admin rights" },
            { "name": "Get failed logins", "id": "get_failed_logins_windows", "purpose": "Analyze failed login attempts" }
        ]
    }
];

function ActionHubView({ deviceName, deviceUid }: { deviceName: string; deviceUid: string }) {
    const [runningActions, setRunningActions] = useState<Record<string, boolean>>({});
    const [loadingMessages, setLoadingMessages] = useState<Record<string, string>>({});
    const [results, setResults] = useState<Record<string, { success: boolean, msg: string, rawData?: any }>>({});

    const LOADING_MSGS = ["Initializing...", "Contacting device...", "Running diagnostics...", "Waiting for response...", "Still executing..."];

    const renderActionHubDetails = (actionId: string, rawData: any) => {
        try {
            let outputs: any[] = [];
            if (Array.isArray(rawData)) {
                outputs = rawData;
            } else if (typeof rawData === 'object' && rawData !== null) {
                for (const key in rawData) {
                    if (Array.isArray(rawData[key])) {
                        outputs = rawData[key];
                        break;
                    }
                }
            }

            if (!outputs || outputs.length === 0) return null;

            let status = outputs.length > 0 ? String(outputs[0]).toLowerCase() : 'unknown';
            let message = outputs.length > 1 ? String(outputs[1]) : '';

            message = message.replace(/PowerShell exited with code 0\\n/gi, '')
                .replace(/PowerShell exited with code 0\n/gi, '')
                .replace(/PowerShell exited with code 0/gi, '')
                .replace(/PowerShell exited with code 1\\n/gi, '')
                .replace(/PowerShell exited with code 1\n/gi, '')
                .replace(/PowerShell exited with code 1/gi, '')
                .replace(/Event ID \d+ is not available in the.*?scope\.\s*/gi, '')
                .replace(/Previously calculated score with valid results\.\s*/gi, '')
                .replace(/Version: [0-9\.]+\. Line '\d+': /gi, '')
                .trim();

            if (message.includes('+ CategoryInfo') || message.includes('.ps1:') || message.includes('Get-ScheduledTask')) {
                message = '';
            }

            let jsonStr = '';
            for (const item of outputs) {
                if (typeof item === 'string' && item.trim().startsWith('{')) {
                    jsonStr = item;
                    break;
                }
            }

            let parsedJson: any = null;
            if (jsonStr) {
                try { parsedJson = JSON.parse(jsonStr); } catch (e) { }
            }

            const renderPluginsGrid = (plugins: string[], count: number, browserName: string) => {
                if (!plugins || plugins.length === 0) return null;
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            {browserName} Plugins ({count})
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
                            {plugins.map((plugin, idx) => {
                                const parts = plugin.split(';');
                                const name = parts[0]?.trim() || plugin;
                                const details = parts.slice(1).join(';').trim();
                                return (
                                    <div key={idx} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                        <div style={{ fontSize: 13, fontWeight: 600, color: C.text, wordBreak: 'break-word' }}>
                                            {name}
                                        </div>
                                        {details && details !== 'N/A' && details !== '(N/A)' && (
                                            <div style={{ fontSize: 11, color: C.textDim, marginTop: 4 }}>
                                                {details}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderClearedSettings = (clearedList: string[]) => {
                if (!clearedList || clearedList.length === 0) return null;
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Cleared Settings
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {clearedList.map((item, idx) => {
                                const isNone = item.toLowerCase().includes("no settings selected");
                                const color = isNone ? C.yellow : C.green;
                                const icon = isNone ? 'ℹ️' : '✓';
                                return (
                                    <div key={idx} style={{ background: C.bgCard2, padding: '10px 14px', borderRadius: 6, border: `1px solid ${color}44`, color: color, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                                        {icon} {item}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderWeiScore = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                const baseScore = data.WinSPRLevel;
                const subScores = { ...data };
                delete subScores.WinSPRLevel;

                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Windows Experience Index
                        </div>
                        {baseScore !== undefined && (
                            <div style={{ background: `linear-gradient(135deg, ${C.blue}11, ${C.cyan}05)`, border: `1px solid ${C.blue}44`, borderRadius: 8, padding: '16px 20px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 16 }}>
                                <div style={{ fontSize: 32, fontWeight: 800, color: C.blue }}>{baseScore}</div>
                                <div>
                                    <div style={{ fontSize: 14, fontWeight: 700, color: C.text }}>Base Score (WinSPRLevel)</div>
                                    <div style={{ fontSize: 12, color: C.textDim }}>Determined by the lowest subscore.</div>
                                </div>
                            </div>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>
                            {Object.entries(subScores).map(([key, value]) => (
                                <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                        {key.replace(/([A-Z])/g, ' $1').trim()}
                                    </div>
                                    <div style={{ fontSize: 16, fontWeight: 700, color: C.text }}>
                                        {String(value)}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                );
            };

            const renderSecureBoot = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                const isEnabled = String(data.SecureBootEnabled).toLowerCase() === 'yes';
                const color = isEnabled ? C.green : C.red;
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ background: C.bgCard2, padding: '16px 20px', borderRadius: 8, border: `1px solid ${color}44`, borderLeft: `4px solid ${color}`, display: 'flex', alignItems: 'center', gap: 12 }}>
                            <div style={{ fontSize: 24 }}>{isEnabled ? '🔒' : '🔓'}</div>
                            <div>
                                <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>Secure Boot Status</div>
                                <div style={{ fontSize: 14, fontWeight: 700, color }}>
                                    {isEnabled ? 'Enabled (Yes)' : 'Disabled (No)'}
                                </div>
                            </div>
                        </div>
                    </div>
                );
            };

            const renderDeviceManager = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                const errors = Number(data.DevicesWithErrors) || 0;
                const errorColor = errors > 0 ? C.red : C.green;

                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Device Manager Status
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                            {Object.entries(data).map(([key, value]) => {
                                const isErrorField = key === 'DevicesWithErrors';
                                const color = isErrorField ? errorColor : C.text;
                                const border = isErrorField ? `1px solid ${errorColor}55` : `1px solid ${C.border}`;

                                let displayValue = String(value);
                                if (Array.isArray(value)) displayValue = value.join(', ');

                                return (
                                    <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border }}>
                                        <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                            {key.replace(/([A-Z])/g, ' $1').trim()}
                                        </div>
                                        <div style={{ fontSize: 14, fontWeight: 600, color, wordBreak: 'break-word' }}>
                                            {displayValue}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderGpoImpact = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data).map(([key, value]) => {
                            const numVal = Number(value);
                            const displayValue = (numVal === -1 || numVal === -1.0) ? 'N/A' : String(value);
                            return (
                                <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                        {key.replace(/([A-Z])/g, ' $1').trim()}
                                    </div>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: displayValue === 'N/A' ? C.textDim : C.text, wordBreak: 'break-word' }}>
                                        {displayValue} {displayValue !== 'N/A' && displayValue !== '-' && key.toLowerCase().includes('seconds') ? 's' : ''}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                );
            };

            const renderListStatus = (title: string, list: string[]) => {
                if (!list || list.length === 0) return null;
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            {title}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {list.map((item, idx) => {
                                const isNegative = item.toLowerCase().includes('not running') || item.toLowerCase().includes('not present') || item.toLowerCase().includes('failed');
                                const color = isNegative ? C.yellow : C.blueLight;
                                const icon = isNegative ? '⚠️' : 'ℹ️';
                                return (
                                    <div key={idx} style={{ background: C.bgCard2, padding: '10px 14px', borderRadius: 6, border: `1px solid ${color}44`, color: color, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                                        {icon} {item}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderIntuneStatus = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Intune Synchronization Status
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
                            {Object.entries(data).map(([key, value]) => {
                                let displayValue = String(value);
                                let color = C.text;
                                let borderColor = C.border;

                                const lowerKey = key.toLowerCase();

                                if (value === null || value === '' || value === '-') {
                                    displayValue = 'N/A';
                                    color = C.textDim;
                                } else if (lowerKey.includes('managed')) {
                                    displayValue = Number(value) === 1 ? 'Yes' : 'No';
                                    color = Number(value) === 1 ? C.green : C.yellow;
                                    borderColor = `${color}55`;
                                } else if (lowerKey.includes('failed') || lowerKey.includes('error')) {
                                    if (typeof value === 'number') {
                                        displayValue = value === 1 ? 'Yes (Failed)' : 'No (Success)';
                                        color = value === 1 ? C.red : C.green;
                                        borderColor = `${color}55`;
                                    } else if (displayValue !== 'N/A' && Number(value) !== 0) {
                                        color = C.red;
                                        borderColor = `${color}55`;
                                    }
                                } else if (lowerKey.includes('time') || lowerKey.includes('date')) {
                                    try {
                                        displayValue = new Date(value as string).toLocaleString();
                                    } catch { }
                                }

                                return (
                                    <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${borderColor}`, borderLeft: borderColor !== C.border ? `3px solid ${color}` : undefined }}>
                                        <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                            {key.replace(/_/g, ' ')}
                                        </div>
                                        <div style={{ fontSize: 13, fontWeight: 600, color, wordBreak: 'break-word' }}>
                                            {displayValue}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderDiskHealth = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Disk Health Status
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                            {Object.entries(data).map(([key, value]) => {
                                let displayValue = String(value);
                                let color = C.text;
                                let borderColor = C.border;

                                const lowerKey = key.toLowerCase();

                                if (lowerKey === 'smartstatus') {
                                    color = displayValue.toUpperCase() === 'OK' ? C.green : C.red;
                                    borderColor = `${color}55`;
                                } else if (lowerKey === 'diskhot') {
                                    displayValue = Number(value) === 1 ? 'Yes' : 'No';
                                    color = Number(value) === 1 ? C.red : C.green;
                                    borderColor = `${color}55`;
                                } else if (lowerKey.includes('error')) {
                                    color = Number(value) > 0 ? C.red : C.green;
                                    borderColor = `${color}55`;
                                } else if (lowerKey === 'disktemperature') {
                                    displayValue = `${value}°C`;
                                    if (Number(value) >= 60) color = C.red;
                                    else if (Number(value) >= 50) color = C.yellow;
                                    else color = C.green;
                                    borderColor = `${color}55`;
                                }

                                return (
                                    <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${borderColor}`, borderLeft: borderColor !== C.border ? `3px solid ${color}` : undefined }}>
                                        <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                            {key.replace(/([A-Z])/g, ' $1').trim()}
                                        </div>
                                        <div style={{ fontSize: 14, fontWeight: 600, color, wordBreak: 'break-word' }}>
                                            {displayValue}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderFolderSize = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;

                const formatBytes = (bytes: number, decimals = 2) => {
                    if (!+bytes) return '0 Bytes';
                    const k = 1024;
                    const dm = decimals < 0 ? 0 : decimals;
                    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
                    const i = Math.floor(Math.log(bytes) / Math.log(k));
                    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
                };

                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Folder Size Analysis
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                            {Object.entries(data).map(([key, value]) => {
                                let displayValue = String(value);
                                if (key.toLowerCase().includes('size') && typeof value === 'number') {
                                    displayValue = formatBytes(value);
                                }
                                return (
                                    <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                        <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                            {key.replace(/([A-Z])/g, ' $1').trim()}
                                        </div>
                                        <div style={{ fontSize: 16, fontWeight: 600, color: C.blue, wordBreak: 'break-word' }}>
                                            {displayValue}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderTeamsInfo = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Microsoft Teams Diagnostics
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                            {Object.entries(data).map(([key, value]) => {
                                const isErrorField = key.includes('Error') || key.includes('Denied');
                                const numValue = Number(value);
                                const isWarning = isErrorField && numValue > 0;
                                const color = isWarning ? C.red : (isErrorField ? C.green : C.text);
                                const border = isWarning ? `1px solid ${C.red}55` : `1px solid ${C.border}`;

                                return (
                                    <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border, borderLeft: isWarning ? `3px solid ${C.red}` : undefined }}>
                                        <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                            {key.replace(/([A-Z])/g, ' $1').trim()}
                                        </div>
                                        <div style={{ fontSize: 14, fontWeight: 600, color, wordBreak: 'break-word' }}>
                                            {String(value)}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            };

            const renderLocalAdmins = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;

                const renderIdentityList = (title: string, list: string[]) => {
                    if (!list || list.length === 0) return null;
                    return (
                        <div style={{ marginTop: 12 }}>
                            <div style={{ fontSize: 12, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>
                                {title}
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                {list.map((item, idx) => (
                                    <div key={idx} style={{ background: C.bgCard, padding: '6px 12px', borderRadius: 16, border: `1px solid ${C.border}`, fontSize: 13, color: C.text, display: 'flex', alignItems: 'center', gap: 6 }}>
                                        👤 {item}
                                    </div>
                                ))}
                            </div>
                        </div>
                    );
                };

                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>Local Administrators</span>
                            {data.TotalIdentities !== undefined && (
                                <span style={{ background: C.blueLight, color: '#fff', padding: '2px 8px', borderRadius: 12, fontSize: 11 }}>
                                    {data.TotalIdentities} Total
                                </span>
                            )}
                        </div>
                        <div style={{ background: C.bgCard2, padding: '16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                            {renderIdentityList('Local Identities', data.LocalIdentities)}
                            {data.LocalIdentities && data.DomainIdentities && <div style={{ height: 12 }} />}
                            {renderIdentityList('Domain Identities', data.DomainIdentities)}
                        </div>
                    </div>
                );
            };

            const renderFailedLogins = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                const count = Number(data.FailedLoginsCount) || 0;
                const hasFails = count > 0;

                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            Failed Logins Analysis
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                            <div style={{ background: C.bgCard2, padding: '16px', borderRadius: 8, border: `1px solid ${hasFails ? C.red : C.green}44`, borderLeft: `4px solid ${hasFails ? C.red : C.green}`, display: 'flex', alignItems: 'center', gap: 16 }}>
                                <div style={{ fontSize: 28, color: hasFails ? C.red : C.green }}>{hasFails ? '⚠️' : '🛡️'}</div>
                                <div>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>Failed Attempts Count</div>
                                    <div style={{ fontSize: 18, fontWeight: 700, color: hasFails ? C.red : C.green }}>{count}</div>
                                </div>
                            </div>

                            {hasFails && data.FailedLogins && data.FailedLogins.length > 0 && data.FailedLogins[0] !== '-' && (
                                <div style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}`, gridColumn: '1 / -1' }}>
                                    <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Recent Failed Accounts</div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                        {data.FailedLogins.map((item: string, idx: number) => (
                                            <div key={idx} style={{ background: C.bgCard, padding: '4px 10px', borderRadius: 4, border: `1px solid ${C.red}44`, color: C.red, fontSize: 12 }}>
                                                {item}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                );
            };

            const renderDefaultBrowser = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                const browser = data.DefaultBrowser || 'Unknown';
                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ background: C.bgCard2, padding: '16px 20px', borderRadius: 8, border: `1px solid ${C.blue}44`, display: 'flex', alignItems: 'center', gap: 12 }}>
                            <div style={{ fontSize: 24 }}>🌐</div>
                            <div>
                                <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>Default System Browser</div>
                                <div style={{ fontSize: 15, fontWeight: 700, color: C.blue }}>{browser}</div>
                            </div>
                        </div>
                    </div>
                );
            };

            const renderUSBAudio = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                const list = data.USBAudioDeviceList || [];
                const isEmpty = list.length === 0 || (list.length === 1 && list[0] === '-');

                return (
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: C.text }}>
                            USB Audio Devices
                        </div>
                        {isEmpty ? (
                            <div style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}`, color: C.textDim, fontSize: 13 }}>
                                No USB audio devices detected.
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {list.map((item: string, idx: number) => (
                                    <div key={idx} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.blue}44`, color: C.text, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                                        🎧 {item}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                );
            };

            const renderGenericGrid = (data: any) => {
                if (!data || Object.keys(data).length === 0) return null;
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                        {Object.entries(data).map(([key, value]) => (
                            <div key={key} style={{ background: C.bgCard2, padding: '12px 16px', borderRadius: 8, border: `1px solid ${C.border}` }}>
                                <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                                    {key.replace(/([A-Z])/g, ' $1').trim()}
                                </div>
                                <div style={{ fontSize: 13, fontWeight: 600, color: C.text, wordBreak: 'break-word' }}>
                                    {String(value)}
                                </div>
                            </div>
                        ))}
                    </div>
                );
            };

            const execStatus = (status === 'success' || status === 'failure') ? (
                <div style={{ fontSize: 13, fontWeight: 600, color: C.text }}>
                    Script Execution: <span style={{ color: status === 'success' ? C.green : C.red }}>{status.toUpperCase()}</span>
                </div>
            ) : null;

            const consoleOut = (message && message.trim() !== '') ? (
                <div style={{
                    fontSize: 13, color: C.text, marginTop: 12, padding: '12px 16px',
                    background: C.bgCard2, borderRadius: 8, border: `1px solid ${C.border}`,
                    whiteSpace: 'pre-wrap', maxHeight: 250, overflowY: 'auto'
                }}>
                    {message.trim()}
                </div>
            ) : null;

            let specificOutput = null;

            if (parsedJson && Object.keys(parsedJson).length > 0) {
                if (actionId === 'get_chrome_plugins') {
                    specificOutput = renderPluginsGrid(parsedJson.ChromePlugins || [], parsedJson.ChromePluginsCount || 0, 'Chrome');
                } else if (actionId === 'get_microsoft_edge_plugins_windows') {
                    specificOutput = renderPluginsGrid(parsedJson.MicrosoftEdgePluginsNames || [], parsedJson.MicrosoftEdgePluginsCount || 0, 'Edge');
                } else if (actionId === 'get_firefox_plugins') {
                    specificOutput = renderPluginsGrid(parsedJson.FirefoxPluginsNames || [], parsedJson.FirefoxPluginsCount || 0, 'Firefox');
                } else if (actionId === 'clear_chrome_settings' || actionId === 'clear_microsoft_edge_settings_windows') {
                    const keys = Object.keys(parsedJson);
                    const list = keys.length > 0 && Array.isArray(parsedJson[keys[0]]) ? parsedJson[keys[0]] : [];
                    specificOutput = renderClearedSettings(list);
                } else if (actionId === 'get_windows_experience_index_windows') {
                    specificOutput = renderWeiScore(parsedJson);
                } else if (actionId === 'get_secure_boot_status_windows') {
                    specificOutput = renderSecureBoot(parsedJson);
                } else if (actionId === 'get_device_manager_information_windows') {
                    specificOutput = renderDeviceManager(parsedJson);
                } else if (actionId === 'get_gpo_startup_impact_windows') {
                    specificOutput = renderGpoImpact(parsedJson);
                } else if (actionId === 'get_onedrive_status') {
                    specificOutput = renderListStatus('OneDrive Status', parsedJson.OneDriveStatus || []);
                } else if (actionId === 'get_intune_synchronization_status') {
                    specificOutput = renderIntuneStatus(parsedJson);
                } else if (actionId === 'get_disk_health_windows') {
                    specificOutput = renderDiskHealth(parsedJson);
                } else if (actionId === 'get_folder_size_windows') {
                    specificOutput = renderFolderSize(parsedJson);
                } else if (actionId === 'get_teams_info_windows') {
                    specificOutput = renderTeamsInfo(parsedJson);
                } else if (actionId === 'get_local_administrators_windows') {
                    specificOutput = renderLocalAdmins(parsedJson);
                } else if (actionId === 'get_failed_logins_windows') {
                    specificOutput = renderFailedLogins(parsedJson);
                } else if (actionId === 'get_default_browser_windows') {
                    specificOutput = renderDefaultBrowser(parsedJson);
                } else if (actionId === 'get_usb_audio_device_information_windows') {
                    specificOutput = renderUSBAudio(parsedJson);
                } else {
                    specificOutput = renderGenericGrid(parsedJson);
                }
            }

            if (!execStatus && !consoleOut && !specificOutput) return null;

            return (
                <div style={{ background: C.bgCard, padding: 16, borderRadius: 8, border: `1px solid ${C.border}`, marginTop: 12 }}>
                    {execStatus}
                    {consoleOut}
                    {specificOutput}
                </div>
            );
        } catch (e: any) {
            return <div style={{ color: C.red, fontSize: 12, padding: 12 }}>Error parsing details: {e.message}</div>;
        }
    };

    const handleRun = async (actionId: string) => {
        const deviceTarget = deviceUid || deviceName;
        if (!deviceTarget) {
            alert('No device selected.');
            return;
        }

        setRunningActions(prev => ({ ...prev, [actionId]: true }));
        setResults(prev => { const next = { ...prev }; delete next[actionId]; return next; });

        let msgIndex = 0;
        setLoadingMessages(prev => ({ ...prev, [actionId]: LOADING_MSGS[msgIndex] }));
        const msgInterval = setInterval(() => {
            msgIndex = (msgIndex + 1) % LOADING_MSGS.length;
            setLoadingMessages(prev => ({ ...prev, [actionId]: LOADING_MSGS[msgIndex] }));
        }, 30000);

        const stopLoading = () => {
            clearInterval(msgInterval);
            setRunningActions(prev => ({ ...prev, [actionId]: false }));
        };

        try {
            const res = await fetch(`${BACKEND_URL}/api/nexthink/act/execute`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action_id: actionId, device_ids: [deviceTarget] })
            });
            const data = await res.json();

            if (data.success && data.data?.requestId) {
                const reqId = data.data.requestId;
                let attempts = 0;

                const checkStatus = async () => {
                    attempts++;
                    try {
                        const statusRes = await fetch(`${BACKEND_URL}/api/nexthink/act/status`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ request_id: reqId })
                        });
                        const statusData = await statusRes.json();
                        if (statusData.success && statusData.data) {
                            const finalData = statusData.data;
                            if (finalData.data && finalData.data.length > 0) {
                                const raw = finalData.data[0];
                                let isFinished = true;
                                let isOff = false;

                                if (Array.isArray(raw) && raw.length > 0) {
                                    const s = String(raw[0]).toLowerCase();
                                    if (s === 'in_progress' || s === 'pending') isFinished = false;
                                    if (s.includes('waiting')) isOff = true;
                                } else if (typeof raw === 'object' && raw !== null) {
                                    for (const key in raw) {
                                        if (Array.isArray(raw[key]) && raw[key].length > 0) {
                                            const s = String(raw[key][0]).toLowerCase();
                                            if (s === 'in_progress' || s === 'pending') isFinished = false;
                                            if (s.includes('waiting')) isOff = true;
                                            break;
                                        }
                                    }
                                }

                                if (isOff) {
                                    stopLoading();
                                    setResults(prev => ({ ...prev, [actionId]: { success: false, msg: 'Device is currently turned off', rawData: raw } }));
                                    return;
                                }

                                if (isFinished) {
                                    stopLoading();
                                    setResults(prev => ({ ...prev, [actionId]: { success: true, msg: 'Execution Completed', rawData: raw } }));
                                    return;
                                }
                            }
                        }
                    } catch (e) {
                        // ignore network errors during poll
                    }

                    if (attempts >= 20) {
                        stopLoading();
                        setResults(prev => ({ ...prev, [actionId]: { success: false, msg: 'Timeout: Device is not responding' } }));
                    } else {
                        setTimeout(checkStatus, 30000);
                    }
                };

                // start first check after 30 seconds
                setTimeout(checkStatus, 30000);
            } else {
                stopLoading();
                setResults(prev => ({ ...prev, [actionId]: { success: false, msg: data.error || 'Failed to start' } }));
            }
        } catch (e: any) {
            stopLoading();
            setResults(prev => ({ ...prev, [actionId]: { success: false, msg: e.message } }));
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {ACTION_HUB_CATEGORIES.map(cat => (
                <div key={cat.category} style={css.card}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 16px 0', color: C.text }}>{cat.category}</h3>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <tbody>
                            {cat.actions.map(act => (
                                <React.Fragment key={act.id}>
                                    <tr style={{ borderBottom: results[act.id]?.rawData && renderActionHubDetails(act.id, results[act.id].rawData) ? 'none' : `1px solid ${C.border}55` }}>
                                        <td style={{ padding: '12px 0', color: C.text, width: '35%' }}>{act.name}</td>
                                        <td style={{ padding: '12px 0', color: C.textMid, fontSize: 13, width: '35%' }}>{act.purpose}</td>
                                        <td style={{ padding: '12px 0', textAlign: 'right' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
                                                {runningActions[act.id] ? (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: C.blueLight }}>
                                                        <div style={{ width: 14, height: 14, border: `2px solid ${C.blueLight}44`, borderTopColor: C.blueLight, borderRadius: '50%', animation: 'nxSpin 1s linear infinite' }} />
                                                        <span style={{ fontSize: 12, fontWeight: 500 }}>{loadingMessages[act.id] || "Initializing..."}</span>
                                                    </div>
                                                ) : (
                                                    results[act.id] && (
                                                        <span style={{ fontSize: 12, color: results[act.id].success ? C.green : C.red }}>
                                                            {results[act.id].success ? '✓ ' : '✗ '}{results[act.id].msg}
                                                        </span>
                                                    )
                                                )}
                                                <button
                                                    onClick={() => handleRun(act.id)}
                                                    disabled={runningActions[act.id]}
                                                    style={{
                                                        padding: '6px 16px', borderRadius: 6, border: 'none',
                                                        background: runningActions[act.id] ? C.border : C.blue,
                                                        color: '#fff', cursor: runningActions[act.id] ? 'default' : 'pointer',
                                                        fontSize: 12, fontWeight: 600
                                                    }}
                                                >
                                                    {runningActions[act.id] ? 'Running...' : 'Run'}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                    {results[act.id]?.rawData && renderActionHubDetails(act.id, results[act.id].rawData) && (
                                        <tr style={{ borderBottom: `1px solid ${C.border}55` }}>
                                            <td colSpan={3} style={{ padding: '0 0 16px 0' }}>
                                                {renderActionHubDetails(act.id, results[act.id].rawData)}
                                            </td>
                                        </tr>
                                    )}
                                </React.Fragment>
                            ))}
                        </tbody>
                    </table>
                </div>
            ))}
        </div>
    );
}

function TabContent({ tabId, rows, rows2 = [], deviceName, deviceUid }: { tabId: TabId; rows: Record<string, any>[]; rows2?: Record<string, any>[]; deviceName?: string; deviceUid?: string }) {
    const tab = TABS.find(t => t.id === tabId)!;
    switch (tabId) {
        case 'compliance': return <ComplianceView deviceName={deviceName || ''} deviceUid={deviceUid || ''} />;
        case 'action_hub': return <ActionHubView deviceName={deviceName || ''} deviceUid={deviceUid || ''} />;
        case 'properties': return <PropertiesView rows={rows} />;
        case 'performance': return <PerformanceView rows={rows} />;
        case 'memory': return <MemoryView rows={rows} />;
        case 'apps': return <AppsView rows={rows} />;
        case 'connectivity': return <ConnectivityView rows={rows} rowsVqa={rows2} />;
        case 'dex': return <DexView rows={rows} />;
        default: return <GenericView rows={rows} accent={tab.color} />;
    }
}

// ══════════════════════════════════════════════════════════════════════
// Device Header Bar
// ══════════════════════════════════════════════════════════════════════
function DeviceHeaderBar({ deviceName, summary }: { deviceName: string; summary: Record<string, any> | null }) {
    const infoFields = summary ? Object.entries(summary).slice(0, 8) : [];
    return (
        <div style={{
            background: C.bgCard2, borderBottom: `1px solid ${C.border}`,
            padding: '14px 24px', display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap',
        }}>
            {/* Device icon + name */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 180 }}>
                <div style={{
                    width: 44, height: 44, borderRadius: 12, flexShrink: 0,
                    background: `linear-gradient(135deg, ${C.blue}, #1d4ed8)`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22,
                    boxShadow: `0 0 16px ${C.blue}44`,
                }}>🖥️</div>
                <div>
                    <div style={{ fontSize: 17, fontWeight: 800, color: C.text, letterSpacing: '-0.3px' }}>{deviceName}</div>
                    <div style={{ fontSize: 11, color: C.blueLight, textTransform: 'uppercase', letterSpacing: '0.08em', marginTop: 2 }}>DEVICE VIEW</div>
                </div>
            </div>

            {/* Divider */}
            <div style={{ width: 1, height: 40, background: C.border, flexShrink: 0 }} />

            {/* Info fields */}
            {infoFields.map(([k, v], i) => (
                <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 110 }}>
                    <span style={{ fontSize: 10, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        {fmtKey(k)}
                    </span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 180 }}>
                        {fmtVal(v)}
                    </span>
                </div>
            ))}

            {/* Online badge */}
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 7, height: 7, borderRadius: '50%', background: C.green, boxShadow: `0 0 6px ${C.green}` }} />
                <span style={{ fontSize: 12, color: C.green, fontWeight: 600 }}>Active</span>
            </div>
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// Error state
// ══════════════════════════════════════════════════════════════════════
function ErrorState({ msg, onRetry }: { msg: string; onRetry: () => void }) {
    return (
        <div style={{ textAlign: 'center', padding: '50px 0' }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
            <p style={{ fontSize: 14, fontWeight: 600, color: C.red, marginBottom: 6 }}>Failed to load data</p>
            <p style={{ fontSize: 12, color: C.textDim, maxWidth: 400, margin: '0 auto 20px' }}>{msg}</p>
            <button onClick={onRetry} style={{
                padding: '8px 22px', borderRadius: 8, border: `1px solid ${C.border}`,
                background: C.bgCard, color: C.text, cursor: 'pointer', fontSize: 13,
                transition: 'border-color .2s',
            }}
                onMouseEnter={e => (e.currentTarget.style.borderColor = C.blue)}
                onMouseLeave={e => (e.currentTarget.style.borderColor = C.border)}>
                Retry
            </button>
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════
// ██ MAIN COMPONENT
// ══════════════════════════════════════════════════════════════════════
interface NexthinkDashboardProps {
    deviceId?: string;
    onClose?: () => void;
}

const NexthinkDashboard: React.FC<NexthinkDashboardProps> = ({ deviceId: propDeviceId, onClose }) => {
    const navigate = useNavigate();
    const location = useLocation();
    const isModal = !!onClose;
    const [deviceInput, setDeviceInput] = useState('');
    const [activeDevice, setActiveDevice] = useState('');
    const [activeTab, setActiveTab] = useState<TabId>('properties');
    const [tabData, setTabData] = useState<Partial<Record<TabId, Record<string, any>[]>>>({});
    const [tabLoading, setTabLoading] = useState<Partial<Record<TabId, boolean>>>({});
    const [tabError, setTabError] = useState<Partial<Record<TabId, string>>>({});
    const [deviceSummary, setDeviceSummary] = useState<Record<string, any> | null>(null);
    // Extra rows set for connectivity tab (rows2 = #network_status_vqa, rows = #connection_status_report)
    const [connectivityRows2, setConnectivityRows2] = useState<Record<string, any>[]>([]);
    const tabBarRef = useRef<HTMLDivElement>(null);

    // ── Load a single tab ──────────────────────────────────────────────
    const loadTab = useCallback(async (tabId: TabId, device: string) => {
        const tab = TABS.find(t => t.id === tabId)!;
        setTabLoading(prev => ({ ...prev, [tabId]: true }));
        setTabError(prev => ({ ...prev, [tabId]: undefined }));
        try {
            if (tabId === 'compliance' || tabId === 'action_hub') {
                // No need to fetch data for compliance/action_hub tab initially
                setTabData(prev => ({ ...prev, [tabId]: [] }));
            } else if (tabId === 'connectivity') {
                // Fire both connectivity queries in parallel
                const [res1, res2] = await Promise.allSettled([
                    fetchNQL(CONNECTIVITY_QUERY_1, device, CONNECTIVITY_NQL_QUERY),
                    fetchNQL(CONNECTIVITY_QUERY_2, device),
                ]);
                const rows1 = res1.status === 'fulfilled' ? res1.value.rows : [];
                const rows2 = res2.status === 'fulfilled' ? res2.value.rows : [];
                setTabData(prev => ({ ...prev, connectivity: rows1 }));
                setConnectivityRows2(rows2);
                // If both failed, surface an error
                if (res1.status === 'rejected' && res2.status === 'rejected') {
                    throw new Error((res1.reason as Error).message);
                }
            } else {
                const result = await fetchNQL(tab.queryId, device, tab.query);
                setTabData(prev => ({ ...prev, [tabId]: result.rows }));
                if (tabId === 'properties' && result.rows.length) {
                    setDeviceSummary(result.rows[0]);
                }
            }
        } catch (e: any) {
            setTabError(prev => ({ ...prev, [tabId]: e.message }));
        } finally {
            setTabLoading(prev => ({ ...prev, [tabId]: false }));
        }
    }, []);

    // ── Auto-search if deviceId provided via props or location state ──
    useEffect(() => {
        const deviceId = propDeviceId || location.state?.deviceId;
        if (deviceId) {
            setDeviceInput(deviceId);
            setActiveDevice(deviceId);
            setTabData({});
            setTabError({});
            setDeviceSummary(null);
            setActiveTab('properties');
            loadTab('properties', deviceId);
        }
    }, [propDeviceId, location.state, loadTab]);

    // ── Auto-load tab when active device changes or tab switches ───────
    useEffect(() => {
        if (!activeDevice) return;
        if (tabData[activeTab] === undefined && !tabLoading[activeTab]) {
            loadTab(activeTab, activeDevice);
        }
    }, [activeTab, activeDevice]);

    // ── Fetch button ───────────────────────────────────────────────────
    const handleFetch = () => {
        const d = deviceInput.trim();
        if (!d) return;
        setActiveDevice(d);
        setTabData({});
        setTabError({});
        setDeviceSummary(null);
        setActiveTab('properties');
        loadTab('properties', d);
    };

    // ── Tab scroll buttons ─────────────────────────────────────────────
    const scrollTabs = (dir: 'l' | 'r') =>
        tabBarRef.current?.scrollBy({ left: dir === 'l' ? -220 : 220, behavior: 'smooth' });

    const activeTabMeta = TABS.find(t => t.id === activeTab)!;

    // ══════════════════════════════════════════════════════════════════
    return (
        <div style={{
            height: isModal ? '100%' : '100vh', overflow: 'hidden', background: C.bg,
            color: C.text, fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
            display: 'flex', flexDirection: 'column',
        }}>

            {/* ┌── Top Navigation Bar ──────────────────────────────────────┐ */}
            <nav style={{
                background: C.bgCard2, borderBottom: `1px solid ${C.border}`,
                padding: '0 24px', height: 56,
                display: 'flex', alignItems: 'center', gap: 16,
                position: 'sticky', top: 0, zIndex: 100,
            }}>
                {/* Back */}
                <button onClick={() => isModal ? onClose!() : navigate('/index')} style={{
                    display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px',
                    borderRadius: 7, border: `1px solid ${C.border}`, background: 'transparent',
                    color: C.textMid, cursor: 'pointer', fontSize: 12, fontWeight: 600,
                    transition: 'all .2s',
                }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = C.blue; e.currentTarget.style.color = C.text; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.color = C.textMid; }}>
                    {isModal ? '✕ Close' : '← Back'}
                </button>

                {/* Logo */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{
                        width: 28, height: 28, borderRadius: 7, background: `linear-gradient(135deg, ${C.blue}, ${C.cyan})`,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                        <LinkIcon size={15} color="#ffffff" strokeWidth={3} />
                    </div>
                    <span style={{ fontSize: 15, fontWeight: 700, color: C.text }}>Device Analytics</span>
                    <span style={{ fontSize: 15, fontWeight: 400, color: C.textMid, marginLeft: 2 }}>/ Device View</span>
                </div>

                {activeDevice && (
                    <>
                        <span style={{ color: C.border }}>›</span>
                        <span style={{ fontSize: 13, fontWeight: 600, color: C.blueLight }}>{activeDevice}</span>
                    </>
                )}

                <div style={{ flex: 1 }} />

                {/* Search + Fetch */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ position: 'relative' }}>
                        <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.textDim, fontSize: 14 }}>🔍</span>
                        <input
                            placeholder="Device name (e.g. DESKTOP-9D6KUBL)"
                            value={deviceInput}
                            onChange={e => setDeviceInput(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleFetch()}
                            style={{
                                width: 280, padding: '8px 12px 8px 32px', borderRadius: 8,
                                border: `1px solid ${C.border}`, background: C.bgCard,
                                color: C.text, fontSize: 13, outline: 'none', transition: 'border-color .2s',
                            }}
                            onFocus={e => (e.currentTarget.style.borderColor = C.blue)}
                            onBlur={e => (e.currentTarget.style.borderColor = C.border)}
                        />
                    </div>
                    <button onClick={handleFetch} style={{
                        padding: '8px 20px', borderRadius: 8, border: 'none',
                        background: C.blue, color: '#fff', fontWeight: 700, fontSize: 13,
                        cursor: 'pointer', boxShadow: `0 0 16px ${C.blue}55`,
                        transition: 'transform .15s, box-shadow .15s',
                    }}
                        onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = `0 4px 20px ${C.blue}66`; }}
                        onMouseLeave={e => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = `0 0 16px ${C.blue}55`; }}>
                        Fetch
                    </button>
                </div>
            </nav>

            {/* ┌── Device Header ───────────────────────────────────────────┐ */}
            {activeDevice && <DeviceHeaderBar deviceName={activeDevice} summary={deviceSummary} />}

            {/* ┌── Welcome / Empty ─────────────────────────────────────────┐ */}
            {!activeDevice && (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 40 }}>
                    <Monitor size={64} color={C.blueLight} strokeWidth={1} />
                    <h2 style={{ fontSize: 26, fontWeight: 800, margin: 0, color: C.text }}>Device Analytics</h2>
                    <p style={{ fontSize: 15, color: C.textMid, textAlign: 'center', maxWidth: 460, lineHeight: 1.7, marginTop: 4 }}>
                        Enter a device hostname and click <strong style={{ color: C.blueLight }}>Fetch</strong> to load real-time data from the Device Analytics platform —
                        performance metrics, software inventory, crashes, DEX scores, and more.
                    </p>
                    <div style={{
                        marginTop: 12, padding: '12px 20px', borderRadius: 10,
                        border: `1px solid ${C.border}`, background: C.bgCard,
                        display: 'flex', alignItems: 'center', gap: 10,
                    }}>
                        <span style={{ fontSize: 13, color: C.textDim }}>Example:</span>
                        <code style={{ fontSize: 13, color: C.blueLight, fontFamily: 'ui-monospace, monospace' }}>DESKTOP-9D6KUBL</code>
                        <button onClick={() => { setDeviceInput('DESKTOP-9D6KUBL'); }} style={{
                            padding: '4px 10px', borderRadius: 6, border: `1px solid ${C.border}`,
                            background: 'transparent', color: C.textMid, fontSize: 12, cursor: 'pointer',
                        }}>Use this</button>
                    </div>
                </div>
            )}

            {/* ┌── Tab Bar ─────────────────────────────────────────────────┐ */}
            {activeDevice && (
                <div style={{
                    background: C.bgCard2, borderBottom: `1px solid ${C.border}`,
                    display: 'flex', alignItems: 'center', padding: '0 12px',
                }}>
                    <button onClick={() => scrollTabs('l')} style={tabScrollBtn}>‹</button>
                    <div ref={tabBarRef} style={{ display: 'flex', overflowX: 'auto', scrollbarWidth: 'none', flex: 1 }}>
                        {TABS.map(tab => {
                            const active = activeTab === tab.id;
                            const loading = tabLoading[tab.id];
                            return (
                                <button
                                    key={tab.id}
                                    onClick={() => setActiveTab(tab.id)}
                                    style={{
                                        display: 'flex', alignItems: 'center', gap: 7,
                                        padding: '14px 18px', whiteSpace: 'nowrap', flexShrink: 0,
                                        border: 'none', borderBottom: active ? `2px solid ${tab.color}` : '2px solid transparent',
                                        background: 'transparent', cursor: 'pointer',
                                        fontSize: 13, fontWeight: active ? 700 : 500,
                                        color: active ? tab.color : C.textMid,
                                        transition: 'color .2s, border-color .2s',
                                    }}
                                    onMouseEnter={e => { if (!active) e.currentTarget.style.color = C.text; }}
                                    onMouseLeave={e => { if (!active) e.currentTarget.style.color = C.textMid; }}
                                >
                                    <span style={{ fontSize: 15 }}>{tab.icon}</span>
                                    {tab.label}
                                    {loading && <span style={{ fontSize: 10, animation: 'nxSpin .5s linear infinite', display: 'inline-block' }}>⌛</span>}
                                    {tabError[tab.id] && !loading && <span style={{ color: C.red, fontSize: 11 }}>!</span>}
                                </button>
                            );
                        })}
                    </div>
                    <button onClick={() => scrollTabs('r')} style={tabScrollBtn}>›</button>
                </div>
            )}

            {/* ┌── Tab Content ─────────────────────────────────────────────┐ */}
            {activeDevice && (
                <main style={{ flex: 1, padding: 24, overflowY: 'auto' }}>
                    {/* Tab heading */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
                        <div style={{
                            width: 36, height: 36, borderRadius: 9, flexShrink: 0,
                            background: `${activeTabMeta.color}22`, border: `1px solid ${activeTabMeta.color}55`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18,
                        }}>
                            {activeTabMeta.icon}
                        </div>
                        <div>
                            <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: C.text }}>{activeTabMeta.label}</h2>
                        </div>


                    </div>

                    {/* Content area */}
                    {tabLoading[activeTab] ? (
                        <Spinner label={`Fetching ${activeTabMeta.label}…`} />
                    ) : tabError[activeTab] ? (
                        <ErrorState msg={tabError[activeTab]!} onRetry={() => loadTab(activeTab, activeDevice)} />
                    ) : tabData[activeTab] ? (
                        <TabContent
                            tabId={activeTab}
                            rows={tabData[activeTab]!}
                            rows2={activeTab === 'connectivity' ? connectivityRows2 : []}
                            deviceName={activeDevice}
                            deviceUid={deviceSummary?.['device.uid'] || deviceSummary?.['uid'] || deviceSummary?.['id'] || deviceSummary?.['device.id'] || deviceSummary?.['device_uid'] || activeDevice}
                        />
                    ) : null}
                </main>
            )}

            {/* Global styles */}
            <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        @keyframes nxSpin { to { transform: rotate(360deg); } }
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #21293d; border-radius: 3px; }
        ::-webkit-scrollbar-thumb:hover { background: #2d3a52; }
      `}</style>
        </div>
    );
};

const tabScrollBtn: React.CSSProperties = {
    flexShrink: 0, width: 32, height: 32, borderRadius: 8,
    border: `1px solid ${C.border}`, background: 'transparent',
    color: C.textMid, cursor: 'pointer', fontSize: 18,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
};

export default NexthinkDashboard;
