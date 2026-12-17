import React, { useEffect, useRef, useState, forwardRef, useImperativeHandle, useMemo } from 'react';
import { FileText, Loader2, CloudLightning, X, Send, ChevronDown } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { io } from 'socket.io-client';
import Lottie from 'lottie-react';
import audioBubbleAnimationData from '@/assets/audio-bubble.json';
import { useToast } from "@/hooks/use-toast";

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';
const SOCKET_PATH = import.meta.env.VITE_SOCKET_PATH || '/socket.io/';

const CQA_CHAT_SHORTCUTS = [
  { cmd: '/gm', label: 'Good morning', message: 'Good morning' },
  { cmd: '/ge', label: 'Good evening', message: 'Good evening' },
  { cmd: '/ga', label: 'Good afternoon', message: 'Good afternoon' },
  { cmd: '/greet', label: 'Welcome greeting', message: 'Hello, hi there welcome to the chat, how can I help you?' },
  { cmd: '/wait', label: 'Wait a minute', message: 'Please wait for a minute' },
  { cmd: '/resolved', label: 'Ticket resolved', message: 'Your raised ticket has been resolved' },
] as const;

function expandCqaShortcutText(value: string): string {
  for (const s of CQA_CHAT_SHORTCUTS) {
    const escaped = s.cmd.replace('/', '\\/');
    const regex = new RegExp(`(^|\\s)${escaped}$`, 'i');
    if (regex.test(value)) {
      return value.replace(regex, `$1${s.message}`);
    }
  }
  return value;
}

interface Message {
  id: number;
  sender: 'Agent' | 'Employee' | string;
  text: string;
  timestamp: string;
  displayTime?: string;
}

interface KBArticle {
  id: number;
  title: string;
  content: string;
}

interface LingueraEntry {
  entry_id: string;
  original: string;
  translated: string;
  is_final: boolean;
  source: 'local' | 'teams';
  detected_lang: string;
  timestamp: string;
}

interface TranscriptPanelProps {
  messages: Message[];
  selectedTicket?: { number: string; short_description?: string; category?: string } | null;
  knowledgeArticles?: KBArticle[];
  onCompleteCall?: () => Promise<void> | void;
  onLoadingChange?: (loading: boolean, text?: string) => void;
  sessionId?: string;
  isMuted?: boolean;
  onSendMessage?: (text: string) => void;
  onEmployeeMessage?: (text: string) => void;
  onCloseRequest?: () => void;
  agentName?: string;
  onSyncServiceNowFields?: (fields: Record<string, string>) => Promise<void> | void;
  onLookupExistingTickets?: () => Promise<any[]>;
  onMarkKbUsed?: (title: string) => void;
  teamsGraphConnected?: boolean;
  teamsGraphEmail?: string | null;
  onConnectTeamsGraph?: () => void;
}

interface TranscriptPanelRef {
  generateSummary: () => Promise<string>;
  updateIncidentAndCompleteCall: () => Promise<void>;
}

