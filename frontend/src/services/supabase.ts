import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AudioItem, Subject, RevisionItem, DailyStudyStats, UserSettings, UserStatus } from '../types';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl && supabaseAnonKey && !supabaseUrl.includes('placeholder')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

// Default foundational subject for academic organization
export const DEFAULT_SUBJECTS: Subject[] = [
  { id: 'general', name: 'General', icon_name: 'BookOpen', color_hex: '#241F3B', description: 'General study & lecture notes', sort_order: 1 },
];

export const DEMO_SUBJECTS: Subject[] = DEFAULT_SUBJECTS;
export const DEMO_AUDIO_ITEMS: AudioItem[] = [];
export const DEMO_REVISION_ITEMS: RevisionItem[] = [];
export const DEMO_DAILY_STATS: DailyStudyStats[] = [];

export const DEFAULT_USER_SETTINGS: UserSettings = {
  daily_listening_goal_minutes: 30,
  default_playback_speed: 1.0,
  auto_rewind_seconds: 5,
  cache_limit_mb: 250,
  theme_mode: 'light',
  offline_sync_wifi_only: true,
  show_mobile_data_meter: true,
  audio_effects: {
    eqPreset: 'voice_clarity',
    skipSilence: false,
    loudnessBoost: false,
    noiseReductionLevel: 'balanced',
    normalizeOnSave: true,
  },
};

// Account-Scoped Settings Persistence //

export const THEME_SCHEMA_V2_KEY = 'smriti_theme_schema_v2';

export function normalizeThemeMode(
  rawMode: unknown,
  isV2Migrated: boolean
): 'light' | 'dark' {
  if (!isV2Migrated) {
    // Migrate pre-v2 legacy 'dark' or 'system' defaults cleanly to Crisp White Light UI
    return 'light';
  }
  return rawMode === 'dark' ? 'dark' : 'light';
}

export function getSettingsStorageKey(userId?: string | null): string {
  const uid = userId && userId.trim() ? userId.trim() : 'local';
  return `smriti_settings_${uid}`;
}

export function loadUserSettings(userId?: string | null): UserSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_USER_SETTINGS };
  const scopedKey = getSettingsStorageKey(userId);
  try {
    const isV2Migrated = localStorage.getItem(THEME_SCHEMA_V2_KEY) === '1';
    const raw =
      localStorage.getItem(scopedKey) ||
      localStorage.getItem('smriti_settings') ||
      localStorage.getItem('smriti_user_settings');
    const parsed = raw ? JSON.parse(raw) : {};
    const merged: UserSettings = {
      ...DEFAULT_USER_SETTINGS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
    merged.theme_mode = normalizeThemeMode(merged.theme_mode, isV2Migrated);

    if (!isV2Migrated) {
      localStorage.setItem(THEME_SCHEMA_V2_KEY, '1');
      localStorage.setItem('smriti_theme_mode', merged.theme_mode);
      if (raw) {
        const migratedJson = JSON.stringify(merged);
        localStorage.setItem(scopedKey, migratedJson);
        localStorage.setItem('smriti_user_settings', migratedJson);
        if (localStorage.getItem('smriti_settings')) {
          localStorage.setItem('smriti_settings', migratedJson);
        }
      }
    }
    return merged;
  } catch {
    // Ignore parse errors
  }
  return { ...DEFAULT_USER_SETTINGS };
}

export function saveUserSettings(settings: UserSettings, userId?: string | null): void {
  if (typeof localStorage === 'undefined') return;
  const scopedKey = getSettingsStorageKey(userId);
  const normalized: UserSettings = {
    ...settings,
    theme_mode: settings.theme_mode === 'dark' ? 'dark' : 'light',
  };
  try {
    const json = JSON.stringify(normalized);
    localStorage.setItem(scopedKey, json);
    // Keep legacy key mirrored so older background utilities stay consistent
    localStorage.setItem('smriti_user_settings', json);
    localStorage.setItem(THEME_SCHEMA_V2_KEY, '1');
    localStorage.setItem('smriti_theme_mode', normalized.theme_mode);
  } catch {
    // Ignore quota errors
  }
}

