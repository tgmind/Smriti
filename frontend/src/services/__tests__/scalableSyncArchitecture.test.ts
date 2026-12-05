import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { AudioItem, DailyStudyStats, RevisionItem, Subject } from '../../types';
import {
  mergeAudioItemLists,
  mergeDailyStats,
  mergeRevisionItems,
  mergeSubjectsList,
} from '../../utils/syncMerge';
import { syncOutbox } from '../syncOutbox';

const { mockRpc, mockGetSession, mockUpsert } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockGetSession: vi.fn(),
  mockUpsert: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: mockRpc,
    auth: {
      getSession: mockGetSession,
      signOut: vi.fn(),
    },
    from: () => ({
      upsert: mockUpsert,
    }),
  }),
}));

let supabaseMod: any;

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'mock-test-anon-key');
  supabaseMod = await import('../supabase');
});

describe('Scalable Cross-Session Supabase Sync & Free-Tier Safeguards', () => {
  let store: Record<string, string> = {};

  beforeEach(async () => {
    vi.clearAllMocks();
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
        key: (i: number) => Object.keys(store)[i] ?? null,
        get length() {
          return Object.keys(store).length;
        },
      },
      writable: true,
      configurable: true,
    });
    await syncOutbox.purgeAll();
  });

  it('matches cross-session audio items by google_drive_file_id even when local IDs differ from Supabase UUIDs', () => {
    const driveSessionItem: AudioItem = {
      id: 'drive-fileXYZ',
      title: 'Electrostatics Lecture',
      subject_id: 'physics',
      subject_name: 'Physics',
      duration_seconds: 180,
      source_type: 'recorded',
      file_format: 'm4a',
      file_size_bytes: 2_048_000,
      audio_enhancement_applied: false,
      waveform_peaks: [12, 44, 80, 32],
      key_terms: ['Gauss'],
      is_favorite: false,
      is_downloaded_offline: true,
      google_drive_file_id: 'fileXYZ',
      play_count: 0,
      created_at: '2026-12-01T10:00:00Z',
    };

    const supabaseRow = {
      id: '88888888-4444-4444-4444-123456789012',
      title: 'Electrostatics Lecture',
      subject_id: 'sub-uuid',
      subject_name: 'Physics',
      duration_seconds: 180,
      source_type: 'recorded' as const,
      file_format: 'm4a',
      file_size_bytes: 2_048_000,
      audio_enhancement_applied: false,
      waveform_peaks: [], // Lightweight delta omits waveform peaks
      key_terms: ['Gauss'],
      is_favorite: true,
      is_downloaded_offline: false,
      google_drive_file_id: 'fileXYZ',
      play_count: 7,
      bookmarks: [{ id: 'bm-1', timestampSeconds: 42, label: 'Key Theorem' }],
      last_listened_at: '2026-12-05T14:00:00Z',
      updated_at: '2026-12-05T14:05:00Z',
      created_at: '2026-12-01T10:00:00Z',
    };

    const merged = mergeAudioItemLists([driveSessionItem], [supabaseRow], {
      preferIncomingMetadata: true,
    });

    expect(merged).toHaveLength(1);
    expect(merged[0].play_count).toBe(7);
    expect(merged[0].is_favorite).toBe(true);
    expect(merged[0].is_downloaded_offline).toBe(true); // Preserved local download state
    expect(merged[0].waveform_peaks).toEqual([12, 44, 80, 32]); // Preserved local waveforms
    expect(merged[0].bookmarks).toHaveLength(1);
    expect(merged[0].last_listened_at).toBe('2026-12-05T14:00:00Z');
  });

  it('drops tombstoned audio items and deleted subjects across sessions', () => {
    const items: AudioItem[] = [
      {
        id: 'aud-keep',
        title: 'Keep Track',
        duration_seconds: 60,
        source_type: 'recorded',
        file_format: 'm4a',
        file_size_bytes: 1000,
        audio_enhancement_applied: false,
        waveform_peaks: [],
        key_terms: [],
        is_favorite: false,
        is_downloaded_offline: false,
        google_drive_file_id: 'drv-keep',
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'aud-del',
        title: 'Deleted Elsewhere',
        duration_seconds: 60,
        source_type: 'recorded',
        file_format: 'm4a',
        file_size_bytes: 1000,
        audio_enhancement_applied: false,
        waveform_peaks: [],
        key_terms: [],
        is_favorite: false,
        is_downloaded_offline: false,
        google_drive_file_id: 'drv-del',
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    const merged = mergeAudioItemLists(items, [
      {
        ...items[1],
        id: '99999999-1111-1111-1111-111111111111',
        deleted_at: '2026-12-05T10:00:00Z',
      },
    ]);

    expect(merged.map((m) => m.id)).toEqual(['aud-keep']);

    const subs: Subject[] = [
      { id: 'general', name: 'General', icon_name: 'BookOpen', color_hex: '#000', sort_order: 1 },
      { id: 'bio', name: 'Biology', icon_name: 'BookOpen', color_hex: '#0f0', sort_order: 2 },
    ];
    const mergedSubs = mergeSubjectsList(subs, [
      { ...subs[1], deleted_at: '2026-12-05T10:00:00Z' },
    ]);
    expect(mergedSubs.map((s) => s.name)).toEqual(['General']);
  });

  it('merges dailyStats monotonically and keeps latest SM-2 revisions across sessions', () => {
    const localStats: DailyStudyStats[] = [
      {
        study_date: '2026-12-05',
        total_listening_seconds: 120,
        completed_plays: 2,
        assessments_taken: 1,
        successful_recalls: 1,
      },
    ];
    const remoteStats: DailyStudyStats[] = [
      {
        study_date: '2026-12-05',
        total_listening_seconds: 340,
        completed_plays: 5,
        assessments_taken: 3,
        successful_recalls: 2,
      },
    ];

    const stats = mergeDailyStats(localStats, remoteStats);
    expect(stats[0].completed_plays).toBe(5);
    expect(stats[0].total_listening_seconds).toBe(340);

    const revLocal: RevisionItem = {
      id: 'r1',
      assessment_id: 'a1',
      audio_id: 'aud1',
      audio_title: 'T',
      subject_name: 'Physics',
      prompt: 'Q',
      correct_answer: 'A',
      assessment_type: 'self_rating',
      ease_factor: 2.5,
      repetition_count: 1,
      interval_days: 1,
      last_reviewed_at: '2026-12-04T10:00:00Z',
      next_review_due: '2026-12-05',
      status: 'learning',
    };
    const revRemote: RevisionItem = {
      ...revLocal,
      repetition_count: 2,
      interval_days: 6,
      last_reviewed_at: '2026-12-05T10:00:00Z',
      next_review_due: '2026-12-11',
      status: 'review',
    };

    const revs = mergeRevisionItems([revLocal], [revRemote]);
    expect(revs[0].repetition_count).toBe(2);
    expect(revs[0].status).toBe('review');
  });

  it('adopts pre-login local mutations, coalesces rapid toggles, and drains in one batch', async () => {
    await syncOutbox.enqueue({
      type: 'PLAYBACK_EVENT',
      entityKey: 'aud-1',
      expectedUserId: 'local',
      payload: { eventId: 'evt-1' },
    });
    await syncOutbox.enqueue({
      type: 'TOGGLE_FAVORITE',
      entityKey: 'aud-1',
      expectedUserId: 'alice@edu',
      payload: { id: 'aud-1', is_favorite: false },
    });
    await syncOutbox.enqueue({
      type: 'TOGGLE_FAVORITE',
      entityKey: 'aud-1',
      expectedUserId: 'alice@edu',
      payload: { id: 'aud-1', is_favorite: true },
    });

    const adopted = await syncOutbox.adoptLocalMutations('alice@edu');
    expect(adopted).toBe(1);

    let batchSizes: number[] = [];
    const res = await syncOutbox.flushBatch('alice@edu', async (items) => {
      batchSizes.push(items.length);
      expect(items.find((i) => i.type === 'TOGGLE_FAVORITE')?.payload.is_favorite).toBe(true);
    });

    expect(batchSizes).toEqual([2]); // 1 PLAYBACK_EVENT + 1 coalesced TOGGLE_FAVORITE
    expect(res.processed).toBe(2);
    expect(res.remaining).toBe(0);
  });

  it('uses p_since delta cursor, handles 85-byte has_changes:false no-ops, and deduplicates concurrent pulls', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: 'user-uuid-1' } } },
    });

    mockRpc.mockResolvedValueOnce({
      data: {
        has_changes: true,
        server_time: '2026-12-05T12:00:00.000Z',
        audio_items: [],
        subjects: [],
        revision_schedule: [],
        daily_statistics: [],
      },
      error: null,
    });

    // 3 concurrent calls on mount share 1 single-flight RPC
    const [r1, r2, r3] = await Promise.all([
      supabaseMod.pullWorkspaceDeltaFromSupabase(),
      supabaseMod.pullWorkspaceDeltaFromSupabase(),
      supabaseMod.pullWorkspaceDeltaFromSupabase(),
    ]);

    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('rpc_pull_workspace_changes', { p_since: null });
    expect(r1.serverTime).toBe('2026-12-05T12:00:00.000Z');
    expect(r2.serverTime).toBe('2026-12-05T12:00:00.000Z');
    expect(r3.serverTime).toBe('2026-12-05T12:00:00.000Z');

    // Subsequent sync passes saved p_since cursor and gets zero-overhead no-op
    mockRpc.mockResolvedValueOnce({
      data: {
        has_changes: false,
        server_time: '2026-12-05T12:05:00.000Z',
      },
      error: null,
    });

    const deltaNoop = await supabaseMod.pullWorkspaceDeltaFromSupabase();
    expect(mockRpc).toHaveBeenLastCalledWith('rpc_pull_workspace_changes', {
      p_since: '2026-12-05T12:00:00.000Z',
    });
    expect(deltaNoop.hasChanges).toBe(false);
    expect(deltaNoop.workspace).toBeNull();
  });

  it('returns synced:false with authRequired:true instead of dropping plays when Supabase JWT is missing', async () => {
    mockGetSession.mockResolvedValueOnce({ data: { session: null } });

    const res = await supabaseMod.recordVerifiedListenInSupabase({
      eventId: '11111111-1111-1111-1111-111111111111',
      audio: {
        id: 'aud-1',
        title: 'Test',
        duration_seconds: 60,
        source_type: 'recorded',
        file_format: 'm4a',
        file_size_bytes: 1000,
        audio_enhancement_applied: false,
        waveform_peaks: [],
        key_terms: [],
        is_favorite: false,
        is_downloaded_offline: false,
        created_at: '2026-12-05T00:00:00Z',
      },
      startTs: '2026-12-05T00:00:00Z',
      endTs: '2026-12-05T00:01:00Z',
      actualSeconds: 60,
      completionPct: 100,
      isCompleted: true,
      speed: 1,
    });

    expect(res.synced).toBe(false);
    expect(res.authRequired).toBe(true);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('surfaces ok:false and error when rpc_pull_workspace_changes or rpc_sync_workspace_delta fails on DB', async () => {
    vi.resetModules();
    const mockRpc = vi.fn().mockResolvedValueOnce({
      data: null,
      error: { code: '42703', message: 'column "play_count" does not exist' },
    });
    const mockGetSession = vi.fn().mockResolvedValue({
      data: { session: { user: { id: 'user-err-1', email: 'err@smriti.app' } } },
    });

    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        auth: { getSession: mockGetSession },
        rpc: mockRpc,
      }),
    }));

    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-test-key');

    const supabaseMod = await import('../supabase');
    const pullErr = await supabaseMod.pullWorkspaceDeltaFromSupabase({ forceFull: true });
    expect(pullErr.ok).toBe(false);
    expect(pullErr.error).toContain('play_count');

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42703', message: 'column "play_count" does not exist' },
    });
    const pushErr = await supabaseMod.pushWorkspaceDeltaToSupabase({
      audioUpserts: [{ id: 'aud-1', title: 'Track', play_count: 50 }],
      dailyStats: [{ study_date: '2026-12-05', total_listening_seconds: 120, completed_plays: 50, assessments_taken: 0, successful_recalls: 0 }],
    });
    expect(pushErr.ok).toBe(false);
    expect(pushErr.error).toContain('play_count');
  });
});
