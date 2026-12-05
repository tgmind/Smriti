import React, { useEffect, useRef, useState } from 'react';
import { getPlayCountTheme } from '../../utils/playCountColor';

export interface PlayCountInstrumentProps {
  playCount: number;
  variant: 'compact' | 'card' | 'hero';
  liveListenProgressPct?: number; // 0..100 toward the 80% verified play threshold
  className?: string;
}

function getNextMilestone(count: number): { target: number; prev: number; vedicStage: string } {
  if (count < 20) return { prev: 0, target: 20, vedicStage: 'Śravaṇa' };
  if (count < 50) return { prev: 20, target: 50, vedicStage: 'Manana' };
  if (count <= 70) return { prev: 50, target: 71, vedicStage: 'Nididhyāsana' };
  return { prev: 71, target: count, vedicStage: 'Siddha' };
}

export const PlayCountInstrument: React.FC<PlayCountInstrumentProps> = ({
  playCount,
  variant,
  liveListenProgressPct,
  className = '',
}) => {
  const safeCount = Number.isFinite(playCount) && playCount > 0 ? Math.floor(playCount) : 0;
  const theme = getPlayCountTheme(safeCount);
  const milestone = getNextMilestone(safeCount);
  const tierFillPct =
    safeCount > 70
      ? 100
      : Math.min(
          100,
          Math.max(
            6,
            Math.round(((safeCount - milestone.prev) / Math.max(1, milestone.target - milestone.prev)) * 100)
          )
        );

  const prevCountRef = useRef(safeCount);
  const [celebrating, setCelebrating] = useState(false);

  useEffect(() => {
    if (safeCount > prevCountRef.current) {
      setCelebrating(true);
      const t = setTimeout(() => setCelebrating(false), 700);
      prevCountRef.current = safeCount;
      return () => clearTimeout(t);
    }
    prevCountRef.current = safeCount;
  }, [safeCount]);

  if (variant === 'compact') {
    return (
      <span
        data-testid="play-count-compact"
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums border border-[var(--smriti-border)] bg-[var(--smriti-surface-subtle)] ${
          celebrating ? 'animate-playcount-celebrate' : ''
        } ${className}`}
        style={{ color: theme.hex }}
        title={`${safeCount} verified plays · ${theme.label}`}
      >
        <span
          className="size-1.5 rounded-full shrink-0"
          style={{ backgroundColor: theme.hex }}
        />
        <span>{safeCount}×</span>
      </span>
    );
  }

  if (variant === 'card') {
    return (
      <div
        data-testid="play-count-card"
        className={`flex flex-col items-center shrink-0 gap-1 min-w-[56px] ${
          celebrating ? 'animate-playcount-celebrate' : ''
        } ${className}`}
        title={`${safeCount} verified plays · ${milestone.vedicStage} (${theme.label})`}
      >
        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[var(--smriti-border)]/90 bg-[var(--smriti-surface)]">
          <span
            className="size-1.5 rounded-full shrink-0"
            style={{ backgroundColor: theme.hex }}
          />
          <span
            className="text-[11px] font-semibold tabular-nums leading-tight whitespace-nowrap"
            style={{ color: theme.hex }}
          >
            {safeCount}×
          </span>
        </div>
        <div className="w-12 h-[2px] rounded-full bg-[var(--smriti-surface-subtle)] overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{ width: `${tierFillPct}%`, backgroundColor: theme.hex }}
          />
        </div>
      </div>
    );
  }

  // Hero Studio Player Telemetry Instrument
  const creditPct =
    typeof liveListenProgressPct === 'number'
      ? Math.min(100, Math.max(0, Math.round(liveListenProgressPct)))
      : null;

  return (
    <div
      data-testid="play-count-hero"
      className={`rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface-tint)] px-3.5 py-2.5 flex items-center justify-between gap-3 transition-all ${
        celebrating ? 'animate-playcount-celebrate' : ''
      } ${className}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="px-2.5 py-1.5 rounded-xl border border-[var(--smriti-border)] bg-[var(--smriti-surface)] flex flex-col items-center justify-center shrink-0 min-w-[54px]"
        >
          <span
            className="font-mono text-xl font-extrabold tabular-nums leading-none"
            style={{ color: theme.hex }}
          >
            {safeCount}
          </span>
          <span className="text-[9px] font-semibold uppercase tracking-wider text-[var(--smriti-ink-muted)] mt-0.5">
            Plays
          </span>
        </div>

        <div className="min-w-0 flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 text-xs font-bold"
              style={{ color: theme.hex }}
            >
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: theme.hex }}
              />
              {milestone.vedicStage}
            </span>
            <span className="text-[11px] font-medium text-[var(--smriti-ink-muted)]">
              · {theme.label}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="w-24 sm:w-32 h-1.5 rounded-full bg-[var(--smriti-surface-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${tierFillPct}%`, backgroundColor: theme.hex }}
              />
            </div>
            <span className="text-[10px] font-mono tabular-nums text-[var(--smriti-ink-muted)]">
              {safeCount > 70 ? 'Siddha' : `${safeCount}/${milestone.target}`}
            </span>
          </div>
        </div>
      </div>

      {creditPct !== null && (
        <div className="flex flex-col items-end shrink-0 text-right">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--smriti-ink-muted)]">
            {creditPct >= 100 ? 'Play Credited' : 'Session Credit'}
          </span>
          <span className="font-mono text-xs font-bold tabular-nums text-[var(--smriti-saffron)]">
            {creditPct}%
          </span>
        </div>
      )}
    </div>
  );
};