// Data Export Utilities //

export function exportDataAsJSON(data: {
  audioItems: AudioItem[];
  revisions: RevisionItem[];
  dailyStats: DailyStudyStats[];
  settings: UserSettings;
}) {
  const exportPayload = {
    exported_at: new Date().toISOString(),
    platform: 'SMRITI Educational Platform',
    version: '2.0.0',
    ...data
  };

  const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smriti-study-export-${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportDataAsCSV(dailyStats: DailyStudyStats[]) {
  const headers = ['Date', 'Listening_Seconds', 'Listening_Minutes', 'Completed_Plays', 'Assessments_Taken', 'Successful_Recalls'];
  const rows = dailyStats.map(s => [
    s.study_date,
    s.total_listening_seconds,
    (s.total_listening_seconds / 60).toFixed(1),
    s.completed_plays,
    s.assessments_taken,
    s.successful_recalls
  ]);

  const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smriti-daily-exposure-${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// Unified Google OAuth + Encrypted Drive Token Vault Helpers (App + Web + PWA) //

export async function signInWithGooglePKCE(): Promise<void> {
  if (!supabase?.auth?.signInWithOAuth) {
    throw new Error('Supabase Auth is not configured.');
  }

  const redirectTo =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://smriti.pages.dev';

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      scopes: 'https://www.googleapis.com/auth/drive.file email profile',
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
    },
  });

  if (error) throw error;
}

export async function signInWithGoogleIdTokenNative(idToken: string): Promise<boolean> {
  if (!supabase?.auth?.signInWithIdToken || !idToken) return false;
  try {
    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: 'google',
      token: idToken,
    });
    if (error) {
      console.warn('[Supabase] Native ID token sign-in notice:', error.message);
      return false;
    }
    return Boolean(data?.session?.user);
  } catch (err) {
    console.warn('[Supabase] Native ID token sign-in exception:', err);
    return false;
  }
}

export async function signOutSupabase(): Promise<void> {
  clearSupabaseSyncCursor();
  if (!supabase?.auth?.signOut) return;
  try {
    await supabase.auth.signOut();
  } catch {
    // Ignore sign-out errors when offline
  }
}

export interface BootstrappedWorkspace {
  serverTime?: string;
  hasChanges?: boolean;
  profile: Record<string, any> | null;
  settings: Partial<UserSettings> | null;
  subjects: Array<Subject & { deleted_at?: string | null }>;
  audioItems: Array<AudioItem & { deleted_at?: string | null; updated_at?: string | null }>;
  revisionItems: RevisionItem[];
  dailyStats: DailyStudyStats[];
}

export interface WorkspaceDeltaPushPayload {
  subjects?: Array<Partial<Subject> & { name: string }>;
  audioUpserts?: Array<Partial<AudioItem> & { title?: string }>;
  deletedAudioIds?: string[];
  deletedDriveIds?: string[];
  deletedSubjectIds?: string[];
  revisions?: Array<Partial<RevisionItem> & { id: string }>;
  settings?: UserSettings | null;
  dailyStats?: DailyStudyStats[];
}

const SYNC_CURSOR_PREFIX = 'smriti_supabase_sync_cursor_';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let deltaRpcUnavailable = false;
let inFlightBootstrap: Promise<BootstrappedWorkspace | null> | null = null;
let inFlightDeltaPull: Promise<{
  hasChanges: boolean;
  serverTime?: string;
  workspace: BootstrappedWorkspace | null;
  authRequired?: boolean;
}> | null = null;

export function getSyncCursorStorageKey(userId?: string | null): string {
  const uid = userId && userId.trim() ? userId.trim() : 'default';
  return `${SYNC_CURSOR_PREFIX}${uid}`;
}

