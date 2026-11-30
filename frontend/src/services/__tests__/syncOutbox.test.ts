import { describe, it, expect, beforeEach } from 'vitest';
import { syncOutbox, OUTBOX_MAX_ATTEMPTS } from '../syncOutbox';

describe('SyncOutbox Durable Queue & Account Isolation', () => {
  let store: Record<string, string> = {};

  beforeEach(async () => {
    store = {};
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store[k] || null,
        setItem: (k: string, v: string) => {
          store[k] = v;
        },
        removeItem: (k: string) => {
          delete store[k];
        },
        clear: () => {
          store = {};
        },
      },
      writable: true,
      configurable: true,
    });
    await syncOutbox.purgeAll();
  });

  it('coalesces rename followed by delete for the same entityKey and user', async () => {
    await syncOutbox.enqueue({
      type: 'RENAME_ITEM',
      entityKey: 'aud-1',
      expectedUserId: 'user-a@edu',
      payload: { title: 'Updated' },
    });
    await syncOutbox.enqueue({
      type: 'DELETE_ITEM',
      entityKey: 'aud-1',
      expectedUserId: 'user-a@edu',
      payload: { id: 'aud-1' },
    });

    const list = await syncOutbox.listAll('user-a@edu');
    expect(list).toHaveLength(1);
    expect(list[0].type).toBe('DELETE_ITEM');
  });

  it('enforces strict expectedUserId isolation when flushing', async () => {
    await syncOutbox.enqueue({
      type: 'PLAYBACK_EVENT',
      entityKey: 'aud-a',
      expectedUserId: 'alice@edu',
      payload: { eventId: 'e1' },
    });
    await syncOutbox.enqueue({
      type: 'PLAYBACK_EVENT',
      entityKey: 'aud-b',
      expectedUserId: 'bob@edu',
      payload: { eventId: 'e2' },
    });

    const processedIds: string[] = [];
    const res = await syncOutbox.flush('alice@edu', async (item) => {
      processedIds.push(item.payload.eventId);
    });

    expect(res.processed).toBe(1);
    expect(processedIds).toEqual(['e1']);
    expect(await syncOutbox.getPendingCount('alice@edu')).toBe(0);
    expect(await syncOutbox.getPendingCount('bob@edu')).toBe(1);
  });

  it('dead-letters items after OUTBOX_MAX_ATTEMPTS failures', async () => {
    await syncOutbox.enqueue({
      id: 'bad-evt',
      type: 'PLAYBACK_EVENT',
      entityKey: 'aud-x',
      expectedUserId: 'alice@edu',
      payload: {},
    });

    for (let i = 0; i < OUTBOX_MAX_ATTEMPTS; i++) {
      // Bypass backoff timer for deterministic unit test
      const current = await syncOutbox.listAll();
      if (current[0]) {
        current[0].nextRetryAt = 0;
        store['smriti_outbox_fallback_v1'] = JSON.stringify(current);
      }
      await syncOutbox.flush('alice@edu', async () => {
        throw new Error('Permanent HTTP 400');
      });
    }

    expect(await syncOutbox.getPendingCount('alice@edu')).toBe(0);
    expect(await syncOutbox.getDeadLetterCount('alice@edu')).toBe(1);
  });
});
