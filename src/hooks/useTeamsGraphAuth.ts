import { useState, useEffect, useCallback, useRef } from 'react';
import { msalInstance } from '@/config/msal-config';

export const GRAPH_CHAT_SCOPES = [
  'User.Read',
  'User.ReadBasic.All',
  'Chat.Create',
  'ChatMessage.Send',
  'Chat.Read',
];

const REFRESH_LEAD_MS = 5 * 60 * 1000; // Refresh 5 minutes before token expiry
const BANNER_COUNTDOWN_SECONDS = 30;  // Auto-accept fallback banner after 30 seconds
const SILENT_RETRY_COOLDOWN_MS = 20000;

export interface TeamsGraphStatus {
  authenticated: boolean;
  agentEmail: string | null;
  agentName: string | null;
  expiresAt: string | null;
  authMode: string;
  expiringSoon: boolean;
  needsReauth: boolean;
  hasActiveChat: boolean;
  lastError: string | null;
}

export interface TokenRefreshBannerState {
  visible: boolean;
  reason: 'expiring' | 'expired' | 'consent_needed' | 'popup_blocked';
  secondsLeft: number;
  message: string;
  isRefreshing: boolean;
  autoAcceptedWaitingClick: boolean;
}

interface UseTeamsGraphAuthOptions {
  activeCqaServer: string;
  agentEmail?: string | null;
  hasActiveSession: boolean;
  onNotify?: (opts: { title: string; description: string; variant?: 'default' | 'destructive' }) => void;
}

