import React, { useState } from 'react';

/**
 * Segmented vertical tick-bar Health Score meter (modeled directly on the top header telemetry bar)
 */
export const SegmentedTickMeter: React.FC<{ score: number; label?: string }> = ({
  score,
  label = 'Health Score',
}) => {
  const totalTicks = 18;
  const filled = Math.round((Math.max(0, Math.min(100, score)) / 100) * totalTicks);

  return (
    <div className="inline-flex items-center gap-3 px-3.5 py-1.5 rounded-full bg-[#131317] border border-[#24242D]">
      <div className="flex items-center gap-[3px]">
        {Array.from({ length: totalTicks }).map((_, idx) => {
          const active = idx < filled;
          const color =
            !active
              ? '#2B2B35'
              : idx < 6
              ? '#F5C518'
              : idx < 13
              ? '#D4AF37'
              : '#4ADE80';
          return (
            <span
              key={idx}
              className="w-[2.5px] h-3.5 rounded-full transition-all"
              style={{ backgroundColor: color }}
            />
          );
        })}
      </div>
      <span className="text-sm font-bold text-white tabular-nums">{score}</span>
      <span className="text-xs text-zinc-400 font-medium hidden sm:inline">{label}</span>
    </div>
  );
};

/**
 * Mini smooth SVG sparkline for the horizontal Channel Pulse strip
 */
export const MiniSparkline: React.FC<{ values: number[]; positive: boolean }> = ({
  values,
  positive,
}) => {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = Math.max(1, max - min);
  const w = 64;
  const h = 24;
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 3 - ((v - min) / range) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? '#4ADE80' : '#EE4216';
  const lastX = w;
  const lastY = h - 3 - ((values[values.length - 1] - min) / range) * (h - 6);

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible shrink-0">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
      <circle cx={lastX} cy={lastY} r="2.4" fill={stroke} />
    </svg>
  );
};

export interface PerformancePoint {
  label: string;
  reach: number | null;
  views?: number | null;
  engagement?: number | null;
  deltaLabel: string;
  postTitle?: string;
}

/**
 * Hero Vermilion Performance Card with Golden-Yellow Line & Diagonal-Hatched SVG Area
 */
