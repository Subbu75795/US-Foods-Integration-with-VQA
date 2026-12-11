import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Polyfill for Genesys WebRTC SDK (which expects a Node 'global' object)
if (typeof window !== 'undefined') {
  (window as any).global = window;
}

// ─── Genesys OAuth Token Capture ──────────────────────────────────────────
// Genesys Implicit Grant redirects back to this page with the token in the
// URL hash: #access_token=...&state=genesys-dialer
// We capture it here (before React renders) and store it in localStorage,
// then clean the URL and navigate to the dashboard so the dialer can pick it up.
const hashParams = new URLSearchParams(window.location.hash.substring(1));
const genesysToken = hashParams.get('access_token');
const genesysState = hashParams.get('state');

if (genesysToken && genesysState === 'genesys-dialer') {
  console.log('[Genesys] Token captured from redirect...');

  if (window.opener && !window.opener.closed) {
    // ✅ We are in a popup — send token to parent and close popup
    console.log('[Genesys] Running in popup, sending token to parent window...');
    window.opener.postMessage({ genesys_token: genesysToken }, window.location.origin);
    window.close();
  } else {
    // Fallback: main window redirect (old behavior)
    localStorage.setItem('genesys_token', genesysToken);
    const basePath = window.location.pathname.replace(/\/?#.*$/, '');
    window.location.replace(basePath + '/index');
  }
}
// ─────────────────────────────────────────────────────────────────────────

import { datadogLogs } from '@datadog/browser-logs';

import { msalInitialized } from './config/msal-config';

try {
  datadogLogs.init({
    clientToken: 'pub071c27de17e76331a8ce7e497cb142d3',
    site: 'ap1.datadoghq.com',
    forwardErrorsToLogs: true,
    sessionSampleRate: 100
  });
  datadogLogs.logger.info('React Frontend successfully connected to Datadog!');
} catch (e) {
  console.warn('Datadog init skipped:', e);
}

const renderApp = () => {
  const rootEl = document.getElementById("root");
  if (rootEl && !rootEl.hasChildNodes()) {
    createRoot(rootEl).render(<App />);
  }
};

msalInitialized
  .then(renderApp)
  .catch((err) => {
    console.warn("MSAL initialization notice:", err);
    renderApp();
  });

// Guarantee render within 200ms so the screen is never left blank
setTimeout(renderApp, 200);