export function useTeamsGraphAuth({
  activeCqaServer,
  agentEmail,
  hasActiveSession,
  onNotify,
}: UseTeamsGraphAuthOptions) {
  const [teamsGraphStatus, setTeamsGraphStatus] = useState<TeamsGraphStatus>({
    authenticated: false,
    agentEmail: null,
    agentName: null,
    expiresAt: null,
    authMode: 'none',
    expiringSoon: false,
    needsReauth: false,
    hasActiveChat: false,
    lastError: null,
  });

  const [refreshBanner, setRefreshBanner] = useState<TokenRefreshBannerState | null>(null);

  const statusLoadedRef = useRef(false);
  const statusRef = useRef(teamsGraphStatus);
  statusRef.current = teamsGraphStatus;

  const refreshInFlightRef = useRef<Promise<boolean> | null>(null);
  const lastSilentAttemptRef = useRef(0);
  const dismissedForExpiryRef = useRef<string | null>(null);

  const pushAccessTokenToServer = useCallback(
    async (accessToken: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(`${activeCqaServer}/api/auth/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return { ok: false, error: data?.error || `HTTP ${res.status}` };
        }
        return { ok: true };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to reach TeamsVQA server';
        return { ok: false, error: message };
      }
    },
    [activeCqaServer]
  );

  const refreshTeamsGraphStatus = useCallback(async (): Promise<TeamsGraphStatus | null> => {
    try {
      const res = await fetch(`${activeCqaServer}/api/auth/status`);
      if (!res.ok) return null;
      const st = await res.json();
      statusLoadedRef.current = true;
      const next: TeamsGraphStatus = {
        authenticated: Boolean(st?.authenticated),
        agentEmail: st?.agentEmail || null,
        agentName: st?.agentName || null,
        expiresAt: st?.expiresAt || null,
        authMode: st?.authMode || 'none',
        expiringSoon: Boolean(st?.expiringSoon),
        needsReauth: Boolean(st?.needsReauth),
        hasActiveChat: Boolean(st?.hasActiveChat),
        lastError: st?.lastError || null,
      };
      setTeamsGraphStatus(next);
      return next;
    } catch {
      return null;
    }
  }, [activeCqaServer]);

  const getLoggedInAgentAccount = useCallback(() => {
    const active = msalInstance.getActiveAccount();
    if (active) return active;
    const all = msalInstance.getAllAccounts();
    if (all.length === 0) return null;
    if (agentEmail) {
      const matched = all.find((a) => (a.username || '').toLowerCase() === agentEmail.toLowerCase());
      if (matched) return matched;
    }
    return all[0];
  }, [agentEmail]);

  const openOAuthFallbackPopup = useCallback(() => {
    const account = getLoggedInAgentAccount();
    const activeEmail = account?.username || agentEmail || '';
    const hintParam = activeEmail ? `?login_hint=${encodeURIComponent(activeEmail)}` : '';
    const cqaOAuthBase = (activeCqaServer || 'http://localhost:3002').replace('127.0.0.1', 'localhost');
    window.open(`${cqaOAuthBase}/api/auth/login${hintParam}`, 'teamsGraphOAuth', 'width=540,height=660');
  }, [activeCqaServer, agentEmail, getLoggedInAgentAccount]);

  const showConfirmationBanner = useCallback(
    (reason: TokenRefreshBannerState['reason'], message: string, autoAcceptedWaitingClick = false) => {
      setRefreshBanner((prev) => {
        if (prev?.visible && prev.reason === reason && prev.autoAcceptedWaitingClick === autoAcceptedWaitingClick) {
          return prev;
        }
        return {
          visible: true,
          reason,
          secondsLeft: BANNER_COUNTDOWN_SECONDS,
          message,
          isRefreshing: false,
          autoAcceptedWaitingClick,
        };
      });
    },
    []
  );

  const acquireAndPushAgentToken = useCallback(
    async ({
      forceRefresh = false,
      allowInteractive = false,
      fromBannerTimeout = false,
    }: {
      forceRefresh?: boolean;
      allowInteractive?: boolean;
      fromBannerTimeout?: boolean;
    } = {}): Promise<boolean> => {
      if (refreshInFlightRef.current) {
        return refreshInFlightRef.current;
      }

      const task = (async () => {
        const account = getLoggedInAgentAccount();

        // 1. Silent-first using the logged-in VQA agent's MSAL account
        if (account) {
          try {
            const silentRes = await msalInstance.acquireTokenSilent({
              account,
              scopes: GRAPH_CHAT_SCOPES,
              forceRefresh,
            });
            if (silentRes?.accessToken) {
              const pushed = await pushAccessTokenToServer(silentRes.accessToken);
              if (pushed.ok) {
                dismissedForExpiryRef.current = null;
                setRefreshBanner(null);
                await refreshTeamsGraphStatus();
                return true;
              }
            }
          } catch {
            // Silent failed; fall through to interactive or banner
          }
        }

        // 2. Interactive fallback (popup) when allowed
        if (allowInteractive) {
          try {
            const popupRes = account
              ? await msalInstance.acquireTokenPopup({
                  account,
                  scopes: GRAPH_CHAT_SCOPES,
                })
              : await msalInstance.loginPopup({
                  scopes: GRAPH_CHAT_SCOPES,
                  prompt: 'select_account',
                });

            if (popupRes?.accessToken) {
              const pushed = await pushAccessTokenToServer(popupRes.accessToken);
              if (pushed.ok) {
                dismissedForExpiryRef.current = null;
                setRefreshBanner(null);
                await refreshTeamsGraphStatus();
                onNotify?.({
                  title: 'Teams 1:1 Token Refreshed',
                  description: `Session preserved for ${popupRes.account?.username || 'agent'}.`,
                });
                return true;
              }
            }
          } catch (err: unknown) {
            const errObj = typeof err === 'object' && err !== null ? (err as { errorCode?: unknown; message?: unknown }) : {};
            const code = `${String(errObj.errorCode || '')} ${String(errObj.message || '')}`.toLowerCase();
            const isPopupBlocked =
              code.includes('popup_window_error') ||
              code.includes('block') ||
              code.includes('empty_window_error');

            if (fromBannerTimeout && isPopupBlocked) {
              showConfirmationBanner(
                'popup_blocked',
                'Auto-confirmed token refresh, but your browser blocked the sign-in popup. Click below to complete refresh without losing your active chat.',
                true
              );
              return false;
            }
          }
        }

        return false;
      })();

      refreshInFlightRef.current = task;
      try {
        return await task;
      } finally {
        refreshInFlightRef.current = null;
      }
    },
    [getLoggedInAgentAccount, pushAccessTokenToServer, refreshTeamsGraphStatus, onNotify, showConfirmationBanner]
  );

  /**
   * Called right when the agent accepts a request or sends a message.
   * Silently ensures an agent Graph token is pushed if available—never pops up an admin-consent dialog during Accept.
   */
  const ensureTeamsGraphOnAccept = useCallback(async (): Promise<boolean> => {
    const cached = statusRef.current;
    const account = getLoggedInAgentAccount();
    const currentAgentEmail = (account?.username || agentEmail || '').toLowerCase();
    const cachedAgentEmail = (cached.agentEmail || '').toLowerCase();
    const cachedSameAgent = !currentAgentEmail || !cachedAgentEmail || currentAgentEmail === cachedAgentEmail;
    const cachedExpiresAtMs = cached.expiresAt ? new Date(cached.expiresAt).getTime() : 0;

    if (
      cached.authenticated &&
      !cached.needsReauth &&
      (cached.authMode === 'oauth' || (!cached.expiringSoon && (!cachedExpiresAtMs || cachedExpiresAtMs - Date.now() > REFRESH_LEAD_MS))) &&
      cachedSameAgent
    ) {
      return true;
    }

    const latest = (await refreshTeamsGraphStatus()) || cached;
    const serverAgentEmail = (latest.agentEmail || '').toLowerCase();
    const sameAgent = !currentAgentEmail || !serverAgentEmail || currentAgentEmail === serverAgentEmail;

    if (latest.authenticated && !latest.needsReauth && (latest.authMode === 'oauth' || !latest.expiringSoon) && sameAgent) {
      return true;
    }

    // Silent-only on Accept/Send: do not block or trigger Entra admin-consent popups
    return acquireAndPushAgentToken({
      forceRefresh: latest.expiringSoon || latest.needsReauth || !sameAgent,
      allowInteractive: false,
    });
  }, [refreshTeamsGraphStatus, getLoggedInAgentAccount, agentEmail, acquireAndPushAgentToken]);

  const handleConnectTeamsGraph = useCallback(() => {
    // Open synchronously on user click so browsers never block the Microsoft OAuth popup
    openOAuthFallbackPopup();
  }, [openOAuthFallbackPopup]);

  const confirmAndRefreshToken = useCallback(
    async (fromBannerTimeout = false) => {
      if (!fromBannerTimeout && statusRef.current.authMode === 'oauth') {
        openOAuthFallbackPopup();
        setRefreshBanner(null);
        return false;
      }
      setRefreshBanner((prev) => (prev ? { ...prev, isRefreshing: true } : prev));
      // Try silent MSAL refresh first without triggering VQA app admin-consent popup
      const ok = await acquireAndPushAgentToken({
        forceRefresh: true,
        allowInteractive: false,
        fromBannerTimeout,
      });
      if (!ok) {
        if (!fromBannerTimeout) {
          // User explicitly clicked Confirm & Refresh: open TeamsVQA OAuth (uses GRAPH_CLIENT_ID)
          openOAuthFallbackPopup();
          setRefreshBanner(null);
          return false;
        }
        setRefreshBanner((prev) =>
          prev
            ? {
                ...prev,
                isRefreshing: false,
                autoAcceptedWaitingClick: true,
                reason: 'popup_blocked',
                message:
                  'Auto-confirmed token refresh. Click "Complete Refresh" to renew Microsoft sign-in without losing your active chat.',
              }
            : null
        );
      }
      return ok;
    },
    [acquireAndPushAgentToken, openOAuthFallbackPopup]
  );

  const dismissRefreshBanner = useCallback(() => {
    dismissedForExpiryRef.current = statusRef.current.expiresAt || 'manual';
    setRefreshBanner(null);
  }, []);

  // Poll backend auth status & listen for OAuth fallback completion
  useEffect(() => {
    refreshTeamsGraphStatus();
    const timer = setInterval(refreshTeamsGraphStatus, 10000);
    const onMsg = (ev: MessageEvent) => {
      if (ev?.data?.type === 'teams-graph-connected') {
        dismissedForExpiryRef.current = null;
        setRefreshBanner(null);
        refreshTeamsGraphStatus();
        onNotify?.({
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
  }, [refreshTeamsGraphStatus, onNotify]);

  // Initial silent token forwarding when VQA dashboard mounts
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const st = await refreshTeamsGraphStatus();
      if (cancelled) return;
      if (!st?.authenticated || st.expiringSoon || st.needsReauth) {
        await acquireAndPushAgentToken({ forceRefresh: Boolean(st?.expiringSoon || st?.needsReauth), allowInteractive: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshTeamsGraphStatus, acquireAndPushAgentToken]);

  // Proactive 5-minute pre-expiry silent refresh + fallback banner trigger
  useEffect(() => {
    const checkExpiryAndRefresh = async () => {
      const st = statusRef.current;
      // Backend OAuth mode uses its own refresh_token unless reauth is explicitly required
      if (st.authMode === 'oauth' && !st.needsReauth) return;

      const expiresAtMs = st.expiresAt ? new Date(st.expiresAt).getTime() : 0;
      const msLeft = expiresAtMs ? expiresAtMs - Date.now() : 0;
      const isExpiringSoon = Boolean(expiresAtMs && msLeft <= REFRESH_LEAD_MS);
      const shouldRecover = st.needsReauth || isExpiringSoon;

      if (!shouldRecover) return;
      // Only show expiry/reauth banner if a Graph token was already established (don't pester if never connected)
      if (!st.authenticated && !st.expiresAt) return;
      if (!hasActiveSession && !st.hasActiveChat && !st.authenticated) return;
      if (dismissedForExpiryRef.current && dismissedForExpiryRef.current === (st.expiresAt || 'manual') && !st.needsReauth) {
        return;
      }
      if (refreshBanner?.visible) return;

      const now = Date.now();
      if (now - lastSilentAttemptRef.current < SILENT_RETRY_COOLDOWN_MS) return;
      lastSilentAttemptRef.current = now;

      const refreshedSilently = await acquireAndPushAgentToken({
        forceRefresh: true,
        allowInteractive: false,
      });

      if (!refreshedSilently) {
        const reason = st.needsReauth || msLeft <= 0 ? 'expired' : 'expiring';
        const minsLeft = Math.max(0, Math.ceil(msLeft / 60000));
        showConfirmationBanner(
          reason,
          reason === 'expired'
            ? 'Your Teams 1:1 token expired. Confirm to refresh without losing your active chat session.'
            : `Your Teams 1:1 token expires in ~${minsLeft} min. Confirm to refresh without breaking connectivity.`
        );
      }
    };

    checkExpiryAndRefresh();
    const timer = setInterval(checkExpiryAndRefresh, 5000);
    return () => clearInterval(timer);
  }, [hasActiveSession, refreshBanner?.visible, acquireAndPushAgentToken, showConfirmationBanner]);

  // 30-second countdown on fallback banner; auto-accepts when timer expires
  useEffect(() => {
    if (
      !refreshBanner?.visible ||
      refreshBanner.isRefreshing ||
      refreshBanner.autoAcceptedWaitingClick ||
      refreshBanner.secondsLeft <= 0
    ) {
      return;
    }

    const interval = setInterval(() => {
      setRefreshBanner((prev) => {
        if (!prev || !prev.visible || prev.isRefreshing || prev.autoAcceptedWaitingClick || prev.secondsLeft <= 0) {
          return prev;
        }
        return { ...prev, secondsLeft: Math.max(0, prev.secondsLeft - 1) };
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [refreshBanner?.visible, refreshBanner?.isRefreshing, refreshBanner?.autoAcceptedWaitingClick, refreshBanner?.secondsLeft]);

  // Trigger auto-accept refresh cleanly when countdown hits 0
  useEffect(() => {
    if (
      refreshBanner?.visible &&
      refreshBanner.secondsLeft === 0 &&
      !refreshBanner.isRefreshing &&
      !refreshBanner.autoAcceptedWaitingClick
    ) {
      void confirmAndRefreshToken(true);
    }
  }, [
    refreshBanner?.visible,
    refreshBanner?.secondsLeft,
    refreshBanner?.isRefreshing,
    refreshBanner?.autoAcceptedWaitingClick,
    confirmAndRefreshToken,
  ]);

  return {
    teamsGraphStatus,
    refreshBanner,
    refreshTeamsGraphStatus,
    ensureTeamsGraphOnAccept,
    handleConnectTeamsGraph,
    confirmAndRefreshToken,
    dismissRefreshBanner,
  };
}