export const VermilionPerformanceCard: React.FC<{
  title: string;
  headlineValue: string;
  deltaLabel: string;
  seriesByRange: Record<string, PerformancePoint[]>;
  activeRange?: string;
  onRangeChange?: (range: string) => void;
  subtitle?: string;
  headerAction?: React.ReactNode;
}> = ({
  title,
  headlineValue,
  deltaLabel,
  seriesByRange,
  activeRange: controlledRange,
  onRangeChange,
  subtitle,
  headerAction,
}) => {
  const ranges = Object.keys(seriesByRange);
  const [internalRange, setInternalRange] = useState(ranges[0] ?? '30D');
  const activeRange = controlledRange ?? internalRange;
  const data = seriesByRange[activeRange] ?? [];
  const [hoveredIdx, setHoveredIdx] = useState<number>(Math.max(0, data.length - 1));

  const safeIdx = Math.min(hoveredIdx, Math.max(0, data.length - 1));
  const activePoint = data[safeIdx];

  const width = 620;
  const height = 195;
  const padL = 12;
  const padR = 12;
  const padT = 18;
  const padB = 26;

  const numericValues = data.map((d) => d.reach ?? d.views ?? 0);
  const maxVal = Math.max(...numericValues, 10);
  const minVal = Math.min(...numericValues, 0) * 0.65;
  const span = Math.max(1, maxVal - minVal);

  const coords = data.map((d, i) => {
    const plotVal = d.reach ?? d.views ?? 0;
    const x =
      data.length === 1
        ? width / 2
        : padL + (i / Math.max(1, data.length - 1)) * (width - padL - padR);
    const y = padT + (1 - (plotVal - minVal) / span) * (height - padT - padB);
    return { x, y, ...d };
  });

  const linePath = coords
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - padB).toFixed(
          1
        )} L ${coords[0].x.toFixed(1)} ${(height - padB).toFixed(1)} Z`
      : '';

  const activeCoord = coords[safeIdx];

  return (
    <div className="relative rounded-[24px] bg-gradient-to-br from-[#F04518] via-[#EA3C13] to-[#D9310B] p-6 text-white shadow-[0_24px_60px_-20px_rgba(238,66,22,0.45)] overflow-hidden">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
            {title}
          </p>
          <div className="mt-1.5 flex items-center gap-3 flex-wrap">
            <span className="text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums">
              {headlineValue}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-[#121216] text-xs font-bold tabular-nums shadow-sm">
              ↗ {deltaLabel}
            </span>
          </div>
          {subtitle && <p className="mt-1 text-xs text-white/80">{subtitle}</p>}
        </div>

        {/* Range Switcher + Optional Admin Sync Action */}
        <div className="flex items-center gap-2 flex-wrap">
          {headerAction}
          <div className="flex items-center gap-1 bg-black/15 p-1 rounded-full border border-white/15">
            {ranges.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  if (onRangeChange) onRangeChange(r);
                  else setInternalRange(r);
                  setHoveredIdx(Math.max(0, (seriesByRange[r]?.length ?? 1) - 1));
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all ${
                  activeRange === r
                    ? 'bg-white text-[#121216] shadow-sm'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                {r === 'ALL' ? 'All' : r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive SVG Area Chart with Diagonal Hatch */}
      <div className="relative mt-5">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-[200px] overflow-visible select-none"
        >
          <defs>
            <pattern
              id="vermilionHatch"
              width="7"
              height="7"
              patternTransform="rotate(45 0 0)"
              patternUnits="userSpaceOnUse"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="7"
                stroke="rgba(255,255,255,0.28)"
                strokeWidth="2"
              />
            </pattern>
            <linearGradient id="highlightBand" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(255,255,255,0.34)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.02)" />
            </linearGradient>
          </defs>

          {/* Subtle horizontal guide lines */}
          {[0.25, 0.55, 0.85].map((ratio, idx) => {
            const y = padT + ratio * (height - padT - padB);
            return (
              <line
                key={idx}
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="rgba(255,255,255,0.14)"
                strokeDasharray="3 4"
              />
            );
          })}

          {/* Diagonal hatched area under curve */}
          {areaPath && <path d={areaPath} fill="url(#vermilionHatch)" />}

          {/* Highlight column under hovered point */}
          {activeCoord && (
            <rect
              x={activeCoord.x - 10}
              y={activeCoord.y}
              width={20}
              height={height - padB - activeCoord.y}
              rx={4}
              fill="url(#highlightBand)"
            />
          )}

          {/* Golden-yellow glowing performance line */}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="#FFE45E"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Active Point Marker */}
          {activeCoord && (
            <g>
              <circle cx={activeCoord.x} cy={activeCoord.y} r="7" fill="rgba(255,255,255,0.25)" />
              <circle
                cx={activeCoord.x}
                cy={activeCoord.y}
                r="4"
                fill="#FFFFFF"
                stroke="#EE4216"
                strokeWidth="2"
              />
            </g>
          )}

          {/* Interactive Hit Columns & X-axis Labels */}
          {coords.map((p, i) => (
            <g
              key={p.label}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredIdx(i)}
              onClick={() => setHoveredIdx(i)}
            >
              <rect
                x={p.x - 22}
                y={0}
                width={44}
                height={height}
                fill="transparent"
              />
              <text
                x={p.x}
                y={height - 6}
                textAnchor="middle"
                className="text-[10px] font-semibold"
                fill={i === safeIdx ? '#FFFFFF' : 'rgba(255,255,255,0.72)'}
              >
                {p.label}
              </text>
            </g>
          ))}
        </svg>

        {/* Floating Obsidian Tooltip Card */}
        {activePoint && (
          <div className="mt-2 sm:mt-0 sm:absolute sm:top-4 sm:right-3 bg-[#101014]/95 backdrop-blur-md border border-white/10 rounded-2xl px-4 py-3 shadow-2xl min-w-[190px]">
            <div className="flex items-center justify-between gap-3 text-[11px] text-zinc-400">
              <span className="truncate max-w-[120px]">
                {activePoint.postTitle || activePoint.label}
              </span>
              <span className="font-bold text-white tabular-nums shrink-0">
                {activePoint.reach !== null && activePoint.reach !== undefined
                  ? `${activePoint.reach.toLocaleString()} reach`
                  : '— reach'}
              </span>
            </div>
            <div className="my-2 flex items-center justify-center rounded-lg bg-[#1C1C23] px-2 py-1 text-[11px] font-bold text-[#4ADE80] tabular-nums truncate">
              {activePoint.deltaLabel}
            </div>
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Engagement</span>
              <span className="font-bold text-[#F5C518] tabular-nums">
                {activePoint.engagement !== null && activePoint.engagement !== undefined
                  ? activePoint.engagement.toLocaleString()
                  : '—'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Diagonal-hatched column bar chart (modeled on "Allocation Performance" in the reference image)
 */
export const HatchedBarChart: React.FC<{
  items: { label: string; pct: number; color: string; textColor: string; sublabel?: string }[];
}> = ({ items }) => {
  return (
    <div className="grid grid-cols-4 gap-3 pt-2">
      {items.map((item) => (
        <div key={item.label} className="flex flex-col items-center">
          <div className="relative w-full h-36 rounded-2xl bg-[#16161C] bg-hatch-dark border border-[#25252E] overflow-hidden flex items-end p-1">
            <div
              className="w-full rounded-xl transition-all duration-500 flex items-start justify-start p-2.5 shadow-sm"
              style={{
                height: `${Math.max(18, Math.min(100, item.pct))}%`,
                backgroundColor: item.color,
                color: item.textColor,
              }}
            >
              <span className="text-xs font-extrabold tabular-nums">{item.pct}%</span>
            </div>
          </div>
          <span className="mt-2.5 text-xs font-semibold text-zinc-200 truncate max-w-full">
            {item.label}
          </span>
          {item.sublabel && (
            <span className="text-[10px] text-zinc-500 truncate max-w-full">{item.sublabel}</span>
          )}
        </div>
      ))}
    </div>
  );
};

/**
 * Curved Radial Gauge (modeled on "Risk Score 72/100" in the reference image)
 */
export const RadialGateGauge: React.FC<{
  score: number;
  caption: string;
}> = ({ score, caption }) => {
  const clamped = Math.max(0, Math.min(100, score));
  const radius = 66;
  const cx = 90;
  const cy = 84;
  const circumference = Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  // Knob coordinates along upper semicircle (from PI to 0)
  const angle = Math.PI * (1 - clamped / 100);
  const knobX = cx + radius * Math.cos(angle);
  const knobY = cy - radius * Math.sin(angle);

  return (
    <div className="flex flex-col items-center justify-center">
      <svg viewBox="0 0 180 102" className="w-full max-w-[210px] overflow-visible">
        <defs>
          <linearGradient id="gateArcGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#16A34A" />
            <stop offset="60%" stopColor="#4ADE80" />
            <stop offset="100%" stopColor="#86EFAC" />
          </linearGradient>
        </defs>

        {/* Background arc track */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke="#22222B"
          strokeWidth="18"
          strokeLinecap="round"
        />

        {/* Progress arc */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke="url(#gateArcGrad)"
          strokeWidth="18"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-all duration-700"
        />

        {/* Pointer drop line */}
        <line
          x1={knobX}
          y1={knobY + 7}
          x2={knobX}
          y2={cy + 8}
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="1.2"
        />

        {/* Active glowing white node */}
        <circle cx={knobX} cy={knobY} r="6.5" fill="#FFFFFF" stroke="#16A34A" strokeWidth="2.5" />
      </svg>
      <p className="mt-1 text-xs text-zinc-400 text-center">{caption}</p>
    </div>
  );
};
