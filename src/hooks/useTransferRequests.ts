import { useState, useEffect, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5989';
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5989';

export interface CqaMessage {
  id: number;
  role: 'user' | 'agent' | 'system' | 'employee' | 'assistant' | 'bot';
  content?: string;
  text?: string;
  createdAt: string;
}

export interface LiveTransferRequest {
  id: number;
  ticketId?: string;
  userName?: string;
  userEmail?: string;
  employeeName?: string;
  employeeEmail?: string;
  issue: string;
  status: 'pending' | 'accepted' | 'rejected' | 'completed';
  createdAt: string;
  channel?: string;
  chatName?: string;
  postId?: number;
  subject?: string;
  messages?: CqaMessage[];
  _serverUrl?: string;
}

const DEFAULT_CQA_SERVER = (import.meta.env.VITE_CQA_SERVER_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');

const CQA_SERVERS = [
  DEFAULT_CQA_SERVER
];

async function fetchFromAllServers(endpoint: string, options?: RequestInit): Promise<LiveTransferRequest[]> {
  const allResults: LiveTransferRequest[] = [];
  const seenIds = new Set<string>();

  await Promise.all(
    CQA_SERVERS.map(async (serverUrl) => {
      try {
        const res = await fetch(`${serverUrl}${endpoint}`, options);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            for (const item of data) {
              const dedupeKey = `${item.id}_${item.employeeEmail || ''}_${item.issue || ''}`;
              if (!seenIds.has(dedupeKey)) {
                seenIds.add(dedupeKey);
                allResults.push({ ...item, _serverUrl: serverUrl });
              }
            }
          }
        }
      } catch {
        // Server might not be running on this port, ignore
      }
    })
  );

  return allResults;
}

async function sendRequestToCqa(endpoint: string, options?: RequestInit, preferServer?: string): Promise<Response> {
  const servers = preferServer
    ? [preferServer, ...CQA_SERVERS.filter((s) => s !== preferServer)]
    : CQA_SERVERS;

  let lastResponse: Response | null = null;
  for (const server of servers) {
    try {
      const res = await fetch(`${server}${endpoint}`, options);
      if (res.ok) return res;
      lastResponse = res;
    } catch {
      // try next
    }
  }

  // Also try through local Vite proxy
  try {
    const res = await fetch(endpoint, options);
    if (res.ok) return res;
    lastResponse = res;
  } catch {}

  if (lastResponse) return lastResponse;
  throw new Error(`Failed to send ${endpoint} to any CQA server`);
}

export const useTransferRequests = () => {
  const [requests, setRequests] = useState<LiveTransferRequest[]>([]);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [activeCqaServer, setActiveCqaServer] = useState<string>(DEFAULT_CQA_SERVER);

  // Fetch initial requests
  useEffect(() => {
    let isMounted = true;
    const fetchRequests = async () => {
      try {
        const data = await fetchFromAllServers('/api/cqa/requests');
        if (!isMounted) return;
        if (data.length > 0) {
          setRequests(data);
          const srv = data.find(d => d._serverUrl)?._serverUrl;
          if (srv) setActiveCqaServer(srv);
        } else {
          // Check if local proxy returns anything
          try {
            const fallbackRes = await fetch('/api/cqa/requests');
            if (fallbackRes.ok) {
              const fallbackData = await fallbackRes.json();
              if (Array.isArray(fallbackData) && isMounted) {
                setRequests(fallbackData);
              }
            } else if (isMounted) {
              setRequests([]);
            }
          } catch {
            if (isMounted) setRequests([]);
          }
        }
      } catch (error) {
        console.error('Error fetching live transfers:', error);
      }
    };

    fetchRequests();
    // Poll every 2 seconds for faster updates
    const interval = setInterval(fetchRequests, 2000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  const updateStatus = useCallback(async (id: number, status: string, extraBody?: any) => {
    try {
      let endpoint = '';
      if (status === 'accepted') endpoint = 'accept';
      else if (status === 'rejected') endpoint = 'reject';
      else if (status === 'completed') endpoint = 'close';

      const currentReq = requests.find((r) => r.id === id);
      const targetServer = currentReq?._serverUrl || activeCqaServer;

      const response = await sendRequestToCqa(`/api/cqa/requests/${id}/${endpoint}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: extraBody ? JSON.stringify(extraBody) : undefined
      }, targetServer);

      if (response && response.ok) {
        const resultData = await response.json().catch(() => null);
        // Optimistic update
        setRequests((prev) => prev.map((r) => r.id === id ? { ...r, status: status as any } : r));
        return resultData;
      }
    } catch (error) {
      console.error('Error updating live transfer status:', error);
    }
    return null;
  }, [requests, activeCqaServer]);

  const acceptRequest = useCallback((id: number) => {
    return updateStatus(id, 'accepted');
  }, [updateStatus]);

  const rejectRequest = useCallback((id: number) => {
    return updateStatus(id, 'rejected');
  }, [updateStatus]);

  const closeRequest = useCallback((id: number, payload?: { agentName?: string; serviceNowFields?: Record<string, any> }) => {
    return updateStatus(id, 'completed', payload);
  }, [updateStatus]);

  const sendTelemetry = useCallback(async (transferId: number, payload: Record<string, any>) => {
    try {
      const currentReq = requests.find((r) => r.id === transferId);
      const targetServer = currentReq?._serverUrl || activeCqaServer;
      const res = await sendRequestToCqa(`/api/cqa/requests/${transferId}/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, targetServer);
      if (res.ok) return await res.json();
    } catch (err) {
      console.error('Error sending CQA telemetry:', err);
    }
    return null;
  }, [requests, activeCqaServer]);

  const fetchExistingTickets = useCallback(async (transferId: number) => {
    try {
      const currentReq = requests.find((r) => r.id === transferId);
      const targetServer = currentReq?._serverUrl || activeCqaServer;
      const res = await sendRequestToCqa(`/api/cqa/requests/${transferId}/existing-tickets`, {
        method: 'GET'
      }, targetServer);
      if (res.ok) return await res.json();
    } catch (err) {
      console.error('Error fetching existing tickets:', err);
    }
    return { tickets: [], count: 0 };
  }, [requests, activeCqaServer]);

  const sendMessage = useCallback(async (transferId: number, content: string, role: string) => {
    try {
      const currentReq = requests.find((r) => r.id === transferId);
      const targetServer = currentReq?._serverUrl;

      const response = await sendRequestToCqa(`/api/cqa/requests/${transferId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: content, role })
      }, targetServer);

      if (response && response.ok) {
        const updatedReq = await response.json();
        // Optimistic update: backend returns full serialized request with messages array
        setRequests((prev) =>
          prev.map((r) => {
            if (r.id === transferId) {
              if (Array.isArray(updatedReq?.messages)) {
                return { ...r, messages: updatedReq.messages };
              }
              const msgs = r.messages || [];
              if (!msgs.find((m) => m.id === updatedReq.id)) {
                return { ...r, messages: [...msgs, updatedReq] };
              }
            }
            return r;
          })
        );
      }
    } catch (error) {
      console.error('Error sending message:', error);
    }
  }, [requests]);

  return { requests, acceptRequest, rejectRequest, closeRequest, sendMessage, sendTelemetry, fetchExistingTickets, activeCqaServer };
};
