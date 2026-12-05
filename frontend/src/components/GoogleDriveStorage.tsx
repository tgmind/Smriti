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
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (bytes >= 1024) {
      return `${(bytes / 1024).toFixed(0)} KB`;
    }
    return `${bytes} B`;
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
      color: '#2563eb', // Electric Blue
      icon: Headphones
    },
    drive: {
      label: 'Google Drive Files',
      color: '#f59e0b', // Amber
      icon: Folder
    },
    gmail: {
      label: 'Gmail & Photos',
      color: '#ef4444', // Red/Coral
      icon: Mail
    },
    free: {
      label: 'Available Free',
      color: '#e2e8f0', // Slate 200
      icon: Cloud
    }
  } satisfies ChartConfig;

  // Pie / Donut Data (in MB for fine granularity)
  const pieData = [
    {
      name: 'Smriti Notes',
      key: 'smriti',
      value: Math.round(smritiBytes / (1024 * 1024)),
      fill: '#2563eb',
      display: formatBytes(smritiBytes)
    },
    {
      name: 'Drive Files',
      key: 'drive',
      value: Math.round(otherDriveBytes / (1024 * 1024)),
      fill: '#f59e0b',
      display: formatBytes(otherDriveBytes)
    },
    {
      name: 'Gmail & Photos',
      key: 'gmail',
      value: Math.round(otherGoogleBytes / (1024 * 1024)),
      fill: '#ef4444',
      display: formatBytes(otherGoogleBytes)
    },
    {
      name: 'Available Free',
      key: 'free',
      value: Math.round(freeBytes / (1024 * 1024)),
      fill: '#e2e8f0',
      display: formatBytes(freeBytes)
    }
  ];

  // Bar Chart Data (in GB)
  const barData = [
    {
      category: 'Storage',
      smriti: Number((smritiBytes / (1024 * 1024 * 1024)).toFixed(3)),
      drive: Number((otherDriveBytes / (1024 * 1024 * 1024)).toFixed(2)),
      gmail: Number((otherGoogleBytes / (1024 * 1024 * 1024)).toFixed(2)),
      free: Number((freeBytes / (1024 * 1024 * 1024)).toFixed(2))
    }
  ];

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
      className={`bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-3xl p-4.5 shadow-2xs space-y-4 ${
        className || ''
      }`}
    >
      {/* 1. Header with Account Identity & Status */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-sky-500/12 text-sky-500 border border-sky-500/25 flex items-center justify-center shadow-2xs shrink-0">
            <Cloud size={22} strokeWidth={2.2} />
          </div>
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="text-xs font-bold text-[var(--smriti-ink)] uppercase tracking-wider">
                Google Drive Storage
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono border bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/30">
                Connected
              </span>
            </div>
            <p className="text-xs font-semibold text-[var(--smriti-ink-muted)] mt-0.5 flex items-center gap-1">
              <span>{quota?.userEmail || googleDriveService.getUserProfile()?.email || 'Personal Google Account'}</span>
              <ShieldCheck size={12} className="text-[var(--smriti-emerald)] shrink-0" />
            </p>
          </div>
        </div>

        {/* Refresh Quota Button */}
        <button
          type="button"
          onClick={fetchQuota}
          disabled={isLoading}
          className="p-2 rounded-xl text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)] transition-colors cursor-pointer"
          title="Refresh storage quota"
        >
          <RefreshCw
            size={14}
            className={isLoading ? 'animate-spin text-sky-500' : ''}
          />
        </button>
      </div>

      {/* 2. Key Metrics Card */}
      <div className="p-3.5 rounded-2xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] flex items-center justify-between">
        <div>
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--smriti-ink-muted)] font-bold block">
            Account Usage
          </span>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-lg font-black text-[var(--smriti-ink)] font-mono tracking-tight">
              {formatBytes(totalUsedBytes)}
            </span>
            <span className="text-xs text-[var(--smriti-ink-muted)] font-medium">
              of {formatBytes(totalBytes)} ({usedPercent}%)
            </span>
          </div>
        </div>

        <div className="text-right">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--smriti-emerald)] font-bold block">
            Available Free
          </span>
          <span className="text-sm font-black text-[var(--smriti-emerald)] font-mono">
            {formatBytes(freeBytes)}
          </span>
        </div>
      </div>

      {/* 3. Stacked Progress Bar (Multi-Segment Indicator) */}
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

          <ProgressTrack className="h-3 shadow-inner">
            {/* Smriti Audio Notes segment */}
            <ProgressIndicator
              value={Math.max(1, (smritiBytes / totalBytes) * 100)}
              className="bg-blue-600 rounded-none first:rounded-l-full"
              title={`Smriti Notes: ${formatBytes(smritiBytes)}`}
            />
            {/* Google Drive files segment */}
            <ProgressIndicator
              value={(otherDriveBytes / totalBytes) * 100}
              className="bg-amber-500 rounded-none"
              title={`Drive Files: ${formatBytes(otherDriveBytes)}`}
            />
            {/* Gmail & Photos segment */}
            <ProgressIndicator
              value={(otherGoogleBytes / totalBytes) * 100}
              className="bg-rose-500 rounded-none last:rounded-r-full"
              title={`Gmail & Photos: ${formatBytes(otherGoogleBytes)}`}
            />
          </ProgressTrack>
        </Progress>
      </div>

      {/* 4. Chart Visualization Toggle & Canvas (Recharts) */}
      <div className="pt-1 border-t border-[var(--smriti-border)]">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--smriti-ink-muted)] font-bold">
            Usage Breakdown
          </span>
          <div className="flex items-center gap-1 bg-[var(--smriti-surface-subtle)] p-0.5 rounded-lg text-[var(--smriti-ink-muted)] border border-[var(--smriti-border)]">
            <button
              type="button"
              onClick={() => setChartView('donut')}
              className={`p-1 rounded-md text-[10px] flex items-center gap-1 font-semibold transition-all cursor-pointer ${
                chartView === 'donut'
                  ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] shadow-2xs font-bold'
                  : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
              }`}
              title="Donut Chart"
            >
              <PieIcon size={12} />
              <span>Donut</span>
            </button>
            <button
              type="button"
              onClick={() => setChartView('bar')}
              className={`p-1 rounded-md text-[10px] flex items-center gap-1 font-semibold transition-all cursor-pointer ${
                chartView === 'bar'
                  ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] shadow-2xs font-bold'
                  : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
              }`}
              title="Bar Chart"
            >
              <BarChart2 size={12} />
              <span>Stacked</span>
            </button>
          </div>
        </div>

        {/* Chart Container with Recharts - Compact & Elegant */}
        <div className="bg-[var(--smriti-surface-subtle)] rounded-2xl p-2 border border-[var(--smriti-border)]">
          {chartView === 'donut' ? (
            <div className="relative h-32 w-full flex items-center justify-center">
              <ChartContainer
                config={chartConfig}
                className="h-32 w-full aspect-auto"
              >
                <PieChart>
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(val, name, item) => (
                          <div className="flex items-center justify-between gap-4 w-full">
                            <span className="font-semibold text-[var(--smriti-ink)]">{name}</span>
                            <span className="font-mono font-bold text-[var(--smriti-ink)]">
                              {item.payload?.display || `${val} MB`}
                            </span>
                          </div>
                        )}
                      />
                    }
                  />
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={36}
                    outerRadius={52}
                    paddingAngle={3}
                    strokeWidth={2}
                    stroke="var(--smriti-surface)"
                  >
                    {pieData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                  </Pie>
                </PieChart>
              </ChartContainer>

              {/* Center Donut Label */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-xs font-black font-mono text-[var(--smriti-ink)]">
                  {freePercent}%
                </span>
                <span className="text-[8.5px] font-mono text-[var(--smriti-ink-muted)] font-bold uppercase tracking-wider">
                  Available
                </span>
              </div>
            </div>
          ) : (
            <div className="h-24 w-full flex items-center">
              <ChartContainer
                config={chartConfig}
                className="h-24 w-full aspect-auto"
              >
                <BarChart
                  data={barData}
                  layout="vertical"
                  margin={{ top: 8, right: 10, left: 10, bottom: 8 }}
                >
                  <XAxis type="number" hide domain={[0, Number((totalBytes / (1024 * 1024 * 1024)).toFixed(1))]} />
                  <YAxis type="category" dataKey="category" hide />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(val, name) => (
                          <div className="flex items-center justify-between gap-3 w-full">
                            <span className="font-semibold text-[var(--smriti-ink)]">{name}</span>
                            <span className="font-mono font-bold text-[var(--smriti-ink)]">
                              {val} GB
                            </span>
                          </div>
                        )}
                      />
                    }
                  />
                  <Bar dataKey="smriti" stackId="a" fill="#2563eb" radius={[4, 0, 0, 4]} />
                  <Bar dataKey="drive" stackId="a" fill="#f59e0b" />
                  <Bar dataKey="gmail" stackId="a" fill="#ef4444" />
                  <Bar dataKey="free" stackId="a" fill="#e2e8f0" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          )}
        </div>
      </div>

      {/* 5. Detailed Breakdown List: Unified Inset Card */}
      <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-2xl overflow-hidden divide-y divide-[var(--smriti-border)]/70 shadow-2xs">
        {/* Smriti Audio Notes */}
        <div className="flex items-center justify-between p-2.5 px-3 hover:bg-[var(--smriti-surface-subtle)]/60 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-7 rounded-lg bg-blue-500/12 text-blue-500 border border-blue-500/25 flex items-center justify-center shrink-0">
              <Headphones size={13} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-[var(--smriti-ink)] truncate">Smriti Audio Notes</span>
                <span className="text-[8.5px] font-mono bg-blue-500/12 text-blue-500 border border-blue-500/25 px-1.5 py-0.2 rounded-md font-bold shrink-0">
                  Active
                </span>
              </div>
              <p className="text-[10px] text-[var(--smriti-ink-muted)] font-mono truncate">
                {audioItems.length} {audioItems.length === 1 ? 'lesson note' : 'lesson notes'} stored in Drive
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-blue-500 block">
              {formatBytes(smritiBytes)}
            </span>
            <span className="text-[9.5px] font-mono text-[var(--smriti-ink-muted)]">
              {((smritiBytes / totalBytes) * 100).toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Google Drive Files */}
        <div className="flex items-center justify-between p-2.5 px-3 hover:bg-[var(--smriti-surface-subtle)]/60 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-7 rounded-lg bg-amber-500/12 text-amber-500 border border-amber-500/25 flex items-center justify-center shrink-0">
              <Folder size={13} />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)] truncate">
                Google Drive Documents
              </h4>
              <p className="text-[10px] text-[var(--smriti-ink-muted)] font-mono truncate">
                Docs, sheets, PDFs &amp; other files
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-[var(--smriti-ink)] block">
              {formatBytes(otherDriveBytes)}
            </span>
            <span className="text-[9.5px] font-mono text-[var(--smriti-ink-muted)]">
              {((otherDriveBytes / totalBytes) * 100).toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Gmail & Google Photos */}
        <div className="flex items-center justify-between p-2.5 px-3 hover:bg-[var(--smriti-surface-subtle)]/60 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-7 rounded-lg bg-rose-500/12 text-rose-500 border border-rose-500/25 flex items-center justify-center shrink-0">
              <Mail size={13} />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)] truncate">
                Gmail &amp; Google Photos
              </h4>
              <p className="text-[10px] text-[var(--smriti-ink-muted)] font-mono truncate">
                Messages, attachments &amp; media
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-[var(--smriti-ink)] block">
              {formatBytes(otherGoogleBytes)}
            </span>
            <span className="text-[9.5px] font-mono text-[var(--smriti-ink-muted)]">
              {((otherGoogleBytes / totalBytes) * 100).toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Free Space */}
        <div className="flex items-center justify-between p-2.5 px-3 bg-[var(--smriti-surface-subtle)]/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-7 rounded-lg bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink-muted)] border border-[var(--smriti-border)] flex items-center justify-center shrink-0">
              <Cloud size={13} />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--smriti-ink)] truncate">
                Free Quota Available
              </h4>
              <p className="text-[10px] text-[var(--smriti-ink-muted)] font-mono truncate">
                Remaining capacity for recordings
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-xs font-bold font-mono text-[var(--smriti-emerald)] block">
              {formatBytes(freeBytes)}
            </span>
            <span className="text-[9.5px] font-mono text-[var(--smriti-ink-muted)]">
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
            <p className="text-[10px] text-[var(--smriti-ink-muted)] font-mono">
              Scanning folders and indexing audio notes from your Google Drive
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 pt-1">
        {onSyncDrive && (
          <button
            type="button"
            onClick={onSyncDrive}
            disabled={isSyncingDrive}
            className="w-full py-2.5 px-3.5 rounded-xl bg-sky-500/12 hover:bg-sky-500/18 text-sky-600 dark:text-sky-300 border border-sky-500/25 text-xs font-semibold flex items-center justify-between active:scale-[0.99] transition-all cursor-pointer shadow-2xs disabled:opacity-50"
          >
            <span className="flex items-center gap-2">
              <RefreshCw size={13} className={isSyncingDrive ? 'animate-spin text-sky-500' : 'text-sky-500'} />
              <span>Sync / Refresh from Google Drive</span>
            </span>
            <ArrowRight size={13} className="text-sky-500" />
          </button>
        )}

        <button
          type="button"
          onClick={onDisconnectDrive}
          className="w-full py-2.5 px-3.5 rounded-xl bg-[var(--smriti-surface-subtle)] hover:bg-[var(--smriti-rose)]/10 text-[var(--smriti-ink)] hover:text-[var(--smriti-rose)] border border-[var(--smriti-border)] hover:border-[var(--smriti-rose)]/30 text-xs font-semibold flex items-center justify-between active:scale-[0.99] transition-all cursor-pointer shadow-2xs"
        >
          <span className="flex items-center gap-2">
            <LogOut size={13} className="text-[var(--smriti-rose)]" />
            <span>Disconnect Google Drive</span>
          </span>
          <ArrowRight size={13} className="text-[var(--smriti-ink-muted)]" />
        </button>
      </div>

      {/* 7. Zero Central Server Privacy Banner */}
      <div className="p-2.5 rounded-xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] flex items-start gap-2">
        <Sparkles size={13} className="text-[var(--smriti-gold)] shrink-0 mt-0.5" />
        <p className="text-[10.5px] text-[var(--smriti-ink-muted)] leading-snug">
          <strong className="text-[var(--smriti-ink)] font-semibold">Multi-Account &amp; Safe Disconnect:</strong> Connect multiple Google Drive accounts on one device. Disconnecting immediately and safely purges all local cache and audio files to safeguard user privacy.
        </p>
      </div>
    </div>
  );
};
