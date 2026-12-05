import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import { TabType, Navigation } from './components/Navigation';
import { MiniPlayer } from './components/MiniPlayer';
import { LibraryTab } from './components/LibraryTab';

const FullScreenPlayer = lazy(() =>
  import('./components/FullScreenPlayer').then((m) => ({ default: m.FullScreenPlayer }))
);
const DownloadsTab = lazy(() =>
  import('./components/DownloadsTab').then((m) => ({ default: m.DownloadsTab }))
);
const ProgressTab = lazy(() =>
  import('./components/ProgressTab').then((m) => ({ default: m.ProgressTab }))
);
const RecordTab = lazy(() =>
  import('./components/RecordTab').then((m) => ({ default: m.RecordTab }))
);
const ProfileTab = lazy(() =>
  import('./components/ProfileTab').then((m) => ({ default: m.ProfileTab }))
);

import {
  AudioItem,
  Subject,
  RevisionItem,
  DailyStudyStats,
  UserSettings,
  PlaybackState,
  StorageOverview,
  UploadProgressState
} from './types';
import { ShieldAlert } from 'lucide-react';
import {
  DEFAULT_SUBJECTS,
  checkStudentStatus,
  getSettingsStorageKey,
  loadUserSettings,
  saveUserSettings,
  recordVerifiedListenInSupabase,
  isSupabaseConfigured,
  supabase,
  storeDriveRefreshTokenInVault,
  pullWorkspaceDeltaFromSupabase,
  pushWorkspaceDeltaToSupabase,
  getSupabaseSyncStatus,
  clearSupabaseSyncCursor,
  signInWithGooglePKCE,
  signOutSupabase
} from './services/supabase';
import {
  mergeAudioItemLists,
  mergeSubjectsList,
  mergeDailyStats,
  mergeRevisionItems
} from './utils/syncMerge';
import { bridge } from './services/bridge';
import { verifiedPlayTracker } from './services/learningEngine';
import { playCountService } from './services/playCountService';
import { dataUsageService } from './services/dataUsageService';
import { syncOutbox } from './services/syncOutbox';
import { adService } from './services/monetizationService';
import { getPlayCountTheme } from './utils/playCountColor';
import { googleDriveService } from './services/googleDrive';
import { audioStorage } from './services/audioStorage';
import { networkService } from './services/networkService';
import { BackgroundSyncBanner, ActiveSyncTask } from './components/BackgroundSyncBanner';
import { SyncToastState } from './components/SyncStatusToast';
import { ToastContainer } from './components/ui/ToastContainer';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { LibraryHydrationSkeleton } from './components/ui/SkeletonLoaders';
import { toastService, ToastSection } from './services/toastService';
import { AuthScreen } from './components/AuthScreen';

// --- Legacy Guest Mode Key Cleanup ---
const LEGACY_GUEST_KEYS = [
  'smriti_guest_mode',
  'smriti_guest_subjects',
  'smriti_guest_audio_items',
  'smriti_guest_revisions',
  'smriti_guest_daily_stats',
];

const purgeLegacyGuestKeys = () => {
  if (typeof localStorage === 'undefined') return;
  for (const key of LEGACY_GUEST_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  }
};

const generateEntityUuid = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const loadUserSubjects = (): Subject[] => {
  if (typeof window === 'undefined') return DEFAULT_SUBJECTS;
  const saved = localStorage.getItem('smriti_subjects');
  if (!saved) return DEFAULT_SUBJECTS;
  try {
    const parsed: Subject[] = JSON.parse(saved);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const map = new Map<string, Subject>();
      for (const s of parsed) {
        if (!s || !s.name) continue;
        const norm = s.name.trim().toLowerCase();
        if (!map.has(norm)) {
          map.set(norm, {
            ...s,
            icon_name:
              s.icon_name === 'Atom' ||
              s.icon_name === 'FlaskConical' ||
              s.icon_name === 'Dna' ||
              s.icon_name === 'Binary' ||
              s.icon_name === 'Folder'
                ? 'BookOpen'
                : (s.icon_name || 'BookOpen'),
          });
        }
      }
      return Array.from(map.values());
    }
    return DEFAULT_SUBJECTS;
  } catch {
    return DEFAULT_SUBJECTS;
  }
};

const loadUserAudioItems = (): AudioItem[] => {
  if (typeof window === 'undefined') return [];
  if (!googleDriveService.isConnected()) return [];
  const saved = localStorage.getItem('smriti_audio_items');
  if (!saved) return [];
  try {
    const parsed: AudioItem[] = JSON.parse(saved);
    const demoIds = new Set(['aud-1', 'aud-2', 'aud-3', 'aud-4']);
    return parsed
      .filter(item => !demoIds.has(item.id))
      .map(item => playCountService.mergeAudioItem(item));
  } catch {
    return [];
  }
};

const persistSubjects = (subs: Subject[]) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('smriti_subjects', JSON.stringify(subs));
  } catch (e) {
    console.warn('Failed to save subjects to storage', e);
  }
};

