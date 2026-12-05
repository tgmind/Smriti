import React, { useState, useMemo } from 'react';
import {
  Cloud,
  CheckCircle2,
  Download,
  Upload,
  Trash2,
  Play,
  Pause,
  HardDrive,
  RefreshCw,
  X,
  AlertTriangle,
  Folder,
  ArrowRight
} from 'lucide-react';
import { AudioItem, PlaybackState, StorageOverview } from '../types';
import { resolveSubjectVisual } from '../utils/subjectVisuals';
import { formatShortDate } from '../utils/audioUtils';
import { toastService } from '../services/toastService';
import {
  googleDriveService,
  DriveTransferItem,
  GoogleDriveStorageQuota
} from '../services/googleDrive';
import { PlayCountInstrument } from './ui/PlayCountInstrument';
import { CacheMonitorCard } from './ui/CacheMonitorCard';
import { AdSlot } from './sponsor/FocusCoverStage';
import {
  Attachment,
  AttachmentMedia,
  AttachmentContent,
  AttachmentTitle,
  AttachmentDescription,
  AttachmentActions,
  AttachmentAction
} from '@/components/ui/attachment';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription
} from '@/components/ui/empty';
import { ModalPortal } from '@/components/ui/modal-portal';
import { bridge } from '../services/bridge';

export interface DownloadsTabProps {
  audioItems: AudioItem[];
  playbackState?: PlaybackState;
  storageInfo?: StorageOverview;
  cacheLimitMb?: number;
  onChangeCacheLimitMb?: (limitMb: number) => void;
  onClearStreamingCache?: () => void;
  isDriveConnected?: boolean;
  isSyncingDrive?: boolean;
  storageQuota?: GoogleDriveStorageQuota | null;
  onConnectDrive?: () => void;
  onSyncDrive?: () => void;
  onSyncItemToDrive?: (audio: AudioItem) => void;
  onToggleOffline: (audio: AudioItem) => void;
  onDeleteAllDownloads: () => Promise<void> | void;
  onPlayAudio: (audio: AudioItem) => void;
  onNavigateToLibrary?: () => void;
}

const formatBytes = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};

