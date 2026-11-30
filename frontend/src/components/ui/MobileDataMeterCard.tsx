import React from 'react';
import { Signal, Wifi, WifiOff, ShieldCheck, RotateCcw, HardDrive } from 'lucide-react';
import { MobileDataUsageSnapshot } from '../../types';
import { formatFileSize } from '../../utils/audioUtils';

export interface MobileDataMeterCardProps {
  usage: MobileDataUsageSnapshot;
  wifiOnlyEnabled: boolean;
  onToggleWifiOnly: (wifiOnly: boolean) => void;
  onResetCycle: () => void;
  compact?: boolean;
}

/**
 * Samsung One UI Focus Block Mobile Data Meter shown on Home screen.
 * Surfaces exact Mobile Data vs Wi-Fi usage, bytes saved by local caching on repeat listens,
 * and a 1-tap Wi-Fi Only Saver toggle to protect user cellular allowance.
 */
export const MobileDataMeterCard: React.FC<MobileDataMeterCardProps> = ({
  usage,
  wifiOnlyEnabled,
  onToggleWifiOnly,
  onResetCycle,
  compact = false,
}) => {
  const cellularTotal = usage.cellularRxBytes + usage.cellularTxBytes;
  const wifiTotal = usage.wifiRxBytes + usage.wifiTxBytes;
  const savedTotal = usage.cacheSavedBytes;
  const totalCompared = Math.max(1, cellularTotal + savedTotal);
  const cellularPct = Math.round((cellularTotal / totalCompared) * 100);
  const savedPct = Math.max(0, 100 - cellularPct);

  const isCellular = usage.networkType === 'cellular' || usage.isMetered;
  const isOffline = usage.networkType === 'offline';

  const statusTone = isOffline
    ? {
        iconWrap: 'bg-[var(--smriti-surface-subtle)] border-[var(--smriti-border)] text-[var(--smriti-ink-muted)]',
        pill: 'bg-[var(--smriti-surface-subtle)] border-[var(--smriti-border)] text-[var(--smriti-ink-muted)]',
        dot: 'bg-[var(--smriti-ink-muted)]',
        label: 'Offline',
      }
    : isCellular
    ? {
        iconWrap: 'bg-amber-500/10 border-amber-500/25 text-[var(--smriti-saffron)]',
        pill: 'bg-amber-500/10 border-amber-500/25 text-[var(--smriti-saffron)]',
        dot: 'bg-[var(--smriti-saffron)]',
        label: 'Mobile Data',
      }
    : {
        iconWrap: 'bg-emerald-500/10 border-emerald-500/25 text-[var(--smriti-emerald)]',
        pill: 'bg-emerald-500/10 border-emerald-500/25 text-[var(--smriti-emerald)]',
        dot: 'bg-[var(--smriti-emerald)]',
        label: 'Wi-Fi',
      };

  return (
    <section
      data-testid="mobile-data-meter-card"
      aria-label="Mobile Data Usage Meter"
      className="rounded-3xl bg-[var(--smriti-surface)] border border-[var(--smriti-border)] p-4 shadow-[0_1px_3px_rgba(15,23,42,0.03)] transition-colors"
    >
      {/* Top Row: Clean Header + Wi-Fi Saver Pill & Quiet Reset */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`size-8 rounded-full flex items-center justify-center shrink-0 border ${statusTone.iconWrap}`}
          >
            {isOffline ? <WifiOff size={14} strokeWidth={2.1} /> : isCellular ? <Signal size={14} strokeWidth={2.1} /> : <Wifi size={14} strokeWidth={2.1} />}
          </div>
          <h3 className="text-[13.5px] font-semibold tracking-tight text-[var(--smriti-ink)] whitespace-nowrap">
            Mobile Data Meter
          </h3>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onResetCycle}
            title="Reset Data Meter Cycle"
            aria-label="Reset Data Meter Cycle"
            className="size-7 rounded-full inline-flex items-center justify-center text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)] border border-transparent hover:border-[var(--smriti-border)] transition-all cursor-pointer active:scale-95"
          >
            <RotateCcw size={12} />
          </button>

          <button
            type="button"
            onClick={() => onToggleWifiOnly(!wifiOnlyEnabled)}
            aria-pressed={wifiOnlyEnabled}
            aria-label={wifiOnlyEnabled ? 'Disable Wi-Fi Only Saver' : 'Enable Wi-Fi Only Saver'}
            className={`shrink-0 whitespace-nowrap px-3 py-1 rounded-full text-[11px] font-semibold border transition-all cursor-pointer active:scale-95 ${
              wifiOnlyEnabled
                ? 'bg-emerald-500/10 border-emerald-500/25 text-[var(--smriti-emerald)] hover:bg-emerald-500/15'
                : 'bg-amber-500/10 border-amber-500/25 text-[var(--smriti-saffron)] hover:bg-amber-500/15'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck size={12} strokeWidth={2.2} />
              <span>{wifiOnlyEnabled ? 'Wi-Fi Saver' : 'Data Open'}</span>
            </span>
          </button>
        </div>
      </div>

      {/* Status Meta Row: Non-wrapping Network Pill + Concise Policy Summary */}
      <div className="mt-2.5 flex items-center gap-2 min-w-0">
        <span
          className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold border ${statusTone.pill}`}
        >
          <span className={`size-1.5 rounded-full shrink-0 ${statusTone.dot}`} />
          <span>{statusTone.label}</span>
        </span>
        <p className="text-[11px] text-[var(--smriti-ink-muted)] font-medium truncate">
          {wifiOnlyEnabled
            ? 'Data Saver on · Cellular transfers paused'
            : 'Unrestricted · Direct Drive sync active'}
        </p>
      </div>

      {/* Minimalist Unified 3-Column Metrics Strip */}
      <div
        className={`mt-3 rounded-2xl bg-[var(--smriti-surface-tint)] border border-[var(--smriti-border)]/80 grid grid-cols-3 divide-x divide-[var(--smriti-border)]/70 ${
          compact ? '' : 'py-0.5'
        }`}
      >
        <div className="px-3 py-2.5 flex flex-col gap-0.5 min-w-0">
          <span className="text-[10.5px] font-medium text-[var(--smriti-ink-muted)] whitespace-nowrap truncate">
            Cellular Used
          </span>
          <div
            data-testid="mobile-data-cellular-used"
            className="text-[14.5px] font-semibold tracking-tight text-[var(--smriti-ink)] tabular-nums"
          >
            {formatFileSize(cellularTotal)}
          </div>
        </div>

        <div className="px-3 py-2.5 flex flex-col gap-0.5 min-w-0">
          <span className="text-[10.5px] font-medium text-[var(--smriti-ink-muted)] whitespace-nowrap truncate">
            Cache Saved
          </span>
          <div
            data-testid="mobile-data-cache-saved"
            className="text-[14.5px] font-semibold tracking-tight text-[var(--smriti-emerald)] tabular-nums inline-flex items-center gap-1"
          >
            <HardDrive size={12} className="shrink-0 opacity-85" />
            <span>{formatFileSize(savedTotal)}</span>
          </div>
        </div>

        <div className="px-3 py-2.5 flex flex-col gap-0.5 min-w-0">
          <span className="text-[10.5px] font-medium text-[var(--smriti-ink-muted)] whitespace-nowrap truncate">
            Wi-Fi Total
          </span>
          <div className="text-[14.5px] font-semibold tracking-tight text-[var(--smriti-ink)] tabular-nums">
            {formatFileSize(wifiTotal)}
          </div>
        </div>
      </div>

      {/* Efficiency Bar: Local Cache vs Cellular Spent */}
      {!compact && (cellularTotal > 0 || savedTotal > 0) && (
        <div className="mt-2.5">
          <div className="h-1 w-full rounded-full bg-[var(--smriti-surface-subtle)] overflow-hidden flex">
            {cellularPct > 0 && (
              <div
                className="h-full bg-[var(--smriti-saffron)] transition-all duration-300"
                style={{ width: `${cellularPct}%` }}
              />
            )}
            {savedPct > 0 && (
              <div
                className="h-full bg-[var(--smriti-emerald)] transition-all duration-300"
                style={{ width: `${savedPct}%` }}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
};
