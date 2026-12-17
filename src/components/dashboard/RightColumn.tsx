import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import TranscriptPanel from '@/components/dashboard/TranscriptPanel';
import CompleteCallButton from '@/components/dashboard/CompleteCallButton';
import LiveCallQueue from '@/components/dashboard/LiveCallQueue';
import { BACKEND_URL } from "@/hooks/useVoiceAnalysis";
import { LiveTransferRequest } from '@/hooks/useTransferRequests';

interface Message {
  id: number;
  sender: 'Agent' | 'Employee';
  text: string;
  timestamp: string;
}

interface KBArticle {
  id: number;
  title: string;
  content: string;
  category: string;
  sys_id?: string;
}

interface RightColumnProps {
  messages: Message[];
  riskLevel: string;
  customerTone: string;
  issueComplexity: string;
  issueComplexityLoading?: boolean;
  resolutionTime: string;
  progressValue: number;
  onCompleteCall: () => Promise<void> | void;
  selectedTicket?: {
    number: string;
    short_description?: string;
    state?: string;
    category?: string;
  } | null;
  onRefreshDashboard?: () => Promise<void> | void;
  leftCollapsed?: boolean;
  sessionId?: string;
  isMuted?: boolean;
  isCallActive?: boolean;
  queueStatus?: 'on_queue' | 'off_queue';
  incomingCall?: {
    session: any;
    callerId: string;
    sdk: any;
  } | null;
  onAnswerCall?: () => void;
  onRejectCall?: () => void;
  agentName?: string;
}

interface RightColumnExtraProps {
  articles?: KBArticle[];
  onCopyLink?: (id: number) => void;
  onSendMessage?: (text: string) => void;
  onEmployeeMessage?: (text: string) => void;
  onCloseRequest?: () => void;
  dashboardMode?: 'VQA' | 'CQA';
  userEmail?: string;
  transferRequests?: LiveTransferRequest[];
  onAcceptTransferRequest?: (req: LiveTransferRequest) => void;
  onRejectTransferRequest?: (id: number) => void;
  onSyncServiceNowFields?: (fields: Record<string, string>) => Promise<void> | void;
  onLookupExistingTickets?: () => Promise<any[]>;
  onMarkKbUsed?: (title: string) => void;
  teamsGraphConnected?: boolean;
  teamsGraphEmail?: string | null;
  onConnectTeamsGraph?: () => void;
}

