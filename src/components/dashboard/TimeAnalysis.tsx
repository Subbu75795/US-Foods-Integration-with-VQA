import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { EmotionSegment, getRandomSample, getRandomEmotion } from './emotionUtils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// ─── Emotion helpers ──────────────────────────────────────────────────────────

const emotionToValue = (emotion: string): number => {
  const normEmotion = emotion.toLowerCase().trim();
  // Kept in sync with:
  //   - emotionUtils.ts goEmotionsToSentiment positive list
  //   - Index.tsx customerTone positive list
  const positive = [
    // go_emotions canonical positive labels:
    "admiration", "amusement", "approval", "caring", "curiosity", "desire", "excitement",
    "gratitude", "joy", "love", "optimism", "pride", "relief",
    // colloquial aliases used elsewhere in the app:
    "positive", "happy", "satisfied", "pleased", "excited",
  ];
  // Kept in sync with:
  //   - emotionUtils.ts goEmotionsToSentiment negative list
  //   - Index.tsx NEGATIVE_EMOTIONS escalation set
  const negative = [
    "anger", "annoyance", "confusion", "disappointment", "disapproval", "disgust",
    "embarrassment", "fear", "grief", "nervousness", "remorse", "sadness", "negative",
    // colloquial aliases that backend/escalation also treats as negative:
    "angry", "frustrated", "frustration", "annoyed", "anxious", "anxiety",
    "distressed",
  ];
  if (positive.includes(normEmotion)) return 1;
  if (negative.includes(normEmotion)) return -1;
  if (normEmotion === 'silence') return 0; // silence sits at midline — shown as gray via emotionToColor
  return 0; // neutral, surprise, realization etc. sit at midline (shown as yellow)
};

const emotionToColor = (emotion: string): string => {
  const normEmotion = emotion.toLowerCase().trim();
  const v = emotionToValue(normEmotion);
  if (v > 0) return '#22c55e';          // green  — positive
  if (v < 0) return '#ef4444';          // red    — negative
  if (normEmotion === 'silence') return '#94a3b8'; // gray   — silence
  return '#eab308';                     // yellow — neutral
};

// ─── Stable ID per instance ───────────────────────────────────────────────────
let _idCounter = 0;
const useStableId = () => {
  const ref = useRef<string | null>(null);
  if (ref.current === null) ref.current = `ew-${++_idCounter}`;
  return ref.current;
};

// ─── Types ────────────────────────────────────────────────────────────────────

interface DataPoint {
  time: number;       // elapsed seconds since start
  value: number;      // -1, 0, or 1
  emotion: string;
}

// ─── ContinuousWaveGraph ──────────────────────────────────────────────────────

interface ContinuousWaveGraphProps {
  dataPoints: DataPoint[];
  isLive?: boolean;
  elapsedTime: number;
  windowSeconds: number;
}

// Build a cubic-bezier SVG path string from an array of {x,y} points
const cubicPath = (pts: { x: number; y: number }[]): string => {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const cpX = (prev.x + curr.x) / 2;
    d += ` C ${cpX.toFixed(2)},${prev.y.toFixed(2)} ${cpX.toFixed(2)},${curr.y.toFixed(2)} ${curr.x.toFixed(2)},${curr.y.toFixed(2)}`;
  }
  return d;
};

// Build a "halo" version of pts — same x positions but y values smoothed toward midY
const haloPath = (pts: { x: number; y: number }[], midY: number, spread: number): string => {
  const haloPts = pts.map(p => ({ x: p.x, y: midY + (p.y - midY) * spread }));
  return cubicPath(haloPts);
};

