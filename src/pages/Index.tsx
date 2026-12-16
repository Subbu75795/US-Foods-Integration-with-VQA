import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import CommonHeader from '@/components/common/CommonHeader';
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import { useVoiceAnalysis, BACKEND_URL } from '@/hooks/useVoiceAnalysis';
import DashboardLayout from '@/components/dashboard/DashboardLayout';
import LeftColumn from '@/components/dashboard/LeftColumn';
import MiddleColumn from '@/components/dashboard/MiddleColumn';
import PendingTickets from '@/components/dashboard/PendingTickets';
import RightColumn from '@/components/dashboard/RightColumn';
import { useMsal } from '@azure/msal-react';
import { useNavigate } from 'react-router-dom';
import { loginRequest, msalInstance } from '@/config/msal-config';
import FloatingFooter from '@/components/common/FloatingFooter';
import KnowledgeBaseModal from '@/components/dashboard/KnowledgeBaseModal';
import ChatQualityAnalysisModal from '@/components/dashboard/ChatQualityAnalysisModal';
import { useTransferRequests, CqaMessage } from '@/hooks/useTransferRequests';
const NexthinkDashboard = React.lazy(() => import('./NexthinkDashboard'));
const GenesysDialer = React.lazy(() => import('@/components/dashboard/GenesysDialer'));
import { io, Socket } from "socket.io-client";
import { azureBlobStorageService } from '@/services/azureBlobStorage';
import { Monitor } from 'lucide-react';

// Use the correct PendingTicket structure everywhere:
type PendingTicket = {
  category: string;
  number: string;
  opened_at: string;
  priority: string;
  short_description: string;
  state: string;
  urgency: string;
  // Optionally, you can add assigned_to?: string if needed
};

