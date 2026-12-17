import React, { useState, useMemo } from "react";

interface Ticket {
  category: string;
  number: string;
  opened_at: string;
  priority: string;
  short_description: string;
  state: string;
  urgency: string;
}

interface PendingTicketsProps {
  tickets: Ticket[];
  loading?: boolean;
  error?: string | null;
  onSelectTicket?: (ticket: Ticket | null) => void;
  selectedTicketId?: string | null;
  onSelectKbArticles?: (ticket: Ticket) => void;
  userEmail: string;
  onRefreshTickets: () => void;
  onOpenDialer?: () => void;
  onAcceptTransfer?: (id: number) => void;
  onRejectTransfer?: (id: number) => void;
}

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  message: string;
  type?: "success" | "error" | "warning";
}

const Modal: React.FC<ModalProps> = ({ isOpen, onClose, title, message, type = "success" }) => {
  if (!isOpen) return null;

  const iconColors = {
    success: "text-green-600",
    error: "text-red-600",
    warning: "text-yellow-600",
  };

  const bgColors = {
    success: "bg-green-100",
    error: "bg-red-100",
    warning: "bg-yellow-100",
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 transition-opacity duration-300">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full mx-4 transform transition-all duration-300 scale-100">
        <div className="p-6">
          <div className="flex items-center mb-4">
            <div className={`flex-shrink-0 w-12 h-12 rounded-full ${bgColors[type]} flex items-center justify-center mr-4`}>
              {type === "success" && (
                <svg className={`w-6 h-6 ${iconColors[type]}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                </svg>
              )}
              {type === "error" && (
                <svg className={`w-6 h-6 ${iconColors[type]}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              )}
              {type === "warning" && (
                <svg className={`w-6 h-6 ${iconColors[type]}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              )}
            </div>
            <h3 className="text-lg font-semibold text-gray-900">{title}</h3>
          </div>
          <p className="text-gray-600 mb-6 ml-16">{message}</p>
          <div className="flex justify-end">
            <button
              onClick={onClose}
              className="px-6 py-2.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-colors duration-200"
            >
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const CreateTicketForm: React.FC<{
  onCreate: (fields: any) => void;
  onCancel: () => void;
  isSubmitting: boolean;
}> = ({ onCreate, onCancel, isSubmitting }) => {
  const [formData, setFormData] = useState({
    short_description: "",
    category: "",
    priority: "3",
    urgency: "2",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreate(formData);
  };

  return (
    <div className="h-full overflow-y-auto custom-scrollbar">
      <form onSubmit={handleSubmit} className="space-y-3 p-4 bg-white">
        <div className="mb-4">
          <h4 className="text-lg font-bold text-gray-900">Create New Ticket</h4>
          <p className="text-xs text-gray-500 mt-1">Fill in the details below to create a new support ticket</p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Short Description <span className="text-red-500">*</span>
            </label>
            <input
              required
              type="text"
              value={formData.short_description}
              onChange={(e) => setFormData({ ...formData, short_description: e.target.value })}
              className="w-full px-3 py-2 text-sm text-gray-900 bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 placeholder-gray-400"
              placeholder="Describe the issue..."
              disabled={isSubmitting}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Category</label>
            <input
              type="text"
              value={formData.category}
              onChange={(e) => setFormData({ ...formData, category: e.target.value })}
              className="w-full px-3 py-2 text-sm text-gray-900 bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 placeholder-gray-400"
              placeholder="e.g., inquiry, request, incident"
              disabled={isSubmitting}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Priority</label>
              <select
                value={formData.priority}
                onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                className="w-full px-3 py-2 text-sm text-gray-900 bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200"
                disabled={isSubmitting}
              >
                <option value="1">Critical</option>
                <option value="2">High</option>
                <option value="3">Moderate</option>
                <option value="4">Low</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Urgency</label>
              <select
                value={formData.urgency}
                onChange={(e) => setFormData({ ...formData, urgency: e.target.value })}
                className="w-full px-3 py-2 text-sm text-gray-900 bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200"
                disabled={isSubmitting}
              >
                <option value="1">High</option>
                <option value="2">Medium</option>
                <option value="3">Low</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex gap-2 pt-3 sticky bottom-0 bg-white pb-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex-1 bg-blue-600 text-white px-3 py-2 text-sm rounded-lg font-semibold hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-all duration-200 shadow-sm hover:shadow-md"
          >
            {isSubmitting ? (
              <span className="flex items-center justify-center">
                <svg className="animate-spin h-4 w-4 mr-1.5" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                Creating...
              </span>
            ) : (
              "Create Ticket"
            )}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="flex-1 bg-white text-gray-700 px-3 py-2 text-sm rounded-lg font-semibold border border-gray-300 hover:bg-gray-50 hover:border-gray-400 disabled:bg-gray-100 disabled:cursor-not-allowed transition-all duration-200"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
};

const PendingTickets: React.FC<PendingTicketsProps> = ({
  tickets = [],
  loading = false,
  error = null,
  onSelectTicket,
  selectedTicketId,
  onSelectKbArticles,
  userEmail,
  onRefreshTickets,
  onOpenDialer,
  onAcceptTransfer,
  onRejectTransfer,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    type: "success" | "error" | "warning";
  }>({
    isOpen: false,
    title: "",
    message: "",
    type: "success",
  });

  const [activeFilter, setActiveFilter] = useState<'Active' | 'Closed'>('Active');

  // Filter tickets based on search term and active filter
  const filteredTickets = useMemo(() => {
    let list = Array.isArray(tickets) ? [...tickets] : [];

    // 1. Filter by Active vs Closed tab
    if (activeFilter === 'Active') {
      // Exclude Closed and Completed tickets
      list = list.filter(t => {
        const s = (t?.state || '').toLowerCase();
        return s !== 'closed' && s !== 'completed';
      });

      // Helper to match ticket ID flexibly
      const matchTicket = (ticketNum?: string, targetId?: string | null) => {
        if (!ticketNum || !targetId) return false;
        if (ticketNum === targetId) return true;
        const numA = parseInt(ticketNum.replace(/\D/g, ''), 10);
        const numB = parseInt(targetId.replace(/\D/g, ''), 10);
        if (!isNaN(numA) && !isNaN(numB)) {
          const rawA = numA >= 10000 ? numA - 10000 : numA;
          const rawB = numB >= 10000 ? numB - 10000 : numB;
          return rawA === rawB;
        }
        return false;
      };

      // Strict sort order:
      // Priority 1: Currently ongoing/accepted ticket that was accepted recently or selected
      // Priority 2: Other Accepted tickets (sorted newest first)
      // Priority 3: Pending tickets (waiting for agent)
      // Priority 4: Rejected tickets (whichever live agent rejected)
      list.sort((a, b) => {
        // Ongoing / selected ticket always strictly on top
        const isSelectedA = selectedTicketId && matchTicket(a?.number, selectedTicketId) ? 1 : 0;
        const isSelectedB = selectedTicketId && matchTicket(b?.number, selectedTicketId) ? 1 : 0;
        if (isSelectedA !== isSelectedB) return isSelectedB - isSelectedA;

        const getRank = (t: Ticket) => {
          const s = (t?.state || '').toLowerCase();
          if (s === 'accepted') return 0;
          if (s === 'pending') return 1;
          if (s === 'rejected') return 2;
          return 3;
        };
        const rankA = getRank(a);
        const rankB = getRank(b);
        if (rankA !== rankB) return rankA - rankB;

        // Within same rank: newest activity or opened time first
        const getTime = (t: any) => {
          const d = t?.updatedAt || t?.updated_at || t?.opened_at || t?.createdAt || 0;
          const parsed = new Date(d).getTime();
          return isNaN(parsed) ? 0 : parsed;
        };
        return getTime(b) - getTime(a);
      });
    } else {
      // Closed tab: all closed or completed tickets
      list = list.filter(t => {
        const s = (t?.state || '').toLowerCase();
        return s === 'closed' || s === 'completed';
      });

      // Newest closed tickets first
      list.sort((a, b) => {
        const getTime = (t: any) => {
          const d = t?.updatedAt || t?.updated_at || t?.opened_at || t?.createdAt || 0;
          const parsed = new Date(d).getTime();
          return isNaN(parsed) ? 0 : parsed;
        };
        return getTime(b) - getTime(a);
      });
    }

    // 2. Search filter
    if (!searchTerm.trim()) return list;

    const term = searchTerm.toLowerCase();
    return list.filter(
      (ticket) =>
        (ticket?.number || '').toLowerCase().includes(term) ||
        (ticket?.short_description || '').toLowerCase().includes(term) ||
        (ticket?.category || '').toLowerCase().includes(term) ||
        (ticket?.state || '').toLowerCase().includes(term) ||
        (ticket?.priority || '').toLowerCase().includes(term)
    );
  }, [tickets, searchTerm, activeFilter, selectedTicketId]);

  const showSearch = (tickets || []).length > 3;

  const handleSelectTicket = (ticket: Ticket | null) => {
    if (onSelectTicket) onSelectTicket(ticket);
  };

  const highlightText = (text: string) => {
    if (!searchTerm) return text;
    const regex = new RegExp(`(${searchTerm})`, "gi");
    const parts = text.split(regex);
    return parts.map((part, index) =>
      regex.test(part) ? (
        <span key={index} className="bg-yellow-200 text-yellow-900 px-1 rounded">
          {part}
        </span>
      ) : (
        part
      )
    );
  };

  const showModal = (title: string, message: string, type: "success" | "error" | "warning") => {
    setModalState({ isOpen: true, title, message, type });
  };

  const closeModal = () => {
    setModalState({ ...modalState, isOpen: false });
  };

  const handleCreateTicket = async (fields: any) => {
    // Validation check
    if (!userEmail || userEmail.trim() === "") {
      showModal("Employee Required", "Please search and select an employee before creating a ticket.", "warning");
      return;
    }

    setIsCreating(true);
    try {
      const backendUrl = import.meta.env.VITE_BACKEND_URL || "http://localhost:5000";
      const url = `${backendUrl}/api/create_ticket?email=${encodeURIComponent(userEmail)}`;

      console.log("Creating ticket for email:", userEmail);
      console.log("Request URL:", url);

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(fields),
      });

      console.log("Response status:", response.status);

      if (response.ok) {
        const result = await response.json();
        console.log("Ticket created successfully:", result);
        showModal(
          "Success",
          `Ticket created successfully: ${result.ticket?.number || "New ticket"}`,
          "success"
        );
        setShowCreateForm(false);
        onRefreshTickets();
      } else {
        const errorData = await response.json();
        showModal("Failed to Create Ticket", errorData.error || "Unknown error occurred", "error");
      }
    } catch (error: any) {
      console.error("Error creating ticket:", error);
      showModal("Error", `Failed to create ticket: ${error.message}`, "error");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={modalState.isOpen}
        onClose={closeModal}
        title={modalState.title}
        message={modalState.message}
        type={modalState.type}
      />

      <div className="rounded-lg flex-1 flex flex-col min-h-0" style={{ background: 'linear-gradient(160deg, #0f172a 0%, #1a2740 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
        {/* Header */}
        <div className="flex items-center justify-between p-4 flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
          <h3 className="font-semibold text-base" style={{ color: '#f1f5f9' }}>Tickets</h3>
          <span className="flex items-center text-xs font-semibold rounded-full px-3 py-1" style={{ background: 'rgba(59,130,246,0.18)', color: '#93c5fd', border: '1px solid rgba(59,130,246,0.3)' }}>
            {searchTerm ? `${filteredTickets.length}/${(tickets || []).length}` : filteredTickets.length} ticket
            {filteredTickets.length !== 1 ? "s" : ""}
          </span>
        </div>

        {/* Filters: Active & Closed */}
        <div className="px-4 py-2 flex items-center gap-2 overflow-x-auto custom-scrollbar flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
          {(['Active', 'Closed'] as const).map(f => (
            <button
              key={f}
              onClick={() => setActiveFilter(f)}
              className={`px-4 py-1 text-xs font-semibold rounded-full whitespace-nowrap transition-colors border cursor-pointer ${
                activeFilter === f 
                  ? 'bg-blue-600 border-blue-500 text-white shadow-sm' 
                  : 'bg-transparent border-gray-600 text-gray-400 hover:text-gray-200 hover:border-gray-400'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        {/* Search Bar */}
        {showSearch && !loading && !error && !showCreateForm && (
          <div className="p-4 pb-2 flex-shrink-0">
            <div className="relative">
              <input
                type="text"
                placeholder="Search by ticket number, description, category..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full px-4 py-2 pl-10 pr-4 text-sm rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
                style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)', color: '#e2e8f0' }}
              />
              <svg
                className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm("")}
                  className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
            {searchTerm && (
              <div className="mt-2 text-xs" style={{ color: 'rgba(255,255,255,0.4)' }}>
                Showing {filteredTickets.length} of {tickets.length} tickets
                {filteredTickets.length === 0 && <span className="text-orange-600 ml-1">- No matches found</span>}
              </div>
            )}
          </div>
        )}

        {/* Content Area */}
        <div className="flex-1 px-4 pb-4 overflow-hidden flex flex-col min-h-0">
          {loading ? (
            <div className="text-sm text-gray-500 flex items-center justify-center h-full">
              <div className="text-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-2"></div>
                Loading tickets...
              </div>
            </div>
          ) : error ? (
            <div className="text-sm text-red-500 flex items-center justify-center h-full">
              <div className="text-center">
                <svg className="w-8 h-8 mx-auto text-red-400 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                {error}
              </div>
            </div>
          ) : filteredTickets.length === 0 && !showCreateForm && !searchTerm ? (
            <div className="text-sm text-gray-500 flex flex-col items-center justify-center h-full">
              <div className="text-center">
                <svg className="w-8 h-8 mx-auto text-gray-400 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M9 5H7a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
                  />
                </svg>
                <p className="mb-3">{activeFilter === 'Active' ? 'No pending tickets.' : 'No closed tickets.'}</p>
                {userEmail && activeFilter === 'Active' && (
                  <button
                    onClick={() => setShowCreateForm(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-all duration-200 shadow-sm hover:shadow-md cursor-pointer"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                    </svg>
                    Create New Ticket
                  </button>
                )}
              </div>
            </div>

          ) : showCreateForm ? (
            <CreateTicketForm
              onCreate={handleCreateTicket}
              onCancel={() => setShowCreateForm(false)}
              isSubmitting={isCreating}
            />
          ) : filteredTickets.length === 0 && searchTerm ? (
            <div className="text-sm text-gray-500 flex items-center justify-center h-full">
              <div className="text-center">
                <svg className="w-8 h-8 mx-auto text-gray-400 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
                No tickets match your search for "{searchTerm}"
                <br />
                <button
                  onClick={() => setSearchTerm("")}
                  className="text-blue-600 hover:text-blue-800 text-xs mt-1 underline"
                >
                  Clear search
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col flex-1 min-h-0">
              {tickets.length > 0 && userEmail && (
                <div className="mb-2 flex justify-center flex-shrink-0">
                  <button
                    onClick={() => setShowCreateForm(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 transition-all duration-200 shadow-sm hover:shadow-md"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                    </svg>
                    Create New Ticket
                  </button>
                </div>
              )}
              <div className="flex-1 overflow-y-auto custom-scrollbar min-h-0">
                <div className="space-y-3 py-2 pb-6">
                  {filteredTickets.map((ticket) => {
                    const expanded = expandedId === ticket.number;

                    return (
                      <div
                        key={ticket.number}
                        className={`w-full rounded-lg p-3 transition-all duration-300 ease-in-out cursor-pointer ${expanded ? 'ring-1 ring-blue-400 ring-inset' : ''}`}
                        style={{
                          background: expanded ? 'rgba(59,130,246,0.1)' : 'rgba(255,255,255,0.04)',
                          border: '1px solid rgba(255,255,255,0.08)',
                        }}
                        onMouseEnter={e => { if (!expanded) (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.07)'; }}
                        onMouseLeave={e => { if (!expanded) (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.04)'; }}
                        onClick={() => {
                          setExpandedId(expanded ? null : ticket.number);
                          handleSelectTicket(expanded ? null : ticket);
                        }}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-1 rounded-full text-xs font-bold" style={{ background: 'rgba(59,130,246,0.2)', color: '#93c5fd' }}>
                              {highlightText(ticket.number)}
                            </span>
                          </div>
                          
                          {/* Live Transfer Status Tag vs Normal Ticket Status */}
                          {ticket.category === 'Live Transfer' ? (
                            <span
                              className="px-2 py-0.5 rounded text-xs font-semibold uppercase"
                              style={{ 
                                background: ticket.state.toLowerCase() === 'accepted' ? 'rgba(34,197,94,0.18)' 
                                  : ticket.state.toLowerCase() === 'rejected' ? 'rgba(239,68,68,0.18)' 
                                  : ticket.state.toLowerCase() === 'closed' || ticket.state.toLowerCase() === 'completed' ? 'rgba(100,116,139,0.18)'
                                  : 'rgba(234,179,8,0.18)',
                                color: ticket.state.toLowerCase() === 'accepted' ? '#4ade80' 
                                  : ticket.state.toLowerCase() === 'rejected' ? '#f87171' 
                                  : ticket.state.toLowerCase() === 'closed' || ticket.state.toLowerCase() === 'completed' ? '#94a3b8'
                                  : '#facc15'
                              }}
                            >
                              {ticket.state.toLowerCase()}
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded text-xs font-semibold ${ticket.state === 'New' ? 'text-emerald-300' : 'text-slate-400'}`}
                              style={{ background: ticket.state === 'New' ? 'rgba(52,211,153,0.15)' : 'rgba(255,255,255,0.07)' }}
                            >
                              {highlightText(ticket.state)}
                            </span>
                          )}
                        </div>

                        <p className="text-sm font-medium mb-3 line-clamp-2" style={{ color: '#e2e8f0' }}>
                          {highlightText(ticket.short_description)}
                        </p>

                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          {ticket.category === 'Live Transfer' && ticket.state.toLowerCase() === 'pending' ? (
                            <div className="flex w-full gap-2 mt-1">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const rawId = parseInt(ticket.number.replace('INC', ''), 10);
                                  const transferId = typeof (ticket as any).id === 'number'
                                    ? (ticket as any).id
                                    : (rawId >= 10000 ? rawId - 10000 : rawId);
                                  if (onAcceptTransfer) onAcceptTransfer(transferId);
                                  handleSelectTicket(ticket);
                                }}
                                className="flex-1 bg-green-500 hover:bg-green-600 text-white py-1.5 rounded text-xs font-bold shadow-sm transition-colors"
                              >
                                Accept
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const rawId = parseInt(ticket.number.replace('INC', ''), 10);
                                  const transferId = typeof (ticket as any).id === 'number'
                                    ? (ticket as any).id
                                    : (rawId >= 10000 ? rawId - 10000 : rawId);
                                  if (onRejectTransfer) onRejectTransfer(transferId);
                                }}
                                className="flex-1 bg-transparent hover:bg-red-500/10 text-red-400 border border-red-500 py-1.5 rounded text-xs font-bold transition-colors"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <>
                              <span className="text-xs" style={{ color: 'rgba(255,255,255,0.45)' }}>Priority:</span>
                              <span
                                className={`px-2 py-1 rounded text-xs font-bold ${["Critical", "High"].includes(ticket.priority) || ticket.urgency === "High"
                                  ? "bg-red-100 text-red-800"
                                  : ["Moderate", "Medium"].includes(ticket.priority) || ticket.urgency === "Medium"
                                    ? "bg-yellow-100 text-yellow-800"
                                    : "bg-green-100 text-green-800"
                                  }`}
                              >
                                {highlightText(ticket.priority)}
                              </span>

                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (onSelectKbArticles) onSelectKbArticles(ticket);
                                }}
                                title="Search KB articles for this ticket"
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-gray-200 bg-white text-blue-700 hover:bg-blue-50 transition-colors"
                              >
                                <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/><path d="M7 7h10M7 11h6"/></svg>
                                <span>KB</span>
                              </button>

                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (onOpenDialer) onOpenDialer();
                                }}
                                title="Call user regarding this ticket"
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-gray-200 bg-green-500 text-white hover:bg-green-600 transition-colors"
                              >
                                <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                                <span>Call</span>
                              </button>
                            </>
                          )}
                        </div>

                        <div
                          className={`overflow-hidden transition-all duration-300 ease-in-out ${expanded ? "max-h-40 opacity-100 mt-3" : "max-h-0 opacity-0"
                            }`}
                        >
                          {expanded && (
                            <div className="pt-3" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                              <div className="space-y-2 text-xs" style={{ color: 'rgba(255,255,255,0.55)' }}>
                                <div className="flex justify-between">
                                  <span className="font-medium">Opened:</span>
                                  <span>{new Date(ticket.opened_at).toLocaleDateString()}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="font-medium">Category:</span>
                                  <span className="text-right truncate ml-2">{highlightText(ticket.category)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="font-medium">Urgency:</span>
                                  <span>{ticket.urgency}</span>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export default PendingTickets;
