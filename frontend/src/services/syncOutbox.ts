/**
 * Durable IndexedDB Mutation Outbox & Async Mutex Flush Engine.
 * Coalesces contradictory updates, enforces account isolation via expectedUserId,
 * applies exponential retry backoff, and dead-letters permanently failing items after 10 tries.
 */

export type OutboxMutationType =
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

export interface OutboxItem<T = any> {
  id: string;
  type: OutboxMutationType;
  entityKey?: string; // e.g., audioId or revisionId for coalescing
  expectedUserId: string;
  payload: T;
  createdAt: number;
  attempts: number;
  nextRetryAt: number;
  deadLettered: boolean;
  lastError?: string;
}

export const OUTBOX_MAX_ATTEMPTS = 10;
const DB_NAME = 'smriti_outbox_db';
const DB_VERSION = 1;
const STORE_NAME = 'outbox_mutations';
const FALLBACK_KEY = 'smriti_outbox_fallback_v1';

export type OutboxProcessor = (item: OutboxItem) => Promise<void>;

class SyncOutboxService {
  private memoryFallback: OutboxItem[] = [];
  private isFlushing = false;
  private listeners: Set<() => void> = new Set();

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitChange() {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber error
      }
    });
  }

  private async openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return null;
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('expectedUserId', 'expectedUserId', { unique: false });
            store.createIndex('createdAt', 'createdAt', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private loadFallback(): OutboxItem[] {
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(FALLBACK_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {
        // Ignore storage error
      }
    }
    return [...this.memoryFallback];
  }

  private saveFallback(items: OutboxItem[]) {
    this.memoryFallback = [...items];
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(FALLBACK_KEY, JSON.stringify(items));
      } catch {
        // Ignore quota error
      }
    }
  }

  public async listAll(expectedUserId?: string): Promise<OutboxItem[]> {
    const db = await this.openDb();
    let all: OutboxItem[] = [];
    if (db) {
      all = await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
    } else {
      all = this.loadFallback();
    }

    const sorted = all.sort((a, b) => a.createdAt - b.createdAt);
    return expectedUserId ? sorted.filter((i) => i.expectedUserId === expectedUserId) : sorted;
  }

  private async putAll(items: OutboxItem[]): Promise<void> {
    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.clear();
          for (const item of items) {
            store.put(item);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    } else {
      this.saveFallback(items);
    }
  }

  /**
   * Enqueues an offline mutation while coalescing contradictory updates for the same entityKey & user.
   */
  public async enqueue<T>(params: {
    id?: string;
    type: OutboxMutationType;
    entityKey?: string;
    expectedUserId: string;
    payload: T;
  }): Promise<OutboxItem<T>> {
    const existing = await this.listAll();
    const now = Date.now();
    const id = params.id || (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${now}-${Math.random().toString(36).slice(2, 9)}`);

    let filtered = existing;

    // Coalesce contradictory / redundant transitions on same entityKey for same user
    if (params.entityKey) {
      if (params.type === 'DELETE_ITEM') {
        filtered = existing.filter(
          (item) =>
            !(
              item.expectedUserId === params.expectedUserId &&
              item.entityKey === params.entityKey &&
              (item.type === 'RENAME_ITEM' ||
                item.type === 'MOVE_ITEM' ||
                item.type === 'TOGGLE_FAVORITE' ||
                item.type === 'BOOKMARKS_UPDATE' ||
                item.type === 'SYNC_CATALOG') &&
              !item.deadLettered
            )
        );
      } else if (params.type === 'DELETE_SUBJECT') {
        filtered = existing.filter(
          (item) =>
            !(
              item.expectedUserId === params.expectedUserId &&
              item.entityKey === params.entityKey &&
              item.type === 'UPSERT_SUBJECT' &&
              !item.deadLettered
            )
        );
      } else if (
        params.type === 'RENAME_ITEM' ||
        params.type === 'MOVE_ITEM' ||
        params.type === 'UPSERT_REVISION' ||
        params.type === 'TOGGLE_FAVORITE' ||
        params.type === 'BOOKMARKS_UPDATE' ||
        params.type === 'SETTINGS_UPDATE' ||
        params.type === 'UPSERT_SUBJECT' ||
        params.type === 'SYNC_CATALOG'
      ) {
        filtered = existing.filter(
          (item) =>
            !(
              item.expectedUserId === params.expectedUserId &&
              item.entityKey === params.entityKey &&
              item.type === params.type &&
              !item.deadLettered
            )
        );
      }
    }

    // Also deduplicate exact PLAYBACK_EVENT / id
    filtered = filtered.filter((item) => item.id !== id);

    const nextItem: OutboxItem<T> = {
      id,
      type: params.type,
      entityKey: params.entityKey,
      expectedUserId: params.expectedUserId || 'local',
      payload: params.payload,
      createdAt: now,
      attempts: 0,
      nextRetryAt: 0,
      deadLettered: false,
    };

    filtered.push(nextItem);
    await this.putAll(filtered);
    this.emitChange();
    return nextItem;
  }

  public async getPendingCount(expectedUserId?: string): Promise<number> {
    const items = await this.listAll(expectedUserId);
    return items.filter((item) => !item.deadLettered).length;
  }

  public async getDeadLetterCount(expectedUserId?: string): Promise<number> {
    const items = await this.listAll(expectedUserId);
    return items.filter((item) => item.deadLettered).length;
  }

  /**
   * Drains eligible mutations strictly for `activeUserId` behind an async mutex.
   */
  public async flush(activeUserId: string, processor: OutboxProcessor): Promise<{
    processed: number;
    failed: number;
    remaining: number;
  }> {
    if (this.isFlushing || !activeUserId) {
      const rem = await this.getPendingCount(activeUserId);
      return { processed: 0, failed: 0, remaining: rem };
    }

    this.isFlushing = true;
    let processed = 0;
    let failed = 0;

    try {
      const now = Date.now();
      let all = await this.listAll();
      const updated: OutboxItem[] = [];

      for (const item of all) {
        if (item.expectedUserId !== activeUserId || item.deadLettered || item.nextRetryAt > now) {
          updated.push(item);
          continue;
        }

        try {
          await processor(item);
          processed++;
          // Drop completed item
        } catch (err: any) {
          failed++;
          const attempts = item.attempts + 1;
          const deadLettered = attempts >= OUTBOX_MAX_ATTEMPTS;
          const backoffMs = Math.min(300_000, Math.pow(2, Math.min(attempts, 8)) * 1000);
          updated.push({
            ...item,
            attempts,
            deadLettered,
            nextRetryAt: now + backoffMs,
            lastError: err?.message || String(err),
          });
        }
      }

      // Preserve any newly enqueued items created while flush was awaiting processor
      const latestAll = await this.listAll();
      const originalIds = new Set(all.map((i) => i.id));
      const newlyAdded = latestAll.filter((i) => !originalIds.has(i.id));

      await this.putAll([...updated, ...newlyAdded]);
      this.emitChange();

      const remaining = updated.filter((i) => i.expectedUserId === activeUserId && !i.deadLettered).length + newlyAdded.length;
      return { processed, failed, remaining };
    } finally {
      this.isFlushing = false;
    }
  }

  /**
   * Migrates pre-login / fallback 'local' mutations into the signed-in user's queue cleanly.
   */
  public async adoptLocalMutations(targetUserId: string): Promise<number> {
    if (!targetUserId || targetUserId === 'local') return 0;
    const all = await this.listAll();
    let adopted = 0;
    const migrated = all.map((item) => {
      if (item.expectedUserId === 'local') {
        adopted++;
        return { ...item, expectedUserId: targetUserId };
      }
      return item;
    });
    if (adopted > 0) {
      await this.putAll(migrated);
      this.emitChange();
    }
    return adopted;
  }

  /**
   * Drains all eligible mutations for `activeUserId` in a single batch call to minimize server RPCs.
   */
  public async flushBatch(
    activeUserId: string,
    batchProcessor: (items: OutboxItem[]) => Promise<void>
  ): Promise<{ processed: number; failed: number; remaining: number }> {
    if (this.isFlushing || !activeUserId) {
      const rem = await this.getPendingCount(activeUserId);
      return { processed: 0, failed: 0, remaining: rem };
    }

    this.isFlushing = true;
    try {
      const now = Date.now();
      const all = await this.listAll();
      const eligible: OutboxItem[] = [];
      const untouched: OutboxItem[] = [];

      for (const item of all) {
        if (item.expectedUserId === activeUserId && !item.deadLettered && item.nextRetryAt <= now) {
          eligible.push(item);
        } else {
          untouched.push(item);
        }
      }

      if (eligible.length === 0) {
        const rem = untouched.filter((i) => i.expectedUserId === activeUserId && !i.deadLettered).length;
        return { processed: 0, failed: 0, remaining: rem };
      }

      let processed = 0;
      let failed = 0;
      let failedUpdated: OutboxItem[] = [];

      try {
        await batchProcessor(eligible);
        processed = eligible.length;
      } catch (err: any) {
        failed = eligible.length;
        const msg = err?.message || String(err);
        failedUpdated = eligible.map((item) => {
          const attempts = item.attempts + 1;
          const deadLettered = attempts >= OUTBOX_MAX_ATTEMPTS;
          const backoffMs = Math.min(300_000, Math.pow(2, Math.min(attempts, 8)) * 1000);
          return {
            ...item,
            attempts,
            deadLettered,
            nextRetryAt: now + backoffMs,
            lastError: msg,
          };
        });
      }

      const latestAll = await this.listAll();
      const originalIds = new Set(all.map((i) => i.id));
      const newlyAdded = latestAll.filter((i) => !originalIds.has(i.id));

      const nextList = [...untouched, ...failedUpdated, ...newlyAdded];
      await this.putAll(nextList);
      this.emitChange();

      const remaining =
        nextList.filter((i) => i.expectedUserId === activeUserId && !i.deadLettered).length;
      return { processed, failed, remaining };
    } finally {
      this.isFlushing = false;
    }
  }

  public async clearUser(expectedUserId: string): Promise<void> {
    const all = await this.listAll();
    const kept = all.filter((item) => item.expectedUserId !== expectedUserId);
    await this.putAll(kept);
    this.emitChange();
  }

  public async purgeAll(): Promise<void> {
    await this.putAll([]);
    this.emitChange();
  }
}

export const syncOutbox = new SyncOutboxService();