// TicketInfo type expected by MiddleColumn
type TicketInfo = {
  id: string;
  description: string;
  status: string;
  urgency?: string;
  state?: string;
  category?: string;
  priority?: string;
  openedDate?: string;
  // ...any other fields you want to pass through
};
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5989';
const SOCKET_PATH = import.meta.env.VITE_SOCKET_PATH || '/socket.io/';
const Index = () => {
  const navigate = useNavigate();
  const { instance } = useMsal();
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [showDialer, setShowDialer] = useState(false);

  // ── Genesys queue state (shared with CommonHeader) ──────────────────
  const [genesysUserId, setGenesysUserId] = useState('');
  const [genesysReady, setGenesysReady] = useState(false);
  const [queueStatus, setQueueStatus] = useState<'on_queue' | 'off_queue'>('off_queue');
  // Active Genesys conversationId — used to add conference participants on escalation
  const [activeConversationId, setActiveConversationId] = useState<string>('');

  // ── CQA / VQA Mode State ────────────────────────────────────────────────
  const [dashboardMode, setDashboardMode] = useState<'VQA' | 'CQA'>('VQA');


  // ── Incoming call banner state (from Genesys queue) ────────────────
  const [incomingCall, setIncomingCall] = useState<{
    session: any;
    callerId: string;
    sdk: any;
  } | null>(null);

  // Fetch userId once a valid token is present — runs on mount and whenever showDialer changes
  const fetchGenesysUser = () => {
    const token = localStorage.getItem('genesys_token');
    if (!token) { setGenesysReady(false); return; }
    import('purecloud-platform-client-v2').then(({ default: platformClient }) => {
      const client = platformClient.ApiClient.instance;
      const envDomain = import.meta.env.VITE_GENESYS_ENVIRONMENT || 'aps1.pure.cloud';
      client.setEnvironment(envDomain);
      client.setAccessToken(token);
      const usersApi = new platformClient.UsersApi();
      usersApi.getUsersMe()
        .then((me: any) => {
          if (me.id) {
            setGenesysUserId(me.id);
            setGenesysReady(true);
            // Sync queue status from actual Genesys presence
            const presenceApi = new platformClient.PresenceApi();
            presenceApi.getUserPresence(me.id, 'PURECLOUD')
              .then((presence: any) => {
                const systemPresence = presence?.presenceDefinition?.systemPresence || '';
                console.log(`[Genesys] Current presence synced: ${systemPresence}`);
                if (systemPresence === 'On Queue') {
                  setQueueStatus('on_queue');
                } else {
                  setQueueStatus('off_queue');
                }
              })
              .catch((err: any) => {
                console.warn('[Genesys] Could not fetch presence for sync:', err.message || err);
              });
          }
        })
        .catch(() => { setGenesysReady(false); });
    });
  };

  useEffect(() => {
    fetchGenesysUser();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDialer]); // re-check when dialer opens (token might have refreshed)

  // Genesys popup login handler (used from checklist)
  const handleGenesysChecklistLogin = () => {
    const CLIENT_ID = import.meta.env.VITE_GENESYS_CLIENT_ID || 'b49f8857-37d8-4180-adc1-3bb753d6f1c6';
    const ENVIRONMENT = import.meta.env.VITE_GENESYS_ENVIRONMENT || 'aps1.pure.cloud';
    const redirectUri = window.location.origin;
    const oauthUrl =
      `https://login.${ENVIRONMENT}/oauth/authorize` +
      `?response_type=token` +
      `&client_id=${CLIENT_ID}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&state=genesys-dialer`;
    const popup = window.open(oauthUrl, 'genesys-login', 'width=520,height=680,left=300,top=80,resizable=yes,scrollbars=yes');
    if (!popup) return;
    const onMsg = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.genesys_token) {
        localStorage.setItem('genesys_token', event.data.genesys_token);
        window.removeEventListener('message', onMsg);
        setTimeout(fetchGenesysUser, 500); // slight delay to let token settle
      }
    };
    window.addEventListener('message', onMsg);
  };

  // --- Socket.IO for employee sentiment (replaces WebSocket on port 7000) ---
  const [employeeSocket, setEmployeeSocket] = useState<Socket | null>(null);
  const [isEmployeeSocketConnected, setIsEmployeeSocketConnected] = useState(false);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioProcessorRef = useRef<ScriptProcessorNode | null>(null);

  // --- Employee speaking state (true for 1.5s after any non-silence audio_result) ---
  const [isEmployeeSpeaking, setIsEmployeeSpeaking] = useState(false);
  const employeeSpeakTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Handler to replace KB articles panel content
  const handleSelectKbArticles = useCallback(async (ticket) => {
    if (!ticket || !ticket.short_description) return;
    // Open the KB modal for quick access
    setKbModalOpen(true);
    setKbArticlesLoading(true);
    setKbLoading(true);
    setKbError(null);
    try {
      const res = await fetch(`${import.meta.env.VITE_BACKEND_URL}/api/kb_articles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
        },
        body: JSON.stringify({ searchTerm: ticket.short_description })
      });
      const data = await res.json();
      if (data.articles) {
        setKnowledgeArticles(data.articles.map((a, idx) => ({
          id: idx + 1,
          title: a.title || a.short_description || 'Untitled',
          content: a.content || a.text || '',
          category: a.category || 'General',
          sys_id: a.sys_id || ''
        })));
        setKbError(null);
      } else {
        setKnowledgeArticles([]);
        setKbError(data.error || 'No articles found');
      }
    } catch (err) {
      setKnowledgeArticles([]);
      setKbError('Error fetching KB articles');
    } finally {
      setKbArticlesLoading(false);
      setKbLoading(false);
    }
  }, [accessToken]);

  // KB modal visibility
  const [kbModalOpen, setKbModalOpen] = useState(false);

  // Horizontal Slider state for Dashboards
  const [currentDashboard, setCurrentDashboard] = useState(0);

  // -- Event listener for Horizontal Swiping --
  useEffect(() => {
    let startX = 0;

    // For 2-finger trackpad swipes
    let wheelTimeout: NodeJS.Timeout;
    let accumulatedDeltaX = 0;

    const handleWheel = (e: WheelEvent) => {
      // Ignore scroll if it's predominantly vertical (prevents normal mouse wheels from causing chaos)
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) return;

      const target = e.target as HTMLElement;
      if (
        (target.closest && target.closest('.recharts-wrapper')) ||
        (target.closest && target.closest('.overflow-x-auto')) ||
        (target.closest && target.closest('.overflow-y-auto')) ||
        (target.closest && target.closest('[style*="overflow-x: auto"]')) ||
        (target.closest && target.closest('.scroll-area')) ||
        (target.closest && target.closest('textarea')) ||
        (target.closest && target.closest('input'))
      ) {
        return;
      }

      accumulatedDeltaX += e.deltaX;
      clearTimeout(wheelTimeout);

      // Require a committed swipe (150 cumulative deltaX) before actually switching pages
      if (accumulatedDeltaX > 150) {
        setCurrentDashboard(1);
        accumulatedDeltaX = 0;
      } else if (accumulatedDeltaX < -150) {
        setCurrentDashboard(0);
        accumulatedDeltaX = 0;
      }

      // Reset the accumulator shortly after the user stops scrolling
      wheelTimeout = setTimeout(() => {
        accumulatedDeltaX = 0;
      }, 150);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't switch if typing
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return;
      if (e.key === "ArrowRight") setCurrentDashboard(1);
      if (e.key === "ArrowLeft") setCurrentDashboard(0);
    };

    const handleTouchStart = (e: TouchEvent) => {
      startX = e.touches[0].clientX;
    };

    const handleTouchEnd = (e: TouchEvent) => {
      const target = e.target as HTMLElement;
      if (
        (target.closest && target.closest('.recharts-wrapper')) ||
        (target.closest && target.closest('.overflow-x-auto')) ||
        (target.closest && target.closest('.overflow-y-auto')) ||
        (target.closest && target.closest('[style*="overflow-x: auto"]')) ||
        (target.closest && target.closest('.scroll-area')) ||
        (target.closest && target.closest('textarea')) ||
        (target.closest && target.closest('input'))
      ) {
        return;
      }

      let endX = e.changedTouches[0].clientX;
      let diff = startX - endX;
      if (Math.abs(diff) > 50) {
        if (diff > 0) setCurrentDashboard(1);
        else setCurrentDashboard(0);
      }
    };

    window.addEventListener("wheel", handleWheel, { passive: true });
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchend", handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener("wheel", handleWheel);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchend", handleTouchEnd);
    };
  }, []);

  // Employee transcript/emotion state (must be first for scope)
  const [employeeTranscriptEmotions, setEmployeeTranscriptEmotions] = useState<Array<{
    emotion: string;
    timestamp: string;
    speaker: 'agent' | 'customer' | 'employee';
    text?: string;
  }>>([]);
  const [isCallCompleting, setIsCallCompleting] = useState(false);
  const [freezeStartTime, setFreezeStartTime] = useState<number | null>(null);
  const [frozenData, setFrozenData] = useState<{
    pitchData: any[];
    energyData: any[];
    speakingRateData: any[];
    transcriptEmotions: any[];
    employeeTranscriptEmotions: any[];
    emotion: string;
    callDuration: string;
    progressValue: number;
    resolutionTime?: string;
    overallRiskLevel?: 'Low Risk' | 'Medium Risk' | 'High Risk';
    issueComplexity?: string;
    engagement_level?: string;
  } | null>(null);


  // Add this state for freeze countdown
  const [freezeCountdown, setFreezeCountdown] = useState<number | null>(null);

  // Add this useEffect to track freeze countdown
  useEffect(() => {
    if (isCallCompleting && freezeStartTime) {
      const interval = setInterval(() => {
        const elapsed = Date.now() - freezeStartTime;
        const remaining = Math.max(0, 15 - Math.floor(elapsed / 1000));
        setFreezeCountdown(remaining);

        if (remaining === 0) {
          clearInterval(interval);
          setFreezeCountdown(null);
        }
      }, 1000);

      return () => clearInterval(interval);
    } else {
      setFreezeCountdown(null);
    }
  }, [isCallCompleting, freezeStartTime]);


  // Ticket selection state for Ticket Information
  const [selectedTicket, setSelectedTicket] = useState<PendingTicket | null>(null);

  // 🔥 ADD THESE THREE EMPLOYEE STATE VARIABLES HERE 🔥
  const [employeeData, setEmployeeData] = useState({
    name: '',
    email: '',
    employeeId: '',
    nexthinkDevice: ''
  });
  const [employeeLoading, setEmployeeLoading] = useState(false);
  const [employeeError, setEmployeeError] = useState<string | null>(null);

  // States for employee search and ticket workflow
  const [selectedEmployee, setSelectedEmployee] = useState<{
    email: string;
    employee_number: string;
    name: string;
  } | null>(null);

  // Ref to track the last selected employee to avoid clearing employee info after ticket selection
  const lastSelectedEmployeeRef = useRef<{ name: string; email: string; employeeId: string; nexthinkDevice: string } | null>(null);

  // Debug: log selectedTicket whenever it changes
  useEffect(() => {
    console.log('[DEBUG] selectedTicket changed:', selectedTicket);
  }, [selectedTicket]);

  // Left column collapsed state
  const [leftCollapsed, setLeftCollapsed] = useState(false);

  const handleCollapseLeft = () => setLeftCollapsed(true);
  const handleExpandLeft = () => setLeftCollapsed(false);

  const { toast } = useToast();
  const [isMuted, setIsMuted] = useState(true); // Start muted by default
  const isMutedRef = useRef(isMuted);
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const [callDuration, setCallDuration] = useState('00:00:00');
  const [notes, setNotes] = useState('');
  const [isCallActive, setIsCallActive] = useState(false); // Track if call is active (starts false until accepted)
  const timerRef = useRef<number | null>(null);
  const [userEmail, setUserEmail] = useState('sai.subhash@wipro.com');
  const [userName, setUserName] = useState('Sai Subhash');
  const [progressValue, setProgressValue] = useState(1); // Start at 1%
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isPort7000Connected, setIsPort7000Connected] = useState(false);
  const [riskLevel, setRiskLevel] = useState<'Low Risk' | 'Medium Risk' | 'High Risk'>('Low Risk');
  const [resolutionTime, setResolutionTime] = useState<string>("");
  const [callStartTimestamp, setCallStartTimestamp] = useState<number | null>(null);
  const [issueComplexity, setIssueComplexity] = useState<string>("");
  const [issueComplexityLoading, setIssueComplexityLoading] = useState(false);

  // ── Escalation State ─────────────────────────────────────
  const [escalationCount, setEscalationCount] = useState(0);
  const escalationTriggeredRef = useRef<Set<string>>(new Set()); // Track triggered escalations per ticket+session
  // (escalation auto-trigger useEffect is placed after all state declarations below)

  // ── Startup Checklist State ──────────────────────────────
  const [startupChecksDismissed, setStartupChecksDismissed] = useState(false);
  const [isSessionSynced, setIsSessionSynced] = useState(false);
  const [launchFailed, setLaunchFailed] = useState(false);
  const [downloadInitiated, setDownloadInitiated] = useState(false);

  // Acquire JWT token on mount
  useEffect(() => {
    const getToken = async () => {
      try {
        const accounts = instance.getAllAccounts();
        if (accounts.length > 0) {
          const response = await instance.acquireTokenSilent({
            scopes: ['User.Read'], // Only User.Read scope
            account: accounts[0]
          });
          setAccessToken(response.accessToken);
        }
      } catch (err) {
        console.error('Failed to acquire access token:', err);
      }
    };
    getToken();
  }, [instance]);

  // Generate unique session ID for this user (must be before useVoiceAnalysis)
  // ✅ Uses localStorage so session persists across page refreshes
  const sessionId = useMemo(() => {
    const existing = localStorage.getItem('voice_session_id');
    if (existing) return existing;

    // Generate new UUID
    const newId = `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    localStorage.setItem('voice_session_id', newId);
    return newId;
  }, []);

  // Use voice analysis hook with session ID
  const {
    isConnected,
    isRecording,
    pitchData,
    energyData,
    speakingRateData,
    emotion,
    transcriptEmotions,
    startRecording,
    stopRecording,
    clearData,
    addTranscriptEmotion,
    engagement_level,
    hnr,
    shimmer,
    tension,
    guidance
  } = useVoiceAnalysis(accessToken || undefined, sessionId);


  // Session sync is handled by the robust verify+POST useEffect below (every 3s)

  // Auto-dismiss startup checklist when all checks pass (including Genesys)
  useEffect(() => {
    if (sessionId && isSessionSynced && isConnected && genesysReady && !startupChecksDismissed) {
      const timer = setTimeout(() => setStartupChecksDismissed(true), 800);
      return () => clearTimeout(timer);
    }
  }, [sessionId, isSessionSynced, isConnected, genesysReady, startupChecksDismissed]);

  // ✅ ROBUST session sync: continuously verify Electron holds OUR session ID.
  // Handles: Electron crash, restart, or never started.
  // Strategy:
  //   Every 3s → GET /session to check what Electron currently holds.
  //   If missing or wrong → POST /session to re-sync.
  //   isSessionSynced reflects CURRENT live state (can go false if Electron vanishes).
  useEffect(() => {
    let alive = true;

    const syncAndVerify = async () => {
      try {
        // Step 1: Check what session Electron currently holds
        const getRes = await fetch('http://localhost:4545/session');
        if (!getRes.ok) throw new Error('GET failed');
        const { session_id: electronSession } = await getRes.json();

        if (electronSession === sessionId) {
          // Electron already has the correct session ✅
          if (alive) setIsSessionSynced(true);
          return;
        }

        // Step 2: Session mismatch or null — re-POST to sync
        const postRes = await fetch('http://localhost:4545/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: sessionId })
        });
        if (alive) setIsSessionSynced(postRes.ok);
      } catch {
        // Electron is not running or unreachable
        if (alive) setIsSessionSynced(false);
      }
    };

    syncAndVerify();
    const id = setInterval(syncAndVerify, 3000);
    return () => { alive = false; clearInterval(id); };
  }, [sessionId]);


  // Restore true timestamp-based order: show messages in the real spoken sequence
  const messages = useMemo(() => {
    // Merge all agent and employee utterances into a single array with their true ISO timestamp
    const allUtterances = [
      ...(transcriptEmotions || []).filter(e => e.speaker === 'agent' && e.text && e.text.trim() !== '').map(e => ({
        sender: 'Agent' as const,
        text: e.text,
        timestamp: e.timestamp,
        displayTime: new Date(e.timestamp).toLocaleTimeString('en-GB', { hour12: false }),
      })),
      ...(employeeTranscriptEmotions || []).filter(e => e.speaker === 'employee' && e.text && e.text.trim() !== '').map(e => ({
        sender: 'Employee' as const,
        text: e.text,
        timestamp: e.timestamp,
        displayTime: new Date(e.timestamp).toLocaleTimeString('en-GB', { hour12: false }),
      }))
    ];

    // Sort by true ISO timestamp (oldest at top, newest at bottom)
    allUtterances.sort((a, b) => {
      const ta = Date.parse(a.timestamp);
      const tb = Date.parse(b.timestamp);
      return ta - tb;
    });

    // Use a stable ID derived from the message timestamp so that inserting a new
    // message in the middle of the sorted list never changes the IDs of existing
    // messages. TranscriptPanel deduplicates by id, so shifting IDs caused old
    // messages to be re-added as "new" entries (the lag / replay bug).
    //   Agent   → even ms offset (×2)
    //   Employee → odd ms offset (×2 + 1)
    // This guarantees uniqueness even if two messages land in the same millisecond.
    const withIds = allUtterances.map((msg) => ({
      id: Date.parse(msg.timestamp) * 2 + (msg.sender === 'Agent' ? 0 : 1),
      sender: msg.sender,
      text: msg.text,
      timestamp: `${msg.sender} - ${msg.displayTime} - ${msg.text}`,
      displayTime: msg.displayTime
    }));

    if (withIds.length === 0) {
      return [
        { id: 1, sender: 'Agent' as 'Agent', text: 'Waiting for the Agent...', timestamp: 'Agent - --:--:-- - Waiting for the Agent...', displayTime: '--:--:--' },
        { id: 2, sender: 'Employee' as 'Employee', text: 'Waiting for the Employee...', timestamp: 'Employee - --:--:-- - Waiting for the Employee...', displayTime: '--:--:--' }
      ];
    }
    return withIds;
  }, [transcriptEmotions, employeeTranscriptEmotions]);

  useEffect(() => {
    if (!isCallActive) return; // Don't start timer if call is not active

    let seconds = 0;
    let minutes = 0;
    let hours = 0;

    const updateDuration = () => {
      seconds++;
      if (seconds >= 60) {
        seconds = 0;
        minutes++;
      }
      if (minutes >= 60) {
        minutes = 0;
        hours++;
      }

      const formattedHours = hours.toString().padStart(2, '0');
      const formattedMinutes = minutes.toString().padStart(2, '0');
      const formattedSeconds = seconds.toString().padStart(2, '0');

      setCallDuration(`${formattedHours}:${formattedMinutes}:${formattedSeconds}`);
    };

    timerRef.current = window.setInterval(updateDuration, 1000);

    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
      }
    };
  }, [isCallActive]);

  const handleToggleMute = useCallback(() => {
    if (isConnected) {
      if (isMuted) {
        // Unmuting - start recording
        startRecording();

        // Start backend recording session - use the persistent sessionId
        employeeSocket?.emit('start_recording_session', { session_id: sessionId });

        toast({
          title: "Microphone Unmuted",
          description: "Voice analysis and recording started",
          duration: 2000,
        });
        setProgressValue((prev) => prev < 1 ? 1 : prev + 1);
      } else {
        // Muting - stop recording
        stopRecording();

        // Stop backend recording session - use optional chaining
        employeeSocket?.emit('stop_recording_session');

        toast({
          title: "Microphone Muted",
          description: "Voice analysis and recording paused",
          duration: 2000,
        });
      }
    } else {
      toast({
        title: "Connection Error",
        description: "Not connected to voice analysis server. Please make sure the backend is running.",
        variant: "destructive",
        duration: 3000,
      });
    }

    setIsMuted(!isMuted);
  }, [isMuted, isConnected, startRecording, stopRecording, toast, employeeSocket]);


  // Handle initial connection notification
  useEffect(() => {
    if (isConnected) {
      toast({
        title: "Voice Analysis Connected",
        description: "Real-time voice analysis is now available. Click the mic button to start.",
        duration: 3000,
      });
    }
  }, [isConnected, toast]);

  // Mock function to simulate emotion detection from transcript
  const analyzeTranscriptEmotion = (text: string, speaker: 'Agent' | 'Employee'): string => {
    const lowerText = text.toLowerCase();

    // Simple keyword-based emotion detection for demo
    if (lowerText.includes('frustrat') || lowerText.includes('slow') || lowerText.includes('problem') || lowerText.includes('trouble')) {
      return 'frustrated';
    }
    if (lowerText.includes('thank') || lowerText.includes('help') || lowerText.includes('assist') || lowerText.includes('hello')) {
      return 'happy';
    }
    if (lowerText.includes('understand') || lowerText.includes('troubleshoot') || lowerText.includes('started')) {
      return 'neutral';
    }

    return 'neutral';
  };

  // 🔥 ADD THIS FUNCTION AFTER analyzeTranscriptEmotion 🔥
  const fetchEmployeeDetails = async (assignedToSysId: string) => {
    if (!assignedToSysId) return;

    setEmployeeLoading(true);
    setEmployeeError(null);

    try {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL}/api/employee/${assignedToSysId}`);

      if (response.ok) {
        const data = await response.json();
        setEmployeeData({
          name: data.employee.name,
          email: data.employee.email,
          employeeId: data.employee.employeeId,
          nexthinkDevice: data.employee.nexthink_device || ''
        });
        setEmployeeError(null);
      } else {
        const errorData = await response.json();
        setEmployeeError(errorData.error || 'Failed to fetch employee details');
      }
    } catch (error: any) {
      setEmployeeError(error.message || 'Network error');
      console.error('Error fetching employee details:', error);
    } finally {
      setEmployeeLoading(false);
    }
  };

  // Enhanced simulation for real-time emotion detection from transcript
  useEffect(() => {
    if (isRecording) {
      // More realistic emotion sequence based on conversation flow
      const sampleEmotions = [
        { emotion: 'happy', speaker: 'agent' as const, delay: 1000 },
        { emotion: 'frustrated', speaker: 'customer' as const, delay: 3000 },
        { emotion: 'neutral', speaker: 'agent' as const, delay: 5000 },
        { emotion: 'satisfied', speaker: 'customer' as const, delay: 7000 },
        { emotion: 'happy', speaker: 'agent' as const, delay: 9000 },
        { emotion: 'neutral', speaker: 'customer' as const, delay: 11000 },
        // Additional emotions for longer conversation
        { emotion: 'annoyed', speaker: 'customer' as const, delay: 13000 },
        { emotion: 'optimism', speaker: 'agent' as const, delay: 15000 },
        { emotion: 'pleased', speaker: 'customer' as const, delay: 17000 },
      ];

      const timeouts = sampleEmotions.map(({ emotion, speaker, delay }) =>
        setTimeout(() => {
          addTranscriptEmotion(emotion, speaker);
          console.log(`Added emotion: ${emotion} for ${speaker}`);
        }, delay)
      );

      return () => {
        timeouts.forEach(timeout => clearTimeout(timeout));
      };
    }
  }, [isRecording, addTranscriptEmotion]);

  // Dynamic KB articles state
  const [knowledgeArticles, setKnowledgeArticles] = useState<any[]>([]);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbError, setKbError] = useState<string | null>(null);

  // Fetch KB articles when selectedTicket changes
  useEffect(() => {
    if (!selectedTicket || !selectedTicket.short_description) {
      setKnowledgeArticles([]);
      return;
    }
    setKbLoading(true);
    setKbError(null);
    fetch(`${import.meta.env.VITE_BACKEND_URL}/api/kb_articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
      },
      body: JSON.stringify({ searchTerm: selectedTicket.short_description })
    })
      .then(res => res.json())
      .then(data => {
        if (data.articles) {
          // Map ServiceNow KB format to KnowledgeBasePanel format
          setKnowledgeArticles(data.articles.map((a: any, idx: number) => ({
            id: idx + 1,
            title: a.title || a.short_description || 'Untitled',
            content: a.content || a.text || '',
            category: a.category || 'General',
            sys_id: a.sys_id || ''
          })));
        } else {
          setKnowledgeArticles([]);
          setKbError(data.error || 'No articles found');
        }
      })
      .catch(err => {
        setKnowledgeArticles([]);
        setKbError('Error fetching KB articles');
      })
      .finally(() => setKbLoading(false));
  }, [selectedTicket, accessToken]);

  const progressSteps = [
    { id: 'step1', label: 'Identity Verified', checked: true },
    { id: 'step2', label: 'Issue Identified', checked: true },
    { id: 'step3', label: 'Cause Analysis', checked: false },
    { id: 'step4', label: 'Solution Suggested', checked: false },
    { id: 'step5', label: 'Issue Fixed', checked: false },
  ];

  const previousCalls = [
    { id: 1, team: 'L1 Team', duration: '8 minutes' },
    { id: 2, team: 'Technical Support', duration: '15 minutes' }
  ];

  // Pending tickets state (fetched from backend)
  const [pendingTickets, setPendingTickets] = useState<PendingTicket[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketsError, setTicketsError] = useState<string | null>(null);

  const { requests = [], acceptRequest, rejectRequest, closeRequest, sendMessage, sendTelemetry, fetchExistingTickets, activeCqaServer } = useTransferRequests();
  const [showCqaAuditModal, setShowCqaAuditModal] = useState(false);
  const [selectedAuditRequestId, setSelectedAuditRequestId] = useState<number | null>(null);
  const [cqaAuditCount, setCqaAuditCount] = useState(0);
  const [teamsGraphStatus, setTeamsGraphStatus] = useState<{ authenticated: boolean; agentEmail: string | null }>({ authenticated: false, agentEmail: null });
  const teamsGraphStatusLoadedRef = useRef(false);
  const lastTeamsOAuthAttemptRef = useRef(0);
  const activeSnFieldsRef = useRef<Record<string, string>>({});

  const refreshTeamsGraphStatus = useCallback(async () => {
    try {
      const res = await fetch(`${activeCqaServer}/api/auth/status`);
      if (res.ok) {
        const st = await res.json();
        teamsGraphStatusLoadedRef.current = true;
        setTeamsGraphStatus({
          authenticated: Boolean(st?.authenticated),
          agentEmail: st?.agentEmail || null,
        });
      }
    } catch {}
  }, [activeCqaServer]);

  // Automatically forward delegated Graph Chat token if Kodee's VQA SSO account can acquire it silently
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stRes = await fetch(`${activeCqaServer}/api/auth/status`);
        const st = stRes.ok ? await stRes.json() : null;
        if (st?.authenticated || cancelled) return;
        const account = msalInstance.getActiveAccount() || msalInstance.getAllAccounts()[0];
        if (!account) return;
        const tokenResp = await msalInstance.acquireTokenSilent({
          account,
          scopes: ['User.Read', 'User.ReadBasic.All', 'Chat.Create', 'ChatMessage.Send', 'Chat.Read'],
        });
        if (tokenResp?.accessToken && !cancelled) {
          const pushRes = await fetch(`${activeCqaServer}/api/auth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accessToken: tokenResp.accessToken }),
          });
          if (pushRes.ok) refreshTeamsGraphStatus();
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [activeCqaServer, refreshTeamsGraphStatus]);

  useEffect(() => {
    refreshTeamsGraphStatus();
    const timer = setInterval(refreshTeamsGraphStatus, 10000);
    const onMsg = (ev: MessageEvent) => {
      if (ev?.data?.type === 'teams-graph-connected') {
        refreshTeamsGraphStatus();
        toast({
          title: 'Teams 1:1 Chat Sync Connected',
          description: `Live 2-way Teams Chat active via ${ev.data.email || 'Microsoft Graph'}`,
        });
      }
    };
    window.addEventListener('message', onMsg);
    return () => {
      clearInterval(timer);
      window.removeEventListener('message', onMsg);
    };
  }, [refreshTeamsGraphStatus, toast]);

  const handleConnectTeamsGraph = useCallback(() => {
    const activeEmail = userEmail || msalInstance.getActiveAccount()?.username || '';
    const hintParam = /kodee/i.test(activeEmail) ? `?login_hint=${encodeURIComponent(activeEmail)}` : '';
    const cqaOAuthBase = (activeCqaServer || 'http://localhost:3002').replace('127.0.0.1', 'localhost');
    window.open(`${cqaOAuthBase}/api/auth/login${hintParam}`, 'teamsGraphOAuth', 'width=540,height=660');
  }, [userEmail, activeCqaServer]);

  const ensureTeamsGraphOnAction = useCallback(() => {
    if (!teamsGraphStatusLoadedRef.current || teamsGraphStatus.authenticated) return;
    const activeEmail = userEmail || msalInstance.getActiveAccount()?.username || '';
    // Only auto-open Microsoft OAuth popup for approved Kodee account; never block other users with admin consent prompt
    if (!/kodee/i.test(activeEmail)) return;
    if (Date.now() - lastTeamsOAuthAttemptRef.current < 20000) return;
    lastTeamsOAuthAttemptRef.current = Date.now();
    handleConnectTeamsGraph();
  }, [teamsGraphStatus.authenticated, userEmail, handleConnectTeamsGraph]);

  const refreshCqaAuditCount = useCallback(async () => {
    try {
      const res = await fetch(`${activeCqaServer}/api/cqa/audits`);
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list)) setCqaAuditCount(list.length);
      }
    } catch {}
  }, [activeCqaServer]);

  useEffect(() => {
    refreshCqaAuditCount();
  }, [refreshCqaAuditCount]);
  const [chatEmotions, setChatEmotions] = useState<{ agent: any[], employee: any[] }>({ agent: [], employee: [] });
  const acceptedRequest = Array.isArray(requests) ? requests.find(r => r.status === 'accepted') : undefined;
  const isBusyInLiveSession = dashboardMode === 'CQA' || isCallActive;
  // First-Come First-Served: Show the earliest pending call in the middle-top capsule whenever agent is on VQA home;
  // when multiple calls arrive or an agent is already in CQA, remaining calls wait in the right-side Queue.
  const pendingRequest = useMemo(() => {
    if (!Array.isArray(requests) || isBusyInLiveSession) return undefined;
    const pending = requests.filter(r => r.status === 'pending');
    if (pending.length === 0) return undefined;
    return [...pending].sort((a, b) => a.id - b.id)[0];
  }, [requests, isBusyInLiveSession]);
  const pendingTransfersCount = Array.isArray(requests) ? requests.filter(r => r.status === 'pending').length : 0;
  const knownPendingIdsRef = useRef<Set<number> | null>(null);

  useEffect(() => {
    const pendingList = Array.isArray(requests) ? requests.filter(r => r.status === 'pending') : [];
    const nextIds = new Set(pendingList.map(r => r.id));
    if (knownPendingIdsRef.current === null) {
      knownPendingIdsRef.current = nextIds;
      return;
    }
    const newlyArrived = pendingList.filter(r => !knownPendingIdsRef.current!.has(r.id));
    knownPendingIdsRef.current = nextIds;
    if (newlyArrived.length > 0) {
      const latest = newlyArrived[newlyArrived.length - 1];
      const ticketLabel = latest.ticketId || `INC${String(latest.id).padStart(7, '0')}`;
      const callerLabel = latest.employeeName || latest.employeeEmail || 'Employee';
      toast({
        title: `Incoming Call • ${ticketLabel}${pendingList.length > 1 ? ` (${pendingList.length} in queue)` : ''}`,
        description: `${callerLabel}: ${latest.subject || latest.issue || 'New IT support request from Teams'}`,
      });
    }
  }, [requests, toast]);

  const findLiveRequestForTicket = useCallback((ticket: any) => {
    if (!ticket) return undefined;
    if (typeof ticket.id === 'number') {
      const byId = requests.find(r => r.id === ticket.id);
      if (byId) return byId;
    }
    if (ticket.number) {
      const byTicketId = requests.find(r => r.ticketId === ticket.number);
      if (byTicketId) return byTicketId;
      const rawId = parseInt(String(ticket.number).replace('INC', ''), 10);
      const actualId = rawId >= 10000 ? rawId - 10000 : rawId;
      return requests.find(r => r.id === actualId || r.id === rawId);
    }
    return undefined;
  }, [requests]);

  const handleEndCqaConversation = useCallback(async () => {
    const currentLiveRequest = findLiveRequestForTicket(selectedTicket);
    setSelectedTicket(null);
    setIsCallActive(false);
    setDashboardMode('VQA');
    setEmployeeData({ name: '', email: '', employeeId: '', nexthinkDevice: '' });

    if (currentLiveRequest) {
      const resData = await closeRequest(currentLiveRequest.id, {
        agentName: userName,
        serviceNowFields: activeSnFieldsRef.current
      });
      await refreshCqaAuditCount();
      if (resData?.audit) {
        setSelectedAuditRequestId(currentLiveRequest.id);
        toast({
          title: `Post Chat Quality Analysis Ready (${resData.audit.ticketNumber})`,
          description: `QA Score: ${resData.audit.qaScore} (${resData.audit.banding}) • ${resData.audit.ticketNumber}.xlsx is ready.`,
          action: (
            <ToastAction altText="Open Chat Quality Analysis" onClick={() => setShowCqaAuditModal(true)}>
              Open Excel Report
            </ToastAction>
          ),
        });
      }
    }
    activeSnFieldsRef.current = {};
  }, [findLiveRequestForTicket, selectedTicket, closeRequest, userName, refreshCqaAuditCount, toast]);

  // Helper to extract true issue inquiry from conversation history (ignoring transfer commands)
  const getActualIssue = useCallback((r: any): string => {
    const isTransferNoise = (text: string) => {
      if (!text) return true;
      const t = text.toLowerCase().trim();
      return (
        t.includes('transfer') ||
        t.includes('live agent') ||
        t.includes('liveagent') ||
        t.includes('talk to human') ||
        t.includes('speak with agent') ||
        t.includes('connect live agent') ||
        t.includes('handoff') ||
        t.includes('escalat') ||
        t === 'agent' ||
        t === 'human'
      );
    };

    // If issue is already specific and not a transfer command, use it
    if (r.issue && !isTransferNoise(r.issue)) {
      return r.issue;
    }

    // Look in conversation messages for the actual problem
    if (Array.isArray(r.messages) && r.messages.length > 0) {
      const userMsg = [...r.messages].reverse().find((m: any) => {
        const content = (m.content || m.text || '').trim();
        const role = m.role || '';
        return (role === 'employee' || role === 'user') && !isTransferNoise(content) && content.length > 2;
      });
      if (userMsg && (userMsg.content || userMsg.text)) {
        return (userMsg.content || userMsg.text).trim();
      }
    }

    return r.issue && !isTransferNoise(r.issue)
      ? r.issue
      : 'VPN and network connectivity inquiry';
  }, []);

  // Helpers to ensure consistent employee name and email display
  const getCleanEmployeeName = useCallback((rawName?: string, rawEmail?: string, fallback = ''): string => {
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
      const emailPrefix = rawEmail.split('@')[0].trim();
      const lowerPrefix = emailPrefix.toLowerCase();
      if (lowerPrefix === 'sai.m' || lowerPrefix === 'saim' || lowerPrefix.startsWith('sa206')) {
        return 'sai m';
      }
      if (lowerPrefix !== 'employee') {
        return emailPrefix;
      }
    }
    return fallback;
  }, []);

  const getCleanEmployeeEmail = useCallback((rawEmail?: string, rawName?: string, fallback = ''): string => {
    if (rawEmail && rawEmail !== 'employee@enterprise.com' && rawEmail.includes('@')) {
      return rawEmail.trim();
    }
    if (rawName && rawName.includes('@')) {
      return rawName.trim();
    }
    return fallback;
  }, []);

  // Derive the display tickets, injecting all live transfers
  const displayTickets = useMemo(() => {
    const transferTickets = (requests || []).map((r: any) => {
      const isTeams = r.channel === 'Microsoft Teams' || (r.employeeEmail && r.employeeEmail.toLowerCase().includes('sa20608882'));
      const stateMap: Record<string, string> = {
        pending: 'Pending',
        accepted: 'Accepted',
        rejected: 'Rejected',
        completed: 'Closed',
        closed: 'Closed'
      };
      const empEmail = getCleanEmployeeEmail(r.employeeEmail, r.employeeName, isTeams ? 'sai.m@LWPCOE.com' : '');
      const empName = getCleanEmployeeName(r.employeeName, r.employeeEmail, isTeams ? 'sai m' : 'sai m');
      const ticketNum = r.ticketId || `INC${String(r.id).padStart(7, '0')}`;

      return {
        category: 'Live Transfer',
        channel: 'Microsoft Teams',
        employeeName: empName,
        employeeEmail: empEmail,
        employeeId: (r as any).employeeId || (isTeams ? 'SA20608882' : empName),
        number: ticketNum,
        opened_at: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
        priority: '1 - Critical',
        short_description: getActualIssue(r),
        state: stateMap[r.status] || 'Pending',
        urgency: '1 - High',
        ...r
      };
    });
    return [...transferTickets, ...pendingTickets];
  }, [requests, pendingTickets, getActualIssue, getCleanEmployeeName, getCleanEmployeeEmail]);

  // Auto-populate employee data ONLY when an incoming transfer request arrives or a ticket is actively selected
  useEffect(() => {
    if (selectedEmployee) return;

    if (pendingRequest) {
      // Live incoming transfer notification arrived
      const isTeams = pendingRequest.channel === 'Microsoft Teams' || (pendingRequest.employeeEmail && pendingRequest.employeeEmail.toLowerCase().includes('sa20608882'));
      const email = getCleanEmployeeEmail(pendingRequest.employeeEmail, pendingRequest.employeeName, isTeams ? 'sai.m@LWPCOE.com' : 'sai.m@LWPCOE.com');
      const name = getCleanEmployeeName(pendingRequest.employeeName, pendingRequest.employeeEmail, isTeams ? 'sai m' : 'sai m');
      const employeeId = (pendingRequest as any).employeeId || (isTeams ? 'SA20608882' : (name || ''));

      setEmployeeData(prev => {
        if (prev.name === name && prev.email === email && prev.employeeId === employeeId) return prev;
        return {
          name,
          email,
          employeeId,
          nexthinkDevice: prev.nexthinkDevice || ''
        };
      });
    } else if (selectedTicket && selectedTicket.category === 'Live Transfer') {
      // Currently handling an active transfer call
      const isTeams = selectedTicket.channel === 'Microsoft Teams' || (selectedTicket.employeeEmail && selectedTicket.employeeEmail.toLowerCase().includes('sa20608882'));
      const email = getCleanEmployeeEmail(selectedTicket.employeeEmail, selectedTicket.employeeName, isTeams ? 'sai.m@LWPCOE.com' : 'sai.m@LWPCOE.com');
      const name = getCleanEmployeeName(selectedTicket.employeeName, selectedTicket.employeeEmail, isTeams ? 'sai m' : 'sai m');
      const employeeId = (selectedTicket as any).employeeId || (isTeams ? 'SA20608882' : (name || ''));

      setEmployeeData(prev => {
        if (prev.name === name && prev.email === email && prev.employeeId === employeeId) return prev;
        return {
          name,
          email,
          employeeId,
          nexthinkDevice: prev.nexthinkDevice || ''
        };
      });
    } else {
      // No incoming call and no active ticket: MUST BE COMPLETELY EMPTY!
      setEmployeeData(prev => {
        if (!prev.name && !prev.email && !prev.employeeId) return prev;
        return {
          name: '',
          email: '',
          employeeId: '',
          nexthinkDevice: ''
        };
      });
    }
  }, [pendingRequest, selectedTicket, selectedEmployee, getCleanEmployeeName, getCleanEmployeeEmail]);

  const handleChatActivity = useCallback((message: CqaMessage) => {
    const analyzeSentiment = (text: string) => {
      const lower = text.toLowerCase();
      const posWords = ['good', 'great', 'excellent', 'happy', 'thanks', 'thank', 'awesome', 'perfect', 'working', 'fixed', 'resolved', 'appreciate', 'love', 'nice', 'best', 'help', 'appreciate', 'works', 'yes', 'correct', 'right', 'better'];
      const negWords = ['bad', 'terrible', 'awful', 'sad', 'angry', 'error', 'failed', 'issue', 'broken', 'wrong', 'not working', 'fail', 'worst', 'problem', 'stuck', 'connection', 'expired', 'cannot', "can't", 'unable', 'slow', 'crash', 'crashing', 'down', 'offline', 'disconnect', 'disconnected', 'missing', 'denied', 'blocked', 'not responding'];
      let pos = 0;
      let neg = 0;
      posWords.forEach(w => { if (lower.includes(w)) pos++; });
      negWords.forEach(w => { if (lower.includes(w)) neg++; });
      let emotion = 'neutral';
      if (pos > neg) emotion = 'positive';
      else if (neg > pos) emotion = 'negative';
      else {
        const val = text.length % 3;
        if (val === 0) emotion = 'positive';
        else if (val === 1) emotion = 'negative';
        else emotion = 'neutral';
      }
      return emotion;
    };

    const emotionData = {
      emotion: analyzeSentiment(message.content || ''),
      timestamp: message.createdAt || new Date().toISOString(),
      speaker: message.role,
      text: message.content
    };
    setChatEmotions(prev => {
      if (message.role === 'agent') {
        return { ...prev, agent: [...prev.agent, emotionData] };
      } else {
        return { ...prev, employee: [...prev.employee, emotionData] };
      }
    });
  }, []);

  // Map PendingTicket[] to TicketInfo[] for MiddleColumn
  const ticketInfoList: TicketInfo[] = useMemo(() => {
    return displayTickets.map((t) => ({
      id: t.number,
      description: t.short_description,
      status: t.state,
      urgency: t.urgency,
      state: t.state,
      category: t.category,
      priority: t.priority,
      openedDate: t.opened_at,
      // ...spread t if you want all fields
      ...t,
    }));
  }, [displayTickets]);

  const selectedTicketInfo: TicketInfo | null = useMemo(() => {
    if (!selectedTicket) return null;
    return {
      id: selectedTicket.number,
      description: selectedTicket.short_description,
      status: selectedTicket.state,
      urgency: selectedTicket.urgency,
      state: selectedTicket.state,
      category: selectedTicket.category,
      priority: selectedTicket.priority,
      openedDate: selectedTicket.opened_at,
      ...selectedTicket,
    };
  }, [selectedTicket]);

  // 🔥 REMOVE THE INITIAL TICKET FETCHING USEEFFECT 🔥

  // Fetch ServiceNow employee details when assigned_to is present on a selected ticket
  useEffect(() => {
    if (selectedTicket && (selectedTicket as any).assigned_to) {
      fetchEmployeeDetails((selectedTicket as any).assigned_to);
    }
  }, [selectedTicket]);

  // Generate fixed time segments for sentiment analysis (only once)
  const generateFixedTimeSegments = () => {
    const emotions = ['positive', 'negative', 'neutral', 'silence'] as const;
    const timeSegments = [];

    // Create segments with proper timestamps (00:00, 00:30, 01:00, etc.)
    for (let i = 0; i < 5; i++) {
      const minutes = Math.floor(i / 2);
      const seconds = (i % 2) * 30;
      const time = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;

      const segments = [];
      let remainingPercentage = 100;

      // Create 2-4 segments for each time block
      const segmentCount = 2 + Math.floor(Math.random() * 3);
      for (let j = 0; j < segmentCount; j++) {
        const isLast = j === segmentCount - 1;
        const duration = isLast ? remainingPercentage : Math.floor(remainingPercentage / (segmentCount - j));

        const emotion = emotions[Math.floor(j % emotions.length)];
        segments.push({ emotion, duration });
        remainingPercentage -= duration;
      }

      timeSegments.push({ time, segments });
    }

    return timeSegments;
  };

  // Use useMemo to ensure these are generated only once
  const agentTimeSegment = useMemo(() => generateFixedTimeSegments(), []);
  const customerTimeSegment = useMemo(() => generateFixedTimeSegments(), []);

  // Event handlers
  const handleEndCall = () => {
    stopRecording();
    toast({
      title: "Call Ended",
      description: "The call has been terminated",
      variant: "destructive",
    });
  };

  const handleSettings = () => {
    toast({
      title: "Settings",
      description: "Settings panel would open here",
    });
  };

  const handleFlag = () => {
    toast({
      title: "Call Flagged",
      description: "This call has been flagged for review",
    });
  };

  const handleToggleStep = (id: string, checked: boolean) => {
    toast({
      title: checked ? "Step Completed" : "Step Unchecked",
      description: `${id} has been ${checked ? 'marked as complete' : 'unmarked'}`,
    });
  };

  const handleCopyLink = (id: number) => {
    toast({
      title: "Link Copied",
      description: `Article #${id} link copied to clipboard`,
    });
  };

  const handleCopySuggestion = (suggestion: string) => {
    toast({
      title: "Response Copied",
      description: "Quick response copied to clipboard",
    });
  };

  const handleSaveNotes = (newNotes: string) => {
    setNotes(newNotes);
    toast({
      title: "Notes Saved",
      description: "Your notes have been saved",
    });
  };
  const handleCompleteCall = async () => {
    // Stop the timer and recording immediately
    setIsCallActive(false);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
    }
    stopRecording();

    // Stop backend recording session
    if (employeeSocket) {
      employeeSocket.emit('stop_recording_session');
    }

    // Stop audio streams immediately
    if (audioProcessorRef.current) {
      audioProcessorRef.current.disconnect();
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close();
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((track) => track.stop());
    }

    // Generate filename with timestamp
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `call_${timestamp}`;

    // Send request to backend to generate and download files
    try {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL}/api/generate_call_files`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
        },
        body: JSON.stringify({
          //filename: filename,
          session_id: sessionId,
          agentName: userName,
          ticketId: selectedTicket?.number || 'no-ticket'
        })
      });

      if (response.ok) {
        const result = await response.json();

        // Prepare files for operations
        const filesToDownload = [];
        const filesToUpload = [];

        if (result.files.transcript) {
          downloadFile(result.files.transcript);
          filesToDownload.push(result.files.transcript.filename);
          filesToUpload.push(result.files.transcript);
        }
        if (result.files.agent_audio) {
          downloadFile(result.files.agent_audio);
          filesToDownload.push(result.files.agent_audio.filename);
          filesToUpload.push(result.files.agent_audio);
        }
        if (result.files.employee_audio) {
          downloadFile(result.files.employee_audio);
          filesToDownload.push(result.files.employee_audio.filename);
          filesToUpload.push(result.files.employee_audio);
        }

        // Show initial success toast
        toast({
          title: "Files Downloaded",
          description: `Files downloaded: ${filesToDownload.join(', ')}`,
        });


        // Upload to cloud storage for backup
        let azureFileUrls: any = {
          transcript_file: null,
          agent_audio_file: null,
          emp_audio_file: null
        };

        if (filesToUpload.length > 0) {
          try {
            toast({
              title: "Backing Up Call Files",
              description: "Securely storing call recording and transcript...",
            });

            const uploadedFileUrls = await azureBlobStorageService.uploadFiles(filesToUpload);

            // Map uploaded file URLs - handles both string arrays and object arrays
            if (Array.isArray(uploadedFileUrls)) {
              console.log('📤 Uploaded files from Azure:', uploadedFileUrls);

              uploadedFileUrls.forEach((fileUrl: any) => {
                // Handle both formats: string URL or object with url property
                const url = typeof fileUrl === 'string' ? fileUrl : fileUrl?.url;

                if (url) {
                  const urlLower = url.toLowerCase();
                  console.log('Processing URL:', url);

                  if (urlLower.includes('.txt') || urlLower.includes('transcript')) {
                    azureFileUrls.transcript_file = url;
                    console.log('✅ Mapped transcript:', url);
                  } else if (urlLower.includes('agent')) {
                    azureFileUrls.agent_audio_file = url;
                    console.log('✅ Mapped agent audio:', url);
                  } else if (urlLower.includes('employee') || urlLower.includes('emp')) {
                    azureFileUrls.emp_audio_file = url;
                    console.log('✅ Mapped employee audio:', url);
                  }
                }
              });

              console.log('🗺️ Final Azure URLs mapping:', azureFileUrls);
            }

            toast({
              title: "Files Backed Up Successfully",
              description: "Call files have been securely stored and are available for review",
            });

            console.log('Cloud backup successful. File URLs:', uploadedFileUrls);

            // **Save to Database**
            try {
              // Calculate averages
              const speakingRateAvg = speakingRateData.length > 0
                ? speakingRateData.reduce((sum, item) => sum + item.value, 0) / speakingRateData.length
                : 0;

              const energyAvg = energyData.length > 0
                ? energyData.reduce((sum, item) => sum + item.value, 0) / energyData.length
                : 0;

              const pitchAvg = pitchData.length > 0
                ? pitchData.reduce((sum, item) => sum + item.value, 0) / pitchData.length
                : 0;

              const tensionAvg = Array.isArray(tension) && tension.length > 0
                ? tension.reduce((sum, val) => sum + val, 0) / tension.length
                : 0;

              const hnrAvg = Array.isArray(hnr) && hnr.length > 0
                ? hnr.reduce((sum, val) => sum + val, 0) / hnr.length
                : 0;

              const shimmerAvg = Array.isArray(shimmer) && shimmer.length > 0
                ? shimmer.reduce((sum, val) => sum + val, 0) / shimmer.length
                : 0;

              // Use transcript filename as call_id (remove .txt extension)
              let callId = result.files?.transcript?.filename || `call_${Date.now()}`;
              if (callId.endsWith('.txt')) {
                callId = callId.slice(0, -4);
              }
              console.log('📝 Call ID:', callId);

              const callDataForDB = {
                call_id: callId,
                transcript_file: azureFileUrls.transcript_file,
                resolution_status: selectedTicket?.state || 'Unknown',
                ticket_no: selectedTicket?.number || null,
                agent_audio_file: azureFileUrls.agent_audio_file,
                emp_audio_file: azureFileUrls.emp_audio_file,
                call_time_duration: callDuration,
                speaking_rate_avg: Number(speakingRateAvg.toFixed(2)),
                energy_avg: Number(energyAvg.toFixed(2)),
                pitch_avg: Number(pitchAvg.toFixed(2)),
                tension_avg: Number(tensionAvg.toFixed(2)),
                hnr_avg: Number(hnrAvg.toFixed(2)),
                shimmer_avg: Number(shimmerAvg.toFixed(2))
              };

              console.log('💾 Saving to database:', callDataForDB);

              const dbResponse = await fetch(`${import.meta.env.VITE_BACKEND_URL}/api/save_call_data`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
                },
                body: JSON.stringify(callDataForDB)
              });

              if (dbResponse.ok) {
                const dbResult = await dbResponse.json();
                console.log('✅ Database save successful:', dbResult);
                toast({
                  title: "Call Data Saved",
                  description: "Call analytics saved to database successfully",
                });
              } else {
                const errorText = await dbResponse.text();
                console.error('❌ Database save failed:', dbResponse.status, errorText);
              }
            } catch (dbError) {
              console.error('❌ Database save error:', dbError);
            }

          } catch (uploadError) {
            console.error('Cloud backup failed:', uploadError);
            toast({
              title: "Backup Failed",
              description: "Files were downloaded locally but cloud backup failed. Please contact IT support if needed.",
              variant: "destructive",
            });
          }
        }




      } else {
        throw new Error('Failed to generate call files');
      }
    } catch (error) {
      console.error('Error generating call files:', error);
      toast({
        title: "Error",
        description: "Failed to generate call files",
        variant: "destructive",
      });
    }

    // Continue with existing logic...
    setIssueComplexityLoading(true);

    // Calculate resolution time based on call duration
    const callStart = callStartTimestamp || Date.now();
    const callEnd = Date.now();
    const durationMinutes = Math.floor((callEnd - callStart) / (1000 * 60));

    let calculatedResolutionTime = "";
    if (durationMinutes <= 5) {
      calculatedResolutionTime = "Low";
    } else if (durationMinutes <= 10) {
      calculatedResolutionTime = "Medium";
    } else {
      calculatedResolutionTime = "High";
    }

    // Calculate overall risk level
    const agentNegCount = countAgentNegativeEmotions();
    const conversationText = getConversationText();

    let calculatedOverallRisk: 'Low Risk' | 'Medium Risk' | 'High Risk' = 'Low Risk';

    // Risk calculation logic
    if (riskLevel === 'High Risk' || agentNegCount >= 3) {
      calculatedOverallRisk = 'High Risk';
    } else if (riskLevel === 'Medium Risk' || agentNegCount >= 1) {
      calculatedOverallRisk = 'Medium Risk';
    } else {
      calculatedOverallRisk = 'Low Risk';
    }

    // Set the calculated values immediately
    setResolutionTime(calculatedResolutionTime);
    setOverallRiskLevel(calculatedOverallRisk);
    setCallCompleted(true);

    // Continue with existing complexity calculation...
    const complexityPromise = new Promise<string>((resolve) => {
      setTimeout(() => {
        const complexities = ['Low', 'Medium', 'High'];
        const randomComplexity = complexities[Math.floor(Math.random() * complexities.length)];
        resolve(randomComplexity);
      }, Math.random() * 8000 + 2000);
    });

    const timeoutPromise = new Promise<string>((resolve) => {
      setTimeout(() => resolve('Service Unable'), 10000);
    });

    try {
      const calculatedComplexity = await Promise.race([complexityPromise, timeoutPromise]);
      setIssueComplexity(calculatedComplexity);
    } catch (error) {
      setIssueComplexity('Service Unable');
    } finally {
      setIssueComplexityLoading(false);
    }

    // Freeze all data by capturing current state WITH calculated values
    const currentFrozenData = {
      pitchData: [...pitchData],
      energyData: [...energyData],
      speakingRateData: [...speakingRateData],
      transcriptEmotions: [...transcriptEmotions],
      employeeTranscriptEmotions: [...employeeTranscriptEmotions],
      emotion: emotion,
      callDuration: callDuration,
      progressValue: progressValue,
      resolutionTime: calculatedResolutionTime,
      overallRiskLevel: calculatedOverallRisk,
      issueComplexity: '',
    };

    setFrozenData(currentFrozenData);
    setIsCallCompleting(true);
    setFreezeStartTime(Date.now());

    toast({
      title: "Call Completed",
      description: "Calculating final metrics... Data will be frozen for 15 seconds, then reset",
    });

    // After 15 seconds, reset everything
    setTimeout(() => {
      resetEverything();
    }, 15000);
  };

  // Add this helper function for downloading files
  const downloadFile = (fileData: { filename: string; content: string; type: string }) => {
    try {
      // Decode base64 content
      const binaryContent = atob(fileData.content);
      const bytes = new Uint8Array(binaryContent.length);
      for (let i = 0; i < binaryContent.length; i++) {
        bytes[i] = binaryContent.charCodeAt(i);
      }

      // Create blob and download
      const blob = new Blob([bytes], { type: fileData.type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileData.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error downloading file:', fileData.filename, error);
    }
  };


  // Add a reset function to clear all dashboard states when switching tickets
  const resetDashboardState = useCallback(() => {
    // Reset conversation/messages
    setNotes('');
    setCallDuration('00:00:00');
    setElapsedSeconds(0);
    setProgressValue(1);
    setIsMuted(true);
    setIsCallActive(true);
    setCallCompleted(false);
    setRiskLevel('Low Risk');
    setOverallRiskLevel('Low Risk');
    setResolutionTime('');
    setIssueComplexity('');
    setIssueComplexityLoading(false);
    setCallStartTimestamp(null);
    setEmployeeTranscriptEmotions([]);
    clearData(); // from useVoiceAnalysis, resets transcriptEmotions etc.
    setKnowledgeArticles([]);
    setKbError(null);
    setKbLoading(false);
    setTicketSwitchLoading(false);
    setKbArticlesLoading(false);
    // Optionally reset selectedEmployee if you want to clear employee info
    // setSelectedEmployee(null);
    // ...add any other resets as needed...
  }, [clearData]);

  const resetEverything = useCallback(() => {
    // Show loading message
    toast({
      title: "Resetting System",
      description: "Reloading dashboard...",
    });

    // Clear all states first
    setIsCallCompleting(false);
    setFreezeStartTime(null);
    setFrozenData(null);
    setCallCompleted(false);
    setFreezeCountdown(null); // Add this line

    // Stop all recordings and clear timers
    stopRecording();
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    // Clear employee socket and audio streams with safety checks
    if (audioProcessorRef.current) {
      audioProcessorRef.current.disconnect();
      audioProcessorRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
    }

    // Reset all dashboard states
    resetDashboardState();

    // After a brief delay, reload the page
    setTimeout(() => {
      try {
        window.location.reload();
      } catch (error) {
        console.error('Reload failed:', error);
        // Fallback: navigate to current path
        window.location.href = window.location.pathname;
      }
    }, 1500); // Increased delay to 1.5 seconds for better UX

  }, [stopRecording, toast, resetDashboardState]);

  const [overallRiskLevel, setOverallRiskLevel] = useState<'Low Risk' | 'Medium Risk' | 'High Risk'>('Low Risk');

  // Add this helper function after your state declarations
  const getDisplayData = useCallback(() => {
    if (isCallCompleting && frozenData) {
      return {
        pitchData: frozenData.pitchData,
        energyData: frozenData.energyData,
        speakingRateData: frozenData.speakingRateData,
        transcriptEmotions: frozenData.transcriptEmotions,
        employeeTranscriptEmotions: frozenData.employeeTranscriptEmotions,
        emotion: frozenData.emotion,
        callDuration: frozenData.callDuration,
        progressValue: frozenData.progressValue,
        // Use frozen calculated values if available, otherwise use current state
        resolutionTime: frozenData.resolutionTime || resolutionTime,
        overallRiskLevel: frozenData.overallRiskLevel || overallRiskLevel,
        engagement_level: frozenData.engagement_level || engagement_level,

      };
    }
    return {
      pitchData,
      energyData,
      speakingRateData,
      transcriptEmotions,
      employeeTranscriptEmotions,
      emotion,
      callDuration,
      progressValue,
      resolutionTime,
      overallRiskLevel,
      engagement_level
    };
  }, [isCallCompleting, frozenData, pitchData, energyData, speakingRateData, transcriptEmotions, employeeTranscriptEmotions, emotion, callDuration, progressValue, resolutionTime, overallRiskLevel, engagement_level]);

  const displayData = getDisplayData();

  // Utility to extract display name as per requirements
  const getDisplayName = (fullName: string) => {
    const parts = fullName.trim().split(/\s+/);
    if (parts.length === 3) {
      return parts[1]; // middle name
    }
    if (parts.length === 2) {
      return parts[0]; // first name
    }
    return fullName;
  };

  // Fetch user data on mount
  useEffect(() => {
    const fetchUserData = async () => {
      const accounts = msalInstance.getAllAccounts();
      if (accounts.length > 0) {
        const user = accounts[0];
        setUserName(user.name || 'Sai Subhash'); // Agent name (from SSO)
        setUserEmail(user.username || 'sai.subhash@wipro.com'); // Agent email (from SSO)
      } else {
        setUserName('Sai Subhash');
        setUserEmail('sai.subhash@wipro.com');
      }
    };
    fetchUserData();
  }, []);

  // 🔥 REPLACE THE HARDCODED callerProfile WITH DYNAMIC DATA 🔥
  const callerProfile = {
    name: employeeData.name,
    email: employeeData.email,
    employeeId: employeeData.employeeId,
    role: 'Customer',
    location: 'Unknown'
  };

  // Add logout handler for MSAL
  const handleLogout = () => {
    msalInstance.logoutRedirect();
  };



  // Setup Socket.IO connection for employee sentiment
  useEffect(() => {
    // ✅ FIX: Don't gate on accessToken — MSAL token acquisition can fail (AADSTS error)
    // and our backend socket doesn't require authentication.
    const socket = io(SOCKET_URL, {
      path: SOCKET_PATH,
      transports: ['polling', 'websocket'],
      query: { session_id: sessionId }
    });
    setEmployeeSocket(socket);

    socket.on("connect", () => setIsEmployeeSocketConnected(true));
    socket.on("disconnect", () => setIsEmployeeSocketConnected(false));

    // ── Real-time employee speaking indicator ───────────────────────────────
    // The backend emits `employee_speaking` on every PCM chunk (~every 256 ms)
    // using RMS energy — no Whisper wait, sub-100 ms latency.
    socket.on("employee_speaking", (data) => {
      if (isMutedRef.current) return;
      if (data && data.speaking) {
        setIsEmployeeSpeaking(true);
        if (employeeSpeakTimerRef.current) clearTimeout(employeeSpeakTimerRef.current);
        // 1000ms safety net — backend holds speaking=True for 800ms after last voice chunk
        employeeSpeakTimerRef.current = setTimeout(() => setIsEmployeeSpeaking(false), 1000);
      }
    });
    // ────────────────────────────────────────────────────────────────────────

    // Listen for employee emotion results
    socket.on("audio_result", (data) => {
      if (isMutedRef.current) return;
      if (data && data.speaker === "employee") {
        const isSilence = data.emotion === "silence";
        const transcript = (data.transcript || "").trim();

        // Non-silence events with no transcript are skipped entirely.
        // Silence events pass through with text:'' so the Employee Sentiment
        // Analysis graph (TimeAnalysis) keeps its continuity. They will never
        // appear as conversation bubbles because the messages useMemo in
        // Index.tsx filters out entries with empty text.
        if (!isSilence && !transcript) return;

        // NOTE: isEmployeeSpeaking is now driven by the fast `employee_speaking`
        // socket event (RMS-based, sub-100ms) added via a separate listener below.
        // The old audio_result-based timer has been removed.

        setEmployeeTranscriptEmotions((prev) => {
          // Dedup for non-silence: skip if last employee entry has identical text
          if (!isSilence) {
            const lastEmployee = prev.slice().reverse().find(e => e.speaker === "employee");
            if (lastEmployee && lastEmployee.text === transcript) return prev;
          }

          return [
            ...prev,
            {
              emotion: data.emotion || "neutral",
              timestamp: data.timestamp || new Date().toISOString(),
              speaker: "employee" as const,
              text: isSilence ? "" : transcript,
            },
          ];
        });
      }
    });

    return () => {
      socket.disconnect();
      setEmployeeSocket(null);
    };
  }, [sessionId]);

  // Track connection for progress bar logic
  useEffect(() => {
    setIsPort7000Connected(isEmployeeSocketConnected);
  }, [isEmployeeSocketConnected]);

  // Audio capture and streaming for employee sentiment
  useEffect(() => {
    // Only start streaming if call is active and not muted
    if (!isCallActive || isMuted || !isEmployeeSocketConnected) {
      // Stop audio stream if running
      if (audioProcessorRef.current) {
        audioProcessorRef.current.disconnect();
        audioProcessorRef.current = null;
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close();
        audioContextRef.current = null;
      }
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
      }
      return;
    }

    let stopped = false;
    let processor: ScriptProcessorNode | null = null;
    let context: AudioContext | null = null;
    let stream: MediaStream | null = null;

    const startAudio = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioStreamRef.current = stream;
        context = new (window.AudioContext || (window as any).webkitAudioContext)();
        audioContextRef.current = context;
        const source = context.createMediaStreamSource(stream);

        // 16000 Hz, 1 channel, 2048 samples per buffer
        processor = context.createScriptProcessor(4096, 1, 1);
        audioProcessorRef.current = processor;

        const SAMPLE_RATE = 16000;
        const BYTES_PER_SAMPLE = 2;

        // Resample to 16kHz if needed
        processor.onaudioprocess = (e) => {
          if (!employeeSocket || !isEmployeeSocketConnected || stopped) return;
          const input = e.inputBuffer.getChannelData(0);
          // Downsample to 16kHz
          let downsampled;
          if (context!.sampleRate !== SAMPLE_RATE) {
            const factor = context!.sampleRate / SAMPLE_RATE;
            downsampled = new Float32Array(Math.floor(input.length / factor));
            for (let i = 0; i < downsampled.length; i++) {
              downsampled[i] = input[Math.floor(i * factor)];
            }
          } else {
            downsampled = input;
          }
          // Convert to Int16 PCM
          const pcm = new Int16Array(downsampled.length);
          for (let i = 0; i < downsampled.length; i++) {
            let s = Math.max(-1, Math.min(1, downsampled[i]));
            pcm[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
          }
          // Send as ArrayBuffer (not Buffer)
          // employeeSocket.emit("audio_chunk", pcm.buffer); // This would duplicate audio from renderer.js
        };

        source.connect(processor);
        processor.connect(context.destination);
      } catch (err) {
        console.error("Microphone error:", err);
      }
    };

    startAudio();

    return () => {
      stopped = true;
      if (processor) processor.disconnect();
      if (context && context.state !== 'closed') context.close(); // ✅ Added safety check
      if (stream) stream.getTracks().forEach((track) => track.stop());
      audioProcessorRef.current = null;
      audioContextRef.current = null;
      audioStreamRef.current = null;
    };
  }, [isCallActive, isMuted, isEmployeeSocketConnected, employeeSocket]);

  // Progress bar logic: only increment if both ports are connected and call is unmuted/active
  useEffect(() => {
    let interval: number | undefined;
    if (
      isCallActive &&
      !isMuted &&
      isConnected && // port 5000
      isPort7000Connected // port 7000
    ) {
      interval = window.setInterval(() => {
        setElapsedSeconds((prev) => {
          if (prev >= 420) return 420;
          return prev + 1;
        });
      }, 1000);
    }
    return () => {
      if (interval) window.clearInterval(interval);
    };
  }, [isCallActive, isMuted, isConnected, isPort7000Connected]);

  // Update progressValue based on elapsedSeconds
  useEffect(() => {
    // 1% at start, 100% at 420 seconds (7 min)
    const progress = Math.min(1 + (elapsedSeconds / 420) * 99, 100);
    setProgressValue(progress);
  }, [elapsedSeconds]);

  // Reset progress if call is ended or muted
  useEffect(() => {
    if (!isCallActive || isMuted) {
      setElapsedSeconds((prev) => prev); // Pause, do not reset
    }
  }, [isCallActive, isMuted]);

  // Calculate Escalation Risk based on agent and employee/customer sentiments
  // [COMMENTED OUT — escalation risk disabled]
  /*
  useEffect(() => {
    // Rolling window: last 5 segments (approx 1-2 minutes)
    const windowSize = 5;

    // Helper to get last N emotions for a speaker
    const getLastEmotions = (arr: any[], speaker: string) =>
      arr.filter(e => e.speaker === speaker).slice(-windowSize).map(e => (e.emotion || '').toLowerCase());

    const agentEmotions = getLastEmotions(transcriptEmotions, 'agent');
    const employeeEmotions = getLastEmotions(
      (Array.isArray(employeeTranscriptEmotions) ? employeeTranscriptEmotions : []),
      'employee'
    );

    // Count positives and negatives
    const positiveList = [
      "admiration", "amusement", "approval", "caring", "desire", "excitement", "gratitude", "joy", "love", "optimism", "pride", "relief", "happy", "satisfied", "pleased"
    ];
    const negativeList = [
      "anger", "annoyance", "confusion", "disappointment", "disapproval", "disgust", "embarrassment", "fear", "grief", "nervousness", "remorse", "sadness", "frustrated", "annoyed"
    ];

    const agentNeg = agentEmotions.filter(e => negativeList.includes(e)).length;
    const agentPos = agentEmotions.filter(e => positiveList.includes(e)).length;
    const employeeNeg = employeeEmotions.filter(e => negativeList.includes(e)).length;
    const employeePos = employeeEmotions.filter(e => positiveList.includes(e)).length;

    // Trend: check if employee sentiment is getting worse (last 3)
    const employeeTrend = employeeEmotions.slice(-3);
    const trendWorse = employeeTrend.length === 3 &&
      negativeList.includes(employeeTrend[2]) &&
      (employeeTrend[0] === "positive" || employeeTrend[0] === "neutral") &&
      (employeeTrend[1] === "neutral" || negativeList.includes(employeeTrend[1]));

    // Heuristic mapping
    let newRisk: 'Low Risk' | 'Medium Risk' | 'High Risk' = 'Low Risk';

    if (
      (employeeNeg >= 2 && employeePos === 0 && agentPos === 0) ||
      (agentNeg + employeeNeg >= 3 && agentPos === 0 && employeePos === 0)
    ) {
      newRisk = 'Medium Risk';
    }
    if (
      (employeeNeg >= 3 && agentNeg >= 1) ||
      (employeeNeg >= 2 && agentEmotions.every(e => e === "neutral")) ||
      trendWorse
    ) {
      newRisk = 'High Risk';
    }
    if (
      agentNeg === 0 && employeeNeg === 0 &&
      (agentPos > 0 || employeePos > 0)
    ) {
      newRisk = 'Low Risk';
    }

    setRiskLevel(newRisk);
  }, [transcriptEmotions, employeeTranscriptEmotions]);
  */

  // Compute customerTone from latest employee emotion (from port 7000)
  const customerTone = useMemo(() => {
    if (!employeeTranscriptEmotions || employeeTranscriptEmotions.length === 0) return "Neutral";
    // Take the last employee emotion
    const last = employeeTranscriptEmotions.filter(e => e.speaker === "employee").slice(-1)[0];
    if (!last) return "Neutral";
    // Map go_emotions to positive/negative/neutral
    const positive = [
      "admiration", "amusement", "approval", "caring", "desire", "excitement", "gratitude", "joy", "love", "optimism", "pride", "relief", "happy", "satisfied", "pleased"
    ];
    const negative = [
      "anger", "annoyance", "confusion", "disappointment", "disapproval", "disgust", "embarrassment", "fear", "grief", "nervousness", "remorse", "sadness", "frustrated", "annoyed"
    ];
    const e = (last.emotion || "").toLowerCase();
    if (positive.includes(e)) return "Positive";
    if (negative.includes(e)) return "Negative";
    return "Neutral";
  }, [employeeTranscriptEmotions]);

  // Track call start time when call becomes active
  useEffect(() => {
    if (isCallActive && callStartTimestamp === null) {
      setCallStartTimestamp(Date.now());
    }
    // Reset callStartTimestamp if call is reset
    if (!isCallActive && callStartTimestamp !== null) {
      // do not reset here, only set on new call
    }
  }, [isCallActive, callStartTimestamp]);

  // Helper to combine agent and employee conversation for severity prediction
  const getConversationText = () => {
    // Combine transcriptEmotions (agent) and employeeTranscriptEmotions (employee)
    const agentLines = transcriptEmotions
      .filter(e => e.speaker === "agent" && e.text && e.text.trim() !== "")
      .map(e => `Agent: ${e.text}`);
    const employeeLines = (employeeTranscriptEmotions || [])
      .filter(e => e.speaker === "employee" && e.text && e.text.trim() !== "")
      .map(e => `Employee: ${e.text}`);
    // Interleave by timestamp order if possible, else just concatenate
    const allLines = [...agentLines, ...employeeLines].sort((a, b) => {
      // Try to sort by timestamp if available
      const getTime = (line: string) => {
        // Extract timestamp from original objects if needed
        // Not strictly necessary, as order is usually fine
        return 0;
      };
      return getTime(a) - getTime(b);
    });
    return allLines.join('\n');
  };


  // Update handleEmployeeSelect to set the ref
  const handleEmployeeSelect = async (employee: {
    email: string;
    employee_number: string;
    name: string;
    nexthink_device?: string;
  }) => {
    setEmployeeLoading(true);
    const empData = {
      name: employee.name,
      email: employee.email,
      employeeId: employee.employee_number,
      nexthinkDevice: employee.nexthink_device || ''
    };
    setEmployeeData(empData);
    lastSelectedEmployeeRef.current = empData;
    setSelectedEmployee(employee);
    await fetchTicketsForEmployee(employee.email);
    setEmployeeLoading(false);
  };

  // Fetch tickets for selected employee
  const fetchTicketsForEmployee = async (email: string) => {
    setTicketsLoading(true);
    setTicketsError(null);
    try {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL}/api/pending-tickets?email=${encodeURIComponent(email)}`, {
        headers: {
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
        }
      });
      if (response.ok) {
        const data = await response.json();
        // Use the backend ticket structure directly
        const mappedTickets: PendingTicket[] = (Array.isArray(data) ? data : []);
        setPendingTickets(mappedTickets);
        // Do NOT auto-select any ticket
        setSelectedTicket(null);
      } else {
        const errorData = await response.json();
        setTicketsError(errorData.error || 'Failed to fetch tickets');
        setPendingTickets([]);
        setSelectedTicket(null);
      }
    } catch (error: any) {
      setTicketsError(error.message || 'Network error');
      setPendingTickets([]);
      setSelectedTicket(null);
    } finally {
      setTicketsLoading(false);
    }
  };

  // Add state for overall risk level

  const [callCompleted, setCallCompleted] = useState(false);

  // Computed risk level that both AgentHeader and RiskPanel should use
  const currentRiskLevel = callCompleted ? overallRiskLevel : riskLevel;

  // Utility: Count negative agent emotions
  const countAgentNegativeEmotions = () => {
    const negativeList = [
      "anger", "annoyance", "confusion", "disappointment", "disapproval", "disgust", "embarrassment", "fear", "grief", "nervousness", "remorse", "sadness", "frustrated", "annoyed"
    ];
    return transcriptEmotions.filter(
      e => e.speaker === "agent" && negativeList.includes((e.emotion || '').toLowerCase())
    ).length;
  };

  // New state to manage ticket switching
  const [switchingTicket, setSwitchingTicket] = useState(false);
  const [ticketSwitchLoading, setTicketSwitchLoading] = useState(false);
  const [kbArticlesLoading, setKbArticlesLoading] = useState(false);



  // Handler for selecting a ticket and resetting dashboard state
  const handleTicketSelect = useCallback(
    async (ticket: PendingTicket | null) => {
      if (ticket && ticket.number !== selectedTicket?.number) {
        setTicketSwitchLoading(true);
        setSwitchingTicket(true);
        resetDashboardState();
        setSelectedTicket(ticket);

        // If it's a Live Transfer, update employee info and mode
        if (ticket.category === 'Live Transfer') {
          const req = findLiveRequestForTicket(ticket);
          if (req) {
            const empName = getCleanEmployeeName(req.employeeName, req.employeeEmail, employeeData.name || 'sai m');
            const empEmail = getCleanEmployeeEmail(req.employeeEmail, req.employeeName, employeeData.email || 'sai.m@LWPCOE.com');

            setEmployeeData({
              name: empName,
              email: empEmail,
              employeeId: (req as any).employeeId || empName,
              nexthinkDevice: ''
            });
            if (req.status === 'accepted' && !req.isVoice && req.type !== 'voice') {
              setDashboardMode('CQA');
            }
          }
        }

        // Keep left column open so tickets and employee info remain visible
        setLeftCollapsed(false);
        await new Promise(resolve => setTimeout(resolve, 400));
        setTicketSwitchLoading(false);
        setSwitchingTicket(false);
      } else if (!ticket) {
        setSelectedTicket(null);
      }
    },
    [resetDashboardState, selectedTicket, requests]
  );

  // ── Helper to fire escalation API ────────────────────────────────────
  const fireEscalation = useCallback((reason: string, riskLevelOverride?: string, isSilentUpdate?: boolean) => {
    const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5989';
    const conversationSnippet = [
      ...transcriptEmotions.filter(e => e.text).slice(-3).map(e => `Agent: ${e.text}`),
      ...employeeTranscriptEmotions.filter(e => e.text).slice(-3).map(e => `Employee: ${e.text}`),
    ].join(' | ');

    const conversationMessages = [
      ...(transcriptEmotions || []).filter(e => e.text && e.text.trim() !== '').map(e => ({
        sender: 'Agent',
        text: e.text,
        timestamp: e.timestamp,
        emotion: e.emotion
      })),
      ...(employeeTranscriptEmotions || []).filter(e => e.text && e.text.trim() !== '').map(e => ({
        sender: 'Employee',
        text: e.text,
        timestamp: e.timestamp,
        emotion: e.emotion
      }))
    ].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

    // Helper: add conference participant once we have a valid conversationId
    const addConferenceParticipant = (conversationId: string) => {
      const genesysToken = localStorage.getItem('genesys_token');
      if (!genesysToken) {
        console.warn('[Escalation] No Genesys token — cannot add conference participant');
        return;
      }
      const SUPERVISOR_NUMBER = '+12143960421';
      const envDomain = import.meta.env.VITE_GENESYS_ENVIRONMENT || 'aps1.pure.cloud';

      import('purecloud-platform-client-v2').then(async ({ default: platformClient }) => {
        const client = platformClient.ApiClient.instance;
        client.setEnvironment(envDomain);
        client.setAccessToken(genesysToken);
        const conversationsApi = new platformClient.ConversationsApi();
        console.log('[Escalation] Adding conference participant to conversationId:', conversationId);

        let succeeded = false;

        // ── Approach 1: Add participant directly (correct body structure) ──
        try {
          console.log('[Escalation] Trying postConversationsCallParticipants with wrapper...');
          await (conversationsApi as any).postConversationsCallParticipants(conversationId, {
            participants: [
              {
                address: SUPERVISOR_NUMBER,
              }
            ]
          });
          succeeded = true;
          console.log('[Escalation] ✅ postConversationsCallParticipants succeeded');
        } catch (err1: any) {
          const errText = err1?.response?.text || err1?.message || JSON.stringify(err1);
          console.warn('[Escalation] postConversationsCallParticipants failed:', errText);
        }

        // ── Approach 2: Consult transfer fallback if Approach 1 failed ──
        if (!succeeded) {
          try {
            console.log('[Escalation] Falling back to consult transfer method...');
            // Get current user to find our exact participant ID
            const usersApi = new platformClient.UsersApi();
            const me: any = await usersApi.getUsersMe();
            const myUserId = me?.id;

            const convData: any = await conversationsApi.getConversationsCall(conversationId);
            const allParticipants = convData?.participants || [];
            console.log('[Escalation] Participants:', allParticipants.map((p: any) => ({
              id: p.id, purpose: p.purpose, userId: p.user?.id, state: p.calls?.[0]?.state
            })));

            // Match by user ID first, then connected agent, then any agent
            const agentParticipant =
              allParticipants.find((p: any) => myUserId && p.user?.id === myUserId) ||
              allParticipants.find((p: any) =>
                (p.purpose === 'agent' || p.purpose === 'user') &&
                (p.calls?.[0]?.state === 'connected' || p.state === 'connected')
              ) ||
              allParticipants.find((p: any) => p.purpose === 'agent' || p.purpose === 'user');

            if (!agentParticipant?.id) throw new Error('No agent participant found in conversation');

            // Consult transfer — uppercase enums required by Genesys Cloud API
            await (conversationsApi as any).postConversationsCallParticipantConsult(
              conversationId, agentParticipant.id,
              {
                speakTo: 'DESTINATION',
                destination: { address: SUPERVISOR_NUMBER, type: 'EXTERNAL' },
              }
            );
            console.log('[Escalation] ✅ Consult initiated to supervisor');

            // Merge to conference after brief delay
            await new Promise(resolve => setTimeout(resolve, 1500));
            try {
              await (conversationsApi as any).patchConversationsCallParticipantConsult(
                conversationId, agentParticipant.id,
                { action: 'conference' }
              );
              console.log('[Escalation] ✅ Merged to conference');
            } catch (patchErr: any) {
              console.warn('[Escalation] Conference merge deferred (supervisor still ringing):', patchErr?.message);
            }
            succeeded = true;
          } catch (err2: any) {
            const errMsg = err2?.response?.text || err2?.message || String(err2);
            console.error('[Escalation] ❌ All conference methods failed:', err2?.status, errMsg);
          }
        }

        if (succeeded) {
          toast({
            title: '📞 Conference Added',
            description: 'Supervisor (+1 214-396-0421) has been added to the conference call.',
            duration: 4000,
          });
        }
      }).catch((err: any) => {
        console.error('[Escalation] Failed to import platform client for conference:', err);
      });
    };

    // Helper: fetch the active conversation ID from Genesys REST API as fallback
    const fetchAndAddConference = () => {
      const genesysToken = localStorage.getItem('genesys_token');
      if (!genesysToken) {
        console.warn('[Escalation] No Genesys token — cannot look up active conversation');
        return;
      }
      import('purecloud-platform-client-v2').then(({ default: platformClient }) => {
        const client = platformClient.ApiClient.instance;
        const envDomain = import.meta.env.VITE_GENESYS_ENVIRONMENT || 'aps1.pure.cloud';
        client.setEnvironment(envDomain);
        client.setAccessToken(genesysToken);
        const conversationsApi = new platformClient.ConversationsApi();
        // Get active calls for current user
        conversationsApi.getConversationsCalls()
          .then((data: any) => {
            const calls = data?.entities || [];
            console.log('[Escalation] Active Genesys calls found:', calls.length, calls.map((c: any) => c.id));
            // Pick the first connected call
            const activeCall = calls.find((c: any) => c.id);
            if (activeCall?.id) {
              setActiveConversationId(activeCall.id); // save for future use
              addConferenceParticipant(activeCall.id);
            } else {
              console.warn('[Escalation] No active Genesys call found to add conference participant');
            }
          })
          .catch((err: any) => {
            console.error('[Escalation] Failed to fetch active conversations:', err);
          });
      }).catch((err: any) => {
        console.error('[Escalation] Failed to import platform client for lookup:', err);
      });
    };

    fetch(`${backendUrl}/api/trigger-escalation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        agent_name: userName,
        agent_email: userEmail,
        ticket_id: selectedTicket?.number || 'N/A',
        employee_name: employeeData.name,
        employee_email: employeeData.email,
        risk_level: riskLevelOverride || riskLevel,
        conversation_snippet: `[${reason}] ${conversationSnippet}`,
        conversation_messages: conversationMessages,
        timestamp: new Date().toISOString(),
      }),
    })
      .then(r => r.json())
      .then(data => {
        if (data.success) {
          if (!data.updated) {
            setEscalationCount(prev => prev + 1);
          }
          if (!isSilentUpdate) {
            toast({
              title: '⚠️ Escalation Triggered',
              description: `${reason}. Manager (ravula.reddy3@lwpcoe.com) has been notified.`,
            });
            // ── Add conference participant +12143960421 to the active Genesys call ──
            console.log('[Escalation] activeConversationId at conference time:', activeConversationId);
            if (activeConversationId) {
              addConferenceParticipant(activeConversationId);
            } else {
              // Fallback: look up via REST API
              console.warn('[Escalation] conversationId not captured yet — falling back to REST lookup');
              fetchAndAddConference();
            }
          }
        }
      })
      .catch(err => console.error('[Escalation] Auto-trigger error:', err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, selectedTicket, userName, userEmail, employeeData, riskLevel, transcriptEmotions, employeeTranscriptEmotions, activeConversationId]);




  // ── Trigger 1: Auto-escalate when risk level hits High Risk ──────────
  useEffect(() => {
    const triggerKey = `risk_${sessionId}_${selectedTicket?.number || 'no-ticket'}`;
    if (
      riskLevel === 'High Risk' &&
      !isMuted &&
      isCallActive &&
      !escalationTriggeredRef.current.has(triggerKey)
    ) {
      escalationTriggeredRef.current.add(triggerKey);
      fireEscalation('High Risk level detected', 'High Risk');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [riskLevel]);

  // ── Trigger 2: Auto-escalate when 2+ negative emotions detected ───────
  // Kept in sync with TimeAnalysis.tsx emotionToValue() and emotionUtils.ts goEmotionsToSentiment()
  const NEGATIVE_EMOTIONS = new Set([
    // go_emotions canonical negative labels:
    'anger', 'annoyance', 'confusion', 'disappointment', 'disapproval', 'disgust',
    'embarrassment', 'fear', 'grief', 'nervousness', 'remorse', 'sadness',
    // colloquial / alias forms also used by some backend paths:
    'angry', 'frustrated', 'frustration', 'sad', 'anxious', 'anxiety',
    'negative', 'distressed', 'annoyed',
  ]);

  useEffect(() => {
    if (isMuted || !isCallActive) return;

    // Count consecutive or recent negative emotions across both speakers
    const recentAll = [
      ...transcriptEmotions.map(e => ({ ...e, from: 'agent' })),
      ...employeeTranscriptEmotions.map(e => ({ ...e, from: 'employee' })),
    ]
      .filter(e => e.text && NEGATIVE_EMOTIONS.has(e.emotion?.toLowerCase()))
      .slice(-5); // last 5 negative entries

    if (recentAll.length >= 2) {
      const triggerKey = `neg_${sessionId}_${selectedTicket?.number || 'no-ticket'}`;
      if (!escalationTriggeredRef.current.has(triggerKey)) {
        escalationTriggeredRef.current.add(triggerKey);
        fireEscalation(`${recentAll.length} negative emotions detected (${recentAll.map(e => e.emotion).join(', ')})`, riskLevel);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcriptEmotions, employeeTranscriptEmotions]);

  // ── Sync transcript updates to the backend if escalation is already active ──
  useEffect(() => {
    if (!isCallActive || isMuted) return;

    const ticketNo = selectedTicket?.number || 'no-ticket';
    const hasTriggered = Array.from(escalationTriggeredRef.current).some(key =>
      key.includes(ticketNo)
    );

    if (hasTriggered) {
      fireEscalation('Real-time transcript update', riskLevel, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcriptEmotions, employeeTranscriptEmotions]);

  return (
    <div className="fixed inset-0 w-full h-full overflow-hidden bg-[#0d1117]">
      <CommonHeader
        agentName={userName}
        agentEmail={userEmail}
        ticketId={selectedTicket?.number || "No Ticket Selected"}
        riskLevel={currentRiskLevel}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
        onLogout={handleLogout}
        onEndConversation={handleEndCqaConversation}
        onOpenChatQualityAnalysis={() => {
          setSelectedAuditRequestId(null);
          setShowCqaAuditModal(true);
        }}
        cqaAuditCount={cqaAuditCount}
        teamsGraphConnected={teamsGraphStatus.authenticated}
        teamsGraphEmail={teamsGraphStatus.agentEmail}
        onConnectTeamsGraph={handleConnectTeamsGraph}
        onStopRecording={() => {
          if (!isMuted) { handleToggleMute(); }
          stopRecording();
        }}
        freezeCountdown={freezeCountdown}
        nexthinkDevice={employeeData.nexthinkDevice}
        onDeviceAnalyticsClick={() => setCurrentDashboard(1)}
        genesysUserId={genesysUserId}
        genesysReady={genesysReady}
        queueStatus={queueStatus}
        onQueueStatusChange={setQueueStatus}
        escalationCount={escalationCount}
        sessionId={sessionId}
        dashboardMode={dashboardMode}
        onDashboardModeChange={setDashboardMode}
      />

      {/* --- Incoming Call / Live Transfer Capsule (Image 3 Layout) --- */}
      {pendingRequest && (() => {
        const isTeams = pendingRequest.channel === 'Microsoft Teams' || (pendingRequest.employeeEmail && pendingRequest.employeeEmail.toLowerCase().includes('sa20608882'));
        const ticketNumber = pendingRequest.ticketId || `INC${String(pendingRequest.id).padStart(7, '0')}`;
        const empId = (pendingRequest as any).employeeId ||
          (pendingRequest.employeeEmail ? pendingRequest.employeeEmail.split('@')[0] : '') ||
          pendingRequest.employeeName ||
          (isTeams ? 'SA20608882' : 'EMP10042');

        const handleAccept = async () => {
          ensureTeamsGraphOnAction();
          await acceptRequest(pendingRequest.id);
          const empName = getCleanEmployeeName(pendingRequest.employeeName, pendingRequest.employeeEmail, employeeData.name || 'sai m');
          const empEmail = getCleanEmployeeEmail(pendingRequest.employeeEmail, pendingRequest.employeeName, employeeData.email || 'sai.m@LWPCOE.com');

          setEmployeeData({
            name: empName,
            email: empEmail,
            employeeId: empId,
            nexthinkDevice: ''
          });
          setSelectedTicket({
            category: 'Live Transfer',
            number: ticketNumber,
            opened_at: new Date().toISOString(),
            priority: '1 - Critical',
            short_description: getActualIssue(pendingRequest),
            state: 'Accepted',
            urgency: '1 - High',
            ...pendingRequest
          });
          setLeftCollapsed(false);
          const isVoice = Boolean((pendingRequest as any).isVoice || (pendingRequest as any).type === 'voice');
          if (isVoice) {
            setIsCallActive(true);
            if (isMuted) {
              handleToggleMute();
            }
          } else {
            // Text transfer: redirect in-place to Image 2 (CQA mode)
            setDashboardMode('CQA');
          }
        };

        return (
          <div style={{
            position: 'absolute', top: '7px', left: '50%', transform: 'translateX(-50%)',
            zIndex: 99999, background: '#111827', border: '1px solid rgba(255, 255, 255, 0.16)',
            borderRadius: '9999px', padding: '6px 20px 6px 12px', display: 'flex',
            alignItems: 'center', gap: '14px', boxShadow: '0 16px 40px rgba(0, 0, 0, 0.7), 0 0 24px rgba(59, 130, 246, 0.25)',
            color: 'white', animation: 'slideDown 0.3s cubic-bezier(0.16, 1, 0.3, 1)'
          }}>
            {/* Gray avatar circle with user icon */}
            <div className="w-10 h-10 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center flex-shrink-0 shadow-inner">
              <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
                <path fillRule="evenodd" d="M7.5 6a4.5 4.5 0 119 0 4.5 4.5 0 01-9 0zM3.751 20.105a8.25 8.25 0 0116.498 0 .75.75 0 01-.437.695A18.683 18.683 0 0112 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 01-.437-.695z" clipRule="evenodd" />
              </svg>
            </div>

            {/* Middle: Ticket Number & Employee ID ONLY */}
            <div className="flex flex-col justify-center min-w-[200px] pr-2 select-none">
              <div className="flex items-center gap-2 text-white text-[14px] font-bold tracking-tight leading-tight">
                <span>Ticket Number : <span className="font-mono text-blue-400 font-bold">{ticketNumber}</span></span>
                {pendingTransfersCount > 1 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/25 text-blue-300 border border-blue-400/30">
                    +{pendingTransfersCount - 1} in queue
                  </span>
                )}
              </div>
              <div className="text-slate-300 text-xs font-semibold mt-0.5 leading-tight">
                Employee id: <span className="text-white font-medium">{empId}</span>
              </div>
            </div>

            {/* Right: Round Decline & Accept buttons (Solid, Constant, No blinking) */}
            <div className="flex items-center gap-2.5 ml-2">
              {/* Decline Button: Red round circle with phone hangup icon */}
              <button
                onClick={() => rejectRequest(pendingRequest.id)}
                className="w-10 h-10 rounded-full bg-[#ef4444] hover:bg-[#dc2626] active:scale-95 text-white flex items-center justify-center transition-all duration-200 shadow-md cursor-pointer"
                title="Decline Call"
              >
                <svg className="w-5 h-5 text-white transform rotate-[135deg]" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56a.977.977 0 00-1.01.24l-1.57 1.97c-2.83-1.35-5.43-3.9-6.63-6.82l1.97-1.51a.99.99 0 00.27-1.02A11.36 11.36 0 019 4.14c0-.56-.45-1-1-1H4.5c-.55 0-1 .45-1 1 0 9.39 7.61 17 17 17 .55 0 1-.45 1-1v-3.76c0-.55-.45-1-.99-1z" />
                </svg>
              </button>

              {/* Accept Button: Green round circle with phone icon (Solid, Constant, NO blinking) */}
              <button
                onClick={handleAccept}
                className="w-10 h-10 rounded-full bg-[#22c55e] hover:bg-[#16a34a] active:scale-95 text-white flex items-center justify-center transition-all duration-200 shadow-md cursor-pointer"
                title="Accept Call"
              >
                <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56a.977.977 0 00-1.01.24l-1.57 1.97c-2.83-1.35-5.43-3.9-6.63-6.82l1.97-1.51a.99.99 0 00.27-1.02A11.36 11.36 0 019 4.14c0-.56-.45-1-1-1H4.5c-.55 0-1 .45-1 1 0 9.39 7.61 17 17 17 .55 0 1-.45 1-1v-3.76c0-.55-.45-1-.99-1z" />
                </svg>
              </button>
            </div>
          </div>
        );
      })()}

      {!pendingRequest && isBusyInLiveSession && pendingTransfersCount > 0 && (
        <div
          style={{
            position: 'absolute',
            top: '12px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 99998,
            background: 'rgba(15, 23, 42, 0.94)',
            border: '1px solid rgba(59, 130, 246, 0.45)',
            borderRadius: '9999px',
            padding: '6px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
            color: '#e2e8f0'
          }}
        >
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-xs font-semibold">
            {pendingTransfersCount} incoming {pendingTransfersCount === 1 ? 'call' : 'calls'} queued on right panel
          </span>
        </div>
      )}

      <div className="pt-16" style={{ height: 'calc(100vh - 20px)', width: '100%', overflow: 'hidden' }}>
        <div style={{
          display: 'flex', width: '200%', height: '100%',
          transform: `translateX(-${currentDashboard * 50}%)`,
          transition: 'transform 0.6s ease-in-out'
        }}>
          {/* PAGE 1 */}
          <div style={{ width: '50%', height: '100%', position: 'relative', flexShrink: 0, overflow: 'hidden' }}>
            <DashboardLayout isMuted={isMuted}>
              {!leftCollapsed && (
                <LeftColumn
                  agentProfile={{
                    name: employeeData.name || "",
                    email: employeeData.email || "",
                    employeeId: employeeData.employeeId || "",
                    role: 'Customer',
                    location: 'Unknown'
                  }}
                  progressSteps={progressSteps}
                  sentimentScore={75}
                  previousCalls={previousCalls}
                  pendingTickets={displayTickets}
                  notes={notes}
                  onToggleStep={handleToggleStep}
                  onSaveNotes={handleSaveNotes}
                  ticketsLoading={ticketsLoading}
                  ticketsError={ticketsError}
                  onSelectTicket={handleTicketSelect}
                  selectedTicketId={selectedTicket?.number}
                  onSelectKbArticles={handleSelectKbArticles}
                  employeeLoading={employeeLoading}
                  employeeError={employeeError}
                  onEmployeeSelect={handleEmployeeSelect}
                  // Remove all Risk Panel related props
                  onCollapse={handleCollapseLeft}
                  userEmail={employeeData.email} // Pass the email from employeeData
                  onRefreshTickets={() => fetchTicketsForEmployee(employeeData.email)} // Refresh callback
                  onOpenDialer={() => setShowDialer(true)}
                  onAcceptTransfer={async (id: number) => {
                    ensureTeamsGraphOnAction();
                    await acceptRequest(id);
                    const req = requests.find(r => r.id === id);
                    if (req) {
                      const empName = getCleanEmployeeName(req.employeeName, req.employeeEmail, employeeData.name || 'sai m');
                      const empEmail = getCleanEmployeeEmail(req.employeeEmail, req.employeeName, employeeData.email || 'sai.m@LWPCOE.com');
                      const empId = (req as any).employeeId || empName;
                      const ticketNum = req.ticketId || `INC${String(req.id).padStart(7, '0')}`;

                      setEmployeeData({
                        name: empName,
                        email: empEmail,
                        employeeId: empId,
                        nexthinkDevice: ''
                      });
                      setSelectedTicket({
                        category: 'Live Transfer',
                        number: ticketNum,
                        opened_at: new Date().toISOString(),
                        priority: '1 - Critical',
                        short_description: getActualIssue(req),
                        state: 'Accepted',
                        urgency: '1 - High',
                        ...req
                      });
                      setLeftCollapsed(false);
                      if (!req.isVoice && req.type !== 'voice') {
                        setDashboardMode('CQA');
                      }
                    }
                  }}
                  onRejectTransfer={rejectRequest}
                />
              )}

              <MiddleColumn
                pitchData={displayData.pitchData}
                energyData={displayData.energyData}
                speakingRateData={displayData.speakingRateData}
                emotion={displayData.emotion}
                engagement_level={displayData.engagement_level}
                hnr={hnr}
                shimmer={shimmer}
                tension={tension}
                transcriptEmotions={
                  selectedTicket?.category === 'Live Transfer'
                    ? (() => {
                      const parsedId = parseInt(selectedTicket?.number?.replace('INC', '') || '0', 10);
                      const currentLiveRequest = requests.find(r => r.id === (parsedId >= 10000 ? parsedId - 10000 : parsedId));
                      return ((currentLiveRequest?.messages?.filter(m => m.role === 'agent')?.length || 0) > 0 || chatEmotions.agent.length > 0
                        ? [
                          ...(currentLiveRequest?.messages?.filter(m => m.role === 'agent').map(m => {
                            const lower = (m.text || m.content || '').toLowerCase();
                            const posWords = ['good', 'great', 'excellent', 'happy', 'thanks', 'thank', 'awesome', 'perfect', 'working', 'fixed', 'resolved', 'appreciate', 'love', 'nice', 'best', 'help', 'appreciate', 'works', 'yes', 'correct', 'right', 'better'];
                            const negWords = ['bad', 'terrible', 'awful', 'sad', 'angry', 'error', 'failed', 'issue', 'broken', 'wrong', 'not working', 'fail', 'worst', 'problem', 'stuck', 'connection', 'expired', 'cannot', "can't", 'unable', 'slow', 'crash', 'crashing', 'down', 'offline', 'disconnect', 'disconnected', 'missing', 'denied', 'blocked', 'not responding'];
                            let pos = 0; let neg = 0;
                            posWords.forEach(w => { if (lower.includes(w)) pos++; });
                            negWords.forEach(w => { if (lower.includes(w)) neg++; });
                            let emotion = 'neutral';
                            if (pos > neg) emotion = 'positive';
                            else if (neg > pos) emotion = 'negative';
                            else {
                              const val = (m.text || m.content || '').length % 3;
                              if (val === 0) emotion = 'positive';
                              else if (val === 1) emotion = 'negative';
                              else emotion = 'neutral';
                            }
                            return {
                              emotion,
                              timestamp: m.createdAt ? new Date(m.createdAt).toISOString().slice(11, 19) : new Date().toISOString().slice(11, 19),
                              speaker: 'agent',
                              text: m.text || m.content || ''
                            };
                          }) || []),
                          ...chatEmotions.agent
                        ]
                        : [{
                          emotion: "neutral",
                          timestamp: new Date().toISOString().slice(11, 19),
                          speaker: "agent",
                          text: "Waiting for the Agent..."
                        }]);
                    })()
                    : (displayData.transcriptEmotions.length === 0
                      ? [{
                        emotion: "neutral",
                        timestamp: new Date().toISOString().slice(11, 19),
                        speaker: "agent",
                        text: "Waiting for the Agent..."
                      }]
                      : displayData.transcriptEmotions)
                }
                suggestions={[]}
                onCopySuggestion={handleCopySuggestion}
                pendingTickets={ticketInfoList}
                selectedTicket={selectedTicketInfo}
                employeeTranscriptEmotions={
                  selectedTicket?.category === 'Live Transfer'
                    ? (() => {
                      const parsedId = parseInt(selectedTicket?.number?.replace('INC', '') || '0', 10);
                      const currentLiveRequest = requests.find(r => r.id === (parsedId >= 10000 ? parsedId - 10000 : parsedId));
                      return ((currentLiveRequest?.messages?.filter(m => m.role === 'employee')?.length || 0) > 0 || chatEmotions.employee.length > 0
                        ? [
                          ...(currentLiveRequest?.messages?.filter(m => m.role === 'employee').map(m => {
                            const lower = (m.text || m.content || '').toLowerCase();
                            const posWords = ['good', 'great', 'excellent', 'happy', 'thanks', 'thank', 'awesome', 'perfect', 'working', 'fixed', 'resolved', 'appreciate', 'love', 'nice', 'best', 'help', 'appreciate', 'works', 'yes', 'correct', 'right', 'better'];
                            const negWords = ['bad', 'terrible', 'awful', 'sad', 'angry', 'error', 'failed', 'issue', 'broken', 'wrong', 'not working', 'fail', 'worst', 'problem', 'stuck', 'connection', 'expired', 'cannot', "can't", 'unable', 'slow', 'crash', 'crashing', 'down', 'offline', 'disconnect', 'disconnected', 'missing', 'denied', 'blocked', 'not responding'];
                            let pos = 0; let neg = 0;
                            posWords.forEach(w => { if (lower.includes(w)) pos++; });
                            negWords.forEach(w => { if (lower.includes(w)) neg++; });
                            let emotion = 'neutral';
                            if (pos > neg) emotion = 'positive';
                            else if (neg > pos) emotion = 'negative';
                            else {
                              const val = (m.text || m.content || '').length % 3;
                              if (val === 0) emotion = 'positive';
                              else if (val === 1) emotion = 'negative';
                              else emotion = 'neutral';
                            }
                            return {
                              emotion,
                              timestamp: m.createdAt ? new Date(m.createdAt).toISOString().slice(11, 19) : new Date().toISOString().slice(11, 19),
                              speaker: 'employee',
                              text: m.text || m.content || ''
                            };
                          }) || []),
                          ...chatEmotions.employee
                        ]
                        : [{
                          emotion: "neutral",
                          timestamp: new Date().toISOString().slice(11, 19),
                          speaker: "employee",
                          text: "Waiting for the Employee..."
                        }]);
                    })()
                    : (displayData.employeeTranscriptEmotions.length === 0
                      ? [{
                        emotion: "neutral",
                        timestamp: new Date().toISOString().slice(11, 19),
                        speaker: "employee",
                        text: "Waiting for the Employee..."
                      }]
                      : displayData.employeeTranscriptEmotions)
                }
                // Add Risk Panel props
                riskLevel={currentRiskLevel}
                riskLabel={callCompleted ? "Overall Risk" : "Risk Level"}
                customerTone={customerTone}
                issueComplexity={issueComplexity}
                issueComplexityLoading={issueComplexityLoading}
                resolutionTime={resolutionTime}
                progressValue={progressValue}
                leftCollapsed={leftCollapsed}
                isRecording={isRecording || selectedTicket?.category === 'Live Transfer'}
                isMuted={selectedTicket?.category === 'Live Transfer' ? false : isMuted}
                isEmployeeSpeaking={isEmployeeSpeaking}
                dashboardMode={dashboardMode}
              />



              <RightColumn
                messages={selectedTicket?.category === 'Live Transfer' ? (() => {
                  const currentLiveRequest = findLiveRequestForTicket(selectedTicket);
                  return (currentLiveRequest?.messages?.map(m => ({
                    id: m.id,
                    text: m.text || m.content || '',
                    sender: m.role === 'agent' ? 'Agent' : (m.role === 'bot' || m.role === 'assistant' ? 'ACT FAST IT HELP' : 'Employee'),
                    speaker: m.role === 'agent' ? 'Agent' : (m.role === 'bot' || m.role === 'assistant' ? 'ACT FAST IT HELP' : 'Employee'),
                    timestamp: m.createdAt ? (m.createdAt.endsWith('Z') ? m.createdAt : m.createdAt.replace(' ', 'T') + 'Z') : new Date().toISOString(),
                    emotion: 'Neutral', // Default, real sentiment is in chatEmotions
                    is_complex: false,
                    explanation: '',
                    complex_terms: []
                  })) || []);
                })() : (dashboardMode === 'CQA' ? [] : messages)}
                riskLevel={riskLevel}
                customerTone={customerTone}
                issueComplexity={issueComplexity}
                issueComplexityLoading={issueComplexityLoading}
                resolutionTime={resolutionTime}
                progressValue={progressValue}
                articles={knowledgeArticles}
                onCopyLink={handleCopyLink}
                onCompleteCall={handleCompleteCall}
                selectedTicket={selectedTicket}
                leftCollapsed={leftCollapsed}
                sessionId={sessionId}
                isMuted={isMuted}
                isCallActive={isCallActive}
                queueStatus={queueStatus}
                incomingCall={incomingCall}
                onAnswerCall={async () => {
                  if (!incomingCall) return;
                  try {
                    await incomingCall.sdk.acceptPendingSession({
                      id: incomingCall.session.id || incomingCall.session.sessionId,
                      conversationId: incomingCall.session.conversationId
                    });
                    const convId = incomingCall.session.conversationId || incomingCall.session.id || incomingCall.session.sessionId || '';
                    if (convId) setActiveConversationId(convId);
                    setShowDialer(true);
                  } catch (e) { }
                  setIncomingCall(null);
                }}
                onRejectCall={async () => {
                  if (!incomingCall) return;
                  try {
                    await incomingCall.sdk.rejectPendingSession({
                      id: incomingCall.session.id || incomingCall.session.sessionId,
                      conversationId: incomingCall.session.conversationId
                    });
                  } catch { }
                  setIncomingCall(null);
                }}
                onSendMessage={(text) => {
                  const currentLiveRequest = findLiveRequestForTicket(selectedTicket);
                  if (currentLiveRequest && selectedTicket?.category === 'Live Transfer') {
                    ensureTeamsGraphOnAction();
                    sendMessage(currentLiveRequest.id, text, 'agent');
                  }
                  handleChatActivity({ id: Date.now(), role: 'agent', content: text, createdAt: new Date().toISOString() });
                }}
                onCloseRequest={handleEndCqaConversation}
                teamsGraphConnected={teamsGraphStatus.authenticated}
                teamsGraphEmail={teamsGraphStatus.agentEmail}
                onConnectTeamsGraph={handleConnectTeamsGraph}
                onSyncServiceNowFields={async (fields) => {
                  activeSnFieldsRef.current = fields;
                  const currentLiveRequest = findLiveRequestForTicket(selectedTicket);
                  if (currentLiveRequest) {
                    await sendTelemetry(currentLiveRequest.id, { agentName: userName, serviceNowFields: fields });
                  }
                }}
                onLookupExistingTickets={async () => {
                  const currentLiveRequest = findLiveRequestForTicket(selectedTicket);
                  if (!currentLiveRequest) return [];
                  const res = await fetchExistingTickets(currentLiveRequest.id);
                  return res?.tickets || [];
                }}
                onMarkKbUsed={(title) => {
                  const currentLiveRequest = findLiveRequestForTicket(selectedTicket);
                  if (currentLiveRequest) {
                    sendTelemetry(currentLiveRequest.id, { agentName: userName, kbUsed: true, kbTitle: title });
                  }
                }}
                onEmployeeMessage={(text) => {
                  const currentLiveRequest = findLiveRequestForTicket(selectedTicket);
                  if (currentLiveRequest && selectedTicket?.category === 'Live Transfer') {
                    sendMessage(currentLiveRequest.id, text, 'employee');
                  }
                  handleChatActivity({ id: Date.now(), role: 'employee', content: text, createdAt: new Date().toISOString() });
                }}
                agentName={userName}
                userEmail={employeeData?.email || userEmail}
                dashboardMode={dashboardMode}
                transferRequests={requests}
                onAcceptTransferRequest={async (req) => {
                  ensureTeamsGraphOnAction();
                  await acceptRequest(req.id);
                  const isTeams = req.channel === 'Microsoft Teams' || (req.employeeEmail && req.employeeEmail.toLowerCase().includes('sa20608882'));
                  const empName = getCleanEmployeeName(req.employeeName, req.employeeEmail, isTeams ? 'sai m' : 'sai m');
                  const empEmail = getCleanEmployeeEmail(req.employeeEmail, req.employeeName, isTeams ? 'sai.m@LWPCOE.com' : 'sai.m@LWPCOE.com');
                  const empId = (req as any).employeeId || (isTeams ? 'SA20608882' : empName);
                  const ticketNum = req.ticketId || `INC${String(req.id).padStart(7, '0')}`;

                  setEmployeeData({
                    name: empName,
                    email: empEmail,
                    employeeId: empId,
                    nexthinkDevice: ''
                  });
                  setSelectedTicket({
                    category: 'Live Transfer',
                    number: ticketNum,
                    opened_at: new Date().toISOString(),
                    priority: '1 - Critical',
                    short_description: getActualIssue(req),
                    state: 'Accepted',
                    urgency: '1 - High',
                    ...req
                  });
                  setLeftCollapsed(false);

                  const isVoice = Boolean((req as any).isVoice || (req as any).type === 'voice');
                  if (isVoice) {
                    setIsCallActive(true);
                    if (isMuted) {
                      handleToggleMute();
                    }
                  } else {
                    setDashboardMode('CQA');
                  }
                }}
                onRejectTransferRequest={rejectRequest}
              />
              {/* Expand button when left column is collapsed */}
              {leftCollapsed && (
                <button
                  onClick={handleExpandLeft}
                  aria-label="Expand left column"
                  className="fixed left-2 top-16 z-40 inline-flex items-center justify-center h-8 w-8 rounded-full bg-white border shadow-md hover:bg-gray-50 hover:shadow-lg transition-all"
                  title="Expand"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-gray-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              )}
            </DashboardLayout>
          </div> {/* End PAGE 1 */}

          {/* PAGE 2 — lazy-loaded & conditionally rendered for performance */}
          <div style={{ width: '50%', height: '100%', position: 'relative', overflow: 'hidden', background: '#0d1117', flexShrink: 0 }}>
            {currentDashboard === 1 && (
              <React.Suspense fallback={
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#6b7280', fontSize: 14 }}>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ marginBottom: 12, fontSize: 28 }}>📊</div>
                    Loading Device Analytics...
                  </div>
                </div>
              }>
                <NexthinkDashboard
                  deviceId={employeeData.nexthinkDevice}
                  onClose={() => setCurrentDashboard(0)}
                />
              </React.Suspense>
            )}
          </div>
        </div>
      </div>

      {/* Enhanced Loading overlay when switching tickets */}
      {(switchingTicket || ticketSwitchLoading) && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-8 shadow-2xl max-w-md w-full mx-4">
            <div className="flex flex-col items-center space-y-4">
              <div className="relative">
                <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-200"></div>
                <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-600 border-t-transparent absolute top-0 left-0"></div>
              </div>
              <div className="text-center">
                <h3 className="text-lg font-semibold text-gray-800 mb-2">
                  Switching Ticket
                </h3>
                <p className="text-gray-600">
                  Loading ticket {selectedTicket?.number}...
                </p>
                <div className="mt-3 flex items-center justify-center space-x-1">
                  <div className="w-2 h-2 bg-blue-600 rounded-full animate-bounce"></div>
                  <div className="w-2 h-2 bg-blue-600 rounded-full animate-bounce" style={{ animationDelay: '0.1s' }}></div>
                  <div className="w-2 h-2 bg-blue-600 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Freeze Overlay - Fixed positioning */}
      {isCallCompleting && freezeCountdown !== null && (
        <div className="fixed inset-0 bg-black bg-opacity-30 flex items-center justify-center z-40 pointer-events-none">
          <div className="bg-white rounded-lg p-6 shadow-xl border">
            <div className="flex items-center space-x-3">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
              <span className="text-gray-700 font-medium">
                Data frozen - Resetting in {freezeCountdown} seconds...
              </span>
            </div>
          </div>
        </div>
      )}

      {/* KB Articles loading overlay - Fixed positioning */}
      {kbArticlesLoading && (
        <div className="fixed inset-0 bg-black bg-opacity-30 flex items-center justify-center z-30">
          <div className="bg-white rounded-lg p-6 shadow-xl border flex items-center space-x-3">
            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
            <span className="text-gray-700 font-medium">Loading KB Articles...</span>
          </div>
        </div>
      )}

      {/* ── Startup Checklist Modal ── */}
      {!startupChecksDismissed && (
        <div
          style={{
            position: 'fixed', inset: 0,
            background: 'rgba(10,14,28,0.82)',
            backdropFilter: 'blur(6px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 9999
          }}
        >
          <div style={{
            background: '#fff',
            borderRadius: 20,
            padding: '32px 36px 28px',
            width: 440,
            maxWidth: '95vw',
            boxShadow: '0 24px 60px rgba(0,0,0,0.3), 0 4px 16px rgba(0,0,0,0.15)',
            animation: 'checklistSlideUp 0.4s cubic-bezier(0.34,1.56,0.64,1)'
          }}>
            {/* Header */}
            <div style={{ textAlign: 'center', marginBottom: 24 }}>
              <div style={{ fontSize: 40, marginBottom: 8 }}>🚀</div>
              <h2 style={{ margin: '0 0 4px', fontSize: 20, fontWeight: 700, color: '#111827' }}>Starting Up</h2>
              <p style={{ margin: 0, fontSize: 12, color: '#6b7280' }}>Verifying system readiness...</p>
            </div>

            {/* Checklist items */}
            {/* Session ID */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 14,
              padding: '12px 14px', borderRadius: 10, marginBottom: 10,
              background: !!sessionId ? '#f0fdf4' : '#f8fafc',
              border: `1px solid ${!!sessionId ? '#86efac' : '#e2e8f0'}`,
              transition: 'all 0.3s ease'
            }}>
              <span style={{ fontSize: 20, minWidth: 28, textAlign: 'center' }}>{!!sessionId ? '✅' : '⏳'}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#1f2937' }}>🔑 Session ID</span>
                <span style={{ fontSize: 11, color: '#6b7280' }}>
                  {sessionId ? `Generated: ${sessionId.substring(0, 28)}...` : 'Generating session...'}
                </span>
              </div>
            </div>

            {/* Audio Streamer Sync — smart two-state: Download (first time) or Launch (already installed) */}
            <div style={{
              display: 'flex', alignItems: 'flex-start', gap: 14,
              padding: '12px 14px', borderRadius: 10, marginBottom: 10,
              background: isSessionSynced ? '#f0fdf4' : '#fff7ed',
              border: `1px solid ${isSessionSynced ? '#86efac' : '#fed7aa'}`,
              transition: 'all 0.3s ease'
            }}>
              <span style={{ fontSize: 20, minWidth: 28, textAlign: 'center', marginTop: 1 }}>{isSessionSynced ? '✅' : '⏳'}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 0 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#1f2937' }}>🔗 Audio Streamer Sync</span>
                <span style={{ fontSize: 11, color: '#6b7280' }}>
                  {isSessionSynced
                    ? 'Synced to Electron bridge (port 4545)'
                    : localStorage.getItem('audiostreamer_registered') === 'yes'
                      ? 'Audio Streamer is not running — click Launch to open it'
                      : 'Download and run the Audio Streamer app to continue'}
                </span>
                {!isSessionSynced && localStorage.getItem('audiostreamer_registered') !== 'yes' && (
                  // First-time user: hasn't run the exe yet — show download link + instructions
                  <span style={{ fontSize: 10, color: '#92400e', marginTop: 2 }}>
                    ① Download the exe &nbsp;②&nbsp;Run it once to register &nbsp;③&nbsp;Come back &amp; click Launch
                  </span>
                )}
              </div>
              {!isSessionSynced && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
                  {/* Show Download button only if the user has never run the streamer or if launch failed. Hide it if download just started. */}
                  {((localStorage.getItem('audiostreamer_registered') !== 'yes' || launchFailed) && !downloadInitiated) && (
                    <button
                      onClick={() => {
                        const url = import.meta.env.VITE_AUDIO_STREAMER_DOWNLOAD_URL;
                        if (!url) return;

                        // Mark as registered so next visit shows Launch button immediately
                        localStorage.setItem('audiostreamer_registered', 'yes');
                        setDownloadInitiated(true);

                        // Trigger native browser download directly to avoid popup blockers and memory exhaustion
                        // (fetch blob approach loads entire EXE into memory before showing save dialog)
                        const anchor = document.createElement('a');
                        anchor.href = url;
                        // If it's cross-origin, standard download attribute doesn't work, so it will navigate,
                        // but since it's an exe, the browser will download it and remain on the page or close the new tab.
                        anchor.target = '_blank';
                        anchor.download = 'WiproAudioStreamer-Setup.exe';
                        document.body.appendChild(anchor);
                        anchor.click();
                        document.body.removeChild(anchor);
                      }}
                      title="Download Wipro Audio Streamer"
                      style={{
                        background: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: 8,
                        padding: '7px 12px',
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        boxShadow: '0 2px 8px rgba(59,130,246,0.35)',
                      }}
                    >
                      ⬇️ Download
                    </button>
                  )}
                  {/* Always show Launch button — works after first run registers the protocol, or if they just downloaded it */}
                  {(localStorage.getItem('audiostreamer_registered') === 'yes' || downloadInitiated) && (
                    <button
                      onClick={() => {
                        setLaunchFailed(false);
                        localStorage.setItem('audiostreamer_registered', 'yes');
                        window.open('audiostreamer://launch', '_self');

                        // Set a timeout to detect failure (if focus remains, launch likely failed)
                        // Increased to 5s because browser 'Open link' prompts can delay blur
                        const timeoutId = setTimeout(() => {
                          if (document.hasFocus()) {
                            setLaunchFailed(true);
                            toast({
                              title: "Launch Failed",
                              description: "Could not start the Audio Streamer. Please download it if you haven't installed it.",
                              variant: "destructive",
                            });
                          }
                        }, 5000);

                        // If window loses focus, the protocol handler probably worked
                        const onBlur = () => {
                          clearTimeout(timeoutId);
                          window.removeEventListener('blur', onBlur);
                        };
                        window.addEventListener('blur', onBlur);
                      }}
                      title="Launch Wipro Audio Streamer"
                      style={{
                        background: 'linear-gradient(135deg, #f97316, #ea580c)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: 8,
                        padding: '7px 12px',
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        boxShadow: '0 2px 8px rgba(249,115,22,0.35)',
                        transition: 'opacity 0.2s ease',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.opacity = '0.85')}
                      onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
                    >
                      🚀 Launch
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Backend Connected */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 14,
              padding: '12px 14px', borderRadius: 10, marginBottom: 10,
              background: isConnected ? '#f0fdf4' : '#f8fafc',
              border: `1px solid ${isConnected ? '#86efac' : '#e2e8f0'}`,
              transition: 'all 0.3s ease'
            }}>
              <span style={{ fontSize: 20, minWidth: 28, textAlign: 'center' }}>{isConnected ? '✅' : '⏳'}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#1f2937' }}>🌐 Backend Connected</span>
                <span style={{ fontSize: 11, color: '#6b7280' }}>
                  {isConnected ? 'Socket.IO connected to backend' : 'Connecting to voice analysis backend...'}
                </span>
              </div>
            </div>

            {/* Genesys Login */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 14,
              padding: '12px 14px', borderRadius: 10, marginBottom: 10,
              background: genesysReady ? '#f0fdf4' : '#faf5ff',
              border: `1px solid ${genesysReady ? '#86efac' : '#d8b4fe'}`,
              transition: 'all 0.3s ease'
            }}>
              <span style={{ fontSize: 20, minWidth: 28, textAlign: 'center' }}>{genesysReady ? '✅' : '🔌'}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#1f2937' }}>📞 Genesys Phone</span>
                <span style={{ fontSize: 11, color: '#6b7280' }}>
                  {genesysReady ? `Logged in — On Queue toggle ready` : 'Login to enable queue management & inbound calls'}
                </span>
              </div>
              {!genesysReady && (
                <button
                  onClick={handleGenesysChecklistLogin}
                  style={{
                    background: 'linear-gradient(135deg, #7c3aed, #5b21b6)',
                    color: '#fff', border: 'none', borderRadius: 8,
                    padding: '7px 14px', fontSize: 11, fontWeight: 600,
                    cursor: 'pointer', whiteSpace: 'nowrap',
                    boxShadow: '0 2px 8px rgba(124,58,237,0.4)',
                  }}
                >
                  🔑 Login
                </button>
              )}
            </div>

            {/* Progress bar — now 4 checks */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ width: '100%', height: 6, background: '#e5e7eb', borderRadius: 3, overflow: 'hidden', marginBottom: 6 }}>
                <div style={{
                  height: '100%',
                  background: 'linear-gradient(90deg, #3b82f6, #7c3aed)',
                  borderRadius: 3,
                  transition: 'width 0.5s ease',
                  width: `${([!!sessionId, isSessionSynced, isConnected, genesysReady].filter(Boolean).length / 4) * 100}%`
                }} />
              </div>
              <span style={{ fontSize: 11, color: '#6b7280', display: 'block', textAlign: 'right' }}>
                {[!!sessionId, isSessionSynced, isConnected, genesysReady].filter(Boolean).length} / 4 checks passed
              </span>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginBottom: 12 }}>
              <button
                onClick={() => setStartupChecksDismissed(true)}
                style={{
                  background: '#f3f4f6', color: '#374151',
                  border: '1px solid #d1d5db', padding: '9px 22px',
                  borderRadius: 8, fontSize: 13, fontWeight: 500,
                  cursor: 'pointer'
                }}
              >
                Skip &amp; Continue
              </button>
            </div>
            <p style={{ fontSize: 11, color: '#9ca3af', textAlign: 'center', margin: 0 }}>
              {!isSessionSynced
                ? 'Open and run the Electron Audio Streamer to complete all checks'
                : !isConnected
                  ? 'Ensure the backend server is running on port 5989'
                  : !genesysReady
                    ? 'Click Login above to connect Genesys Phone for queue management'
                    : 'All systems ready — loading dashboard...'}
            </p>
          </div>

          <style>{`
              @keyframes checklistSlideUp {
                from { transform: translateY(30px); opacity: 0; }
                to   { transform: translateY(0);    opacity: 1; }
              }
            `}</style>
        </div>
      )}

      {/* ── Audio Streamer Disconnected Modal ── */}
      {!isSessionSynced && startupChecksDismissed && (
        <div
          style={{
            position: 'fixed', inset: 0,
            background: 'rgba(10,14,28,0.82)',
            backdropFilter: 'blur(6px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 9999
          }}
        >
          <div style={{
            background: '#fff',
            borderRadius: 20,
            padding: '32px 36px 32px',
            width: 440,
            maxWidth: '95vw',
            boxShadow: '0 24px 60px rgba(0,0,0,0.3), 0 4px 16px rgba(0,0,0,0.15)',
            animation: 'checklistSlideUp 0.4s cubic-bezier(0.34,1.56,0.64,1)',
            textAlign: 'center'
          }}>
            <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
            <h2 style={{ margin: '0 0 12px', fontSize: 22, fontWeight: 700, color: '#111827' }}>
              Audio Streamer Disconnected
            </h2>
            <p style={{ margin: '0 0 24px', fontSize: 14, color: '#4b5563', lineHeight: 1.5 }}>
              The Wipro Audio Streamer application has stopped or was closed.<br />
              <strong>Employee audio cannot be captured without it.</strong><br />
              Please relaunch the application to continue this session.
            </p>

            <button
              onClick={() => {
                window.open('audiostreamer://launch', '_self');
                toast({
                  title: "Launching Audio Streamer",
                  description: "Please wait a moment for it to connect...",
                });
              }}
              style={{
                background: 'linear-gradient(135deg, #10b981, #059669)',
                color: '#fff',
                border: 'none',
                borderRadius: 10,
                padding: '12px 24px',
                fontSize: 15,
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(16,185,129,0.3)',
                transition: 'transform 0.2s, box-shadow 0.2s',
                width: '100%'
              }}
              onMouseOver={(e) => e.currentTarget.style.transform = 'translateY(-1px)'}
              onMouseOut={(e) => e.currentTarget.style.transform = 'none'}
            >
              🚀 Relaunch Audio Streamer
            </button>
          </div>
        </div>
      )}

      <KnowledgeBaseModal
        open={kbModalOpen}
        onClose={() => setKbModalOpen(false)}
        articles={knowledgeArticles}
        loading={kbArticlesLoading}
        error={kbError}
        onCopyLink={handleCopyLink}
      />

      <ChatQualityAnalysisModal
        isOpen={showCqaAuditModal}
        onClose={() => setShowCqaAuditModal(false)}
        serverBaseUrl={activeCqaServer}
        initialRequestId={selectedAuditRequestId}
      />

      {/* Genesys Dialer — persists across all dashboard screens */}
      <React.Suspense fallback={null}>
        <GenesysDialer
          isOpen={showDialer}
          onClose={() => setShowDialer(false)}
          onPendingSession={(session, callerId, sdk) => setIncomingCall({ session, callerId, sdk })}
          onCallCleared={() => setIncomingCall(null)}
          onConversationActive={(convId) => {
            console.log('[Index] Active Genesys conversationId captured:', convId);
            setActiveConversationId(convId);
          }}
          queueStatus={queueStatus}
        />
      </React.Suspense>



      <FloatingFooter />
    </div>
  );
};

export default Index;
