import React from 'react';
import AgentProfile from '@/components/dashboard/AgentProfile';
import EmployeeInfo from '@/components/dashboard/EmployeeInfo';
import PendingTickets from '@/components/dashboard/PendingTickets';

interface ProgressStep {
  id: string;
  label: string;
  checked: boolean;
}

interface PreviousCall {
  id: number;
  team: string;
  duration: string;
}

interface PendingTicket {
  category: string;
  number: string;
  opened_at: string;
  priority: string;
  short_description: string;
  state: string;
  urgency: string;
}

interface LeftColumnProps {
  agentProfile: {
    name: string;
    role: string;
    location: string;
    email: string;
    employeeId: string;
  };
  progressSteps: ProgressStep[];
  sentimentScore: number;
  previousCalls: PreviousCall[];
  pendingTickets: PendingTicket[];
  notes: string;
  onToggleStep: (id: string, checked: boolean) => void;
  onSaveNotes: (newNotes: string) => void;
  ticketsLoading?: boolean;
  ticketsError?: string | null;
  onSelectTicket?: (ticket: PendingTicket) => void;
  selectedTicketId?: string;
  onSelectKbArticles?: (ticket: PendingTicket) => void;
  employeeLoading?: boolean;
  employeeError?: string | null;
  onEmployeeSelect?: (employee: { email: string; employee_number: string; name: string }) => void;
  userEmail: string;
  onRefreshTickets: () => void;
  onCollapse?: () => void;
  onOpenDialer?: () => void;
  onAcceptTransfer?: (id: number) => void;
  onRejectTransfer?: (id: number) => void;
}

const LeftColumn: React.FC<LeftColumnProps> = ({
  agentProfile,
  progressSteps,
  sentimentScore,
  previousCalls,
  pendingTickets,
  notes,
  onToggleStep,
  onSaveNotes,
  ticketsLoading,
  ticketsError,
  onSelectTicket,
  selectedTicketId,
  onSelectKbArticles,
  employeeLoading,
  employeeError,
  onEmployeeSelect,
  userEmail,
  onRefreshTickets,
  onCollapse,
  onOpenDialer,
  onAcceptTransfer,
  onRejectTransfer
}) => {
  const loading = typeof ticketsLoading === 'boolean' ? ticketsLoading : false;
  const error = typeof ticketsError === 'string' ? ticketsError : null;

  return (
    <div className="col-span-12 md:col-span-2 h-full min-h-0 flex flex-col gap-4 overflow-hidden relative">
      {/* Collapse button removed */}
      <EmployeeInfo
        name={agentProfile.name}
        email={agentProfile.email}
        employeeId={agentProfile.employeeId}
        loading={employeeLoading || false}
        error={employeeError}
        onEmployeeSelect={onEmployeeSelect}
        showSearch={true}
      />
      <PendingTickets
        tickets={pendingTickets}
        loading={loading}
        error={error}
        onSelectTicket={onSelectTicket}
        selectedTicketId={selectedTicketId}
        onSelectKbArticles={onSelectKbArticles}
        userEmail={userEmail}
        onRefreshTickets={onRefreshTickets}
        onOpenDialer={onOpenDialer}
        onAcceptTransfer={onAcceptTransfer}
        onRejectTransfer={onRejectTransfer}
      />
      {/* RiskPanel removed from here */}
    </div>
  );
};

export default LeftColumn;