import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Heart,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  ListMusic,
  BookmarkCheck,
  Timer,
  CheckCircle2,
  Download,
  X,
  Check,
  MoreHorizontal,
  Search,
  SlidersHorizontal,
  Sparkles,
  LayoutGrid,
  Pin,
  RotateCcw,
  RotateCw,
  Gauge,
} from 'lucide-react';
import { AudioEffectsSettings, AudioItem, PlaybackState, Subject } from '../types';
import { formatDuration } from '../services/learningEngine';
import { getPlayCountTheme, formatPlayCountBadge } from '../utils/playCountColor';
import { Slider } from './ui/slider';
import { WaveformScrubber } from './ui/WaveformScrubber';
import { Badge } from './ui/badge';
import { LoopIntervalSelector } from './LoopIntervalSelector';
import { resolveSubjectVisual } from '../utils/subjectVisuals';
import { bridge } from '../services/bridge';
import { cn } from '@/lib/utils';
import { ModalPortal } from '@/components/ui/modal-portal';
import { AdSlot } from './sponsor/FocusCoverStage';
import { PlayCountInstrument } from './ui/PlayCountInstrument';

export interface FullScreenPlayerProps {
  playbackState: PlaybackState;
  playbackQueue?: AudioItem[];
  currentQueueIndex?: number;
  audioQueue?: AudioItem[];
  subjects?: Subject[];
  initialView?: 'player' | 'queue';
  onClose: () => void;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onSeekRelative: (seconds: number) => void;
  onSetSpeed: (speed: number) => void;
  onToggleRepeat: () => void;
  onToggleShuffle?: () => void;
  onToggleABLoop: (start?: number, end?: number) => void;
  onSetSleepTimer: (minutes: number | null) => void;
  onToggleFavorite: (audioId: string) => void;
  onToggleOffline: (audio: AudioItem) => void;
  onSelectTrack?: (audio: AudioItem, index?: number) => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onMarkLearned?: (audio: AudioItem) => void;
  onAddBookmark?: (audioId: string, timestampSeconds: number, label?: string) => void;
  onRemoveBookmark?: (audioId: string, bookmarkId: string) => void;
  audioEffects?: AudioEffectsSettings;
  onUpdateAudioEffects?: (updates: Partial<AudioEffectsSettings>) => void;
}

type ModalType = 'none' | 'tools' | 'ab_loop' | 'sleep' | 'speed' | 'audio_fx';
type QueueScope = 'queue' | 'subject' | 'all' | 'favorites';