export function loadSupabaseSyncCursor(userId?: string | null): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(getSyncCursorStorageKey(userId));
  } catch {
    return null;
  }
}

export function saveSupabaseSyncCursor(serverTime: string, userId?: string | null): void {
  if (typeof localStorage === 'undefined' || !serverTime) return;
  try {
    localStorage.setItem(getSyncCursorStorageKey(userId), serverTime);
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSupabaseSyncCursor(userId?: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (userId) {
      localStorage.removeItem(getSyncCursorStorageKey(userId));
      return;
    }
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(SYNC_CURSOR_PREFIX)) {
        toRemove.push(key);
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

export async function getSupabaseSyncStatus(): Promise<'active' | 'auth_required' | 'unconfigured'> {
  if (!isSupabaseConfigured || !supabase?.auth?.getSession) return 'unconfigured';
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user ? 'active' : 'auth_required';
  } catch {
    return 'auth_required';
  }
}

function normalizeBootstrappedPayload(data: any): BootstrappedWorkspace {
  const normalizedSettings = data?.settings
    ? {
        ...data.settings,
        theme_mode: data.settings.theme_mode === 'dark' ? ('dark' as const) : ('light' as const),
      }
    : null;

  return {
    serverTime: typeof data?.server_time === 'string' ? data.server_time : undefined,
    hasChanges: typeof data?.has_changes === 'boolean' ? data.has_changes : true,
    profile: data?.profile || null,
    settings: normalizedSettings,
    subjects: Array.isArray(data?.subjects) ? data.subjects : [],
    audioItems: Array.isArray(data?.audio_items) ? data.audio_items : [],
    revisionItems: Array.isArray(data?.revision_schedule) ? data.revision_schedule : [],
    dailyStats: Array.isArray(data?.daily_statistics) ? data.daily_statistics : [],
  };
}

function isRpcMissingError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    msg.includes('could not find the function') ||
    (msg.includes('function ') && msg.includes('does not exist'))
  );
}

export async function bootstrapWorkspaceFromSupabase(): Promise<BootstrappedWorkspace | null> {
  if (!supabase?.rpc || !supabase?.auth?.getSession) return null;
  if (inFlightBootstrap) return inFlightBootstrap;

  inFlightBootstrap = (async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) {
        return null;
      }
      const { data, error } = await supabase.rpc('rpc_bootstrap_user_workspace');
      if (error || !data) {
        return null;
      }
      const normalized = normalizeBootstrappedPayload(data);
      if (normalized.serverTime) {
        saveSupabaseSyncCursor(normalized.serverTime, userId);
      }
      return normalized;
    } catch (err) {
      console.warn('[Supabase] Workspace bootstrap notice:', err);
      return null;
    } finally {
      inFlightBootstrap = null;
    }
  })();

  return inFlightBootstrap;
}

/**
 * Scalable incremental workspace pull:
 * Sends `p_since` cursor (~85-byte no-op response when unchanged) and falls back cleanly
 * to `rpc_bootstrap_user_workspace()` before migration `20261206000001` is applied.
 */
