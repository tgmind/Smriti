import React from 'react';
import { HardDrive, AlertTriangle, Sparkles, Trash2 } from 'lucide-react';
import { StorageOverview } from '../../types';
import { useCacheMonitor } from '../../hooks/useCacheMonitor';
import { formatFileSize } from '../../utils/audioUtils';

export interface CacheMonitorCardProps {
  storageInfo?: StorageOverview;
  cacheLimitMb: number;
  onChangeCacheLimitMb?: (limitMb: number) => void;
  onClearStreamingCache?: () => void;
}

const CACHE_PRESETS = [
  { mb: 50, label: '50 MB', tag: 'Ultra-Light' },
  { mb: 100, label: '100 MB', tag: 'Low-End' },
  { mb: 250, label: '250 MB', tag: 'Balanced' },
  { mb: 500, label: '500 MB', tag: 'Studio' },
];

/**
 * Unified Samsung One UI Cache Monitor & Low-End Device Guard Card.
 * Tracks LRU streaming cache, offline downloads, and device headroom, preventing OOM / disk bloat.
 */
export const CacheMonitorCard: React.FC<CacheMonitorCardProps> = ({
  storageInfo,
  cacheLimitMb,
  onChangeCacheLimitMb,
  onClearStreamingCache,
}) => {
  const metrics = useCacheMonitor(storageInfo, cacheLimitMb);

  return (
    <section
      data-testid="cache-monitor-card"
      className="rounded-[24px] bg-[var(--smriti-surface)] border border-[var(--smriti-border)] p-4 sm:p-5 space-y-3.5 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="size-10 rounded-[14px] bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] flex items-center justify-center text-[var(--smriti-brand)] shrink-0">
            <HardDrive size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-[14px] font-bold text-[var(--smriti-ink)] tracking-tight">
                Device Cache Monitor
              </h3>
              {metrics.isLowEndDevice && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--smriti-gold)]/15 text-[var(--smriti-gold)] border border-[var(--smriti-gold)]/30">
                  <Sparkles size={10} />
                  Low-RAM Cap Active
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--smriti-ink-muted)] font-medium mt-0.5 tabular-nums">
              {formatFileSize(metrics.totalUsedBytes)} used of {cacheLimitMb} MB cap ({metrics.utilizationPct}%)
            </p>
          </div>
        </div>

        {onClearStreamingCache && metrics.streamingCacheBytes > 0 && (
          <button
            type="button"
            onClick={onClearStreamingCache}
            className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-bold bg-[var(--smriti-surface-subtle)] hover:bg-[var(--smriti-border)]/50 text-[var(--smriti-ink)] border border-[var(--smriti-border)] transition-all cursor-pointer active:scale-95"
          >
            <Trash2 size={12} />
            Clean Cache
          </button>
        )}
      </div>

      {/* Pressure Progress Bar */}
      <div className="space-y-1.5">
        <div className="h-2.5 w-full rounded-full bg-[var(--smriti-surface-subtle)] overflow-hidden border border-[var(--smriti-border)]/70">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              metrics.isPressureHigh
                ? 'bg-[var(--smriti-rose)]'
                : metrics.utilizationPct >= 65
                ? 'bg-[var(--smriti-saffron)]'
                : 'bg-[var(--smriti-emerald)]'
            }`}
            style={{ width: `${metrics.utilizationPct}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--smriti-ink-muted)] font-medium tabular-nums">
          <span>Stream Cache: {formatFileSize(metrics.streamingCacheBytes)}</span>
          <span>Offline Pinned: {formatFileSize(metrics.pinnedDownloadsBytes)}</span>
          {storageInfo?.availableDeviceBytes ? (
            <span>Device Free: {formatFileSize(storageInfo.availableDeviceBytes)}</span>
          ) : null}
        </div>
      </div>

      {metrics.isPressureHigh && (
        <div className="flex items-center justify-between gap-2.5 rounded-[16px] bg-[var(--smriti-rose)]/10 border border-[var(--smriti-rose)]/30 px-3 py-2 text-[11px] text-[var(--smriti-rose)] font-semibold">
          <div className="flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>Cache nearing limit — older non-pinned files will auto-evict cleanly.</span>
          </div>
        </div>
      )}

      {onChangeCacheLimitMb && (
        <div className="grid grid-cols-4 gap-1.5 pt-0.5">
          {CACHE_PRESETS.map((preset) => {
            const active = cacheLimitMb === preset.mb;
            return (
              <button
                key={preset.mb}
                type="button"
                onClick={() => onChangeCacheLimitMb(preset.mb)}
                className={`py-2 px-1.5 rounded-[14px] border text-center transition-all cursor-pointer active:scale-95 ${
                  active
                    ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] border-[var(--smriti-brand)] shadow-xs'
                    : 'bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] border-[var(--smriti-border)] hover:border-[var(--smriti-border-strong)]'
                }`}
              >
                <div className="text-[12px] font-bold tabular-nums">{preset.label}</div>
                <div className={`text-[9px] font-semibold mt-0.5 ${active ? 'opacity-80' : 'text-[var(--smriti-ink-muted)]'}`}>
                  {preset.tag}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