const ContinuousWaveGraph: React.FC<ContinuousWaveGraphProps> = ({
  dataPoints,
  isLive,
  elapsedTime,
  windowSeconds,
}) => {
  const id = useStableId();
  const W = 600;
  const H = 200;
  const midY = H / 2;
  const amp = 78;   // larger amplitude for more drama
  const pad = 10;

  const windowEnd = elapsedTime;
  const windowStart = Math.max(0, windowEnd - windowSeconds);
  const effectiveSpan = Math.max(windowEnd - windowStart, 1);

  const timeToX = useCallback(
    (t: number) => {
      const frac = (t - windowStart) / effectiveSpan;
      return pad + Math.min(1, Math.max(0, frac)) * (W - pad * 2);
    },
    [windowStart, effectiveSpan]
  );

  const pts = useMemo(() => {
    if (dataPoints.length === 0) {
      return [{ x: pad, y: midY }, { x: W - pad, y: midY }];
    }
    const marginSec = Math.max(effectiveSpan * 0.1, 1);
    const visible = dataPoints.filter(
      dp => dp.time >= windowStart - marginSec && dp.time <= windowEnd + marginSec
    );
    if (visible.length === 0) {
      return [{ x: pad, y: midY }, { x: W - pad, y: midY }];
    }

    const extended: DataPoint[] = [];
    if (visible[0].time > windowStart) {
      extended.push({ time: windowStart, value: visible[0].value, emotion: visible[0].emotion });
    }
    extended.push(...visible);
    const lastPtData = extended[extended.length - 1];
    const extendTarget = Math.max(windowEnd, windowStart + effectiveSpan);
    if (lastPtData.time < extendTarget) {
      extended.push({ time: extendTarget, value: lastPtData.value, emotion: lastPtData.emotion });
    }

    const STEPS = 24;
    const result: { x: number; y: number }[] = [];
    for (let i = 0; i < extended.length - 1; i++) {
      const from = extended[i];
      const to = extended[i + 1];
      for (let s = 0; s <= (i === extended.length - 2 ? STEPS : STEPS - 1); s++) {
        const progress = s / STEPS;
        const eased = (1 - Math.cos(progress * Math.PI)) / 2;
        const val = from.value + (to.value - from.value) * eased;
        const t = from.time + (to.time - from.time) * progress;
        result.push({ x: timeToX(t), y: midY - val * amp });
      }
    }
    return result;
  }, [dataPoints, windowStart, windowEnd, effectiveSpan, timeToX, midY, amp, pad, W]);

  const lastDataPoint = dataPoints[dataPoints.length - 1];
  const lastColor = lastDataPoint ? emotionToColor(lastDataPoint.emotion) : '#94a3b8';
  const lastPt = pts[pts.length - 1];
  const firstPt = pts[0];

  // Build paths
  const mainLine = cubicPath(pts);
  const haloLine = haloPath(pts, midY, 1.25); // 25% wider wave = halo bg layer

  // Area path closing back to midline
  const closedArea = (linePath: string) =>
    pts.length > 1
      ? `${linePath} L ${pts[pts.length - 1].x.toFixed(2)},${midY} L ${firstPt.x.toFixed(2)},${midY} Z`
      : '';

  const mainAreaPath = closedArea(mainLine);
  const haloAreaPath = closedArea(haloLine);

  // Positive / negative split areas
  const abovePts = pts.map(p => ({ x: p.x, y: Math.min(p.y, midY) }));
  const belowPts = pts.map(p => ({ x: p.x, y: Math.max(p.y, midY) }));

  const aboveLine = cubicPath(abovePts);
  const belowLine = cubicPath(belowPts);
  const aboveArea = pts.length > 1
    ? `${aboveLine} L ${abovePts[abovePts.length - 1].x.toFixed(2)},${midY} L ${abovePts[0].x.toFixed(2)},${midY} Z`
    : '';
  const belowArea = pts.length > 1
    ? `${belowLine} L ${belowPts[belowPts.length - 1].x.toFixed(2)},${midY} L ${belowPts[0].x.toFixed(2)},${midY} Z`
    : '';

  // Gradient stops for the stroke
  const gradStops = useMemo(() => {
    if (dataPoints.length === 0) {
      return [
        <stop key="a" offset="0%" stopColor="#94a3b8" />,
        <stop key="b" offset="100%" stopColor="#94a3b8" />,
      ];
    }
    const marginSec = Math.max(effectiveSpan * 0.1, 1);
    const visible = dataPoints.filter(
      dp => dp.time >= windowStart - marginSec && dp.time <= windowEnd + marginSec
    );
    if (visible.length === 0) {
      return [
        <stop key="a" offset="0%" stopColor="#94a3b8" />,
        <stop key="b" offset="100%" stopColor="#94a3b8" />,
      ];
    }
    const stops = visible.map((dp, i) => {
      const frac = (dp.time - windowStart) / effectiveSpan;
      const offset = Math.max(0, Math.min(100, frac * 100));
      return (
        <stop key={`${dp.time}-${i}`} offset={`${offset.toFixed(1)}%`} stopColor={emotionToColor(dp.emotion)} />
      );
    });
    const firstColor = emotionToColor(visible[0].emotion);
    const lastColor2 = emotionToColor(visible[visible.length - 1].emotion);
    return [
      <stop key="start" offset="0%" stopColor={firstColor} />,
      ...stops,
      <stop key="end" offset="100%" stopColor={lastColor2} />,
    ];
  }, [dataPoints, windowStart, windowEnd, effectiveSpan]);

  return (
    <div
      className="relative rounded-xl overflow-hidden"
      style={{
        background: 'linear-gradient(160deg, #0f172a 0%, #1e293b 60%, #0f2027 100%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
      }}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ display: 'block', width: '100%', height: '100%' }}
      >
        <defs>
          {/* Stroke gradient */}
          <linearGradient id={`lg-${id}`} x1="0%" y1="0%" x2="100%" y2="0%">
            {gradStops}
          </linearGradient>

          {/* Halo area fill — grey translucent like photo3 background layer */}
          <linearGradient id={`halo-${id}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.12" />
            <stop offset="50%" stopColor="#cbd5e1" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#94a3b8" stopOpacity="0.12" />
          </linearGradient>

          {/* Positive area fill (above midline) — green */}
          <linearGradient id={`pos-${id}`} x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#22c55e" stopOpacity="0" />
            <stop offset="40%" stopColor="#4ade80" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#86efac" stopOpacity="0.55" />
          </linearGradient>

          {/* Negative area fill (below midline) — red/orange */}
          <linearGradient id={`neg-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ef4444" stopOpacity="0" />
            <stop offset="40%" stopColor="#f97316" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#ef4444" stopOpacity="0.55" />
          </linearGradient>

          {/* Glow filter for stroke */}
          <filter id={`glow-${id}`} x="-15%" y="-60%" width="130%" height="220%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          {/* Clip to graph area */}
          <clipPath id={`clip-${id}`}>
            <rect x={pad} y={0} width={W - pad * 2} height={H} />
          </clipPath>
        </defs>

        {/* ── Subtle horizontal grid lines ── */}
        {[0.25, 0.5, 0.75].map((f, i) => (
          <line
            key={i}
            x1={pad} y1={H * f} x2={W - pad} y2={H * f}
            stroke="rgba(255,255,255,0.04)" strokeWidth="1"
          />
        ))}

        {/* ── Layer 1: Halo background area (like photo3 grey bg) ── */}
        {haloAreaPath && (
          <path
            d={haloAreaPath}
            fill={`url(#halo-${id})`}
            clipPath={`url(#clip-${id})`}
          />
        )}

        {/* ── Layer 2a: Positive zone fill (green, above midline) ── */}
        {aboveArea && (
          <path
            d={aboveArea}
            fill={`url(#pos-${id})`}
            clipPath={`url(#clip-${id})`}
          />
        )}

        {/* ── Layer 2b: Negative zone fill (red, below midline) ── */}
        {belowArea && (
          <path
            d={belowArea}
            fill={`url(#neg-${id})`}
            clipPath={`url(#clip-${id})`}
          />
        )}

        {/* ── Layer 3: Blended main wave area ── */}
        {mainAreaPath && (
          <path
            d={mainAreaPath}
            fill={`url(#lg-${id})`}
            opacity="0.08"
            clipPath={`url(#clip-${id})`}
          />
        )}

        {/* ── Midline ── */}
        <line
          x1={pad} y1={midY} x2={W - pad} y2={midY}
          stroke="rgba(255,255,255,0.12)" strokeWidth="1" strokeDasharray="4 5"
        />

        {/* ── Zone labels ── */}
        <text x={pad + 5} y={midY - amp + 16} fontSize="9" fill="#4ade80" opacity="0.6" fontFamily="system-ui">+</text>
        <text x={pad + 5} y={midY + amp - 4} fontSize="9" fill="#f97316" opacity="0.6" fontFamily="system-ui">−</text>

        {/* ── Shadow glow stroke (blurred copy behind) ── */}
        {mainLine && (
          <path
            d={mainLine}
            fill="none"
            stroke={lastColor}
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.18"
            clipPath={`url(#clip-${id})`}
            style={{ filter: 'blur(4px)' }}
          />
        )}

        {/* ── Main wave stroke with colour gradient + glow ── */}
        {mainLine && (
          <path
            d={mainLine}
            fill="none"
            stroke={`url(#lg-${id})`}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            filter={`url(#glow-${id})`}
            clipPath={`url(#clip-${id})`}
          />
        )}

        {/* ── Live trailing dot with pulse ring ── */}
        {isLive && lastPt && (
          <>
            <circle cx={lastPt.x} cy={lastPt.y} r="5" fill={lastColor} opacity="0.95" />
            <circle cx={lastPt.x} cy={lastPt.y} r="5" fill="none" stroke={lastColor} strokeWidth="1.5" opacity="0.7">
              <animate attributeName="r" values="5;16;5" dur="2s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.7;0;0.7" dur="2s" repeatCount="indefinite" />
            </circle>
          </>
        )}
      </svg>
    </div>
  );
};