export async function pullWorkspaceDeltaFromSupabase(options?: {
  forceFull?: boolean;
}): Promise<{
  ok: boolean;
  hasChanges: boolean;
  serverTime?: string;
  workspace: BootstrappedWorkspace | null;
  authRequired?: boolean;
  error?: string;
}> {
  if (!supabase?.rpc || !supabase?.auth?.getSession) {
    return { ok: false, hasChanges: false, workspace: null, error: 'Supabase not configured' };
  }
  if (inFlightDeltaPull && !options?.forceFull) {
    return inFlightDeltaPull as any;
  }

  const run = async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) {
        return { ok: false, hasChanges: false, workspace: null, authRequired: true };
      }

      if (deltaRpcUnavailable) {
        const full = await bootstrapWorkspaceFromSupabase();
        return {
          ok: Boolean(full),
          hasChanges: Boolean(full),
          serverTime: full?.serverTime,
          workspace: full,
          error: full ? undefined : 'Failed bootstrapping Supabase workspace',
        };
      }

      const since = options?.forceFull ? null : loadSupabaseSyncCursor(userId);
      const { data, error } = await supabase.rpc('rpc_pull_workspace_changes', {
        p_since: since,
      });

      if (error) {
        if (isRpcMissingError(error)) {
          deltaRpcUnavailable = true;
          const full = await bootstrapWorkspaceFromSupabase();
          return {
            ok: Boolean(full),
            hasChanges: Boolean(full),
            serverTime: full?.serverTime,
            workspace: full,
            error: full ? undefined : 'Failed bootstrapping Supabase workspace',
          };
        }
        return { ok: false, hasChanges: false, workspace: null, error: error.message };
      }

      if (!data) {
        return { ok: false, hasChanges: false, workspace: null, error: 'Empty workspace pull response' };
      }

      const serverTime = typeof data.server_time === 'string' ? data.server_time : undefined;
      if (serverTime) {
        saveSupabaseSyncCursor(serverTime, userId);
      }

      if (data.has_changes === false) {
        return { ok: true, hasChanges: false, serverTime, workspace: null };
      }

      const workspace = normalizeBootstrappedPayload(data);
      return { ok: true, hasChanges: true, serverTime, workspace };
    } catch (err: any) {
      console.warn('[Supabase] Incremental workspace pull notice:', err);
      return { ok: false, hasChanges: false, workspace: null, error: err?.message || 'Workspace pull failed' };
    } finally {
      inFlightDeltaPull = null;
    }
  };

  if (!options?.forceFull) {
    inFlightDeltaPull = run();
    return inFlightDeltaPull as any;
  }
  return run();
}

/**
 * Single-roundtrip batched workspace mutation push (upserts subjects, audio metadata/favorites/bookmarks,
 * tombstones deleted IDs, reviews, user settings, and daily study statistics atomically).
 */
export async function pushWorkspaceDeltaToSupabase(
  delta: WorkspaceDeltaPushPayload
): Promise<{ ok: boolean; serverTime?: string; skippedAuth?: boolean; error?: string }> {
  if (!supabase?.auth?.getSession) {
    return { ok: false, error: 'Supabase client unavailable' };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    if (!userId) {
      return { ok: false, skippedAuth: true };
    }

    const uuidDeletedAudioIds = (delta.deletedAudioIds || []).filter((id) => UUID_REGEX.test(id));
    const uuidDeletedSubjectIds = (delta.deletedSubjectIds || []).filter((id) => UUID_REGEX.test(id));
    const driveDeletedIds = (delta.deletedDriveIds || []).filter(Boolean);

    if (!deltaRpcUnavailable && supabase.rpc) {
      const { data, error } = await supabase.rpc('rpc_sync_workspace_delta', {
        p_subjects: delta.subjects || [],
        p_audio_upserts: delta.audioUpserts || [],
        p_deleted_audio_ids: uuidDeletedAudioIds,
        p_deleted_drive_ids: driveDeletedIds,
        p_deleted_subject_ids: uuidDeletedSubjectIds,
        p_revisions: delta.revisions || [],
        p_settings: delta.settings || null,
        p_daily_stats: delta.dailyStats || [],
      });

      if (!error) {
        const serverTime = typeof data?.server_time === 'string' ? data.server_time : undefined;
        return { ok: true, serverTime };
      }

      if (!isRpcMissingError(error)) {
        console.warn('[Supabase] rpc_sync_workspace_delta error:', error.message);
        return { ok: false, error: error.message };
      }
      deltaRpcUnavailable = true;
    }

    // Legacy fallback before migration rollout
    if (delta.settings) {
      await saveUserSettingsToSupabase(delta.settings);
    }
    if (delta.revisions) {
      for (const rev of delta.revisions) {
        if (typeof rev.last_rating === 'number' && UUID_REGEX.test(rev.id)) {
          await submitRecallReviewInSupabase(rev.id, rev.last_rating);
        }
      }
    }
    return { ok: true };
  } catch (err: any) {
    console.warn('[Supabase] pushWorkspaceDeltaToSupabase exception:', err);
    return { ok: false, error: err?.message || 'Workspace delta push failed' };
  }
}

