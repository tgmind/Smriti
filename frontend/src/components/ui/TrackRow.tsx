import React from 'react';
import {
  Check,
  Cloud,
  CheckCircle2,
  MoreVertical,
  Bookmark,
  Star,
  Loader2,
  Download,
} from 'lucide-react';
import { AudioItem } from '../../types';
import { formatDuration } from '../../services/learningEngine';
import { formatFileSize, formatShortDate } from '../../utils/audioUtils';
import { PlayCountInstrument } from './PlayCountInstrument';

export interface TrackRowProps {
  audio: AudioItem;
  index: number;
  isLast: boolean;
  isCurrent: boolean;
  isPlaying: boolean;
  isSelected: boolean;
  isSelectionMode: boolean;
  isOfflineDownloading?: boolean;
  onPointerDown?: (e: React.PointerEvent<HTMLLIElement>) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLLIElement>) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLLIElement>) => void;
  onPointerCancel?: (e: React.PointerEvent<HTMLLIElement>) => void;
  onClick: (e: React.MouseEvent<HTMLLIElement>) => void;
  onToggleFavorite?: (e: React.MouseEvent) => void;
  onToggleOffline?: (e: React.MouseEvent) => void;
  onOpenMenu: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

/**
 * Compact Samsung One UI / music-player track row for dense subject folders.
 * Displays Title, Duration, File Size, Short Date, Sync Status (Offline / Cloud),
 * and Play Count Telemetry without multi-line badge bloat.
 */
export const TrackRow: React.FC<TrackRowProps> = ({
  audio,
  index,
  isLast,
  isCurrent,
  isPlaying,
  isSelected,
  isSelectionMode,
  isOfflineDownloading = false,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onClick,
  onToggleFavorite,
  onToggleOffline,
  onOpenMenu,
}) => {
  const formattedIndex = String(index + 1).padStart(2, '0');
  const shortDate = formatShortDate(audio.created_at);
  const bookmarkCount = audio.bookmarks?.length || 0;

  return (
    <li
      data-testid={`track-row-${audio.id}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={onClick}
      aria-label={isCurrent && isPlaying ? `Pause ${audio.title}` : `Play ${audio.title}`}
      className={`group grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-2.5 px-3.5 py-2.5 transition-colors select-none cursor-pointer ${
        isLast ? 'rounded-b-2xl' : ''
      } ${
        isCurrent
          ? 'bg-[var(--smriti-surface-subtle)]'
          : isSelected
          ? 'bg-[var(--smriti-saffron)]/10'
          : 'hover:bg-[var(--smriti-surface-subtle)]/70 active:bg-[var(--smriti-surface-subtle)]'
      }`}
    >
      {/* Column 1: Compact Track Index / Live Playing Equalizer / Multi-Select Checkbox */}
      <div className="w-7 flex items-center justify-center">
        {isSelectionMode ? (
          <div
            className={`size-5 rounded-full border flex items-center justify-center transition-all ${
              isSelected
                ? 'bg-[var(--smriti-brand)] border-[var(--smriti-brand)] text-[var(--smriti-brand-ink)]'
                : 'border-[var(--smriti-border-strong)] bg-[var(--smriti-surface)]'
            }`}
          >
            {isSelected && <Check size={11} className="stroke-[3]" />}
          </div>
        ) : isCurrent && isPlaying ? (
          <div
            className="size-6 rounded-lg bg-[var(--smriti-saffron)]/15 border border-[var(--smriti-saffron)]/35 flex items-end justify-center gap-0.5 pb-1"
            aria-label="Playing"
          >
            <span className="w-0.5 bg-[var(--smriti-saffron)] rounded-full animate-eq-1" />
            <span className="w-0.5 bg-[var(--smriti-saffron)] rounded-full animate-eq-2" />
            <span className="w-0.5 bg-[var(--smriti-saffron)] rounded-full animate-eq-3" />
          </div>
        ) : (
          <span
            className={
              isCurrent
                ? 'text-xs font-bold tabular-nums text-[var(--smriti-saffron)]'
                : 'text-xs font-semibold tabular-nums text-[var(--smriti-ink-muted)]'
            }
          >
            {formattedIndex}
          </span>
        )}
      </div>

      {/* Column 2: Wrap-Safe Title + Clean Compact Music-Player Metadata Line */}
      <div className="min-w-0">
        <h4
          className={`text-[13.5px] font-bold leading-snug line-clamp-2 ${
            isCurrent ? 'text-[var(--smriti-saffron)]' : 'text-[var(--smriti-ink)]'
          }`}
        >
          {audio.title}
        </h4>

        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-medium text-[var(--smriti-ink-muted)] tabular-nums">
          <span>{formatDuration(audio.duration_seconds)}</span>
          <span aria-hidden="true">·</span>
          <span>{formatFileSize(audio.file_size_bytes)}</span>
          {shortDate && (
            <>
              <span aria-hidden="true">·</span>
              <span>{shortDate}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          {isOfflineDownloading ? (
            <span className="inline-flex items-center gap-1 text-[var(--smriti-saffron)] font-semibold">
              <Loader2 size={10} className="animate-spin" />
              <span>Saving</span>
            </span>
          ) : audio.is_downloaded_offline ? (
            <span
              className="inline-flex items-center gap-0.5 text-[var(--smriti-emerald)] font-semibold"
              title="Downloaded offline on device"
            >
              <CheckCircle2 size={10} />
              <span>Offline</span>
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-0.5 text-[var(--smriti-ink-muted)] font-semibold"
              title={audio.google_drive_file_id ? 'Backed up in Google Drive · Tap to download & cache' : 'Available in cloud'}
            >
              <Cloud size={10} />
              <span>Cloud</span>
            </span>
          )}
          {bookmarkCount > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[var(--smriti-gold)] font-semibold">
              <Bookmark size={9} />
              <span>{bookmarkCount}</span>
            </span>
          )}
        </div>
      </div>

      {/* Column 3: Play Count Telemetry + Quick Actions */}
      {!isSelectionMode && (
        <div className="shrink-0 flex items-center gap-1.5">
          <PlayCountInstrument
            playCount={audio.play_count || 0}
            variant="card"
          />
          {onToggleFavorite && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(e);
              }}
              aria-label={audio.is_favorite ? `Unfavorite ${audio.title}` : `Favorite ${audio.title}`}
              className="size-8 rounded-lg flex items-center justify-center text-[var(--smriti-ink-muted)] hover:text-amber-500 hover:bg-[var(--smriti-surface-subtle)] transition-colors cursor-pointer shrink-0"
            >
              <Star
                size={14}
                className={audio.is_favorite ? 'fill-amber-400 text-amber-500' : 'text-[var(--smriti-ink-muted)] opacity-60 hover:opacity-100'}
              />
            </button>
          )}
          {onToggleOffline && audio.google_drive_file_id && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleOffline(e);
              }}
              aria-label={audio.is_downloaded_offline ? `Remove offline copy of ${audio.title}` : `Download ${audio.title} offline`}
              className={`size-7 rounded-full hidden sm:flex items-center justify-center transition-colors cursor-pointer ${
                audio.is_downloaded_offline
                  ? 'text-[var(--smriti-emerald)]'
                  : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
              }`}
            >
              <Download size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMenu(e);
            }}
            title="More actions"
            aria-haspopup="menu"
            aria-label={`More actions for ${audio.title}`}
            className="size-8 rounded-full flex items-center justify-center text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)] transition-colors cursor-pointer"
          >
            <MoreVertical size={15} />
          </button>
        </div>
      )}
    </li>
  );
};
