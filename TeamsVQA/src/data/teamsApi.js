const jsonFetch = async (url, options = {}) => {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  if (!res.ok) {
    const errorText = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(errorText);
      msg = parsed.error || msg;
    } catch { }
    throw new Error(msg);
  }
  return res.json();
};

export const teamsApi = {
  getProfile: () => jsonFetch('/api/teams/profile'),

  listSessions: () => jsonFetch('/api/sessions'),

  getSession: (id) => jsonFetch(`/api/sessions/${id}`),

  createSession: (title, message) =>
    jsonFetch('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ title, message })
    }),

  respond: (sessionId, message) =>
    jsonFetch('/api/chat/respond', {
      method: 'POST',
      body: JSON.stringify({ sessionId, message })
    }),

  // CQA / VQA Live Transfer
  getCqaRequests: () => jsonFetch('/api/cqa/requests'),

  getCqaRequest: (id) => jsonFetch(`/api/cqa/requests/${id}`),

  createCqaTransfer: (sessionId, issue, employeeName, employeeEmail) =>
    jsonFetch('/api/cqa/requests', {
      method: 'POST',
      body: JSON.stringify({
        sessionId,
        issue,
        employeeName,
        employeeEmail,
        channel: 'Microsoft Teams'
      })
    }),

  sendCqaMessage: (requestId, text, role = 'employee') =>
    jsonFetch(`/api/cqa/requests/${requestId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text, role })
    }),

  closeCqaTransfer: (requestId) =>
    jsonFetch(`/api/cqa/requests/${requestId}/close`, {
      method: 'PATCH'
    })
};