export const FullScreenPlayer: React.FC<FullScreenPlayerProps> = ({
  playbackState,
  playbackQueue = [],
  currentQueueIndex = 0,
  audioQueue = [],
  subjects = [],
  initialView = 'player',
  onClose,
  onTogglePlay,
  onSeek,
  onSeekRelative,
  onSetSpeed,
  onToggleRepeat,
  onToggleShuffle,
  onToggleABLoop,
  onSetSleepTimer,
  onToggleFavorite,
  onToggleOffline,
  onSelectTrack,
  onNext,
  onPrevious,
  onMarkLearned,
  onAddBookmark,
  onRemoveBookmark,
  audioEffects,
  onUpdateAudioEffects,
}) => {
  const {
    currentAudio,
    isPlaying,
    positionSeconds,
    durationSeconds,
    playbackSpeed,
    isRepeatTrack,
    isRepeatQueue,
    abLoop,
    sleepTimerRemainingSeconds,
  } = playbackState;

  const repeatMode: 'off' | 'one' | 'all' =
    playbackState.repeatMode ||
    (isRepeatTrack ? 'one' : isRepeatQueue ? 'all' : 'off');

  const hasCustomQueue = playbackQueue && playbackQueue.length > 0;
  const [viewMode, setViewMode] = useState<'player' | 'queue'>(initialView);
  const [queueScope, setQueueScope] = useState<QueueScope>(hasCustomQueue ? 'queue' : 'subject');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeModal, setActiveModal] = useState<ModalType>('none');
  const [toolsActiveTab, setToolsActiveTab] = useState<'all' | 'loop' | 'sleep' | 'speed'>('all');
  const [scrubPosition, setScrubPosition] = useState<number | null>(null);
  const [isShuffled, setIsShuffled] = useState(false);

  // Scoped queues (all hooks MUST run unconditionally before early return)
  const currentAudioId = currentAudio?.id ?? null;
  const currentSubId = currentAudio?.subject_id;
  const currentSubName = (currentAudio?.subject_name || '').toLowerCase();

  const activeSubjectQueue = useMemo(() => {
    if (!currentAudioId) return [];
    return audioQueue.filter((a) => {
      if (currentSubId && a.subject_id === currentSubId) return true;
      if (currentSubName && a.subject_name && a.subject_name.toLowerCase() === currentSubName) return true;
      return false;
    });
  }, [audioQueue, currentAudioId, currentSubId, currentSubName]);

  const favoriteAudioList = useMemo(() => {
    return audioQueue.filter((a) => a.is_favorite);
  }, [audioQueue]);

  const displayQueue = useMemo(() => {
    if (queueScope === 'queue' && hasCustomQueue) {
      return playbackQueue;
    }
    if (queueScope === 'subject') {
      return activeSubjectQueue.length > 0 ? activeSubjectQueue : audioQueue;
    }
    if (queueScope === 'favorites') {
      return favoriteAudioList;
    }
    return audioQueue;
  }, [queueScope, hasCustomQueue, playbackQueue, activeSubjectQueue, favoriteAudioList, audioQueue]);

  // CRITICAL DEDUPLICATION: Up Next strictly follows queue order and repeat rules!
  const upNextQueue = useMemo(() => {
    if (!currentAudioId) return [];
    if (queueScope === 'queue' && hasCustomQueue) {
      const curIdx =
        currentQueueIndex >= 0
          ? currentQueueIndex
          : playbackQueue.findIndex((a) => a.id === currentAudioId);
      if (curIdx >= 0) {
        if (repeatMode === 'all') {
          const after = playbackQueue.slice(curIdx + 1);
          const before = playbackQueue.slice(0, curIdx);
          return [...after, ...before];
        }
        return playbackQueue.slice(curIdx + 1);
      }
      return playbackQueue.filter((a) => a.id !== currentAudioId);
    }
    const curIdx = displayQueue.findIndex((a) => a.id === currentAudioId);
    if (curIdx >= 0) {
      const after = displayQueue.slice(curIdx + 1);
      const before = displayQueue.slice(0, curIdx);
      return [...after, ...before];
    }
    return displayQueue.filter((a) => a.id !== currentAudioId);
  }, [queueScope, hasCustomQueue, playbackQueue, currentQueueIndex, repeatMode, displayQueue, currentAudioId]);

  const filteredUpNextQueue = useMemo(() => {
    if (!searchQuery.trim()) return upNextQueue;
    const q = searchQuery.toLowerCase();
    return upNextQueue.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        (a.subject_name && a.subject_name.toLowerCase().includes(q))
    );
  }, [upNextQueue, searchQuery]);

  const nextAudio = useMemo(() => {
    return upNextQueue.length > 0 ? upNextQueue[0] : null;
  }, [upNextQueue]);

  // Desktop & Chromebook keyboard transport shortcuts (Apple / YouTube Music pattern)
  useEffect(() => {
    if (!currentAudioId || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (activeModal !== 'none') {
          setActiveModal('none');
        } else if (viewMode === 'queue') {
          setViewMode('player');
        } else {
          onClose();
        }
        return;
      }
      if (activeModal !== 'none') return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        if (target?.tagName === 'BUTTON' && e.key === ' ') return;
        e.preventDefault();
        onTogglePlay();
      } else if (e.key.toLowerCase() === 'j') {
        e.preventDefault();
        onSeekRelative(-10);
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        onSeekRelative(15);
      } else if (e.key.toLowerCase() === 'b' && onAddBookmark) {
        e.preventDefault();
        onAddBookmark(currentAudioId, positionSeconds);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentAudioId,
    activeModal,
    viewMode,
    positionSeconds,
    onClose,
    onTogglePlay,
    onSeekRelative,
    onAddBookmark,
  ]);

  if (!currentAudio) return null;

  // Strict finite duration and position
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
  const remainingSeconds = Math.max(0, safeDuration - currentDisplayPos);

  const speedStudioPresets = [0.75, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5];
  const timerOptions = [
    { label: 'Off', minutes: null },
    { label: '5 min', minutes: 5 },
    { label: '15 min', minutes: 15 },
    { label: '30 min', minutes: 30 },
    { label: '45 min', minutes: 45 },
    { label: '60 min', minutes: 60 },
  ];

  const matchedSubject = subjects.find((s) => s.id === currentAudio.subject_id);
  const displaySubjectName = currentAudio.subject_name || matchedSubject?.name || 'Academic Concept';

  const subjectVisual = resolveSubjectVisual({
    subjectId: currentAudio.subject_id,
    subjectName: displaySubjectName,
    iconName: matchedSubject?.icon_name,
    colorHex: matchedSubject?.color_hex,
  });
  const SubjectIcon = subjectVisual.icon;

  const currentPlayCount = currentAudio.play_count || 0;
  const currentPlayTheme = getPlayCountTheme(currentPlayCount);

  const loopRange = abLoop?.enabled
    ? {
        startPercent: (abLoop.startSeconds / safeDuration) * 100,
        endPercent: (abLoop.endSeconds / safeDuration) * 100,
      }
    : null;

  const handlePlayPause = () => {
    bridge.triggerHaptic('heavy');
    onTogglePlay();
  };

  const handlePrevious = () => {
    bridge.triggerHaptic('medium');
    if (onPrevious) {
      onPrevious();
    } else {
      onSeekRelative(-10);
    }
  };

  const handleNext = () => {
    bridge.triggerHaptic('medium');
    if (onNext) {
      onNext();
    } else {
      onSeekRelative(15);
    }
  };

  const handleToggleFav = () => {
    bridge.triggerHaptic('medium');
    onToggleFavorite(currentAudio.id);
  };

  const handleToggleRepeatMode = () => {
    bridge.triggerHaptic('light');
    onToggleRepeat();
  };

  const handleShuffleAction = () => {
    bridge.triggerHaptic('light');
    if (onToggleShuffle) {
      setIsShuffled((prev) => !prev);
      onToggleShuffle();
    } else if (playbackQueue.length > 1 && onSelectTrack) {
      const candidates = playbackQueue.filter((item) => item.id !== currentAudio.id);
      if (candidates.length > 0) {
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        const idx = playbackQueue.findIndex((item) => item.id === pick.id);
        setIsShuffled(true);
        onSelectTrack(pick, idx >= 0 ? idx : undefined);
        return;
      }
    } else {
      setIsShuffled((prev) => !prev);
      onToggleRepeat();
    }
  };

  const bookmarksList = currentAudio.bookmarks || [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Audio Player — ${currentAudio.title}`}
      className={cn(
        'fixed inset-0 z-50 flex flex-col justify-between h-[100dvh] max-h-[100dvh] overflow-hidden safe-top safe-bottom text-[var(--smriti-ink)] select-none animate-in fade-in duration-200 transition-colors duration-200',
        viewMode === 'queue'
          ? 'bg-[var(--smriti-queue-canvas)]'
          : 'bg-[var(--smriti-canvas)]'
      )}
    >
      {/* 1. Universal Top Header Bar (Now Playing vs Queue Mode) */}
      <header className="flex flex-col items-center shrink-0 w-full max-w-md mx-auto z-10 px-4 sm:px-5 pt-2 pb-1">
        {viewMode === 'queue' && (
          <div
            onClick={() => {
              bridge.triggerHaptic('light');
              setViewMode('player');
            }}
            className="w-12 h-1.5 rounded-full bg-[var(--smriti-border-strong)] hover:bg-[var(--smriti-ink-muted)] cursor-pointer transition-all mb-1.5 -mt-0.5"
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') setViewMode('player');
            }}
            aria-label="Minimize queue"
            title="Minimize Queue to Player"
          />
        )}

        <div className="flex items-center justify-between gap-2 w-full min-h-[44px]">
          {/* Left: Solid Matte Minimize Trigger */}
          <button
            type="button"
            onClick={() => {
              bridge.triggerHaptic('light');
              if (viewMode === 'queue') {
                setViewMode('player');
              } else {
                onClose();
              }
            }}
            className="size-10 rounded-full flex items-center justify-center bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink)] active:scale-90 transition-micro cursor-pointer shrink-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
            aria-label={viewMode === 'queue' ? 'Minimize queue' : 'Collapse player'}
            title={viewMode === 'queue' ? 'Minimize Queue to Player' : 'Collapse Player'}
          >
            <ChevronDown
              size={20}
              strokeWidth={2.4}
              className="transition-transform duration-200 group-hover:translate-y-0.5"
            />
          </button>

          {/* Center: Single Authoritative Subject Header (Zero Repetition) */}
          <div className="flex flex-col items-center justify-center text-center px-2 min-w-0 flex-1">
            <span className="text-[9.5px] font-mono tracking-widest text-[var(--smriti-ink-muted)] uppercase font-bold">
              {viewMode === 'queue' ? 'Playlists & Queue' : 'PLAYING FROM'}
            </span>
            <div className="inline-flex items-center justify-center gap-1.5 min-w-0 max-w-full">
              <SubjectIcon
                size={12}
                strokeWidth={2.4}
                className="shrink-0"
                style={{ color: subjectVisual.colorHex }}
              />
              <h3 className="text-xs font-bold text-[var(--smriti-ink)] leading-snug line-clamp-2">
                {displaySubjectName}
              </h3>
            </div>
          </div>

          {/* Right: Track Controls ONLY in Player view (hidden in Queue to keep header scoped cleanly) */}
          {viewMode === 'player' ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  onToggleOffline(currentAudio);
                }}
                className="size-9 rounded-full flex items-center justify-center bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] active:scale-90 transition-micro cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
                title={currentAudio.is_downloaded_offline ? 'Saved Offline' : 'Save for Offline Study'}
                aria-label="Toggle offline download"
              >
                {currentAudio.is_downloaded_offline ? (
                  <CheckCircle2 size={16} className="text-[var(--smriti-emerald)]" />
                ) : (
                  <Download size={16} />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  setActiveModal('tools');
                }}
                className="size-9 rounded-full flex items-center justify-center bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] active:scale-90 transition-micro cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
                aria-label="Study tools and options"
                title="Study tools, A-B loop, speed & timer"
              >
                <MoreHorizontal size={18} />
              </button>
            </div>
          ) : (
            <div className="size-10 shrink-0" aria-hidden="true" />
          )}
        </div>
      </header>

      {/* Screen Reader Helper for Study Mode */}
      <span className="sr-only">Study Mode</span>

      {/* 2. Main Stage: Uncluttered Cover Art Stage vs Full-Space Queue Studio */}
      {viewMode === 'player' ? (
        <section className="flex-1 min-h-0 flex flex-col items-center justify-center px-5 w-full max-w-md mx-auto z-10 py-1">
          {/* Dedicated Cover-Art Space (`player_cover`) without repeating Subject or Play Count */}
          <AdSlot
            placement="player_cover"
            showSanctuaryTelemetry={false}
            focusContext={{
              title: currentAudio.title,
              subjectName: displaySubjectName,
              playCount: currentPlayCount,
              bookmarkCount: bookmarksList.length,
              keyTerms: currentAudio.key_terms,
              isPlaying,
            }}
          />
        </section>
      ) : (
        /* PLAYLISTS & QUEUE STUDIO: Full-Height Expansive Queue List (Distinct Slate/Cool Sanctuary Surface) */
        <section className="flex-1 min-h-0 flex flex-col w-full max-w-md mx-auto px-4 z-10 pt-1 pb-2 overflow-hidden">
          <div className="space-y-2 mb-2 shrink-0">
            {/* Compact Pinned NOW PLAYING Strip */}
            <div className="px-3 py-2 rounded-2xl bg-[var(--smriti-queue-surface)] border border-[var(--smriti-saffron)]/40 shadow-2xs flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="size-9 rounded-xl bg-[var(--smriti-saffron)]/12 border border-[var(--smriti-saffron)]/30 flex items-center justify-center shrink-0 text-[var(--smriti-saffron)]">
                  {isPlaying ? (
                    <span className="inline-flex items-end gap-0.5 h-3 w-3 text-[var(--smriti-saffron)]">
                      <span className="w-0.5 bg-[var(--smriti-saffron)] rounded-full animate-eq-1 h-full" />
                      <span className="w-0.5 bg-[var(--smriti-saffron)] rounded-full animate-eq-2 h-2/3" />
                      <span className="w-0.5 bg-[var(--smriti-saffron)] rounded-full animate-eq-3 h-4/5" />
                    </span>
                  ) : (
                    <Play size={14} className="fill-current translate-x-0.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <span className="text-[9px] font-mono font-bold tracking-widest text-[var(--smriti-emerald)] uppercase block leading-none">
                    NOW PLAYING
                  </span>
                  <h4 className="text-xs sm:text-sm font-bold text-[var(--smriti-ink)] truncate leading-snug mt-0.5">
                    {currentAudio.title}
                  </h4>
                  <div className="flex items-center gap-1.5 text-[10px] text-[var(--smriti-ink-muted)] font-mono">
                    <span className="truncate">{displaySubjectName}</span>
                    <span>·</span>
                    <span className="tabular-nums shrink-0">
                      {formatDuration(safePosition)} / {formatDuration(safeDuration)}
                    </span>
                    <span>·</span>
                    <span
                      className={cn(
                        'shrink-0 font-bold px-1.5 py-0 rounded border text-[9px] tabular-nums',
                        currentPlayTheme.badgeClass
                      )}
                    >
                      {formatPlayCountBadge(currentPlayCount)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleToggleFav}
                  className="size-8 rounded-full flex items-center justify-center text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-rose)] cursor-pointer active:scale-90 transition-micro"
                  aria-label={currentAudio.is_favorite ? 'Remove favorite' : 'Add favorite'}
                >
                  <Heart
                    size={15}
                    className={
                      currentAudio.is_favorite
                        ? 'text-[var(--smriti-rose)] fill-[var(--smriti-rose)]'
                        : ''
                    }
                  />
                </button>
                <button
                  type="button"
                  onClick={handlePlayPause}
                  className="size-8 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] flex items-center justify-center active:scale-90 transition-transform cursor-pointer shadow-2xs"
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? (
                    <Pause size={14} className="fill-current" />
                  ) : (
                    <Play size={14} className="fill-current translate-x-0.5" />
                  )}
                </button>
              </div>
            </div>

            {/* 3-Segment Scope Controller */}
            <div className="grid grid-cols-3 gap-1 bg-[var(--smriti-queue-well)] border border-[var(--smriti-border)] rounded-xl p-1">
              {hasCustomQueue ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setQueueScope('queue');
                    }}
                    className={cn(
                      'py-1.5 px-2 rounded-lg text-[11px] font-semibold truncate transition-micro cursor-pointer text-center',
                      queueScope === 'queue'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-extrabold border border-[var(--smriti-border)] shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    Queue ({playbackQueue.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setQueueScope('subject');
                    }}
                    className={cn(
                      'py-1.5 px-2 rounded-lg text-[11px] font-semibold truncate transition-micro cursor-pointer text-center',
                      queueScope === 'subject'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-extrabold border border-[var(--smriti-border)] shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    {displaySubjectName} ({activeSubjectQueue.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setQueueScope('all');
                    }}
                    className={cn(
                      'py-1.5 px-2 rounded-lg text-[11px] font-semibold truncate transition-micro cursor-pointer text-center',
                      queueScope === 'all'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-extrabold border border-[var(--smriti-border)] shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    All Notes ({audioQueue.length})
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setQueueScope('subject');
                    }}
                    className={cn(
                      'py-1.5 px-2 rounded-lg text-[11px] font-semibold truncate transition-micro cursor-pointer text-center',
                      queueScope === 'subject'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-extrabold border border-[var(--smriti-border)] shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    {displaySubjectName} ({activeSubjectQueue.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setQueueScope('all');
                    }}
                    className={cn(
                      'py-1.5 px-2 rounded-lg text-[11px] font-semibold truncate transition-micro cursor-pointer text-center',
                      queueScope === 'all'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-extrabold border border-[var(--smriti-border)] shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    All Notes ({audioQueue.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setQueueScope('favorites');
                    }}
                    className={cn(
                      'py-1.5 px-2 rounded-lg text-[11px] font-semibold truncate transition-micro cursor-pointer flex items-center justify-center gap-1',
                      queueScope === 'favorites'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-extrabold border border-[var(--smriti-border)] shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    <Heart
                      size={11}
                      className={
                        queueScope === 'favorites'
                          ? 'fill-[var(--smriti-rose)] text-[var(--smriti-rose)]'
                          : 'text-[var(--smriti-ink-muted)]'
                      }
                    />
                    <span>Favorites ({favoriteAudioList.length})</span>
                  </button>
                </>
              )}
            </div>

            {/* Compact Search Bar */}
            <div className="relative">
              <Search
                size={13}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--smriti-ink-muted)]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes in queue..."
                className="w-full bg-[var(--smriti-queue-surface)] border border-[var(--smriti-border)] focus:border-[var(--smriti-saffron)] rounded-xl pl-8 pr-8 py-1.5 text-xs text-[var(--smriti-ink)] placeholder-[var(--smriti-ink-muted)] focus:outline-none transition-micro"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear queue search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] p-1 cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Spacious Scrollable Queue List (70%+ of Viewport Dedicated to Queue) */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5 py-0.5 no-scrollbar">
            <div className="py-1 flex items-center justify-between px-1">
              <span className="text-[10px] font-mono font-bold tracking-widest text-[var(--smriti-ink-muted)] uppercase">
                {`UP NEXT (${filteredUpNextQueue.length})`}
              </span>
              <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)]">
                {filteredUpNextQueue.length === 1
                  ? '1 lesson'
                  : `${filteredUpNextQueue.length} lessons`}
              </span>
            </div>

            {filteredUpNextQueue.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--smriti-ink-muted)] font-mono">
                {searchQuery
                  ? 'No matching audio notes found'
                  : 'End of queue • Turn on repeat or select other lessons'}
              </div>
            ) : (
              filteredUpNextQueue.map((item, qIdx) => {
                const itemVisual = resolveSubjectVisual({
                  subjectId: item.subject_id,
                  subjectName: item.subject_name,
                });
                const ItemIcon = itemVisual.icon;
                const itemPlayTheme = getPlayCountTheme(item.play_count);

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      bridge.triggerHaptic('medium');
                      if (onSelectTrack) {
                        const targetIdx = displayQueue.findIndex((a) => a.id === item.id);
                        onSelectTrack(item, targetIdx >= 0 ? targetIdx : undefined);
                      }
                    }}
                    className="px-2.5 py-2 rounded-xl bg-[var(--smriti-queue-surface)] hover:bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] transition-micro flex items-center justify-between gap-2.5 cursor-pointer group active:scale-[0.985]"
                  >
                    {/* Left: Compact Index + Subject Squircle */}
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="w-4 text-[10px] font-mono font-semibold text-[var(--smriti-ink-muted)] tabular-nums text-center">
                        {qIdx + 1}
                      </span>
                      <div
                        className="size-8 rounded-lg flex items-center justify-center shrink-0 border border-[var(--smriti-border)]"
                        style={{ background: itemVisual.colorHex + '18', color: itemVisual.colorHex }}
                      >
                        <ItemIcon size={15} />
                      </div>
                    </div>

                    {/* Center: Compact Title & Single-Line Metadata */}
                    <div className="flex-1 min-w-0">
                      <h5 className="text-[13px] font-semibold text-[var(--smriti-ink)] group-hover:text-[var(--smriti-saffron)] line-clamp-1 leading-snug">
                        {item.title}
                      </h5>
                      <div className="flex items-center gap-1.5 text-[10px] text-[var(--smriti-ink-muted)] font-mono mt-0.5">
                        <span className="truncate">{item.subject_name || 'Academic'}</span>
                        <span>·</span>
                        <span className="tabular-nums shrink-0">{formatDuration(item.duration_seconds || 60)}</span>
                        <span>·</span>
                        <span
                          className={cn(
                            'shrink-0 font-bold px-1.5 py-0 rounded border text-[9px] tabular-nums',
                            itemPlayTheme.badgeClass
                          )}
                        >
                          {formatPlayCountBadge(item.play_count)}
                        </span>
                      </div>
                    </div>

                    {/* Right: Offline Indicator + Heart Toggle */}
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {item.is_downloaded_offline && (
                        <span title="Offline ready">
                          <CheckCircle2 size={14} className="text-[var(--smriti-emerald)]" />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(item.id)}
                        className="p-1.5 text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-rose)] cursor-pointer active:scale-90 transition-transform"
                        aria-label={item.is_favorite ? 'Remove favorite' : 'Add favorite'}
                      >
                        <Heart
                          size={14}
                          className={
                            item.is_favorite
                              ? 'text-[var(--smriti-rose)] fill-[var(--smriti-rose)]'
                              : ''
                          }
                        />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {viewMode === 'player' ? (
        <>
          {/* 3. Audio Title + Strategic Hero Play Count Instrument Row (Zero Subject/Play Repetition) */}
          <div className="w-full max-w-md mx-auto px-5 sm:px-6 mb-1.5 space-y-2 z-10 shrink-0">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex-1 min-w-0">
                <h2 className="text-lg sm:text-[21px] font-bold text-[var(--smriti-ink)] tracking-tight leading-snug line-clamp-2">
                  {currentAudio.title}
                </h2>
                <div className="text-xs font-medium text-[var(--smriti-ink-muted)] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="font-mono tabular-nums">{formatDuration(safeDuration)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-semibold text-[var(--smriti-ink)] tabular-nums">
                    {playbackSpeed}× tempo
                  </span>
                  {currentAudio.audio_enhancement_applied && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold uppercase tracking-wider bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border border-[var(--smriti-emerald)]/30">
                        <Sparkles size={9} />
                        Enhanced
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Tactile Heart Button */}
              <button
                type="button"
                onClick={handleToggleFav}
                className="size-10 rounded-full flex items-center justify-center shrink-0 active:scale-90 hover:bg-[var(--smriti-rose)]/10 transition-micro cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
                aria-label={currentAudio.is_favorite ? 'Remove favorite' : 'Add favorite'}
                title={currentAudio.is_favorite ? 'Favorited' : 'Add to Favorites'}
              >
                <Heart
                  size={22}
                  className={cn(
                    'transition-micro',
                    currentAudio.is_favorite
                      ? 'text-[var(--smriti-rose)] fill-[var(--smriti-rose)] scale-105'
                      : 'text-[var(--smriti-ink-muted)] group-hover:text-[var(--smriti-rose)] stroke-[2]'
                  )}
                />
              </button>
            </div>

            {/* Single Authoritative Play Count & Retention Telemetry Instrument */}
            <PlayCountInstrument
              playCount={currentPlayCount}
              variant="hero"
              liveListenProgressPct={Math.min(
                100,
                Math.round((currentDisplayPos / Math.max(1, safeDuration * 0.8)) * 100)
              )}
            />

            {/* Interactive Short Pin Chips (Pin Icon + Timestamp Only) */}
            {bookmarksList.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                {bookmarksList.map((bm) => (
                  <div
                    key={bm.id}
                    className="inline-flex items-center rounded-full border border-[var(--smriti-border)] bg-[var(--smriti-surface)] hover:border-[var(--smriti-gold)] text-[10.5px] font-mono font-semibold text-[var(--smriti-ink)] shrink-0 transition-micro shadow-2xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        bridge.triggerHaptic('light');
                        onSeek(bm.timestampSeconds);
                      }}
                      className="inline-flex items-center gap-1 pl-2 pr-1 py-1 cursor-pointer active:scale-95"
                      aria-label={`Jump to bookmark ${bm.label} at ${formatDuration(bm.timestampSeconds)}`}
                      title={`Jump to ${bm.label} (${formatDuration(bm.timestampSeconds)})`}
                    >
                      <Pin size={10} className="text-[var(--smriti-gold)] shrink-0" />
                      <span className="tabular-nums">{formatDuration(bm.timestampSeconds)}</span>
                    </button>
                    {onRemoveBookmark && (
                      <button
                        type="button"
                        onClick={() => {
                          bridge.triggerHaptic('light');
                          onRemoveBookmark(currentAudio.id, bm.id);
                        }}
                        className="pr-2 pl-0.5 py-1 text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-rose)] cursor-pointer"
                        aria-label={`Remove bookmark ${bm.label}`}
                        title="Remove pin"
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. Bottom Player Controls, Waveform Scrubber, Balanced Study Pills & Bottom Queue Bar */}
          <footer className="w-full max-w-md mx-auto shrink-0 px-5 sm:px-6 pb-3.5 pt-1 space-y-2.5 z-10">
            {/* Precision Waveform Scrubber + Elapsed / Remaining Timers */}
            <div className="space-y-1">
              <WaveformScrubber
                value={currentDisplayPos}
                min={0}
                max={safeDuration}
                step={0.1}
                audioId={currentAudio.id}
                waveformPeaks={currentAudio.waveform_peaks}
                bookmarks={bookmarksList}
                loopRange={loopRange}
                creditThresholdPercent={80}
                onChange={(val) => {
                  setScrubPosition(val);
                }}
                onCommit={(finalVal) => {
                  bridge.triggerHaptic('medium');
                  onSeek(finalVal);
                  setScrubPosition(null);
                }}
                onSelectBookmark={(bm) => {
                  bridge.triggerHaptic('light');
                  onSeek(bm.timestampSeconds);
                }}
              />

              <div className="flex justify-between items-center text-[11px] font-mono tabular-nums font-medium text-[var(--smriti-ink-muted)] px-0.5 select-none">
                <time
                  className="font-semibold text-[var(--smriti-ink)]"
                  aria-label={`Elapsed ${formatDuration(currentDisplayPos)}`}
                >
                  {formatDuration(currentDisplayPos)}
                </time>
                {abLoop?.enabled && (
                  <Badge
                    variant="outline"
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setActiveModal('ab_loop');
                    }}
                    className="text-[10px] py-0.5 px-2 font-mono bg-[var(--smriti-surface-tint)] border border-[var(--smriti-saffron)] text-[var(--smriti-saffron)] font-semibold cursor-pointer"
                  >
                    LOOP {formatDuration(abLoop.startSeconds)}–{formatDuration(abLoop.endSeconds)}
                  </Badge>
                )}
                <time aria-label={`Remaining ${formatDuration(remainingSeconds)}`}>
                  {`-${formatDuration(remainingSeconds)}`}
                </time>
              </div>
            </div>

            {/* Primary Controls Row: BoomingMusic-Inspired Balanced Expressive Cluster */}
            <div className="flex items-center justify-between px-0.5 sm:px-2 text-[var(--smriti-ink)]">
              {/* Shuffle / Mode Button */}
              <button
                type="button"
                onClick={handleShuffleAction}
                className={cn(
                  'size-9 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] transition-micro cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]',
                  isShuffled || isRepeatQueue
                    ? 'text-[var(--smriti-emerald)] bg-[var(--smriti-surface-subtle)]'
                    : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                )}
                aria-label="Toggle shuffle mode"
                title="Shuffle queue"
              >
                <Shuffle
                  size={17}
                  className={isShuffled || isRepeatQueue ? 'text-[var(--smriti-emerald)]' : 'transition-colors'}
                />
                {(isShuffled || isRepeatQueue) && (
                  <span className="absolute bottom-1 size-1 rounded-full bg-[var(--smriti-emerald)]" />
                )}
              </button>

              {/* Previous Track */}
              <button
                type="button"
                onClick={handlePrevious}
                className="size-10 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] transition-micro cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
                aria-label="Previous track"
                title="Previous track"
              >
                <SkipBack size={20} className="fill-current group-hover:scale-105 transition-transform" />
              </button>

              {/* Spoken-Word Instant Rewind (-10s) */}
              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  onSeekRelative(-10);
                }}
                className="size-10 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] transition-micro cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
                aria-label="Rewind 10 seconds"
                title="Rewind 10 seconds (J)"
              >
                <RotateCcw size={20} strokeWidth={2.1} />
                <span className="absolute text-[7.5px] font-mono font-extrabold top-[14.5px]">
                  10
                </span>
              </button>

              {/* Solid Midnight Indigo Hero Play / Pause Button */}
              <button
                type="button"
                onClick={handlePlayPause}
                className={cn(
                  'size-14 sm:size-15 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] border border-[var(--smriti-border)] shadow-md active:scale-90 hover:scale-105 transition-micro flex items-center justify-center cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)] focus-visible:ring-offset-2',
                  isPlaying &&
                    'ring-2 ring-[var(--smriti-saffron)] ring-offset-2 ring-offset-[var(--smriti-canvas)]'
                )}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              >
                {isPlaying ? (
                  <Pause size={25} className="fill-current group-hover:scale-105 transition-transform" />
                ) : (
                  <Play
                    size={25}
                    className="fill-current translate-x-0.5 group-hover:scale-105 transition-transform"
                  />
                )}
              </button>

              {/* Spoken-Word Instant Forward (+15s) */}
              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  onSeekRelative(15);
                }}
                className="size-10 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] transition-micro cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
                aria-label="Forward 15 seconds"
                title="Forward 15 seconds (L)"
              >
                <RotateCw size={20} strokeWidth={2.1} />
                <span className="absolute text-[7.5px] font-mono font-extrabold top-[14.5px]">
                  15
                </span>
              </button>

              {/* Next Track */}
              <button
                type="button"
                onClick={handleNext}
                className="size-10 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] transition-micro cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
                aria-label="Next track"
                title="Next track"
              >
                <SkipForward size={20} className="fill-current group-hover:scale-105 transition-transform" />
              </button>

              {/* Repeat Mode Toggle */}
              <button
                type="button"
                onClick={handleToggleRepeatMode}
                className={cn(
                  'size-9 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] transition-micro cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]',
                  repeatMode !== 'off'
                    ? 'text-[var(--smriti-emerald)] bg-[var(--smriti-surface-subtle)]'
                    : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                )}
                aria-label="Toggle repeat mode"
                title={
                  repeatMode === 'one'
                    ? 'Repeat One'
                    : repeatMode === 'all'
                    ? 'Repeat All'
                    : 'Repeat Off'
                }
              >
                {repeatMode === 'one' ? (
                  <Repeat1 size={17} className="text-[var(--smriti-emerald)]" />
                ) : (
                  <Repeat
                    size={17}
                    className={repeatMode === 'all' ? 'text-[var(--smriti-emerald)]' : 'transition-colors'}
                  />
                )}
                {repeatMode !== 'off' && (
                  <span className="absolute -bottom-0.5 text-[7.5px] font-mono font-bold uppercase text-[var(--smriti-emerald)]">
                    {repeatMode === 'one' ? '1' : 'ALL'}
                  </span>
                )}
              </button>
            </div>

            {/* Symmetrical Compact Study Toolstrip (Equal-spaced Pills, Zero Ragged Overflow) */}
            <div className="grid grid-cols-3 gap-1.5 pt-0.5 text-[var(--smriti-ink-muted)]">
              {/* Unified Speed Control Pill (Opens Speed Studio — zero clipping/seam) */}
              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  setActiveModal('speed');
                }}
                className={cn(
                  'py-1.5 px-2 rounded-xl border text-[10.5px] font-semibold transition-micro active:scale-95 flex items-center justify-center gap-1 cursor-pointer min-w-0',
                  playbackSpeed !== 1.0
                    ? 'bg-[var(--smriti-brand)] border-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-bold shadow-2xs'
                    : 'bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] border-[var(--smriti-border)] text-[var(--smriti-ink)]'
                )}
                aria-label="Open fine speed studio"
                title={`Playback speed ${playbackSpeed}× — tap to adjust (0.5× to 2.5×)`}
              >
                <Gauge size={12} className="shrink-0" />
                <span className="whitespace-nowrap">
                  <span className="font-mono tabular-nums font-bold">{playbackSpeed}×</span> Speed
                </span>
              </button>

              {/* A-B Loop Pill */}
              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  setActiveModal('ab_loop');
                }}
                className={cn(
                  'py-1.5 px-2 rounded-xl border text-[10.5px] font-semibold transition-micro active:scale-95 flex items-center justify-center gap-1 cursor-pointer truncate',
                  abLoop?.enabled
                    ? 'bg-[var(--smriti-surface-tint)] border-[var(--smriti-saffron)] text-[var(--smriti-saffron)] font-bold'
                    : 'bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] border-[var(--smriti-border)] text-[var(--smriti-ink)]'
                )}
                title="A-B Repeat Interval for memorization"
              >
                <BookmarkCheck size={12} className={cn('shrink-0', abLoop?.enabled ? 'text-[var(--smriti-saffron)]' : '')} />
                <span className="truncate">{abLoop?.enabled ? 'Loop On' : 'A⇄B Loop'}</span>
              </button>

              {/* Sleep Timer Pill */}
              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  setActiveModal('sleep');
                }}
                className={cn(
                  'py-1.5 px-2 rounded-xl border text-[10.5px] font-semibold transition-micro active:scale-95 flex items-center justify-center gap-1 cursor-pointer truncate',
                  sleepTimerRemainingSeconds
                    ? 'bg-[var(--smriti-surface-tint)] border-[var(--smriti-emerald)] text-[var(--smriti-emerald)] font-bold'
                    : 'bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] border-[var(--smriti-border)] text-[var(--smriti-ink)]'
                )}
                title="Sleep timer"
              >
                <Timer size={12} className={cn('shrink-0', sleepTimerRemainingSeconds ? 'text-[var(--smriti-emerald)]' : '')} />
                <span className="tabular-nums truncate">
                  {sleepTimerRemainingSeconds
                    ? `${Math.ceil(sleepTimerRemainingSeconds / 60)}m`
                    : 'Sleep'}
                </span>
              </button>

              {/* Audio Engineering FX Pill */}
              <button
                type="button"
                onClick={() => {
                  bridge.triggerHaptic('light');
                  setActiveModal('audio_fx');
                }}
                className={cn(
                  'py-1.5 px-2 rounded-xl border text-[10.5px] font-semibold transition-micro active:scale-95 flex items-center justify-center gap-1 cursor-pointer truncate',
                  audioEffects?.skipSilence ||
                    audioEffects?.loudnessBoost ||
                    (audioEffects?.eqPreset && audioEffects.eqPreset !== 'balanced')
                    ? 'bg-[var(--smriti-surface-tint)] border-[var(--smriti-brand)] text-[var(--smriti-brand)] font-bold'
                    : 'bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] border-[var(--smriti-border)] text-[var(--smriti-ink)]'
                )}
                title="Audio Engineering: Voice EQ, Skip Silence & Loudness"
              >
                <Sparkles size={11} className="text-[var(--smriti-saffron)] shrink-0" />
                <span className="truncate">Audio FX</span>
              </button>

              {onAddBookmark && (
                <button
                  type="button"
                  onClick={() => {
                    bridge.triggerHaptic('medium');
                    onAddBookmark(currentAudio.id, safePosition);
                  }}
                  className="py-1.5 px-2 rounded-xl border border-[var(--smriti-border)] bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] text-[10.5px] font-semibold transition-micro active:scale-95 flex items-center justify-center gap-1 cursor-pointer truncate"
                  title="Pin timestamp bookmark (B)"
                >
                  <Pin size={11} className="text-[var(--smriti-gold)] shrink-0" />
                  <span className="truncate">Pin</span>
                </button>
              )}

              {onMarkLearned && (() => {
                const isAlreadyLearned = currentPlayCount >= 50;
                return (
                  <button
                    type="button"
                    disabled={isAlreadyLearned}
                    onClick={() => {
                      if (isAlreadyLearned) return;
                      bridge.triggerHaptic('heavy');
                      onMarkLearned(currentAudio);
                    }}
                    className={cn(
                      'py-1.5 px-2 rounded-xl border text-[10.5px] font-bold transition-micro flex items-center justify-center gap-1 truncate',
                      isAlreadyLearned
                        ? 'bg-[var(--smriti-surface-subtle)] border-[var(--smriti-border)] text-[var(--smriti-ink-muted)] opacity-60 cursor-not-allowed'
                        : 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white dark:bg-emerald-500 dark:border-emerald-400 dark:text-slate-950 active:scale-95 cursor-pointer shadow-2xs'
                    )}
                    aria-label={
                      isAlreadyLearned
                        ? 'Track already learned (In Memory)'
                        : 'Mark track as learned and move to In Memory'
                    }
                    title={
                      isAlreadyLearned
                        ? 'Already Learned (In Memory · 50+ plays)'
                        : 'Mark as Learned (moves track to In Memory with 50 plays)'
                    }
                  >
                    <CheckCircle2 size={11} className="shrink-0" />
                    <span className="truncate">Learned</span>
                  </button>
                );
              })()}
            </div>

            {/* Unified Bottom Up-Next & Queue Handle Dock (BoomingMusic / Spotify Pattern — Never Clipped) */}
            <button
              type="button"
              onClick={() => {
                bridge.triggerHaptic('light');
                setViewMode('queue');
              }}
              aria-label="Queue and library"
              title="Toggle playlist and queue"
              className="w-full rounded-2xl bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-tint)] border border-[var(--smriti-border)] px-3 py-2 flex items-center justify-between gap-2.5 cursor-pointer transition-micro active:scale-[0.99] text-left group/queuepeek focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--smriti-saffron)]"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div
                  className="size-7 rounded-lg border flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: subjectVisual.colorHex + '18',
                    borderColor: subjectVisual.colorHex + '35',
                    color: subjectVisual.colorHex,
                  }}
                >
                  <ListMusic size={14} />
                </div>
                <div className="min-w-0 flex-1">
                  {nextAudio ? (
                    <p className="text-[11px] font-semibold text-[var(--smriti-ink)] truncate group-hover/queuepeek:text-[var(--smriti-saffron)] transition-colors">
                      Next:{' '}
                      <span className="font-normal text-[var(--smriti-ink-muted)]">
                        {nextAudio.title}
                      </span>
                    </p>
                  ) : (
                    <p className="text-[11px] font-medium text-[var(--smriti-ink-muted)] truncate">
                      Queue · Up Next
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink-muted)] border border-[var(--smriti-border)] tabular-nums">
                  {activeSubjectQueue.length === 1 ? '1 note' : `${activeSubjectQueue.length} notes`}
                </span>
                <span className="text-[10.5px] font-semibold text-[var(--smriti-ink)] px-2 py-0.5 rounded-lg bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] group-hover/queuepeek:border-[var(--smriti-border-strong)] transition-colors">
                  View Queue
                </span>
              </div>
            </button>
          </footer>
        </>
      ) : (
        /* Docked Slim Queue Mini-Transport Footer (Leaves 70%+ vertical space for Queue List) */
        <footer className="w-full max-w-md mx-auto shrink-0 border-t border-[var(--smriti-border)] bg-[var(--smriti-surface)] z-10">
          <div className="w-full h-0.5 bg-[var(--smriti-surface-subtle)]">
            <div
              className="h-full bg-[var(--smriti-saffron)] transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(0, (currentDisplayPos / safeDuration) * 100))}%` }}
            />
          </div>
          <div className="px-4 py-2 flex items-center justify-between gap-2 text-[var(--smriti-ink)]">
            <button
              type="button"
              onClick={handleShuffleAction}
              className={cn(
                'size-8 rounded-full flex items-center justify-center active:scale-90 transition-micro cursor-pointer',
                isShuffled || isRepeatQueue
                  ? 'text-[var(--smriti-emerald)] bg-[var(--smriti-surface-subtle)]'
                  : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
              )}
              aria-label="Toggle shuffle mode"
              title="Shuffle queue"
            >
              <Shuffle size={15} />
            </button>

            <button
              type="button"
              onClick={handlePrevious}
              className="size-9 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] transition-micro cursor-pointer"
              aria-label="Previous track"
              title="Previous track"
            >
              <SkipBack size={18} className="fill-current" />
            </button>

            <button
              type="button"
              onClick={handlePlayPause}
              className="size-10 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] flex items-center justify-center active:scale-90 shadow-sm cursor-pointer"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? (
                <Pause size={18} className="fill-current" />
              ) : (
                <Play size={18} className="fill-current translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleNext}
              className="size-9 rounded-full flex items-center justify-center active:scale-90 hover:bg-[var(--smriti-surface-subtle)] transition-micro cursor-pointer"
              aria-label="Next track"
              title="Next track"
            >
              <SkipForward size={18} className="fill-current" />
            </button>

            <button
              type="button"
              onClick={handleToggleRepeatMode}
              className={cn(
                'size-8 rounded-full flex items-center justify-center active:scale-90 transition-micro cursor-pointer relative',
                repeatMode !== 'off'
                  ? 'text-[var(--smriti-emerald)] bg-[var(--smriti-surface-subtle)]'
                  : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
              )}
              aria-label="Toggle repeat mode"
              title={
                repeatMode === 'one'
                  ? 'Repeat One'
                  : repeatMode === 'all'
                  ? 'Repeat All'
                  : 'Repeat Off'
              }
            >
              {repeatMode === 'one' ? (
                <Repeat1 size={15} className="text-[var(--smriti-emerald)]" />
              ) : (
                <Repeat size={15} className={repeatMode === 'all' ? 'text-[var(--smriti-emerald)]' : ''} />
              )}
              {repeatMode !== 'off' && (
                <span className="absolute -bottom-0.5 text-[7px] font-mono font-bold uppercase text-[var(--smriti-emerald)]">
                  {repeatMode === 'one' ? '1' : 'ALL'}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                bridge.triggerHaptic('light');
                setViewMode('player');
              }}
              className="size-8 flex items-center justify-center active:scale-95 transition-micro cursor-pointer rounded-full text-[var(--smriti-brand-ink)] bg-[var(--smriti-brand)] border border-[var(--smriti-brand)]"
              aria-label="Queue and library"
              title="Toggle playlist and queue"
            >
              <ListMusic size={15} />
            </button>
          </div>
        </footer>
      )}

      {/* 5. STUDY TOOLS MODAL SHEET (Solid Matte Dimmer, Zero Blur, Unified Tokens) */}
      {activeModal !== 'none' && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="player-modal-title"
            className="fixed inset-0 z-[70] smriti-scrim flex items-center justify-center p-3.5 sm:p-6 overflow-y-auto safe-top safe-bottom animate-in fade-in duration-200"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                bridge.triggerHaptic('light');
                setActiveModal('none');
              }
            }}
          >
            <div
              className="w-full max-w-sm sm:max-w-md bg-[var(--smriti-surface)] rounded-3xl border border-[var(--smriti-border)] shadow-2xl p-4 sm:p-5 space-y-3.5 my-auto max-h-[88vh] overflow-y-auto overscroll-contain text-[var(--smriti-ink)]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Sheet Drag Indicator for mobile */}
              <div className="w-10 h-1 bg-[var(--smriti-border-strong)] rounded-full mx-auto -mt-1 mb-1 sm:hidden" />

              {/* Modal Header */}
              <div className="flex items-center justify-between pb-2 border-b border-[var(--smriti-border)]">
                <div className="flex items-center gap-2.5">
                  <div className="size-9 rounded-xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] flex items-center justify-center text-[var(--smriti-ink)]">
                    {activeModal === 'ab_loop' && (
                      <BookmarkCheck size={18} className="text-[var(--smriti-saffron)]" />
                    )}
                    {activeModal === 'sleep' && (
                      <Timer size={18} className="text-[var(--smriti-emerald)]" />
                    )}
                    {activeModal === 'speed' && (
                      <Gauge size={18} className="text-[var(--smriti-brand)]" />
                    )}
                    {activeModal === 'audio_fx' && (
                      <Sparkles size={18} className="text-[var(--smriti-saffron)]" />
                    )}
                    {activeModal === 'tools' && (
                      <MoreHorizontal size={18} className="text-[var(--smriti-ink)]" />
                    )}
                  </div>
                  <div>
                    <h4
                      id="player-modal-title"
                      className="text-sm sm:text-base font-extrabold text-[var(--smriti-ink)] leading-tight tracking-tight"
                    >
                      {activeModal === 'ab_loop' && 'A⇄B Repeat Segment'}
                      {activeModal === 'sleep' && 'Sleep Timer'}
                      {activeModal === 'speed' && 'Speed Studio'}
                      {activeModal === 'audio_fx' && 'Audio Engineering Engine'}
                      {activeModal === 'tools' && 'Note Options & Tools'}
                    </h4>
                    <p className="text-[11px] text-[var(--smriti-ink-muted)] font-medium">
                      {activeModal === 'ab_loop' && 'Visual slider & selector for repeat interval'}
                      {activeModal === 'sleep' && 'Automatically pause when timer completes'}
                      {activeModal === 'speed' && 'Granular 0.5×–2.5× pitch-preserved speech tempo'}
                      {activeModal === 'audio_fx' && 'Studio voice EQ, skip silence & loudness clarity'}
                      {activeModal === 'tools' && 'Fine-tune loop interval, timer & speed'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    bridge.triggerHaptic('light');
                    setActiveModal('none');
                  }}
                  className="size-8 rounded-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] flex items-center justify-center transition-micro cursor-pointer active:scale-95"
                  aria-label="Close dialog"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Modal Body: Audio Engineering FX Controls */}
              {activeModal === 'audio_fx' && (
                <div className="space-y-3 pt-1">
                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] block">
                      Equalizer Voice Curve
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'voice_clarity', label: 'Voice Clarity', desc: '+Mid speech focus' },
                          { id: 'lecture_boost', label: 'Lecture Boost', desc: 'Tame room echo' },
                          { id: 'warm_bass', label: 'Warm Bass', desc: 'Deep mellow tone' },
                          { id: 'balanced', label: 'Balanced Flat', desc: 'Pure reference' },
                        ] as const
                      ).map((preset) => {
                        const active = (audioEffects?.eqPreset || 'voice_clarity') === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              bridge.triggerHaptic('light');
                              onUpdateAudioEffects?.({ eqPreset: preset.id });
                            }}
                            className={cn(
                              'p-2.5 rounded-[16px] border text-left transition-micro cursor-pointer active:scale-95',
                              active
                                ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] border-[var(--smriti-brand)]'
                                : 'bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] border-[var(--smriti-border)]'
                            )}
                          >
                            <div className="text-xs font-bold">{preset.label}</div>
                            <div
                              className={cn(
                                'text-[10px] mt-0.5',
                                active ? 'opacity-80' : 'text-[var(--smriti-ink-muted)]'
                              )}
                            >
                              {preset.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-[18px] bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] divide-y divide-[var(--smriti-border)]">
                    <button
                      type="button"
                      onClick={() => {
                        bridge.triggerHaptic('light');
                        onUpdateAudioEffects?.({ skipSilence: !audioEffects?.skipSilence });
                      }}
                      className="w-full p-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-bold text-[var(--smriti-ink)]">Skip Silence Gaps</div>
                        <div className="text-[10.5px] text-[var(--smriti-ink-muted)]">
                          Automatically breeze past dead pauses during playback
                        </div>
                      </div>
                      <span
                        className={cn(
                          'px-2.5 py-1 rounded-full text-[10px] font-bold border',
                          audioEffects?.skipSilence
                            ? 'bg-[var(--smriti-emerald)]/15 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/35'
                            : 'bg-[var(--smriti-surface)] text-[var(--smriti-ink-muted)] border-[var(--smriti-border)]'
                        )}
                      >
                        {audioEffects?.skipSilence ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        bridge.triggerHaptic('light');
                        onUpdateAudioEffects?.({ loudnessBoost: !audioEffects?.loudnessBoost });
                      }}
                      className="w-full p-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-bold text-[var(--smriti-ink)]">Loudness Leveler</div>
                        <div className="text-[10.5px] text-[var(--smriti-ink-muted)]">
                          Boost quiet voice recordings smoothly (+4.5 dB)
                        </div>
                      </div>
                      <span
                        className={cn(
                          'px-2.5 py-1 rounded-full text-[10px] font-bold border',
                          audioEffects?.loudnessBoost
                            ? 'bg-[var(--smriti-saffron)]/15 text-[var(--smriti-saffron)] border-[var(--smriti-saffron)]/35'
                            : 'bg-[var(--smriti-surface)] text-[var(--smriti-ink-muted)] border-[var(--smriti-border)]'
                        )}
                      >
                        {audioEffects?.loudnessBoost ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Segmented Tool Switcher when in 'tools' mode */}
              {activeModal === 'tools' && (
                <div
                  role="tablist"
                  aria-label="Study tools sections"
                  className="grid grid-cols-4 gap-1 p-1 bg-[var(--smriti-surface-subtle)] rounded-2xl border border-[var(--smriti-border)]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsActiveTab === 'all'}
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setToolsActiveTab('all');
                    }}
                    className={cn(
                      'py-1.5 px-1.5 rounded-xl text-xs font-semibold transition-micro cursor-pointer flex items-center justify-center gap-1 active:scale-95',
                      toolsActiveTab === 'all'
                        ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-bold shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    <LayoutGrid size={13} />
                    <span>All</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsActiveTab === 'loop'}
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setToolsActiveTab('loop');
                    }}
                    className={cn(
                      'py-1.5 px-1.5 rounded-xl text-xs font-semibold transition-micro cursor-pointer flex items-center justify-center gap-1 active:scale-95',
                      toolsActiveTab === 'loop'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] border border-[var(--smriti-border)] font-bold shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    <BookmarkCheck
                      size={13}
                      className={abLoop?.enabled ? 'text-[var(--smriti-saffron)]' : ''}
                    />
                    <span>Loop</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsActiveTab === 'sleep'}
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setToolsActiveTab('sleep');
                    }}
                    className={cn(
                      'py-1.5 px-1.5 rounded-xl text-xs font-semibold transition-micro cursor-pointer flex items-center justify-center gap-1 active:scale-95',
                      toolsActiveTab === 'sleep'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] border border-[var(--smriti-border)] font-bold shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    <Timer
                      size={13}
                      className={sleepTimerRemainingSeconds ? 'text-[var(--smriti-emerald)]' : ''}
                    />
                    <span>Timer</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsActiveTab === 'speed'}
                    onClick={() => {
                      bridge.triggerHaptic('light');
                      setToolsActiveTab('speed');
                    }}
                    className={cn(
                      'py-1.5 px-1.5 rounded-xl text-xs font-semibold transition-micro cursor-pointer flex items-center justify-center gap-1 active:scale-95',
                      toolsActiveTab === 'speed'
                        ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] border border-[var(--smriti-border)] font-bold shadow-2xs'
                        : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                    )}
                  >
                    <SlidersHorizontal size={13} />
                    <span>Speed</span>
                  </button>
                </div>
              )}

              {/* Modal Body: Distinct Sectioned Layout in 'All' View OR Single Focused Tool */}
              <div className={cn(activeModal === 'tools' && toolsActiveTab === 'all' ? 'space-y-4' : 'space-y-3')}>
                {/* SECTION 1: A-B Repeat Loop */}
                {(activeModal === 'ab_loop' ||
                  (activeModal === 'tools' &&
                    (toolsActiveTab === 'all' || toolsActiveTab === 'loop'))) && (
                  <section
                    aria-label="A-B Study Loop Section"
                    className={cn(
                      activeModal === 'tools' &&
                        toolsActiveTab === 'all' &&
                        'rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface-tint)] p-3.5 shadow-2xs space-y-2.5'
                    )}
                  >
                    {activeModal === 'tools' && toolsActiveTab === 'all' && (
                      <div className="flex items-center justify-between border-b border-[var(--smriti-border)]/70 pb-2">
                        <div className="flex items-center gap-2">
                          <span className="size-6 rounded-lg bg-[var(--smriti-saffron)]/15 text-[var(--smriti-saffron)] flex items-center justify-center">
                            <BookmarkCheck size={13} />
                          </span>
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink)]">
                            A-B Repeat Loop
                          </span>
                        </div>
                        <span
                          className={cn(
                            'text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border',
                            abLoop?.enabled
                              ? 'bg-[var(--smriti-saffron)]/12 text-[var(--smriti-saffron)] border-[var(--smriti-saffron)]/35'
                              : 'bg-[var(--smriti-surface)] text-[var(--smriti-ink-muted)] border-[var(--smriti-border)]'
                          )}
                        >
                          {abLoop?.enabled ? 'Active' : 'Standby'}
                        </span>
                      </div>
                    )}

                    <LoopIntervalSelector
                      currentPosition={safePosition}
                      duration={safeDuration}
                      activeLoop={abLoop}
                      onSetLoop={(start, end) => {
                        bridge.triggerHaptic('medium');
                        onToggleABLoop(start, end);
                      }}
                      onClearLoop={() => {
                        bridge.triggerHaptic('medium');
                        onToggleABLoop(undefined, undefined);
                      }}
                      onSeek={(sec) => {
                        bridge.triggerHaptic('light');
                        onSeek(sec);
                      }}
                    />
                  </section>
                )}

                {/* SECTION 2: Sleep Timer */}
                {(activeModal === 'sleep' ||
                  (activeModal === 'tools' &&
                    (toolsActiveTab === 'all' || toolsActiveTab === 'sleep'))) && (
                  <section
                    aria-label="Sleep Timer Section"
                    className={cn(
                      activeModal === 'tools' && toolsActiveTab === 'all'
                        ? 'rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface-tint)] p-3.5 shadow-2xs space-y-2.5'
                        : 'space-y-2.5 pt-1 bg-[var(--smriti-surface-subtle)] p-3 rounded-2xl border border-[var(--smriti-border)]'
                    )}
                  >
                    <div
                      className={cn(
                        'flex items-center justify-between text-xs px-0.5',
                        activeModal === 'tools' &&
                          toolsActiveTab === 'all' &&
                          'border-b border-[var(--smriti-border)]/70 pb-2'
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <div className="size-6 rounded-lg bg-[var(--smriti-emerald)]/15 text-[var(--smriti-emerald)] flex items-center justify-center">
                          <Timer size={13} />
                        </div>
                        <span
                          className={cn(
                            'font-bold text-[var(--smriti-ink)]',
                            activeModal === 'tools' &&
                              toolsActiveTab === 'all' &&
                              'text-[11px] uppercase tracking-wider'
                          )}
                        >
                          {activeModal === 'tools' && toolsActiveTab === 'all'
                            ? 'Sleep Timer'
                            : 'Timer Presets'}
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-[10px] font-mono font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border',
                          sleepTimerRemainingSeconds
                            ? 'bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/35'
                            : 'text-[var(--smriti-ink-muted)] bg-[var(--smriti-surface)] border-[var(--smriti-border)]'
                        )}
                      >
                        {sleepTimerRemainingSeconds && (
                          <span className="size-1.5 rounded-full bg-[var(--smriti-emerald)]" />
                        )}
                        {sleepTimerRemainingSeconds
                          ? `${Math.ceil(sleepTimerRemainingSeconds / 60)}m remaining`
                          : 'Off'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {timerOptions.map((opt, i) => {
                        const isSelected =
                          (opt.minutes === null && !sleepTimerRemainingSeconds) ||
                          (opt.minutes &&
                            sleepTimerRemainingSeconds &&
                            Math.abs(Math.ceil(sleepTimerRemainingSeconds / 60) - opt.minutes) <= 1);

                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => {
                              bridge.triggerHaptic('light');
                              onSetSleepTimer(opt.minutes);
                              if (activeModal === 'sleep') {
                                setActiveModal('none');
                              }
                            }}
                            className={`py-2 px-2 rounded-xl text-xs font-bold transition-micro cursor-pointer flex items-center justify-center gap-1 active:scale-95 ${
                              isSelected
                                ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-black'
                                : 'bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] border border-[var(--smriti-border)]'
                            }`}
                          >
                            {isSelected && <Check size={12} strokeWidth={2.5} />}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* SECTION 3: Speed Studio (Fine 0.50x-2.50x Slider + Presets) */}
                {(activeModal === 'speed' ||
                  (activeModal === 'tools' &&
                    (toolsActiveTab === 'all' || toolsActiveTab === 'speed'))) && (
                  <section
                    aria-label="Playback Speed Section"
                    className={cn(
                      activeModal === 'tools' && toolsActiveTab === 'all'
                        ? 'rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface-tint)] p-3.5 shadow-2xs space-y-3'
                        : 'space-y-3 pt-1 bg-[var(--smriti-surface-subtle)] p-3 rounded-2xl border border-[var(--smriti-border)]'
                    )}
                  >
                    <div
                      className={cn(
                        'flex items-center justify-between text-xs px-0.5',
                        activeModal === 'tools' &&
                          toolsActiveTab === 'all' &&
                          'border-b border-[var(--smriti-border)]/70 pb-2'
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <div className="size-6 rounded-lg bg-[var(--smriti-saffron)]/15 text-[var(--smriti-saffron)] flex items-center justify-center">
                          <Gauge size={13} />
                        </div>
                        <span
                          className={cn(
                            'font-bold text-[var(--smriti-ink)]',
                            activeModal === 'tools' &&
                              toolsActiveTab === 'all' &&
                              'text-[11px] uppercase tracking-wider'
                          )}
                        >
                          {activeModal === 'tools' && toolsActiveTab === 'all'
                            ? 'Playback Speed'
                            : 'Speed Presets'}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-[var(--smriti-surface)] text-[var(--smriti-saffron)] border border-[var(--smriti-border)] tabular-nums">
                        {playbackSpeed.toFixed(2).replace(/\.00$/, '.0')}×
                      </span>
                    </div>

                    {/* Continuous 0.5x - 2.5x Fine Slider (Overcast / Pocket Casts pattern) */}
                    <div className="px-1">
                      <Slider
                        value={playbackSpeed}
                        min={0.5}
                        max={2.5}
                        step={0.05}
                        onChange={(val) => {
                          const rounded = Math.round(val * 20) / 20;
                          onSetSpeed(rounded);
                        }}
                        formatTooltip={(val) => `${val.toFixed(2)}×`}
                        trackClassName="bg-[var(--smriti-border)] h-1.5 rounded-full"
                        rangeClassName="bg-[var(--smriti-saffron)] rounded-full"
                        thumbClassName="size-4 -ml-2 bg-[var(--smriti-brand)] border-2 border-[var(--smriti-surface)]"
                      />
                      <div className="flex justify-between text-[9.5px] font-mono text-[var(--smriti-ink-muted)] mt-0.5">
                        <span>0.5× Slow</span>
                        <span>1.0× Normal</span>
                        <span>2.5× Rapid</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      {speedStudioPresets.map((spd) => {
                        const isSelected = Math.abs(playbackSpeed - spd) < 0.03;
                        return (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => {
                              bridge.triggerHaptic('light');
                              onSetSpeed(spd);
                              if (activeModal === 'speed') {
                                setActiveModal('none');
                              }
                            }}
                            className={`py-2 px-2 rounded-xl text-xs font-mono font-bold transition-micro cursor-pointer flex items-center justify-center gap-1 active:scale-95 tabular-nums ${
                              isSelected
                                ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-black'
                                : 'bg-[var(--smriti-surface)] hover:bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] border border-[var(--smriti-border)]'
                            }`}
                          >
                            {spd}×
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