export async function saveUserSettingsToSupabase(settings: UserSettings): Promise<boolean> {
  if (!supabase?.from || !supabase?.auth?.getSession) return false;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    if (!userId) return false;

    const basePayload = {
      user_id: userId,
      daily_listening_goal_minutes: settings.daily_listening_goal_minutes,
      default_playback_speed: settings.default_playback_speed,
      auto_rewind_seconds: settings.auto_rewind_seconds,
      cache_limit_mb: settings.cache_limit_mb,
      theme_mode: settings.theme_mode,
      offline_sync_wifi_only: settings.offline_sync_wifi_only,
      updated_at: new Date().toISOString(),
    };

    const { error } = await supabase.from('user_settings').upsert(
      {
        ...basePayload,
        show_mobile_data_meter: settings.show_mobile_data_meter ?? true,
        audio_effects: settings.audio_effects ?? DEFAULT_USER_SETTINGS.audio_effects,
      },
      { onConflict: 'user_id' }
    );

    if (!error) return true;

    // Fallback if optional v2.1 columns haven't been migrated yet
    const { error: legacyError } = await supabase
      .from('user_settings')
      .upsert(basePayload, { onConflict: 'user_id' });
    return !legacyError;
  } catch {
    return false;
  }
}

export async function storeDriveRefreshTokenInVault(params: {
  refreshToken?: string;
  serverAuthCode?: string;
  redirectUri?: string;
  googleEmail?: string;
}): Promise<{ stored: boolean; accessToken?: string; expiresIn?: number } | null> {
  if (!supabase?.functions?.invoke) return null;
  try {
    const { data, error } = await supabase.functions.invoke('drive-token-store', {
      body: {
        refresh_token: params.refreshToken,
        server_auth_code: params.serverAuthCode,
        redirect_uri: params.redirectUri,
        google_email: params.googleEmail,
      },
    });
    if (error) {
      console.warn('[Supabase] drive-token-store notice:', error.message);
      return null;
    }
    return {
      stored: Boolean(data?.stored),
      accessToken: data?.access_token,
      expiresIn: data?.expires_in,
    };
  } catch (err) {
    console.warn('[Supabase] drive-token-store exception:', err);
    return null;
  }
}

export async function refreshDriveAccessTokenFromVault(): Promise<{
  accessToken?: string;
  expiresIn?: number;
  reauthRequired?: boolean;
}> {
  if (!supabase?.functions?.invoke || !supabase?.auth?.getSession) return {};
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session?.user) {
      return {};
    }

    const { data, error } = await supabase.functions.invoke('drive-token-refresh', {
      body: {},
    });
    if (error) {
      const msg = error.message || '';
      if (msg.includes('401') || msg.includes('DRIVE_REAUTH_REQUIRED')) {
        return { reauthRequired: true };
      }
      return {};
    }
    if (data?.code === 'DRIVE_REAUTH_REQUIRED') {
      return { reauthRequired: true };
    }
    return {
      accessToken: data?.access_token,
      expiresIn: data?.expires_in,
    };
  } catch {
    return {};
  }
}

export async function revokeDriveTokenInVault(): Promise<void> {
  if (!supabase?.functions?.invoke) return;
  try {
    await supabase.functions.invoke('drive-token-revoke', { body: {} });
  } catch {
    // Ignore revoke failures on signout
  }
}

// Atomic Playback & Spaced-Repetition Sync //

