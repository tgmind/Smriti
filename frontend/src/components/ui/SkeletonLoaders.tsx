import React from 'react';

export const TrackRowSkeleton: React.FC = () => (
  <div className="w-full rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface)] p-3.5 flex items-center gap-3 overflow-hidden">
    <div className="size-10 rounded-xl bg-[var(--smriti-surface-subtle)] shrink-0 relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer" />
    </div>
    <div className="flex-1 min-w-0 space-y-2">
      <div className="h-4 w-3/4 rounded-md bg-[var(--smriti-surface-subtle)] relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer" />
      </div>
      <div className="h-3 w-1/2 rounded-md bg-[var(--smriti-surface-subtle)] relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer" />
      </div>
    </div>
    <div className="w-16 h-7 rounded-xl bg-[var(--smriti-surface-subtle)] shrink-0" />
  </div>
);

export const LibraryHydrationSkeleton: React.FC = () => (
  <div className="space-y-4 p-4" aria-busy="true" aria-label="Loading library">
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="h-24 rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface)] p-3.5 flex flex-col justify-between"
        >
          <div className="size-8 rounded-xl bg-[var(--smriti-surface-subtle)]" />
          <div className="space-y-1.5">
            <div className="h-3.5 w-2/3 rounded bg-[var(--smriti-surface-subtle)]" />
            <div className="h-2.5 w-1/3 rounded bg-[var(--smriti-surface-subtle)]" />
          </div>
        </div>
      ))}
    </div>
    <div className="space-y-2.5">
      <TrackRowSkeleton />
      <TrackRowSkeleton />
      <TrackRowSkeleton />
      <TrackRowSkeleton />
    </div>
  </div>
);
