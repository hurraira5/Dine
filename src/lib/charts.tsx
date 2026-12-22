import React, { useState } from 'react';
import { motion } from 'motion/react';
import { CONSOLE_CHART_COLORS, CONSOLE_UI } from './consoleTheme.ts';

export interface ChartSegment {
  label: string;
  value: number;
  subLabel?: string;
}

export const PieDonutChart: React.FC<{
  title: string;
  subtitle?: string;
  data: ChartSegment[];
  valueFormatter?: (v: number) => string;
  centerLabel?: string;
}> = ({ title, subtitle, data, valueFormatter = (v) => v.toLocaleString(), centerLabel }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const nonZeroEntries = data
    .map((seg, origIdx) => ({ seg, origIdx }))
    .filter((entry) => entry.seg.value > 0);
  const total = nonZeroEntries.reduce((s, entry) => s + entry.seg.value, 0);

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  const activeItem = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className={`${CONSOLE_UI.cardLg} p-5 flex flex-col justify-between h-full`}>
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <h3 className="text-sm font-bold text-[var(--console-text)] tracking-tight">{title}</h3>
          {subtitle && (
            <p className="text-xs text-[var(--console-muted)] mt-0.5">{subtitle}</p>
          )}
        </div>
        <span
          className={`text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-[12px] ${CONSOLE_UI.badgeAccent}`}
        >
          Live Mix
        </span>
      </div>

      {total <= 0 ? (
        <div className="py-10 text-center text-xs text-[var(--console-muted)]">
          No recorded values for this metric yet.
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-5">
          <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="transparent"
                stroke="var(--console-divider)"
                strokeWidth="18"
              />
              {nonZeroEntries.map(({ seg, origIdx }, nzIdx) => {
                const pct = seg.value / total;
                const dashLen = pct * circumference;
                const offset = runningOffset;
                runningOffset += dashLen;
                const color = CONSOLE_CHART_COLORS[origIdx % CONSOLE_CHART_COLORS.length];
                const isHovered = hoveredIdx === origIdx;
                return (
                  <motion.circle
                    key={`${seg.label}-${origIdx}`}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="transparent"
                    stroke={color}
                    strokeWidth={isHovered ? 22 : 18}
                    strokeDasharray={`${Math.max(0, dashLen - 1.5)} ${circumference}`}
                    strokeDashoffset={-offset}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.35, delay: nzIdx * 0.06 }}
                    className="cursor-pointer transition-all"
                    onMouseEnter={() => setHoveredIdx(origIdx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  />
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--console-muted)] truncate max-w-[82px]">
                {activeItem ? activeItem.label : centerLabel || 'Total'}
              </span>
              <span className="text-xs font-bold text-[var(--console-text)] tabular-nums mt-0.5">
                {activeItem ? valueFormatter(activeItem.value) : valueFormatter(total)}
              </span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-2">
            {data.map((seg, idx) => {
              const color = CONSOLE_CHART_COLORS[idx % CONSOLE_CHART_COLORS.length];
              const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
              return (
                <div
                  key={`${seg.label}-${idx}`}
                  onMouseEnter={() => {
                    if (seg.value > 0) setHoveredIdx(idx);
                  }}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-[12px] hover:bg-[var(--console-glass-hover)] transition-colors cursor-default"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="text-[var(--console-text)]/85 font-medium truncate">
                      {seg.label}
                    </span>
                  </span>
                  <span className="font-mono font-semibold text-[var(--console-text)] tabular-nums shrink-0">
                    {valueFormatter(seg.value)}{' '}
                    <span className="text-[var(--console-muted)] font-normal">({pct}%)</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export const BarSeriesChart: React.FC<{
  title: string;
  subtitle?: string;
  data: ChartSegment[];
  valueFormatter?: (v: number) => string;
}> = ({ title, subtitle, data, valueFormatter = (v) => v.toLocaleString() }) => {
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className={`${CONSOLE_UI.cardLg} p-5 flex flex-col justify-between h-full`}>
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <h3 className="text-sm font-bold text-[var(--console-text)] tracking-tight">{title}</h3>
          {subtitle && (
            <p className="text-xs text-[var(--console-muted)] mt-0.5">{subtitle}</p>
          )}
        </div>
        <span
          className={`text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-[12px] ${CONSOLE_UI.badgeNeutral}`}
        >
          Comparison
        </span>
      </div>

      {data.length === 0 ? (
        <div className="py-10 text-center text-xs text-[var(--console-muted)]">
          No items to compare yet.
        </div>
      ) : (
        <div className="space-y-3 divide-y divide-[var(--console-divider)]">
          {data.map((row, idx) => {
            const widthPct = Math.max(4, Math.round((row.value / maxVal) * 100));
            const isPrimary = idx === 0;
            return (
              <div key={`${row.label}-${idx}`} className="space-y-1.5 pt-2 first:pt-0">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="font-semibold text-[var(--console-text)]/90 truncate">
                    {row.label}
                  </span>
                  <span className="font-mono font-bold text-[var(--console-text)] tabular-nums shrink-0">
                    {valueFormatter(row.value)}
                    {row.subLabel ? (
                      <span className="text-[var(--console-muted)] font-normal ml-1.5">
                        {row.subLabel}
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#F5F2EE] border border-[var(--console-divider)] overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${row.value <= 0 ? 0 : widthPct}%` }}
                    transition={{ duration: 0.45, delay: idx * 0.05 }}
                    className={`h-full rounded-full ${
                      isPrimary
                        ? 'bg-[var(--console-accent)]'
                        : idx % 2 === 1
                          ? 'bg-[#18181B]'
                          : 'bg-[#71717A]'
                    }`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
