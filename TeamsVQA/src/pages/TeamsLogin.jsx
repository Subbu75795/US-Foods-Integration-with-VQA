import React, { useState } from 'react';
import { useTeamsAuth } from '../context/TeamsAuthContext';
import { ShieldCheck, Lock, Mail, ArrowRight, CheckCircle2, Sparkles } from 'lucide-react';

export default function TeamsLogin({ onLoginSuccess }) {
  const { login } = useTeamsAuth();
  const [email, setEmail] = useState('SA20608882@wipro.com');
  const [password, setPassword] = useState('Modupalli@7535!');
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    await new Promise((r) => setTimeout(r, 600)); // smooth experience
    await login(email, password);
    setIsLoading(false);
    onLoginSuccess?.();
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center bg-[#f0f2f5] p-4">
      {/* Background Subtle Gradient Blobs */}
      <div className="absolute top-0 left-1/4 h-96 w-96 rounded-full bg-[#5b5fc7]/10 blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-[#464775]/15 blur-3xl pointer-events-none" />

      <div className="relative w-full max-w-[440px] rounded-2xl bg-white p-8 shadow-2xl border border-gray-200/80">
        {/* Teams Branding Header */}
        <div className="flex items-center justify-between pb-6 border-b border-gray-100">
          <div className="flex items-center gap-3">
            {/* Teams Logo SVG */}
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[#5b5fc7] to-[#444791] text-white shadow-md">
              <svg className="h-6 w-6" viewBox="0 0 48 48" fill="none">
                <path fill="#ffffff" opacity="0.9" d="M26 12h14a2 2 0 0 1 2 2v20a2 2 0 0 1-2 2H26z" />
                <circle cx="33" cy="22" r="4" fill="#ffffff" />
                <path fill="#ffffff" d="M8 16h16a2 2 0 0 1 2 2v20a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V18a2 2 0 0 1 2-2z" />
                <circle cx="16" cy="26" r="4.5" fill="#5b5fc7" />
                <path fill="#5b5fc7" d="M11 38c0-3 2.5-5 5-5s5 2 5 5z" />
              </svg>
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[#242424]">Microsoft Teams</h1>
              <p className="text-xs font-medium text-gray-500">Wipro Enterprise VQA Integration</p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 border border-emerald-200/60">
            <Sparkles size={12} /> Live VQA Ready
          </span>
        </div>

        {/* Welcome Text */}
        <div className="mt-6 mb-6">
          <h2 className="text-2xl font-bold text-[#242424]">Sign in to your account</h2>
          <p className="mt-1 text-xs text-gray-500">
            Connect directly with your team, IT Copilot, and the VQA Agent Quality Assurance bridge.
          </p>
        </div>

        {/* Credentials Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Work or school email
            </label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-3 h-4 w-4 text-gray-400" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="username@wipro.com"
                className="w-full rounded-xl border border-gray-300 bg-gray-50/50 py-2.5 pl-10 pr-3.5 text-sm text-gray-900 focus:border-[#5b5fc7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-gray-700">Password</label>
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="text-xs text-[#5b5fc7] hover:underline"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <div className="relative">
              <Lock className="absolute left-3.5 top-3 h-4 w-4 text-gray-400" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full rounded-xl border border-gray-300 bg-gray-50/50 py-2.5 pl-10 pr-3.5 text-sm text-gray-900 focus:border-[#5b5fc7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20"
              />
            </div>
          </div>

          <div className="flex items-center justify-between py-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-[#5b5fc7] focus:ring-[#5b5fc7]"
              />
              <span className="text-xs text-gray-600">Keep me signed in</span>
            </label>
            <span className="text-[11px] font-medium text-emerald-600 flex items-center gap-1">
              <CheckCircle2 size={13} /> SSO Verified
            </span>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#5b5fc7] hover:bg-[#4f52b2] active:bg-[#444791] py-3 text-sm font-semibold text-white shadow-md shadow-[#5b5fc7]/25 transition-all duration-150 disabled:opacity-75 cursor-pointer"
          >
            {isLoading ? (
              <span className="inline-flex items-center gap-2">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                Signing in to Microsoft Teams...
              </span>
            ) : (
              <>
                Sign in with Teams <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        {/* Credentials Info Badge */}
        <div className="mt-6 rounded-xl bg-gray-50 p-3.5 border border-gray-200/70 text-xs text-gray-600">
          <div className="flex items-center gap-2 font-semibold text-gray-800 mb-1">
            <ShieldCheck size={15} className="text-emerald-600" />
            Configured Teams Account
          </div>
          <div className="font-mono text-[11px] text-gray-600 space-y-0.5">
            <div><span className="text-gray-400">Account:</span> {email}</div>
            <div><span className="text-gray-400">Tenant:</span> wipro.com (Global Managed ID)</div>
          </div>
        </div>

        <p className="mt-5 text-center text-[11px] text-gray-400">
          Protected by Microsoft Entra ID &amp; Wipro Enterprise Security
        </p>
      </div>
    </div>
  );
}