export const DownloadsTab: React.FC<DownloadsTabProps> = ({
  audioItems,
  playbackState,
  storageInfo,
  cacheLimitMb = 250,
  onChangeCacheLimitMb,
  onClearStreamingCache,
  isDriveConnected = false,
  isSyncingDrive = false,
  storageQuota: externalStorageQuota,
  onConnectDrive,
  onSyncDrive,
  onSyncItemToDrive,
  onToggleOffline,
  onDeleteAllDownloads,
  onPlayAudio,
  onNavigateToLibrary
}) => {
  const [showConfirmDeleteModal, setShowConfirmDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Active Transfers from Google Drive Service
  const [transfers, setTransfers] = useState<DriveTransferItem[]>(() =>
    googleDriveService.getTransfers()
  );

  React.useEffect(() => {
    const unsub = googleDriveService.subscribeTransfers((newTransfers) => {
      setTransfers(newTransfers);
    });
    return unsub;
  }, []);

  const isConnected = isDriveConnected || googleDriveService.isConnected();
  const userProfile = googleDriveService.getUserProfile();
  const [storageQuota, setStorageQuota] = useState<GoogleDriveStorageQuota | null>(externalStorageQuota || null);

  React.useEffect(() => {
    if (externalStorageQuota) {
      setStorageQuota(externalStorageQuota);
      return;
    }
    if (googleDriveService.isConnected()) {
      googleDriveService.getStorageQuota().then((q) => {
        if (q) setStorageQuota(q);
      }).catch(() => {});
    }
  }, [externalStorageQuota]);

  // Downloaded notes (physical local storage)
  const downloadedNotes = useMemo(() => {
    return audioItems.filter((item) => Boolean(item.is_downloaded_offline));
  }, [audioItems]);

  // Total size of downloaded files
  const totalDownloadedBytes = useMemo(() => {
    return downloadedNotes.reduce((acc, curr) => acc + (curr.file_size_bytes || 0), 0);
  }, [downloadedNotes]);

  const activeTransfers = transfers.filter(
    (t) => t.state === 'uploading' || t.state === 'processing'
  );

  const handleConfirmDeleteAll = async () => {
    setIsDeleting(true);
    bridge.triggerHaptic('heavy');
    try {
      const count = downloadedNotes.length;
      await onDeleteAllDownloads();
      setShowConfirmDeleteModal(false);
      toastService.danger(
        'Offline Downloads Cleared',
        `Successfully deleted ${count} offline audio files from local storage.`
      );
    } catch (err) {
      console.error('Failed to clear downloads:', err);
      toastService.danger('Failed to Clear Downloads', 'An error occurred while removing files.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleTriggerSyncAll = () => {
    bridge.triggerHaptic('medium');
    if (!isConnected) {
      if (onConnectDrive) onConnectDrive();
      return;
    }
    if (onSyncDrive) {
      onSyncDrive();
      return;
    }
    const unsynced = audioItems.filter((a) => !a.google_drive_file_id);
    unsynced.forEach((audio) => {
      if (onSyncItemToDrive) onSyncItemToDrive(audio);
    });
  };

  return (
    <div className="space-y-4 pb-36 pt-3 px-4 max-w-md mx-auto animate-in fade-in duration-200">
      {/* 1. Samsung One UI Page Header */}
      <div className="flex items-center justify-between pt-1">
        <div>
          <h1 className="text-[26px] font-extrabold text-[var(--smriti-ink)] tracking-tight leading-tight">
            Downloads
          </h1>
          <p className="text-xs text-[var(--smriti-ink-muted)] mt-0.5 font-medium">
            Offline local storage & Google Drive sync
          </p>
        </div>

        {downloadedNotes.length > 0 && (
          <button
            onClick={() => {
              bridge.triggerHaptic('light');
              setShowConfirmDeleteModal(true);
            }}
            className="py-1.5 px-3 rounded-full bg-[var(--smriti-rose)]/10 hover:bg-[var(--smriti-rose)]/20 text-[var(--smriti-rose)] border border-[var(--smriti-rose)]/30 font-semibold text-xs flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            title="Delete all downloaded files from device local storage"
            aria-label="Delete all downloaded files"
          >
            <Trash2 size={13} />
            <span>Clear All</span>
          </button>
        )}
      </div>

      {/* 2. Google Drive Account & Sovereign Sync Card */}
      <div className="p-4 bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-9 rounded-[14px] bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[#24A1DE] flex items-center justify-center shrink-0">
              <Cloud size={19} />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)] truncate">
                {userProfile?.name || 'Sovereign Google Drive'}
              </h4>
              <p className="text-[10px] text-[var(--smriti-ink-muted)] font-mono truncate">
                {userProfile?.email || 'Zero Central Server Storage Cost'}
              </p>
            </div>
          </div>

          <div className="shrink-0">
            {isConnected ? (
              <span className="px-2.5 py-1 rounded-full bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border border-[var(--smriti-emerald)]/30 text-[10px] font-mono font-bold flex items-center gap-1">
                <CheckCircle2 size={11} /> Synced
              </span>
            ) : (
              <button
                onClick={onConnectDrive}
                className="px-3 py-1.5 rounded-full bg-[#24A1DE] hover:bg-[#1f8fca] text-white text-[11px] font-semibold shadow-xs active:scale-95 transition-all cursor-pointer"
              >
                Connect Drive
              </button>
            )}
          </div>
        </div>

        {/* Storage Quota Usage Bar */}
        {isConnected && storageQuota && (
          <div className="space-y-1 pt-1">
            <div className="flex justify-between items-center text-[10px] font-mono text-[var(--smriti-ink-muted)]">
              <span>Drive Storage</span>
              <span>
                {formatBytes(storageQuota.usedBytes)} of {formatBytes(storageQuota.totalBytes)} used
              </span>
            </div>
            <div className="w-full bg-[var(--smriti-surface-subtle)] h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-[#24A1DE] h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(3, (storageQuota.usedBytes / storageQuota.totalBytes) * 100)
                  )}%`
                }}
              />
            </div>
          </div>
        )}

        {/* Sync to Drive Action Button */}
        <div className="pt-0.5">
          <button
            onClick={handleTriggerSyncAll}
            disabled={isSyncingDrive}
            className="w-full py-2 px-3 rounded-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink)] hover:border-[var(--smriti-border-strong)] text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
            title="Sync any unsynced audio notes to personal Google Drive"
          >
            {isSyncingDrive ? (
              <RefreshCw size={13} className="text-[#24A1DE] animate-spin" />
            ) : (
              <Upload size={13} className="text-[#24A1DE]" />
            )}
            <span>{isSyncingDrive ? 'Syncing...' : 'Sync to Drive'}</span>
          </button>
        </div>
      </div>

      {/* 3. One-Click Delete All Local Downloads Banner (when files exist) */}
      <div className="p-3.5 bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[22px] shadow-2xs flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="size-8 rounded-xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink-muted)] flex items-center justify-center shrink-0">
            <HardDrive size={16} />
          </div>
          <div className="min-w-0">
            <h5 className="text-xs font-bold text-[var(--smriti-ink)] truncate">
              Local Storage
            </h5>
            <p className="text-[10px] text-[var(--smriti-ink-muted)] font-mono truncate">
              {`${downloadedNotes.length} files · ${formatBytes(totalDownloadedBytes)} on device`}
            </p>
          </div>
        </div>

        {downloadedNotes.length > 0 ? (
          <button
            onClick={() => {
              bridge.triggerHaptic('medium');
              setShowConfirmDeleteModal(true);
            }}
            className="py-1.5 px-3 rounded-full bg-[var(--smriti-rose)] text-white font-semibold text-xs flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer shrink-0"
            aria-label="Delete all downloaded files"
          >
            <Trash2 size={13} />
            <span>Delete All</span>
          </button>
        ) : (
          <span className="text-[10.5px] font-mono text-[var(--smriti-emerald)] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--smriti-emerald)]/12 border border-[var(--smriti-emerald)]/30">
            Clean (0 B)
          </span>
        )}
      </div>

      {storageInfo && (
        <CacheMonitorCard
          storageInfo={storageInfo}
          cacheLimitMb={cacheLimitMb}
          onChangeCacheLimitMb={onChangeCacheLimitMb}
          onClearStreamingCache={onClearStreamingCache}
        />
      )}

      {/* 4. Active Transfers Stream (if any) */}
      {activeTransfers.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-sky-900 flex items-center gap-1.5">
              <RefreshCw size={12} className="animate-spin text-[#24A1DE]" />
              {`Active Transfers (${activeTransfers.length})`}
            </span>
            <span className="text-[10px] font-mono text-sky-600 font-semibold">Streaming</span>
          </div>

          <div className="space-y-2">
            {activeTransfers.map((transfer) => (
              <Attachment
                key={transfer.id}
                state={transfer.state}
                size="default"
                className="shadow-xs"
              >
                <AttachmentMedia variant="icon">
                  {transfer.direction === 'upload' ? (
                    <Upload size={17} className="text-[var(--smriti-saffron)]" />
                  ) : (
                    <Download size={17} className="text-[var(--smriti-saffron)]" />
                  )}
                </AttachmentMedia>
                <AttachmentContent>
                  <AttachmentTitle>{transfer.fileName}</AttachmentTitle>
                  <AttachmentDescription>
                    {`${
                      transfer.direction === 'upload' ? 'Uploading to Drive' : 'Downloading from Drive'
                    } · ${transfer.progressPercent}% · ${
                      transfer.state === 'processing'
                        ? 'Finalizing sync...'
                        : formatBytes(transfer.fileSizeBytes)
                    }`}
                  </AttachmentDescription>
                </AttachmentContent>
                <AttachmentActions>
                  <AttachmentAction
                    aria-label={`Cancel transfer for ${transfer.fileName}`}
                    onClick={() => googleDriveService.removeTransfer(transfer.id)}
                    title="Cancel transfer"
                  >
                    <X size={14} />
                  </AttachmentAction>
                </AttachmentActions>
              </Attachment>
            ))}
          </div>
        </div>
      )}

      {/* 5. Downloaded Drive Audio Notes List (Directly from Image 2) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] font-mono">
            {`DOWNLOADED DRIVE AUDIO NOTES (${downloadedNotes.length})`}
          </span>
          <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)]">My Drive / Smriti</span>
        </div>

        {downloadedNotes.length === 0 ? (
          <Empty className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] p-6 text-center shadow-2xs">
            <EmptyHeader>
              <EmptyMedia
                variant="icon"
                className="size-10 rounded-full bg-[var(--smriti-surface-subtle)] text-[#24A1DE] mx-auto flex items-center justify-center mb-0.5"
              >
                <HardDrive size={18} />
              </EmptyMedia>
              <EmptyTitle className="text-xs font-semibold text-[var(--smriti-ink)]">
                No downloaded notes yet
              </EmptyTitle>
              <EmptyDescription className="text-[11px] text-[var(--smriti-ink-muted)] max-w-xs mx-auto">
                All notes remain safe in your Google Drive. Tap the download icon in your Subject Folders to cache notes on device for instant offline playback.
              </EmptyDescription>
            </EmptyHeader>
            {onNavigateToLibrary && (
              <div className="mt-3 flex justify-center">
                <button
                  onClick={onNavigateToLibrary}
                  className="px-3.5 py-2 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition-all shadow-xs cursor-pointer"
                >
                  <Folder size={14} />
                  <span>Explore Subject Folders</span>
                  <ArrowRight size={13} />
                </button>
              </div>
            )}
          </Empty>
        ) : (
          <div className="space-y-2">
            {downloadedNotes.map((audio) => {
              const visual = resolveSubjectVisual({
                subjectId: audio.subject_id,
                subjectName: audio.subject_name
              });
              const Icon = visual.icon;
              const isPlayingThis = Boolean(
                playbackState?.isPlaying && playbackState?.currentAudio?.id === audio.id
              );
              const shortDate = formatShortDate(audio.created_at);

              return (
                <div
                  key={audio.id}
                  className={`bg-[var(--smriti-surface)] border border-[var(--smriti-border)] hover:border-[var(--smriti-border-strong)] rounded-[22px] p-3 sm:p-3.5 flex items-center justify-between gap-3 shadow-2xs transition-all ${
                    isPlayingThis ? 'border-[var(--smriti-saffron)] ring-1 ring-[var(--smriti-saffron)]/25' : ''
                  }`}
                >
                  {/* Subject Icon Medallion */}
                  <div
                    className="size-10 rounded-[14px] flex items-center justify-center shrink-0 border border-[var(--smriti-border)]"
                    style={{ background: visual.colorHex + '20', color: visual.colorHex }}
                  >
                    <Icon size={18} strokeWidth={2.2} />
                  </div>

                  {/* Title & Metadata (Zero Text Clipping on Mobile) */}
                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs sm:text-sm font-bold text-[var(--smriti-ink)] line-clamp-2 leading-snug">
                      {audio.title}
                    </h4>
                    <div className="text-[10.5px] text-[var(--smriti-ink-muted)] font-mono mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <span>{audio.subject_name || visual.label}</span>
                      <span>•</span>
                      <span>{formatBytes(audio.file_size_bytes)}</span>
                      {shortDate && (
                        <>
                          <span>•</span>
                          <span>{shortDate}</span>
                        </>
                      )}
                      <span>•</span>
                      <span className="text-[var(--smriti-emerald)] font-semibold">Offline Ready</span>
                      <PlayCountInstrument playCount={audio.play_count || 0} variant="compact" />
                    </div>
                  </div>

                  {/* Right Actions: Checkmark, Play/Pause, and Delete Download Button */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {/* Offline ready check badge */}
                    <span
                      className="size-7 rounded-lg bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] flex items-center justify-center border border-[var(--smriti-emerald)]/30 shadow-2xs"
                      title="Stored in local storage for offline playback"
                    >
                      <CheckCircle2 size={15} />
                    </span>

                    {/* Single Play / Pause Button */}
                    <button
                      onClick={() => onPlayAudio(audio)}
                      className={`size-8 rounded-full flex items-center justify-center transition-all active:scale-90 shadow-xs cursor-pointer ${
                        isPlayingThis
                          ? 'bg-[var(--smriti-emerald)] text-white hover:opacity-90'
                          : 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] hover:opacity-90'
                      }`}
                      aria-label={isPlayingThis ? `Pause ${audio.title}` : `Play ${audio.title}`}
                      title={isPlayingThis ? 'Pause' : 'Play'}
                    >
                      {isPlayingThis ? (
                        <Pause size={13} fill="currentColor" />
                      ) : (
                        <Play size={13} fill="currentColor" className="translate-x-0.5" />
                      )}
                    </button>

                    {/* Individual Remove from Local Storage */}
                    <button
                      onClick={() => {
                        bridge.triggerHaptic('light');
                        onToggleOffline(audio);
                        toastService.downloads('Offline Download Removed', `"${audio.title}" removed from device cache.`);
                      }}
                      className="size-8 rounded-lg hover:bg-[var(--smriti-rose)]/12 text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-rose)] flex items-center justify-center transition-colors cursor-pointer"
                      title="Remove from offline storage"
                      aria-label={`Remove ${audio.title} from offline downloads`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirmation Modal Dialog for Delete All Local Downloads */}
      {showConfirmDeleteModal && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-all-title"
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-6 smriti-scrim overflow-y-auto safe-top safe-bottom animate-in fade-in duration-200"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isDeleting) {
                setShowConfirmDeleteModal(false);
              }
            }}
          >
            <div className="w-full max-w-sm bg-[var(--smriti-surface)] rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl border border-[var(--smriti-border)] my-auto max-h-[85vh] overflow-y-auto animate-in zoom-in-95 duration-200">
              <div className="flex items-center gap-3">
                <div className="size-10 rounded-2xl bg-[var(--smriti-rose)]/12 text-[var(--smriti-rose)] border border-[var(--smriti-rose)]/25 flex items-center justify-center shrink-0 shadow-2xs">
                  <AlertTriangle size={20} />
                </div>
                <div className="min-w-0">
                  <h3 id="delete-all-title" className="text-sm font-bold text-[var(--smriti-ink)] leading-snug">
                    Delete All Downloaded Files?
                  </h3>
                  <p className="text-xs text-[var(--smriti-ink-muted)] mt-0.5">
                    Free up device local storage
                  </p>
                </div>
              </div>

              <p className="text-xs text-[var(--smriti-ink-muted)] leading-relaxed bg-[var(--smriti-surface-subtle)] p-3.5 rounded-2xl border border-[var(--smriti-border)]">
                This will remove all <strong className="text-[var(--smriti-ink)]">{downloadedNotes.length} offline audio files</strong> ({formatBytes(totalDownloadedBytes)}) from your device's local storage.
                <br /><br />
                <span className="text-[var(--smriti-emerald)] font-medium">✓ Your recordings remain safely backed up in your personal Google Drive and can be re-downloaded at any time.</span>
              </p>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setShowConfirmDeleteModal(false)}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-[var(--smriti-border)] bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] hover:opacity-90 text-xs font-semibold active:scale-95 transition-all cursor-pointer"
                >
                  Keep Files
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleConfirmDeleteAll}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer disabled:opacity-60"
                >
                  {isDeleting ? (
                    <>
                      <RefreshCw size={13} className="animate-spin" />
                      <span>Deleting...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={13} />
                      <span>Delete All</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Policy-Safe Footer Ad Slot */}
      <AdSlot placement="progress_footer" className="mt-2" />
    </div>
  );
};
