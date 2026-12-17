import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Phone, Mic, MicOff, LogOut, Monitor, Radio, BarChart3, ShieldCheck, Shield, FileSpreadsheet, MessageSquare } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Badge } from "@/components/ui/badge";
import UsageStatsModal from '@/components/dashboard/UsageStatsModal';
import VoiceProfileModal, { VoiceProfile } from '@/components/dashboard/VoiceProfileModal';

const ENVIRONMENT = 'aps1.pure.cloud';

interface CommonHeaderProps {
    agentName?: string;
    agentEmail?: string;
    ticketId?: string;
    riskLevel?: 'Low Risk' | 'Medium Risk' | 'High Risk';
    isMuted?: boolean;
    onToggleMute?: () => void;
    onLogout?: () => void;
    onStopRecording?: () => void;
    freezeCountdown?: number | null;
    nexthinkDevice?: string;
    onDeviceAnalyticsClick?: () => void;
    // Queue props — supplied by Index.tsx
    genesysUserId?: string;
    genesysReady?: boolean;
    queueStatus?: 'on_queue' | 'off_queue';
    onQueueStatusChange?: (status: 'on_queue' | 'off_queue') => void;
    sessionId?: string;
    escalationCount?: number;
    dashboardMode?: 'VQA' | 'CQA';
    onDashboardModeChange?: (mode: 'VQA' | 'CQA') => void;
    onEndConversation?: () => void;
    onOpenChatQualityAnalysis?: () => void;
    cqaAuditCount?: number;
    teamsGraphConnected?: boolean;
    teamsGraphEmail?: string | null;
    onConnectTeamsGraph?: () => void;
}

const getRiskColor = (risk: string) => {
    switch (risk) {
        case 'Low Risk': return 'bg-green-200 text-black';
        case 'Medium Risk': return 'bg-risk-medium text-black';
        case 'High Risk': return 'bg-risk-high text-white';
        default: return 'bg-green-200 text-black';
    }
};

