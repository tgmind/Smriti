import React, { useRef, useState } from 'react';
import { X, ListMusic, RotateCcw } from 'lucide-react';
import { AudioItem, PlaybackState } from '../types';
import { formatDuration } from '../services/learningEngine';
import { PlayCountInstrument } from './ui/PlayCountInstrument';
import { bridge } from '../services/bridge';

export interface MiniPlayerProps {
  playbackState: PlaybackState;
  audioQueue?: AudioItem[];
  initialSheetOpen?: boolean;
  onTogglePlay: () => void;
  onSeek?: (seconds: number) => void;
  onSeekRelative: (seconds: number) => void;
  onOpenFullScreen: () => void;
  onCycleSpeed?: () => void;
  onSetSpeed?: (speed: number) => void;
  onDismiss?: () => void;
  onSelectTrack?: (audio: AudioItem) => void;
  onNextTrack?: () => void;
  onPreviousTrack?: () => void;
  onToggleRepeat?: () => void;
  onToggleFavorite?: (audioId: string) => void;
  onToggleOffline?: (audio: AudioItem) => void;
}

/**
 * Elevated Studio Compact Player — solid Warm Parchment / Dark Sanctum surface,
 * crisp 2-line wrap-safe title, live equalizer bars, instant -10s spoken-word rewind,
 * A-B loop indicator, strategic Play Count badge, and pointer-capture scrubber.
 */
