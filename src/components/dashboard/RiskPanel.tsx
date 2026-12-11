import React, { useEffect, useState } from 'react';
import { Progress } from "@/components/ui/progress";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// Info icon component
const InfoIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="cursor-help ml-1"
    style={{ color: 'rgba(255,255,255,0.4)' }}
  >
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
    <path d="M12 16v-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M12 8h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

interface RiskPanelProps {
  riskLevel: string;
  riskLabel?: string;
  customerTone: string;
  issueComplexity: string;
  issueComplexityLoading?: boolean;
  resolutionTime: string;
  progressValue: number;
}

const getCustomerToneBar = (tone: string) => {
  const t = tone.toLowerCase();
  if (t === 'positive') {
    return {
      width: '75%',
      color: 'bg-green-500'
    };
  }
  if (t === 'negative') {
    return {
      width: '75%',
      color: 'bg-red-500'
    };
  }
  return {
    width: '50%',
    color: 'bg-yellow-500'
  };
};

const getResolutionTimeBar = (resolutionTime: string) => {
  switch (resolutionTime.toLowerCase()) {
    case 'high':
      return { width: '75%', color: 'bg-red-500', textColor: 'text-red-700' };
    case 'medium':
      return { width: '50%', color: 'bg-yellow-500', textColor: 'text-yellow-700' };
    case 'low':
      return { width: '25%', color: 'bg-green-500', textColor: 'text-green-700' };
    default:
      return { width: '0%', color: 'bg-gray-300', textColor: 'text-gray-500' };
  }
};

const getIssueComplexityBar = (issueComplexity: string, loading?: boolean, hasTimedOut?: boolean) => {
  if (hasTimedOut) {
    return { width: '0%', color: 'bg-red-200', text: 'Service Unable' };
  }
  if (loading) {
    return { width: '100%', color: 'bg-yellow-400 animate-pulse', text: 'Loading...' };
  }
  switch ((issueComplexity || "").toLowerCase()) {
    case 'high':
      return { width: '75%', color: 'bg-yellow-400', text: 'High' };
    case 'medium':
      return { width: '50%', color: 'bg-yellow-400', text: 'Medium' };
    case 'low':
      return { width: '25%', color: 'bg-yellow-400', text: 'Low' };
    default:
      return { width: '0%', color: 'bg-yellow-200', text: '--' };
  }
};

const RiskPanel: React.FC<RiskPanelProps> = ({
  riskLevel,
  riskLabel = "Risk Level",
  customerTone,
  issueComplexity,
  issueComplexityLoading,
  resolutionTime,
  progressValue
}) => {
  const [hasTimedOut, setHasTimedOut] = useState(false);

  useEffect(() => {
    let timeoutId: NodeJS.Timeout;

    if (issueComplexityLoading) {
      setHasTimedOut(false);
      timeoutId = setTimeout(() => {
        setHasTimedOut(true);
      }, 10000);
    } else {
      setHasTimedOut(false);
    }

    return () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [issueComplexityLoading]);

  const getRiskBadgeClass = (risk: string) => {
    switch (risk.toLowerCase()) {
      case 'low risk':
        return 'text-emerald-300 border border-emerald-500/40';
      case 'medium risk':
        return 'text-yellow-300 border border-yellow-500/40';
      case 'high risk':
        return 'text-red-300 border border-red-500/40';
      default:
        return 'text-slate-300 border border-slate-500/40';
    }
  };

  const toneBar = getCustomerToneBar(customerTone);
  const resolutionBar = getResolutionTimeBar(resolutionTime);
  const issueBar = getIssueComplexityBar(issueComplexity, issueComplexityLoading && !hasTimedOut, hasTimedOut);

  return (
    <TooltipProvider>
      <div className="rounded-lg flex-1 flex flex-col" style={{ background: 'linear-gradient(160deg, #0f172a 0%, #1a2740 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
        {/* Compact Header */}
        <div className="flex items-center justify-between p-1.5 pb-0.5">
          <div className="flex items-center">
            <h3 className="text-base font-semibold" style={{ color: '#f1f5f9' }}>Escalation Risk</h3>
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="inline-flex">
                  <InfoIcon />
                </div>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-sm">
                <p>Measures the likelihood that a customer issue will need to be transferred to higher-level support teams. High escalation risk indicates complex issues, customer frustration, or potential service failures that require immediate attention from supervisors or specialists.</p>
              </TooltipContent>
            </Tooltip>
          </div>
          <span className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${getRiskBadgeClass(riskLevel)}`} style={{ background: 'rgba(255,255,255,0.07)' }}>
            {riskLevel}
          </span>
        </div>

        {/* Compact Metrics using Flexbox */}
        <div className="px-2 pb-1.5">
          <div className="grid grid-cols-2 gap-2">
            {/* Customer Tone */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-xs font-medium" style={{ color: 'rgba(255,255,255,0.55)' }}>Customer Tone</span>
                <span className="text-xs font-semibold capitalize" style={{ color: '#e2e8f0' }}>{customerTone}</span>
              </div>
              <div className="h-5 w-full rounded-md" style={{ background: 'rgba(255,255,255,0.08)' }}>
                <div
                  className={`h-5 rounded-md transition-all duration-300 ${toneBar.color}`}
                  style={{ width: toneBar.width }}
                ></div>
              </div>
            </div>

            {/* Issue Complexity */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-xs font-medium" style={{ color: 'rgba(255,255,255,0.55)' }}>Issue Complexity</span>
                <span className={`text-xs font-semibold capitalize ${hasTimedOut ? 'text-red-400' : 'text-yellow-400'}`}>
                  {issueBar.text}
                </span>
              </div>
              <div className="h-5 w-full rounded-md" style={{ background: 'rgba(255,255,255,0.08)' }}>
                <div
                  className={`h-5 rounded-md transition-all duration-300 ${issueBar.color}`}
                  style={{ width: issueBar.width }}
                ></div>
              </div>
            </div>

            {/* Resolution Time */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-xs font-medium" style={{ color: 'rgba(255,255,255,0.55)' }}>Resolution Time</span>
                <span className={`text-xs font-semibold capitalize ${resolutionBar.textColor}`}>
                  {resolutionTime || "--"}
                </span>
              </div>
              <div className="h-5 w-full rounded-md" style={{ background: 'rgba(255,255,255,0.08)' }}>
                <div
                  className={`h-5 rounded-md transition-all duration-300 ${resolutionBar.color}`}
                  style={{ width: resolutionBar.width }}
                ></div>
              </div>
            </div>

            {/* Call Progress */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-xs font-medium" style={{ color: 'rgba(255,255,255,0.55)' }}>Call Progress</span>
                <span className="text-xs font-semibold" style={{ color: '#e2e8f0' }}>{Math.round(Math.max(progressValue, 1))}%</span>
              </div>
              <div className="h-5">
                <Progress
                  value={Math.max(progressValue, 1)}
                  className="h-5"
                  style={{ background: 'rgba(255,255,255,0.08)' } as React.CSSProperties}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
};

export default RiskPanel;
