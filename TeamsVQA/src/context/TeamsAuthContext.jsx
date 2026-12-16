import React, { createContext, useContext, useState, useEffect } from 'react';

const TeamsAuthContext = createContext(null);

const DEFAULT_USER = {
  email: 'SA20608882@wipro.com',
  name: 'SA20608882',
  displayName: 'SA20608882 (Modupalli)',
  organization: 'Wipro Limited',
  department: 'Enterprise IT & Cloud Services',
  role: 'Employee / End User',
  avatarInitials: 'SA',
  status: 'Available'
};

export function TeamsAuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('teams_user');
    return saved ? JSON.parse(saved) : DEFAULT_USER;
  });

  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    return localStorage.getItem('teams_auth') === 'true';
  });

  const [status, setStatus] = useState('Available');

  useEffect(() => {
    if (user) {
      localStorage.setItem('teams_user', JSON.stringify(user));
    }
  }, [user]);

  const login = async (email = 'SA20608882@wipro.com', password = '') => {
    try {
      const res = await fetch('/api/teams/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      if (res.ok) {
        const data = await res.json();
        setUser(data.user || DEFAULT_USER);
      } else {
        setUser({ ...DEFAULT_USER, email });
      }
    } catch {
      setUser({ ...DEFAULT_USER, email });
    }
    setIsAuthenticated(true);
    localStorage.setItem('teams_auth', 'true');
    return true;
  };

  const logout = () => {
    setIsAuthenticated(false);
    localStorage.removeItem('teams_auth');
  };

  return (
    <TeamsAuthContext.Provider value={{ user, isAuthenticated, login, logout, status, setStatus }}>
      {children}
    </TeamsAuthContext.Provider>
  );
}

export const useTeamsAuth = () => useContext(TeamsAuthContext);