const CommonHeader: React.FC<CommonHeaderProps> = ({
    agentName, agentEmail = '', ticketId, riskLevel = 'Low Risk',
    isMuted = true, onToggleMute, onLogout, onStopRecording,
    freezeCountdown = null, nexthinkDevice, onDeviceAnalyticsClick,
    genesysUserId, genesysReady = false,
    queueStatus = 'off_queue', onQueueStatusChange,
    sessionId = '',
    dashboardMode = 'VQA',
    onDashboardModeChange,
    onEndConversation,
    onOpenChatQualityAnalysis,
    cqaAuditCount = 0,
    teamsGraphConnected = false,
    teamsGraphEmail = null,
    onConnectTeamsGraph,
}) => {
    const navigate = useNavigate();
    const location = useLocation();
    const isIndexPage = location.pathname.includes('/index');

    const [seconds, setSeconds] = useState(0);
    const [isTogglingQueue, setIsTogglingQueue] = useState(false);
    const [queueError, setQueueError] = useState<string | null>(null);
    const [showUsageModal, setShowUsageModal] = useState(false);
    const [showVoiceModal, setShowVoiceModal] = useState(false);
    const [activeVoiceProfile, setActiveVoiceProfile] = useState<VoiceProfile | null>(null);
    const intervalRef = useRef<NodeJS.Timeout | null>(null);
    const previousTicketId = useRef<string | undefined>(ticketId);

    // ── Voice Profile State & Change Handler ──────────────────────────────
    const handleVoiceProfileChange = useCallback((prof: VoiceProfile | null) => {
        setActiveVoiceProfile(prev => {
            if (!prev && !prof) return prev;
            if (prev && prof && prev.id === prof.id && prev.is_active === prof.is_active && prev.name === prof.name) {
                return prev;
            }
            return prof;
        });
    }, []);

    // ── Fetch active voice profile status on mount / email change ──────────
    useEffect(() => {
        if (!agentEmail) return;
        let isMounted = true;
        const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5989';
        fetch(`${backendUrl}/api/voice/status?email=${encodeURIComponent(agentEmail)}`)
            .then(r => r.json())
            .then(d => {
                if (!isMounted) return;
                if (d.success && d.active_profile) {
                    setActiveVoiceProfile(prev => (prev?.id === d.active_profile.id ? prev : d.active_profile));
                } else if (d.success && !d.active_profile) {
                    setActiveVoiceProfile(null);
                }
            })
            .catch(() => {});
        return () => { isMounted = false; };
    }, [agentEmail]);

    // ── Reset timer on ticket change ─────────────────────────────────────
    useEffect(() => {
        if (isIndexPage && previousTicketId.current !== ticketId && ticketId && ticketId !== 'No Ticket Selected') {
            setSeconds(0);
            if (onStopRecording) onStopRecording();
            if (!isMuted && onToggleMute) onToggleMute();
            previousTicketId.current = ticketId;
        }
    }, [ticketId, onToggleMute, isMuted, onStopRecording, isIndexPage]);

    // ── Timer ────────────────────────────────────────────────────────────
    useEffect(() => {
        if (!isIndexPage) return;
        if (!isMuted) {
            intervalRef.current = setInterval(() => setSeconds(p => p + 1), 1000);
        } else if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
        }
        return () => { if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; } };
    }, [isMuted, isIndexPage]);

    const formatTime = (s: number) =>
        `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

    // ── Queue toggle ─────────────────────────────────────────────────────
    const handleQueueToggle = async () => {
        if (!genesysUserId || !genesysReady || isTogglingQueue) return;
        setIsTogglingQueue(true);
        setQueueError(null);
        const goOnQueue = queueStatus === 'off_queue'; // true → Available, false → Busy
        try {
            const token = localStorage.getItem('genesys_token');
            if (!token) throw new Error('No Genesys token. Please login via the dialer first.');

            // Use Presence API via backend proxy (routing status API has strict transition rules)
            const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5989';
            const response = await fetch(`${backendUrl}/api/genesys/presence`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: genesysUserId, available: goOnQueue, token }),
            });

            const body = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(body?.error || `HTTP ${response.status}`);
            }

            // Backend now returns success: true even if routing status couldn't be set
            if (body?.success) {
                onQueueStatusChange?.(goOnQueue ? 'on_queue' : 'off_queue');
                if (body.warning) {
                    console.warn(`[Genesys] Queue toggle partial success: ${body.warning}`);
                    // Show brief warning but don't treat as error — agent IS available
                    setQueueError('On Queue (station may need setup)');
                    setTimeout(() => setQueueError(null), 5000);
                }
                console.log(`[Genesys] Presence → ${goOnQueue ? 'On Queue' : 'Available (Off Queue)'}, routingStatus: ${body.routingStatus}`);
            } else {
                throw new Error(body?.error || 'Unknown error');
            }
        } catch (err: any) {
            console.error('[Genesys] Queue toggle error:', err);
            setQueueError(err.message || 'Failed to change status');
            setTimeout(() => setQueueError(null), 4000);
        } finally {
            setIsTogglingQueue(false);
        }
    };

    const isOnQueue = queueStatus === 'on_queue';

    return (
        <>
            <header className="fixed top-0 left-0 w-full border-b z-50" style={{ background: '#0d1117', borderColor: 'rgba(255,255,255,0.08)' }}>
                <div className="mx-auto px-4 sm:px-6 lg:px-8 flex justify-between items-center h-16 gap-4">

                    {/* Logo */}
                    <div className="flex flex-col items-start justify-center flex-shrink-0">
                        <img src={`${import.meta.env.BASE_URL}log0.png`} alt="Wipro Logo"
                            className="h-16 w-auto object-contain mb-0.5 cursor-pointer"
                            onClick={() => navigate('/')} />
                    </div>

                    {/* Center Section: In Progress & End Conversation (shown only in CQA mode) */}
                    {isIndexPage && dashboardMode === 'CQA' && (
                        <div className="flex items-center gap-2.5 mx-auto">
                            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold" style={{ background: 'rgba(239, 68, 68, 0.15)', color: '#f87171', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
                                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                                In Progress
                            </div>
                            <button
                                onClick={onEndConversation}
                                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold text-white transition-all shadow-md hover:opacity-90 cursor-pointer"
                                style={{ background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)' }}
                            >
                                ✕ End Conversation
                            </button>
                        </div>
                    )}

                    {/* Index page controls */}
                    {isIndexPage && (
                        <div className="flex items-center flex-nowrap space-x-1.5 flex-1 justify-end min-w-0 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>

                            {/* VQA Mode specific controls */}
                            {dashboardMode !== 'CQA' && (
                                <>
                                    {/* Ticket badge */}
                                    {ticketId && ticketId !== 'No Ticket Selected' && (
                                        <span className="text-sm font-semibold px-2 py-1 rounded-md whitespace-nowrap flex-shrink-0"
                                            style={{ background: 'rgba(59,130,246,0.2)', color: '#93c5fd', border: '1px solid rgba(59,130,246,0.3)' }}>
                                            {ticketId}
                                        </span>
                                    )}

                                    {/* Timer */}
                                    <div className="flex items-center space-x-1 flex-shrink-0">
                                        {freezeCountdown !== null ? (
                                            <span className="text-sm font-medium px-2 py-1 rounded whitespace-nowrap"
                                                style={{ color: '#fca5a5', background: 'rgba(239,68,68,0.15)' }}>
                                                Freezing: {freezeCountdown}s
                                            </span>
                                        ) : (
                                            <span className="text-sm font-medium" style={{ color: '#e2e8f0' }}>{formatTime(seconds)}</span>
                                        )}
                                    </div>

                                    {/* Risk badge */}
                                    <Badge className={`px-2.5 py-1 whitespace-nowrap flex-shrink-0 ${getRiskColor(riskLevel)}`}>
                                        <span className="mr-1.5 inline-block w-2 h-2 rounded-full bg-current" />
                                        {riskLevel}
                                    </Badge>

                                    {/* ── Genesys Queue Toggle ── */}
                                    {genesysReady && genesysUserId && (
                                        <div className="flex flex-col items-center relative flex-shrink-0">
                                            <button
                                                onClick={handleQueueToggle}
                                                disabled={isTogglingQueue}
                                                title={isOnQueue ? 'Click to go Off Queue' : 'Click to go On Queue'}
                                                className="flex items-center gap-1.5 px-2 py-1 rounded-md border font-medium transition-all disabled:opacity-50 whitespace-nowrap flex-shrink-0"
                                                style={isOnQueue
                                                    ? { background: 'rgba(59,130,246,0.2)', color: '#93c5fd', borderColor: 'rgba(59,130,246,0.4)' }
                                                    : { background: 'rgba(100,116,139,0.15)', color: '#94a3b8', borderColor: 'rgba(100,116,139,0.3)' }
                                                }
                                            >
                                                <Radio size={14} className={isOnQueue ? 'animate-pulse' : ''} />
                                                <span className="text-sm">
                                                    {isTogglingQueue ? 'Updating...' : isOnQueue ? 'On Queue' : 'Off Queue'}
                                                </span>
                                            </button>
                                            {queueError && (
                                                <span className="absolute top-full mt-1 text-[10px] text-red-400 whitespace-nowrap">{queueError}</span>
                                            )}
                                        </div>
                                    )}

                                    {/* Mute */}
                                    <button
                                        className="flex items-center gap-1.5 px-2 py-1 rounded-md border font-medium transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer"
                                        style={isMuted
                                            ? { background: 'rgba(239,68,68,0.15)', color: '#fca5a5', borderColor: 'rgba(239,68,68,0.3)' }
                                            : { background: 'rgba(34,197,94,0.15)', color: '#86efac', borderColor: 'rgba(34,197,94,0.3)' }
                                        }
                                        onClick={onToggleMute}
                                    >
                                        {isMuted ? <><MicOff className="w-4 h-4" /><span className="text-sm font-medium">Muted</span></>
                                            : <><Mic className="w-4 h-4" /><span className="text-sm font-medium">Live</span></>}
                                    </button>

                                    {/* Post call analysis */}
                                    <a
                                        href="https://wipgenai.lwpcoe.com/vqa_post/"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="flex items-center gap-1.5 px-2 py-1 rounded-md border font-medium transition-colors whitespace-nowrap flex-shrink-0"
                                        style={{ background: 'rgba(59,130,246,0.15)', color: '#93c5fd', borderColor: 'rgba(59,130,246,0.3)' }}
                                        title="Post call analysis"
                                    >
                                        <span className="text-sm">Post call analysis</span>
                                    </a>

                                    {/* Chat quality analysis */}
                                    {onOpenChatQualityAnalysis && (
                                        <button
                                            onClick={onOpenChatQualityAnalysis}
                                            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer hover:opacity-90"
                                            style={{ background: 'rgba(16, 185, 129, 0.16)', color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.4)' }}
                                            title="Open Post Chat Quality Analysis & Download Excel (.xlsx)"
                                        >
                                            <FileSpreadsheet size={14} />
                                            <span className="text-sm">Chat quality analysis</span>
                                            {cqaAuditCount > 0 && (
                                                <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[11px] font-bold bg-emerald-500/30 text-emerald-200">
                                                    {cqaAuditCount}
                                                </span>
                                            )}
                                        </button>
                                    )}

                                    {/* Teams 1:1 Graph Auth Bridge */}
                                    {onConnectTeamsGraph && (
                                        <button
                                            onClick={onConnectTeamsGraph}
                                            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer hover:opacity-90"
                                            style={teamsGraphConnected
                                                ? { background: 'rgba(16, 185, 129, 0.16)', color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.45)' }
                                                : { background: 'rgba(100, 116, 139, 0.16)', color: '#cbd5e1', borderColor: 'rgba(148, 163, 184, 0.35)' }
                                            }
                                            title={teamsGraphConnected
                                                ? `Teams 1:1 Chat Connected (${teamsGraphEmail}) • Click to manage`
                                                : 'Connect logged-in agent Microsoft account to activate live 1:1 Teams Chat delivery'
                                            }
                                        >
                                            <MessageSquare size={14} />
                                            <span className="text-sm">
                                                {teamsGraphConnected ? `Teams 1:1: ${(teamsGraphEmail || '').split('@')[0]}` : 'Connect Teams 1:1'}
                                            </span>
                                        </button>
                                    )}

                                    {/* Usage Analytics */}
                                    <button
                                        className="flex items-center gap-1.5 px-2 py-1 rounded-md border font-medium transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer"
                                        style={{ background: 'rgba(59,130,246,0.15)', color: '#93c5fd', borderColor: 'rgba(59,130,246,0.3)' }}
                                        onClick={() => setShowUsageModal(true)}
                                        title="Usage stats & token logs"
                                    >
                                        <BarChart3 size={14} />
                                        <span className="text-sm">Usage Stats</span>
                                    </button>

                                    {/* Voice Biometrics Profile Button */}
                                    <button
                                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium transition-all whitespace-nowrap flex-shrink-0 cursor-pointer"
                                        style={activeVoiceProfile
                                            ? {
                                                background: 'rgba(16, 185, 129, 0.18)',
                                                color: '#6ee7b7',
                                                borderColor: 'rgba(16, 185, 129, 0.45)',
                                                boxShadow: '0 0 10px rgba(16, 185, 129, 0.2)'
                                            }
                                            : {
                                                background: 'rgba(99, 102, 241, 0.12)',
                                                color: '#c7d2fe',
                                                borderColor: 'rgba(99, 102, 241, 0.3)'
                                            }
                                        }
                                        onClick={() => setShowVoiceModal(true)}
                                        title={activeVoiceProfile
                                            ? `Voice Biometric Shield ACTIVE: "${activeVoiceProfile.name}" - Click to manage profiles`
                                            : "Voice Biometric Shield - Click to enroll or select profile"
                                        }
                                    >
                                        {activeVoiceProfile ? (
                                            <>
                                                <ShieldCheck size={14} className="text-emerald-400" />
                                                <span className="text-sm font-semibold">{activeVoiceProfile.name}</span>
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                            </>
                                        ) : (
                                            <>
                                                <Shield size={14} className="text-indigo-400" />
                                                <span className="text-sm">Voice Profile</span>
                                            </>
                                        )}
                                    </button>

                                    {/* Device Analytics */}
                                    {nexthinkDevice && (
                                        <button
                                            onClick={onDeviceAnalyticsClick}
                                            className="flex items-center gap-1.5 px-2 py-1 rounded-md border font-medium transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer"
                                            style={{ background: 'rgba(59,130,246,0.15)', color: '#93c5fd', borderColor: 'rgba(59,130,246,0.3)' }}
                                            title="Device Analytics"
                                        >
                                            <Monitor size={16} strokeWidth={2.5} />
                                            <span className="text-sm">Device Analytics</span>
                                        </button>
                                    )}
                                </>
                            )}

                            {/* User Profile Avatar with integrated Logout */}
                            {(agentName || agentEmail) && (
                                <button
                                    onClick={onLogout}
                                    className="flex items-center gap-1.5 px-1 py-1 rounded-full border transition-all duration-200 hover:bg-red-500/10 hover:border-red-500/30 group whitespace-nowrap flex-shrink-0 cursor-pointer"
                                    style={{
                                        background: 'rgba(59,130,246,0.08)',
                                        borderColor: 'rgba(59,130,246,0.2)'
                                    }}
                                    title={`Logged in as: ${agentName || ''} (${agentEmail || ''}) - Click to Logout`}
                                >
                                    <div
                                        className="flex items-center justify-center w-8 h-8 rounded-full font-bold text-sm select-none transition-all duration-200 group-hover:scale-95"
                                        style={{
                                            background: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
                                            color: '#ffffff',
                                            boxShadow: '0 0 10px rgba(59,130,246,0.3)'
                                        }}
                                    >
                                        <span className="group-hover:hidden">
                                            {((agentName && agentName.trim())
                                                ? agentName.trim().charAt(0).toUpperCase()
                                                : agentEmail.trim()
                                                    ? agentEmail.trim().charAt(0).toUpperCase()
                                                    : 'U')}
                                        </span>
                                        <LogOut className="w-4 h-4 hidden group-hover:block text-red-300" />
                                    </div>
                                    <span className="text-xs font-semibold pr-2 hidden md:inline text-blue-300 group-hover:text-red-300 transition-colors">
                                        {dashboardMode === 'CQA' ? 'Logout' : (agentName ? `${agentName.trim().split(/\s+/)[0]} (Logout)` : 'Logout')}
                                    </span>
                                </button>
                            )}
                        </div>
                    )}

                    {/* Non-index pages */}
                    {!isIndexPage && (
                        <div className="flex flex-col items-end justify-center">
                            <div className="flex items-center space-x-2">
                                <div className="bg-blue-700 p-1.5 rounded-lg shadow-sm">
                                    <Phone className="w-4 h-4 text-white" />
                                </div>
                                <span className="text-xl font-semibold text-white">Call Insight</span>
                            </div>
                            <span
                                className="text-[10px] text-blue-600 font-medium mt-1 cursor-pointer hover:underline hover:text-blue-800 transition-colors duration-200"
                                onClick={() => navigate('/team')} role="button" tabIndex={0}
                            >
                                Developed by GenAI Foundry
                            </span>
                        </div>
                    )}
                </div>
            </header>



            {/* Usage Stats Modal */}
            <UsageStatsModal
                isOpen={showUsageModal}
                onClose={() => setShowUsageModal(false)}
                currentUserEmail={agentEmail}
            />

            {/* Voice Biometrics Profile Modal */}
            <VoiceProfileModal
                isOpen={showVoiceModal}
                onClose={() => setShowVoiceModal(false)}
                agentEmail={agentEmail}
                agentName={agentName}
                onProfileChange={handleVoiceProfileChange}
            />
        </>
    );
};

export default CommonHeader;