const RightColumn: React.FC<RightColumnProps & RightColumnExtraProps> = ({
  messages,
  riskLevel,
  customerTone,
  issueComplexity,
  issueComplexityLoading,
  resolutionTime,
  progressValue,
  onCompleteCall,
  selectedTicket,
  onRefreshDashboard,
  articles,
  onCopyLink,
  leftCollapsed = false,
  sessionId,
  isMuted,
  isCallActive = false,
  queueStatus,
  incomingCall,
  onAnswerCall,
  onRejectCall,
  onSendMessage,
  onEmployeeMessage,
  onCloseRequest,
  agentName,
  dashboardMode = 'VQA',
  userEmail,
  transferRequests = [],
  onAcceptTransferRequest,
  onRejectTransferRequest,
  onSyncServiceNowFields,
  onLookupExistingTickets,
  onMarkKbUsed,
  teamsGraphConnected = false,
  teamsGraphEmail = null,
  onConnectTeamsGraph
}) => {
  // Active right column view: 'queue' or 'conversation'
  const [activeView, setActiveView] = useState<'queue' | 'conversation'>('queue');
  const pendingQueueCount = (transferRequests || []).filter(r => r.status === 'pending').length;

  // Check if a call or transfer is actively accepted/ongoing
  const isAcceptedLiveCall = Boolean(
    (isCallActive || (selectedTicket as any)?.state === 'Accepted') &&
    (selectedTicket?.category === 'Live Transfer' || Boolean(selectedTicket))
  );

  // Synchronize activeView according to the exact business rules:
  // 1. If mic is unmuted (isMuted is false) -> user is speaking or preparing to talk -> show Conversation
  // 2. If a call is actively accepted and in progress -> show Conversation
  // 3. Otherwise (base dashboard state with mic muted and no ongoing accepted call) -> ALWAYS show Live Call Queue!
  useEffect(() => {
    if (isMuted === false || isAcceptedLiveCall) {
      setActiveView('conversation');
    } else {
      setActiveView('queue');
    }
  }, [isMuted, isAcceptedLiveCall]);
  const [knowledgeArticles, setKnowledgeArticles] = useState<KBArticle[]>([]);
  const [fetchingArticles, setFetchingArticles] = useState(false);

  // Create ref for TranscriptPanel to access generateSummary function
  const transcriptPanelRef = useRef<{
    generateSummary: (autoComplete?: boolean) => Promise<string>;
    updateIncidentAndCompleteCall: (autoComplete?: boolean) => Promise<void>;
  }>(null);

  // Loading states for the complete call process
  const [isCompleteCallLoading, setIsCompleteCallLoading] = useState(false);
  const [completeCallLoadingText, setCompleteCallLoadingText] = useState("Processing...");
  const [completeCallError, setCompleteCallError] = useState<string | null>(null);

  // Fetch knowledge articles when ticket changes
  useEffect(() => {
    // If parent provided articles prop, prefer that and skip fetch
    if (articles && articles.length > 0) {
      setKnowledgeArticles(articles);
      setFetchingArticles(false);
      return;
    }

    if (!selectedTicket?.short_description) {
      setKnowledgeArticles([]);
      return;
    }

    setFetchingArticles(true);
    fetch(`${BACKEND_URL}/api/kb_articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      },
      body: JSON.stringify({
        searchTerm: selectedTicket.short_description
      })
    })
      .then(async res => {
        if (!res.ok) {
          throw new Error(`HTTP error! status: ${res.status}`);
        }
        const data = await res.json();
        console.log('Fetched knowledge articles:', data);
        if (data.articles) {
          setKnowledgeArticles(data.articles.map((article: any, idx: number) => ({
            id: idx + 1,
            title: article.title || article.short_description || 'Untitled',
            content: article.content || article.text || '',
            category: article.category || 'General',
            sys_id: article.sys_id || ''
          })));
        } else {
          console.warn('No articles found in response:', data);
          setKnowledgeArticles([]);
        }
      })
      .catch(error => {
        console.error('Error fetching knowledge articles:', error);
        setKnowledgeArticles([]);
      })
      .finally(() => setFetchingArticles(false));
  }, [selectedTicket?.number]);

  // Keep local knowledgeArticles in sync if parent supplies articles later
  useEffect(() => {
    if (articles) {
      setKnowledgeArticles(articles);
    }
  }, [articles]);

  // ✅ FIXED: Complete Call handler - Generate Summary First and Auto-Complete
  const handleCompleteCallWithSummary = async () => {
    setIsCompleteCallLoading(true);
    setCompleteCallError(null);

    try {
      setCompleteCallLoadingText("Generating summary...");

      if (transcriptPanelRef.current) {
        // Pass true to bypass popup
        const summary = await transcriptPanelRef.current.generateSummary(true);

        if (!selectedTicket?.number) {
          // Auto-create ticket
          setCompleteCallLoadingText("Creating incident...");
          const backendUrl = import.meta.env.VITE_BACKEND_URL || "http://localhost:5000";
          const url = `${backendUrl}/api/create_ticket?email=${encodeURIComponent(userEmail || '')}`;
          
          const title = summary.split('\n')[0].substring(0, 50) || "New Incident";
          
          const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              caller: userEmail,
              short_description: title,
              description: summary,
              category: "inquiry",
              contact_type: "phone",
              state: 1, // New state
              impact: 2,
              urgency: 2,
            }),
          });

          if (response.ok) {
             setCompleteCallLoadingText("Completing call...");
             await onCompleteCall();
             if (onRefreshDashboard) {
               await onRefreshDashboard();
             }
             
             setCompleteCallLoadingText("Call completed successfully!");
             setTimeout(() => {
               setIsCompleteCallLoading(false);
               setCompleteCallLoadingText("Processing...");
             }, 1500);
          } else {
             throw new Error("Failed to create ticket");
          }
        } else {
          // If ticket exists, just update it and complete
          setCompleteCallLoadingText("Updating incident...");
          await transcriptPanelRef.current.updateIncidentAndCompleteCall(true);
          setIsCompleteCallLoading(false);
        }
      }
    } catch (error: any) {
      console.error("Error generating summary or completing call:", error);
      setCompleteCallError(`Failed to complete call: ${error?.message || "Unknown error"}. Please try again.`);
      setIsCompleteCallLoading(false);
    }
  };

  // Function to handle the complete call process after incident update
  const handleCompleteCallAfterUpdate = async () => {
    setIsCompleteCallLoading(true);
    setCompleteCallError(null);

    try {
      // Step 2: Complete Call Process
      setCompleteCallLoadingText("Completing call...");
      await onCompleteCall();

      // Step 3: Refresh Dashboard
      if (onRefreshDashboard) {
        setCompleteCallLoadingText("Refreshing dashboard...");
        await onRefreshDashboard();
      }

      setCompleteCallLoadingText("Call completed successfully!");

      // Reset loading after a brief success message and return to Queue view
      setTimeout(() => {
        setIsCompleteCallLoading(false);
        setCompleteCallLoadingText("Processing...");
        setActiveView('queue');
      }, 1500);

    } catch (error) {
      console.error("Error completing call:", error);
      setCompleteCallError("Failed to complete call process. Please try again.");
      setIsCompleteCallLoading(false);
      alert("Failed to complete call process. Please try again.");
    }
  };

  const handleLoadingChange = useCallback((loading: boolean, text?: string) => {
    if (text) setCompleteCallLoadingText(text);
  }, []);

  const memoizedTranscriptPanel = useMemo(() => (
    <TranscriptPanel
      ref={transcriptPanelRef}
      messages={messages}
      selectedTicket={selectedTicket}
      knowledgeArticles={knowledgeArticles}
      onCompleteCall={handleCompleteCallAfterUpdate}
      onLoadingChange={handleLoadingChange}
      sessionId={sessionId}
      isMuted={isMuted}
      onSendMessage={onSendMessage}
      onEmployeeMessage={onEmployeeMessage}
      onCloseRequest={onCloseRequest}
      agentName={agentName}
      onSyncServiceNowFields={onSyncServiceNowFields}
      onLookupExistingTickets={onLookupExistingTickets}
      onMarkKbUsed={onMarkKbUsed}
      teamsGraphConnected={teamsGraphConnected}
      teamsGraphEmail={teamsGraphEmail}
      onConnectTeamsGraph={onConnectTeamsGraph}
    />
  ), [
    messages,
    selectedTicket?.number,
    knowledgeArticles,
    handleCompleteCallAfterUpdate,
    handleLoadingChange,
    sessionId,
    isMuted,
    onSendMessage,
    onEmployeeMessage,
    onCloseRequest,
    onSyncServiceNowFields,
    onLookupExistingTickets,
    onMarkKbUsed,
    teamsGraphConnected,
    teamsGraphEmail,
    onConnectTeamsGraph
  ]);

  return (
    <div
      style={{
        gridColumn: dashboardMode === 'CQA' ? (leftCollapsed ? 'span 9' : 'span 7') : (leftCollapsed ? 'span 5' : 'span 3'),
        order: dashboardMode === 'CQA' ? 2 : 3,
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
        gap: '8px',
      }}
    >
      {/* ── Active Queue Panel ── */}
      {queueStatus === 'on_queue' && (
        <div style={{
          background: 'linear-gradient(135deg, rgba(30,58,95,0.4) 0%, rgba(26,86,219,0.2) 100%)',
          borderRadius: '12px', padding: '12px 16px',
          border: '1px solid rgba(59,130,246,0.3)',
          display: 'flex', flexDirection: 'column', gap: '8px',
          flexShrink: 0
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#22c55e', animation: 'pulseDot 1.5s infinite' }} />
              <span style={{ fontSize: '12px', fontWeight: 600, color: '#93c5fd', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Active Queue</span>
            </div>
            <span style={{ fontSize: '11px', color: '#6b7280' }}>Listening for calls</span>
          </div>

          {incomingCall ? (
            <div style={{
              background: 'rgba(15,23,42,0.6)', borderRadius: '8px', padding: '10px 12px',
              border: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center',
              justifyContent: 'space-between', gap: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <span style={{ fontSize: '18px', animation: 'ringShake 0.5s infinite alternate', display: 'inline-block' }}>📞</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 500 }}>INCOMING CALL</div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{incomingCall.callerId}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                <button
                  onClick={onRejectCall}
                  style={{ background: '#ef4444', color: '#fff', border: 'none', borderRadius: '6px', padding: '5px 10px', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                >Reject</button>
                <button
                  onClick={onAnswerCall}
                  style={{ background: '#22c55e', color: '#fff', border: 'none', borderRadius: '6px', padding: '5px 10px', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                >Answer</button>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: '12px', color: '#94a3b8', fontStyle: 'italic', padding: '4px 0' }}>
              No calls currently in queue.
            </div>
          )}
          <style>{`
            @keyframes pulseDot {
              0% { opacity: 0.4; transform: scale(0.95); }
              50% { opacity: 1; transform: scale(1.1); }
              100% { opacity: 0.4; transform: scale(0.95); }
            }
            @keyframes ringShake {
              0% { transform: rotate(-15deg); }
              100% { transform: rotate(15deg); }
            }
          `}</style>
        </div>
      )}

      {/* Either Live Queue or Conversation Panel */}
      {pendingQueueCount > 0 && activeView === 'conversation' && (
        <button
          type="button"
          onClick={() => setActiveView('queue')}
          style={{
            background: 'rgba(59,130,246,0.16)',
            border: '1px solid rgba(59,130,246,0.4)',
            borderRadius: '8px',
            padding: '6px 12px',
            color: '#93c5fd',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0,
          }}
        >
          <span>Live Call Queue ({pendingQueueCount} waiting)</span>
          <span>View Queue →</span>
        </button>
      )}
      {activeView === 'queue' && isAcceptedLiveCall && (
        <button
          type="button"
          onClick={() => setActiveView('conversation')}
          style={{
            background: 'rgba(16,185,129,0.14)',
            border: '1px solid rgba(16,185,129,0.35)',
            borderRadius: '8px',
            padding: '6px 12px',
            color: '#6ee7b7',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0,
          }}
        >
          <span>← Back to Active Conversation</span>
          <span>{selectedTicket?.number || 'Chat'}</span>
        </button>
      )}
      {activeView === 'queue' ? (
        <div style={{ flex: 1, overflow: 'hidden', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <LiveCallQueue
            queue={transferRequests || []}
            onAccept={(req) => {
              if (onAcceptTransferRequest) {
                onAcceptTransferRequest(req);
              }
              setActiveView('conversation');
            }}
            onReject={(id) => {
              if (onRejectTransferRequest) {
                onRejectTransferRequest(id);
              }
            }}
          />
        </div>
      ) : (
        <>
          {/* Transcript Panel - expands with flex: 1 */}
          <div style={{ flex: 1, overflow: 'hidden', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {memoizedTranscriptPanel}
          </div>

          {/* Complete Call Button - auto height (Hidden in CQA mode) */}
          {dashboardMode !== 'CQA' && (
            <div style={{ flexShrink: 0 }}>
              {completeCallError && (
                <div className="mb-1 p-3 bg-red-50 border border-red-200 text-red-800 rounded-lg text-sm">
                  {completeCallError}
                  <button onClick={() => setCompleteCallError(null)} className="ml-2 text-red-600 underline text-xs">
                    Dismiss
                  </button>
                </div>
              )}
              <CompleteCallButton
                onClick={handleCompleteCallWithSummary}
                isLoading={isCompleteCallLoading}
                loadingText={completeCallLoadingText}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default RightColumn;