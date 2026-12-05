import React, { useState } from 'react';
import {
  Trash2,
  FileSpreadsheet,
  FileJson,
  ShieldCheck,
  Sliders,
  Database,
  ChevronRight,
  Sparkles,
  User,
  Wifi,
  Signal,
  PauseCircle,
  CloudOff,
  HardDrive,
  RefreshCw
} from 'lucide-react';
import { UserSettings, StorageOverview, AudioItem, RevisionItem, DailyStudyStats } from '../types';
import { exportDataAsJSON, exportDataAsCSV } from '../services/supabase';
import { bridge } from '../services/bridge';
import { toastService } from '../services/toastService';
import { GoogleDriveStorage } from './GoogleDriveStorage';
import { googleDriveService } from '../services/googleDrive';
import { useDriveSyncPolicy } from '../hooks/useDriveSyncPolicy';
import { adService } from '../services/monetizationService';
import { useCacheMonitor } from '../hooks/useCacheMonitor';
import { ModalPortal } from './ui/modal-portal';

interface ProfileTabProps {
  userSettings: UserSettings;
  storageInfo: StorageOverview;
  audioItems: AudioItem[];
  revisionItems: RevisionItem[];
  dailyStats: DailyStudyStats[];
  isDriveConnected: boolean;
  isSyncingDrive?: boolean;
  onUpdateSettings: (settings: Partial<UserSettings>) => void;
  onConnectDrive: () => void;
  onDisconnectDrive: () => void;
  onSyncDrive?: () => void;
  onConnectWithToken?: (token: string) => Promise<void>;
  onClearCache: (emptySlate?: boolean) => Promise<void> | void;
}

