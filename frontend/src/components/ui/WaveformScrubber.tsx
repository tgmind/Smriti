import * as React from 'react';
import { cn } from '@/lib/utils';
import { formatDuration } from '@/services/learningEngine';

export interface WaveformBookmarkPin {
  id: string;
  timestampSeconds: number;
  label: string;
}

export interface WaveformScrubberProps {
  value: number;
  max: number;
  min?: number;
  step?: number;
  audioId?: string;
  waveformPeaks?: number[];
  bookmarks?: WaveformBookmarkPin[];
  loopRange?: { startPercent: number; endPercent: number } | null;
  creditThresholdPercent?: number;
  disabled?: boolean;
  className?: string;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
  onSelectBookmark?: (bookmark: WaveformBookmarkPin) => void;
}

const BAR_COUNT = 56;

function normalizePeaks(
  peaks: number[] | undefined,
  audioId: string | undefined,
  barCount: number
): number[] {
  if (peaks && peaks.length >= 8) {
    const maxRaw = Math.max(...peaks.map((p) => (Number.isFinite(p) ? Math.abs(p) : 0)), 0.001);
    const scale = maxRaw <= 1.2 ? 100 : 100 / maxRaw;
    const resampled: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const start = Math.floor((i / barCount) * peaks.length);
      const end = Math.max(start + 1, Math.floor(((i + 1) / barCount) * peaks.length));
      let sum = 0;
      let cnt = 0;
      for (let j = start; j < end && j < peaks.length; j++) {
        const v = Number.isFinite(peaks[j]) ? Math.abs(peaks[j]) * scale : 24;
        sum += v;
        cnt++;
      }
      const avg = cnt > 0 ? sum / cnt : 28;
      resampled.push(Math.min(100, Math.max(16, Math.round(avg))));
    }
    return resampled;
  }

  // Deterministic organic speech cadence envelope when waveform_peaks are sparse
  let seed = 2166136261;
  const key = audioId || 'smriti-default-wave';
  for (let i = 0; i < key.length; i++) {
    seed ^= key.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const result: number[] = [];
  for (let i = 0; i < barCount; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const pseudo = ((seed >>> 0) % 100) / 100;
    const phrasing = Math.sin((i / barCount) * Math.PI * 5.5) * 20;
    const height = Math.round(28 + pseudo * 48 + Math.abs(phrasing));
    result.push(Math.min(96, Math.max(18, height)));
  }
  return result;
}

/**
 * Precision Spoken-Word Waveform Scrubber (SoundCloud + Pocket Casts + Apple Podcasts synthesis).
 * Features:
 * - Real / deterministic normalized amplitude bars with playhead accent
 * - A-B loop interval band + A/B edge pins
 * - 80% verified-play credit threshold marker
 * - Clickable timestamp bookmark pins
 * - Vertical drag fine-scrubbing (0.25x precision when dragging away from timeline)
 */
