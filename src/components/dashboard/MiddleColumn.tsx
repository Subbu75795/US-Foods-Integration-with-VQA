import React from 'react';
import VoiceAnalysisGraphs from '@/components/dashboard/VoiceAnalysisGraphs';
import TimeAnalysis from '@/components/dashboard/TimeAnalysis';
import RiskPanel from '@/components/dashboard/RiskPanel';

interface MiddleColumnProps {
  pitchData: Array<{ time: string; value: number }>;
  energyData: Array<{ time: string; value: number }>;
  speakingRateData: Array<{ time: string; value: number }>;
  emotion: string;
  engagement_level?: string;
  hnr: string;
  shimmer: string;
  tension: string;
  transcriptEmotions: Array<{
    emotion: string;
    timestamp: string;
    speaker: 'agent' | 'customer';
  }>;
  employeeTranscriptEmotions?: Array<{
    emotion: string;
    timestamp: string;
    speaker: 'agent' | 'customer' | 'employee';
    text?: string;
  }>;
  suggestions: string[];
  onCopySuggestion: (suggestion: string) => void;
  isMuted?: boolean;
  pendingTickets: TicketInfo[];
  selectedTicket: TicketInfo | null;
  // Risk Panel props
  riskLevel: string;
  riskLabel?: string;
  customerTone: string;
  issueComplexity: string;
  issueComplexityLoading?: boolean;
  resolutionTime: string;
  progressValue: number;
  leftCollapsed?: boolean;
  isRecording?: boolean;
  isEmployeeSpeaking?: boolean;
  dashboardMode?: 'VQA' | 'CQA';
}

interface TicketInfo {
  id: string;
  description: string;
  urgency?: string;
}

const MiddleColumn: React.FC<MiddleColumnProps> = ({
  pitchData,
  energyData,
  speakingRateData,
  emotion,
  engagement_level = "",
  hnr,
  shimmer,
  tension,
  transcriptEmotions,
  employeeTranscriptEmotions = [],
  suggestions,
  onCopySuggestion,
  isMuted = false,
  pendingTickets = [],
  selectedTicket,
  riskLevel,
  riskLabel = "Risk Level",
  customerTone,
  issueComplexity,
  issueComplexityLoading,
  resolutionTime,
  progressValue
  , leftCollapsed = false
  , isRecording = false
  , isEmployeeSpeaking = false
  , dashboardMode = 'VQA'
}) => {
  return (
    <div className="h-full min-h-0 flex flex-col space-y-3" style={{ gridColumn: dashboardMode === 'CQA' ? 'span 3' : (leftCollapsed ? 'span 7' : 'span 7'), order: dashboardMode === 'CQA' ? 3 : 2 }}>
      {/* Voice Analysis Graphs - Fixed height (Hide in CQA mode) */}
      {dashboardMode === 'VQA' && (
        <div className="flex-shrink-0">
          <VoiceAnalysisGraphs
            pitchData={pitchData}
            energyData={energyData}
            speakingRateData={speakingRateData}
            emotion={emotion}
            engagement_level={engagement_level}
            hnr={hnr}
            shimmer={shimmer}
            tension={tension}
            isRecording={isRecording}
            isEmployeeSpeaking={isEmployeeSpeaking}
          />
        </div>
      )}

      {/* Live Sentiment Analysis Gantt Charts - Fixed height */}
      <div className={`grid gap-3 flex-shrink-0 ${dashboardMode === 'CQA' ? 'grid-cols-1 flex-1 overflow-y-auto' : 'grid-cols-2'}`}>
        {dashboardMode === 'CQA' ? (
          <>
            <TimeAnalysis
              title="Employee Sentiment Analysis"
              emotionData={
                employeeTranscriptEmotions
                  .filter(e => e.speaker === "employee")
                  .map(e => ({
                    ...e,
                    speaker: "customer" as "customer" // Cast to satisfy TimeAnalysis
                  }))
              }
              isLive={true}
              isMuted={isMuted}
            />
            <TimeAnalysis
              title="Agent Sentiment Analysis"
              emotionData={transcriptEmotions}
              isLive={true}
              isMuted={isMuted}
            />
          </>
        ) : (
          <>
            <TimeAnalysis
              title="Agent Sentiment Analysis"
              emotionData={transcriptEmotions}
              isLive={true}
              isMuted={isMuted}
            />
            <TimeAnalysis
              title="Employee Sentiment Analysis"
              emotionData={
                employeeTranscriptEmotions
                  .filter(e => e.speaker === "employee")
                  .map(e => ({
                    ...e,
                    speaker: "customer" as "customer" // Cast to satisfy TimeAnalysis
                  }))
              }
              isLive={true}
              isMuted={isMuted}
            />
          </>
        )}
      </div>

      {/* Risk Panel - COMMENTED OUT (escalation risk disabled)
      <div className="flex-1 min-h-0 flex flex-col">
        <RiskPanel
          riskLevel={riskLevel}
          riskLabel={riskLabel}
          customerTone={customerTone}
          issueComplexity={issueComplexity}
          issueComplexityLoading={issueComplexityLoading}
          resolutionTime={resolutionTime}
          progressValue={progressValue}
        />
      </div>
      */}
    </div>
  );
};

export default MiddleColumn;
