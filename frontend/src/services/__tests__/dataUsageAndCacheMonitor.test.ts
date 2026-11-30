import { describe, it, expect, beforeEach, vi } from 'vitest';
import { dataUsageService } from '../dataUsageService';
import { playCountService } from '../playCountService';
import { audioStorage } from '../audioStorage';
import { AudioItem } from '../../types';

describe('Mobile Data Meter, Play Count Deduplication & Low-End Device Cache Cap', () => {
  let mockStore: Record<string, string> = {};

  beforeEach(() => {
    mockStore = {};
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => mockStore[k] ?? null,
        setItem: (k: string, v: string) => { mockStore[k] = String(v); },
        removeItem: (k: string) => { delete mockStore[k]; },
        clear: () => { mockStore = {}; },
        key: (i: number) => Object.keys(mockStore)[i] ?? null,
        length: 0,
      },
      writable: true,
      configurable: true,
    });
    vi.restoreAllMocks();
    dataUsageService.setUserId('student@example.com');
    dataUsageService.resetCycle();
    playCountService.setUserId('student@example.com');
  });

  it('tracks cellular RX/TX separately from Wi-Fi RX/TX and local cache hits', () => {
    dataUsageService.recordTransfer('download', 2_500_000, 'cellular');
    dataUsageService.recordTransfer('upload', 500_000, 'cellular');
    dataUsageService.recordTransfer('download', 8_000_000, 'wifi');
    dataUsageService.recordCacheHitSaved(10_000_000);

    const snap = dataUsageService.getSnapshot();
    expect(snap.cellularRxBytes).toBe(2_500_000);
    expect(snap.cellularTxBytes).toBe(500_000);
    expect(snap.wifiRxBytes).toBe(8_000_000);
    expect(snap.cacheSavedBytes).toBe(10_000_000);

    dataUsageService.resetCycle();
    const afterReset = dataUsageService.getSnapshot();
    expect(afterReset.cellularRxBytes).toBe(0);
    expect(afterReset.cacheSavedBytes).toBe(0);
  });

  it('caps optimalCacheLimitMB conservatively for low-RAM devices (deviceMemory <= 3 GB)', async () => {
    vi.stubGlobal('navigator', {
      deviceMemory: 2,
      storage: {
        estimate: async () => ({
          quota: 16 * 1024 * 1024 * 1024,
          usage: 500 * 1024 * 1024,
        }),
      },
    });

    const cap = await audioStorage.estimateDeviceCapacity();
    expect(cap.isConstrainedDevice).toBe(true);
    expect(cap.optimalCacheLimitMB).toBeLessThanOrEqual(100);
    vi.unstubAllGlobals();
  });

  it('hydrates higher server counts monotonically without losing optimistic local plays', async () => {
    const note: AudioItem = {
      id: 'aud-monotone-1',
      title: 'Electrochemistry',
      duration_seconds: 180,
      file_format: 'm4a',
      file_size_bytes: 1_200_000,
      source_type: 'recorded',
      audio_enhancement_applied: true,
      waveform_peaks: [20, 40],
      key_terms: ['Nernst'],
      is_favorite: false,
      google_drive_file_id: 'drv-elec-1',
      created_at: new Date().toISOString(),
    };

    const count1 = await playCountService.incrementPlayCount(note, { syncSupabase: false });
    expect(count1).toBe(1);

    // Server still stale at 0 -> local 1 must survive
    playCountService.hydrateServerCounts([
      { id: 'aud-monotone-1', google_drive_file_id: 'drv-elec-1', play_count: 0 },
    ]);
    expect(playCountService.getPlayCount('aud-monotone-1')).toBe(1);

    // Another device synced 14 plays -> adopt 14 monotonically
    playCountService.hydrateServerCounts([
      { id: 'aud-monotone-1', google_drive_file_id: 'drv-elec-1', play_count: 14 },
    ]);
    expect(playCountService.getPlayCount('aud-monotone-1')).toBe(14);
  });
});
