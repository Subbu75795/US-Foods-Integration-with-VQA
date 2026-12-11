import React, { useState } from "react";
import { Search, X } from 'lucide-react';

interface Employee {
  email: string;
  employee_number: string;
  name: string;
  nexthink_device?: string;
}

interface EmployeeInfoProps {
  name: string;
  email: string;
  employeeId: string;
  loading?: boolean;
  error?: string | null;
  onEmployeeSelect?: (employee: Employee) => void;
  showSearch?: boolean;
  onCollapse?: () => void;
}

const EmployeeSearch: React.FC<{ onEmployeeSelect: (employee: Employee) => void }> = ({ onEmployeeSelect }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Employee[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [debounceTimer, setDebounceTimer] = useState<NodeJS.Timeout | null>(null);

  const handleSearch = async (query: string) => {
    if (!query.trim()) {
      setSearchResults([]);
      setShowResults(false);
      return;
    }
    setIsSearching(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL}/search?q=${encodeURIComponent(query)}`, {
        headers: { Accept: 'application/json' }
      });
      if (response.ok) {
        const employees = await response.json();
        setSearchResults(Array.isArray(employees) ? employees : []);
        setShowResults(true);
      } else {
        setSearchResults([]);
        setShowResults(true);
      }
    } catch {
      setSearchResults([]);
      setShowResults(true);
    } finally {
      setIsSearching(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);
    if (debounceTimer) clearTimeout(debounceTimer);
    setDebounceTimer(setTimeout(() => handleSearch(value), 300));
  };

  const handleEmployeeClick = (employee: Employee) => {
    setSearchQuery('');
    setShowResults(false);
    onEmployeeSelect(employee);
  };

  return (
    <div className="relative mb-4">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
        <input
          type="text"
          value={searchQuery}
          onChange={handleInputChange}
          placeholder="Search employee..."
          className="w-full pl-10 pr-4 py-2 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
          style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)', color: '#e2e8f0' }}
        />
        {searchQuery && (
          <button
            onClick={() => {
              setSearchQuery('');
              setShowResults(false);
            }}
            className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isSearching && (
        <div className="absolute top-full left-0 right-0 rounded-md mt-1 p-2 text-sm z-10 shadow-lg" style={{ background: '#1e293b', border: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8' }}>
          Searching...
        </div>
      )}

      {showResults && searchResults.length > 0 && (
        <div className="absolute top-full left-0 right-0 rounded-md mt-1 max-h-48 overflow-y-auto z-10 shadow-lg" style={{ background: '#1e293b', border: '1px solid rgba(255,255,255,0.1)' }}>
          {searchResults.map((employee, index) => (
            <div
              key={`${employee.email}-${employee.employee_number}-${index}`}
              onClick={() => handleEmployeeClick(employee)}
              className="p-3 cursor-pointer border-b transition-colors"
              style={{ borderColor: 'rgba(255,255,255,0.06)' }}
              onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.06)')}
              onMouseLeave={e => (e.currentTarget.style.background = '')}
            >
              <div className="font-medium text-sm" style={{ color: '#f1f5f9' }}>{employee.name}</div>
              <div className="text-xs" style={{ color: '#94a3b8' }}>{employee.email}</div>
              <div className="text-xs" style={{ color: '#64748b' }}>ID: {employee.employee_number}</div>
            </div>
          ))}
        </div>
      )}

      {showResults && searchResults.length === 0 && !isSearching && searchQuery.trim() && (
        <div className="absolute top-full left-0 right-0 rounded-md mt-1 p-3 text-sm z-10 shadow-lg" style={{ background: '#1e293b', border: '1px solid rgba(255,255,255,0.1)', color: '#64748b' }}>
          No employees found for "{searchQuery}"
        </div>
      )}
    </div>
  );
};

const EmployeeInfo: React.FC<EmployeeInfoProps> = ({
  name,
  email,
  employeeId,
  loading = false,
  error = null,
  onEmployeeSelect,
  showSearch = true,
  onCollapse
}) => {
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);

  const handleEmployeeSelect = (employee: Employee) => {
    setSelectedEmployee(employee);
    if (onEmployeeSelect) onEmployeeSelect(employee);
  };

  const clearSelection = () => {
    setSelectedEmployee(null);
    if (onEmployeeSelect) onEmployeeSelect({ email: '', employee_number: '', name: '' });
  };

  if (loading) {
    return (
      <div className="rounded-md p-4" style={{ background: 'linear-gradient(160deg, #0f172a 0%, #1a2740 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-base font-semibold tracking-wide" style={{ color: '#f1f5f9' }}>Employee Info</h3>
        </div>
        <div className="flex justify-center items-center py-4">
          <div className="animate-pulse text-gray-500">Loading employee details...</div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-md p-4" style={{ background: 'linear-gradient(160deg, #0f172a 0%, #1a2740 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-base font-semibold tracking-wide" style={{ color: '#f1f5f9' }}>Employee Info</h3>
        </div>
        {showSearch && onEmployeeSelect && <EmployeeSearch onEmployeeSelect={handleEmployeeSelect} />}
        <div className="text-red-500 text-sm py-2">Error: {error}</div>
      </div>
    );
  }

  const cleanName = (name || '').trim();
  const cleanEmail = (email || '').trim();
  const isGenericName = cleanName.toLowerCase() === 'employee' || cleanName === 'sai (Logout)';
  const isGenericEmail = cleanEmail.toLowerCase() === 'employee@enterprise.com';
  const hasValidEmployee = Boolean(
    (!isGenericName && cleanName.length > 0) ||
    (!isGenericEmail && cleanEmail.length > 0 && cleanEmail.includes('@'))
  );
  const currentEmployee = selectedEmployee || (hasValidEmployee ? { 
    name: cleanName && !isGenericName ? cleanName : (cleanEmail ? cleanEmail.split('@')[0] : ''), 
    email: cleanEmail && !isGenericEmail ? cleanEmail : '', 
    employee_number: employeeId || '' 
  } : null);
  const noEmployeeSelected = !currentEmployee || (!currentEmployee.name && !currentEmployee.email);

  return (
    <div className="rounded-md p-4 transition-all duration-300 m-0" style={{ background: 'linear-gradient(160deg, #0f172a 0%, #1a2740 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-base font-semibold tracking-wide" style={{ color: '#f1f5f9' }}>Employee Info</h3>
        <div className="flex items-center gap-2">
          {currentEmployee && (
            <button onClick={clearSelection} className="text-gray-400 hover:text-gray-600 transition-colors" title="Clear selection">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {showSearch && onEmployeeSelect && <EmployeeSearch onEmployeeSelect={handleEmployeeSelect} />}

      {noEmployeeSelected ? (
        <div className="text-gray-400 text-sm py-4 text-center">{showSearch ? 'Search and select an employee above' : 'No employee selected'}</div>
      ) : (
        <div className="rounded-md p-3" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)' }}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: '#93c5fd' }}>
              Employee Details
            </span>
          </div>
          <div>
            <span className="text-sm font-semibold" style={{ color: '#f1f5f9' }}>
              {currentEmployee.name === 'sai.m' || currentEmployee.name.toUpperCase().startsWith('SA206') ? 'sai m' : currentEmployee.name}
            </span>
          </div>
          {currentEmployee.email && (
            <div>
              <span className="text-xs" style={{ color: '#94a3b8' }}>{currentEmployee.email}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default EmployeeInfo;
