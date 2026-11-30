import { useMemo } from 'react';
import { StorageOverview } from '../types';

export interface CacheMonitorMetrics {
  streamingCacheBytes: number;
  pinnedDownloadsBytes: number;
  metadataBytes: number;
  totalUsedBytes: number;
  limitBytes: number;
  utilizationPct: number;
  isPressureHigh: boolean;
  isLowEndDevice: boolean;
  recommendedLimitMb: number;
}

export function useCacheMonitor(
  storageInfo?: StorageOverview,
  cacheLimitMb: number = 250
): CacheMonitorMetrics {
  return useMemo(() => {
    const streamingCacheBytes = storageInfo?.cachedAudioBytes ?? 0;
    const pinnedDownloadsBytes = storageInfo?.explicitDownloadsBytes ?? 0;
    const metadataBytes = storageInfo?.metadataDbBytes ?? 0;
    const totalUsedBytes = streamingCacheBytes + pinnedDownloadsBytes;
    const safeLimitMb = Math.max(50, cacheLimitMb || 250);
    const limitBytes = safeLimitMb * 1024 * 1024;
    const utilizationPct = Math.min(100, Math.round((totalUsedBytes / limitBytes) * 100));
    const isPressureHigh = utilizationPct >= 85;
    const isLowEndDevice = Boolean(storageInfo?.isLowEndDevice);
    const recommendedLimitMb = storageInfo?.recommendedCacheLimitMb ?? (isLowEndDevice ? 100 : 250);

    return {
      streamingCacheBytes,
      pinnedDownloadsBytes,
      metadataBytes,
      totalUsedBytes,
      limitBytes,
      utilizationPct,
      isPressureHigh,
      isLowEndDevice,
      recommendedLimitMb,
    };
  }, [storageInfo, cacheLimitMb]);
}