const persistAudioItems = (items: AudioItem[]) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('smriti_audio_items', JSON.stringify(items));
  } catch (e) {
    console.warn('Failed to save audio items to storage', e);
  }
};

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<TabType>('library');
  const [profileFocusState, setProfileFocusState] = useState<{ section: 'data-meter' | null; key: number }>({
    section: null,
    key: 0,
  });

  // Remove any leftover legacy Guest Mode state on boot
  useEffect(() => {
    purgeLegacyGuestKeys();
  }, []);

  const [audioItems, setAudioItems] = useState<AudioItem[]>(() => {
    if (googleDriveService.isConnected()) {
      return loadUserAudioItems();
    }
    return [];
  });

  const [subjects, setSubjects] = useState<Subject[]>(() => {
    if (googleDriveService.isConnected()) {
      return loadUserSubjects();
    }
    return DEFAULT_SUBJECTS;
  });

  const [revisionItems, setRevisionItems] = useState<RevisionItem[]>(() => {
    if (typeof window === 'undefined' || !googleDriveService.isConnected()) return [];
    const saved = localStorage.getItem('smriti_revisions');
    if (!saved) return [];
    try {
      const parsed: RevisionItem[] = JSON.parse(saved);
      const demoRevIds = new Set(['rev-1', 'rev-2', 'rev-3']);
      return parsed.filter(item => !demoRevIds.has(item.id));
    } catch {
      return [];
    }
  });

  const [dailyStats, setDailyStats] = useState<DailyStudyStats[]>(() => {
    if (typeof window === 'undefined' || !googleDriveService.isConnected()) return [];
    const saved = localStorage.getItem('smriti_daily_stats');
    if (!saved) return [];
    try {
      const parsed: DailyStudyStats[] = JSON.parse(saved);
      const demoDates = new Set(['2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11']);
      return parsed.filter(stat => !demoDates.has(stat.study_date));
    } catch {
      return [];
    }
  });

  const [userSettings, setUserSettings] = useState<UserSettings>(() =>
    loadUserSettings(
      typeof localStorage !== 'undefined' ? localStorage.getItem('smriti_active_uid') : 'local'
    )
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isDark = userSettings.theme_mode === 'dark';
    document.documentElement.classList.toggle('theme-dark-sanctum', isDark);
    try {
      localStorage.setItem('smriti_theme_schema_v2', '1');
      localStorage.setItem('smriti_theme_mode', isDark ? 'dark' : 'light');
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', isDark ? '#121016' : '#FFFFFF');
    } catch {}
  }, [userSettings.theme_mode]);

  // Auto-tune local cache limit on initial app mount by analyzing device hardware capacity
  useEffect(() => {
    const activeUid =
      googleDriveService.getUserProfile()?.email || localStorage.getItem('smriti_active_uid') || 'local';
    audioStorage.estimateDeviceCapacity().then(estimate => {
      if (estimate?.optimalCacheLimitMB) {
        setUserSettings(prev => {
          const scopedKey = getSettingsStorageKey(activeUid);
          if (!localStorage.getItem(scopedKey) && !localStorage.getItem('smriti_settings')) {
            const updated: UserSettings = { ...prev, cache_limit_mb: estimate.optimalCacheLimitMB || 250 };
            saveUserSettings(updated, activeUid);
            bridge.setCacheLimitMb(updated.cache_limit_mb);
            return updated;
          }
          bridge.setCacheLimitMb(prev.cache_limit_mb);
          return prev;
        });
      }
    }).catch(err => {
      console.warn('[App] Device cache capacity estimate note:', err);
    });
  }, []);

  const [storageInfo, setStorageInfo] = useState<StorageOverview>(() => bridge.getStorageInfo());

  // Synchronize dynamic device storage metrics on mount and when navigating tabs
  useEffect(() => {
    bridge.getStorageInfoAsync().then(info => {
      setStorageInfo(info);
    }).catch(() => {});
  }, [currentTab]);
  const [isDriveConnected, setIsDriveConnected] = useState<boolean>(() => googleDriveService.isConnected());

  // Sync user isolation across playCountService, dataUsageService, adService, and scoped settings
  useEffect(() => {
    const uid = googleDriveService.getUserProfile()?.email || 'local';
    playCountService.setUserId(uid);
    adService.setUserId(uid);
    dataUsageService.setUserId(uid);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('smriti_active_uid', uid);
      } catch {}
    }
    const scoped = loadUserSettings(uid);
    setUserSettings(scoped);
    bridge.setCacheLimitMb(scoped.cache_limit_mb);
    bridge.setAudioEffects(scoped.audio_effects);
  }, [isDriveConnected]);
  const [isSyncingDrive, setIsSyncingDrive] = useState<boolean>(false);
  const [isUserBlocked, setIsUserBlocked] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('smriti_blocked_user') === 'true';
    }
    return false;
  });
  const [blockedReason, setBlockedReason] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('smriti_blocked_reason') || 'Your student account has been suspended by the administrator.';
    }
    return 'Your student account has been suspended by the administrator.';
  });

  // Check remote account status on startup if connected to Google
  useEffect(() => {
    if (isDriveConnected) {
      checkStudentStatus()
        .then((status) => {
          if (status.isBlocked) {
            setIsUserBlocked(true);
            setBlockedReason(status.blockedReason || 'Your student account has been suspended by the administrator.');
          }
        })
        .catch(() => {});
    }
  }, [isDriveConnected]);

  // Background non-blocking sync tasks & unified cross-device sync telemetry
  const [activeSyncTasks, setActiveSyncTasks] = useState<ActiveSyncTask[]>([]);
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'waiting_for_wifi' | 'offline' | 'error' | 'disconnected'>('idle');
  const [pendingOutboxCount, setPendingOutboxCount] = useState<number>(0);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [lastCloudSyncError, setLastCloudSyncError] = useState<string | null>(null);

  const audioItemsRef = useRef(audioItems);
  audioItemsRef.current = audioItems;
  const subjectsRef = useRef(subjects);
  subjectsRef.current = subjects;
  const dailyStatsRef = useRef(dailyStats);
  dailyStatsRef.current = dailyStats;
  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const lastAutoSyncAtRef = useRef<number>(0);
  const outboxFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const driveCatalogSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getActiveSyncUid = useCallback((): string => {
    const email = googleDriveService.getUserProfile()?.email;
    if (email) return email;
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('smriti_active_uid');
      if (saved) return saved;
    }
    return 'local';
  }, []);

  useEffect(() => {
    const refreshPending = () => {
      syncOutbox
        .getPendingCount(getActiveSyncUid())
        .then(setPendingOutboxCount)
        .catch(() => {});
    };
    refreshPending();
    return syncOutbox.subscribe(refreshPending);
  }, [getActiveSyncUid, isDriveConnected]);

  const scheduleDriveCatalogSave = useCallback(
    (delayMs = 1200) => {
      if (!googleDriveService.isConnected()) return;
      if (driveCatalogSaveTimerRef.current) {
        clearTimeout(driveCatalogSaveTimerRef.current);
      }
      driveCatalogSaveTimerRef.current = setTimeout(() => {
        driveCatalogSaveTimerRef.current = null;
        if (!googleDriveService.isConnected()) return;
        const perm = networkService.canSync(userSettings.offline_sync_wifi_only);
        if (!perm.allowed) return;
        googleDriveService
          .saveCatalog({
            subjects: subjectsRef.current,
            audioItems: audioItemsRef.current,
          })
          .catch(() => {});
      }, delayMs);
    },
    [userSettings.offline_sync_wifi_only]
  );

  const flushOutboxToSupabase = useCallback(async (): Promise<{
    flushed: number;
    failed: number;
    remaining: number;
    authRequired?: boolean;
    error?: string;
  }> => {
    if (!networkService.isOnline() || !isSupabaseConfigured) {
      return { flushed: 0, failed: 0, remaining: pendingOutboxCount };
    }
    const status = await getSupabaseSyncStatus();
    if (status !== 'active') {
      return {
        flushed: 0,
        failed: 0,
        remaining: pendingOutboxCount,
        authRequired: status === 'auth_required',
      };
    }

    const activeUid = getActiveSyncUid();
    await syncOutbox.adoptLocalMutations(activeUid);

    let batchErrorMessage: string | undefined;
    const res = await syncOutbox.flushBatch(activeUid, async (items) => {
      const playbackEvents = items.filter((i) => i.type === 'PLAYBACK_EVENT');
      const deltaItems = items.filter((i) => i.type !== 'PLAYBACK_EVENT');

      // 1. Process idempotent playback events (preserves exact play counts + daily rollups)
      for (const evt of playbackEvents) {
        const syncRes = await recordVerifiedListenInSupabase({
          eventId: evt.payload.eventId,
          audio: evt.payload.audio,
          actualSeconds: evt.payload.actualSeconds,
          completionPct: 100,
          isCompleted: true,
          speed: evt.payload.speed,
          startTs: evt.payload.endTs,
          endTs: evt.payload.endTs,
        });
        if (!syncRes.synced) {
          batchErrorMessage = syncRes.authRequired
            ? 'Supabase session missing'
            : 'Failed syncing playback event';
          throw new Error(batchErrorMessage);
        }
        if (typeof syncRes.playCount === 'number') {
          playCountService.hydrateServerCounts([
            {
              id: evt.payload.audio.id,
              google_drive_file_id: evt.payload.audio.google_drive_file_id,
              play_count: syncRes.playCount,
              last_listened_at: evt.payload.endTs,
            },
          ]);
        }
      }

      // 2. Coalesce remaining catalog/subject/favorite/bookmark/revision/settings/stats updates into 1 batched RPC
      if (deltaItems.length > 0) {
        const subjectMap = new Map<string, any>();
        const audioMap = new Map<string, any>();
        const deletedAudioIds = new Set<string>();
        const deletedDriveIds = new Set<string>();
        const deletedSubjectIds = new Set<string>();
        const revisionMap = new Map<string, any>();
        const dailyStatsMap = new Map<string, DailyStudyStats>();
        let latestSettings: UserSettings | null = null;

        for (const item of deltaItems) {
          const p = item.payload || {};
          if (item.type === 'UPSERT_SUBJECT' && p.name) {
            subjectMap.set(p.name.trim().toLowerCase(), p);
          } else if (item.type === 'DELETE_SUBJECT') {
            if (p.id) deletedSubjectIds.add(p.id);
          } else if (item.type === 'DELETE_ITEM') {
            if (p.id) deletedAudioIds.add(p.id);
            if (p.google_drive_file_id) deletedDriveIds.add(p.google_drive_file_id);
          } else if (
            item.type === 'SYNC_CATALOG' ||
            item.type === 'TOGGLE_FAVORITE' ||
            item.type === 'BOOKMARKS_UPDATE' ||
            item.type === 'RENAME_ITEM' ||
            item.type === 'MOVE_ITEM'
          ) {
            const { dailyStat, ...audioFields } = p;
            const key = audioFields.google_drive_file_id || audioFields.id || item.entityKey;
            if (key) {
              audioMap.set(key, { ...(audioMap.get(key) || {}), ...audioFields });
            }
            if (dailyStat && dailyStat.study_date) {
              dailyStatsMap.set(dailyStat.study_date, dailyStat);
            }
          } else if (item.type === 'UPSERT_REVISION' && p.id) {
            revisionMap.set(p.id, p);
          } else if (item.type === 'SETTINGS_UPDATE' && p) {
            latestSettings = p;
          }
        }

        const pushRes = await pushWorkspaceDeltaToSupabase({
          subjects: Array.from(subjectMap.values()),
          audioUpserts: Array.from(audioMap.values()),
          deletedAudioIds: Array.from(deletedAudioIds),
          deletedDriveIds: Array.from(deletedDriveIds),
          deletedSubjectIds: Array.from(deletedSubjectIds),
          revisions: Array.from(revisionMap.values()),
          settings: latestSettings,
          dailyStats: Array.from(dailyStatsMap.values()),
        });
        if (!pushRes.ok) {
          batchErrorMessage = pushRes.skippedAuth
            ? 'Supabase session missing'
            : pushRes.error || 'Failed pushing workspace delta';
          throw new Error(batchErrorMessage);
        }
      }
    });

    if (res.failed > 0) {
      setLastCloudSyncError(batchErrorMessage || 'Cloud mutation failed and will retry');
    } else if (res.processed > 0) {
      setLastCloudSyncError(null);
      setLastCloudSyncAt(new Date().toISOString());
    }

    return {
      flushed: res.processed,
      failed: res.failed,
      remaining: res.remaining,
      error: res.failed > 0 ? batchErrorMessage || 'Outbox flush failed' : undefined,
    };
  }, [getActiveSyncUid, pendingOutboxCount]);

  const scheduleOutboxFlush = useCallback(
    (delayMs = 1500) => {
      if (outboxFlushTimerRef.current) {
        clearTimeout(outboxFlushTimerRef.current);
      }
      outboxFlushTimerRef.current = setTimeout(() => {
        outboxFlushTimerRef.current = null;
        flushOutboxToSupabase().catch(() => {});
      }, delayMs);
    },
    [flushOutboxToSupabase]
  );

  const enqueueAndSync = useCallback(
    (params: {
      id?: string;
      type:
        | 'PLAYBACK_EVENT'
        | 'RENAME_ITEM'
        | 'MOVE_ITEM'
        | 'DELETE_ITEM'
        | 'UPSERT_REVISION'
        | 'SYNC_CATALOG'
        | 'TOGGLE_FAVORITE'
        | 'BOOKMARKS_UPDATE'
        | 'SETTINGS_UPDATE'
        | 'UPSERT_SUBJECT'
        | 'DELETE_SUBJECT';
      entityKey?: string;
      payload: any;
      immediate?: boolean;
    }) => {
      const uid = getActiveSyncUid();
      syncOutbox
        .enqueue({
          id: params.id,
          type: params.type,
          entityKey: params.entityKey,
          expectedUserId: uid,
          payload: params.payload,
        })
        .then(() => {
          if (params.immediate && networkService.isOnline()) {
            flushOutboxToSupabase().catch(() => {});
          } else {
            scheduleOutboxFlush(1500);
          }
        })
        .catch(() => {});
    },
    [flushOutboxToSupabase, getActiveSyncUid, scheduleOutboxFlush]
  );

  const applyWorkspaceHydration = useCallback(
    async (options?: { forceFull?: boolean }): Promise<{
      ok: boolean;
      hasChanges: boolean;
      authRequired?: boolean;
      error?: string;
    }> => {
      try {
        const pull = await pullWorkspaceDeltaFromSupabase({ forceFull: options?.forceFull });
        if (pull.authRequired) {
          return { ok: false, hasChanges: false, authRequired: true };
        }
        if (!pull.ok) {
          setLastCloudSyncError(pull.error || 'Supabase workspace sync error');
          return { ok: false, hasChanges: false, error: pull.error };
        }
        setLastCloudSyncError(null);
        setLastCloudSyncAt(new Date().toISOString());

        const ws = pull.workspace;
        if (!ws) {
          return { ok: true, hasChanges: pull.hasChanges };
        }

        if (ws.profile?.is_blocked) {
          setIsUserBlocked(true);
          setBlockedReason(
            ws.profile.blocked_reason || 'Your student account has been suspended by the administrator.'
          );
        }

        if (ws.subjects.length > 0) {
          setSubjects((prev) => {
            const nextSubs = mergeSubjectsList(prev, ws.subjects);
            persistSubjects(nextSubs);
            return nextSubs;
          });
        }

        if (ws.audioItems.length > 0) {
          playCountService.hydrateServerCounts(ws.audioItems);
          setAudioItems((prev) => {
            const nextAudios = mergeAudioItemLists(prev, ws.audioItems, {
              isTombstoned: (item) => googleDriveService.isTombstoned(item),
              preferIncomingMetadata: true,
            });
            persistAudioItems(nextAudios);
            return nextAudios;
          });
          if (googleDriveService.isConnected()) {
            scheduleDriveCatalogSave(1500);
          }
        }

        if (ws.dailyStats.length > 0) {
          setDailyStats((prev) => mergeDailyStats(prev, ws.dailyStats));
        }

        if (ws.revisionItems.length > 0) {
          setRevisionItems((prev) => mergeRevisionItems(prev, ws.revisionItems));
        }

        if (ws.settings) {
          setUserSettings((prev) => {
            const mergedSettings: UserSettings = {
              ...prev,
              ...ws.settings,
              theme_mode:
                ws.settings?.theme_mode === 'dark'
                  ? 'dark'
                  : ws.settings?.theme_mode === 'light'
                  ? 'light'
                  : prev.theme_mode,
              audio_effects: ws.settings?.audio_effects
                ? { ...prev.audio_effects, ...ws.settings.audio_effects }
                : prev.audio_effects,
            };
            saveUserSettings(mergedSettings, getActiveSyncUid());
            return mergedSettings;
          });
        }

        return { ok: true, hasChanges: pull.hasChanges };
      } catch (err: any) {
        const msg = err?.message || 'Workspace hydration failed';
        console.warn('[App] Workspace hydration note:', err);
        setLastCloudSyncError(msg);
        return { ok: false, hasChanges: false, error: msg };
      }
    },
    [getActiveSyncUid, scheduleDriveCatalogSave]
  );

  const pushCatalogSnapshotToSupabase = useCallback(
    async (subjectsSnapshot: Subject[], audioSnapshot: AudioItem[], statsSnapshot: DailyStudyStats[]) => {
      if (!networkService.isOnline() || !isSupabaseConfigured) {
        return { ok: false, skippedAuth: false, error: 'Offline or unconfigured' };
      }
      const supaStatus = await getSupabaseSyncStatus();
      if (supaStatus !== 'active') {
        return { ok: false, skippedAuth: true };
      }
      const audioUpserts = audioSnapshot
        .filter((a) => !googleDriveService.isTombstoned(a))
        .map((a) => ({
          id: a.id,
          title: a.title,
          subject_name: a.subject_name,
          duration_seconds: a.duration_seconds,
          source_type: a.source_type,
          file_format: a.file_format,
          google_drive_file_id: a.google_drive_file_id,
          file_size_bytes: a.file_size_bytes,
          audio_enhancement_applied: a.audio_enhancement_applied,
          is_favorite: a.is_favorite,
          bookmarks: a.bookmarks,
          play_count: Math.max(
            Number(a.play_count || 0),
            playCountService.getPlayCount(a.id, a.google_drive_file_id)
          ),
          last_played_at: a.last_played_at || a.last_listened_at,
          last_listened_at: a.last_listened_at,
          created_at: a.created_at,
        }));

      const pushRes = await pushWorkspaceDeltaToSupabase({
        subjects: subjectsSnapshot.map((s) => ({
          id: s.id,
          name: s.name,
          icon_name: s.icon_name,
          color_hex: s.color_hex,
          description: s.description,
          sort_order: s.sort_order,
        })),
        audioUpserts,
        dailyStats: statsSnapshot.slice(-30),
      });
      if (pushRes.ok) {
        setLastCloudSyncError(null);
        setLastCloudSyncAt(new Date().toISOString());
      } else if (!pushRes.skippedAuth) {
        setLastCloudSyncError(pushRes.error || 'Failed pushing workspace snapshot');
      }
      return pushRes;
    },
    []
  );

  // Unified Obsidian Dark Toast System for Network & Sync Status
  const showSyncToast = (toast: Omit<SyncToastState, 'id'>) => {
    const isPaused = toast.type === 'wifi_only_paused';
    const isWifiConnected = toast.type === 'wifi_connected';
    const isSynced = toast.type === 'synced';
    const isOffline = toast.type === 'offline';

    const section: ToastSection = isPaused || isWifiConnected || isSynced
      ? 'downloads'
      : isOffline
      ? 'danger'
      : 'neutral';

    toastService.show({
      title: toast.title || (isPaused ? 'Wi-Fi Only Sync' : isWifiConnected ? 'Wi-Fi Connected' : 'Sync Status'),
      description: toast.message,
      section,
      duration: toast.durationMs,
      action: toast.actionLabel && toast.onAction ? {
        label: toast.actionLabel,
        onClick: toast.onAction
      } : undefined
    });
  };

  const updateSyncTask = (taskId: string, updates: Partial<ActiveSyncTask>) => {
    setActiveSyncTasks(prev =>
      prev.map(t => (t.id === taskId ? { ...t, ...updates } : t))
    );
  };

  const dismissSyncTask = (taskId: string) => {
    setActiveSyncTasks(prev => prev.filter(t => t.id !== taskId));
  };

  const handleRetryTask = (task: ActiveSyncTask) => {
    if (task.type === 'delete_folder' || task.type === 'delete_audio' || task.type === 'sync') {
      const permission = networkService.canSync(userSettings.offline_sync_wifi_only);
      if (!permission.allowed && (permission.reason === 'wifi_only_on_cellular' || permission.reason === 'wifi_only_unverified')) {
        updateSyncTask(task.id, {
          status: 'pending',
          stageMessage: 'Sync deferred: Waiting for Wi-Fi connection...'
        });
        showSyncToast({
          type: 'wifi_only_paused',
          title: 'Retry Deferred on Mobile Data',
          message: 'Wi-Fi Only Sync is active. Task will retry automatically when connected to Wi-Fi.',
          actionLabel: 'Retry Anyway',
          onAction: () => {
            updateSyncTask(task.id, {
              status: 'running',
              progressPercent: 20,
              stageMessage: 'Retrying sync with Google Drive...'
            });
            handleSyncDrive({ forceSync: true });
          },
          durationMs: 6500
        });
        return;
      }

      updateSyncTask(task.id, {
        status: 'running',
        progressPercent: 20,
        stageMessage: 'Retrying sync with Google Drive...'
      });
      handleSyncDrive()
        .then(() => {
          updateSyncTask(task.id, {
            status: 'completed',
            progressPercent: 100,
            stageMessage: 'Drive synchronized successfully'
          });
          setTimeout(() => dismissSyncTask(task.id), 2500);
        })
        .catch(err => {
          updateSyncTask(task.id, {
            status: 'error',
            stageMessage: `Retry failed: ${err.message || 'Drive unavailable'}`
          });
        });
    }
  };

  // Playback & UI Modals
  const [isFullScreenPlayerOpen, setIsFullScreenPlayerOpen] = useState(false);
  const [playbackQueue, setPlaybackQueue] = useState<AudioItem[]>([]);
  const [currentQueueIndex, setCurrentQueueIndex] = useState<number>(0);
  const [repeatMode, setRepeatMode] = useState<'off' | 'one' | 'all'>('off');

  const [playbackState, setPlaybackState] = useState<PlaybackState>({
    currentAudio: null,
    isPlaying: false,
    positionSeconds: 0,
    durationSeconds: 0,
    playbackSpeed: 1.0,
    isRepeatTrack: false,
    isRepeatQueue: false,
    repeatMode: 'off',
    abLoop: null,
    sleepTimerRemainingSeconds: null,
    learningModeActive: false
  });

  // Track listening metrics per session with monotonic clock delta
  const currentSessionListeningSeconds = useRef<number>(0);
  const lastPlaybackTickMsRef = useRef<number | null>(null);
  const completedPlayRecordedForSession = useRef<boolean>(false);

  // Synchronized refs to avoid stale closure state during native/bridge events
  const playbackStateRef = useRef(playbackState);
  playbackStateRef.current = playbackState;
  const playbackQueueRef = useRef(playbackQueue);
  playbackQueueRef.current = playbackQueue;
  const currentQueueIndexRef = useRef(currentQueueIndex);
  currentQueueIndexRef.current = currentQueueIndex;
  const repeatModeRef = useRef(repeatMode);
  repeatModeRef.current = repeatMode;

  const recordCompletedPlayStats = (listeningSeconds: number) => {
    const todayStr = new Date().toISOString().split('T')[0];
    setDailyStats(prev => {
      const existingIdx = prev.findIndex(s => s.study_date === todayStr);
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = {
          ...updated[existingIdx],
          completed_plays: updated[existingIdx].completed_plays + 1,
          total_listening_seconds: updated[existingIdx].total_listening_seconds + Math.round(listeningSeconds)
        };
        return updated;
      } else {
        return [
          ...prev,
          {
            study_date: todayStr,
            total_listening_seconds: Math.round(listeningSeconds),
            completed_plays: 1,
            assessments_taken: 0,
            successful_recalls: 0
          }
        ];
      }
    });
  };

  const handleVerifiedPlayCompleted = async (audio: AudioItem) => {
    const sessionSec = currentSessionListeningSeconds.current;
    // Record study session statistics
    recordCompletedPlayStats(sessionSec);

    // 1. Instant local optimistic increment (Supabase increment handled once via idempotent PLAYBACK_EVENT outbox below)
    const newCount = await playCountService.incrementPlayCount(audio, { syncSupabase: false });

    // 2. Android native Room SQLite persistence
    bridge.recordVerifiedFullPlay(audio.id, audio.duration_seconds || 60, playbackState.playbackSpeed);

    // 3. Enqueue idempotent verified playback event in durable outbox for authoritative DB rollup
    const nowIso = new Date().toISOString();
    if (isDriveConnected) {
      const eventId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const payload = {
        eventId,
        audio,
        actualSeconds: Math.max(1, sessionSec || audio.duration_seconds || 60),
        speed: playbackState.playbackSpeed || 1.0,
        endTs: nowIso,
      };
      enqueueAndSync({
        id: eventId,
        type: 'PLAYBACK_EVENT',
        entityKey: audio.id,
        payload,
        immediate: true,
      });
    }

    // 4. Update React state for all audio items
    setAudioItems(prev => {
      const updated = prev.map(item =>
        item.id === audio.id
          ? { ...item, play_count: newCount, last_listened_at: nowIso }
          : item
      );
      persistAudioItems(updated);
      return updated;
    });

    // 4. Update playbackState.currentAudio if it matches
    setPlaybackState(prev => {
      if (prev.currentAudio?.id === audio.id) {
        return {
          ...prev,
          currentAudio: {
            ...prev.currentAudio,
            play_count: newCount,
            last_listened_at: nowIso
          }
        };
      }
      return prev;
    });

    // 5. Keep Google Drive catalog aligned with updated play count
    scheduleDriveCatalogSave(1200);

    // 6. Celebration Toast
    const theme = getPlayCountTheme(newCount);
    toastService.progress(
      'Play Count Verified (+1)',
      `"${audio.title}" reached ${newCount} plays • ${theme.label}`
    );
  };

  const handleMarkTrackLearned = async (audio: AudioItem) => {
    const existingCount = Math.max(
      audio.play_count || 0,
      playCountService.getPlayCount(audio.id, audio.google_drive_file_id)
    );
    if (existingCount >= 50) {
      return;
    }

    const { previousCount, newCount, addedPlays } = await playCountService.markTrackInMemory(
      audio,
      50,
      { syncSupabase: isDriveConnected }
    );

    const nowIso = new Date().toISOString();
    const theme = getPlayCountTheme(newCount);

    if (addedPlays <= 0 && (audio.play_count || 0) >= 50) {
      toastService.progress(
        'Already In Memory',
        `"${audio.title}" has ${newCount} plays • ${theme.label}`
      );
      return;
    }

    const todayStr = nowIso.split('T')[0];
    let updatedDailyStat: DailyStudyStats = {
      study_date: todayStr,
      total_listening_seconds: 0,
      completed_plays: addedPlays,
      assessments_taken: 0,
      successful_recalls: 0,
    };

    if (addedPlays > 0) {
      setDailyStats((prev) => {
        const idx = prev.findIndex((s) => s.study_date === todayStr);
        if (idx >= 0) {
          const updated = [...prev];
          updatedDailyStat = {
            ...updated[idx],
            completed_plays: updated[idx].completed_plays + addedPlays,
          };
          updated[idx] = updatedDailyStat;
          return updated;
        }
        return [updatedDailyStat, ...prev];
      });
    }

    let updatedAudioSnapshot: AudioItem = {
      ...audio,
      play_count: newCount,
      last_played_at: nowIso,
      last_listened_at: nowIso,
    };

    setAudioItems((prev) => {
      const updated = prev.map((item) => {
        if (item.id !== audio.id) return item;
        updatedAudioSnapshot = {
          ...item,
          play_count: newCount,
          last_played_at: nowIso,
          last_listened_at: nowIso,
        };
        return updatedAudioSnapshot;
      });
      persistAudioItems(updated);
      return updated;
    });

    setPlaybackState((prev) => {
      if (prev.currentAudio?.id === audio.id) {
        return {
          ...prev,
          currentAudio: {
            ...prev.currentAudio,
            play_count: newCount,
            last_played_at: nowIso,
            last_listened_at: nowIso,
          },
        };
      }
      return prev;
    });

    if (isDriveConnected) {
      enqueueAndSync({
        type: 'SYNC_CATALOG',
        entityKey: updatedAudioSnapshot.google_drive_file_id || audio.id,
        payload: {
          ...updatedAudioSnapshot,
          dailyStat: addedPlays > 0 ? updatedDailyStat : undefined,
        },
        immediate: true,
      });
      scheduleDriveCatalogSave(600);
    }

    toastService.progress(
      'Marked as Learned',
      addedPlays > 0
        ? `"${audio.title}" moved to In Memory (${previousCount} → ${newCount} plays)`
        : `"${audio.title}" is In Memory (${newCount} plays)`
    );
  };

  // Sync to localStorage for authenticated user session
  useEffect(() => {
    if (isDriveConnected) {
      persistAudioItems(audioItems);
    }
  }, [audioItems, isDriveConnected]);

  useEffect(() => {
    if (isDriveConnected) {
      persistSubjects(subjects);
    }
  }, [subjects, isDriveConnected]);

  useEffect(() => {
    if (typeof window === 'undefined' || !isDriveConnected) return;
    try {
      localStorage.setItem('smriti_revisions', JSON.stringify(revisionItems));
    } catch {}
  }, [revisionItems, isDriveConnected]);

  useEffect(() => {
    if (typeof window === 'undefined' || !isDriveConnected) return;
    try {
      localStorage.setItem('smriti_daily_stats', JSON.stringify(dailyStats));
    } catch {}
  }, [dailyStats, isDriveConnected]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const uid = googleDriveService.getUserProfile()?.email || 'local';
    saveUserSettings(userSettings, uid);
    networkService.offline_sync_wifi_only = userSettings.offline_sync_wifi_only;
    bridge.setCacheLimitMb(userSettings.cache_limit_mb);
    bridge.setAudioEffects(userSettings.audio_effects);
  }, [userSettings]);

  // Real-time Network Monitoring & Wi-Fi Only Sync Handshake
  useEffect(() => {
    return networkService.subscribe((current, prev) => {
      // 1. Transitioned to Cellular with Wi-Fi Only Sync enabled
      if (current.isOnline && current.isCellular && !prev.isCellular && userSettings.offline_sync_wifi_only) {
        // Abort in-flight network activity cleanly to avoid consuming cellular data
        googleDriveService.cancelActiveTransfers('Paused: Device transitioned to mobile data under Wi-Fi Only Mode');
        setIsSyncingDrive(false);
        setSyncState('waiting_for_wifi');
        showSyncToast({
          type: 'wifi_only_paused',
          title: 'Wi-Fi Only Sync Active',
          message: 'Connected via mobile data. Google Drive sync is paused to preserve your cellular allowance.',
          actionLabel: 'Settings',
          onAction: () => handleNavigateToAccount(),
          durationMs: 6500
        });
      }

      // 2. Transitioned from Cellular / Offline to Wi-Fi
      if (current.isOnline && current.isWifi && (!prev.isWifi || !prev.isOnline)) {
        if (googleDriveService.isConnected()) {
          showSyncToast({
            type: 'wifi_connected',
            title: 'Wi-Fi Connected',
            message: 'Google Drive sync resumed automatically over Wi-Fi.',
            durationMs: 4000
          });
          // Auto-sync library safely on Wi-Fi
          handleSyncDrive({ silent: true }).catch(() => {});
        }
      }
    });
  }, [userSettings.offline_sync_wifi_only, isDriveConnected]);

  // Intelligent Cyclic & Scheduled Synchronization Engine (jittered to distribute 5k+ user traffic)
  useEffect(() => {
    const CYCLIC_BASE_MS = 5 * 60 * 1000;
    const jitterMs = Math.floor(Math.random() * 45_000);
    const interval = setInterval(() => {
      if (!googleDriveService.isConnected()) return;
      if (isSyncingDrive || syncInFlightRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const permission = networkService.canSync(userSettings.offline_sync_wifi_only);
      if (!permission.allowed) {
        if (permission.reason === 'wifi_only_on_cellular' || permission.reason === 'wifi_only_unverified') {
          setSyncState('waiting_for_wifi');
        } else if (permission.reason === 'offline') {
          setSyncState('offline');
        }
        return;
      }

      handleSyncDrive({ silent: true, isCyclic: true }).catch(err => {
        console.warn('[CyclicSync] Periodic sync notice:', err);
      });
    }, CYCLIC_BASE_MS + jitterMs);

    return () => clearInterval(interval);
  }, [userSettings.offline_sync_wifi_only, isSyncingDrive, isDriveConnected]);

  // Foreground Resume & Network Recovery Synchronization Engine (90s cooldown prevents burst hammering)
  useEffect(() => {
    const MIN_RESUME_COOLDOWN_MS = 90_000;

    const triggerThrottledSync = (isResume: boolean) => {
      if (!googleDriveService.isConnected() || isSyncingDrive || syncInFlightRef.current) return;
      const now = Date.now();
      if (isResume && now - lastAutoSyncAtRef.current < MIN_RESUME_COOLDOWN_MS) {
        return;
      }
      const permission = networkService.canSync(userSettings.offline_sync_wifi_only);
      if (permission.allowed) {
        lastAutoSyncAtRef.current = now;
        handleSyncDrive({ silent: true, isForegroundResume: isResume }).catch(() => {});
      } else {
        // Still drain lightweight metadata/play events to Supabase when online even under Wi-Fi Only Drive mode
        if (networkService.isOnline()) {
          flushOutboxToSupabase()
            .then(() => applyWorkspaceHydration())
            .catch(() => {});
        }
        if (permission.reason === 'wifi_only_on_cellular' || permission.reason === 'wifi_only_unverified') {
          setSyncState('waiting_for_wifi');
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerThrottledSync(true);
      }
    };

    const handleOnline = () => {
      flushOutboxToSupabase()
        .then(() => applyWorkspaceHydration())
        .catch(() => {});
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [userSettings.offline_sync_wifi_only, isSyncingDrive, flushOutboxToSupabase, applyWorkspaceHydration]);

  // Subscribe to Bridge events
  useEffect(() => {
    const unsubscribe = bridge.subscribe((eventName, data) => {
      if (eventName === 'playbackPositionUpdated') {
        const rawPos = data.positionSeconds;
        const rawDur = data.durationSeconds;

        const pos = (typeof rawPos === 'number' && Number.isFinite(rawPos) && rawPos >= 0) ? rawPos : 0;

        let dur = playbackState.durationSeconds;
        if (typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0) {
          dur = rawDur;
        } else if (!dur || !Number.isFinite(dur) || dur <= 0) {
          dur = (playbackState.currentAudio?.duration_seconds && Number.isFinite(playbackState.currentAudio.duration_seconds) && playbackState.currentAudio.duration_seconds > 0)
            ? playbackState.currentAudio.duration_seconds
            : 60;
        }

        setPlaybackState(prev => {
          // Check A-B loop
          if (prev.abLoop?.enabled && pos >= prev.abLoop.endSeconds) {
            bridge.seek(prev.abLoop.startSeconds);
            return { ...prev, positionSeconds: prev.abLoop.startSeconds, durationSeconds: dur };
          }

          return { ...prev, positionSeconds: pos, durationSeconds: dur };
        });

        // Accumulate active listening seconds monotonically (bounded [0, 2.0s] per tick)
        const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (lastPlaybackTickMsRef.current !== null) {
          const wallDeltaSec = Math.max(0, Math.min(2.0, (nowPerf - lastPlaybackTickMsRef.current) / 1000));
          currentSessionListeningSeconds.current += wallDeltaSec;
        }
        lastPlaybackTickMsRef.current = nowPerf;

        // Anti-Cheat Verified Play Coverage Tracking
        const activeAudio = playbackState.currentAudio;
        if (activeAudio) {
          verifiedPlayTracker.trackProgress(activeAudio.id, pos, dur);

          // If playback is within 0.5s of the natural end, attempt verified completion
          if (pos >= (dur - 0.5) && !completedPlayRecordedForSession.current) {
            const isCompleted = verifiedPlayTracker.recordCompletion(
              activeAudio.id,
              pos,
              dur,
              false
            );
            if (isCompleted) {
              completedPlayRecordedForSession.current = true;
              handleVerifiedPlayCompleted(activeAudio);
            }
          }
        }
      } else if (eventName === 'playbackStateChanged') {
        setPlaybackState(prev => ({
          ...prev,
          isPlaying: !!data.isPlaying
        }));

        if (data.isEnded) {
          handleTrackEnded();
        }
      }
    });

    return () => unsubscribe();
  }, [playbackState.currentAudio, playbackState.durationSeconds, playbackState.playbackSpeed, audioItems]);

  // Strict End-of-Track / End-of-Queue Transition Rules Engine
  const handleTrackEnded = () => {
    const state = playbackStateRef.current;
    const queue = playbackQueueRef.current;
    const qIndex = currentQueueIndexRef.current;
    const repMode = repeatModeRef.current;

    // 1. Transparent SM-2 & Anti-Cheat Verified Full Play Completion
    if (state.currentAudio && state.durationSeconds > 0 && !completedPlayRecordedForSession.current) {
      const isCompleted = verifiedPlayTracker.recordCompletion(
        state.currentAudio.id,
        state.positionSeconds,
        state.durationSeconds,
        true // isEnded = true
      );
      if (isCompleted) {
        completedPlayRecordedForSession.current = true;
        handleVerifiedPlayCompleted(state.currentAudio);
      }
    }

    // 2. Strict Transition Rules
    // Rule A: If A-B Loop is active: seek back to Point A and keep looping
    if (state.abLoop?.enabled) {
      bridge.seek(state.abLoop.startSeconds);
      if (state.currentAudio) {
        bridge.play(state.currentAudio, state.playbackSpeed);
      }
      setPlaybackState(prev => ({ ...prev, isPlaying: true, positionSeconds: state.abLoop!.startSeconds }));
      return;
    }

    // Rule B: Else if repeatMode === 'one': restart the current track from 0:00
    if (repMode === 'one' && state.currentAudio) {
      currentSessionListeningSeconds.current = 0;
      completedPlayRecordedForSession.current = false;
      verifiedPlayTracker.resetForNewPass();
      bridge.seek(0);
      bridge.play(state.currentAudio, state.playbackSpeed);
      setPlaybackState(prev => ({ ...prev, isPlaying: true, positionSeconds: 0 }));
      return;
    }

    // Rule C: Else if currentQueueIndex < playbackQueue.length - 1: advance by 1
    if (queue.length > 0 && qIndex < queue.length - 1) {
      const nextIndex = qIndex + 1;
      handlePlayQueue(queue, nextIndex, false);
      return;
    }

    // Rule D: Else if repeatMode === 'all': wrap to currentQueueIndex = 0 and replay queue
    if (repMode === 'all' && queue.length > 0) {
      handlePlayQueue(queue, 0, false);
      return;
    }

    // Rule E: Else (repeatMode === 'off' and final track in queue finished):
    // Stop playback completely! Never auto-advance into unselected folder tracks outside queue.
    bridge.pause();
    setPlaybackState(prev => ({
      ...prev,
      isPlaying: false,
      positionSeconds: prev.durationSeconds
    }));
  };

  // Sleep Timer countdown
  useEffect(() => {
    let interval: any = null;
    if (playbackState.sleepTimerRemainingSeconds && playbackState.sleepTimerRemainingSeconds > 0) {
      interval = setInterval(() => {
        setPlaybackState(prev => {
          if (!prev.sleepTimerRemainingSeconds || prev.sleepTimerRemainingSeconds <= 1) {
            bridge.pause();
            return { ...prev, isPlaying: false, sleepTimerRemainingSeconds: null };
          }
          return { ...prev, sleepTimerRemainingSeconds: prev.sleepTimerRemainingSeconds - 1 };
        });
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [playbackState.sleepTimerRemainingSeconds]);

  // Track pause duration for smart auto-rewind on resume
  const lastPausedAtRef = useRef<number | null>(null);

  // Unified Playback Queue Engine Handlers
  const handlePlayQueue = (
    queue: AudioItem[],
    startIndex: number = 0,
    openFullScreen: boolean = true
  ) => {
    if (queue.length === 0) return;
    const safeIndex = Math.max(0, Math.min(queue.length - 1, startIndex));
    const audio = queue[safeIndex];

    // Mobile Data Saver Guard: only prompt before downloading an uncached Drive file over Cellular when Wi-Fi Only is active
    const cellularRestricted =
      Boolean(audio.google_drive_file_id) &&
      googleDriveService.isConnected() &&
      !audio.is_downloaded_offline &&
      userSettings.offline_sync_wifi_only &&
      networkService.isCellular() &&
      !networkService.isCellularSessionOverride();

    const startPlaybackNow = () => {
      setPlaybackQueue(queue);
      setCurrentQueueIndex(safeIndex);

      currentSessionListeningSeconds.current = 0;
      completedPlayRecordedForSession.current = false;

      const safeDuration = (audio.duration_seconds && Number.isFinite(audio.duration_seconds) && audio.duration_seconds > 0)
        ? audio.duration_seconds
        : 60;

      // Arm anti-cheat verified play tracker for this track
      verifiedPlayTracker.setActiveTrack(audio.id, safeDuration);

      setPlaybackState(prev => ({
        ...prev,
        currentAudio: audio,
        isPlaying: true,
        positionSeconds: 0,
        durationSeconds: safeDuration
      }));

      // Update last_listened_at only (play_count is strictly earned via complete verified listen)
      setAudioItems(prev =>
        prev.map(item =>
          item.id === audio.id
            ? {
                ...item,
                last_listened_at: new Date().toISOString()
              }
            : item
        )
      );

      bridge.play(audio, playbackState.playbackSpeed);
      if (openFullScreen) {
        setIsFullScreenPlayerOpen(true);
      }
    };

    if (cellularRestricted) {
      audioStorage.getAudioBlob(audio.id).then((cachedBlob) => {
        if (cachedBlob && cachedBlob.size > 0) {
          startPlaybackNow();
        } else {
          const sizeMb = audio.file_size_bytes > 0
            ? `${(audio.file_size_bytes / (1024 * 1024)).toFixed(1)} MB`
            : 'Drive audio';
          showSyncToast({
            type: 'wifi_only_paused',
            title: 'Mobile Data Guard Active',
            message: `"${audio.title}" (${sizeMb}) is cloud-only and Wi-Fi Only Mode is on.`,
            actionLabel: 'Stream Once',
            onAction: () => {
              networkService.enableMobileDataForSession();
              startPlaybackNow();
            },
            durationMs: 7000
          });
        }
      }).catch(() => startPlaybackNow());
      return;
    }

    startPlaybackNow();
  };

  // Audio Playback Handler (Single tap track row -> sets 1-track queue, plays, and opens FullScreenPlayer)
  const handlePlayAudio = (
    audio: AudioItem,
    queue?: AudioItem[],
    startIndex?: number,
    openFullScreen: boolean = true
  ) => {
    // If tapping the currently playing audio without specifying a new queue, toggle play/pause
    if (!queue && playbackState.currentAudio?.id === audio.id) {
      handleTogglePlay();
      if (openFullScreen) {
        setIsFullScreenPlayerOpen(true);
      }
      return;
    }

    const effectiveQueue = queue && queue.length > 0 ? queue : [audio];
    const effectiveIndex = startIndex !== undefined && startIndex >= 0
      ? startIndex
      : effectiveQueue.findIndex(a => a.id === audio.id);

    handlePlayQueue(effectiveQueue, effectiveIndex >= 0 ? effectiveIndex : 0, openFullScreen);
  };

  const handleTogglePlay = () => {
    if (playbackState.isPlaying) {
      lastPausedAtRef.current = Date.now();
      bridge.pause();
      setPlaybackState(prev => ({ ...prev, isPlaying: false }));
    } else if (playbackState.currentAudio) {
      const pausedMs = lastPausedAtRef.current ? Date.now() - lastPausedAtRef.current : 0;
      lastPausedAtRef.current = null;
      const rewindSec = userSettings.auto_rewind_seconds || 0;
      if (pausedMs >= 2500 && rewindSec > 0 && playbackState.positionSeconds > 1) {
        const target = Math.max(0, playbackState.positionSeconds - rewindSec);
        bridge.seek(target);
        setPlaybackState(prev => ({ ...prev, positionSeconds: target, isPlaying: true }));
      } else {
        setPlaybackState(prev => ({ ...prev, isPlaying: true }));
      }
      bridge.resume();
    }
  };

  const handleAddBookmark = (audioId: string, timestampSeconds: number, label?: string) => {
    const cleanTime = Math.max(0, Math.round(timestampSeconds));
    const bookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestampSeconds: cleanTime,
      label: label?.trim() || `Key Point @ ${Math.floor(cleanTime / 60)}:${String(cleanTime % 60).padStart(2, '0')}`
    };

    setAudioItems(prev => {
      const updated = prev.map(item =>
        item.id === audioId
          ? { ...item, bookmarks: [...(item.bookmarks || []), bookmark] }
          : item
      );
      const target = updated.find(i => i.id === audioId);
      if (target) {
        enqueueAndSync({
          type: 'BOOKMARKS_UPDATE',
          entityKey: target.google_drive_file_id || target.id,
          payload: {
            id: target.id,
            google_drive_file_id: target.google_drive_file_id,
            title: target.title,
            subject_name: target.subject_name,
            bookmarks: target.bookmarks,
          },
        });
      }
      persistAudioItems(updated);
      scheduleDriveCatalogSave(1200);
      return updated;
    });
    setPlaybackState(prev =>
      prev.currentAudio?.id === audioId
        ? {
            ...prev,
            currentAudio: {
              ...prev.currentAudio,
              bookmarks: [...(prev.currentAudio.bookmarks || []), bookmark]
            }
          }
        : prev
    );
    toastService.library('Bookmark Saved', bookmark.label, undefined, 2000);
  };

  const handleRemoveBookmark = (audioId: string, bookmarkId: string) => {
    setAudioItems(prev => {
      const updated = prev.map(item =>
        item.id === audioId
          ? { ...item, bookmarks: (item.bookmarks || []).filter(b => b.id !== bookmarkId) }
          : item
      );
      const target = updated.find(i => i.id === audioId);
      if (target) {
        enqueueAndSync({
          type: 'BOOKMARKS_UPDATE',
          entityKey: target.google_drive_file_id || target.id,
          payload: {
            id: target.id,
            google_drive_file_id: target.google_drive_file_id,
            title: target.title,
            subject_name: target.subject_name,
            bookmarks: target.bookmarks || [],
          },
        });
      }
      persistAudioItems(updated);
      scheduleDriveCatalogSave(1200);
      return updated;
    });
    setPlaybackState(prev =>
      prev.currentAudio?.id === audioId
        ? {
            ...prev,
            currentAudio: {
              ...prev.currentAudio,
              bookmarks: (prev.currentAudio.bookmarks || []).filter(b => b.id !== bookmarkId)
            }
          }
        : prev
    );
  };

  const handleDismissPlayer = () => {
    bridge.pause();
    setPlaybackQueue([]);
    setCurrentQueueIndex(0);
    setPlaybackState(prev => ({
      ...prev,
      currentAudio: null,
      isPlaying: false,
      positionSeconds: 0
    }));
  };

  const handleSeek = (seconds: number) => {
    bridge.seek(seconds);
    verifiedPlayTracker.handleSeek(seconds);
    setPlaybackState(prev => ({ ...prev, positionSeconds: seconds }));
  };

  const handleSeekRelative = (deltaSeconds: number) => {
    const target = Math.max(0, Math.min(playbackState.durationSeconds, playbackState.positionSeconds + deltaSeconds));
    handleSeek(target);
  };

  const handleSetSpeed = (speed: number) => {
    bridge.setSpeed(speed);
    setPlaybackState(prev => ({ ...prev, playbackSpeed: speed }));
  };

  const handleToggleRepeat = () => {
    setRepeatMode(prevMode => {
      const nextMode: 'off' | 'one' | 'all' =
        prevMode === 'off' ? 'one' : prevMode === 'one' ? 'all' : 'off';

      setPlaybackState(prev => ({
        ...prev,
        repeatMode: nextMode,
        isRepeatTrack: nextMode === 'one',
        isRepeatQueue: nextMode === 'all'
      }));

      toastService.library(
        nextMode === 'one' ? 'Repeat Track Active' : nextMode === 'all' ? 'Repeat Queue Active' : 'Repeat Off',
        undefined,
        undefined,
        1800
      );
      return nextMode;
    });
  };

  const handleToggleABLoop = (start?: number, end?: number) => {
    if (start === undefined || end === undefined) {
      setPlaybackState(prev => ({ ...prev, abLoop: null }));
      bridge.setABLoop(false, 0, 0);
    } else {
      const s = Math.min(start, end);
      const e = Math.max(start, end);
      setPlaybackState(prev => ({
        ...prev,
        abLoop: {
          enabled: true,
          startSeconds: s,
          endSeconds: e
        }
      }));
      bridge.setABLoop(true, s, e);
    }
  };

  const handleSetSleepTimer = (minutes: number | null) => {
    setPlaybackState(prev => ({
      ...prev,
      sleepTimerRemainingSeconds: minutes ? minutes * 60 : null
    }));
  };

  const handleToggleFavorite = (audioId: string) => {
    setAudioItems(prev => {
      const target = prev.find(item => item.id === audioId);
      const isFav = !target?.is_favorite;
      toastService.library(
        isFav ? 'Added to Favorites' : 'Removed from Favorites',
        target?.title,
        undefined,
        2000
      );
      const updated = prev.map(item => (item.id === audioId ? { ...item, is_favorite: isFav } : item));
      persistAudioItems(updated);
      if (target) {
        enqueueAndSync({
          type: 'TOGGLE_FAVORITE',
          entityKey: target.google_drive_file_id || target.id,
          payload: {
            id: target.id,
            google_drive_file_id: target.google_drive_file_id,
            title: target.title,
            subject_name: target.subject_name,
            is_favorite: isFav,
          },
        });
        scheduleDriveCatalogSave(1200);
      }
      return updated;
    });
    if (playbackState.currentAudio?.id === audioId) {
      setPlaybackState(prev => ({
        ...prev,
        currentAudio: prev.currentAudio ? { ...prev.currentAudio, is_favorite: !prev.currentAudio.is_favorite } : null
      }));
    }
  };

  const handleToggleOffline = (audio: AudioItem) => {
    const nextState = !audio.is_downloaded_offline;
    if (nextState) {
      bridge.downloadForOffline(audio);
      if (audio.google_drive_file_id && googleDriveService.isConnected()) {
        handleDownloadItemFromDrive(audio);
      }
    } else {
      bridge.removeOfflineDownload(audio.id);
      audioStorage.deleteAudioBlob(audio.id).catch(() => {});
      toastService.downloads('Removed from Offline Storage', audio.title);
    }
    setAudioItems(prev =>
      prev.map(item => (item.id === audio.id ? { ...item, is_downloaded_offline: nextState } : item))
    );
    setStorageInfo(bridge.getStorageInfo());
    bridge.getStorageInfoAsync().then(info => setStorageInfo(info)).catch(() => {});
  };

  const handleDeleteAllDownloads = async () => {
    try {
      await audioStorage.clearAllAudioBlobs();
      for (const item of audioItems) {
        if (item.is_downloaded_offline) {
          bridge.removeOfflineDownload(item.id);
        }
      }
      setAudioItems(prev =>
        prev.map(item => ({ ...item, is_downloaded_offline: false }))
      );
      const freshInfo = await bridge.getStorageInfoAsync();
      setStorageInfo(freshInfo);
      bridge.triggerHaptic('medium');
    } catch (err) {
      console.error('Failed to clear downloaded files:', err);
    }
  };

  const handleClearCache = async (emptySlate: boolean = true) => {
    try {
      if (emptySlate) {
        // 1. Immediately halt audio playback and reset player state
        bridge.stopAudio();
        setPlaybackQueue([]);
        setCurrentQueueIndex(0);
        setRepeatMode('off');
        setPlaybackState({
          currentAudio: null,
          isPlaying: false,
          positionSeconds: 0,
          durationSeconds: 0,
          playbackSpeed: 1.0,
          isRepeatTrack: false,
          isRepeatQueue: false,
          repeatMode: 'off',
          abLoop: null,
          sleepTimerRemainingSeconds: null,
          learningModeActive: false
        });
        setIsFullScreenPlayerOpen(false);

        // 2. Comprehensive local cache, IndexedDB blobs, files, and webview purge
        await bridge.purgeAllLocalData();

        // 3. Clear local storage items
        if (typeof window !== 'undefined') {
          localStorage.removeItem('smriti_audio_items');
          localStorage.removeItem('smriti_revisions');
          localStorage.removeItem('smriti_daily_stats');
          localStorage.removeItem('smriti_drive_transfers');
          purgeLegacyGuestKeys();
          // Clear verified learning, outbox, sync cursors, and play count keys
          playCountService.purgeAllLocalPlayCounts();
          syncOutbox.purgeAll().catch(() => {});
          clearSupabaseSyncCursor();
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && (k.startsWith('smriti_play_count_') || k.startsWith('smriti_play_counts_') || k.startsWith('smriti_verified_'))) {
              localStorage.removeItem(k);
            }
          }
        }

        // 4. Reset React state to empty slate
        setAudioItems([]);
        setDailyStats([]);
        const cleanSubjects = DEFAULT_SUBJECTS.map(s => ({ ...s, item_count: 0 }));
        setSubjects(cleanSubjects);
        persistSubjects(cleanSubjects);

        // 5. Update storage info to actual 0 values
        const freshInfo = await bridge.getStorageInfoAsync();
        setStorageInfo(freshInfo);

        bridge.triggerHaptic('heavy');
        toastService.success(
          'App Reset to Empty Slate',
          'All audio cache, offline downloads, and local data cleared safely.'
        );
      } else {
        // Clear streaming cache only (preserves offline downloads)
        await bridge.clearTemporaryCache();
        const freshInfo = await bridge.getStorageInfoAsync();
        setStorageInfo(freshInfo);
        bridge.triggerHaptic('medium');
        toastService.downloads(
          'Streaming Cache Cleared',
          'Temporary streaming cache removed. Pinned offline downloads preserved!'
        );
      }
    } catch (err) {
      console.error('Error during cache clear:', err);
      toastService.danger('Cache Clear Error', 'Failed to clear local cache.');
    }
  };

  const handleCycleSpeed = () => {
    const speeds = [1.0, 1.25, 1.5, 2.0];
    const curIdx = speeds.indexOf(playbackState.playbackSpeed);
    const nextSpeed = speeds[(curIdx + 1) % speeds.length];
    handleSetSpeed(nextSpeed);
    toastService.library(`Playback Speed: ${nextSpeed}x`, undefined, undefined, 1800);
  };

  const handleNextTrack = () => {
    const queue = playbackQueueRef.current;
    const qIndex = currentQueueIndexRef.current;
    const repMode = repeatModeRef.current;

    if (!playbackState.currentAudio || queue.length === 0) return;

    if (qIndex < queue.length - 1) {
      handlePlayQueue(queue, qIndex + 1, false);
    } else if (repMode === 'all') {
      handlePlayQueue(queue, 0, false);
    } else if (repMode === 'one') {
      handleSeek(0);
      bridge.play(playbackState.currentAudio, playbackState.playbackSpeed);
    } else {
      // Reached end of queue with repeat off: pause and hold at end
      bridge.pause();
      setPlaybackState(prev => ({ ...prev, isPlaying: false, positionSeconds: prev.durationSeconds }));
    }
  };

  const handlePreviousTrack = () => {
    const queue = playbackQueueRef.current;
    const qIndex = currentQueueIndexRef.current;
    const repMode = repeatModeRef.current;

    if (!playbackState.currentAudio || queue.length === 0) return;

    if (playbackState.positionSeconds > 3) {
      handleSeek(0);
      return;
    }

    if (qIndex > 0) {
      handlePlayQueue(queue, qIndex - 1, false);
    } else if (repMode === 'all') {
      handlePlayQueue(queue, queue.length - 1, false);
    } else {
      handleSeek(0);
    }
  };

  useEffect(() => {
    // Track single-file on-demand cache completions & refresh local storage metrics
    const unsubCached = bridge.subscribe((eventName, payload: any) => {
      if (eventName === 'audioCached' && payload?.audioId) {
        setAudioItems(prev =>
          prev.map(item =>
            item.id === payload.audioId ? { ...item, is_downloaded_offline: true } : item
          )
        );
        bridge.getStorageInfoAsync().then(setStorageInfo).catch(() => {});
      }
    });

    const syncBootSupabase = async (options?: { forceFull?: boolean }) => {
      const flushRes = await flushOutboxToSupabase().catch(() => ({
        flushed: 0,
        failed: 1,
        remaining: 0,
      }));
      const hydrateRes = await applyWorkspaceHydration({ forceFull: options?.forceFull }).catch(() => ({
        ok: false,
        hasChanges: false,
      }));
      // Reconcile any local/Drive items missing or newer than Supabase after initial pull
      if (hydrateRes.ok && flushRes.failed === 0 && audioItemsRef.current.length > 0) {
        await pushCatalogSnapshotToSupabase(
          subjectsRef.current,
          audioItemsRef.current,
          dailyStatsRef.current
        ).catch(() => {});
      }
    };

    let authSubscription: { unsubscribe: () => void } | null = null;
    if (isSupabaseConfigured && supabase?.auth?.onAuthStateChange) {
      const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (!session?.user) return;
        let newlyConnectedDrive = false;
        if (session.provider_token) {
          const wasConnected = googleDriveService.isConnected();
          await googleDriveService.connectWithToken(session.provider_token, 3500).catch(() => {});
          setIsDriveConnected(true);
          purgeLegacyGuestKeys();
          newlyConnectedDrive = !wasConnected;
        }
        if (session.provider_refresh_token) {
          storeDriveRefreshTokenInVault({
            refreshToken: session.provider_refresh_token,
            googleEmail: session.user.email,
          }).catch(() => {});
        }
        if (newlyConnectedDrive) {
          handleSyncDrive({ silent: true, forceSync: true }).catch(() => {});
        } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
          syncBootSupabase({ forceFull: event === 'SIGNED_IN' });
        }
      });
      authSubscription = data?.subscription || null;
      syncBootSupabase();
    }

    // Check Google Drive connection status on mount and merge Drive + Supabase cleanly
    if (googleDriveService.isConnected()) {
      setIsDriveConnected(true);
      googleDriveService.fetchUserProfile().catch(() => {});
      googleDriveService.ensureFreshAccessToken().then(() => {
        setIsSyncingDrive(true);
        return googleDriveService.fetchDriveData(subjectsRef.current);
      }).then(data => {
        if (data?.subjects && data.subjects.length > 0) {
          setSubjects(prev => {
            const nextSubs = mergeSubjectsList(prev, data.subjects!);
            persistSubjects(nextSubs);
            return nextSubs;
          });
        }
        if (data?.audioItems) {
          setAudioItems(prev => {
            const merged = mergeAudioItemLists(prev, data.audioItems, {
              isTombstoned: (item) => googleDriveService.isTombstoned(item),
            });
            playCountService.hydrateServerCounts(merged);
            persistAudioItems(merged);
            return merged;
          });
        }
        return syncBootSupabase();
      }).catch(err => {
        console.warn('Initial Drive data fetch warning:', err);
      }).finally(() => {
        setIsSyncingDrive(false);
      });
    }

    return () => {
      unsubCached();
      authSubscription?.unsubscribe();
    };
  }, [applyWorkspaceHydration, flushOutboxToSupabase]);

  // Save new recording or uploaded audio with real-time progress reporting
  const handleSaveAudio = async (
    partialItem: Partial<AudioItem>,
    fileBlob?: Blob,
    options?: { syncToDrive?: boolean },
    onProgress?: (progress: UploadProgressState) => void
  ): Promise<AudioItem> => {
    const newId = generateEntityUuid();
    const totalBytes = fileBlob ? fileBlob.size : (partialItem.file_size_bytes || 2000000);
    const isImported = partialItem.source_type === 'imported';
    const newItem: AudioItem = {
      id: newId,
      title: partialItem.title || 'Untitled Lecture Note',
      subject_id: partialItem.subject_id,
      subject_name: partialItem.subject_name || 'General',
      duration_seconds: partialItem.duration_seconds || 60,
      source_type: partialItem.source_type || 'recorded',
      file_format: partialItem.file_format || 'm4a',
      file_size_bytes: totalBytes,
      audio_enhancement_applied: !!partialItem.audio_enhancement_applied,
      waveform_peaks: partialItem.waveform_peaks || [20, 40, 60, 80, 50],
      key_terms: partialItem.key_terms || [],
      is_favorite: false,
      is_downloaded_offline: partialItem.is_downloaded_offline !== undefined ? partialItem.is_downloaded_offline : isImported,
      created_at: new Date().toISOString()
    };

    // 1. Save blob to IndexedDB for 100% offline local playback
    if (fileBlob) {
      onProgress?.({
        stage: 'local_save',
        percent: 15,
        loadedBytes: Math.round(totalBytes * 0.15),
        totalBytes,
        message: 'Saving offline audio copy to device...'
      });

      try {
        await audioStorage.saveAudioBlob(newId, fileBlob, { isPinned: true });
        newItem.file_url = URL.createObjectURL(fileBlob);
        onProgress?.({
          stage: 'local_save',
          percent: 25,
          loadedBytes: Math.round(totalBytes * 0.25),
          totalBytes,
          message: 'Saved to local device storage'
        });
      } catch (e) {
        console.warn('Failed saving blob to IndexedDB', e);
      }
    }

    // 2. If Google Drive connected and sync enabled, check Wi-Fi only restriction
    const shouldSyncDrive =
      options?.syncToDrive !== false &&
      (googleDriveService.isConnected() || options?.syncToDrive === true);

    const syncPermission = networkService.canSync(userSettings.offline_sync_wifi_only);

    if (shouldSyncDrive && fileBlob && !syncPermission.allowed) {
      // Saved offline; Drive sync deferred to avoid consuming cellular data
      onProgress?.({
        stage: 'done',
        percent: 100,
        loadedBytes: totalBytes,
        totalBytes,
        message: 'Saved offline on device. Drive sync will resume on Wi-Fi.'
      });

      if (syncPermission.reason === 'wifi_only_on_cellular') {
        showSyncToast({
          type: 'wifi_only_paused',
          title: 'Saved to Device Offline',
          message: `Note "${newItem.title}" saved offline. Drive upload paused on mobile data per your Wi-Fi Only setting.`,
          actionLabel: 'Upload Anyway',
          onAction: () => {
            handleSyncItemToDrive(newItem, true);
          },
          durationMs: 7000
        });
      }
    } else if (shouldSyncDrive && fileBlob) {
      try {
        onProgress?.({
          stage: 'uploading',
          percent: 28,
          loadedBytes: Math.round(totalBytes * 0.28),
          totalBytes,
          message: 'Connecting to Google Drive...'
        });

        const uploaded = await googleDriveService.uploadAudio(
          fileBlob,
          `${newItem.title}.${newItem.file_format || 'm4a'}`,
          newItem.subject_name || 'General',
          (drivePercent, loadedBytes, fileTotal) => {
            // Map 0-100% drive upload into 30%-98% range for overall, or report actual drive percentage
            const effectivePercent = Math.min(
              99,
              Math.max(30, Math.round(30 + drivePercent * 0.68))
            );
            onProgress?.({
              stage: 'uploading',
              percent: effectivePercent,
              loadedBytes,
              totalBytes: fileTotal,
              message:
                drivePercent < 95
                  ? `Uploading to Google Drive (${drivePercent}%)...`
                  : 'Finalizing file on Google Drive...'
            });
          }
        );

        newItem.google_drive_file_id = uploaded.id;
        if (uploaded.webContentLink) {
          newItem.file_url = uploaded.webContentLink;
        }

        onProgress?.({
          stage: 'done',
          percent: 100,
          loadedBytes: totalBytes,
          totalBytes,
          driveFileId: uploaded.id,
          message: 'Successfully backed up to Google Drive!'
        });
      } catch (err: any) {
        console.warn('Google Drive direct upload failed, kept in local offline storage:', err);
        onProgress?.({
          stage: 'error',
          percent: 100,
          loadedBytes: totalBytes,
          totalBytes,
          message: 'Drive sync interrupted. Note safely stored on device.',
          error: err.message || 'Upload failed'
        });
      }
    } else {
      onProgress?.({
        stage: 'done',
        percent: 100,
        loadedBytes: totalBytes,
        totalBytes,
        message: 'Audio note saved offline successfully!'
      });
    }

    setAudioItems(prev => {
      const next = [newItem, ...prev];
      if (googleDriveService.isConnected()) {
        googleDriveService.saveCatalog({ subjects, audioItems: next });
      }
      enqueueAndSync({
        type: 'SYNC_CATALOG',
        entityKey: newItem.google_drive_file_id || newItem.id,
        payload: {
          id: newItem.id,
          title: newItem.title,
          subject_name: newItem.subject_name,
          duration_seconds: newItem.duration_seconds,
          source_type: newItem.source_type,
          file_format: newItem.file_format,
          google_drive_file_id: newItem.google_drive_file_id,
          file_size_bytes: newItem.file_size_bytes,
          audio_enhancement_applied: newItem.audio_enhancement_applied,
          created_at: newItem.created_at,
        },
      });
      return next;
    });

    return newItem;
  };

  // Google Drive connection trigger: Authorizes account, fetches account cloud data, and displays it
  const handleConnectDrive = async () => {
    try {
      setIsSyncingDrive(true);
      await googleDriveService.authorize();
      setIsDriveConnected(true);
      purgeLegacyGuestKeys();

      // Reconcile Drive + Supabase monotonically on connection
      const driveData = await googleDriveService.fetchDriveData();
      if (driveData) {
        const nextSubs = mergeSubjectsList(
          subjectsRef.current,
          driveData.subjects && driveData.subjects.length > 0 ? driveData.subjects : DEFAULT_SUBJECTS
        );
        const mergedAudios = mergeAudioItemLists(
          audioItemsRef.current,
          driveData.audioItems || [],
          { isTombstoned: (item) => googleDriveService.isTombstoned(item) }
        );
        setSubjects(nextSubs);
        setAudioItems(mergedAudios);
        persistSubjects(nextSubs);
        persistAudioItems(mergedAudios);
      }

      // Unified cross-session Supabase pull + push immediately upon connecting Drive
      await flushOutboxToSupabase().catch(() => {});
      await applyWorkspaceHydration({ forceFull: true }).catch(() => {});
      await pushCatalogSnapshotToSupabase(
        subjectsRef.current,
        audioItemsRef.current,
        dailyStatsRef.current
      ).catch(() => {});

      const info = await bridge.getStorageInfoAsync();
      setStorageInfo(info);
    } catch (err: any) {
      console.error('Google Drive sign-in error:', err);
      alert(`Google Drive Sign-In: ${err.message || 'Could not complete authorization'}`);
    } finally {
      setIsSyncingDrive(false);
    }
  };

  // Direct token connection trigger (useful for manual token or restricted WebViews)
  const handleConnectWithToken = async (token: string) => {
    try {
      setIsSyncingDrive(true);
      await googleDriveService.connectWithToken(token);
      setIsDriveConnected(true);
      purgeLegacyGuestKeys();

      const driveData = await googleDriveService.fetchDriveData();
      if (driveData) {
        const nextSubs = mergeSubjectsList(
          subjectsRef.current,
          driveData.subjects && driveData.subjects.length > 0 ? driveData.subjects : DEFAULT_SUBJECTS
        );
        const mergedAudios = mergeAudioItemLists(
          audioItemsRef.current,
          driveData.audioItems || [],
          { isTombstoned: (item) => googleDriveService.isTombstoned(item) }
        );
        setSubjects(nextSubs);
        setAudioItems(mergedAudios);
        persistSubjects(nextSubs);
        persistAudioItems(mergedAudios);
      }

      await flushOutboxToSupabase().catch(() => {});
      await applyWorkspaceHydration({ forceFull: true }).catch(() => {});
      await pushCatalogSnapshotToSupabase(
        subjectsRef.current,
        audioItemsRef.current,
        dailyStatsRef.current
      ).catch(() => {});

      const info = await bridge.getStorageInfoAsync();
      setStorageInfo(info);
    } catch (err: any) {
      console.error('Google Drive token connection error:', err);
      alert(`Google Drive Error: ${err.message || 'Could not connect with token'}`);
    } finally {
      setIsSyncingDrive(false);
    }
  };

  // Unified cross-device sync across Google Drive + Supabase (delta on cyclic ticks, full reconciliation on user sync)
  const handleSyncDrive = async (options?: {
    silent?: boolean;
    forceSync?: boolean;
    isCyclic?: boolean;
    isForegroundResume?: boolean;
  }) => {
    if (!googleDriveService.isConnected()) {
      await handleConnectDrive();
      return;
    }

    if (syncInFlightRef.current) {
      return syncInFlightRef.current;
    }

    // Check Wi-Fi Only restriction
    if (!options?.forceSync) {
      const permission = networkService.canSync(userSettings.offline_sync_wifi_only);
      if (!permission.allowed) {
        if (permission.reason === 'wifi_only_on_cellular' || permission.reason === 'wifi_only_unverified') {
          setSyncState('waiting_for_wifi');
          // Even under Wi-Fi Only Drive mode, drain lightweight Supabase metadata/play events if online
          if (networkService.isOnline()) {
            flushOutboxToSupabase()
              .then(() => applyWorkspaceHydration())
              .catch(() => {});
          }
          if (!options?.silent && !options?.isCyclic && !options?.isForegroundResume) {
            showSyncToast({
              type: 'wifi_only_paused',
              title: 'Sync Paused on Mobile Data',
              message: 'Wi-Fi Only Sync is active. Drive sync paused to avoid cellular data usage.',
              actionLabel: 'Sync Anyway',
              onAction: () => {
                handleSyncDrive({ forceSync: true });
              },
              durationMs: 7000
            });
          }
          return;
        } else if (permission.reason === 'offline') {
          setSyncState('offline');
          if (!options?.silent && !options?.isCyclic && !options?.isForegroundResume) {
            showSyncToast({
              type: 'offline',
              title: 'Offline Mode',
              message: 'No internet connection detected. Library is safely preserved on device.',
              durationMs: 4000
            });
          }
          return;
        }
      }
    }

    const syncWork = (async () => {
      try {
        setIsSyncingDrive(true);
        setSyncState('syncing');

        // 1. Flush any offline / pending mutations in syncOutbox -> Supabase first
        const flushRes = await flushOutboxToSupabase().catch((e: any) => ({
          flushed: 0,
          failed: 1,
          remaining: 1,
          authRequired: false,
          error: e?.message || 'Outbox sync error',
        }));

        // 2. Pull Supabase workspace (full reconciliation on explicit user Sync or initial connect, ~85B delta otherwise)
        const shouldForceFullPull = Boolean(options?.forceSync || !options?.isCyclic);
        const supaResult = await applyWorkspaceHydration({ forceFull: shouldForceFullPull }).catch((e: any) => ({
          ok: false,
          hasChanges: false,
          authRequired: false,
          error: e?.message || 'Supabase pull failed',
        }));

        // 3. Fetch Google Drive catalog & audio files
        const driveData = await googleDriveService.fetchDriveData(subjectsRef.current);

        let mergedSubsSnapshot = subjectsRef.current;
        let mergedAudiosSnapshot = audioItemsRef.current;
        let driveCatalogStale = false;

        if (driveData) {
          if (driveData.subjects && driveData.subjects.length > 0) {
            mergedSubsSnapshot = mergeSubjectsList(subjectsRef.current, driveData.subjects);
            setSubjects(mergedSubsSnapshot);
            persistSubjects(mergedSubsSnapshot);
          }

          mergedAudiosSnapshot = mergeAudioItemLists(
            audioItemsRef.current,
            driveData.audioItems || [],
            { isTombstoned: (item) => googleDriveService.isTombstoned(item) }
          );
          playCountService.hydrateServerCounts(mergedAudiosSnapshot);
          setAudioItems(mergedAudiosSnapshot);
          persistAudioItems(mergedAudiosSnapshot);

          // Update Drive smriti_catalog.json if Drive lagged behind Supabase/local in play_count, favorites, or bookmarks
          const driveByKey = new Map<string, AudioItem>();
          for (const d of driveData.audioItems || []) {
            driveByKey.set(d.google_drive_file_id || d.id, d);
          }
          driveCatalogStale =
            mergedAudiosSnapshot.length !== (driveData.audioItems || []).length ||
            mergedAudiosSnapshot.some((m) => {
              const d = driveByKey.get(m.google_drive_file_id || m.id);
              if (!d) return true;
              return (
                (m.play_count || 0) > (d.play_count || 0) ||
                Boolean(m.is_favorite) !== Boolean(d.is_favorite) ||
                (m.bookmarks?.length || 0) > (d.bookmarks?.length || 0)
              );
            });

          if (driveCatalogStale && mergedAudiosSnapshot.length > 0) {
            await googleDriveService
              .saveCatalog({ subjects: mergedSubsSnapshot, audioItems: mergedAudiosSnapshot })
              .catch(() => {});
          }
        }

        // 4. Push complete unified snapshot of audio items, subjects, play counts & stats to Supabase
        const supaStatus = isSupabaseConfigured ? await getSupabaseSyncStatus() : 'unconfigured';
        let supaPushOk = supaStatus !== 'active';
        if (supaStatus === 'active') {
          const pushRes = await pushCatalogSnapshotToSupabase(
            mergedSubsSnapshot,
            mergedAudiosSnapshot,
            dailyStatsRef.current
          );
          supaPushOk = Boolean(pushRes.ok);
          if (supaPushOk) {
            await applyWorkspaceHydration({ forceFull: false }).catch(() => {});
          }
        }

        const supaFullySynced =
          supaStatus !== 'active' || (flushRes.failed === 0 && supaResult.ok && supaPushOk);

        if (!supaFullySynced) {
          setSyncState('error');
        } else {
          setSyncState('idle');
          setLastCloudSyncError(null);
          setLastCloudSyncAt(new Date().toISOString());
        }
        lastAutoSyncAtRef.current = Date.now();

        if (!options?.silent) {
          if (supaStatus === 'auth_required') {
            showSyncToast({
              type: 'synced',
              title: 'Drive Synced · Link Cloud Sync',
              message: 'Google Drive is synced. Sign in to sync play counts & stats across devices.',
              actionLabel: 'Sign In',
              onAction: () => {
                signInWithGooglePKCE().catch(() => {});
              },
              durationMs: 6500
            });
          } else if (supaStatus === 'active' && !supaFullySynced) {
            showSyncToast({
              type: 'offline',
              title: 'Partial Sync · Cloud Retry Queued',
              message:
                lastCloudSyncError ||
                supaResult.error ||
                flushRes.error ||
                'Google Drive synced, but Supabase cloud sync failed and will retry automatically.',
              durationMs: 5500
            });
          } else {
            showSyncToast({
              type: 'synced',
              title: 'Library Synchronized',
              message:
                supaStatus === 'active'
                  ? 'Google Drive & Supabase cloud data are up to date.'
                  : 'Google Drive folders and notes are up to date.',
              durationMs: 3000
            });
          }
        }

        const info = await bridge.getStorageInfoAsync();
        setStorageInfo(info);
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.message?.includes('aborted') || err?.message?.includes('cellular') || err?.message?.includes('cancelled')) {
          console.log('[Sync] Sync safely paused / cancelled on network switch');
          setSyncState('waiting_for_wifi');
        } else {
          console.error('Error syncing with Google Drive:', err);
          setSyncState('error');
        }
      } finally {
        setIsSyncingDrive(false);
        syncInFlightRef.current = null;
      }
    })();

    syncInFlightRef.current = syncWork;
    return syncWork;
  };

  // Listen to networkService automatic and UI sync policy changes
  useEffect(() => {
    const unsubSettings = networkService.registerSettingsUpdater(({ offline_sync_wifi_only }) => {
      setUserSettings((prev) => {
        if (prev.offline_sync_wifi_only === offline_sync_wifi_only) return prev;
        const next = { ...prev, offline_sync_wifi_only };
        const uid = googleDriveService.getUserProfile()?.email || 'local';
        saveUserSettings(next, uid);
        return next;
      });
    });

    const unsubSyncTrigger = networkService.registerSyncTrigger(() => {
      if (googleDriveService.isConnected()) {
        handleSyncDrive({ silent: true }).catch(() => {});
      }
    });

    return () => {
      unsubSettings();
      unsubSyncTrigger();
    };
  }, [handleSyncDrive]);

  const [networkTick, setNetworkTick] = useState(0);
  useEffect(() => {
    return networkService.subscribe(() => setNetworkTick((n) => n + 1));
  }, []);

  const computedSyncState: 'idle' | 'syncing' | 'waiting_for_wifi' | 'offline' | 'error' | 'disconnected' = useMemo(() => {
    void networkTick;
    if (!isDriveConnected) return 'disconnected';
    if (isSyncingDrive) return 'syncing';
    if (!networkService.isOnline()) return 'offline';
    if (userSettings.offline_sync_wifi_only && (networkService.isCellular() || !networkService.isWifi())) {
      return 'waiting_for_wifi';
    }
    return syncState;
  }, [isDriveConnected, isSyncingDrive, userSettings.offline_sync_wifi_only, syncState, networkTick]);

  const handleUpdateSettings = useCallback(
    (updates: Partial<UserSettings>) => {
      setUserSettings((prev) => {
        const next = { ...prev, ...updates };
        saveUserSettings(next, googleDriveService.getUserProfile()?.email || 'local');
        enqueueAndSync({
          type: 'SETTINGS_UPDATE',
          entityKey: 'user_settings',
          payload: next,
        });
        return next;
      });

      // Side effects when offline_sync_wifi_only changes
      if (updates.offline_sync_wifi_only !== undefined) {
        const wifiOnly = updates.offline_sync_wifi_only;
        networkService.offline_sync_wifi_only = wifiOnly;

        if (wifiOnly) {
          // Switched to Wi-Fi Only:
          // Immediately halt in-flight network activity if on cellular / mobile data
          if (networkService.isCellular() || !networkService.isWifi()) {
            googleDriveService.cancelActiveTransfers(
              'Paused: Device switched to Wi-Fi Only mode on mobile data'
            );
            setIsSyncingDrive(false);
            setSyncState('waiting_for_wifi');
            showSyncToast({
              type: 'wifi_only_paused',
              title: 'Wi-Fi Only Sync Active',
              message:
                'Switched to Wi-Fi Only. Google Drive sync is paused on mobile data to preserve your cellular allowance.',
              durationMs: 4000,
            });
          }
        } else {
          // Switched to Mobile Data:
          // Immediately notify networkService and trigger a sync check so any queued uploads/downloads begin right away over cellular data
          if (googleDriveService.isConnected()) {
            setSyncState('idle');
            showSyncToast({
              type: 'info',
              title: 'Mobile Data Sync Enabled',
              message: 'Google Drive sync is now allowed over mobile data.',
              durationMs: 3000,
            });
            handleSyncDrive({ silent: true }).catch(() => {});
          }
        }
      }
    },
    [handleSyncDrive]
  );

  // Google Drive disconnect trigger: Stops playback, safely purges all local cache/audio files across Android and Web, clears UI to protect privacy
  const handleDisconnectDrive = async () => {
    try {
      // 1. Immediately halt playback and reset player
      bridge.stopAudio();
      setPlaybackQueue([]);
      setCurrentQueueIndex(0);
      setRepeatMode('off');
      setPlaybackState({
        currentAudio: null,
        isPlaying: false,
        positionSeconds: 0,
        durationSeconds: 0,
        playbackSpeed: 1.0,
        isRepeatTrack: false,
        isRepeatQueue: false,
        repeatMode: 'off',
        abLoop: null,
        sleepTimerRemainingSeconds: null,
        learningModeActive: false
      });
      setIsFullScreenPlayerOpen(false);

      // 2. Comprehensive local data purge across Android and Web apps
      await bridge.purgeAllLocalData();

      // 3. Clear Google Drive credentials, Supabase session, and tokens
      googleDriveService.disconnect();
      await signOutSupabase();

      // 4. Safely clear local account cache
      localStorage.removeItem('smriti_audio_items');
      localStorage.removeItem('smriti_subjects');
      localStorage.removeItem('smriti_revisions');
      localStorage.removeItem('smriti_daily_stats');
      localStorage.removeItem('smriti_drive_transfers');
      localStorage.removeItem('smriti_active_uid');
      purgeLegacyGuestKeys();

      // 5. Zero data displayed - 100% privacy protection with clean neutral default
      setAudioItems([]);
      setSubjects([
        { id: 'general', name: 'General', icon_name: 'BookOpen', color_hex: '#241F3B', description: 'General study & lecture notes', sort_order: 1 }
      ]);
      setIsDriveConnected(false);

      const info = await bridge.getStorageInfoAsync();
      setStorageInfo(info);
    } catch (e) {
      console.error('Error during Google Drive disconnect and data purge', e);
    }
  };

  const handleSyncItemToDrive = async (audio: AudioItem, forceSync = false) => {
    try {
      if (!googleDriveService.isConnected()) {
        await handleConnectDrive();
        return;
      }

      if (!forceSync) {
        const permission = networkService.canSync(userSettings.offline_sync_wifi_only);
        if (!permission.allowed) {
          if (permission.reason === 'wifi_only_on_cellular') {
            showSyncToast({
              type: 'wifi_only_paused',
              title: 'Upload Paused on Mobile Data',
              message: `Wi-Fi Only Sync active: Uploading "${audio.title}" is paused to save mobile data.`,
              actionLabel: 'Upload Anyway',
              onAction: () => handleSyncItemToDrive(audio, true),
              durationMs: 7000
            });
            return;
          } else if (permission.reason === 'offline') {
            showSyncToast({
              type: 'offline',
              title: 'Offline Mode',
              message: 'Connect to internet to back up this note to Google Drive.'
            });
            return;
          }
        }
      }

      const blob = await audioStorage.getAudioBlob(audio.id);
      if (blob && googleDriveService.isConnected()) {
        const uploaded = await googleDriveService.uploadAudio(
          blob,
          `${audio.title}.m4a`,
          audio.subject_name || 'General'
        );
        setAudioItems(prev =>
          prev.map(item =>
            item.id === audio.id
              ? { ...item, google_drive_file_id: uploaded.id, file_url: uploaded.webContentLink || item.file_url }
              : item
          )
        );
        showSyncToast({
          type: 'synced',
          title: 'Backed Up to Drive',
          message: `"${audio.title}" safely backed up to Google Drive.`,
          durationMs: 3000
        });
      }
    } catch (e) {
      console.warn('Sync to drive error:', e);
    }
  };

  const handleDownloadItemFromDrive = async (audio: AudioItem, forceDownload = false) => {
    try {
      if (!googleDriveService.isConnected()) {
        await handleConnectDrive();
        return;
      }

      if (!forceDownload) {
        const permission = networkService.canSync(userSettings.offline_sync_wifi_only);
        if (!permission.allowed && permission.reason === 'wifi_only_on_cellular') {
          showSyncToast({
            type: 'wifi_only_paused',
            title: 'Download Paused on Mobile Data',
            message: `Wi-Fi Only Sync active: Downloading "${audio.title}" is paused on mobile data.`,
            actionLabel: 'Download Anyway',
            onAction: () => handleDownloadItemFromDrive(audio, true),
            durationMs: 7000
          });
          return;
        }
      }

      if (audio.google_drive_file_id && googleDriveService.isConnected()) {
        const blob = await googleDriveService.downloadAudio(audio.google_drive_file_id, audio.title);
        if (blob) {
          await audioStorage.enforceLRUEviction(userSettings.cache_limit_mb || 500, blob.size);
          await audioStorage.saveAudioBlob(audio.id, blob, { isPinned: true });
          setAudioItems(prev =>
            prev.map(item => (item.id === audio.id ? { ...item, is_downloaded_offline: true } : item))
          );
          showSyncToast({
            type: 'synced',
            title: 'Downloaded for Offline',
            message: `"${audio.title}" is ready for 100% offline playback.`,
            durationMs: 3000
          });
        }
      }
    } catch (e) {
      console.warn('Download from drive error:', e);
    }
  };

  // Navigation helper for targeted subject opening and unconditional root return
  const [selectedSubjectForLibrary, setSelectedSubjectForLibrary] = useState<string | null>(null);
  const [forceResetLibraryRootKey, setForceResetLibraryRootKey] = useState<number>(0);

  const handleSelectTab = useCallback((tab: TabType) => {
    setProfileFocusState((prev) => (prev.section ? { section: null, key: prev.key } : prev));
    if (tab === 'library' || tab === 'home') {
      setSelectedSubjectForLibrary(null);
      setForceResetLibraryRootKey(k => k + 1);
      setCurrentTab('library');
    } else {
      setCurrentTab(tab);
    }
  }, []);

  const handleNavigateToLibrary = (subjectId?: string) => {
    setSelectedSubjectForLibrary(subjectId || null);
    setCurrentTab('library');
  };

  const handleCreateSubject = (newSubject: Subject) => {
    setSubjects(prev => {
      if (prev.some(s => s.id === newSubject.id || s.name.toLowerCase() === newSubject.name.toLowerCase())) return prev;
      const next = [...prev, newSubject];
      if (googleDriveService.isConnected()) {
        googleDriveService.saveCatalog({ subjects: next, audioItems });
      }
      return next;
    });

    enqueueAndSync({
      type: 'UPSERT_SUBJECT',
      entityKey: newSubject.name.trim().toLowerCase(),
      payload: {
        id: newSubject.id,
        name: newSubject.name,
        icon_name: newSubject.icon_name,
        color_hex: newSubject.color_hex,
        description: newSubject.description,
        sort_order: newSubject.sort_order,
      },
    });

    if (googleDriveService.isConnected()) {
      googleDriveService.getOrCreateSubjectFolder(newSubject.name).catch(e => {
        console.warn('Could not create subject folder on Google Drive:', newSubject.name, e);
      });
    }
  };

  // 1. Rename Subject Folder
  const handleRenameSubject = async (subjectId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const oldSubject = subjects.find(s => s.id === subjectId || s.name.toLowerCase() === subjectId.toLowerCase());
    const oldName = oldSubject?.name || subjectId;
    const nextSubjects = subjects.map(s => {
      if (s.id === subjectId || s.name.toLowerCase() === subjectId.toLowerCase()) {
        return { ...s, name: trimmed };
      }
      return s;
    });
    const nextAudioItems = audioItems.map(a => {
      if (a.subject_id === subjectId || a.subject_name?.toLowerCase() === oldName.toLowerCase()) {
        return { ...a, subject_name: trimmed };
      }
      return a;
    });
    setSubjects(nextSubjects);
    setAudioItems(nextAudioItems);
    persistSubjects(nextSubjects);
    persistAudioItems(nextAudioItems);

    enqueueAndSync({
      type: 'UPSERT_SUBJECT',
      entityKey: trimmed.toLowerCase(),
      payload: {
        id: oldSubject?.id || subjectId,
        name: trimmed,
        icon_name: oldSubject?.icon_name,
        color_hex: oldSubject?.color_hex,
        description: oldSubject?.description,
        sort_order: oldSubject?.sort_order,
      },
    });

    if (googleDriveService.isConnected()) {
      try {
        const driveFolderId = oldSubject?.google_drive_folder_id || await googleDriveService.getOrCreateSubjectFolder(oldName).catch(() => null);
        if (driveFolderId) {
          await googleDriveService.renameDriveItem(driveFolderId, trimmed);
        }
        await googleDriveService.saveCatalog({ subjects: nextSubjects, audioItems: nextAudioItems });
      } catch (e) {
        console.warn('Failed to rename subject folder on Drive:', e);
      }
    }
  };

  // 2. Duplicate / Make a Copy of Subject Folder
  const handleCopySubject = async (subjectId: string) => {
    const sourceSubject = subjects.find(s => s.id === subjectId || s.name.toLowerCase() === subjectId.toLowerCase());
    if (!sourceSubject) return;

    const newId = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const newName = `${sourceSubject.name} (Copy)`;
    const newSubject: Subject = {
      ...sourceSubject,
      id: newId,
      name: newName,
      sort_order: subjects.length
    };

    const subjectAudios = audioItems.filter(
      a => a.subject_id === sourceSubject.id || a.subject_name?.toLowerCase() === sourceSubject.name.toLowerCase()
    );

    const copiedAudios: AudioItem[] = subjectAudios.map(a => ({
      ...a,
      id: `audio_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      subject_id: newId,
      subject_name: newName,
      title: `${a.title} (Copy)`,
      created_at: new Date().toISOString()
    }));

    const nextSubjects = [...subjects, newSubject];
    const nextAudioItems = [...copiedAudios, ...audioItems];

    setSubjects(nextSubjects);
    setAudioItems(nextAudioItems);
    persistSubjects(nextSubjects);
    persistAudioItems(nextAudioItems);

    enqueueAndSync({
      type: 'UPSERT_SUBJECT',
      entityKey: newName.toLowerCase(),
      payload: {
        id: newSubject.id,
        name: newName,
        icon_name: newSubject.icon_name,
        color_hex: newSubject.color_hex,
        description: newSubject.description,
        sort_order: newSubject.sort_order,
      },
    });

    if (googleDriveService.isConnected()) {
      try {
        const sourceFolderId = sourceSubject.google_drive_folder_id || await googleDriveService.getOrCreateSubjectFolder(sourceSubject.name).catch(() => null);
        if (sourceFolderId) {
          await googleDriveService.copyDriveFolder(sourceFolderId, newName);
        }
        await googleDriveService.saveCatalog({ subjects: nextSubjects, audioItems: nextAudioItems });
      } catch (e) {
        console.warn('Failed to copy subject on Google Drive:', e);
      }
    }
  };

  // 3. Rename Audio Track
  const handleRenameAudio = async (audioId: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const item = audioItems.find(a => a.id === audioId);
    if (!item) return;

    const nextAudioItems = audioItems.map(a => {
      if (a.id === audioId) {
        return { ...a, title: trimmed };
      }
      return a;
    });

    setAudioItems(nextAudioItems);
    persistAudioItems(nextAudioItems);

    enqueueAndSync({
      type: 'RENAME_ITEM',
      entityKey: item.google_drive_file_id || item.id,
      payload: {
        id: item.id,
        google_drive_file_id: item.google_drive_file_id,
        title: trimmed,
        subject_name: item.subject_name,
      },
    });

    if (playbackState.currentAudio?.id === audioId) {
      setPlaybackState(prev => ({
        ...prev,
        currentAudio: prev.currentAudio ? { ...prev.currentAudio, title: trimmed } : null
      }));
    }

    if (googleDriveService.isConnected()) {
      try {
        if (item.google_drive_file_id) {
          await googleDriveService.renameDriveItem(item.google_drive_file_id, trimmed);
        }
        await googleDriveService.saveCatalog({ subjects, audioItems: nextAudioItems });
      } catch (e) {
        console.warn('Failed to rename audio on Drive:', e);
      }
    }
  };

  // 4. Duplicate / Make a Copy of Audio Track
  const handleCopyAudio = async (audioId: string) => {
    const item = audioItems.find(a => a.id === audioId);
    if (!item) return;

    const newId = `audio_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newTitle = `${item.title} (Copy)`;
    const newItem: AudioItem = {
      ...item,
      id: newId,
      title: newTitle,
      created_at: new Date().toISOString()
    };

    const nextAudioItems = [newItem, ...audioItems];
    setAudioItems(nextAudioItems);
    persistAudioItems(nextAudioItems);

    if (googleDriveService.isConnected()) {
      try {
        if (item.google_drive_file_id) {
          const parentFolderId = item.subject_name
            ? await googleDriveService.getOrCreateSubjectFolder(item.subject_name).catch(() => undefined)
            : undefined;
          await googleDriveService.copyDriveFile(item.google_drive_file_id, newTitle, parentFolderId);
        }
        await googleDriveService.saveCatalog({ subjects, audioItems: nextAudioItems });
      } catch (e) {
        console.warn('Failed to copy audio on Drive:', e);
      }
    }
  };

  // 5. Move Audio Track to another Subject Folder
  const handleMoveAudio = async (audioId: string, targetSubjectId: string) => {
    const item = audioItems.find(a => a.id === audioId);
    const targetSubject = subjects.find(s => s.id === targetSubjectId || s.name.toLowerCase() === targetSubjectId.toLowerCase());
    if (!item || !targetSubject) return;

    const oldSubjectName = item.subject_name;
    const nextAudioItems = audioItems.map(a => {
      if (a.id === audioId) {
        return {
          ...a,
          subject_id: targetSubject.id,
          subject_name: targetSubject.name
        };
      }
      return a;
    });

    setAudioItems(nextAudioItems);
    persistAudioItems(nextAudioItems);

    enqueueAndSync({
      type: 'MOVE_ITEM',
      entityKey: item.google_drive_file_id || item.id,
      payload: {
        id: item.id,
        google_drive_file_id: item.google_drive_file_id,
        title: item.title,
        subject_name: targetSubject.name,
      },
    });

    if (playbackState.currentAudio?.id === audioId) {
      setPlaybackState(prev => ({
        ...prev,
        currentAudio: prev.currentAudio ? {
          ...prev.currentAudio,
          subject_id: targetSubject.id,
          subject_name: targetSubject.name
        } : null
      }));
    }

    if (googleDriveService.isConnected() && item.google_drive_file_id) {
      try {
        const oldParentId = oldSubjectName
          ? await googleDriveService.getOrCreateSubjectFolder(oldSubjectName).catch(() => undefined)
          : undefined;
        const newParentId = await googleDriveService.getOrCreateSubjectFolder(targetSubject.name).catch(() => undefined);
        if (newParentId) {
          await googleDriveService.moveDriveFile(item.google_drive_file_id, oldParentId, newParentId);
        }
        await googleDriveService.saveCatalog({ subjects, audioItems: nextAudioItems });
      } catch (e) {
        console.warn('Failed to move audio on Drive:', e);
      }
    }
  };

  const runSubjectDeletionInBackground = async (
    taskId: string,
    subjectName: string,
    deleteRecordings: boolean,
    nextSubjects: Subject[],
    nextAudioItems: AudioItem[],
    toDeleteAudio: AudioItem[]
  ) => {
    try {
      // 1. Local IndexedDB clean up if deleting recordings
      if (deleteRecordings && toDeleteAudio.length > 0) {
        updateSyncTask(taskId, {
          stageMessage: `Cleaning up ${toDeleteAudio.length} local audio note${toDeleteAudio.length > 1 ? 's' : ''}...`,
          progressPercent: 35
        });
        for (const item of toDeleteAudio) {
          audioStorage.deleteAudioBlob(item.id).catch(() => {});
          bridge.removeOfflineDownload(item.id);
        }
      }

      // 2. Google Drive two-way deletion and sync
      const syncCheck = networkService.canSync(userSettings.offline_sync_wifi_only);
      if (googleDriveService.isConnected() && !syncCheck.allowed && syncCheck.reason === 'wifi_only_on_cellular') {
        updateSyncTask(taskId, {
          stageMessage: 'Folder deleted locally. Cloud sync deferred for Wi-Fi...',
          progressPercent: 100,
          status: 'completed'
        });
        showSyncToast({
          type: 'wifi_only_paused',
          title: 'Folder Deleted Locally',
          message: `Folder "${subjectName}" deleted on device. Drive sync deferred until connected to Wi-Fi.`,
          durationMs: 5000
        });
      } else if (googleDriveService.isConnected()) {
        updateSyncTask(taskId, {
          stageMessage: 'Deleting folder from Google Drive...',
          progressPercent: deleteRecordings ? 55 : 45
        });

        let targetFolderId: string | undefined;
        if (!deleteRecordings && nextSubjects.length > 0) {
          const fallbackSubject = nextSubjects.find(s => s.name.toLowerCase() === 'general') || nextSubjects[0];
          targetFolderId = await googleDriveService.getOrCreateSubjectFolder(fallbackSubject.name);
        }

        await googleDriveService.deleteSubjectFolder(subjectName, {
          deleteFiles: deleteRecordings || nextSubjects.length === 0,
          moveToFolderId: targetFolderId
        });

        updateSyncTask(taskId, {
          stageMessage: 'Updating cloud catalog...',
          progressPercent: 78
        });

        await googleDriveService.saveCatalog({
          subjects: nextSubjects,
          audioItems: nextAudioItems
        });

        updateSyncTask(taskId, {
          stageMessage: 'Syncing Drive changes...',
          progressPercent: 92
        });

        const driveData = await googleDriveService.fetchDriveData(nextSubjects);
        if (driveData) {
          if (driveData.audioItems) {
            setAudioItems(driveData.audioItems.map(item => playCountService.mergeAudioItem(item)));
          }
          if (driveData.subjects && driveData.subjects.length > 0) {
            setSubjects(driveData.subjects);
          }
        }
      } else {
        updateSyncTask(taskId, {
          progressPercent: 100
        });
      }

      const info = await bridge.getStorageInfoAsync();
      setStorageInfo(info);

      updateSyncTask(taskId, {
        stageMessage: 'Folder deleted and Drive synchronized',
        progressPercent: 100,
        status: 'completed'
      });

      // Auto-dismiss after 3.2 seconds
      setTimeout(() => {
        dismissSyncTask(taskId);
      }, 3200);
    } catch (err: any) {
      console.error('Error during background subject deletion:', err);
      updateSyncTask(taskId, {
        stageMessage: `Drive deletion error: ${err.message || 'Check connection'}`,
        progressPercent: 100,
        status: 'error',
        errorMessage: err.message || 'Deletion failed'
      });
    }
  };

  const handleDeleteSubject = async (
    subjectId: string,
    options?: { deleteRecordings?: boolean }
  ) => {
    const targetSubject = subjects.find(
      s => s.id === subjectId || s.name.toLowerCase() === subjectId.toLowerCase()
    );
    if (!targetSubject) return;

    const subjectName = targetSubject.name;
    const deleteRecordings = !!options?.deleteRecordings;

    // 1. Immediate optimistic UI and local persistence update (instant feedback, never blocks UI)
    const nextSubjects = subjects.filter(
      s => s.id !== targetSubject.id && s.name.toLowerCase() !== subjectName.toLowerCase()
    );
    setSubjects(nextSubjects);

    let nextAudioItems: AudioItem[] = [];
    const toDeleteAudio = audioItems.filter(
      a => a.subject_id === targetSubject.id || a.subject_name?.toLowerCase() === subjectName.toLowerCase()
    );

    if (deleteRecordings || nextSubjects.length === 0) {
      nextAudioItems = audioItems.filter(
        a => a.subject_id !== targetSubject.id && a.subject_name?.toLowerCase() !== subjectName.toLowerCase()
      );
      setAudioItems(nextAudioItems);
    } else {
      const fallbackSubject = nextSubjects.find(s => s.name.toLowerCase() === 'general') || nextSubjects[0];
      nextAudioItems = audioItems.map(a => {
        if (a.subject_id === targetSubject.id || a.subject_name?.toLowerCase() === subjectName.toLowerCase()) {
          return {
            ...a,
            subject_id: fallbackSubject.id,
            subject_name: fallbackSubject.name
          };
        }
        return a;
      });
      setAudioItems(nextAudioItems);
    }

    persistSubjects(nextSubjects);
    persistAudioItems(nextAudioItems);

    enqueueAndSync({
      type: 'DELETE_SUBJECT',
      entityKey: targetSubject.id,
      payload: { id: targetSubject.id, name: subjectName },
    });
    if (deleteRecordings) {
      for (const delAudio of toDeleteAudio) {
        enqueueAndSync({
          type: 'DELETE_ITEM',
          entityKey: delAudio.google_drive_file_id || delAudio.id,
          payload: { id: delAudio.id, google_drive_file_id: delAudio.google_drive_file_id },
        });
      }
    }

    // 2. Register non-blocking active sync task with progress bar
    const taskId = `task-del-subj-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const initialTask: ActiveSyncTask = {
      id: taskId,
      type: 'delete_folder',
      title: `Deleting "${subjectName}"`,
      targetName: subjectName,
      stageMessage: 'Removing folder and cleaning up offline notes...',
      progressPercent: 20,
      status: 'running',
      timestamp: Date.now()
    };
    setActiveSyncTasks(prev => [initialTask, ...prev]);

    // 3. Sturdily complete deletion & Drive synchronization in the background
    return runSubjectDeletionInBackground(
      taskId,
      subjectName,
      deleteRecordings,
      nextSubjects,
      nextAudioItems,
      toDeleteAudio
    );
  };

  const runAudioDeletionInBackground = async (
    taskId: string,
    itemToDelete: AudioItem,
    nextAudioItems: AudioItem[]
  ) => {
    try {
      await audioStorage.deleteAudioBlob(itemToDelete.id).catch(() => {});
      bridge.removeOfflineDownload(itemToDelete.id);
      googleDriveService.markDeletedTombstone(itemToDelete.id);
      if (itemToDelete.google_drive_file_id) {
        googleDriveService.markDeletedTombstone(itemToDelete.google_drive_file_id);
      }
      enqueueAndSync({
        type: 'DELETE_ITEM',
        entityKey: itemToDelete.google_drive_file_id || itemToDelete.id,
        payload: {
          id: itemToDelete.id,
          google_drive_file_id: itemToDelete.google_drive_file_id,
        },
      });

      const syncCheck = networkService.canSync(userSettings.offline_sync_wifi_only);
      if (googleDriveService.isConnected() && !syncCheck.allowed && syncCheck.reason === 'wifi_only_on_cellular') {
        updateSyncTask(taskId, {
          stageMessage: 'Audio deleted locally. Cloud sync deferred for Wi-Fi...',
          progressPercent: 100,
          status: 'completed'
        });
        showSyncToast({
          type: 'wifi_only_paused',
          title: 'Audio Deleted Locally',
          message: `Note "${itemToDelete.title}" deleted on device. Drive sync deferred until connected to Wi-Fi.`,
          durationMs: 5000
        });
      } else if (googleDriveService.isConnected()) {
        updateSyncTask(taskId, {
          stageMessage: 'Deleting audio note from Google Drive...',
          progressPercent: 55
        });

        await googleDriveService.deleteAudio(itemToDelete.google_drive_file_id || '', {
          title: itemToDelete.title,
          subjectName: itemToDelete.subject_name
        });

        updateSyncTask(taskId, {
          stageMessage: 'Updating cloud catalog...',
          progressPercent: 82
        });

        await googleDriveService.saveCatalog({ subjects, audioItems: nextAudioItems });

        updateSyncTask(taskId, {
          stageMessage: 'Syncing Drive changes...',
          progressPercent: 92
        });

        const driveData = await googleDriveService.fetchDriveData(subjects);
        if (driveData) {
          if (driveData.audioItems) {
            setAudioItems(driveData.audioItems.map(item => playCountService.mergeAudioItem(item)));
          }
          if (driveData.subjects && driveData.subjects.length > 0) {
            setSubjects(driveData.subjects);
          }
        }
      } else {
        updateSyncTask(taskId, {
          progressPercent: 100
        });
      }

      const info = await bridge.getStorageInfoAsync();
      setStorageInfo(info);

      updateSyncTask(taskId, {
        stageMessage: 'Audio note deleted and Drive synchronized',
        progressPercent: 100,
        status: 'completed'
      });

      setTimeout(() => {
        dismissSyncTask(taskId);
      }, 3000);
    } catch (err: any) {
      console.error('Error during background audio deletion:', err);
      updateSyncTask(taskId, {
        stageMessage: `Drive deletion error: ${err.message || 'Check connection'}`,
        progressPercent: 100,
        status: 'error',
        errorMessage: err.message || 'Deletion failed'
      });
    }
  };

  const handleDeleteAudio = async (audioId: string) => {
    const itemToDelete = audioItems.find(a => a.id === audioId);
    if (!itemToDelete) return;

    // 1. Optimistic UI and local storage update
    const nextAudioItems = audioItems.filter(a => a.id !== audioId);
    setAudioItems(nextAudioItems);
    persistAudioItems(nextAudioItems);

    if (playbackState.currentAudio?.id === audioId) {
      handleDismissPlayer();
    }

    // 2. Register non-blocking active sync task with progress bar
    const taskId = `task-del-audio-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const initialTask: ActiveSyncTask = {
      id: taskId,
      type: 'delete_audio',
      title: `Deleting "${itemToDelete.title}"`,
      targetName: itemToDelete.title,
      stageMessage: 'Removing note from device storage...',
      progressPercent: 25,
      status: 'running',
      timestamp: Date.now()
    };
    setActiveSyncTasks(prev => [initialTask, ...prev]);

    return runAudioDeletionInBackground(taskId, itemToDelete, nextAudioItems);
  };

  const handleNavigateToAccount = (section: 'data-meter' | null = null) => {
    setProfileFocusState((prev) => ({
      section,
      key: section ? prev.key + 1 : prev.key,
    }));
    setCurrentTab('profile');
  };

  // Double-Back Management
  const lastBackPressTimeRef = useRef<number>(0);

  const handleGlobalBackPress = useCallback((): boolean => {
    // Priority 1: If FullScreenPlayer is open, close it
    if (isFullScreenPlayerOpen) {
      setIsFullScreenPlayerOpen(false);
      return true;
    }

    // Priority 1 & 2: Delegate to LibraryTab back handler (closes open modal, overflow menu, search bar, selection mode, or folder view)
    if (typeof (window as any).__smritiLibraryBackHandler === 'function') {
      const handled = (window as any).__smritiLibraryBackHandler();
      if (handled) {
        return true;
      }
    }

    // Priority 2: If on non-library tab, return to root Homepage
    if (currentTab !== 'library' && currentTab !== 'home') {
      setSelectedSubjectForLibrary(null);
      setForceResetLibraryRootKey(k => k + 1);
      setCurrentTab('library');
      return true;
    }

    // Priority 3: On root Homepage, double-back within 2000ms exits app
    const now = Date.now();
    if (now - lastBackPressTimeRef.current < 2000) {
      toastService.dismiss();
      bridge.exitApp();
      return false; // Exit app
    }

    // First back press on root homepage: show sleek Obsidian Dark micro-toast
    lastBackPressTimeRef.current = now;
    toastService.show({
      title: 'Press back again to exit.',
      section: 'neutral',
      duration: 2000
    });
    return true;
  }, [isFullScreenPlayerOpen, currentTab]);

  useEffect(() => {
    // Register global window bridge hook for Android MainActivity.kt
    (window as any).handleSmritiBackPress = handleGlobalBackPress;

    // Handle browser / PWA history back navigation
    const handlePopState = () => {
      const handled = handleGlobalBackPress();
      if (handled) {
        // Push state again so next back press will also be caught
        window.history.pushState(null, '', window.location.pathname);
      }
    };
    const isOAuthCallback =
      window.location.search.includes('code=') ||
      window.location.hash.includes('access_token=');
    if (!isOAuthCallback) {
      window.history.pushState(null, '', window.location.pathname);
    }
    window.addEventListener('popstate', handlePopState);

    return () => {
      delete (window as any).handleSmritiBackPress;
      window.removeEventListener('popstate', handlePopState);
    };
  }, [handleGlobalBackPress]);

  // Remote Admin Account Suspension Screen
  if (isUserBlocked) {
    return (
      <div className="fixed inset-0 w-full h-full h-[100dvh] max-h-[100dvh] bg-[#FAF5EE] text-[#2C2623] flex flex-col justify-center items-center p-6 select-none font-sans z-50">
        <div className="w-full max-w-sm bg-white rounded-3xl p-6 sm:p-7 border border-rose-200 shadow-2xl flex flex-col items-center text-center space-y-4 animate-in fade-in zoom-in-95 duration-200">
          <div className="size-16 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shadow-xs">
            <ShieldAlert size={32} />
          </div>
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">Access Suspended</h2>
            <p className="text-xs text-slate-600 leading-relaxed font-medium">
              {blockedReason}
            </p>
          </div>
          <div className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 text-left space-y-1">
            <span className="font-semibold block text-slate-800">Need Help?</span>
            <p>If you believe this suspension is in error, please reach out to your administrator or teacher with your registered email.</p>
          </div>
          <button
            onClick={() => {
              try {
                localStorage.removeItem('smriti_blocked_user');
                localStorage.removeItem('smriti_blocked_reason');
                googleDriveService.disconnect();
                setIsDriveConnected(false);
                purgeLegacyGuestKeys();
              } catch {
                // Ignore
              }
              setIsUserBlocked(false);
            }}
            className="w-full py-2.5 px-4 rounded-full bg-[#241F3B] hover:bg-[#302A4E] text-white text-xs font-semibold transition-all cursor-pointer shadow-md active:scale-95"
          >
            Switch Google Account
          </button>
        </div>
      </div>
    );
  }

  // Vedic Welcome & Google Drive Onboarding Gateway
  if (!isDriveConnected) {
    return (
      <AuthScreen
        onAuthenticated={() => {
          setIsDriveConnected(true);
          purgeLegacyGuestKeys();
          handleSyncDrive().catch(() => {});
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[var(--smriti-canvas)] text-[var(--smriti-ink)] flex flex-col font-sans select-none">
      {/* Background Sync Banner */}
      <BackgroundSyncBanner
        tasks={activeSyncTasks}
        onDismissTask={dismissSyncTask}
        onRetryTask={handleRetryTask}
      />

      {/* Unified High-Contrast Obsidian Dark Notification System */}
      <ToastContainer
        hasMiniPlayer={Boolean(!isFullScreenPlayerOpen && playbackState.currentAudio)}
        isFullScreenPlayerOpen={isFullScreenPlayerOpen}
      />

      {/* Active Tab Screen (Code-Split + ErrorBoundary Protected) */}
      <main className={`flex-1 w-full max-w-md mx-auto ${playbackState.currentAudio ? 'pb-36 sm:pb-40' : 'pb-24'}`}>
        <ErrorBoundary scopeName="SMRITI Workspace">
          <Suspense fallback={<LibraryHydrationSkeleton />}>
            {(currentTab === 'library' || currentTab === 'home') && (
              <LibraryTab
                audioItems={audioItems}
                subjects={subjects}
                initialSubjectId={selectedSubjectForLibrary}
                forceResetRootKey={forceResetLibraryRootKey}
                playbackState={playbackState}
                userSettings={userSettings}
                isDriveConnected={isDriveConnected}
                isSyncingDrive={isSyncingDrive}
                syncState={computedSyncState}
                onSyncDrive={handleSyncDrive}
                onConnectDrive={handleConnectDrive}
                onTogglePlay={handleTogglePlay}
                onSeek={handleSeek}
                onSetSpeed={handleSetSpeed}
                onPlayAudio={handlePlayAudio}
                onPlayQueue={handlePlayQueue}
                onToggleFavorite={handleToggleFavorite}
                onToggleOffline={handleToggleOffline}
                onGoToRecord={() => setCurrentTab('record')}
                onNavigateToAccount={() => handleNavigateToAccount()}
                onOpenMobileDataMeter={() => handleNavigateToAccount('data-meter')}
                onCreateSubject={handleCreateSubject}
                onRenameSubject={handleRenameSubject}
                onCopySubject={handleCopySubject}
                onDeleteSubject={handleDeleteSubject}
                onRenameAudio={handleRenameAudio}
                onCopyAudio={handleCopyAudio}
                onMoveAudio={handleMoveAudio}
                onDeleteAudio={handleDeleteAudio}
                onSaveAudio={handleSaveAudio}
                onUpdateTrimmedAudio={async (audioId, trimmedBlob, durationSeconds, peaks) => {
                  await audioStorage.enforceLRUEviction(userSettings.cache_limit_mb || 250, trimmedBlob.size);
                  const existing = audioItems.find((a) => a.id === audioId);
                  await audioStorage.saveAudioBlob(audioId, trimmedBlob, {
                    isPinned: Boolean(existing?.is_downloaded_offline),
                  });
                  setAudioItems((prev) => {
                    const updated = prev.map((a) =>
                      a.id === audioId
                        ? {
                            ...a,
                            duration_seconds: Math.round(durationSeconds),
                            file_size_bytes: trimmedBlob.size,
                            waveform_peaks: peaks,
                          }
                        : a
                    );
                    persistAudioItems(updated);
                    return updated;
                  });
                  bridge.getStorageInfoAsync().then(setStorageInfo).catch(() => {});
                }}
                onUpdateSettings={handleUpdateSettings}
              />
            )}

            {currentTab === 'downloads' && (
              <DownloadsTab
                audioItems={audioItems}
                playbackState={playbackState}
                storageInfo={storageInfo}
                cacheLimitMb={userSettings.cache_limit_mb}
                onChangeCacheLimitMb={(mb) => handleUpdateSettings({ cache_limit_mb: mb })}
                onClearStreamingCache={() => handleClearCache(false)}
                isDriveConnected={isDriveConnected}
                isSyncingDrive={isSyncingDrive}
                onConnectDrive={handleConnectDrive}
                onSyncDrive={handleSyncDrive}
                onSyncItemToDrive={handleSyncItemToDrive}
                onToggleOffline={handleToggleOffline}
                onDeleteAllDownloads={handleDeleteAllDownloads}
                onPlayAudio={handlePlayAudio}
                onNavigateToLibrary={handleNavigateToLibrary}
              />
            )}

            {currentTab === 'progress' && (
              <ProgressTab
                dailyStats={dailyStats}
                audioItems={audioItems}
                revisionItems={revisionItems}
                dailyGoalMinutes={userSettings.daily_listening_goal_minutes}
                onPlayAudio={(audio) => handlePlayAudio(audio, audioItems, undefined, true)}
              />
            )}

            {currentTab === 'record' && (
              <RecordTab
                subjects={subjects}
                onSaveAudio={handleSaveAudio}
                onCancel={() => setCurrentTab('library')}
                isDriveConnected={isDriveConnected}
                onConnectDrive={handleConnectDrive}
              />
            )}

            {currentTab === 'profile' && (
              <ProfileTab
                userSettings={userSettings}
                storageInfo={storageInfo}
                audioItems={audioItems}
                revisionItems={revisionItems}
                dailyStats={dailyStats}
                isDriveConnected={isDriveConnected}
                isSyncingDrive={isSyncingDrive}
                syncTelemetry={{
                  pendingCount: pendingOutboxCount,
                  lastSyncedAt: lastCloudSyncAt,
                  lastError: lastCloudSyncError,
                }}
                focusSection={profileFocusState.section}
                focusTriggerKey={profileFocusState.key}
                onUpdateSettings={handleUpdateSettings}
                onConnectDrive={handleConnectDrive}
                onDisconnectDrive={handleDisconnectDrive}
                onSyncDrive={handleSyncDrive}
                onConnectWithToken={handleConnectWithToken}
                onClearCache={handleClearCache}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Full-Screen Study Player Modal */}
      {isFullScreenPlayerOpen && (
        <ErrorBoundary scopeName="Studio Player" onReset={() => setIsFullScreenPlayerOpen(false)}>
          <Suspense fallback={null}>
            <FullScreenPlayer
              playbackState={playbackState}
              playbackQueue={playbackQueue}
              currentQueueIndex={currentQueueIndex}
              audioQueue={playbackQueue.length > 0 ? playbackQueue : audioItems}
              subjects={subjects}
              onSelectTrack={(track, index) => {
                handlePlayQueue(playbackQueue.length > 0 ? playbackQueue : [track], index ?? 0, false);
              }}
              onClose={() => setIsFullScreenPlayerOpen(false)}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onSeekRelative={handleSeekRelative}
              onSetSpeed={handleSetSpeed}
              onToggleRepeat={handleToggleRepeat}
              onToggleABLoop={handleToggleABLoop}
              onSetSleepTimer={handleSetSleepTimer}
              onToggleFavorite={handleToggleFavorite}
              onToggleOffline={handleToggleOffline}
              onNext={handleNextTrack}
              onPrevious={handlePreviousTrack}
              onAddBookmark={handleAddBookmark}
              onRemoveBookmark={handleRemoveBookmark}
              audioEffects={userSettings.audio_effects}
              onUpdateAudioEffects={(fxUpdates) =>
                handleUpdateSettings({
                  audio_effects: {
                    eqPreset: userSettings.audio_effects?.eqPreset || 'voice_clarity',
                    skipSilence: Boolean(userSettings.audio_effects?.skipSilence),
                    loudnessBoost: Boolean(userSettings.audio_effects?.loudnessBoost),
                    noiseReductionLevel: userSettings.audio_effects?.noiseReductionLevel || 'balanced',
                    normalizeOnSave: userSettings.audio_effects?.normalizeOnSave ?? true,
                    ...fxUpdates,
                  },
                })
              }
              onMarkLearned={handleMarkTrackLearned}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Bottom Navigation with Beautifully Attached Telegram-Style Compact Player */}
      <Navigation
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        isPlaying={playbackState.isPlaying}
        onTogglePlay={handleTogglePlay}
        attachedPlayer={
          !isFullScreenPlayerOpen && playbackState.currentAudio ? (
            <MiniPlayer
              playbackState={playbackState}
              audioQueue={playbackQueue.length > 0 ? playbackQueue : audioItems}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onSeekRelative={handleSeekRelative}
              onOpenFullScreen={() => setIsFullScreenPlayerOpen(true)}
              onCycleSpeed={handleCycleSpeed}
              onSetSpeed={handleSetSpeed}
              onDismiss={handleDismissPlayer}
              onSelectTrack={(track) => handlePlayAudio(track)}
              onNextTrack={handleNextTrack}
              onPreviousTrack={handlePreviousTrack}
              onToggleRepeat={handleToggleRepeat}
              onToggleFavorite={handleToggleFavorite}
              onToggleOffline={handleToggleOffline}
            />
          ) : undefined
        }
      />
    </div>
  );
};