export async function recordVerifiedListenInSupabase(params: {
  eventId: string;
  audio: AudioItem;
  deviceId?: string;
  startTs: string;
  endTs: string;
  actualSeconds: number;
  completionPct: number;
  isCompleted: boolean;
  speed: number;
}): Promise<{ playCount: number | null; deduplicated?: boolean; synced?: boolean; authRequired?: boolean }> {
  if (!supabase) return { playCount: null, synced: false };

  try {
    const sessionData = supabase.auth?.getSession ? (await supabase.auth.getSession()).data : null;
    if (!sessionData?.session?.user) {
      return { playCount: null, synced: false, authRequired: true };
    }

    const isUuid = UUID_REGEX.test(params.audio.id);

    const { data, error } = await supabase.rpc('rpc_record_verified_listen', {
      p_event_id: params.eventId,
      p_audio_id: isUuid ? params.audio.id : null,
      p_google_drive_file_id: params.audio.google_drive_file_id || null,
      p_title: params.audio.title || 'Untitled Note',
      p_subject_name: params.audio.subject_name || 'General',
      p_duration_seconds: params.audio.duration_seconds || 0,
      p_device_id: params.deviceId || 'web',
      p_start_ts: params.startTs,
      p_end_ts: params.endTs,
      p_actual_seconds: params.actualSeconds,
      p_completion_pct: params.completionPct,
      p_is_completed: params.isCompleted,
      p_speed: params.speed,
      p_client_recorded_at: params.endTs,
    });

    if (error) {
      // Fallback to legacy RPC only if migration 20261130000001 has not been applied yet
      if (isRpcMissingError(error) && params.isCompleted) {
        const legacyCount = await incrementAudioPlayCountInSupabase(params.audio, 1);
        return {
          playCount: legacyCount,
          synced: typeof legacyCount === 'number',
        };
      }
      return { playCount: null, synced: false };
    }

    return {
      playCount: typeof data?.play_count === 'number' ? data.play_count : null,
      deduplicated: Boolean(data?.deduplicated),
      synced: true,
    };
  } catch (err) {
    console.warn('[Supabase] recordVerifiedListenInSupabase exception:', err);
    return { playCount: null, synced: false };
  }
}

export async function incrementAudioPlayCountInSupabase(
  audio: AudioItem,
  increment: number = 1
): Promise<number | null> {
  if (!supabase) return null;

  try {
    const sessionData = supabase.auth?.getSession ? (await supabase.auth.getSession()).data : null;
    if (!sessionData?.session?.user) return null;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(audio.id);

    const { data, error } = await supabase.rpc('increment_audio_play_count', {
      p_audio_id: isUuid ? audio.id : null,
      p_google_drive_file_id: audio.google_drive_file_id || null,
      p_title: audio.title || 'Untitled Note',
      p_subject_name: audio.subject_name || 'General',
      p_duration_seconds: audio.duration_seconds || 0,
      p_increment: increment
    });

    if (error) {
      console.warn('[Supabase] increment_audio_play_count RPC notice:', error.message);
      return null;
    }

    return typeof data === 'number' ? data : null;
  } catch (err) {
    console.warn('[Supabase] increment_audio_play_count exception:', err);
    return null;
  }
}