const TranscriptPanel = forwardRef<TranscriptPanelRef, TranscriptPanelProps>(
  ({ messages, selectedTicket, knowledgeArticles = [], onCompleteCall, onLoadingChange, sessionId, isMuted, onSendMessage, onEmployeeMessage, onCloseRequest, agentName, onSyncServiceNowFields, onLookupExistingTickets, onMarkKbUsed, teamsGraphConnected = false, teamsGraphEmail = null, onConnectTeamsGraph }, ref) => {
    const { toast } = useToast();
    const [socket, setSocket] = useState<any>(null);
    const [snDrawerOpen, setSnDrawerOpen] = useState(false);
    const [snSyncing, setSnSyncing] = useState(false);
    const [existingTicketsList, setExistingTicketsList] = useState<any[] | null>(null);
    const [snFields, setSnFields] = useState({
      category: 'inquiry',
      subcategory: 'General IT',
      cmdb_ci: 'Corporate Workstation',
      priority: '3 - Moderate',
      assignmentGroup: 'L1 Service Desk',
      resolutionCode: 'Solved (Permanently)'
    });

    // Auto-suggest initial ServiceNow classification fields when ticket changes
    useEffect(() => {
      const desc = (selectedTicket?.short_description || '').toLowerCase();
      let category = 'inquiry';
      let subcategory = 'General IT';
      let cmdb_ci = 'Corporate Workstation';
      if (desc.includes('vpn') || desc.includes('wifi') || desc.includes('wi-fi') || desc.includes('network') || desc.includes('hotspot')) {
        category = 'network';
        subcategory = desc.includes('vpn') ? 'VPN' : 'Wireless / Network';
        cmdb_ci = desc.includes('vpn') ? 'GlobalProtect VPN' : 'Corporate Wi-Fi';
      } else if (desc.includes('outlook') || desc.includes('mail') || desc.includes('teams') || desc.includes('software')) {
        category = 'software';
        subcategory = desc.includes('outlook') ? 'Email / Outlook' : 'Collaboration / Apps';
        cmdb_ci = desc.includes('outlook') ? 'Microsoft Outlook' : 'Microsoft Teams';
      } else if (desc.includes('laptop') || desc.includes('monitor') || desc.includes('slow') || desc.includes('printer') || desc.includes('screen')) {
        category = 'hardware';
        subcategory = desc.includes('printer') ? 'Printer / Peripherals' : 'Desktop / Laptop';
        cmdb_ci = 'Enterprise Laptop';
      }
      const next = {
        category,
        subcategory,
        cmdb_ci,
        priority: '3 - Moderate',
        assignmentGroup: category === 'network' ? 'Network Operations' : 'L1 Service Desk',
        resolutionCode: 'Solved (Permanently)'
      };
      setSnFields(next);
      setExistingTicketsList(null);
      if (selectedTicket?.category === 'Live Transfer' && onSyncServiceNowFields) {
        onSyncServiceNowFields(next);
      }
    }, [selectedTicket?.number]);
    const [guidanceMessages, setGuidanceMessages] = useState<
      Array<{ id: number; text: string; timestamp: string; originalTimestamp?: string; isThinking?: boolean }>
    >([]);
    const [localMessages, setLocalMessages] = useState<Message[]>([]);
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
    const [isAutoScroll, setIsAutoScroll] = useState(true);
    const [inputRole, setInputRole] = useState<'agent' | 'employee'>('agent');
    const [chatInput, setChatInput] = useState('');
    const chatTextareaRef = useRef<HTMLTextAreaElement>(null);
    const [selectedShortcutIdx, setSelectedShortcutIdx] = useState(0);

    // Summary popup states
    const [showSummary, setShowSummary] = useState(false);
    const [summary, setSummary] = useState('');
    const [workNotes, setWorkNotes] = useState('');
    const [isUpdating, setIsUpdating] = useState(false);
    const [updateStatus, setUpdateStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [summaryLoading, setSummaryLoading] = useState(false);

    // KB popup states
    const [kbOpen, setKbOpen] = useState(false);
    const [selectedArticle, setSelectedArticle] = useState<KBArticle | null>(null);

    // Agentic AI action states
    const [agentAction, setAgentAction] = useState<{
      show: boolean;
      status: 'initiating' | 'analyzing' | 'executing' | 'success' | 'error' | 'info';
      message: string;
      details?: string[];
      result?: any;
    }>({ show: false, status: 'initiating', message: '' });

    // Simplified transcript states
    const [simplifiedMap, setSimplifiedMap] = useState<Record<number, string>>({});
    const [simplifyLoadingMap, setSimplifyLoadingMap] = useState<Record<number, boolean>>({});
    // Track which messages we've already checked/sent for jargon (store last text processed)
    const [processedJargonMap, setProcessedJargonMap] = useState<Record<number, string>>({});

    // ✅ NEW: Complexity detection states
    const [complexityMap, setComplexityMap] = useState<Record<number, {
      is_complex: boolean;
      explanation: string;
      complex_terms: string[];
    }>>({});
    const [complexityCheckingMap, setComplexityCheckingMap] = useState<Record<number, boolean>>({});
    const [hoveredMessage, setHoveredMessage] = useState<number | null>(null);

    // Audio bubble animation states
    const [agentSpeaking, setAgentSpeaking] = useState(false);
    const [employeeSpeaking, setEmployeeSpeaking] = useState(false);
    const employeeSpeakingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Counters for Agent and Employee turns
    const [agentTurnCount, setAgentTurnCount] = useState(0);
    const [employeeTurnCount, setEmployeeTurnCount] = useState(0);

    // Track if automation is available for this ticket
    const [automationAvailable, setAutomationAvailable] = useState(false);
    const [automationTriggered, setAutomationTriggered] = useState(false);

    // ✅ Mode toggle: 'vqa' | 'linguera'
    const [mode, setMode] = useState<'vqa' | 'linguera'>('vqa');
    const [pipelineStatus, setPipelineStatus] = useState<'idle' | 'starting' | 'running' | 'stopping' | 'error'>('idle');
    const [lingueraSocket, setLingueraSocket] = useState<any>(null);
    const [lingueraTranscripts, setLingueraTranscripts] = useState<LingueraEntry[]>([]);
    const [lingueraGuidance, setLingueraGuidance] = useState<Array<{ id: number; text: string; timestamp: string; isThinking?: boolean }>>([]);
    const [lingueraStatus, setLingueraStatus] = useState<'connecting' | 'connected' | 'offline'>('offline');

    const getCurrentISTTime = (): string => {
      return new Date().toLocaleTimeString('en-IN', {
        hour12: false,
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    };

    const timeToMinutes = (timeStr: string): number => {
      try {
        const timeMatch = timeStr.match(/(\d{1,2}):(\d{2}):(\d{2})/);
        if (timeMatch) {
          const [, hours, minutes, seconds] = timeMatch;
          return parseInt(hours) * 3600 + parseInt(minutes) * 60 + parseInt(seconds);
        }
        const date = new Date(timeStr);
        if (!isNaN(date.getTime())) {
          return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
        }
        return 0;
      } catch {
        return 0;
      }
    };

    const convertToIST = (timestamp: string | Date): string => {
      try {
        if (typeof timestamp === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(timestamp)) {
          return timestamp;
        }
        const date = typeof timestamp === 'string' ? new Date(timestamp) : timestamp;
        if (isNaN(date.getTime())) {
          return getCurrentISTTime();
        }
        return date.toLocaleTimeString('en-IN', {
          hour12: false,
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
      } catch {
        return getCurrentISTTime();
      }
    };

    const formatContentAsReact = (content: string) => {
      if (!content) return null;
      const elements: React.ReactNode[] = [];
      let elementKey = 0;
      const stepSplitRegex = /(\d+\.\s)/;
      const parts = content.split(stepSplitRegex);

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part || !part.trim()) continue;

        if (stepSplitRegex.test(part)) {
          const stepNumber = part;
          const stepContent = parts[i + 1] || '';
          if (stepContent.trim()) {
            elements.push(
              <div key={`step-${elementKey++}`} className="mb-3">
                <div className="font-bold text-blue-800 bg-blue-50 px-3 py-2 rounded-md border-l-4 border-blue-400">
                  <span className="text-blue-600">{stepNumber}</span>
                  {stepContent.trim()}
                </div>
              </div>,
            );
            i++;
          }
        } else {
          const sentences = part.split(/\.\s+/).filter((s) => s.trim());
          sentences.forEach((sentence) => {
            const trimmed = sentence.trim();
            if (!trimmed) return;
            if (
              trimmed.toLowerCase().includes('once verification') ||
              trimmed.toLowerCase().includes('once active directory') ||
              trimmed.toLowerCase().includes('password reset is done')
            ) {
              elements.push(
                <div key={`highlight-${elementKey++}`} className="bg-yellow-50 border-l-4 border-yellow-400 px-3 py-2 mb-3">
                  <p className="font-semibold text-yellow-800">{trimmed}.</p>
                </div>,
              );
            } else if (trimmed.length > 10) {
              elements.push(
                <p key={`para-${elementKey++}`} className="mb-2 text-gray-700 leading-relaxed text-sm">
                  {trimmed}.
                </p>,
              );
            }
          });
        }
      }

      if (elements.length === 0) return <p className="text-gray-700 text-sm leading-relaxed">{content}</p>;
      return <>{elements}</>;
    };

    // Check if ticket description matches any automation flow
    const checkAutomationAvailability = (description: string): boolean => {
      if (!description) return false;

      const desc = description.toLowerCase();

      const diskCleanupKeywords = [
        'slow', 'storage', 'disk', 'space', 'full', 'recycle bin',
        'cleanup', 'performance', 'running slow', 'lag', 'freeze', 'freezing'
      ];

      const outlookKeywords = ['outlook', 'email not working', 'mail'];
      const chromeKeywords = ['chrome', 'browser'];
      const teamsKeywords = ['teams', 'teams not working'];
      const excelKeywords = ['excel', 'spreadsheet'];
      const networkKeywords = ['network', 'network slow', 'network unstable', 'network issue',
        'network diagnostic', 'network diagnostics', 'connection slow', 'unstable connection',
        'packet loss', 'network drops'];
      const vpnKeywords = ['vpn', 'vpn not connecting', 'vpn issue', 'vpn drops',
        'vpn connection', 'vpn disconnect', 'virtual private network'];
      const windowsUpdateKeywords = ['windows update', 'update pending', 'update failing',
        'failed to update', 'windows updates', 'update issue', 'cannot update',
        'update not installing', 'patch'];
      const onedriveKeywords = ['onedrive', 'one drive', 'onedrive sync', 'onedrive not syncing',
        'files not syncing', 'onedrive issue', 'sync issue', 'cloud sync'];
      const internetKeywords = ['internet', 'no internet', 'internet not working',
        'cannot access internet', 'website not loading', 'websites not loading',
        'internet issue', 'unable to access internet', 'no connectivity', 'no connection'];

      const allKeywords = [
        ...diskCleanupKeywords,
        ...outlookKeywords,
        ...chromeKeywords,
        ...teamsKeywords,
        ...excelKeywords,
        ...networkKeywords,
        ...vpnKeywords,
        ...windowsUpdateKeywords,
        ...onedriveKeywords,
        ...internetKeywords
      ];

      return allKeywords.some(keyword => desc.includes(keyword));
    };

    // Check automation availability when ticket changes
    useEffect(() => {
      if (selectedTicket?.short_description) {
        const isAvailable = checkAutomationAvailability(selectedTicket.short_description);
        setAutomationAvailable(isAvailable);
        console.log('[Automation Check]', {
          ticket: selectedTicket.short_description,
          available: isAvailable
        });
      } else {
        setAutomationAvailable(false);
      }
      setAutomationTriggered(false);
    }, [selectedTicket?.short_description]);

    // ✅ NEW: Check transcript complexity
    const checkTranscriptComplexity = async (messageId: number, text: string) => {
      try {
        if (complexityMap[messageId] !== undefined || complexityCheckingMap[messageId]) {
          return;
        }

        setComplexityCheckingMap(prev => ({ ...prev, [messageId]: true }));

        const res = await fetch(`${BACKEND_URL}/api/check_transcript_complexity`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });

        const data = await res.json();

        if (res.ok && data.success) {
          const hasComplexTerms = Array.isArray(data.complex_terms) && data.complex_terms.length > 0;
          setComplexityMap(prev => ({
            ...prev,
            [messageId]: {
              is_complex: data.is_complex && hasComplexTerms,
              explanation: data.explanation || data.reason || 'Complex language detected.',
              complex_terms: data.complex_terms || []
            }
          }));
        }
      } catch (err) {
        console.error('[Complexity Check] Error:', err);
      } finally {
        setComplexityCheckingMap(prev => ({ ...prev, [messageId]: false }));
      }
    };

    // Auto-check complexity for employee messages
    useEffect(() => {
      localMessages.forEach(msg => {
        if (msg.sender === 'Employee' && msg.text && msg.text.length > 10) {
          if (complexityMap[msg.id] === undefined && !complexityCheckingMap[msg.id]) {
            checkTranscriptComplexity(msg.id, msg.text);
          }
        }
      });
    }, [localMessages]);

    // Process messages and count turns
    useEffect(() => {
      if (!messages || messages.length === 0) return;

      setLocalMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const toAdd = messages
          .filter((m) => !existingIds.has(m.id))
          .map((m) => {
            let displayTime: string;

            if (m.displayTime) {
              displayTime = m.displayTime;
            } else if (m.timestamp && typeof m.timestamp === 'string') {
              const timeMatch = m.timestamp.match(/(\d{1,2}:\d{2}:\d{2})/);
              if (timeMatch) {
                displayTime = timeMatch[1];
              } else {
                displayTime = convertToIST(m.timestamp);
              }
            } else {
              displayTime = getCurrentISTTime();
            }

            return {
              ...m,
              displayTime,
              timestamp: m.timestamp || new Date().toISOString(),
            };
          });

        const allMessages = [...prev, ...toAdd].sort((a, b) => a.id - b.id);

        const hasRealAgentMessages = allMessages.some(
          (m) => m.sender === 'Agent' && !m.text.includes('Waiting for the Agent') && m.text.trim() !== '',
        );
        const hasRealEmployeeMessages = allMessages.some(
          (m) => m.sender === 'Employee' && !m.text.includes('Waiting for the Employee') && m.text.trim() !== '',
        );

        let filteredMessages = allMessages;

        if (hasRealAgentMessages) {
          filteredMessages = filteredMessages.filter((m) => !(m.sender === 'Agent' && m.text.includes('Waiting for the Agent')));
        }
        if (hasRealEmployeeMessages) {
          filteredMessages = filteredMessages.filter(
            (m) => !(m.sender === 'Employee' && m.text.includes('Waiting for the Employee')),
          );
        }

        const realAgentMessages = filteredMessages.filter(
          (m) => m.sender === 'Agent' && !m.text.includes('Waiting for the Agent') && m.text.trim() !== '',
        );
        const realEmployeeMessages = filteredMessages.filter(
          (m) => m.sender === 'Employee' && !m.text.includes('Waiting for the Employee') && m.text.trim() !== '',
        );

        setAgentTurnCount(realAgentMessages.length);
        setEmployeeTurnCount(realEmployeeMessages.length);

        return filteredMessages;
      });
    }, [messages]);

    // Socket setup
    useEffect(() => {
      console.log('[TranscriptPanel] Socket setup effect. SessionId:', sessionId);
      if (!socket) {
        console.log('[TranscriptPanel] Connecting to socket:', SOCKET_URL, 'with sessionId:', sessionId);

        const s = io(SOCKET_URL, {
          path: SOCKET_PATH,
          transports: ['websocket', 'polling'],
          reconnection: true,
          reconnectionAttempts: 5,
          reconnectionDelay: 1000,
          query: sessionId ? { session_id: sessionId } : undefined
        });

        s.on('connect', () => {
          console.log('✅ [TranscriptPanel] Socket Connected:', s.id);
          if (sessionId) {
            console.log('✅ [TranscriptPanel] Joining room:', sessionId);
            s.emit('join', { room: sessionId });
          }
        });

        s.on('connect_error', (error) => {
          console.error('❌ [TranscriptPanel] Socket Connection error:', error.message);
        });

        s.on('disconnect', () => console.log('[TranscriptPanel] Socket Disconnected'));

        setSocket(s);
        return () => {
          s.disconnect();
        };
      }
      return undefined;
    }, [sessionId]);

    // ✅ Linguera Socket Connection - Always connected to receive status updates
    useEffect(() => {
      const LINGUERA_URL = (import.meta as any).env?.VITE_LINGUERA_URL || 'http://127.0.0.1:6789';
      setLingueraStatus('connecting');
      const ls = io(LINGUERA_URL, {
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 2000,
      });
      ls.on('connect', () => {
        console.log('✅ [Linguera] Socket connected');
        setLingueraStatus('connected');
      });
      ls.on('disconnect', () => {
        setLingueraStatus('offline');
        setMode('vqa'); // Reset to default mode on disconnect
      });
      ls.on('connect_error', () => setLingueraStatus('offline'));

      // ✅ Sync mode with actual backend translation status
      ls.on('translation_status', (data: { status: string; message?: string }) => {
        console.log('[Linguera] translation_status:', data.status);
        if (data.status === 'running') {
          setPipelineStatus('running');
          setMode('linguera');
        } else if (data.status === 'starting') {
          setPipelineStatus('starting');
          setMode('linguera');
        } else if (data.status === 'stopping') {
          setPipelineStatus('stopping');
        } else if (data.status === 'idle') {
          setPipelineStatus('idle');
          setMode('vqa');
        } else if (data.status === 'error') {
          setPipelineStatus('error');
          // Auto-reset to idle after showing the error briefly
          setTimeout(() => {
            setPipelineStatus('idle');
            setMode('vqa');
          }, 3000);
        }
      });
      ls.on('transcript', (data: LingueraEntry) => {
        if (!data.entry_id) return;
        setLingueraTranscripts(prev => {
          const idx = prev.findIndex(e => e.entry_id === data.entry_id);
          if (idx >= 0) {
            const updated = [...prev];
            const oldEntry = updated[idx];
            updated[idx] = {
              ...data,
              // Backend might send empty original text on final translation frames
              original: data.original || oldEntry.original,
              // Preserve valid detected language
              detected_lang: (data.detected_lang && data.detected_lang !== 'unknown')
                ? data.detected_lang
                : oldEntry.detected_lang,
            };
            return updated;
          }
          return [...prev, data].slice(-60);
        });
        setTimeout(() => {
          if (scrollAnchorRef.current) {
            scrollAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
          }
        }, 50);
      });
      ls.on('guidance_message', (data: { guidance?: string }) => {
        const text = data?.guidance?.trim() || '';
        if (!text) return;
        const id = Date.now();
        setLingueraGuidance(prev => {
          const newMsg = { id, text, timestamp: getCurrentISTTime(), isThinking: true };
          setTimeout(() => {
            setLingueraGuidance(cur => cur.map(m => m.id === id ? { ...m, isThinking: false } : m));
          }, 2000);
          return [...prev, newMsg].slice(-2);
        });
      });
      setLingueraSocket(ls);
      return () => {
        ls.disconnect();
        setLingueraStatus('offline');
      };
    }, []);

    // ✅ Sync mute state to Linguera BACKEND when in linguera mode
    useEffect(() => {
      if (mode !== 'linguera') return;
      const LINGUERA_API = (import.meta as any).env?.VITE_LINGUERA_URL || 'http://127.0.0.1:6789';
      const muted = isMuted ?? true;
      fetch(`${LINGUERA_API}/api/mute/local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ muted }),
      }).catch(() => { });
    }, [isMuted, mode]);

    // ✅ Auto-start / auto-stop the Audio Streamer's Linguera translation
    // when the Translation toggle is flipped. Sends to Electron session bridge
    // (port 4545) → IPC → renderer.js → lingueraToggle()
    const userToggledRef = useRef(false);
    useEffect(() => {
      // Only send to session bridge if the user actually clicked the toggle
      if (!userToggledRef.current) return;
      userToggledRef.current = false;

      const action = mode === 'linguera' ? 'start' : 'stop';
      fetch('http://localhost:4545/translation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }).catch(() => { /* Electron may not be running — silently ignore */ });

      // Safety timeout: if backend doesn't respond within 30s, reset
      const timeout = setTimeout(() => {
        setPipelineStatus(prev => {
          if (prev === 'starting' || prev === 'stopping') {
            setMode('vqa');
            return 'idle';
          }
          return prev;
        });
      }, 30000);

      return () => clearTimeout(timeout);
    }, [mode]);

    useEffect(() => {
      if (socket && selectedTicket?.number) socket.emit('set_ticket_id', { ticket_id: selectedTicket.number });
    }, [selectedTicket?.number, socket]);

    // AI suggestions
    useEffect(() => {
      if (!socket) return;
      console.log('[TranscriptPanel] Setting up guidance_message listener');

      const handler = (data: { guidance?: string }) => {
        console.log('[TranscriptPanel] 📩 Received guidance_message:', data);

        // Backend already handles turn count logic (triggers every 5 turns)
        // No need to check turn counts here - just display the guidance
        const text = data?.guidance?.trim() || '';
        if (!text) {
          console.log('[TranscriptPanel] Guidance text is empty, ignoring.');
          return;
        }

        setGuidanceMessages((prev) => {
          console.log('[TranscriptPanel] Updating guidanceMessages state. Previous count:', prev.length);
          const now = new Date();
          const currentISTTime = getCurrentISTTime();
          const id = now.getTime();

          const newMsg = {
            id,
            text,
            timestamp: currentISTTime,
            originalTimestamp: now.toISOString(),
            isThinking: true,
          };

          // After 2 seconds, remove the thinking animation state
          setTimeout(() => {
            setGuidanceMessages((current) =>
              current.map((msg) => (msg.id === id ? { ...msg, isThinking: false } : msg))
            );
          }, 2000);

          const next = [...prev, newMsg];
          return next.slice(-2);
        });
      };
      socket.on('guidance_message', handler);
      return () => {
        socket.off('guidance_message', handler);
      };
    }, [socket]);

    // Listen to graph_data for agent speaking detection (VAD-based, real-time)
    useEffect(() => {
      if (!socket) return;
      const handleGraphData = (data: { is_speech?: boolean }) => {
        setAgentSpeaking(data.is_speech === true);
      };
      socket.on('graph_data', handleGraphData);
      return () => { socket.off('graph_data', handleGraphData); };
    }, [socket]);

    // Detect employee speaking: real-time via employee_speaking socket event (RMS-based)
    // Mirrors agent detection which uses graph_data `is_speech` (VAD-based)
    useEffect(() => {
      if (!socket) return;
      const handleEmployeeSpeaking = (data: { speaking: boolean }) => {
        if (isMuted) return;
        if (data?.speaking) {
          setEmployeeSpeaking(true);
          if (employeeSpeakingTimerRef.current) clearTimeout(employeeSpeakingTimerRef.current);
          // 1000ms safety net — backend holds speaking=True for 800ms after last voice chunk
          employeeSpeakingTimerRef.current = setTimeout(() => setEmployeeSpeaking(false), 1000);
        }
      };
      socket.on('employee_speaking', handleEmployeeSpeaking);
      return () => { socket.off('employee_speaking', handleEmployeeSpeaking); };
    }, [socket, isMuted]);

    useEffect(() => setGuidanceMessages([]), [selectedTicket]);

    // Reset states when ticket changes
    useEffect(() => {
      setSummary('');
      setWorkNotes('');
      setShowSummary(false);
      setUpdateStatus(null);
      setSummaryLoading(false);
      setAgentTurnCount(0);
      setEmployeeTurnCount(0);
      setLocalMessages([]);
      setAgentAction({ show: false, status: 'initiating', message: '' });
      setIsAutoScroll(true);
      setAutomationTriggered(false);
      setComplexityMap({});
      setHoveredMessage(null);
      setLingueraTranscripts([]); // Clear Linguera transcripts on ticket change
      console.log('[TranscriptPanel] Ticket changed - clearing all states');
    }, [selectedTicket?.number]);

    // Detect user scrolling
    useEffect(() => {
      const vp = scrollAreaRef.current?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement | null;
      if (!vp) return;

      const handleScroll = () => {
        // Increased threshold slightly so that minor pixel differences don't break auto-scroll
        const threshold = 100;
        const isAtBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight <= threshold;
        setIsAutoScroll(isAtBottom);
      };

      vp.addEventListener('scroll', handleScroll);
      return () => vp.removeEventListener('scroll', handleScroll);
    }, []);

    // Merge and sort
    const combined = [
      ...localMessages.map((m) => ({
        ...m,
        type: 'message' as const,
        sortTime: timeToMinutes(m.displayTime || m.timestamp),
      })),
      ...guidanceMessages.map((g) => ({
        id: g.id,
        text: g.text,
        timestamp: g.timestamp,
        sender: 'AI',
        type: 'guidance' as const,
        sortTime: timeToMinutes(g.timestamp),
        isThinking: g.isThinking,
      })),
    ].sort((a, b) => a.sortTime - b.sortTime);

    // Auto-scroll
    useEffect(() => {
      if (!isAutoScroll) return;

      // Small delay to let the DOM settle before measuring heights
      requestAnimationFrame(() => {
        setTimeout(() => {
          try {
            if (scrollAnchorRef.current) {
              scrollAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
              return;
            }
          } catch { }

          const vp = scrollAreaRef.current?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement | null;
          if (vp) {
            try {
              vp.scrollTo({ top: vp.scrollHeight, behavior: 'smooth' });
            } catch {
              vp.scrollTop = vp.scrollHeight;
            }
          }
        }, 50);
      });
    }, [combined.length, isAutoScroll]);

    const extractTime = (ts?: string, displayTime?: string) => {
      if (displayTime) return displayTime;
      if (!ts) return getCurrentISTTime();

      try {
        const timeMatch = ts.match(/(\d{1,2}:\d{2}:\d{2})/);
        if (timeMatch) return timeMatch[1];
        return convertToIST(ts);
      } catch {
        return getCurrentISTTime();
      }
    };

    // Handle automation trigger via agent API
    const handleAutomationFix = async () => {
      if (!selectedTicket?.number || !selectedTicket?.short_description || !socket) {
        console.log('[Automation] Cannot trigger - missing data');
        return;
      }

      if (automationTriggered) {
        console.log('[Automation] Already triggered');
        return;
      }

      setAutomationTriggered(true);

      console.log('[Automation] Triggering agent analysis via SocketIO');

      socket.emit('agent_analyze_realtime', {
        ticket_number: selectedTicket.number,
        short_description: selectedTicket.short_description
      });
    };

    // Listen for agent progress updates
    useEffect(() => {
      if (!socket) return;

      const handleAgentProgress = (update: any) => {
        console.log('[Agent] Progress update:', update);

        setAgentAction({
          show: true,
          status: update.status === 'info' ? 'info' : update.status,
          message: update.message,
          details: update.details || [],
          result: update.result
        });

        if (['success', 'error', 'info'].includes(update.status)) {
          setTimeout(() => {
            setAgentAction(prev => ({ ...prev, show: false }));
          }, update.status === 'info' ? 3000 : 6000);
        }
      };

      socket.on('agent_progress', handleAgentProgress);

      return () => {
        socket.off('agent_progress', handleAgentProgress);
      };
    }, [socket]);

    // Generate summary
    const generateSummary = async (autoComplete: boolean = false): Promise<string> => {

      setSummaryLoading(true);
      onLoadingChange?.(true, 'Generating summary...');
      try {
        const conversationText = localMessages
          .filter((msg) => !msg.text.includes('Waiting for'))
          .map((msg) => `${msg.sender}: ${msg.text}`)
          .join('\n');

        const res = await fetch(`${BACKEND_URL}/api/generate_summary`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversation: conversationText }),
        });

        const data = await res.json();
        const summaryText = data.summary || 'No summary available';
        setSummary(summaryText);
        setWorkNotes(summaryText);
        
        if (!autoComplete) {
          setShowSummary(true);
        }
        
        onLoadingChange?.(false);
        return summaryText;
      } catch (error) {
        console.error('Error fetching summary:', error);
        const errorMsg = 'Error fetching summary';
        setSummary(errorMsg);
        setWorkNotes(errorMsg);
        
        if (!autoComplete) {
          setShowSummary(true);
        }
        
        onLoadingChange?.(false);
        throw error;
      } finally {
        setSummaryLoading(false);
      }
    };

    // Simplify employee message
    const handleSimplifyEmployeeTranscript = async (messageId: number) => {
      try {
        if (simplifyLoadingMap[messageId]) return;

        const msg = localMessages.find((m) => m.id === messageId);
        const employeeText = msg && msg.sender === 'Employee' && msg.text ? msg.text.trim() : '';

        if (!employeeText) return;

        setSimplifyLoadingMap((prev) => ({ ...prev, [messageId]: true }));

        const res = await fetch(`${BACKEND_URL}/api/simplify_transcript`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: employeeText }),
        });

        const data = await res.json();
        if (res.ok && data.simplified) {
          setSimplifiedMap((prev) => ({ ...prev, [messageId]: data.simplified }));
        } else if (data.simplified) {
          setSimplifiedMap((prev) => ({ ...prev, [messageId]: data.simplified }));
        } else {
          console.warn('Simplify API returned no simplified text', data);
        }
      } catch (err) {
        console.error('Error simplifying transcript:', err);
      } finally {
        setSimplifyLoadingMap((prev) => ({ ...prev, [messageId]: false }));
      }
    };

    // Heuristic jargon/idiom detector. Returns true when a message likely contains jargon/idiom
    const detectJargon = (text?: string): boolean => {
      if (!text) return false;
      const normalized = text.toLowerCase();

      // Common acronyms / technical tokens (expand as needed)
      const jargonKeywords = [
        'asap', 'sla', 'pto', 'ooto', 'api', 'sdk', 'oom', 'rto', 'ci/cd', 'ci', 'cd', 'pr', 'repo',
        'latency', 'throughput', 'bandwidth', 'kubectl', 'k8s', 'docker', 'terraform', 'oauth', 'jwt',
        'merge', 'buildkite', 'jenkins', 'circleci', 'gitlab', 'github', 'soniox', 'wav2vec', 'phi-3.5',
        // idioms / colloquial phrases that user wants simplified
        'hit the hay', 'gonna', 'lemme', 'ain\'t', 'wanna', 'gotta'
      ];

      for (const kw of jargonKeywords) {
        if (normalized.includes(kw)) return true;
      }

      // Detect all-caps acronyms (e.g., "SLA", "API") of length 2-6
      if (/\b[A-Z]{2,6}\b/.test(text)) return true;

      // Detect tokens with slashes or dots common in technical shorthand (e.g., "CI/CD", "v1.2")
      if (/[\w\-]+\/[\w\-]+/.test(text) || /\bv?\d+\.\d+\b/.test(text)) return true;

      // Fallback: detect uncommon characters or many non-word chars (likely code or jargon)
      if (/[_<>\{\}\$\|\\]/.test(text)) return true;

      return false;
    };

    // When localMessages update, auto-trigger simplification for employee messages containing jargon
    useEffect(() => {
      if (!localMessages || localMessages.length === 0) return;

      localMessages.forEach((m) => {
        if (m.sender !== 'Employee') return;
        // If we've already got a simplified result, skip
        if (simplifiedMap[m.id]) return;

        const lastProcessedText = processedJargonMap[m.id] || '';
        // If we've already processed this exact text, skip
        if (lastProcessedText === m.text) return;

        // If jargon detected, trigger simplify and mark as processed
        if (detectJargon(m.text)) {
          // mark as processed immediately to avoid duplicate requests
          setProcessedJargonMap((prev) => ({ ...prev, [m.id]: m.text }));
          void handleSimplifyEmployeeTranscript(m.id);
        }
      });
    }, [localMessages, simplifiedMap, processedJargonMap]);

    // Update incident
    const updateIncidentAndCompleteCall = async (autoComplete: boolean = false): Promise<void> => {
      if (!autoComplete && (!showSummary || !workNotes.trim())) {
        await generateSummary();
        return;
      }

      if (!selectedTicket?.number || !workNotes.trim()) throw new Error('Incident number and work notes are required');

      setIsUpdating(true);
      setUpdateStatus(null);
      onLoadingChange?.(true, 'Updating incident...');

      try {
        const res = await fetch(`${BACKEND_URL}/api/close-incident`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            incident_number: selectedTicket.number,
            work_notes: workNotes.trim(),
          }),
        });

        const data = await res.json();

        if (res.ok) {
          setUpdateStatus({ type: 'success', message: data.message || 'Incident updated successfully' });

          setTimeout(async () => {
            if (!autoComplete) setShowSummary(false);
            setUpdateStatus(null);

            if (onCompleteCall) await onCompleteCall();
          }, 1000);
        } else {
          setUpdateStatus({ type: 'error', message: data.error || 'Failed to update incident' });
          onLoadingChange?.(false);
        }
      } catch (error) {
        setUpdateStatus({ type: 'error', message: 'Network error occurred while updating incident' });
        onLoadingChange?.(false);
        throw error;
      } finally {
        setIsUpdating(false);
      }
    };

    const handleCloseIncident = async () => {
      try {
        await updateIncidentAndCompleteCall();
      } catch (error) {
        console.error('Error updating incident:', error);
      }
    };

    useImperativeHandle(ref, () => ({
      generateSummary: async (autoComplete: boolean = false) => await generateSummary(autoComplete),
      updateIncidentAndCompleteCall: async (autoComplete: boolean = false) => await updateIncidentAndCompleteCall(autoComplete),
    }));

    const closeSummaryPopup = () => {
      setShowSummary(false);
      setUpdateStatus(null);
      onLoadingChange?.(false);
    };

    const scrollToBottom = () => {
      setIsAutoScroll(true);
      const vp = scrollAreaRef.current?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement | null;
      if (vp) {
        try {
          vp.scrollTo({ top: vp.scrollHeight, behavior: 'smooth' });
        } catch {
          vp.scrollTop = vp.scrollHeight;
        }
      }
    };

    return (
      <>
        <div className="flex flex-col h-full w-full flex-1 min-h-0 rounded-md" style={{ background: 'linear-gradient(160deg, #0d1117 0%, #131c2e 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
          <div className="flex items-center justify-between p-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-sm" style={{ color: '#f1f5f9' }}>
                  {mode === 'linguera' ? 'Translation' : 'Conversation'}
                </h3>
                {mode === 'linguera' && (
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                    style={pipelineStatus === 'running'
                      ? { background: 'rgba(16,185,129,0.2)', color: '#34d399' }
                      : pipelineStatus === 'starting' || pipelineStatus === 'stopping'
                        ? { background: 'rgba(234,179,8,0.2)', color: '#fbbf24' }
                        : pipelineStatus === 'error'
                          ? { background: 'rgba(239,68,68,0.2)', color: '#f87171' }
                          : { background: 'rgba(255,255,255,0.06)', color: '#94a3b8' }}
                  >
                    {pipelineStatus === 'running' ? '● Live' : pipelineStatus === 'starting' ? 'Starting...' : pipelineStatus === 'stopping' ? '○ Stopping...' : pipelineStatus === 'error' ? '● Error' : '○ Idle'}
                  </span>
                )}
              </div>
              {mode !== 'linguera' && selectedTicket?.short_description && (
                <p className="text-xs mt-1 truncate max-w-[200px]" style={{ color: 'rgba(255,255,255,0.45)' }}>{selectedTicket.short_description}</p>
              )}
            </div>
            {/* Right: translation toggle + KB article (stacked, both modes) */}
            <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
              <div className="flex items-center gap-1.5">
                {/* Refresh Devices button (only in Linguera mode) */}
                {mode === 'linguera' && (
                  <button
                    id="refreshDevicesBtn"
                    title="Scan for new or removed devices"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (pipelineStatus === 'running') {
                        toast({
                          title: "Cannot refresh devices",
                          description: "Please stop the active translation session first.",
                          variant: "destructive",
                        });
                        return;
                      }

                      const btn = e.currentTarget;
                      const icon = btn.querySelector('#refreshDevicesIcon') as HTMLElement;
                      const text = btn.querySelector('#refreshDevicesText') as HTMLElement;

                      btn.disabled = true;
                      if (icon) icon.style.animation = 'spin 0.7s linear infinite';
                      if (text) text.textContent = 'Wait…';

                      // Inject the spin keyframe once if not already present
                      if (!document.getElementById('refresh-spin-style')) {
                        const style = document.createElement('style');
                        style.id = 'refresh-spin-style';
                        style.textContent = '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
                        document.head.appendChild(style);
                      }

                      try {
                        // Call the backend API to refresh devices
                        const response = await fetch('http://localhost:4545/api/devices', { method: 'GET' });
                        if (response.ok) {
                          toast({
                            title: "Devices Refreshed",
                            description: "New earphones or hardware changes applied.",
                          });
                        } else {
                          toast({
                            title: "Refresh Failed",
                            description: "Backend failed to refresh the device list.",
                            variant: "destructive",
                          });
                        }
                      } catch (err) {
                        toast({
                          title: "Error",
                          description: "Could not connect to the backend.",
                          variant: "destructive",
                        });
                      } finally {
                        btn.disabled = false;
                        if (icon) icon.style.animation = '';
                        if (text) text.textContent = 'R';
                      }
                    }}
                    disabled={pipelineStatus === 'starting' || pipelineStatus === 'stopping'}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '4px 9px',
                      fontSize: '11px',
                      fontWeight: 600,
                      color: 'rgba(255, 255, 255, 0.7)',
                      background: 'rgba(255, 255, 255, 0.06)',
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                      borderRadius: '5px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      height: '24px' // match translation button height roughly
                    }}
                    onMouseEnter={(e) => {
                      if (!(e.currentTarget as HTMLButtonElement).disabled) {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
                        e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.2)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'rgba(255, 255, 255, 0.06)';
                      e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                    }}
                  >
                    <span id="refreshDevicesIcon" style={{ fontSize: '11px' }}>🔄</span>
                    <span id="refreshDevicesText">R</span>
                  </button>
                )}
                {/* Translation toggle */}
                {/* <button
                  id="translation-toggle-btn"
                  onClick={() => {
                    if (pipelineStatus === 'starting' || pipelineStatus === 'stopping') return;
                    userToggledRef.current = true;
                    if (mode === 'vqa') {
                      setMode('linguera');
                      setPipelineStatus('starting');
                    } else {
                      setMode('vqa');
                      setPipelineStatus('stopping');
                    }
                  }}
                  disabled={pipelineStatus === 'starting' || pipelineStatus === 'stopping'}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-full text-[11px] font-semibold transition-all duration-200 select-none disabled:opacity-50 disabled:cursor-not-allowed"
                  title={mode === 'linguera' ? 'Turn off translation' : 'Turn on translation'}
                  style={{
                    background: mode === 'linguera' ? 'rgba(5,150,105,0.18)' : 'rgba(255,255,255,0.06)',
                    border: `1px solid ${mode === 'linguera' ? 'rgba(16,185,129,0.4)' : 'rgba(255,255,255,0.1)'}`,
                    color: mode === 'linguera' ? '#34d399' : 'rgba(255,255,255,0.4)',
                  }}
                >
                  <span style={{ fontSize: 11 }}>🌐</span>
                  <span>Translation</span>
                  <span style={{ width: 26, height: 14, borderRadius: 9999, background: mode === 'linguera' ? '#059669' : 'rgba(255,255,255,0.15)', transition: 'background 0.25s', display: 'inline-flex', alignItems: 'center', padding: '0 2px', flexShrink: 0 }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#fff', display: 'inline-block', transform: mode === 'linguera' ? 'translateX(12px)' : 'translateX(0px)', transition: 'transform 0.25s cubic-bezier(.4,0,.2,1)', boxShadow: '0 1px 3px rgba(0,0,0,0.3)' }} />
                  </span>
                </button> */}
              </div>
              {/* KB articles removed as requested */}
            </div>
          </div>

          {/* ====================================================
              LINGUERA REAL-TIME TRANSLATION PANEL
              ==================================================== */}
          {mode === 'linguera' && (
            <div className="flex flex-col absolute inset-0">
              <div className="flex-1 min-h-0 overflow-hidden relative">
                <ScrollArea className="h-full w-full">
                <div className="p-3 space-y-3">
                  {/* Offline / Connecting banner */}
                  {lingueraStatus !== 'connected' && lingueraTranscripts.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-14 gap-3">
                      <div className="text-4xl">{lingueraStatus === 'connecting' ? '🔄' : '🌐'}</div>
                      <p className="text-sm font-semibold" style={{ color: '#f1f5f9' }}>
                        {lingueraStatus === 'connecting' ? 'Connecting to Linguera...' : 'Linguera Offline'}
                      </p>
                      <p className="text-xs text-center px-6" style={{ color: 'rgba(255,255,255,0.4)' }}>
                        {lingueraStatus === 'offline'
                          ? 'Start the Linguera backend (port 5000) and begin translation to see live transcripts here.'
                          : 'Please wait...'}
                      </p>
                    </div>
                  )}

                  {/* Combined: transcripts + AI suggestions sorted by time — mirrors VQA behaviour */}
                  {(() => {
                    const sortedTranscripts = [...lingueraTranscripts].sort((a, b) => {
                      let timeA = parseInt(a.entry_id.split('_')[1] || '');
                      if (isNaN(timeA)) timeA = new Date(a.timestamp).getTime();
                      let timeB = parseInt(b.entry_id.split('_')[1] || '');
                      if (isNaN(timeB)) timeB = new Date(b.timestamp).getTime();
                      return timeA - timeB;
                    });
                    const validTranscripts = sortedTranscripts.filter(entry => {
                      const cleanOrig = entry.original ? entry.original.replace(/<end>\s*/gi, '').trim() : '';
                      const cleanTrans = entry.translated ? entry.translated.replace(/<end>\s*/gi, '').trim() : '';
                      return cleanOrig || cleanTrans;
                    });
                    const allGuidance = [
                      ...lingueraGuidance,
                      ...guidanceMessages.filter(g => !lingueraGuidance.some(lg => lg.id === g.id)),
                    ];
                    const lingCombined = [
                      ...validTranscripts.map(entry => {
                        let sortKey = parseInt(entry.entry_id.split('_')[1] || '');
                        if (isNaN(sortKey)) sortKey = new Date(entry.timestamp).getTime();
                        return { kind: 'transcript' as const, entry, sortKey };
                      }),
                      ...allGuidance.map(g => ({
                        kind: 'guidance' as const,
                        g,
                        sortKey: g.id,
                      })),
                    ].sort((a, b) => a.sortKey - b.sortKey);

                    return lingCombined.map((item, index) => {
                      if (item.kind === 'guidance') {
                        const g = item.g;
                        return (
                          <div key={`g-${g.id}`} className="flex justify-center animate-in slide-in-from-bottom-4 fade-in duration-500">
                            {g.isThinking ? (
                              <div className="border rounded-full px-4 py-2 flex items-center gap-2 shadow-sm" style={{ background: '#1e293b', borderColor: 'rgba(255,255,255,0.12)' }}>
                                <div className="w-6 h-6 bg-gradient-to-br from-blue-500 to-purple-500 rounded-full flex items-center justify-center">
                                  <span className="text-white text-xs">🤖</span>
                                </div>
                                <div className="flex gap-1 items-center">
                                  <div className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ background: '#64748b', animationDelay: '-0.3s' }} />
                                  <div className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ background: '#64748b', animationDelay: '-0.15s' }} />
                                  <div className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ background: '#64748b' }} />
                                </div>
                              </div>
                            ) : (
                              <div className="max-w-[90%] rounded-md px-3 py-2 text-sm leading-tight"
                                style={{ background: 'linear-gradient(135deg, rgba(251,191,36,0.12) 0%, rgba(249,115,22,0.12) 100%)', border: '1px solid rgba(251,191,36,0.25)', color: '#e2e8f0' }}>
                                <div className="flex items-start gap-2">
                                  <div className="text-[14px] mt-0.5 animate-bounce">💡</div>
                                  <div className="flex-1">
                                    <div className="font-medium text-[13px]" style={{ color: '#fb923c' }}>AI Suggestion</div>
                                    <div className="text-[13px] mt-0.5">{g.text}</div>

                                    {/* Automation fix — same as VQA mode */}
                                    {(() => {
                                      const allGuidanceIds = lingCombined
                                        .filter(i => i.kind === 'guidance')
                                        .map(i => i.g.id);
                                      const isFirst = allGuidanceIds[0] === g.id;
                                      const shouldShowButton = isFirst && automationAvailable && !automationTriggered;
                                      if (!shouldShowButton) return null;
                                      return (
                                        <>
                                          <div className="text-[13px] text-gray-700 mt-2 font-medium">
                                            Looks like we have understood the issue. We have a few automation suggestions for you.
                                          </div>
                                          <button
                                            onClick={handleAutomationFix}
                                            disabled={agentAction.show || automationTriggered}
                                            className="mt-2 px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-lg hover:from-blue-700 hover:to-indigo-700 text-xs font-medium shadow-md hover:shadow-lg transition-all duration-200 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                                          >
                                            <CloudLightning className="w-4 h-4" />
                                            Execute Automated Fix
                                          </button>
                                        </>
                                      );
                                    })()}

                                    <div className="text-[11px] mt-1" style={{ color: 'rgba(255,255,255,0.3)' }}>{g.timestamp}</div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      }
                      const entry = item.entry;
                      const isLocal = entry.source === 'local';
                      const cleanOrig = entry.original ? entry.original.replace(/<end>\s*/gi, '').trim() : '';
                      const cleanTrans = entry.translated ? entry.translated.replace(/<end>\s*/gi, '').trim() : '';
                      const nextT = lingCombined.slice(index + 1).find(i => i.kind === 'transcript');
                      const isLastInSequence = !nextT || nextT.entry.source !== entry.source;
                      const alignClass = isLocal ? 'flex justify-end' : 'flex justify-start';
                      const animClass = isLocal ? 'animate-in slide-in-from-right-8 fade-in duration-300' : 'animate-in slide-in-from-left-8 fade-in duration-300';
                      const bgClass = isLocal ? 'text-white rounded-2xl rounded-br-sm shadow-sm' : 'rounded-2xl rounded-bl-sm shadow-sm';
                      const bgStyle = isLocal ? { background: '#1a56db' } : { background: '#1e293b', color: '#cbd5e1', border: '1px solid rgba(255,255,255,0.08)' };
                      return (
                        <div key={entry.entry_id} className={`${alignClass} ${animClass} mb-4`}>
                          <div className={`flex items-end gap-2 max-w-[85%] ${isLocal ? 'flex-row' : 'flex-row-reverse'}`}>
                            <div className="relative flex-1">
                              <div className={`px-3 py-2 text-sm transition-all duration-300 ${bgClass}`} style={bgStyle}>
                                <div className="text-[14px] flex flex-col items-start gap-1">
                                  {((entry.detected_lang && entry.detected_lang !== 'unknown') || !entry.is_final) && (
                                    <div className="flex items-center gap-2 mb-1">
                                      {entry.detected_lang && entry.detected_lang !== 'unknown' && (
                                        <span className="text-[10px]" style={{ color: 'rgba(255,255,255,0.45)' }}>[{entry.detected_lang}]</span>
                                      )}
                                      {!entry.is_final && (
                                        <span className="text-[10px] animate-pulse" style={{ color: '#94a3b8' }}>●</span>
                                      )}
                                    </div>
                                  )}
                                  {cleanOrig && <span className="leading-relaxed opacity-75 text-[13px]">{cleanOrig}</span>}
                                  {cleanOrig && cleanTrans && <div className="w-full my-1 border-t" style={{ borderColor: 'rgba(255,255,255,0.1)' }} />}
                                  {cleanTrans && <span className="leading-relaxed font-medium">{cleanTrans}</span>}
                                </div>
                                <div className={`text-[10px] mt-1.5 font-medium opacity-80 ${isLocal ? 'text-blue-100 text-right' : 'text-left'}`} style={isLocal ? {} : { color: 'rgba(255,255,255,0.35)' }}>
                                  {isLocal ? 'Agent' : 'Customer'} • {(() => {
                                    try {
                                      const ts = parseInt(entry.entry_id.split('_')[1] || '');
                                      const d = isNaN(ts) ? new Date(entry.timestamp) : new Date(ts);
                                      return d.toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' });
                                    } catch { return ''; }
                                  })()}
                                </div>
                              </div>
                            </div>
                            <div className={`relative flex-shrink-0 ${!isLastInSequence ? 'invisible' : ''}`} style={{ width: 32, height: 32 }}>
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center overflow-hidden shadow-sm relative ${isLocal ? 'bg-indigo-100 border border-indigo-200' : 'bg-gray-200 border border-gray-300'}`} style={{ zIndex: 1 }}>
                                {isLocal ? (
                                  <>
                                    <img src={`${import.meta.env.BASE_URL}agent-avatar.png`} alt="Agent Avatar" className="w-full h-full object-cover"
                                      onError={(e) => { e.currentTarget.style.display = 'none'; if (e.currentTarget.nextElementSibling) (e.currentTarget.nextElementSibling as HTMLElement).style.display = 'flex'; }} />
                                    <span className="text-base items-center justify-center w-full h-full flex" style={{ display: 'none' }}>🎧</span>
                                  </>
                                ) : (
                                  <>
                                    <img src={`${import.meta.env.BASE_URL}employee-avatar.png`} alt="Customer Avatar" className="w-full h-full object-cover"
                                      onError={(e) => { e.currentTarget.style.display = 'none'; if (e.currentTarget.nextElementSibling) (e.currentTarget.nextElementSibling as HTMLElement).style.display = 'flex'; }} />
                                    <span className="text-gray-500 font-bold text-[10px] items-center justify-center w-full h-full flex" style={{ display: 'none' }}>CUST</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()}
                  <div ref={(el) => (scrollAnchorRef.current = el)} />
                </div>
              </ScrollArea>
              </div>
            </div>
          )}

          {/* ====================================================
              VQA CONVERSATION PANEL (existing)
              ==================================================== */}
          {mode === 'vqa' && (
            <div className="flex flex-col h-full flex-1 min-h-0 w-full relative">
              <div className="flex-1 min-h-0 overflow-hidden relative" ref={scrollAreaRef}>
                <ScrollArea className="h-full w-full">
                <div className="p-3 space-y-2">
                  {selectedArticle && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-30">
                      <div className="bg-white rounded-xl shadow-2xl border border-gray-200 p-6 w-full max-w-2xl mx-4 relative">
                        <button
                          onClick={() => setSelectedArticle(null)}
                          className="absolute top-3 right-3 text-gray-500 hover:text-gray-700 text-lg font-bold"
                        >
                          ✖
                        </button>
                        <div className="mb-2">
                          <h4 className="font-semibold text-lg text-center">{selectedArticle.title}</h4>
                        </div>
                        <div className="text-base mb-3 mt-2 space-y-2 max-h-[60vh] overflow-y-auto">
                          {formatContentAsReact(selectedArticle.content)}
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedTicket && (
                    <div className="mb-4 pb-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h2 className="text-[16px] font-semibold mb-1.5 leading-relaxed" style={{ color: '#f1f5f9' }}>
                            {selectedTicket.number} - {selectedTicket.short_description || "Issue Description"}
                          </h2>
                            <div className="flex flex-wrap items-center gap-2">
                            <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
                            <span className="text-[13px] font-medium text-gray-400">Live Agent Assigned: <span className="text-white">{agentName || 'Current Agent'}</span></span>
                            {selectedTicket.category === 'Live Transfer' && teamsGraphConnected && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                Teams 1:1 Active ({(teamsGraphEmail || '').split('@')[0]})
                              </span>
                            )}
                            {selectedTicket.category === 'Live Transfer' && !teamsGraphConnected && onConnectTeamsGraph && (
                              <button
                                type="button"
                                onClick={onConnectTeamsGraph}
                                className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 cursor-pointer transition-colors"
                                title="Connect Microsoft Teams 1:1 Chat Bridge"
                              >
                                Connect Teams 1:1
                              </button>
                            )}
                          </div>
                        </div>
                        {selectedTicket.category === 'Live Transfer' && (
                          <button
                            type="button"
                            onClick={() => setSnDrawerOpen(p => !p)}
                            className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-blue-300 border border-slate-700 whitespace-nowrap cursor-pointer"
                          >
                            {snDrawerOpen ? 'Hide Ticket Fields' : 'ServiceNow & QA Fields'}
                          </button>
                        )}
                      </div>

                      {selectedTicket.category === 'Live Transfer' && snDrawerOpen && (
                        <div className="mt-3 p-3 rounded-lg bg-slate-900/90 border border-slate-700/80 grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Case Type / Category</label>
                            <select
                              value={snFields.category}
                              onChange={e => setSnFields({ ...snFields, category: e.target.value })}
                              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
                            >
                              <option value="inquiry">Inquiry / Help</option>
                              <option value="network">Network</option>
                              <option value="software">Software</option>
                              <option value="hardware">Hardware</option>
                              <option value="database">Database</option>
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Subcategory</label>
                            <input
                              value={snFields.subcategory}
                              onChange={e => setSnFields({ ...snFields, subcategory: e.target.value })}
                              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Configuration Item (CI)</label>
                            <input
                              value={snFields.cmdb_ci}
                              onChange={e => setSnFields({ ...snFields, cmdb_ci: e.target.value })}
                              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Priority</label>
                            <select
                              value={snFields.priority}
                              onChange={e => setSnFields({ ...snFields, priority: e.target.value })}
                              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
                            >
                              <option value="1 - Critical">1 - Critical</option>
                              <option value="2 - High">2 - High</option>
                              <option value="3 - Moderate">3 - Moderate</option>
                              <option value="4 - Low">4 - Low</option>
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Resolver Group</label>
                            <input
                              value={snFields.assignmentGroup}
                              onChange={e => setSnFields({ ...snFields, assignmentGroup: e.target.value })}
                              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Resolution Code</label>
                            <select
                              value={snFields.resolutionCode}
                              onChange={e => setSnFields({ ...snFields, resolutionCode: e.target.value })}
                              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
                            >
                              <option value="Solved (Permanently)">Solved (Permanently)</option>
                              <option value="Solved (Work Around)">Solved (Work Around)</option>
                              <option value="Resolved by Caller">Resolved by Caller</option>
                              <option value="Closed/Resolved by Caller">Closed/Resolved by Caller</option>
                            </select>
                          </div>
                          <div className="col-span-2 sm:col-span-3 flex items-center justify-end pt-1">
                            <button
                              type="button"
                              disabled={snSyncing}
                              onClick={async () => {
                                if (!onSyncServiceNowFields) return;
                                setSnSyncing(true);
                                await onSyncServiceNowFields(snFields);
                                setSnSyncing(false);
                                toast({ title: 'ServiceNow Updated', description: `Ticket ${selectedTicket.number} fields synced.` });
                              }}
                              className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {snSyncing ? 'Syncing...' : 'Save & Sync to ServiceNow'}
                            </button>
                          </div>
                        </div>
                      )}

                      {existingTicketsList !== null && (
                        <div className="mt-2.5 p-2.5 rounded-lg bg-slate-900/80 border border-blue-500/30 text-xs">
                          <div className="flex items-center justify-between text-blue-300 font-semibold mb-1">
                            <span>Existing Employee Tickets ({existingTicketsList.length})</span>
                            <button onClick={() => setExistingTicketsList(null)} className="text-slate-400 hover:text-white">✕</button>
                          </div>
                          {existingTicketsList.length === 0 ? (
                            <div className="text-slate-400 text-[11px]">No prior ServiceNow tickets found for this user.</div>
                          ) : (
                            <div className="space-y-1 max-h-24 overflow-y-auto">
                              {existingTicketsList.map((t, i) => (
                                <div key={i} className="text-[11px] text-slate-300 flex items-center justify-between gap-2">
                                  <span className="font-mono text-blue-400">{t.number}</span>
                                  <span className="truncate flex-1">{t.short_description}</span>
                                  <span className="text-slate-400">{t.state}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {combined.length === 0 && (
                    <div className="flex items-center justify-center py-8">
                      <p className="text-sm" style={{ color: 'rgba(255,255,255,0.4)' }}>Waiting for conversation to start...</p>
                    </div>
                  )}

                  {combined.map((it: any, index: number) => {
                    const isGuidance = it.type === 'guidance';
                    const isAgent = !isGuidance && it.sender === 'Agent';
                    const isEmployee = !isGuidance && it.sender === 'Employee';

                    if (isGuidance) {
                      const isFirstSuggestion = combined.filter((x: any) => x.type === 'guidance')[0]?.id === it.id;
                      const shouldShowButton = isFirstSuggestion && automationAvailable && !automationTriggered;

                      if (it.isThinking) {
                        return (
                          <div key={`${it.id}-thinking`} className="my-2 animate-in fade-in duration-300">
                            <div className="flex gap-2 items-center text-gray-400 text-sm italic">
                              🤖 AI is thinking...
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={it.id} className="my-4 p-4 rounded-md animate-in fade-in duration-300" style={{ background: 'rgba(251,146,60,0.05)', borderLeft: '3px solid #fb923c' }}>
                          <div className="font-semibold text-[13px] text-orange-400 mb-1">AI Suggestion</div>
                          <div className="text-[14px] text-gray-300 leading-relaxed">{it.text}</div>
                          {shouldShowButton && (
                            <button
                              onClick={handleAutomationFix}
                              disabled={agentAction.show || automationTriggered}
                              className="mt-3 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 text-xs font-medium shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              Execute Automated Fix
                            </button>
                          )}
                        </div>
                      );
                    }

                    // ChatGPT Corporate Style Text Rendering
                    const messageComplexity = complexityMap[it.id];
                    const isComplex = messageComplexity?.is_complex || false;
                    const showTooltip = !isAgent && isComplex && hoveredMessage === it.id;

                    let ticketDate = new Date(it.timestamp);
                    if (isNaN(ticketDate.getTime()) && typeof it.timestamp === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(it.timestamp)) {
                      const today = new Date();
                      const [hours, minutes, seconds] = it.timestamp.split(':');
                      today.setHours(parseInt(hours, 10));
                      today.setMinutes(parseInt(minutes, 10));
                      today.setSeconds(parseInt(seconds, 10));
                      ticketDate = today;
                    }

                    let formattedDate = ticketDate.toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true
                    });
                    
                    if (formattedDate.includes('Invalid')) {
                        formattedDate = (it.displayTime || it.timestamp);
                    }

                    const emotionLabel = it.emotion 
                      ? (it.emotion.charAt(0).toUpperCase() + it.emotion.slice(1)) 
                      : 'Neutral';
                      
                    const emotionColor = emotionLabel === 'Positive' ? '#22c55e' : emotionLabel === 'Negative' ? '#ef4444' : '#94a3b8';

                    return (
                      <div key={it.id} className="mb-6 animate-in fade-in duration-300 w-full flex flex-col">
                        <div className={`flex gap-4 w-full ${isAgent ? 'justify-end' : 'justify-start'}`}>
                          
                          {/* Employee or Bot Avatar (only on left) */}
                          {!isAgent && (
                            <div className={`w-8 h-8 mt-1 rounded-full flex-shrink-0 flex items-center justify-center border shadow-sm overflow-hidden ${it.sender === 'ACT FAST IT HELP' || it.sender === 'IT Support Copilot' ? 'border-purple-400 bg-purple-950 text-purple-200' : 'border-blue-700 bg-blue-900'}`}>
                              {it.sender === 'ACT FAST IT HELP' || it.sender === 'IT Support Copilot' ? (
                                <span className="text-sm">🤖</span>
                              ) : (
                                <img src={`${import.meta.env.BASE_URL}employee-avatar.png`} alt="Employee" className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement!.innerHTML = '🎧'; }} />
                              )}
                            </div>
                          )}
                          
                          {/* Agent Avatar (only on right) */}
                          {isAgent && (
                            <div className="w-8 h-8 mt-1 rounded-full flex-shrink-0 flex items-center justify-center border border-gray-600 bg-gray-700 shadow-sm overflow-hidden order-last">
                              <img src={`${import.meta.env.BASE_URL}agent-avatar.png`} alt="Agent" className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement!.innerHTML = '🧑‍💻'; }} />
                            </div>
                          )}

                          {/* Message Content */}
                          <div className={`flex flex-col max-w-[75%] ${isAgent ? 'items-end' : 'items-start'}`}>
                            
                            {/* Employee / Bot Header (Name, Time) */}
                            {!isAgent && (
                              <div className="flex items-center gap-2 mb-1 ml-1">
                                <span className={`text-[13px] font-bold ${it.sender === 'ACT FAST IT HELP' || it.sender === 'IT Support Copilot' ? 'text-purple-300' : 'text-gray-100'}`}>
                                  {it.sender === 'ACT FAST IT HELP' || it.sender === 'IT Support Copilot' ? 'ACT FAST IT HELP (Bot Diagnostic)' : 'Employee'}
                                </span>
                                <span className="text-[11px] text-gray-400 font-medium">
                                  {formattedDate}
                                </span>
                              </div>
                            )}

                            {/* Agent Header (Name, Time) */}
                            {isAgent && (
                              <div className="flex items-center justify-end gap-2 mb-1 mr-1">
                                <span className="text-[11px] text-gray-400 font-medium">
                                  {formattedDate}
                                </span>
                                <span className="text-[13px] font-bold text-gray-100">
                                  Agent (You)
                                </span>
                              </div>
                            )}

                            {/* Bubble */}
                            <div 
                              className="text-[13px] leading-relaxed relative w-full bg-transparent text-gray-200 px-1 py-1 whitespace-pre-wrap"
                              onMouseEnter={() => !isAgent && isComplex && setHoveredMessage(it.id)}
                              onMouseLeave={() => setHoveredMessage(null)}
                            >
                              {it.text}
                              
                              {/* Tooltip for complex transcripts */}
                              {showTooltip && (
                                <div className="absolute left-0 bottom-full mb-2 w-64 bg-gray-900 border border-blue-500/30 shadow-2xl rounded-lg z-[60] animate-in fade-in zoom-in-95 duration-200">
                                  <div className="p-3">
                                    <div className="flex items-center gap-2 mb-2 pb-2 border-b border-gray-700/50">
                                      <CloudLightning className="w-4 h-4 text-blue-400" />
                                      <span className="text-xs font-semibold text-blue-100 uppercase tracking-wider">AI Context</span>
                                    </div>
                                    <div className="text-sm text-gray-300 leading-relaxed">
                                      {messageComplexity?.explanation || 'Technical language or idiom detected.'}
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={(el) => (scrollAnchorRef.current = el)} />
                </div>
              </ScrollArea>

              {!isAutoScroll && (
                <div className="absolute left-1/2 bottom-20 -translate-x-1/2 z-50 pointer-events-auto">
                  <button
                    onClick={scrollToBottom}
                    className="bg-white/70 backdrop-blur-md shadow-lg border border-gray-300/50 rounded-full p-3 transition-all duration-300 hover:bg-white/90 hover:shadow-xl hover:scale-110 flex items-center justify-center group"
                    aria-label="Scroll to bottom"
                    style={{ outline: 'none' }}
                  >
                    <ChevronDown
                      size={24}
                      className="text-blue-600 drop-shadow-md group-hover:text-blue-700 transition-colors"
                      strokeWidth={2.5}
                    />
                  </button>
                </div>
              )}

              {/* Chat Input Box */}
              </div>
              {selectedTicket?.category === 'Live Transfer' && (
                <div className="p-3 bg-[#0d1117] border-t border-gray-800/50 flex-shrink-0 w-full flex justify-center pb-2 relative z-20">
                <div className="w-full relative">
                  {/* Corporate Quick Chat Shortcuts */}
                  <div className="flex flex-wrap items-center gap-1.5 mb-2">
                    {CQA_CHAT_SHORTCUTS.map((sc) => (
                      <button
                        key={sc.cmd}
                        type="button"
                        onClick={() => {
                          setChatInput(sc.message);
                          setSelectedShortcutIdx(0);
                          chatTextareaRef.current?.focus();
                        }}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-800/90 hover:bg-blue-900/50 text-slate-200 hover:text-blue-200 border border-slate-700 hover:border-blue-500/50 transition-colors cursor-pointer"
                        title={sc.message}
                      >
                        <span className="font-mono text-blue-400 font-semibold mr-1">{sc.cmd}</span>
                        <span className="text-slate-300">- {sc.label}</span>
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const slashMatch = chatInput.match(/(?:^|\s)(\/[a-z]*)$/i);
                    const query = slashMatch ? slashMatch[1].toLowerCase() : '';
                    const matchingShortcuts = query
                      ? CQA_CHAT_SHORTCUTS.filter((s) => s.cmd.startsWith(query))
                      : [];
                    const clampedIdx = matchingShortcuts.length > 0
                      ? Math.min(selectedShortcutIdx, matchingShortcuts.length - 1)
                      : 0;

                    const applyShortcut = (sc: (typeof CQA_CHAT_SHORTCUTS)[number]) => {
                      const next = chatInput.replace(/(?:^|\s)\/[a-z]*$/i, (full) =>
                        (full.startsWith(' ') ? ' ' : '') + sc.message
                      );
                      setChatInput(next);
                      setSelectedShortcutIdx(0);
                      chatTextareaRef.current?.focus();
                    };

                    return (
                      <>
                        {matchingShortcuts.length > 0 && (
                          <div className="mb-1.5 rounded-xl bg-[#161b22] border border-blue-500/40 shadow-2xl overflow-hidden">
                            {matchingShortcuts.map((sc, idx) => (
                              <button
                                key={sc.cmd}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  applyShortcut(sc);
                                }}
                                className={`w-full text-left px-3 py-1.5 flex items-center justify-between gap-3 text-xs transition-colors cursor-pointer ${
                                  idx === clampedIdx ? 'bg-blue-600/30 text-white' : 'text-slate-300 hover:bg-slate-800'
                                }`}
                              >
                                <span className="font-mono font-bold text-blue-400 flex-shrink-0">{sc.cmd}</span>
                                <span className="truncate text-slate-200 flex-1">{sc.message}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        {/* Main Input Area */}
                        <div className="flex bg-[#212121] rounded-2xl border border-gray-700 focus-within:border-gray-500 transition-all items-end p-2 shadow-lg">
                          <textarea
                            ref={chatTextareaRef}
                            placeholder="Message as Agent (You)... Type / for shortcuts (/gm, /ga, /ge, /greet, /wait, /resolved)"
                            value={chatInput}
                            onChange={(e) => {
                              const expanded = expandCqaShortcutText(e.target.value);
                              setChatInput(expanded);
                              setSelectedShortcutIdx(0);
                            }}
                            onKeyDown={(e) => {
                              if (matchingShortcuts.length > 0) {
                                if (e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  setSelectedShortcutIdx((clampedIdx + 1) % matchingShortcuts.length);
                                  return;
                                }
                                if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  setSelectedShortcutIdx((clampedIdx - 1 + matchingShortcuts.length) % matchingShortcuts.length);
                                  return;
                                }
                                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                                  e.preventDefault();
                                  applyShortcut(matchingShortcuts[clampedIdx]);
                                  return;
                                }
                              }
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                const finalMsg = expandCqaShortcutText(chatInput).trim();
                                if (finalMsg && onSendMessage) {
                                  onSendMessage(finalMsg);
                                  setChatInput('');
                                }
                              }
                            }}
                            className="bg-transparent border-none text-gray-100 text-[13px] w-full focus:outline-none resize-none px-3 py-1.5 min-h-[36px] max-h-32 custom-scrollbar"
                            rows={1}
                            style={{ lineHeight: '1.5' }}
                          />
                          <button
                            onClick={() => {
                              const finalMsg = expandCqaShortcutText(chatInput).trim();
                              if (finalMsg && onSendMessage) {
                                onSendMessage(finalMsg);
                                setChatInput('');
                              }
                            }}
                            disabled={!chatInput.trim()}
                            className={`p-2 rounded-xl flex-shrink-0 transition-all ${chatInput.trim() ? 'bg-white text-black hover:bg-gray-200 cursor-pointer' : 'bg-gray-700 text-gray-500 cursor-not-allowed'}`}
                            title="Send Message"
                          >
                            <Send className="w-5 h-5" />
                          </button>
                        </div>
                      </>
                    );
                  })()}
                  <div className="flex items-center justify-between mt-2 px-1">
                    <div className="text-[11px] text-gray-500">
                      Press Enter to send, Shift + Enter for new line. AI Sentiment Analysis updates live.
                    </div>
                    {/* End Conversation moved to top header */}
                  </div>
                </div>
              </div>
              )}
            </div>
          )}
        </div>

        {agentAction.show && (
          <div className="fixed top-4 right-4 z-[60] animate-in slide-in-from-top-2 duration-300">
            <div className="bg-white rounded-xl shadow-2xl border-2 border-blue-500 w-96 overflow-hidden">
              <div
                className={`px-4 py-3 flex items-center gap-3 ${agentAction.status === 'initiating'
                  ? 'bg-gradient-to-r from-blue-500 to-indigo-500'
                  : agentAction.status === 'analyzing'
                    ? 'bg-gradient-to-r from-purple-500 to-pink-500'
                    : agentAction.status === 'executing'
                      ? 'bg-gradient-to-r from-orange-500 to-yellow-500'
                      : agentAction.status === 'success'
                        ? 'bg-gradient-to-r from-green-500 to-emerald-500'
                        : agentAction.status === 'info'
                          ? 'bg-gradient-to-r from-gray-500 to-slate-500'
                          : 'bg-gradient-to-r from-red-500 to-orange-500'
                  }`}
              >
                <div className="relative">
                  {agentAction.status === 'initiating' && <Loader2 className="w-6 h-6 text-white animate-spin" />}
                  {agentAction.status === 'analyzing' && <CloudLightning className="w-6 h-6 text-white animate-pulse" />}
                  {agentAction.status === 'executing' && <CloudLightning className="w-6 h-6 text-white animate-bounce" />}
                  {(agentAction.status === 'success' || agentAction.status === 'error' || agentAction.status === 'info') && (
                    <X className="w-6 h-6 text-white" />
                  )}
                </div>
                <div className="flex-1 text-white font-semibold text-sm">{agentAction.message}</div>
                <button
                  onClick={() => setAgentAction({ show: false, status: 'initiating', message: '' })}
                  className="text-white hover:opacity-70"
                  aria-label="Close"
                >
                  ✖
                </button>
              </div>
              <div className="px-4 py-3 text-sm text-gray-700 bg-gray-50 max-h-64 overflow-y-auto">
                {agentAction.details?.map((detail, index) => (
                  <div key={index} className="flex items-start gap-2 mb-1">
                    <span className="text-blue-500 mt-0.5">•</span>
                    <span className="flex-1">{detail}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {showSummary && (
          <div className="fixed inset-0 z-50 bg-black bg-opacity-50 flex items-start justify-center p-4 pt-8">
            <div className="bg-white rounded-lg shadow-2xl w-full max-w-3xl max-h-[80vh] flex flex-col">
              <div className="flex items-center justify-between p-4 border-b border-gray-200 flex-shrink-0">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Incident Summary & Work Notes</h2>
                  <div className="mt-1">
                    <p className="text-sm text-gray-600">
                      Incident: <span className="font-medium text-blue-600">{selectedTicket?.number}</span>
                    </p>
                    {selectedTicket?.short_description && (
                      <p className="text-sm text-gray-500 mt-1">{selectedTicket.short_description}</p>
                    )}
                  </div>
                </div>
                <button
                  onClick={closeSummaryPopup}
                  className="p-2 hover:bg-gray-100 rounded-full transition-colors"
                  disabled={isUpdating}
                >
                  <X className="w-6 h-6 text-gray-500" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-gray-900 mb-2">Conversation Summary</h3>
                  <div className="bg-gray-50 rounded-lg p-3 border border-gray-200 max-h-20 overflow-y-auto custom-scrollbar">
                    {summaryLoading ? (
                      <div className="flex items-center justify-center py-8">
                        <Loader2 className="w-6 h-6 animate-spin text-blue-600 mr-2" />
                        <span className="text-gray-600">Generating summary...</span>
                      </div>
                    ) : (
                      <p className="text-sm text-gray-700 whitespace-pre-wrap">{summary}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label htmlFor="workNotes" className="text-base font-semibold text-gray-900 mb-2 block">
                    Work Notes
                  </label>
                  <textarea
                    id="workNotes"
                    value={workNotes}
                    onChange={(e) => setWorkNotes(e.target.value)}
                    placeholder="Enter work notes to update the incident..."
                    className="w-full h-28 p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none text-sm custom-scrollbar"
                    disabled={isUpdating}
                  />
                </div>

                {updateStatus && (
                  <div
                    className={`p-4 rounded-lg border ${updateStatus.type === 'success'
                      ? 'bg-green-50 border-green-200 text-green-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                  >
                    <p className="text-sm font-medium">{updateStatus.message}</p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 p-4 border-t border-gray-200 flex-shrink-0">
                <button
                  onClick={closeSummaryPopup}
                  className="px-4 py-2 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors disabled:opacity-50"
                  disabled={isUpdating}
                >
                  Cancel
                </button>
                <button
                  onClick={handleCloseIncident}
                  disabled={isUpdating || !workNotes.trim()}
                  className="px-6 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 disabled:cursor-not-allowed text-white rounded-lg transition-colors flex items-center gap-2"
                >
                  {isUpdating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Updating...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      Update & Complete Call
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  },
);

TranscriptPanel.displayName = 'TranscriptPanel';
export default TranscriptPanel;
