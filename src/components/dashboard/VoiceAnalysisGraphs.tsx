import React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// ─── Info Icon ────────────────────────────────────────────────────────────────
const InfoIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="cursor-help ml-1"
    style={{ color: 'rgba(255,255,255,0.35)' }}
  >
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
    <path d="M12 16v-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M12 8h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

// ─── Speedometer Gauge Component ─────────────────────────────────────────────
interface SpeedometerProps {
  value: number;          // current value (raw)
  min: number;
  max: number;
  silenceMax: number;     // up to this value → cream/white (silence) zone
  greenMax: number;       // up to this value → green zone
  yellowMax: number;      // up to this value → yellow zone  (red beyond)
  label: string;
  unit: string;
  avgValue: number;
  tooltipText: string;
  sweepKey?: number;     // increment to trigger bike cold-start sweep animation
}

const Speedometer: React.FC<SpeedometerProps> = ({
  value,
  min,
  max,
  silenceMax,
  greenMax,
  yellowMax,
  label,
  unit,
  avgValue,
  tooltipText,
  sweepKey = 0,
}) => {
  // ── Half-circle geometry ─────────────────────────────────────────────────
  const CX = 100, CY = 105, R = 88;
  const startAngle = 180;
  const endAngle = 360;
  const SWEEP = 180;

  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const valueToAngle = (v: number) => {
    const clamped = Math.max(min, Math.min(max, v));
    const pct = (clamped - min) / (max - min);
    return startAngle + pct * SWEEP;
  };

  const arcPath = (fromVal: number, toVal: number) => {
    const a1 = toRad(valueToAngle(fromVal));
    const a2 = toRad(valueToAngle(toVal));
    const x1 = CX + R * Math.cos(a1);
    const y1 = CY + R * Math.sin(a1);
    const x2 = CX + R * Math.cos(a2);
    const y2 = CY + R * Math.sin(a2);
    return `M ${x1} ${y1} A ${R} ${R} 0 0 1 ${x2} ${y2}`;
  };

  // ── Animated needle ──────────────────────────────────────────────────────
  const needleAngleRef = React.useRef(valueToAngle(value));
  const rafRef = React.useRef<number>(0);
  const [displayAngle, setDisplayAngle] = React.useState(() => valueToAngle(value));

  React.useEffect(() => {
    const target = valueToAngle(value);
    cancelAnimationFrame(rafRef.current);
    const step = () => {
      const diff = target - needleAngleRef.current;
      if (Math.abs(diff) < 0.4) {
        needleAngleRef.current = target;
        setDisplayAngle(target);
        return;
      }
      needleAngleRef.current += diff * 0.14;
      setDisplayAngle(needleAngleRef.current);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // ── Bike cold-start sweep: 0 → max → 0 when sweepKey increments ──────────
  React.useEffect(() => {
    if (!sweepKey) return;

    const angleStart = valueToAngle(min);
    const angleMax = valueToAngle(max);
    const PHASE1 = 700;
    const PHASE2 = 600;
    const TOTAL = PHASE1 + PHASE2;
    const t0 = performance.now();

    const easeInOut = (t: number) =>
      t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;

    cancelAnimationFrame(rafRef.current);

    const sweep = (now: number) => {
      const elapsed = now - t0;
      let angle: number;

      if (elapsed < PHASE1) {
        const p = easeInOut(Math.min(elapsed / PHASE1, 1));
        angle = angleStart + p * (angleMax - angleStart);
      } else if (elapsed < TOTAL) {
        const p = easeInOut(Math.min((elapsed - PHASE1) / PHASE2, 1));
        angle = angleMax - p * (angleMax - angleStart);
      } else {
        needleAngleRef.current = angleStart;
        setDisplayAngle(angleStart);
        return;
      }

      needleAngleRef.current = angle;
      setDisplayAngle(angle);
      rafRef.current = requestAnimationFrame(sweep);
    };

    rafRef.current = requestAnimationFrame(sweep);
    return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sweepKey]);

  const needleRad = toRad(displayAngle);
  const needleTipX = CX + (R - 10) * Math.cos(needleRad);
  const needleTipY = CY + (R - 10) * Math.sin(needleRad);

  // ── Zone colour — entire arc takes the colour of the current zone ────────
  // 🎨 TO CHANGE THE SILENCE/ZERO COLOUR: update '#64748b' on the line below
  const getZoneColor = (v: number) => {
    if (v <= silenceMax) return '#2076f0'; // slate-blue for silence/zero
    if (v <= greenMax) return '#22c55e'; // green
    if (v <= yellowMax) return '#facc15'; // yellow
    return '#ef4444';                       // red
  };

  const getZoneTextColor = (v: number) => {
    if (v <= silenceMax) return '#93c5fd'; // bright blue for silence
    if (v <= greenMax) return '#4ade80'; // bright green
    if (v <= yellowMax) return '#facc15'; // bright yellow
    return '#f87171';                       // bright red
  };

  // ── Hold last active colour for 1.5s after value drops to silence/zero ───
  // Prevents the arc snapping back to grey instantly between words.
  // 🕐 TO CHANGE THE HOLD DURATION: update the number below (in milliseconds)
  const COLOUR_HOLD_MS = 1500;
  const [heldColor, setHeldColor] = React.useState<string>('#64748b');
  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    if (value > silenceMax) {
      // Active speech — update colour immediately
      setHeldColor(getZoneColor(value));
    } else {
      // Silence — hold the current colour, then reset after delay
      holdTimerRef.current = setTimeout(() => {
        setHeldColor('#64748b');
      }, COLOUR_HOLD_MS);
    }
    return () => { if (holdTimerRef.current) clearTimeout(holdTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const zoneColor = heldColor;
  const zoneTextColor = getZoneTextColor(value);

  // ── Tick marks (11 ticks across the arc) ────────────────────────────────
  const ticks = Array.from({ length: 11 }, (_, i) => i / 10);
  const tickAngles = ticks.map(t => toRad(startAngle + t * SWEEP));

  return (
    <div className="flex flex-col items-center w-full">
      {/* Title + info */}
      <div className="flex items-center mb-0">
        <h4 className="text-sm font-semibold" style={{ color: '#e2e8f0' }}>{label}</h4>
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="inline-flex"><InfoIcon /></div>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs">
            <p>{tooltipText}</p>
          </TooltipContent>
        </Tooltip>
      </div>

      {/* SVG */}
      <svg viewBox="0 0 200 130" width="100%" style={{ maxWidth: 220, overflow: 'visible' }}>
        <defs>
          {/* glow for arc */}
          <filter id={`glow-arc-${label.replace(/\s+/g, '-')}`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          {/* glow for needle */}
          <filter id={`glow-needle-${label.replace(/\s+/g, '-')}`} x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        {/* ── Arc tracks ── */}
        {/* Background dark track */}
        <path d={arcPath(min, max)} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={16} strokeLinecap="round" />

        {/* Single full arc in current zone colour — with glow */}
        {/* Glow layer behind */}
        <path
          d={arcPath(min, max)}
          fill="none"
          stroke={zoneColor}
          strokeWidth={20}
          strokeLinecap="round"
          opacity={0.25}
          filter={`url(#glow-arc-${label.replace(/\s+/g, '-')})`}
          style={{ transition: 'stroke 0.5s ease' }}
        />
        {/* Main arc */}
        <path
          d={arcPath(min, max)}
          fill="none"
          stroke={zoneColor}
          strokeWidth={14}
          strokeLinecap="round"
          opacity={0.95}
          style={{ transition: 'stroke 0.5s ease' }}
        />

        {/* ── Tick marks ── */}
        {tickAngles.map((rad, i) => {
          const isMajor = i % 5 === 0;
          const inner = R - (isMajor ? 22 : 16);
          const outer = R - 8;
          return (
            <line
              key={i}
              x1={CX + inner * Math.cos(rad)} y1={CY + inner * Math.sin(rad)}
              x2={CX + outer * Math.cos(rad)} y2={CY + outer * Math.sin(rad)}
              stroke={isMajor ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.15)'}
              strokeWidth={isMajor ? 2.5 : 1.2}
              strokeLinecap="round"
            />
          );
        })}

        {/* ── Scale labels (0%, 25%, 50%, 75%, 100% of range) inside the arc ── */}
        {[0, 0.25, 0.5, 0.75, 1.0].map((t, i) => {
          const angle = toRad(startAngle + t * SWEEP);
          const labelR = R - 32;
          const lx = CX + labelR * Math.cos(angle);
          const ly = CY + labelR * Math.sin(angle);
          const scaleVal = min + t * (max - min);
          const lbl = (max - min) >= 10
            ? Math.round(scaleVal).toString()
            : scaleVal.toFixed(1);
          const anchor = t === 0 ? 'start' : t === 1 ? 'end' : 'middle';
          return (
            <text key={i} x={lx} y={ly + 3}
              textAnchor={anchor}
              fill="rgba(255,255,255,0.5)" fontSize="8" fontWeight="600"
              fontFamily="system-ui, sans-serif"
            >{lbl}</text>
          );
        })}

        {/* ── Needle — bright white with glow ── */}
        {/* Glow shadow behind needle */}
        <line
          x1={CX} y1={CY}
          x2={needleTipX} y2={needleTipY}
          stroke={zoneColor}
          strokeWidth={5}
          strokeLinecap="round"
          opacity={0.35}
          filter={`url(#glow-needle-${label.replace(/\s+/g, '-')})`}
        />
        {/* Needle itself */}
        <line
          x1={CX} y1={CY}
          x2={needleTipX} y2={needleTipY}
          stroke="#ffffff"
          strokeWidth={2.5}
          strokeLinecap="round"
        />

        {/* ── Centre pivot ── */}
        <circle cx={CX} cy={CY} r={8} fill="rgba(255,255,255,0.15)" />
        <circle cx={CX} cy={CY} r={5} fill="#334155" stroke="rgba(255,255,255,0.3)" strokeWidth={1} />
        <circle cx={CX} cy={CY} r={2.5} fill="white" />

        {/* ── Value display ── */}
        <rect
          x={CX - 44} y={CY + 12}
          width={88} height={28}
          rx={8}
          fill="rgba(0,0,0,0.55)"
          stroke={zoneColor}
          strokeWidth={1.5}
          filter={`drop-shadow(0 0 6px ${zoneColor}60)`}
        />
        <text
          x={CX} y={CY + 31}
          textAnchor="middle"
          fill={zoneTextColor}
          fontSize="13"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
        >
          {isNaN(value) || value === 0 ? '—' : value.toFixed(1)}{unit ? ` ${unit}` : ''}
        </text>

        {/* ── Avg marker dashed line on arc ── */}
        {avgValue > 0 && (() => {
          const avgRad = toRad(valueToAngle(avgValue));
          return (
            <g>
              <line
                x1={CX + (R - 24) * Math.cos(avgRad)} y1={CY + (R - 24) * Math.sin(avgRad)}
                x2={CX + (R + 4) * Math.cos(avgRad)} y2={CY + (R + 4) * Math.sin(avgRad)}
                stroke="rgba(255,255,255,0.6)" strokeWidth={2} strokeDasharray="3 2.5"
              />
              <text
                x={CX + (R + 18) * Math.cos(avgRad)}
                y={CY + (R + 18) * Math.sin(avgRad)}
                textAnchor="middle"
                fill="rgba(255,255,255,0.5)"
                fontSize="8"
                fontFamily="system-ui"
              >Avg</text>
            </g>
          );
        })()}

        {/* ── Min / Max labels at arc ends ── */}
        <text x={12} y={CY + 4} textAnchor="middle"
          fill="#9ca3af" fontSize="9" fontFamily="system-ui"
        >{min}</text>
        <text x={188} y={CY + 4} textAnchor="middle"
          fill="#9ca3af" fontSize="9" fontFamily="system-ui"
        >{max}</text>
      </svg>

      {/* Zone legend — white text, glowing dots */}
      <div className="flex gap-2 mt-[15px] text-[10px] font-medium flex-wrap justify-center" style={{ color: 'rgba(255,255,255,0.7)' }}>
        <span className="flex items-center gap-0.5">
          <span className="inline-block w-2 h-2 rounded-full" style={{ background: '#f59e0b', boxShadow: '0 0 4px #f59e0b' }} /> Silence
        </span>
        <span className="flex items-center gap-0.5">
          <span className="inline-block w-2 h-2 rounded-full" style={{ background: '#22c55e', boxShadow: '0 0 4px #22c55e' }} /> Good
        </span>
        <span className="flex items-center gap-0.5">
          <span className="inline-block w-2 h-2 rounded-full" style={{ background: '#facc15', boxShadow: '0 0 4px #facc15' }} /> Caution
        </span>
        <span className="flex items-center gap-0.5">
          <span className="inline-block w-2 h-2 rounded-full" style={{ background: '#ef4444', boxShadow: '0 0 4px #ef4444' }} /> Alert
        </span>
      </div>
    </div>
  );
};

// ─── Props ────────────────────────────────────────────────────────────────────
interface VoiceAnalysisGraphsProps {
  pitchData: Array<{ time: string; value: number }>;
  energyData: Array<{ time: string; value: number }>;
  speakingRateData: Array<{ time: string; value: number }>;
  emotion: string;
  engagement_level?: string;
  hnr: string;
  shimmer: string;
  tension: string;
  isRecording?: boolean;
  isEmployeeSpeaking?: boolean;
}

const HOLD_MS = 1500;

const VoiceAnalysisGraphs: React.FC<VoiceAnalysisGraphsProps> = ({
  pitchData,
  energyData,
  speakingRateData,
  emotion,
  engagement_level = "Low",
  hnr,
  shimmer,
  tension,
  isRecording = false,
  isEmployeeSpeaking = false,
}) => {
  const [lastHighAt, setLastHighAt] = React.useState<number | null>(null);
  const [now, setNow] = React.useState(Date.now());

  const [sweepKey, setSweepKey] = React.useState(0);
  const prevRecordingRef = React.useRef(false);
  React.useEffect(() => {
    if (isRecording && !prevRecordingRef.current) {
      setSweepKey(k => k + 1);
    }
    prevRecordingRef.current = isRecording;
  }, [isRecording]);

  // ── Threshold calibration (matched to real Parselmouth / librosa output) ──
  // HNR: Parselmouth dB scale. Normal speech 10–25 dB. Alert below 7 dB.
  const HNR_THRESHOLD = 7;          // dB – below this = strained/noisy
  const HNR_MAX = 30;               // dB ceiling for % display

  // Shimmer (local): Parselmouth ratio 0–1. Healthy ≤ 0.20, pathological > 0.20.
  const SHIMMER_THRESHOLD = 0.20;   // ratio – above this = unstable voice
  const SHIMMER_MAX = 0.40;         // display ceiling

  // Tension = librosa spectral_centroid (Hz). Typical speech: 1500–3500 Hz.
  // Alert only when very high centroid (strained/pressed voice).
  const TENSION_THRESHOLD = 3500;   // Hz – above this = tense/high-pitched
  const TENSION_MAX = 6000;         // Hz display ceiling

  const ArrowUp = () => (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" className="inline ml-1" style={{ verticalAlign: 'middle' }}>
      <path d="M10 15V5M10 5L5 10M10 5L15 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  const ArrowDown = () => (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" className="inline ml-1" style={{ verticalAlign: 'middle' }}>
      <path d="M10 5v10M10 15l-5-5M10 15l5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );

  const [lastHNR, setLastHNR] = React.useState('NA');
  const [lastShimmer, setLastShimmer] = React.useState('NA');
  const [lastTension, setLastTension] = React.useState('NA');

  const hnrTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const shimmerTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const tensionTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => { 
    if (hnr !== 'NA' && hnr !== undefined && hnr !== null && hnr !== '') {
      if (hnrTimerRef.current) clearTimeout(hnrTimerRef.current);
      setLastHNR(hnr); 
      hnrTimerRef.current = setTimeout(() => setLastHNR('NA'), 2000);
    }
  }, [hnr]);

  React.useEffect(() => { 
    if (shimmer !== 'NA' && shimmer !== undefined && shimmer !== null && shimmer !== '') {
      if (shimmerTimerRef.current) clearTimeout(shimmerTimerRef.current);
      setLastShimmer(shimmer);
      shimmerTimerRef.current = setTimeout(() => setLastShimmer('NA'), 2000);
    }
  }, [shimmer]);

  React.useEffect(() => { 
    if (tension !== 'NA' && tension !== undefined && tension !== null && tension !== '') {
      if (tensionTimerRef.current) clearTimeout(tensionTimerRef.current);
      setLastTension(tension);
      tensionTimerRef.current = setTimeout(() => setLastTension('NA'), 2000);
    }
  }, [tension]);
  

  const hnrDisplay = lastHNR;
  const shimmerDisplay = lastShimmer;
  const tensionDisplay = lastTension;

  const hnrNum = parseFloat(hnrDisplay);
  const shimmerNum = parseFloat(shimmerDisplay);
  const tensionNum = parseFloat(tensionDisplay);

  const clamp = (v: number, min = 0, max = 100) => Math.max(min, Math.min(max, v));
  const mapToPercent = (value: number, max: number, invert = false) => {
    if (isNaN(value)) return NaN;
    const v = Math.max(0, Math.min(max, value));
    const p = invert ? (1 - v / max) * 100 : (v / max) * 100;
    return clamp(Math.round(p), 0, 100);
  };

  const hnrPercentNum = mapToPercent(hnrNum, HNR_MAX, false);
  const shimmerPercentNum = mapToPercent(shimmerNum, SHIMMER_MAX, false);
  const shimmerPercentDisplay = isNaN(shimmerNum) ? NaN : clamp(Math.round((Math.max(0, Math.min(SHIMMER_MAX, shimmerNum)) / SHIMMER_MAX) * 100));
  const tensionPercentNum = mapToPercent(tensionNum, TENSION_MAX, false);

  const HNR_THRESHOLD_PERCENT = Math.round((HNR_THRESHOLD / HNR_MAX) * 100);
  const SHIMMER_THRESHOLD_PERCENT = Math.round((SHIMMER_THRESHOLD / SHIMMER_MAX) * 100);
  const TENSION_THRESHOLD_PERCENT = Math.round((TENSION_THRESHOLD / TENSION_MAX) * 100);

  const hnrArrow = !isNaN(hnrPercentNum) && hnrPercentNum >= HNR_THRESHOLD_PERCENT ? <ArrowUp /> : <ArrowDown />;
  const shimmerOverThreshold = !isNaN(shimmerNum) && shimmerNum >= SHIMMER_THRESHOLD;
  const shimmerArrow = shimmerOverThreshold ? <ArrowUp /> : <ArrowDown />;
  const tensionOverThreshold = !isNaN(tensionPercentNum) && tensionPercentNum >= TENSION_THRESHOLD_PERCENT;
  const tensionArrow = tensionOverThreshold ? <ArrowUp /> : <ArrowDown />;

  const hnrArrowColor = !isNaN(hnrPercentNum) && hnrPercentNum >= HNR_THRESHOLD_PERCENT ? 'text-green-600' : 'text-red-600';
  const shimmerArrowColor = shimmerOverThreshold ? 'text-red-600' : 'text-green-600';
  const tensionArrowColor = tensionOverThreshold ? 'text-red-600' : 'text-green-600';

  React.useEffect(() => { console.log('Engagement Level:', engagement_level); }, [engagement_level]);
  React.useEffect(() => { if (engagement_level === "High") setLastHighAt(Date.now()); }, [engagement_level]);
  React.useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(interval);
  }, []);

  const shouldHoldHigh = lastHighAt && (now - lastHighAt < HOLD_MS);
  const showValue = shouldHoldHigh ? "High" : engagement_level;
  const showColor = shouldHoldHigh ? "red" : "#15803d";

  const lastNonZero = (arr: Array<{ time: string; value: number }> | undefined) => {
    if (!arr) return 0;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i].value > 0.001) return arr[i].value;
    }
    return 0;
  };
  const avgNonZero = (arr: Array<{ time: string; value: number }> | undefined) => {
    if (!arr) return 0;
    const filtered = arr.filter(d => d.value > 0.001);
    if (!filtered.length) return 0;
    return filtered.reduce((s, d) => s + d.value, 0) / filtered.length;
  };

  const normEnergy = (v: number) => {
    if (v <= 0.005) return 0;
    // Raw energy is RMS float32 (0.0–1.0). Scale to 0–1 with soft compression
    // Typical speech is 0.02–0.15; multiply by 5 so normal speech falls in 0.1–0.75 range
    return Math.max(0, Math.min(1, v * 5));
  };

  const latest = (arr: Array<{ time: string; value: number }> | undefined) =>
    arr && arr.length > 0 ? arr[arr.length - 1].value : 0;

  const currentPitch = Math.max(0, Math.min(400, latest(pitchData)));
  const avgPitch = Math.max(0, Math.min(400, avgNonZero(pitchData)));

  const currentEnergy = normEnergy(latest(energyData));
  const avgEnergy = normEnergy(avgNonZero(energyData));

  // Agent is actively speaking when pitch or energy is above silence threshold
  // (mirrors the speedometer silence zones: pitch>50 Hz, energy>0.08)
  const isAgentSpeaking = isRecording && (currentPitch > 50 || currentEnergy > 0.08);

  const currentSpeakingRate = Math.max(0, Math.min(300, latest(speakingRateData)));
  const avgSpeakingRate = Math.max(0, Math.min(300, avgNonZero(speakingRateData)));

  const getCardStyle = (
    v: number,
    silenceMax: number,
    greenMax: number,
    yellowMax: number
  ): React.CSSProperties => {
    if (v <= silenceMax)
      return { background: 'linear-gradient(135deg,#1a1f2e 0%,#1e2535 100%)', borderColor: 'rgba(253,230,138,0.25)', transition: 'background 0.6s, border-color 0.6s' };
    if (v <= greenMax)
      return { background: 'linear-gradient(135deg,#0f2a1a 0%,#122e1e 100%)', borderColor: 'rgba(134,239,172,0.25)', transition: 'background 0.6s, border-color 0.6s' };
    if (v <= yellowMax)
      return { background: 'linear-gradient(135deg,#231c06 0%,#2a2208 100%)', borderColor: 'rgba(253,224,71,0.25)', transition: 'background 0.6s, border-color 0.6s' };
    return { background: 'linear-gradient(135deg,#2a0c0e 0%,#320d10 100%)', borderColor: 'rgba(252,165,165,0.25)', transition: 'background 0.6s, border-color 0.6s' };
  };

  const pitchCardStyle = getCardStyle(currentPitch, 50, 200, 300);
  const energyCardStyle = getCardStyle(currentEnergy, 0.08, 0.5, 0.75);
  // Speaking Rate zones: <30 silence, 30–150 good (conversational), 150–180 caution (fast), >180 alert
  const speakingRateCardStyle = getCardStyle(currentSpeakingRate, 30, 150, 180);

  const paleGood = { background: '#f0fdf4', borderColor: '#86efac', transition: 'background 0.6s, border-color 0.6s' } as React.CSSProperties;
  const paleAlert = { background: '#fff1f2', borderColor: '#fca5a5', transition: 'background 0.6s, border-color 0.6s' } as React.CSSProperties;
  const paleNeutral = { background: '#f8fafc', borderColor: '#e2e8f0', transition: 'background 0.6s, border-color 0.6s' } as React.CSSProperties;

  const hnrCardStyle = isNaN(hnrPercentNum) ? paleNeutral : hnrPercentNum >= HNR_THRESHOLD_PERCENT ? paleGood : paleAlert;
  const shimmerCardStyle = isNaN(shimmerNum) ? paleNeutral : shimmerOverThreshold ? paleAlert : paleGood;
  const tensionCardStyle = isNaN(tensionPercentNum) ? paleNeutral : tensionOverThreshold ? paleAlert : paleGood;

  // Status-driven vibrant card backgrounds (photo1-style thick colours)
  const mkBg = (good: boolean | null): React.CSSProperties => {
    if (good === null) return { // NA / no data
      background: 'linear-gradient(135deg, #64748b 0%, #475569 100%)',
      border: 'none',
      boxShadow: '0 4px 14px rgba(100,116,139,0.45)',
      transition: 'background 0.6s, box-shadow 0.6s',
    };
    if (good) return {  // Good ✓
      background: 'linear-gradient(135deg, #22c55e 0%, #15803d 100%)',
      border: 'none',
      boxShadow: '0 4px 14px rgba(34,197,94,0.45)',
      transition: 'background 0.6s, box-shadow 0.6s',
    };
    return {            // Alert ✗
      background: 'linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)',
      border: 'none',
      boxShadow: '0 4px 14px rgba(239,68,68,0.45)',
      transition: 'background 0.6s, box-shadow 0.6s',
    };
  };

  const hnrGood = isNaN(hnrPercentNum) ? null : hnrPercentNum >= HNR_THRESHOLD_PERCENT;
  const shimGood = isNaN(shimmerNum) ? null : !shimmerOverThreshold;
  const tensGood = isNaN(tensionPercentNum) ? null : !tensionOverThreshold;

  const hnrBg = mkBg(hnrGood);
  const shimmerBg = mkBg(shimGood);
  const tensionBg = mkBg(tensGood);

  // Status label shown on each card
  const statusLabel = (good: boolean | null) =>
    good === null ? '— NA' : good ? '✓ Good' : '✗ Alert';
  const statusLabelColor = (good: boolean | null) =>
    good === null ? 'rgba(255,255,255,0.6)' : good ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.9)';

  const cardTextShadow = '0 1px 4px rgba(0,0,0,0.35)';

  return (
    <TooltipProvider>
      <div className="rounded-md p-2" style={{ background: 'linear-gradient(160deg, #0d1117 0%, #131c2e 100%)', border: '1px solid rgba(255,255,255,0.08)' }}>
        {/* Header */}
        <h3
          className="mb-2 text-center px-2 py-1 text-base font-semibold"
          style={{ letterSpacing: '0.01em', color: '#f1f5f9' }}
        >
          <span style={{ color: '#f1f5f9' }}>Real Time Voice Analysis</span>
          <span className="mx-2 font-normal" style={{ color: 'rgba(255,255,255,0.3)' }}>|</span>
          <span className="mx-2 font-medium" style={{ color: showColor, transition: 'color 0.3s' }}>
            Engagement Level: {showValue}
          </span>
        </h3>

        {/* ── Speaker Indicator ── */}
        <div style={{
          marginTop: 4,
          marginBottom: 12,
          display: 'flex',
          alignItems: 'stretch',
          gap: 8,
          borderRadius: 12,
          overflow: 'hidden',
          border: '1px solid rgba(255,255,255,0.08)',
        }}>

          {/* ── Agent (left) ── */}
          <div style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 14px',
            borderRadius: '12px 0 0 12px',
            background: isRecording
              ? 'linear-gradient(135deg, rgba(34,197,94,0.18) 0%, rgba(16,185,129,0.10) 100%)'
              : 'rgba(255,255,255,0.03)',
            border: isRecording ? '1px solid rgba(34,197,94,0.35)' : '1px solid transparent',
            transition: 'background 0.4s ease, border 0.4s ease',
            boxShadow: isRecording ? '0 0 16px rgba(34,197,94,0.15)' : 'none',
          }}>
            {/* Avatar + label */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {/* Agent avatar image */}
              <div style={{
                width: 40, height: 40, borderRadius: '50%',
                overflow: 'hidden',
                flexShrink: 0,
                boxShadow: isRecording
                  ? '0 0 0 2px #22c55e, 0 0 14px rgba(34,197,94,0.55)'
                  : '0 0 0 2px rgba(255,255,255,0.12)',
                transition: 'box-shadow 0.4s ease',
                filter: isRecording ? 'none' : 'grayscale(60%) brightness(0.7)',
              }}>
                <img
                  src={`${import.meta.env.BASE_URL}agent-avatar.png`}
                  alt="Agent"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: isAgentSpeaking ? '#4ade80' : 'rgba(255,255,255,0.4)', letterSpacing: '0.04em', transition: 'color 0.4s' }}>AGENT</div>
                <div style={{ fontSize: 10, color: isAgentSpeaking ? 'rgba(74,222,128,0.8)' : 'rgba(255,255,255,0.25)', transition: 'color 0.4s' }}>
                  {isAgentSpeaking ? 'Speaking' : (isRecording ? 'Listening' : 'Idle')}
                </div>
              </div>
            </div>

            {/* Soundwave bars (right side of agent block) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, height: 28, flex: 1, overflow: 'hidden', marginLeft: 16 }}>
              {/* Added more bars to fill the space visually */}
              {[
                0.3, 0.5, 0.4, 0.6, 0.8, 1.0, 0.75, 0.6, 0.45, 0.8,
                0.65, 0.5, 0.7, 0.9, 0.6, 0.4, 0.8, 0.5, 0.95, 0.7
              ].map((h, i) => (
                <div
                  key={i}
                  style={{
                    width: 3,
                    borderRadius: 3,
                    flexShrink: 0,
                    height: isAgentSpeaking ? `${h * 100}%` : '20%',
                    background: isAgentSpeaking
                      ? `rgba(74,222,128,${0.3 + h * 0.7})`
                      : 'rgba(255,255,255,0.15)',
                    animationName: isAgentSpeaking ? 'speakerBar' : 'none',
                    animationDuration: `${0.5 + (i % 5) * 0.1}s`,
                    animationTimingFunction: 'ease-in-out',
                    animationIterationCount: 'infinite',
                    animationDirection: 'alternate',
                    animationDelay: `${i * 0.04}s`,
                    transition: 'height 0.3s ease, background 0.4s ease',
                  }}
                />
              ))}
            </div>
          </div>

          {/* ── Divider ── */}
          <div style={{ width: 1, background: 'rgba(255,255,255,0.08)', flexShrink: 0 }} />

          {/* ── Employee (right) ── */}
          <div style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 14px',
            borderRadius: '0 12px 12px 0',
            background: isEmployeeSpeaking
              ? 'linear-gradient(135deg, rgba(99,102,241,0.18) 0%, rgba(139,92,246,0.10) 100%)'
              : 'rgba(255,255,255,0.03)',
            border: isEmployeeSpeaking ? '1px solid rgba(99,102,241,0.35)' : '1px solid transparent',
            transition: 'background 0.4s ease, border 0.4s ease',
            boxShadow: isEmployeeSpeaking ? '0 0 16px rgba(99,102,241,0.15)' : 'none',
          }}>
            {/* Soundwave bars (left side of employee block) */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, height: 28, flex: 1, overflow: 'hidden', marginRight: 16 }}>
              {[
                0.4, 0.6, 0.3, 0.5, 0.7, 0.95, 0.5, 0.8, 0.4, 0.6,
                0.9, 0.7, 0.5, 0.65, 0.8, 0.45, 0.6, 0.75, 1.0, 0.85
              ].map((h, i) => (
                <div
                  key={i}
                  style={{
                    width: 3,
                    borderRadius: 3,
                    flexShrink: 0,
                    height: isEmployeeSpeaking ? `${h * 100}%` : '20%',
                    background: isEmployeeSpeaking
                      ? `rgba(129,140,248,${0.3 + h * 0.7})`
                      : 'rgba(255,255,255,0.15)',
                    animationName: isEmployeeSpeaking ? 'speakerBar' : 'none',
                    animationDuration: `${0.5 + (i % 5) * 0.1}s`,
                    animationTimingFunction: 'ease-in-out',
                    animationIterationCount: 'infinite',
                    animationDirection: 'alternate',
                    animationDelay: `${i * 0.04}s`,
                    transition: 'height 0.3s ease, background 0.4s ease',
                  }}
                />
              ))}
            </div>

            {/* Avatar + label */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: isEmployeeSpeaking ? '#818cf8' : 'rgba(255,255,255,0.4)', letterSpacing: '0.04em', textAlign: 'right', transition: 'color 0.4s' }}>EMPLOYEE</div>
                <div style={{ fontSize: 10, color: isEmployeeSpeaking ? 'rgba(129,140,248,0.8)' : 'rgba(255,255,255,0.25)', textAlign: 'right', transition: 'color 0.4s' }}>
                  {isEmployeeSpeaking ? 'Speaking' : 'Idle'}
                </div>
              </div>
              {/* Employee avatar image */}
              <div style={{
                width: 40, height: 40, borderRadius: '50%',
                overflow: 'hidden',
                flexShrink: 0,
                boxShadow: isEmployeeSpeaking
                  ? '0 0 0 2px #818cf8, 0 0 14px rgba(99,102,241,0.55)'
                  : '0 0 0 2px rgba(255,255,255,0.12)',
                transition: 'box-shadow 0.4s ease',
                filter: isEmployeeSpeaking ? 'none' : 'grayscale(60%) brightness(0.7)',
              }}>
                <img
                  src={`${import.meta.env.BASE_URL}employee-avatar.png`}
                  alt="Employee"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
            </div>
          </div>
        </div>

        <style>{`
          @keyframes speakerBar {
            from { transform: scaleY(0.35); }
            to   { transform: scaleY(1); }
          }
        `}</style>


        {/* ── Speedometer Gauges ── */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Pitch */}
          <div className="rounded-lg shadow border p-3 flex flex-col items-center" style={pitchCardStyle}>
            <Speedometer
              value={currentPitch}
              min={0}
              max={400}
              silenceMax={50}
              greenMax={200}
              yellowMax={300}
              label="Pitch"
              unit="Hz"
              avgValue={avgPitch}
              tooltipText="Fundamental frequency of voice. Cream 0–50 Hz (silence), Green 50–200 Hz (normal), Yellow 200–300 Hz (elevated), Red 300–400 Hz (very high)."
              sweepKey={sweepKey}
            />
          </div>

          {/* Energy */}
          <div className="rounded-lg shadow border p-3 flex flex-col items-center" style={energyCardStyle}>
            <Speedometer
              value={currentEnergy}
              min={0}
              max={1}
              silenceMax={0.08}
              greenMax={0.5}
              yellowMax={0.75}
              label="Energy"
              unit=""
              avgValue={avgEnergy}
              tooltipText="Normalised vocal intensity 0–1. Cream 0–0.08 (silence), Green 0.08–0.5 (calm), Yellow 0.5–0.75 (moderate), Red 0.75–1 (intense)."
              sweepKey={sweepKey}
            />
          </div>

          {/* Speaking Rate */}
          <div className="rounded-lg shadow border p-3 flex flex-col items-center" style={speakingRateCardStyle}>
            <Speedometer
              value={currentSpeakingRate}
              min={0}
              max={300}
              silenceMax={30}
              greenMax={150}
              yellowMax={180}
              label="Speaking Rate"
              unit="WPM"
              avgValue={avgSpeakingRate}
              tooltipText="Words per minute. Blue 0–30 WPM (silence/thinking), Green 30–150 WPM (natural conversational pace), Yellow 150–180 WPM (fast), Red 180+ WPM (very fast — may be hard to follow)."
              sweepKey={sweepKey}
            />
          </div>
        </div>

        {/* ── Score Cards Row ── */}
        <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-2">

          {/* HNR Card */}
          <div className="rounded-xl flex flex-col items-center justify-center py-3 px-3 relative overflow-hidden" style={hnrBg}>
            {/* Ghost big icon background */}
            <svg className="absolute right-2 top-1/2 -translate-y-1/2 opacity-10" width="56" height="56" viewBox="0 0 24 24" fill="white">
              <path d="M12 3a9 9 0 0 1 9 9c0 3.6-2.1 6.7-5.2 8.2L15 21H9l-.8-1.8A9 9 0 0 1 3 12a9 9 0 0 1 9-9zm0 2a7 7 0 0 0-7 7c0 2.8 1.6 5.2 4 6.4V19h6v-.6c2.4-1.2 4-3.6 4-6.4a7 7 0 0 0-7-7z" />
            </svg>
            <div className="flex items-center gap-1 z-10 w-full justify-between">
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-bold tracking-widest uppercase" style={{ color: 'rgba(255,255,255,0.85)', textShadow: cardTextShadow }}>HNR</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="inline-flex cursor-help">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style={{ color: 'rgba(255,255,255,0.7)' }} className="ml-0.5">
                        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                        <path d="M12 16v-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        <path d="M12 8h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-xs">
                    <p>🎤 Harmonic-to-Noise Ratio (HNR): Voice quality measure (in dB). Higher = clearer voice, Lower = noisier/hoarse.</p>
                  </TooltipContent>
                </Tooltip>
              </div>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.18)', color: statusLabelColor(hnrGood), textShadow: cardTextShadow }}>
                {statusLabel(hnrGood)}
              </span>
            </div>
            <div className="z-10 flex items-end gap-2 mt-1">
              <span className="text-3xl font-extrabold leading-none" style={{ color: '#fff', textShadow: cardTextShadow }}>
                {isNaN(hnrPercentNum) ? 'NA' : `${hnrPercentNum}%`}
              </span>
              <span className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.8)', textShadow: cardTextShadow }}>({hnrDisplay} dB)</span>
              <span className={`mb-1 ${hnrArrowColor === 'text-green-600' ? '' : ''}`} style={{ color: '#fff', textShadow: cardTextShadow }}>{hnrArrow}</span>
            </div>
            <div className="z-10 mt-1 text-[11px] font-medium" style={{ color: 'rgba(255,255,255,0.75)', textShadow: cardTextShadow }}>
              Threshold: {isNaN(HNR_THRESHOLD_PERCENT) ? 'NA' : `≥ ${HNR_THRESHOLD} dB (${HNR_THRESHOLD_PERCENT}%)`}
            </div>
          </div>

          {/* Shimmer Card */}
          <div className="rounded-xl flex flex-col items-center justify-center py-3 px-3 relative overflow-hidden" style={shimmerBg}>
            <svg className="absolute right-2 top-1/2 -translate-y-1/2 opacity-10" width="56" height="56" viewBox="0 0 24 24" fill="white">
              <path d="M3 18h6v-2H3v2zm0-5h12v-2H3v2zm0-7v2h18V6H3z" />
            </svg>
            <div className="flex items-center gap-1 z-10 w-full justify-between">
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-bold tracking-widest uppercase" style={{ color: 'rgba(255,255,255,0.85)', textShadow: cardTextShadow }}>Shimmer</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="inline-flex cursor-help">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style={{ color: 'rgba(255,255,255,0.7)' }} className="ml-0.5">
                        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                        <path d="M12 16v-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        <path d="M12 8h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-xs">
                    <p>🌊 Shimmer: Cycle-to-cycle variation in voice amplitude (APQ). Higher shimmer = unstable or breathy voice.</p>
                  </TooltipContent>
                </Tooltip>
              </div>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.18)', color: statusLabelColor(shimGood), textShadow: cardTextShadow }}>
                {statusLabel(shimGood)}
              </span>
            </div>
            <div className="z-10 flex items-end gap-2 mt-1">
              <span className="text-3xl font-extrabold leading-none" style={{ color: '#fff', textShadow: cardTextShadow }}>
                {isNaN(shimmerPercentDisplay) ? 'NA' : `${shimmerPercentDisplay}%`}
              </span>
              <span className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.8)', textShadow: cardTextShadow }}>({shimmerDisplay} APQ)</span>
              <span className="mb-1" style={{ color: '#fff', textShadow: cardTextShadow }}>{shimmerArrow}</span>
            </div>
            <div className="z-10 mt-1 text-[11px] font-medium" style={{ color: 'rgba(255,255,255,0.75)', textShadow: cardTextShadow }}>
              Threshold: {isNaN(SHIMMER_THRESHOLD_PERCENT) ? 'NA' : `≤ ${SHIMMER_THRESHOLD} APQ (${SHIMMER_THRESHOLD_PERCENT}%)`}
            </div>
          </div>

          {/* Tension Card */}
          <div className="rounded-xl flex flex-col items-center justify-center py-3 px-3 relative overflow-hidden" style={tensionBg}>
            <svg className="absolute right-2 top-1/2 -translate-y-1/2 opacity-10" width="56" height="56" viewBox="0 0 24 24" fill="white">
              <path d="M7 2v11h3v9l7-12h-4l4-8z" />
            </svg>
            <div className="flex items-center gap-1 z-10 w-full justify-between">
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-bold tracking-widest uppercase" style={{ color: 'rgba(255,255,255,0.85)', textShadow: cardTextShadow }}>Tension</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="inline-flex cursor-help">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style={{ color: 'rgba(255,255,255,0.7)' }} className="ml-0.5">
                        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                        <path d="M12 16v-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        <path d="M12 8h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-xs">
                    <p>⚡ Tension: Perceived strain in voice production (unitless index). Higher tension = stressed or pressed voice.</p>
                  </TooltipContent>
                </Tooltip>
              </div>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.18)', color: statusLabelColor(tensGood), textShadow: cardTextShadow }}>
                {statusLabel(tensGood)}
              </span>
            </div>
            <div className="z-10 flex items-end gap-2 mt-1">
              <span className="text-3xl font-extrabold leading-none" style={{ color: '#fff', textShadow: cardTextShadow }}>
                {isNaN(tensionPercentNum) ? 'NA' : `${tensionPercentNum}%`}
              </span>
              <span className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.8)', textShadow: cardTextShadow }}>({tensionDisplay})</span>
              <span className="mb-1" style={{ color: '#fff', textShadow: cardTextShadow }}>{tensionArrow}</span>
            </div>
            <div className="z-10 mt-1 text-[11px] font-medium" style={{ color: 'rgba(255,255,255,0.75)', textShadow: cardTextShadow }}>
              Threshold: {isNaN(TENSION_THRESHOLD_PERCENT) ? 'NA' : `≤ ${TENSION_THRESHOLD} (${TENSION_THRESHOLD_PERCENT}%)`}
            </div>
          </div>

        </div>

      </div>
    </TooltipProvider>
  );
};

export default VoiceAnalysisGraphs;