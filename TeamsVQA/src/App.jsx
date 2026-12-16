import React, { useState, useEffect } from 'react';
import { TeamsAuthProvider, useTeamsAuth } from './context/TeamsAuthContext';
import TeamsLogin from './pages/TeamsLogin';
import TeamsTopBar from './components/layout/TeamsTopBar';
import TeamsIconRail from './components/layout/TeamsIconRail';
import TeamsChatList from './components/conversations/TeamsChatList';
import TeamsChatPanel from './components/chat/TeamsChatPanel';
import TeamsCallModal from './components/chat/TeamsCallModal';
import { teamsApi } from './data/teamsApi';

function TeamsMainApp() {
  const { user, isAuthenticated } = useTeamsAuth();
  const [activeTab, setActiveTab] = useState('chat');
  const [sessions, setSessions] = useState([]);
  const [selectedSession, setSelectedSession] = useState({ id: 1, title: 'VQA Support Assistant' });
  const [isCallOpen, setIsCallOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [vqaBridgeStatus, setVqaBridgeStatus] = useState('Checking...');

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3500);
  };

  // Check VQA Health on mount
  useEffect(() => {
    const checkBridge = async () => {
      try {
        const res = await fetch('/api/health');
        if (res.ok) setVqaBridgeStatus('Connected');
        else setVqaBridgeStatus('Offline');
      } catch {
        setVqaBridgeStatus('Standby');
      }
    };
    checkBridge();
    const interval = setInterval(checkBridge, 8000);
    return () => clearInterval(interval);
  }, []);

  const handleNewChat = async () => {
    try {
      const newSess = await teamsApi.createSession('New Teams Support Query', '');
      setSelectedSession(newSess);
      showToast('Started new Microsoft Teams support session');
    } catch {
      showToast('New session ready');
    }
  };

  if (!isAuthenticated) {
    return <TeamsLogin onLoginSuccess={() => showToast('Signed in as SA20608882@wipro.com')} />;
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#f0f2f5] font-sans antialiased text-[#242424]">
      {/* Microsoft Teams Top Header */}
      <TeamsTopBar onStartCall={() => setIsCallOpen(true)} vqaStatus={vqaBridgeStatus} />

      {/* Main Split Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Leftmost Microsoft Teams Icon Rail */}
        <TeamsIconRail
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onStartCall={() => setIsCallOpen(true)}
        />

        {/* Middle: Conversations List */}
        <TeamsChatList
          sessions={sessions}
          selectedSessionId={selectedSession?.id}
          onSelectSession={(id) => setSelectedSession({ id, title: 'VQA Support Assistant' })}
          onNewChat={handleNewChat}
        />

        {/* Right: Active Chat Panel */}
        <TeamsChatPanel
          session={selectedSession}
          user={user}
          onStartCall={() => setIsCallOpen(true)}
          onNotify={showToast}
        />
      </div>

      {/* Teams Audio/Voice Call Simulation Window */}
      <TeamsCallModal
        isOpen={isCallOpen}
        onClose={() => {
          setIsCallOpen(false);
          showToast('Teams call ended. Audio telemetry saved to VQA session.');
        }}
        user={user}
        agentName="VQA Quality Assurance Specialist"
      />

      {/* Notification Toast */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl bg-[#242424] px-4 py-2.5 text-xs font-semibold text-white shadow-2xl border border-gray-700 animate-in fade-in slide-in-from-bottom-2 duration-200">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <TeamsAuthProvider>
      <TeamsMainApp />
    </TeamsAuthProvider>
  );
}