export const ProfileTab: React.FC<ProfileTabProps> = ({
  userSettings,
  storageInfo,
  audioItems,
  revisionItems,
  dailyStats,
  isDriveConnected,
  isSyncingDrive = false,
  onUpdateSettings,
  onConnectDrive,
  onDisconnectDrive,
  onSyncDrive,
  onConnectWithToken,
  onClearCache
}) => {
  const {
    wifiOnly,
    networkType,
    canDetectCellular,
    setWifiOnlyMode,
    enableMobileDataForSession,
  } = useDriveSyncPolicy();

  const [showClearModal, setShowClearModal] = useState<boolean>(false);
  const [isClearing, setIsClearing] = useState<boolean>(false);

  const formatMb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);

  const handleClear = () => {
    bridge.triggerHaptic('light');
    setShowClearModal(true);
  };

  const handleSelectSyncPolicy = (targetWifiOnly: boolean) => {
    bridge.triggerHaptic('medium');
    if (targetWifiOnly === wifiOnly) return;

    if (targetWifiOnly) {
      setWifiOnlyMode(true);
      onUpdateSettings({ offline_sync_wifi_only: true });
      toastService.downloads(
        'Wi-Fi Only Sync Active',
        'Files will only sync to Google Drive on Wi-Fi to preserve mobile data.'
      );
    } else {
      if (networkType === 'cellular') {
        enableMobileDataForSession();
      } else {
        setWifiOnlyMode(false);
        toastService.downloads(
          'Wi-Fi + Mobile Data Active',
          'Files will sync to Google Drive across both Wi-Fi and mobile data.'
        );
      }
      onUpdateSettings({ offline_sync_wifi_only: false });
    }
  };

  const renderSyncCallout = () => {
    if (networkType === 'offline') {
      return (
        <div className="p-3 rounded-xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] flex items-start gap-2.5">
          <CloudOff size={16} className="text-[var(--smriti-ink-muted)] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 text-[var(--smriti-ink)]">
            <div className="text-[11.5px] font-bold leading-tight">Offline • Local Storage Active</div>
            <p className="text-[11px] text-[var(--smriti-ink-muted)] mt-1 leading-relaxed break-words">
              No internet connection detected. Changes are saved safely on this device and will auto-sync to Google Drive once reconnected.
            </p>
          </div>
        </div>
      );
    }

    if (wifiOnly) {
      if (networkType === 'cellular') {
        return (
          <div className="p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-700/50 flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <PauseCircle size={16} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 text-amber-950 dark:text-amber-100">
                <div className="text-[11.5px] font-bold leading-tight">Mobile Data Detected • Sync Paused</div>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-200/85 mt-1 leading-relaxed break-words">
                  Sync is paused to protect your cellular data plan. Files remain safely stored on this device until you connect to Wi-Fi.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                bridge.triggerHaptic('medium');
                enableMobileDataForSession();
                onUpdateSettings({ offline_sync_wifi_only: false });
              }}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold shrink-0 transition active:scale-95 shadow-2xs cursor-pointer self-start sm:self-center"
            >
              Sync on Mobile Data
            </button>
          </div>
        );
      }

      return (
        <div className="p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/90 dark:border-emerald-700/50 flex items-start gap-2.5">
          <div className="relative flex h-2 w-2 shrink-0 mt-1">
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600 dark:bg-emerald-400"></span>
          </div>
          <div className="min-w-0 flex-1 text-emerald-950 dark:text-emerald-100">
            <div className="text-[11.5px] font-bold leading-tight">Wi-Fi Connected • Auto-Sync Active</div>
            <p className="text-[11px] text-emerald-800/90 dark:text-emerald-200/85 mt-1 leading-relaxed break-words">
              Audio recordings, notes, and revisions automatically sync to Google Drive over Wi-Fi without using mobile data.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="p-3 rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200/90 dark:border-sky-700/50 flex items-start gap-2.5">
        <div className="relative flex h-2 w-2 shrink-0 mt-1">
          <span className="relative inline-flex rounded-full h-2 w-2 bg-sky-600 dark:bg-sky-400"></span>
        </div>
        <div className="min-w-0 flex-1 text-sky-950 dark:text-sky-100">
          <div className="text-[11.5px] font-bold leading-tight">Unrestricted Sync Active</div>
          <p className="text-[11px] text-sky-800/90 dark:text-sky-200/85 mt-1 leading-relaxed break-words">
            Files sync to Google Drive across all available networks, including cellular mobile data and Wi-Fi.
          </p>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-44 pt-3 px-4 max-w-md mx-auto animate-in">
      {/* Top Header: Account (Samsung One UI Viewing Area) */}
      <div className="flex items-center justify-between pt-1">
        <div>
          <h1 className="text-[26px] font-extrabold text-[var(--smriti-ink)] tracking-tight leading-tight">
            Account & Settings
          </h1>
          <p className="text-xs text-[var(--smriti-ink-muted)] mt-0.5 font-medium">
            Manage cloud sync, cache cap &amp; audio engineering
          </p>
        </div>
        <div className="size-9 rounded-2xl bg-[var(--smriti-surface)] border border-[var(--smriti-border)] flex items-center justify-center text-[var(--smriti-emerald)] shadow-2xs">
          <ShieldCheck size={18} />
        </div>
      </div>

      {/* User Profile Card */}
      <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] p-4 text-center space-y-2 shadow-2xs">
        <div
          className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto shadow-2xs overflow-hidden transition-all ${
            isDriveConnected
              ? 'ring-4 ring-[var(--smriti-emerald)]/35 bg-[var(--smriti-emerald)]/15 text-2xl font-black text-[var(--smriti-emerald)]'
              : 'ring-4 ring-[var(--smriti-border)] bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink-muted)]'
          }`}
        >
          {isDriveConnected ? (
            googleDriveService.getUserProfile()?.picture ? (
              <img
                src={googleDriveService.getUserProfile()!.picture}
                alt="Google Account Avatar"
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-xl font-bold font-mono">
                {(googleDriveService.getUserProfile()?.name || 'G')[0].toUpperCase()}
              </span>
            )
          ) : (
            <User size={26} strokeWidth={1.8} />
          )}
        </div>
        <div>
          <h2 className="text-base font-bold text-[var(--smriti-ink)] tracking-tight">
            {isDriveConnected
              ? googleDriveService.getUserProfile()?.name || 'Connected Google Account'
              : 'Local Account'}
          </h2>
          <p className="text-xs text-[var(--smriti-ink-muted)] font-mono mt-0.5">
            {isDriveConnected
              ? googleDriveService.getUserProfile()?.email || 'Google Drive Connected'
              : 'Offline Mode • Local Storage'}
          </p>
        </div>
      </div>

      {/* Google Drive Storage (Realistic Quota, Recharts Breakdown & Progress) */}
      <GoogleDriveStorage
        audioItems={audioItems}
        isDriveConnected={isDriveConnected}
        isSyncingDrive={isSyncingDrive}
        onConnectDrive={onConnectDrive}
        onDisconnectDrive={onDisconnectDrive}
        onSyncDrive={onSyncDrive}
        onConnectWithToken={onConnectWithToken}
      />

      {/* Settings List Items: Samsung One UI Inset Grouped Blocks */}
      <div className="space-y-4">
        <div className="flex items-center gap-1.5 px-1 pt-1">
          <Sliders size={13} className="text-[var(--smriti-ink-muted)]" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] font-sans">
            Storage & Preferences
          </span>
        </div>

        {/* Unified Inset Grouped Card for Storage & Preferences */}
        <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] shadow-2xs overflow-hidden divide-y divide-[var(--smriti-border)]/70">
          {/* Row 1: Audio Streaming Cache + Low-End Shield & Utilization Meter */}
          {(() => {
            const cacheMetrics = useCacheMonitor(storageInfo, userSettings.cache_limit_mb);
            return (
              <div className="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="size-9 rounded-xl bg-[var(--smriti-gold)]/15 text-[var(--smriti-gold)] border border-[var(--smriti-border)] flex items-center justify-center shrink-0">
                      <Database size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h4 className="text-xs font-bold text-[var(--smriti-ink)]">
                          Audio Streaming Cache
                        </h4>
                        {cacheMetrics.isLowEndDevice && (
                          <span className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-[var(--smriti-gold)]/15 text-[var(--smriti-gold)] border border-[var(--smriti-gold)]/30">
                            Low-RAM Shield
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--smriti-ink-muted)] font-mono mt-0.5 leading-snug">
                        {formatMb(storageInfo.cachedAudioBytes)} MB cached • {formatMb(storageInfo.explicitDownloadsBytes)} MB pinned offline
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleClear}
                    className="px-3 py-1.5 rounded-full bg-[var(--smriti-surface-subtle)] hover:bg-[var(--smriti-rose)]/15 text-[var(--smriti-ink)] hover:text-[var(--smriti-rose)] border border-[var(--smriti-border)] text-xs font-semibold flex items-center gap-1 active:scale-95 transition-all cursor-pointer shrink-0"
                    title="Clear cached audio data"
                  >
                    <Trash2 size={12} />
                    <span>Clear</span>
                  </button>
                </div>

                {/* Live Cache Pressure Progress Bar */}
                <div className="h-1.5 w-full rounded-full bg-[var(--smriti-surface-subtle)] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      cacheMetrics.isPressureHigh
                        ? 'bg-[var(--smriti-rose)]'
                        : 'bg-[var(--smriti-emerald)]'
                    }`}
                    style={{ width: `${cacheMetrics.utilizationPct}%` }}
                  />
                </div>

                {/* Cache Size Selector */}
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--smriti-border)]/60">
                  <span className="text-[11px] text-[var(--smriti-ink-muted)] flex items-center gap-1.5 font-medium shrink-0">
                    <Sliders size={12} /> Cache Limit:
                  </span>
                  <div className="flex gap-1 bg-[var(--smriti-surface-subtle)] p-0.5 rounded-xl border border-[var(--smriti-border)]">
                    {[50, 100, 250, 500].map((mb) => (
                      <button
                        key={mb}
                        type="button"
                        onClick={() => onUpdateSettings({ cache_limit_mb: mb })}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold transition-all cursor-pointer ${
                          userSettings.cache_limit_mb === mb
                            ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] shadow-2xs'
                            : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                        }`}
                      >
                        {mb}M
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Row 2: Self-Aware Wi-Fi / Mobile Data Sync Policy */}
          <div className="p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="size-9 rounded-xl bg-[var(--smriti-saffron)]/15 text-[var(--smriti-saffron)] border border-[var(--smriti-border)] flex items-center justify-center shrink-0">
                  <Sparkles size={17} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h4 className="text-xs font-bold text-[var(--smriti-ink)]">
                      Cloud Sync Network Policy
                    </h4>
                    <span
                      className={`text-[9.5px] font-mono font-bold px-1.5 py-0.2 rounded-md ${
                        wifiOnly
                          ? 'bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border border-[var(--smriti-emerald)]/30'
                          : 'bg-sky-500/12 text-sky-600 border border-sky-500/30'
                      }`}
                    >
                      {wifiOnly ? 'WI-FI ONLY' : 'WI-FI + DATA'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--smriti-ink-muted)] mt-0.5 leading-snug">
                    Prevent unexpected mobile data consumption for audio sync
                  </p>
                </div>
              </div>

              {/* 2-Option Sliding Segmented Control */}
              <div className="w-full sm:w-auto grid grid-cols-2 sm:flex bg-[var(--smriti-surface-subtle)] p-1 rounded-xl items-center gap-1 border border-[var(--smriti-border)] shrink-0">
                <button
                  type="button"
                  onClick={() => handleSelectSyncPolicy(true)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    wifiOnly
                      ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-bold shadow-2xs border border-[var(--smriti-border)]'
                      : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] border border-transparent'
                  }`}
                >
                  <Wifi size={13} className={wifiOnly ? 'text-[var(--smriti-emerald)]' : 'text-[var(--smriti-ink-muted)]'} />
                  <span>Wi-Fi Only</span>
                  {canDetectCellular && (
                    <span className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-[var(--smriti-emerald)]/15 text-[var(--smriti-emerald)]">
                      Smart Auto
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectSyncPolicy(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    !wifiOnly
                      ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] font-bold shadow-2xs border border-[var(--smriti-border)]'
                      : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] border border-transparent'
                  }`}
                >
                  <Signal size={13} className={!wifiOnly ? 'text-sky-500' : 'text-[var(--smriti-ink-muted)]'} />
                  <span>Wi-Fi + Data</span>
                </button>
              </div>
            </div>

            {/* Dynamic Zero-Truncation Wrapped Status Callout */}
            {renderSyncCallout()}

            {/* Home Page Mobile Data Meter Visibility Toggle */}
            <div className="flex items-center justify-between pt-2 border-t border-[var(--smriti-border)]/60 gap-3">
              <div className="min-w-0">
                <div className="text-[11.5px] font-bold text-[var(--smriti-ink)]">
                  Show Mobile Data Meter on Home
                </div>
                <div className="text-[10.5px] text-[var(--smriti-ink-muted)]">
                  Live cellular vs Wi-Fi &amp; cache savings card on Library home
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={userSettings.show_mobile_data_meter !== false}
                onClick={() =>
                  onUpdateSettings({
                    show_mobile_data_meter: !(userSettings.show_mobile_data_meter !== false),
                  })
                }
                className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer shrink-0 ${
                  userSettings.show_mobile_data_meter !== false
                    ? 'bg-[var(--smriti-emerald)]/15 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/35'
                    : 'bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink-muted)] border-[var(--smriti-border)]'
                }`}
              >
                {userSettings.show_mobile_data_meter !== false ? 'Shown' : 'Hidden'}
              </button>
            </div>
          </div>

          {/* Row 3: Elevated Theme Preference (Warm Parchment vs Dark Sanctum) */}
          <div className="p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)]">Reading &amp; Player Theme</h4>
              <p className="text-[11px] text-[var(--smriti-ink-muted)] mt-0.5 leading-snug">
                Warm Vedic Parchment daylight or Dark Sanctum night study
              </p>
            </div>
            <div className="flex bg-[var(--smriti-surface-subtle)] p-1 rounded-xl border border-[var(--smriti-border)] shrink-0">
              {(['light', 'dark'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onUpdateSettings({ theme_mode: mode })}
                  className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition-micro cursor-pointer ${
                    (userSettings.theme_mode === mode || (mode === 'light' && userSettings.theme_mode === 'system'))
                      ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] shadow-2xs border border-[var(--smriti-border)]'
                      : 'text-[var(--smriti-ink-muted)]'
                  }`}
                >
                  {mode === 'light' ? 'Parchment' : 'Sanctum'}
                </button>
              ))}
            </div>
          </div>

          {/* Row 4: Focus Pass & Ad Monetization Readiness */}
          <div className="p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4 className="text-xs font-bold text-[var(--smriti-ink)]">Study Focus Pass</h4>
                <span className="text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded-md bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink-muted)]">
                  {adService.isAdFreeFocusPassActive()
                    ? 'AD-FREE ACTIVE'
                    : adService.isWebAdSenseConfigured('player_cover') || bridge.isNativeAdsConfigured()
                    ? 'AD NETWORK LINKED'
                    : 'AD SLOT READY'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--smriti-ink-muted)] mt-0.5 leading-snug">
                Optional 24-hour ad-free Focus Pass; automatically activates once AdMob/AdSense unit IDs are linked.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await adService.requestRewardedFocusPass();
                if (res.granted) {
                  toastService.progress('Focus Pass Unlocked', '24-hour ad-free study mode is now active.');
                } else {
                  toastService.neutral('Ad Pre-Arrangement Ready', res.reason || 'Link your AdMob/AdSense unit IDs to enable rewarded unlocks.');
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-[var(--smriti-surface-subtle)] hover:border-[var(--smriti-border-strong)] border border-[var(--smriti-border)] text-[var(--smriti-ink)] text-[11px] font-semibold shrink-0 active:scale-95 transition-micro cursor-pointer"
            >
              {adService.isAdFreeFocusPassActive() ? 'Active' : 'Unlock'}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 px-1 pt-2">
          <Database size={13} className="text-[var(--smriti-ink-muted)]" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] font-sans">
            Export & Backup
          </span>
        </div>

        {/* Grouped Export Card */}
        <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] shadow-2xs overflow-hidden divide-y divide-[var(--smriti-border)]/70">
          {/* Export JSON */}
          <div
            onClick={() => {
              exportDataAsJSON({ audioItems, revisions: revisionItems, dailyStats, settings: userSettings });
              toastService.drive('Data Export Completed', 'Library catalog and revisions saved as JSON.');
            }}
            className="p-3.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--smriti-surface-subtle)]/70 active:bg-[var(--smriti-surface-subtle)] transition-all group"
          >
            <div className="flex items-center gap-3">
              <div className="size-9 rounded-xl bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border border-[var(--smriti-border)] flex items-center justify-center shrink-0">
                <FileJson size={17} />
              </div>
              <div>
                <h4 className="text-xs font-bold text-[var(--smriti-ink)] group-hover:text-[var(--smriti-emerald)] transition-colors">
                  Export Study Catalog (JSON)
                </h4>
                <p className="text-[11px] text-[var(--smriti-ink-muted)] mt-0.5">
                  Complete database backup with audio metadata
                </p>
              </div>
            </div>
            <ChevronRight size={16} className="text-[var(--smriti-ink-muted)] group-hover:translate-x-0.5 transition-transform" />
          </div>

          {/* Export CSV */}
          <div
            onClick={() => {
              exportDataAsCSV(dailyStats);
              toastService.drive('Study Stats Exported', 'Daily recall records downloaded as CSV.');
            }}
            className="p-3.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--smriti-surface-subtle)]/70 active:bg-[var(--smriti-surface-subtle)] transition-all group"
          >
            <div className="flex items-center gap-3">
              <div className="size-9 rounded-xl bg-sky-500/12 text-sky-500 border border-[var(--smriti-border)] flex items-center justify-center shrink-0">
                <FileSpreadsheet size={17} />
              </div>
              <div>
                <h4 className="text-xs font-bold text-[var(--smriti-ink)] group-hover:text-sky-500 transition-colors">
                  Export Study Logs (CSV)
                </h4>
                <p className="text-[11px] text-[var(--smriti-ink-muted)] mt-0.5">
                  Compatible with Excel, Numbers, and Sheets
                </p>
              </div>
            </div>
            <ChevronRight size={16} className="text-[var(--smriti-ink-muted)] group-hover:translate-x-0.5 transition-transform" />
          </div>
        </div>
      </div>

      {/* App Version Info with Safe Area Margin */}
      <div className="text-center text-[11px] text-[var(--smriti-ink-muted)] font-mono space-y-1 pt-6 pb-6">
        <p className="font-semibold text-[var(--smriti-ink)]">SMRITI Platform v2.0.0 (Production)</p>
        <p>Runtime: {bridge.isNativeApp() ? 'Native Android Hybrid Client' : 'Cloudflare Edge PWA'}</p>
        <p className="text-[10px]">Zero Audio Server Hosting • End-to-End Sovereign</p>
      </div>

      {/* Clear Cache & Empty Slate Confirmation Modal */}
      {showClearModal && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-cache-dialog-title"
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-6 smriti-scrim overflow-y-auto safe-top safe-bottom animate-in fade-in duration-200"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isClearing) {
                setShowClearModal(false);
              }
            }}
          >
            <div className="w-full max-w-sm bg-[var(--smriti-surface)] rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl border border-[var(--smriti-border)] my-auto max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-200">
              <div className="flex items-center gap-3">
                <div className="size-11 rounded-2xl bg-[var(--smriti-rose)]/12 text-[var(--smriti-rose)] border border-[var(--smriti-rose)]/25 flex items-center justify-center shrink-0 shadow-2xs">
                  <Trash2 size={20} />
                </div>
                <div className="min-w-0">
                  <h3 id="clear-cache-dialog-title" className="text-sm font-bold text-[var(--smriti-ink)] leading-snug">
                    Clear Storage & Cache
                  </h3>
                  <p className="text-xs text-[var(--smriti-ink-muted)] mt-0.5">
                    Safe device cleanup & reset
                  </p>
                </div>
              </div>

              {/* Live Storage Breakdown Card */}
              <div className="p-3.5 bg-[var(--smriti-surface-subtle)] rounded-2xl border border-[var(--smriti-border)] space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--smriti-ink-muted)]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Database size={13} className="text-[var(--smriti-gold)]" /> Streaming Audio Cache:
                  </span>
                  <span className="font-mono font-bold text-[var(--smriti-ink)]">
                    {formatMb(storageInfo.cachedAudioBytes)} MB
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-[var(--smriti-ink-muted)]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <HardDrive size={13} className="text-indigo-500" /> Offline Downloaded Lessons:
                  </span>
                  <span className="font-mono font-bold text-[var(--smriti-ink)]">
                    {formatMb(storageInfo.explicitDownloadsBytes)} MB
                  </span>
                </div>
                <div className="pt-2 border-t border-[var(--smriti-border)] flex items-center justify-between text-xs font-bold text-[var(--smriti-ink)]">
                  <span>Total Cache To Free:</span>
                  <span className="font-mono text-[var(--smriti-rose)]">
                    {formatMb(storageInfo.cachedAudioBytes + storageInfo.explicitDownloadsBytes)} MB
                  </span>
                </div>
              </div>

              {isDriveConnected ? (
                <div className="text-[11px] text-emerald-800 dark:text-emerald-200 bg-emerald-50/80 dark:bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-200/60 dark:border-emerald-700/50 leading-relaxed">
                  ✓ <strong>Google Drive Cloud Safe:</strong> All your audio files and revisions in your personal Google Drive are unaffected and can be re-synced anytime.
                </div>
              ) : (
                <div className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50/80 dark:bg-amber-950/40 p-2.5 rounded-xl border border-amber-200/60 dark:border-amber-700/50 leading-relaxed">
                  Notice: Resetting to an empty slate purges local offline notes and audio from this device.
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2 pt-1">
                {/* Action 1: Reset to Empty Slate */}
                <button
                  type="button"
                  disabled={isClearing}
                  onClick={async () => {
                    setIsClearing(true);
                    try {
                      await onClearCache(true);
                      setShowClearModal(false);
                    } catch (err) {
                      console.error('Failed to clear all cache:', err);
                    } finally {
                      setIsClearing(false);
                    }
                  }}
                  className="w-full py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-60"
                >
                  {isClearing ? (
                    <>
                      <RefreshCw size={13} className="animate-spin" />
                      <span>Clearing All Data...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={13} />
                      <span>Clear All & Empty Slate</span>
                    </>
                  )}
                </button>

                {/* Action 2: Clear Streaming Cache Only */}
                <button
                  type="button"
                  disabled={isClearing}
                  onClick={async () => {
                    setIsClearing(true);
                    try {
                      await onClearCache(false);
                      setShowClearModal(false);
                    } catch (err) {
                      console.error('Failed to clear streaming cache:', err);
                    } finally {
                      setIsClearing(false);
                    }
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-[var(--smriti-surface-subtle)] hover:bg-[var(--smriti-border)]/50 active:scale-[0.98] text-[var(--smriti-ink)] border border-[var(--smriti-border)] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                >
                  <Database size={13} className="text-[var(--smriti-ink-muted)]" />
                  <span>Clear Streaming Cache Only</span>
                </button>

                {/* Action 3: Cancel */}
                <button
                  type="button"
                  disabled={isClearing}
                  onClick={() => setShowClearModal(false)}
                  className="w-full py-1.5 text-center text-xs text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] font-medium cursor-pointer transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