export async function submitRecallReviewInSupabase(
  revisionId: string,
  rating: number
): Promise<boolean> {
  if (!supabase) return false;
  try {
    const sessionData = supabase.auth?.getSession ? (await supabase.auth.getSession()).data : null;
    if (!sessionData?.session?.user) return false;
    const { error } = await supabase.rpc('rpc_submit_recall_review', {
      p_revision_id: revisionId,
      p_rating: rating,
      p_reviewed_at: new Date().toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Synchronizes the authenticated student's own profile via JWT-scoped `sync_my_profile`.
 * Fails safely to offline fallback if offline or before migration rollout.
 */
export async function syncStudentProfileWithSupabase(profile: {
  email: string;
  name?: string;
  picture?: string;
}): Promise<UserStatus> {
  const fallbackStatus: UserStatus = {
    isBlocked: false,
    role: 'student',
    registered: false
  };

  if (!profile?.email) return fallbackStatus;

  const getOfflineBlockedFallback = (): UserStatus => {
    try {
      if (localStorage.getItem('smriti_blocked_user') === 'true') {
        return {
          isBlocked: true,
          blockedReason: localStorage.getItem('smriti_blocked_reason') || 'Your account has been suspended by the administrator.',
          role: 'student'
        };
      }
    } catch {
      // Ignore
    }
    return fallbackStatus;
  };

  if (!supabase) return getOfflineBlockedFallback();

  try {
    const { data, error } = await supabase.rpc('sync_my_profile', {
      p_display_name: profile.name || null,
      p_avatar_url: profile.picture || null,
      p_google_drive_connected: true
    });

    if (error) {
      console.warn('[Supabase] sync_my_profile notice:', error.message);
      return getOfflineBlockedFallback();
    }

    if (data && typeof data === 'object') {
      const isBlocked = Boolean(data.is_blocked);
      const blockedReason = data.blocked_reason || 'Your account has been suspended by the administrator.';
    const rawRole = data.role || 'student';
    const role: UserStatus['role'] = rawRole === 'admin' || rawRole === 'teacher' ? rawRole : 'student';

      try {
        if (isBlocked) {
          localStorage.setItem('smriti_blocked_user', 'true');
          localStorage.setItem('smriti_blocked_reason', blockedReason);
        } else {
          localStorage.removeItem('smriti_blocked_user');
          localStorage.removeItem('smriti_blocked_reason');
          localStorage.setItem('smriti_user_status', JSON.stringify({
            email: profile.email,
            role,
            isBlocked: false,
            syncedAt: new Date().toISOString()
          }));
        }
      } catch {
        // localStorage ignore
      }

      return {
        isBlocked,
        blockedReason: isBlocked ? blockedReason : undefined,
        role,
        registered: true
      };
    }

    return getOfflineBlockedFallback();
  } catch (err) {
    console.warn('[Supabase] syncStudentProfileWithSupabase network error (using offline fallback):', err);
    return getOfflineBlockedFallback();
  }
}

/**
 * Checks whether the current JWT-authenticated student is blocked by the administrator.
 */
export async function checkStudentStatus(_email?: string): Promise<UserStatus> {
  const getOfflineBlockedFallback = (): UserStatus => {
    try {
      if (localStorage.getItem('smriti_blocked_user') === 'true') {
        return {
          isBlocked: true,
          blockedReason: localStorage.getItem('smriti_blocked_reason') || 'Your account has been suspended by the administrator.',
          role: 'student'
        };
      }
    } catch {
      // Ignore storage errors
    }
    return { isBlocked: false, role: 'student' };
  };

  if (!supabase) {
    return getOfflineBlockedFallback();
  }

  try {
    const { data, error } = await supabase.rpc('check_my_status');

    if (error) {
      console.warn('[Supabase] check_my_status notice:', error.message);
      return getOfflineBlockedFallback();
    }

    if (data && typeof data === 'object') {
      const isBlocked = Boolean(data.is_blocked);
      const blockedReason = data.blocked_reason || 'Your account has been suspended by the administrator.';
    const rawRole = data.role || 'student';
    const role: UserStatus['role'] = rawRole === 'admin' || rawRole === 'teacher' ? rawRole : 'student';

      try {
        if (isBlocked) {
          localStorage.setItem('smriti_blocked_user', 'true');
          localStorage.setItem('smriti_blocked_reason', blockedReason);
        } else {
          localStorage.removeItem('smriti_blocked_user');
          localStorage.removeItem('smriti_blocked_reason');
        }
      } catch {
        // Ignore
      }

      return {
        isBlocked,
        blockedReason: isBlocked ? blockedReason : undefined,
        role,
        registered: Boolean(data.registered)
      };
    }

    return getOfflineBlockedFallback();
  } catch (err) {
    console.warn('[Supabase] checkStudentStatus network fallback:', err);
    return getOfflineBlockedFallback();
  }
}