// ─── InfoIcon ─────────────────────────────────────────────────────────────────

const InfoIcon = () => (
  <svg
    width="14" height="14" viewBox="0 0 24 24" fill="none"
    className="cursor-help ml-1 flex-shrink-0"
    style={{ color: 'rgba(255,255,255,0.4)' }}
  >
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
    <path d="M12 16v-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M12 8h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

// ─── TimeAnalysis ─────────────────────────────────────────────────────────────

interface TimeAnalysisProps {
  title: string;
  emotionData?: Array<{
    emotion: string;
    timestamp: string;
    speaker: 'agent' | 'customer';
    text?: string;
  }>;
  isLive?: boolean;
  isMuted?: boolean;
}

const WINDOW_SECONDS = 60; // show last 60 seconds of data

const TimeAnalysis: React.FC<TimeAnalysisProps> = ({
  title,
  emotionData = [],
  isLive = true,
  isMuted = true,
}) => {
  const [dataPoints, setDataPoints] = useState<DataPoint[]>([]);
  const [elapsedTime, setElapsedTime] = useState(0);
  const startTimeRef = useRef<number | null>(null);
  const lastProcessedRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pausedAtRef = useRef<number | null>(null);

  const isAgent = title.toLowerCase().includes('agent');
  const speaker: 'agent' | 'customer' = isAgent ? 'agent' : 'customer';

  const tooltipText = isAgent
    ? "Analyzes the emotional tone expressed by agents. Tracks sentiment to help improve performance and satisfaction."
    : "Monitors customer emotions in real-time. Identifies satisfaction, frustration, or confusion to guide responses.";

  // ── Timer tied to mic on/off ──────────────────────────────────────────────
  useEffect(() => {
    if (!isMuted && isLive) {
      // Start or resume timer using absolute time
      timerRef.current = setInterval(() => {
        setElapsedTime(Date.now() / 1000);
      }, 100); // update 10 times per second for smooth scrolling

      return () => {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
      };
    } else if (isLive && isMuted) {
      // Keep it fixed when paused
      setElapsedTime(Date.now() / 1000);
    }
  }, [isMuted, isLive]);

  // ── Process incoming emotion data ─────────────────────────────────────────
  useEffect(() => {
    if (emotionData.length === 0) return;

    const filtered = emotionData.filter(
      e => e.speaker === speaker && (e.emotion === 'silence' || (e.text && e.text.trim() !== ''))
    );

    // Map all items to their true absolute timestamps
    setDataPoints(() => {
      const newPoints: DataPoint[] = filtered.map((e) => {
        // e.timestamp is an ISO string or time string
        const parsed = Date.parse(e.timestamp);
        const timeVal = isNaN(parsed) ? (Date.now() / 1000) : (parsed / 1000);
        return {
          time: timeVal,
          value: emotionToValue(e.emotion || 'neutral'),
          emotion: e.emotion || 'neutral',
        };
      });
      // Sort by time
      return newPoints.sort((a, b) => a.time - b.time);
    });
  }, [emotionData, speaker]);

  // ── Derived ───────────────────────────────────────────────────────────────
  const lastEmotion = dataPoints.length > 0 ? dataPoints[dataPoints.length - 1].emotion : 'neutral';
  const accentColor = emotionToColor(lastEmotion);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <TooltipProvider>
      <div
        className="rounded-xl flex flex-col overflow-hidden"
        style={{
          background: 'linear-gradient(160deg, #0f172a 0%, #1a2740 100%)',
          border: '1px solid rgba(255,255,255,0.08)',
          boxShadow: '0 4px 24px rgba(0,0,0,0.35)',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3 pt-3 pb-1">
          <div className="flex items-center">
            <span className="font-semibold text-sm text-white" style={{ letterSpacing: '0.01em' }}>{title}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="inline-flex"><InfoIcon /></div>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs text-xs">
                {tooltipText}
              </TooltipContent>
            </Tooltip>
          </div>

          <div className="flex items-center gap-2">
            {/* Mic status indicator */}
            {isLive && (
              <div className="flex items-center gap-1.5">
                {!isMuted ? (
                  <>
                    <span className="h-2 w-2 bg-red-400 rounded-full animate-pulse" />
                    <span className="text-xs text-slate-300">LIVE</span>
                  </>
                ) : (
                  <>
                    <span className="h-2 w-2 bg-slate-500 rounded-full" />
                    <span className="text-xs text-slate-500">PAUSED</span>
                  </>
                )}
              </div>
            )}

            {/* Current emotion pill */}
            {dataPoints.length > 0 && (
              <span
                className="text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap capitalize"
                style={{
                  background: `${accentColor}18`,
                  color: accentColor,
                  border: `1px solid ${accentColor}40`,
                  transition: 'all 0.4s ease',
                }}
              >
                {lastEmotion}
              </span>
            )}
          </div>
        </div>

        {/* Legend */}
        <div className="flex items-center gap-3 px-3 pb-2">
          {[
            { label: 'Positive', color: '#4ade80' },
            { label: 'Neutral', color: '#facc15' },
            { label: 'Silence', color: '#94a3b8' },
            { label: 'Negative', color: '#f97316' },
          ].map(({ label, color }) => (
            <span key={label} className="flex items-center gap-1 text-xs" style={{ color: 'rgba(255,255,255,0.55)' }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, display: 'inline-block', flexShrink: 0, boxShadow: `0 0 4px ${color}` }} />
              {label}
            </span>
          ))}
        </div>

        {/* Graph — fills available space */}
        <div className="flex-1 min-h-0 px-2 pb-2">
          <ContinuousWaveGraph
            dataPoints={dataPoints}
            isLive={isLive && !isMuted}
            elapsedTime={elapsedTime}
            windowSeconds={WINDOW_SECONDS}
          />
        </div>
      </div>
    </TooltipProvider>
  );
};

export default TimeAnalysis;