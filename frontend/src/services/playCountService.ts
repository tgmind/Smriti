import { AudioItem } from '../types';
import { incrementAudioPlayCountInSupabase } from './supabase';

interface PlayCountRecord {
  playCount: number;
  lastPlayedAt: string;
}

const STORAGE_PREFIX = 'smriti_play_counts_';

class PlayCountService {
  private memoryCache: Map<string, PlayCountRecord> = new Map();
  private initialized = false;
  private currentUserId: string = 'global';

  public setUserId(userId?: string | null) {
    const nextId = userId && userId.trim() ? userId.trim() : 'global';
    if (this.currentUserId !== nextId || !this.initialized) {
      this.currentUserId = nextId;
      this.loadFromStorage();
    }
  }

  private getStorageKey(): string {
    return `${STORAGE_PREFIX}${this.currentUserId}`;
  }

  private loadFromStorage() {
    this.memoryCache.clear();
    if (typeof localStorage === 'undefined') {
      this.initialized = true;
      return;
    }

    try {
      const raw = localStorage.getItem(this.getStorageKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const [key, val] of Object.entries(parsed)) {
            if (val && typeof val === 'object' && 'playCount' in val) {
              const rec = val as PlayCountRecord;
              this.memoryCache.set(key, {
                playCount: typeof rec.playCount === 'number' ? rec.playCount : 0,
                lastPlayedAt: rec.lastPlayedAt || new Date().toISOString()
              });
            } else if (typeof val === 'number') {
              this.memoryCache.set(key, {
                playCount: val,
                lastPlayedAt: new Date().toISOString()
              });
            }
          }
        }
      }
    } catch (e) {
      console.warn('[PlayCountService] Error loading play counts from storage', e);
    }
    this.initialized = true;
  }

  private persistToStorage() {
    if (typeof localStorage === 'undefined') return;
    try {
      const obj: Record<string, PlayCountRecord> = {};
      for (const [key, val] of this.memoryCache.entries()) {
        obj[key] = val;
      }
      localStorage.setItem(this.getStorageKey(), JSON.stringify(obj));
    } catch (e) {
      console.warn('[PlayCountService] Error saving play counts to storage', e);
    }
  }

  /**
   * Resolves play count from memory cache by audio id or google drive file id.
   */
  public getPlayCount(audioId: string, googleDriveFileId?: string): number {
    if (!this.initialized) this.loadFromStorage();

    if (this.memoryCache.has(audioId)) {
      return this.memoryCache.get(audioId)!.playCount;
    }
    if (googleDriveFileId && this.memoryCache.has(googleDriveFileId)) {
      return this.memoryCache.get(googleDriveFileId)!.playCount;
    }
    return 0;
  }

  public getLastPlayedAt(audioId: string, googleDriveFileId?: string): string | undefined {
    if (!this.initialized) this.loadFromStorage();
    const byId = this.memoryCache.get(audioId)?.lastPlayedAt;
    if (byId) return byId;
    if (googleDriveFileId) {
      return this.memoryCache.get(googleDriveFileId)?.lastPlayedAt;
    }
    return undefined;
  }

  /**
   * Merges an audio item's play_count with the local cache and returns updated item.
   * Merge rule: Math.max(existingOrDriveCount, localCachedCount).
   */
  public mergeAudioItem(item: AudioItem): AudioItem {
    if (!this.initialized) this.loadFromStorage();

    const currentCached = this.getPlayCount(item.id, item.google_drive_file_id);
    const serverOrDriveCount = typeof item.play_count === 'number' && Number.isFinite(item.play_count)
      ? item.play_count
      : 0;

    const mergedCount = Math.max(serverOrDriveCount, currentCached);

    // Update memory cache with highest known count
    if (mergedCount > currentCached) {
      const nowIso = new Date().toISOString();
      this.memoryCache.set(item.id, { playCount: mergedCount, lastPlayedAt: nowIso });
      if (item.google_drive_file_id) {
        this.memoryCache.set(item.google_drive_file_id, { playCount: mergedCount, lastPlayedAt: nowIso });
      }
      this.persistToStorage();
    }

    return {
      ...item,
      play_count: mergedCount
    };
  }

  /**
   * Optimistically increments play count by +1 and saves to local storage immediately (0ms latency).
   * Pass `{ syncSupabase: true }` only when the caller does NOT already enqueue an authoritative
   * PLAYBACK_EVENT via syncOutbox/rpc_record_verified_listen (prevents double-counting in Supabase).
   */
  public async incrementPlayCount(
    audio: AudioItem,
    options?: { syncSupabase?: boolean }
  ): Promise<number> {
    if (!this.initialized) this.loadFromStorage();

    const currentCount = Math.max(audio.play_count || 0, this.getPlayCount(audio.id, audio.google_drive_file_id));
    const newCount = currentCount + 1;
    const nowIso = new Date().toISOString();

    // 1. Optimistic instant local update
    this.memoryCache.set(audio.id, { playCount: newCount, lastPlayedAt: nowIso });
    if (audio.google_drive_file_id) {
      this.memoryCache.set(audio.google_drive_file_id, { playCount: newCount, lastPlayedAt: nowIso });
    }
    this.persistToStorage();

    // 2. Optional direct background sync for standalone callers outside syncOutbox
    if (options?.syncSupabase) {
      incrementAudioPlayCountInSupabase(audio, 1)
        .then((serverUpdatedCount) => {
          if (typeof serverUpdatedCount === 'number' && serverUpdatedCount > newCount) {
            this.memoryCache.set(audio.id, { playCount: serverUpdatedCount, lastPlayedAt: nowIso });
            if (audio.google_drive_file_id) {
              this.memoryCache.set(audio.google_drive_file_id, { playCount: serverUpdatedCount, lastPlayedAt: nowIso });
            }
            this.persistToStorage();
          }
        })
        .catch((err) => {
          console.warn('[PlayCountService] Supabase background sync notice:', err);
        });
    }

    return newCount;
  }

  /**
   * Marks an audio track as "Learned" by elevating its play_count into the "In Memory" tier (>= 50 plays)
   * and persisting both locally and in Supabase via incremental delta sync.
   */
  public async markTrackInMemory(
    audio: AudioItem,
    targetMinCount = 50,
    options?: { syncSupabase?: boolean }
  ): Promise<{ previousCount: number; newCount: number; addedPlays: number }> {
    if (!this.initialized) this.loadFromStorage();

    const previousCount = Math.max(
      audio.play_count || 0,
      this.getPlayCount(audio.id, audio.google_drive_file_id)
    );
    const newCount = Math.max(targetMinCount, previousCount);
    const addedPlays = Math.max(0, newCount - previousCount);
    const nowIso = new Date().toISOString();

    if (addedPlays > 0 || !this.memoryCache.has(audio.id)) {
      this.memoryCache.set(audio.id, { playCount: newCount, lastPlayedAt: nowIso });
      if (audio.google_drive_file_id) {
        this.memoryCache.set(audio.google_drive_file_id, { playCount: newCount, lastPlayedAt: nowIso });
      }
      this.persistToStorage();
    }

    if (addedPlays > 0 && options?.syncSupabase !== false) {
      incrementAudioPlayCountInSupabase(audio, addedPlays)
        .then((serverUpdatedCount) => {
          if (typeof serverUpdatedCount === 'number' && serverUpdatedCount > newCount) {
            this.memoryCache.set(audio.id, { playCount: serverUpdatedCount, lastPlayedAt: nowIso });
            if (audio.google_drive_file_id) {
              this.memoryCache.set(audio.google_drive_file_id, { playCount: serverUpdatedCount, lastPlayedAt: nowIso });
            }
            this.persistToStorage();
          }
        })
        .catch((err) => {
          console.warn('[PlayCountService] Supabase markTrackInMemory sync notice:', err);
        });
    }

    return { previousCount, newCount, addedPlays };
  }

  /**
   * Monotonically hydrates server-authoritative play counts into the local cache
   * without regressing higher local counts awaiting outbox flush.
   */
  public hydrateServerCounts(
    items: Array<{
      id: string;
      google_drive_file_id?: string | null;
      play_count?: number | null;
      last_listened_at?: string | null;
      last_played_at?: string | null;
    }>
  ): void {
    if (!this.initialized) this.loadFromStorage();
    let changed = false;

    for (const item of items) {
      const serverCount = Number(item.play_count || 0);
      const localCount = this.getPlayCount(item.id, item.google_drive_file_id || undefined);
      const mergedCount = Math.max(serverCount, localCount);
      const lastPlayedAt =
        item.last_listened_at ||
        item.last_played_at ||
        this.getLastPlayedAt(item.id, item.google_drive_file_id || undefined) ||
        new Date().toISOString();

      if (mergedCount > 0 && mergedCount !== localCount) {
        const entry = { playCount: mergedCount, lastPlayedAt };
        this.memoryCache.set(item.id, entry);
        if (item.google_drive_file_id) {
          this.memoryCache.set(item.google_drive_file_id, entry);
        }
        changed = true;
      }
    }

    if (changed) {
      this.persistToStorage();
    }
  }

  /**
   * Clears cached play counts for the active user and memory cache (used on Cache Clear / Disconnect).
   */
  public clearCurrentUserCache(): void {
    this.memoryCache.clear();
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(this.getStorageKey());
      } catch {
        // Ignore
      }
    }
  }

  public purgeAllLocalPlayCounts(): void {
    this.memoryCache.clear();
    if (typeof localStorage !== 'undefined') {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(STORAGE_PREFIX)) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      } catch {
        // Ignore
      }
    }
  }
}

export const playCountService = new PlayCountService();
