import React, { useState, useEffect } from 'react';
import { BookmarkCheck, RotateCcw, Check } from 'lucide-react';
import { formatDuration } from '../services/learningEngine';
import { RangeSlider } from './ui/range-slider';

interface LoopIntervalSelectorProps {
  currentPosition: number;
  duration: number;
  activeLoop: { enabled: boolean; startSeconds: number; endSeconds: number } | null;
  onSetLoop: (start: number, end: number) => void;
  onClearLoop: () => void;
  onSeek: (seconds: number) => void;
}

export const LoopIntervalSelector: React.FC<LoopIntervalSelectorProps> = ({
  currentPosition,
  duration,
  activeLoop,
  onSetLoop,
  onClearLoop,
  onSeek
}) => {
  const safeDuration = Math.max(1, duration && Number.isFinite(duration) ? duration : 60);

  // Local state for interactive slider manipulation
  const [startSec, setStartSec] = useState<number>(() => {
    if (activeLoop?.enabled) return activeLoop.startSeconds;
    return Math.max(0, Math.floor(currentPosition));
  });

  const [endSec, setEndSec] = useState<number>(() => {
    if (activeLoop?.enabled) return activeLoop.endSeconds;
    return Math.min(safeDuration, Math.max(startSec + 5, Math.floor(currentPosition) + 10));
  });

  // Sync when activeLoop prop changes externally
  useEffect(() => {
    if (activeLoop?.enabled) {
      setStartSec(activeLoop.startSeconds);
      setEndSec(activeLoop.endSeconds);
    }
  }, [activeLoop?.enabled, activeLoop?.startSeconds, activeLoop?.endSeconds]);

  const loopDuration = Math.max(0.1, endSec - startSec);

  const handleSliderChange = (newStart: number, newEnd: number) => {
    setStartSec(newStart);
    setEndSec(newEnd);
  };

  const handleSliderCommit = (newStart: number, newEnd: number) => {
    setStartSec(newStart);
    setEndSec(newEnd);
    if (activeLoop?.enabled) {
      onSetLoop(newStart, newEnd);
    }
  };

  const applyPreset = (lengthSeconds: number) => {
    const cur = Math.max(0, Math.min(safeDuration - 1, currentPosition));
    const newStart = cur;
    const newEnd = Math.min(safeDuration, cur + lengthSeconds);
    setStartSec(newStart);
    setEndSec(newEnd);
    onSetLoop(newStart, newEnd);
  };

  const handleActivateOrToggle = () => {
    if (activeLoop?.enabled) {
      onClearLoop();
    } else {
      onSetLoop(startSec, endSec);
      onSeek(startSec);
    }
  };

  const nudgeStart = (delta: number) => {
    const next = Math.max(0, Math.min(endSec - 0.5, startSec + delta));
    setStartSec(next);
    if (activeLoop?.enabled) onSetLoop(next, endSec);
  };

  const nudgeEnd = (delta: number) => {
    const next = Math.min(safeDuration, Math.max(startSec + 0.5, endSec + delta));
    setEndSec(next);
    if (activeLoop?.enabled) onSetLoop(startSec, next);
  };

  return (
    <div className="space-y-3 select-none text-[var(--smriti-ink)]">
      {/* 1. Unified Loop Studio Card (Header + Dual Slider) */}
      <div className="bg-[var(--smriti-surface-subtle)] p-3 sm:p-3.5 rounded-2xl border border-[var(--smriti-border)] space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5">
            <div
              className={`size-6 rounded-lg flex items-center justify-center transition-colors ${
                activeLoop?.enabled
                  ? 'bg-[var(--smriti-saffron)]/15 text-[var(--smriti-saffron)]'
                  : 'bg-[var(--smriti-surface)] border border-[var(--smriti-border)] text-[var(--smriti-ink-muted)]'
              }`}
            >
              <BookmarkCheck
                size={14}
                className={activeLoop?.enabled ? 'text-[var(--smriti-saffron)]' : 'text-[var(--smriti-ink-muted)]'}
              />
            </div>
            <span className="font-bold text-[var(--smriti-ink)]">Repeat Interval</span>
          </div>

          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span className="font-bold text-[var(--smriti-ink)] bg-[var(--smriti-surface)] px-2 py-0.5 rounded-lg border border-[var(--smriti-border)] tabular-nums">
              {formatDuration(startSec)} → {formatDuration(endSec)}
            </span>
            <span className="text-[var(--smriti-ink-muted)] font-semibold text-[10.5px] tabular-nums">
              ({Math.round(loopDuration)}s)
            </span>
          </div>
        </div>

        <div className="flex justify-between items-center text-[10px] font-mono text-[var(--smriti-ink-muted)] px-0.5">
          <span className="flex items-center gap-1.5">
            <span
              className={`size-1.5 rounded-full ${
                activeLoop?.enabled ? 'bg-[var(--smriti-saffron)]' : 'bg-[var(--smriti-border-strong)]'
              }`}
            />
            Drag handles A &amp; B or slide range
          </span>
          <span
            className={`font-semibold px-1.5 py-0.5 rounded-md text-[10px] ${
              activeLoop?.enabled
                ? 'bg-[var(--smriti-saffron)]/15 text-[var(--smriti-saffron)] font-bold'
                : 'text-[var(--smriti-ink-muted)]'
            }`}
          >
            {activeLoop?.enabled ? 'Looping Active' : 'Previewing'}
          </span>
        </div>

        {/* Dual Handle Range Slider */}
        <RangeSlider
          startValue={startSec}
          endValue={endSec}
          min={0}
          max={safeDuration}
          step={0.25}
          currentPlaybackPosition={currentPosition}
          onChange={handleSliderChange}
          onCommit={handleSliderCommit}
        />

        <div className="flex justify-between text-[10px] font-mono text-[var(--smriti-ink-muted)] px-0.5">
          <span>0:00</span>
          <span className="text-[var(--smriti-ink)] font-medium flex items-center gap-1 tabular-nums">
            <span className="size-1.5 rounded-full bg-[var(--smriti-emerald)] inline-block" />
            Playback at {formatDuration(currentPosition)}
          </span>
          <span>{formatDuration(safeDuration)}</span>
        </div>
      </div>

      {/* 2. Precision Stepper Fine-Tuning Cards for A and B */}
      <div className="grid grid-cols-2 gap-2">
        {/* Point A Controls */}
        <div className="bg-[var(--smriti-surface-subtle)] p-2.5 rounded-xl border border-[var(--smriti-border)] space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-[var(--smriti-saffron)] flex items-center gap-1.5">
              <span className="size-4 rounded-full bg-[var(--smriti-saffron)] text-white flex items-center justify-center text-[9px] font-mono font-bold">
                A
              </span>
              Start Point
            </span>
            <span className="font-mono font-bold text-[var(--smriti-ink)] bg-[var(--smriti-surface)] px-1.5 py-0.5 rounded border border-[var(--smriti-border)] text-[11px] tabular-nums">
              {formatDuration(startSec)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-1 bg-[var(--smriti-surface)] p-0.5 rounded-lg border border-[var(--smriti-border)]">
            <button
              type="button"
              onClick={() => nudgeStart(-1)}
              className="flex-1 py-1 px-1 rounded-md hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] text-[10px] font-mono font-bold active:scale-95 transition-micro cursor-pointer text-center"
              title="Nudge Point A backward 1s"
            >
              -1s
            </button>
            <button
              type="button"
              onClick={() => {
                const cur = Math.max(0, Math.min(endSec - 0.5, currentPosition));
                setStartSec(cur);
                if (activeLoop?.enabled) onSetLoop(cur, endSec);
              }}
              className="flex-1 py-1 px-1 rounded-md bg-[var(--smriti-saffron)]/12 hover:bg-[var(--smriti-saffron)]/20 text-[var(--smriti-saffron)] border border-[var(--smriti-saffron)]/30 text-[10px] font-mono font-bold active:scale-95 transition-micro cursor-pointer text-center"
              title="Set Point A to current playback time"
            >
              Now
            </button>
            <button
              type="button"
              onClick={() => nudgeStart(1)}
              className="flex-1 py-1 px-1 rounded-md hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] text-[10px] font-mono font-bold active:scale-95 transition-micro cursor-pointer text-center"
              title="Nudge Point A forward 1s"
            >
              +1s
            </button>
          </div>
        </div>

        {/* Point B Controls */}
        <div className="bg-[var(--smriti-surface-subtle)] p-2.5 rounded-xl border border-[var(--smriti-border)] space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-[var(--smriti-saffron)] flex items-center gap-1.5">
              <span className="size-4 rounded-full bg-[var(--smriti-saffron)] text-white flex items-center justify-center text-[9px] font-mono font-bold">
                B
              </span>
              End Point
            </span>
            <span className="font-mono font-bold text-[var(--smriti-ink)] bg-[var(--smriti-surface)] px-1.5 py-0.5 rounded border border-[var(--smriti-border)] text-[11px] tabular-nums">
              {formatDuration(endSec)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-1 bg-[var(--smriti-surface)] p-0.5 rounded-lg border border-[var(--smriti-border)]">
            <button
              type="button"
              onClick={() => nudgeEnd(-1)}
              className="flex-1 py-1 px-1 rounded-md hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] text-[10px] font-mono font-bold active:scale-95 transition-micro cursor-pointer text-center"
              title="Nudge Point B backward 1s"
            >
              -1s
            </button>
            <button
              type="button"
              onClick={() => {
                const cur = Math.min(safeDuration, Math.max(startSec + 0.5, currentPosition));
                setEndSec(cur);
                if (activeLoop?.enabled) onSetLoop(startSec, cur);
              }}
              className="flex-1 py-1 px-1 rounded-md bg-[var(--smriti-saffron)]/12 hover:bg-[var(--smriti-saffron)]/20 text-[var(--smriti-saffron)] border border-[var(--smriti-saffron)]/30 text-[10px] font-mono font-bold active:scale-95 transition-micro cursor-pointer text-center"
              title="Set Point B to current playback time"
            >
              Now
            </button>
            <button
              type="button"
              onClick={() => nudgeEnd(1)}
              className="flex-1 py-1 px-1 rounded-md hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] text-[10px] font-mono font-bold active:scale-95 transition-micro cursor-pointer text-center"
              title="Nudge Point B forward 1s"
            >
              +1s
            </button>
          </div>
        </div>
      </div>

      {/* 3. Sleek Quick Interval Presets */}
      <div className="space-y-1.5 pt-0.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)]">
            Quick Interval Presets
          </span>
          <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)]">from current time</span>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {[
            { label: '5s Loop', len: 5 },
            { label: '10s Loop', len: 10 },
            { label: '15s Loop', len: 15 },
            { label: '30s Loop', len: 30 }
          ].map((preset) => (
            <button
              key={preset.len}
              type="button"
              onClick={() => applyPreset(preset.len)}
              className="py-1.5 px-1 rounded-xl bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] border border-[var(--smriti-border)] hover:border-[var(--smriti-saffron)] text-[10px] font-mono font-bold transition-micro active:scale-95 cursor-pointer text-center"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4. Primary Commit & Toggle Action */}
      <div className="pt-0.5 flex items-center gap-2">
        <button
          type="button"
          onClick={handleActivateOrToggle}
          className={`flex-1 py-2.5 px-3 rounded-2xl text-xs font-bold transition-micro active:scale-[0.98] shadow-sm flex items-center justify-center gap-2 cursor-pointer ${
            activeLoop?.enabled
              ? 'bg-[var(--smriti-saffron)] text-white font-extrabold ring-2 ring-[var(--smriti-saffron)]/35'
              : 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-extrabold'
          }`}
        >
          {activeLoop?.enabled ? (
            <>
              <Check size={14} strokeWidth={2.5} />
              <span>Active Repeat Loop ({formatDuration(startSec)}–{formatDuration(endSec)})</span>
            </>
          ) : (
            <>
              <RotateCcw size={14} />
              <span>Activate Loop ({formatDuration(startSec)} → {formatDuration(endSec)})</span>
            </>
          )}
        </button>

        {activeLoop?.enabled && (
          <button
            type="button"
            onClick={onClearLoop}
            className="py-2.5 px-3 rounded-2xl bg-[var(--smriti-rose)]/10 hover:bg-[var(--smriti-rose)]/20 text-[var(--smriti-rose)] border border-[var(--smriti-rose)]/30 text-xs font-bold transition-micro active:scale-95 cursor-pointer"
            title="Clear repeat loop"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
};
