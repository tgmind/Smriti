import React, { useState, useEffect, useMemo } from 'react';
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis
} from 'recharts';
import {
  Cloud,
  CloudOff,
  HardDrive,
  RefreshCw,
  Headphones,
  Folder,
  Mail,
  LogOut,
  PieChart as PieIcon,
  BarChart2,
  Sparkles,
  ShieldCheck,
  ArrowRight
} from 'lucide-react';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent
} from '@/components/ui/empty';
import { Button } from '@/components/ui/button';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig
} from '@/components/ui/chart';
import {
  Progress,
  ProgressTrack,
  ProgressIndicator,
  ProgressLabel,
  ProgressValue
} from '@/components/ui/progress';
import { googleDriveService, GoogleDriveStorageQuota } from '../services/googleDrive';
import { AudioItem } from '../types';

export interface GoogleDriveStorageProps {
  audioItems: AudioItem[];
  isDriveConnected: boolean;
  isSyncingDrive?: boolean;
  hideAccountEmail?: boolean;
  onConnectDrive: () => void;
  onDisconnectDrive: () => void;
  onSyncDrive?: () => void;
  onConnectWithToken?: (token: string) => Promise<void>;
  className?: string;
}

export const GoogleDriveStorage: React.FC<GoogleDriveStorageProps> = ({
  audioItems,
  isDriveConnected,
  isSyncingDrive = false,
  hideAccountEmail = false,
  onConnectDrive,
  onDisconnectDrive,
  onSyncDrive,
  onConnectWithToken: _onConnectWithToken,
  className
}) => {
  const [quota, setQuota] = useState<GoogleDriveStorageQuota | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [chartView, setChartView] = useState<'donut' | 'bar'>('donut');

  // Calculate actual Smriti audio notes size from client state
  const smritiAudioBytes = useMemo(() => {
    return audioItems.reduce((acc, item) => acc + (item.file_size_bytes || 0), 0);
  }, [audioItems]);

  const fetchQuota = async () => {
    if (!isDriveConnected) {
      setQuota(null);
      return;
    }
    setIsLoading(true);
    try {
      const data = await googleDriveService.getStorageQuota();
      setQuota(data);
    } catch (e) {
      console.warn('Failed to load storage quota:', e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchQuota();
  }, [isDriveConnected]);

  // Format helpers
  const formatBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (bytes >= 1024) {
      return `${(bytes / 1024).toFixed(0)} KB`;
    }
    return `${Math.round(bytes)} B`;
  };

  const formatPercent = (bytes: number, total: number): string => {
    if (total <= 0 || bytes <= 0) return '0%';
    const pct = (bytes / total) * 100;
    if (pct < 0.1) return '<0.1%';
    if (pct >= 99.9 && bytes < total) return '99.9%';
    return `${pct.toFixed(1)}%`;
  };

  const totalBytes = quota?.totalBytes || 15 * 1024 * 1024 * 1024;

  // Real breakdown calculation - strictly user's actual audio notes and authentic quota
  const smritiBytes = smritiAudioBytes;
  const otherDriveBytes = quota ? Math.max(0, quota.driveBytes - smritiBytes) : 0;
  const otherGoogleBytes = quota?.otherGoogleBytes || 0;
  const totalUsedBytes = isDriveConnected
    ? smritiBytes + otherDriveBytes + otherGoogleBytes
    : smritiBytes;
  const freeBytes = Math.max(0, totalBytes - totalUsedBytes);

  const usedPercent = Math.min(100, Math.round((totalUsedBytes / totalBytes) * 100));
  const freePercent = 100 - usedPercent;

  // Recharts Chart Config
  const chartConfig = {
    smriti: {
      label: 'Smriti Notes',
      color: '#2563eb',
      icon: Headphones
    },
    drive: {
      label: 'Drive Files',
      color: '#f59e0b',
      icon: Folder
    },
    gmail: {
      label: 'Gmail & Photos',
      color: '#f43f5e',
      icon: Mail
    },
    free: {
      label: 'Available Free',
      color: '#cbd5e1',
      icon: Cloud
    }
  } satisfies ChartConfig;

  const legendItems = [
    {
      name: 'Smriti Notes',
      key: 'smriti',
      bytes: smritiBytes,
      fill: '#2563eb',
      display: formatBytes(smritiBytes),
      pct: formatPercent(smritiBytes, totalBytes),
    },
    {
      name: 'Drive Files',
      key: 'drive',
      bytes: otherDriveBytes,
      fill: '#f59e0b',
      display: formatBytes(otherDriveBytes),
      pct: formatPercent(otherDriveBytes, totalBytes),
    },
    {
      name: 'Gmail & Photos',
      key: 'gmail',
      bytes: otherGoogleBytes,
      fill: '#f43f5e',
      display: formatBytes(otherGoogleBytes),
      pct: formatPercent(otherGoogleBytes, totalBytes),
    },
    {
      name: 'Available Free',
      key: 'free',
      bytes: freeBytes,
      fill: 'var(--smriti-border-strong)',
      display: formatBytes(freeBytes),
      pct: `${freePercent}%`,
    }
  ];

  // Exact byte-proportional pie slices (exclude 0-byte items to eliminate phantom gap artifacts)
  const pieData = legendItems.filter((item) => item.bytes > 0);

  // Horizontal Category Share Data (0..100% scale so even small MB categories remain clear & proportional)
  const barData = legendItems.map((item) => ({
    category:
      item.key === 'smriti'
        ? 'Smriti'
        : item.key === 'drive'
        ? 'Drive'
        : item.key === 'gmail'
        ? 'Gmail'
        : 'Free',
    pct: totalBytes > 0 ? Number(((item.bytes / totalBytes) * 100).toFixed(2)) : 0,
    display: item.display,
    pctLabel: item.pct,
    fill: item.fill,
  }));

  if (!isDriveConnected) {
    return (
      <div
        className={`bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-3xl p-6 shadow-2xs ${
          className || ''
        }`}
      >
        <Empty className="py-2">
          <EmptyHeader>
            <EmptyMedia
              variant="icon"
              className="size-12 rounded-2xl bg-sky-500/12 text-sky-500 border border-sky-500/25 mb-1"
            >
              <CloudOff size={22} strokeWidth={2.2} />
            </EmptyMedia>
            <EmptyTitle className="text-base sm:text-lg font-bold text-[var(--smriti-ink)] tracking-tight">
              Google Drive Disconnected
            </EmptyTitle>
            <EmptyDescription className="text-xs text-[var(--smriti-ink-muted)] max-w-xs leading-relaxed mt-0.5">
              Connect your personal Google Drive to sync audio notes and back up your study library.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex flex-col items-center gap-2.5 w-full max-w-xs pt-1.5">
            <Button
              onClick={onConnectDrive}
              disabled={isSyncingDrive}
              className="w-full h-11 rounded-xl bg-[var(--smriti-brand)] hover:opacity-90 text-[var(--smriti-brand-ink)] font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-xs active:scale-98 transition-all"
            >
              <HardDrive size={15} className="text-sky-400" />
              <span>{isSyncingDrive ? 'Connecting...' : 'Connect Personal Google Drive'}</span>
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  return (
    <div
      className={`bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] p-4 sm:p-5 shadow-2xs space-y-4 ${
        className || ''
      }`}
    >
      {/* 1. Header with Storage Title & Refresh */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="size-10 rounded-2xl bg-sky-500/12 text-sky-500 border border-sky-500/25 flex items-center justify-center shrink-0">
            <Cloud size={20} strokeWidth={2.1} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="text-xs font-bold text-[var(--smriti-ink)] uppercase tracking-wider">
                Google Drive Storage
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono border bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/30">
                Connected
              </span>
            </div>
            {!hideAccountEmail && (
              <p className="text-xs font-medium text-[var(--smriti-ink-muted)] mt-0.5 flex items-center gap-1 break-all">
                <span>{quota?.userEmail || googleDriveService.getUserProfile()?.email || 'Personal Google Account'}</span>
                <ShieldCheck size={12} className="text-[var(--smriti-emerald)] shrink-0" />
              </p>
            )}
          </div>
        </div>

        {/* Refresh Quota Button */}
        <button
          type="button"
          onClick={fetchQuota}
          disabled={isLoading}
          className="size-8 rounded-xl text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)] border border-transparent hover:border-[var(--smriti-border)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          title="Refresh storage quota"
          aria-label="Refresh storage quota"
        >
          <RefreshCw
            size={14}
            className={isLoading ? 'animate-spin text-sky-500' : ''}
          />
        </button>
      </div>

      {/* 2. Key Metrics Card (Zero mid-number wrapping) */}
      <div className="p-3.5 rounded-2xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] grid grid-cols-2 gap-3 items-center">
        <div className="min-w-0">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--smriti-ink-muted)] font-bold block">
            Account Usage
          </span>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span className="text-lg font-extrabold text-[var(--smriti-ink)] font-mono tracking-tight whitespace-nowrap tabular-nums">
              {formatBytes(totalUsedBytes)}
            </span>
            <span className="text-[11px] text-[var(--smriti-ink-muted)] font-medium whitespace-nowrap tabular-nums">
              of {formatBytes(totalBytes)} ({usedPercent}%)
            </span>
          </div>
        </div>

        <div className="text-right min-w-0">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--smriti-emerald)] font-bold block whitespace-nowrap">
            Available Free
          </span>
          <div className="mt-1 flex flex-col items-end">
            <span className="text-lg font-extrabold text-[var(--smriti-emerald)] font-mono tracking-tight whitespace-nowrap tabular-nums">
              {formatBytes(freeBytes)}
            </span>
            <span className="text-[11px] text-[var(--smriti-ink-muted)] font-medium whitespace-nowrap tabular-nums">
              {freePercent}% remaining
            </span>
          </div>
        </div>
      </div>

      {/* 3. Precision Multi-Segment Storage Bar */}
      <div className="space-y-1.5">
        <Progress value={totalUsedBytes} max={totalBytes}>
          <div className="flex justify-between items-center text-[11px] font-mono text-[var(--smriti-ink-muted)] mb-1">
            <ProgressLabel className="text-[11px] font-mono text-[var(--smriti-ink-muted)]">
              Storage Allocation
            </ProgressLabel>
            <ProgressValue className="text-[11px] font-mono text-[var(--smriti-ink)] font-bold">
              {usedPercent}% used
            </ProgressValue>
          </div>

          <ProgressTrack className="h-2.5 bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)]/70 gap-[1.5px]">
            {smritiBytes > 0 && (
              <ProgressIndicator
                value={(smritiBytes / totalBytes) * 100}
                style={{ minWidth: '4px' }}
                className="bg-blue-600 !rounded-none first:!rounded-l-full last:!rounded-r-full"
                title={`Smriti Notes: ${formatBytes(smritiBytes)}`}
              />
            )}
            {otherDriveBytes > 0 && (
              <ProgressIndicator
                value={(otherDriveBytes / totalBytes) * 100}
                style={{ minWidth: '4px' }}
                className="bg-amber-500 !rounded-none first:!rounded-l-full last:!rounded-r-full"
                title={`Drive Files: ${formatBytes(otherDriveBytes)}`}
              />
            )}
            {otherGoogleBytes > 0 && (
              <ProgressIndicator
                value={(otherGoogleBytes / totalBytes) * 100}
                style={{ minWidth: '4px' }}
                className="bg-rose-500 !rounded-none first:!rounded-l-full last:!rounded-r-full"
                title={`Gmail & Photos: ${formatBytes(otherGoogleBytes)}`}
              />
            )}
          </ProgressTrack>
        </Progress>
      </div>

      {/* 4. Precision Chart Visualization & Inline Legend */}
      <div className="pt-2 border-t border-[var(--smriti-border)]">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--smriti-ink-muted)] font-bold">
            Usage Breakdown
          </span>
          <div className="flex items-center gap-1 bg-[var(--smriti-surface-subtle)] p-0.5 rounded-xl text-[var(--smriti-ink-muted)] border border-[var(--smriti-border)]">
            <button
              type="button"
              onClick={() => setChartView('donut')}
              className={`px-2 py-1 rounded-lg text-[10px] flex items-center gap-1 font-semibold transition-all cursor-pointer ${
                chartView === 'donut'
                  ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] shadow-2xs font-bold'
                  : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
              }`}
              title="Donut Chart"
            >
              <PieIcon size={11} />
              <span>Donut</span>
            </button>
            <button
              type="button"
              onClick={() => setChartView('bar')}
              className={`px-2 py-1 rounded-lg text-[10px] flex items-center gap-1 font-semibold transition-all cursor-pointer ${
                chartView === 'bar'
                  ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] shadow-2xs font-bold'
                  : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
              }`}
              title="Category Bar Chart"
            >
              <BarChart2 size={11} />
              <span>Bars</span>
            </button>
          </div>
        </div>

        {/* Precision Chart Container */}
        <div className="bg-[var(--smriti-surface-subtle)] rounded-2xl p-3 border border-[var(--smriti-border)]">
          {chartView === 'donut' ? (
            <div className="flex items-center gap-3.5">
              {/* Crisp Clockwise Donut */}
              <div className="relative size-[116px] shrink-0 flex items-center justify-center">
                <ChartContainer
                  config={chartConfig}
                  className="size-[116px] aspect-square"
                >
                  <PieChart>
                    <ChartTooltip
                      content={
                        <ChartTooltipContent
                          formatter={(_val, name, item) => (
                            <div className="flex items-center justify-between gap-4 w-full">
                              <span className="font-semibold text-[var(--smriti-ink)]">{name}</span>
                              <span className="font-mono font-bold text-[var(--smriti-ink)]">
                                {item.payload?.display} ({item.payload?.pct})
                              </span>
                            </div>
                          )}
                        />
                      }
                    />
                    <Pie
                      data={pieData}
                      dataKey="bytes"
                      nameKey="name"
                      startAngle={90}
                      endAngle={-270}
                      innerRadius={37}
                      outerRadius={52}
                      paddingAngle={pieData.length > 1 ? 1.5 : 0}
                      minAngle={3}
                      cornerRadius={3}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {pieData.map((entry) => (
                        <Cell key={entry.key} fill={entry.fill} />
                      ))}
                    </Pie>
                  </PieChart>
                </ChartContainer>

                {/* Center Donut Label */}
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-sm font-black font-mono text-[var(--smriti-ink)] tabular-nums leading-none">
                    {freePercent}%
                  </span>
                  <span className="text-[8.5px] font-mono text-[var(--smriti-ink-muted)] font-bold uppercase tracking-wider mt-1">
                    Free
                  </span>
                </div>
              </div>

              {/* Precision Right-Side Legend */}
              <div className="flex-1 min-w-0 space-y-2">
                {legendItems.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="size-2 rounded-full shrink-0"
                        style={{ backgroundColor: item.fill }}
                      />
                      <span className="font-semibold text-[var(--smriti-ink)] truncate">
                        {item.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                      <span className="font-bold text-[var(--smriti-ink)]">{item.display}</span>
                      <span className="text-[10px] text-[var(--smriti-ink-muted)] w-10 text-right">
                        {item.pct}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="h-32 w-full">
              <ChartContainer
                config={chartConfig}
                className="h-32 w-full aspect-auto"
              >
                <BarChart
                  data={barData}
                  layout="vertical"
                  margin={{ top: 2, right: 10, left: 0, bottom: 2 }}
                >
                  <XAxis type="number" domain={[0, 100]} hide />
                  <YAxis
                    type="category"
                    dataKey="category"
                    width={48}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10.5, fontWeight: 600, fill: 'var(--smriti-ink-muted)' }}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(_val, _name, item) => (
                          <div className="flex items-center justify-between gap-3 w-full">
                            <span className="font-semibold text-[var(--smriti-ink)]">
                              {item.payload?.category}
                            </span>
                            <span className="font-mono font-bold text-[var(--smriti-ink)]">
                              {item.payload?.display} ({item.payload?.pctLabel})
                            </span>
                          </div>
                        )}
                      />
                    }
                  />
                  <Bar
                    dataKey="pct"
                    barSize={12}
                    radius={[0, 6, 6, 0]}
                    background={{ fill: 'var(--smriti-surface)', radius: 6 }}
                    isAnimationActive={false}
                  >
                    {barData.map((entry) => (
                      <Cell key={entry.category} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            </div>
          )}
        </div>
      </div>

      {/* 5. Detailed Breakdown List: Zero Text Clipping */}
      <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-2xl overflow-hidden divide-y divide-[var(--smriti-border)]/70 shadow-2xs">
        {/* Smriti Audio Notes */}
        <div className="flex items-center justify-between gap-3 p-3 hover:bg-[var(--smriti-surface-subtle)]/60 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-8 rounded-xl bg-blue-500/12 text-blue-500 border border-blue-500/25 flex items-center justify-center shrink-0">
              <Headphones size={14} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-bold text-[var(--smriti-ink)]">Smriti Audio Notes</span>
                <span className="text-[9px] font-mono bg-blue-500/12 text-blue-500 border border-blue-500/25 px-1.5 py-0.2 rounded-md font-bold shrink-0">
                  Active
                </span>
              </div>
              <p className="text-[11px] text-[var(--smriti-ink-muted)] leading-snug mt-0.5">
                {audioItems.length} {audioItems.length === 1 ? 'lesson note' : 'lesson notes'} in Drive
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-blue-500 block whitespace-nowrap tabular-nums">
              {formatBytes(smritiBytes)}
            </span>
            <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)] tabular-nums">
              {formatPercent(smritiBytes, totalBytes)}
            </span>
          </div>
        </div>

        {/* Google Drive Files */}
        <div className="flex items-center justify-between gap-3 p-3 hover:bg-[var(--smriti-surface-subtle)]/60 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-8 rounded-xl bg-amber-500/12 text-amber-500 border border-amber-500/25 flex items-center justify-center shrink-0">
              <Folder size={14} />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)]">
                Google Drive Documents
              </h4>
              <p className="text-[11px] text-[var(--smriti-ink-muted)] leading-snug mt-0.5">
                Docs, PDFs &amp; other Drive files
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-[var(--smriti-ink)] block whitespace-nowrap tabular-nums">
              {formatBytes(otherDriveBytes)}
            </span>
            <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)] tabular-nums">
              {formatPercent(otherDriveBytes, totalBytes)}
            </span>
          </div>
        </div>

        {/* Gmail & Google Photos */}
        <div className="flex items-center justify-between gap-3 p-3 hover:bg-[var(--smriti-surface-subtle)]/60 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-8 rounded-xl bg-rose-500/12 text-rose-500 border border-rose-500/25 flex items-center justify-center shrink-0">
              <Mail size={14} />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)]">
                Gmail &amp; Google Photos
              </h4>
              <p className="text-[11px] text-[var(--smriti-ink-muted)] leading-snug mt-0.5">
                Messages &amp; media attachments
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-[var(--smriti-ink)] block whitespace-nowrap tabular-nums">
              {formatBytes(otherGoogleBytes)}
            </span>
            <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)] tabular-nums">
              {formatPercent(otherGoogleBytes, totalBytes)}
            </span>
          </div>
        </div>

        {/* Free Space */}
        <div className="flex items-center justify-between gap-3 p-3 bg-[var(--smriti-surface-subtle)]/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-8 rounded-xl bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink-muted)] border border-[var(--smriti-border)] flex items-center justify-center shrink-0">
              <Cloud size={14} />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)]">
                Free Quota Available
              </h4>
              <p className="text-[11px] text-[var(--smriti-ink-muted)] leading-snug mt-0.5">
                Remaining capacity for recordings
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-[var(--smriti-emerald)] block whitespace-nowrap tabular-nums">
              {formatBytes(freeBytes)}
            </span>
            <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)] tabular-nums">
              {freePercent}%
            </span>
          </div>
        </div>
      </div>

      {/* 6. Action Buttons & Live Sync Feedback */}
      {isSyncingDrive && (
        <div className="p-3 rounded-2xl bg-sky-500/12 border border-sky-500/25 flex items-center gap-3 animate-in fade-in">
          <RefreshCw size={16} className="text-sky-500 animate-spin shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[var(--smriti-ink)]">Retrieving Cloud Data...</p>
            <p className="text-[11px] text-[var(--smriti-ink-muted)] leading-snug">
              Scanning folders and indexing audio notes from Google Drive
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 pt-0.5">
        {onSyncDrive && (
          <button
            type="button"
            onClick={onSyncDrive}
            disabled={isSyncingDrive}
            className="w-full py-2.5 px-3.5 rounded-xl bg-[var(--smriti-surface-subtle)] hover:bg-sky-500/10 text-[var(--smriti-ink)] hover:text-sky-600 dark:hover:text-sky-300 border border-[var(--smriti-border)] hover:border-sky-500/30 text-xs font-semibold flex items-center justify-between active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
          >
            <span className="flex items-center gap-2">
              <RefreshCw size={13} className={isSyncingDrive ? 'animate-spin text-sky-500' : 'text-sky-500'} />
              <span>Sync / Refresh from Google Drive</span>
            </span>
            <ArrowRight size={13} className="text-[var(--smriti-ink-muted)]" />
          </button>
        )}

        <button
          type="button"
          onClick={onDisconnectDrive}
          className="w-full py-2.5 px-3.5 rounded-xl bg-[var(--smriti-surface-subtle)] hover:bg-[var(--smriti-rose)]/10 text-[var(--smriti-ink)] hover:text-[var(--smriti-rose)] border border-[var(--smriti-border)] hover:border-[var(--smriti-rose)]/30 text-xs font-semibold flex items-center justify-between active:scale-[0.99] transition-all cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <LogOut size={13} className="text-[var(--smriti-rose)]" />
            <span>Disconnect Google Drive</span>
          </span>
          <ArrowRight size={13} className="text-[var(--smriti-ink-muted)]" />
        </button>
      </div>

      {/* 7. Zero Central Server Privacy Banner */}
      <div className="p-3 rounded-xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] flex items-start gap-2.5">
        <Sparkles size={13} className="text-[var(--smriti-gold)] shrink-0 mt-0.5" />
        <p className="text-[11px] text-[var(--smriti-ink-muted)] leading-relaxed">
          <strong className="text-[var(--smriti-ink)] font-semibold">Safe Account Switching:</strong> Disconnecting immediately clears local audio caches on this device while keeping your Google Drive files intact.
        </p>
      </div>
    </div>
  );
};