export const WaveformScrubber: React.FC<WaveformScrubberProps> = ({
  value,
  max,
  min = 0,
  step = 0.1,
  audioId,
  waveformPeaks,
  bookmarks = [],
  loopRange,
  creditThresholdPercent = 80,
  disabled = false,
  className,
  onChange,
  onCommit,
  onSelectBookmark,
}) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [fineScrubFactor, setFineScrubFactor] = React.useState<1 | 0.25>(1);
  const [dragOrigin, setDragOrigin] = React.useState<{
    clientX: number;
    clientY: number;
    startVal: number;
  } | null>(null);
  const [hoverPos, setHoverPos] = React.useState<{ x: number; val: number } | null>(null);

  const safeMax = Math.max(min + 0.001, Number.isFinite(max) ? max : 60);
  const clampedVal = Math.min(safeMax, Math.max(min, Number.isFinite(value) ? value : 0));
  const percent = ((clampedVal - min) / (safeMax - min)) * 100;
  const creditReached = percent >= creditThresholdPercent;

  const bars = React.useMemo(
    () => normalizePeaks(waveformPeaks, audioId, BAR_COUNT),
    [waveformPeaks, audioId]
  );

  const quantize = React.useCallback(
    (rawVal: number): number => {
      if (step > 0) {
        const stepped = Math.round((rawVal - min) / step) * step + min;
        return Math.min(safeMax, Math.max(min, stepped));
      }
      return Math.min(safeMax, Math.max(min, rawVal));
    },
    [min, safeMax, step]
  );

  const getValueFromClientX = React.useCallback(
    (clientX: number): number => {
      if (!containerRef.current) return clampedVal;
      const rect = containerRef.current.getBoundingClientRect();
      const rawPct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return quantize(min + rawPct * (safeMax - min));
    },
    [clampedVal, min, quantize, safeMax]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    containerRef.current?.setPointerCapture(e.pointerId);
    const initialVal = getValueFromClientX(e.clientX);
    setIsDragging(true);
    setFineScrubFactor(1);
    setDragOrigin({ clientX: e.clientX, clientY: e.clientY, startVal: initialVal });
    onChange(initialVal);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (isDragging && dragOrigin && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const deltaY = Math.abs(e.clientY - dragOrigin.clientY);
      const factor: 1 | 0.25 = deltaY > 28 ? 0.25 : 1;
      if (factor !== fineScrubFactor) {
        setFineScrubFactor(factor);
      }

      if (factor === 0.25) {
        const deltaX = e.clientX - dragOrigin.clientX;
        const deltaVal = (deltaX / Math.max(1, rect.width)) * (safeMax - min) * 0.25;
        onChange(quantize(dragOrigin.startVal + deltaVal));
      } else {
        onChange(getValueFromClientX(e.clientX));
      }
    }

    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      setHoverPos({ x: e.clientX - rect.left, val: min + pct * (safeMax - min) });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !isDragging) return;
    try {
      containerRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture was already released
    }

    let finalVal = getValueFromClientX(e.clientX);
    if (fineScrubFactor === 0.25 && dragOrigin && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const deltaX = e.clientX - dragOrigin.clientX;
      const deltaVal = (deltaX / Math.max(1, rect.width)) * (safeMax - min) * 0.25;
      finalVal = quantize(dragOrigin.startVal + deltaVal);
    }

    setIsDragging(false);
    setFineScrubFactor(1);
    setDragOrigin(null);
    onCommit?.(finalVal);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const stepSize = e.shiftKey ? 15 : 5;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(safeMax, clampedVal + stepSize);
      onChange(next);
      onCommit?.(next);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = Math.max(min, clampedVal - stepSize);
      onChange(next);
      onCommit?.(next);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(min);
      onCommit?.(min);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(safeMax);
      onCommit?.(safeMax);
    }
  };

  const activeBarIndex = Math.min(
    bars.length - 1,
    Math.max(0, Math.floor((percent / 100) * bars.length))
  );

  return (
    <div className={cn('relative w-full select-none', className)}>
      {/* Fine-Scrubbing Feedback Pill (Pocket Casts pattern) */}
      {isDragging && fineScrubFactor === 0.25 && (
        <div className="absolute -top-6 left-1/2 -translate-x-1/2 z-30 px-2 py-0.5 rounded-full bg-[var(--smriti-saffron)] text-white text-[9.5px] font-mono font-bold tracking-wider uppercase shadow-sm pointer-events-none">
          Fine Scrub · 0.25×
        </div>
      )}

      {/* Hover / Drag Timestamp Tooltip */}
      {(hoverPos || isDragging) && (
        <div
          className="absolute -top-6 -translate-x-1/2 rounded-md bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] border border-[var(--smriti-border)] px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-nums shadow-sm pointer-events-none z-20"
          style={{
            left: isDragging ? `${percent}%` : `${hoverPos?.x ?? 0}px`,
          }}
        >
          {formatDuration(isDragging ? clampedVal : hoverPos?.val ?? clampedVal)}
        </div>
      )}

      <div
        ref={containerRef}
        role="slider"
        aria-label="Audio scrubber"
        aria-valuemin={min}
        aria-valuemax={Math.round(safeMax)}
        aria-valuenow={Math.round(clampedVal)}
        aria-valuetext={`${formatDuration(clampedVal)} of ${formatDuration(safeMax)}`}
        tabIndex={disabled ? -1 : 0}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          setIsDragging(false);
          setFineScrubFactor(1);
          setDragOrigin(null);
        }}
        onPointerLeave={() => setHoverPos(null)}
        className={cn(
          'relative w-full h-14 flex items-center touch-none cursor-pointer group rounded-xl px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]',
          disabled && 'opacity-50 pointer-events-none'
        )}
      >
        {/* Active A-B Loop Highlight Band */}
        {loopRange && (
          <div
            className="absolute top-1.5 bottom-1.5 rounded-lg bg-[var(--smriti-saffron)]/14 border-x-2 border-[var(--smriti-saffron)] pointer-events-none z-0"
            style={{
              left: `${Math.max(0, Math.min(100, loopRange.startPercent))}%`,
              width: `${Math.max(
                1.5,
                Math.min(100 - loopRange.startPercent, loopRange.endPercent - loopRange.startPercent)
              )}%`,
            }}
          >
            <span className="absolute -top-1 -left-1.5 size-3 rounded-full bg-[var(--smriti-saffron)] text-white text-[7px] font-mono font-extrabold flex items-center justify-center">
              A
            </span>
            <span className="absolute -top-1 -right-1.5 size-3 rounded-full bg-[var(--smriti-saffron)] text-white text-[7px] font-mono font-extrabold flex items-center justify-center">
              B
            </span>
          </div>
        )}

        {/* 80% Verified Play Credit Milestone Zone & Hairline Marker */}
        <div
          className="absolute top-1.5 bottom-1.5 right-0 rounded-r-xl pointer-events-none z-0 transition-colors duration-300"
          style={{
            left: `${creditThresholdPercent}%`,
            backgroundColor: creditReached ? 'rgba(27, 110, 74, 0.08)' : 'rgba(181, 137, 30, 0.05)',
          }}
          aria-hidden="true"
        />
        <div
          className="absolute top-1 bottom-1 w-[1.5px] pointer-events-none z-10 transition-all duration-300"
          style={{
            left: `${creditThresholdPercent}%`,
            background: creditReached
              ? 'linear-gradient(to bottom, transparent, var(--smriti-emerald) 25%, var(--smriti-emerald) 75%, transparent)'
              : 'linear-gradient(to bottom, transparent, var(--smriti-gold) 30%, var(--smriti-gold) 70%, transparent)',
            opacity: creditReached ? 0.95 : 0.65,
          }}
          title={`${creditThresholdPercent}% verified play credit threshold`}
          aria-hidden="true"
        >
          <span
            className="absolute -top-2.5 left-1/2 -translate-x-1/2 px-1 py-px rounded text-[8px] font-mono font-bold tabular-nums leading-none border shadow-2xs transition-colors"
            style={{
              backgroundColor: 'var(--smriti-surface)',
              borderColor: creditReached ? 'var(--smriti-emerald)' : 'var(--smriti-border-strong)',
              color: creditReached ? 'var(--smriti-emerald)' : 'var(--smriti-ink-muted)',
            }}
          >
            {creditThresholdPercent}%
          </span>
        </div>

        {/* Waveform Bars */}
        <div className="relative z-10 w-full h-10 flex items-center justify-between gap-[2px]">
          {bars.map((peak, idx) => {
            const barPct = ((idx + 0.5) / bars.length) * 100;
            const isPlayed = barPct <= percent;
            const isPlayhead = idx === activeBarIndex;
            const inLoop =
              loopRange &&
              barPct >= loopRange.startPercent &&
              barPct <= loopRange.endPercent;

            return (
              <span
                key={idx}
                className={cn(
                  'flex-1 rounded-full transition-[background-color,transform] duration-100',
                  isPlayhead && isDragging && 'scale-y-115'
                )}
                style={{
                  height: `${peak}%`,
                  minWidth: '2px',
                  backgroundColor: isPlayhead
                    ? 'var(--smriti-saffron)'
                    : isPlayed
                    ? 'var(--smriti-brand)'
                    : inLoop
                    ? 'var(--smriti-saffron)'
                    : 'var(--smriti-border-strong)',
                  opacity: isPlayhead || isPlayed ? 1 : inLoop ? 0.55 : 0.7,
                }}
              />
            );
          })}
        </div>

        {/* Playhead Needle */}
        <div
          className={cn(
            'absolute top-1 bottom-1 w-0.5 rounded-full bg-[var(--smriti-saffron)] pointer-events-none z-20 transition-transform',
            isDragging && 'scale-x-150'
          )}
          style={{ left: `${percent}%` }}
        >
          <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 size-2 rounded-full bg-[var(--smriti-saffron)] border border-[var(--smriti-surface)] shadow-xs" />
        </div>

        {/* Interactive Bookmark Pins Along Timeline */}
        {bookmarks.map((bm) => {
          const bmPct = Math.min(98, Math.max(2, (bm.timestampSeconds / safeMax) * 100));
          return (
            <button
              key={bm.id}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSelectBookmark?.(bm);
              }}
              className="absolute bottom-0 -translate-x-1/2 z-30 size-3.5 flex items-center justify-center cursor-pointer group/pin"
              style={{ left: `${bmPct}%` }}
              title={`${bm.label} (${formatDuration(bm.timestampSeconds)})`}
              aria-label={`Jump to bookmark ${bm.label} at ${formatDuration(bm.timestampSeconds)}`}
            >
              <span className="size-2 rounded-full bg-[var(--smriti-gold)] border border-[var(--smriti-surface)] group-hover/pin:scale-150 transition-transform shadow-2xs" />
            </button>
          );
        })}
      </div>
    </div>
  );
};