export const MiniPlayer: React.FC<MiniPlayerProps> = ({
  playbackState,
  audioQueue = [],
  onSeek,
  onSeekRelative,
  onOpenFullScreen,
  onCycleSpeed,
  onDismiss,
}) => {
  const {
    currentAudio,
    isPlaying,
    positionSeconds,
    durationSeconds,
    playbackSpeed,
    abLoop,
  } = playbackState;

  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoverTime, setHoverTime] = useState<{ x: number; time: string } | null>(null);
  const [scrubPosition, setScrubPosition] = useState<number | null>(null);

  if (!currentAudio) return null;

  const safeDuration =
    typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : currentAudio.duration_seconds &&
        Number.isFinite(currentAudio.duration_seconds) &&
        currentAudio.duration_seconds > 0
      ? currentAudio.duration_seconds
      : 60;

  const safePosition =
    typeof positionSeconds === 'number' && Number.isFinite(positionSeconds) && positionSeconds >= 0
      ? positionSeconds
      : 0;

  const currentDisplayPos = scrubPosition !== null ? scrubPosition : safePosition;
  const progressPercent = Math.min(100, Math.max(0, (currentDisplayPos / safeDuration) * 100));

  const loopRange = abLoop?.enabled
    ? {
        startPercent: Math.max(0, Math.min(100, (abLoop.startSeconds / safeDuration) * 100)),
        endPercent: Math.max(0, Math.min(100, (abLoop.endSeconds / safeDuration) * 100)),
      }
    : null;

  const currentSubId = currentAudio.subject_id;
  const currentSubName = (currentAudio.subject_name || '').toLowerCase();
  const subjectAudioList = audioQueue.filter((a) => {
    if (currentSubId && a.subject_id === currentSubId) return true;
    if (currentSubName && a.subject_name && a.subject_name.toLowerCase() === currentSubName) return true;
    return false;
  });
  const activeSubjectQueue = subjectAudioList.length > 0 ? subjectAudioList : audioQueue;

  const resolveScrubFromClientX = (clientX: number) => {
    if (!scrubberRef.current) return { sec: safePosition, x: 0 };
    const rect = scrubberRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const pct = x / Math.max(1, rect.width);
    return { sec: pct * safeDuration, x };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    scrubberRef.current?.setPointerCapture(e.pointerId);
    setIsDragging(true);
    const { sec, x } = resolveScrubFromClientX(e.clientX);
    setScrubPosition(sec);
    setHoverTime({ x, time: formatDuration(sec) });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { sec, x } = resolveScrubFromClientX(e.clientX);
    setHoverTime({ x, time: formatDuration(sec) });
    if (isDragging) {
      setScrubPosition(sec);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    try {
      scrubberRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
    const { sec } = resolveScrubFromClientX(e.clientX);
    setIsDragging(false);
    setScrubPosition(null);
    setHoverTime(null);
    if (onSeek) {
      bridge.triggerHaptic('light');
      onSeek(sec);
    }
  };

  const handleScrubberKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeekRelative(5);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeekRelative(-5);
    }
  };

  return (
    <div
      className="w-full bg-[var(--smriti-surface)] text-[var(--smriti-ink)] select-none border-b border-[var(--smriti-border)]"
      data-testid="compact-music-player"
    >
      <div className="w-full">
        {/* Main Interactive Bar */}
        <div
          className="pl-3.5 pr-2 py-2.5 flex items-center justify-between gap-2 cursor-pointer group/player"
          onClick={onOpenFullScreen}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenFullScreen();
            }
          }}
          title="Press to open full screen player"
          aria-label={`Open full screen player for ${currentAudio.title}`}
        >
          {/* Left: Track Title (Clean 2-line wrap, zero clipping) & Play Count Metadata */}
          <div className="flex-1 min-w-0 flex flex-col justify-center gap-1">
            <div className="flex items-start gap-2 min-w-0">
              {isPlaying && (
                <span
                  className="inline-flex items-end gap-0.5 h-3.5 w-3 shrink-0 mt-0.5 text-[var(--smriti-saffron)]"
                  title="Playing"
                  aria-hidden="true"
                >
                  <span className="w-0.5 bg-current rounded-full animate-eq-1 h-full" />
                  <span className="w-0.5 bg-current rounded-full animate-eq-2 h-2/3" />
                  <span className="w-0.5 bg-current rounded-full animate-eq-3 h-4/5" />
                </span>
              )}
              <h4 className="text-[13px] sm:text-[13.5px] font-bold text-[var(--smriti-ink)] line-clamp-2 leading-snug group-hover/player:text-[var(--smriti-saffron)] transition-colors tracking-tight">
                {currentAudio.title}
              </h4>
            </div>

            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-[var(--smriti-ink-muted)] font-medium leading-none">
              <span className="font-semibold text-[var(--smriti-ink-muted)]">
                {currentAudio.subject_name || 'Academic Audio'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[10.5px] tabular-nums tracking-tight">
                {formatDuration(currentDisplayPos)} / {formatDuration(safeDuration)}
              </span>
              <PlayCountInstrument
                playCount={currentAudio.play_count || 0}
                variant="compact"
              />
              {abLoop?.enabled && (
                <span
                  className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold bg-[var(--smriti-saffron)]/12 text-[var(--smriti-saffron)] border border-[var(--smriti-saffron)]/35"
                  title={`A-B Loop active (${formatDuration(abLoop.startSeconds)}–${formatDuration(abLoop.endSeconds)})`}
                >
                  A⇄B
                </span>
              )}
            </div>
          </div>

          {/* Right Action Cluster */}
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                bridge.triggerHaptic('light');
                onSeekRelative(-10);
              }}
              className="size-8 rounded-full text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)] flex items-center justify-center active:scale-90 transition-micro cursor-pointer relative"
              title="Rewind 10 seconds"
              aria-label="Rewind 10 seconds"
            >
              <RotateCcw size={14} />
              <span className="absolute text-[7px] font-mono font-extrabold top-[11px]">10</span>
            </button>

            {onCycleSpeed && (
              <button
                type="button"
                onClick={onCycleSpeed}
                className="px-2 py-1 min-h-[30px] rounded-lg border border-[var(--smriti-border)] bg-[var(--smriti-surface-subtle)] hover:border-[var(--smriti-border-strong)] text-[var(--smriti-ink)] font-mono text-[10px] font-bold active:scale-95 transition-micro cursor-pointer"
                title="Cycle playback speed"
                aria-label={`Playback speed ${playbackSpeed}x`}
              >
                {`${playbackSpeed}×`}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenFullScreen}
              className="size-8 sm:size-9 rounded-full text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)] flex items-center justify-center active:scale-95 transition-micro cursor-pointer relative"
              title={`Open full player & queue (${activeSubjectQueue.length} notes)`}
              aria-label="Open playlist queue"
            >
              <ListMusic size={16} />
              {activeSubjectQueue.length > 1 && (
                <span className="absolute top-0.5 right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] text-[8px] font-mono font-bold flex items-center justify-center">
                  {activeSubjectQueue.length}
                </span>
              )}
            </button>

            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                className="size-8 sm:size-9 rounded-full text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-rose)] hover:bg-[var(--smriti-surface-subtle)] flex items-center justify-center active:scale-95 transition-micro cursor-pointer"
                title="Close player"
                aria-label="Close and dismiss player"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Interactive Scrubber Track Dividing MiniPlayer and Navigation */}
        <div
          ref={scrubberRef}
          className="w-full relative py-1 cursor-pointer group/midprogress select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
          title="Tap or drag to seek"
          aria-label="Seek progress bar"
          role="slider"
          tabIndex={0}
          aria-valuenow={Math.round(currentDisplayPos)}
          aria-valuemin={0}
          aria-valuemax={Math.round(safeDuration)}
          onKeyDown={handleScrubberKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            setIsDragging(false);
            setScrubPosition(null);
            setHoverTime(null);
          }}
          onPointerLeave={() => {
            if (!isDragging) setHoverTime(null);
          }}
        >
          <div className="relative w-full h-[3px] group-hover/midprogress:h-[4px] bg-[var(--smriti-surface-subtle)] transition-all overflow-visible">
            {/* A-B Loop Region Overlay */}
            {loopRange && (
              <div
                className="absolute top-0 bottom-0 bg-[var(--smriti-saffron)]/35 pointer-events-none"
                style={{
                  left: `${loopRange.startPercent}%`,
                  width: `${Math.max(1, loopRange.endPercent - loopRange.startPercent)}%`,
                }}
              />
            )}

            {/* 80% Verified Play Credit Tick */}
            <span
              className="absolute top-0 bottom-0 w-px bg-[var(--smriti-gold)]/70 pointer-events-none"
              style={{ left: '80%' }}
              aria-hidden="true"
            />

            <div
              className={`h-full bg-[var(--smriti-saffron)] relative ${
                isDragging ? '' : 'transition-[width] duration-100'
              }`}
              style={{ width: `${progressPercent}%` }}
            >
              <div
                className={`absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 size-2.5 bg-[var(--smriti-brand)] rounded-full transition-opacity pointer-events-none ${
                  isDragging ? 'opacity-100 scale-125' : 'opacity-0 group-hover/midprogress:opacity-100'
                }`}
              />
            </div>
          </div>

          {hoverTime && (
            <div
              className="absolute -top-6 -translate-x-1/2 rounded-md bg-[var(--smriti-brand)] px-1.5 py-0.5 text-[9px] font-mono tabular-nums text-[var(--smriti-brand-ink)] pointer-events-none z-30 border border-[var(--smriti-border)] shadow-xs"
              style={{ left: `${hoverTime.x}px` }}
            >
              {hoverTime.time}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
