import React, { useState, useMemo } from 'react';
import {
  Play,
  BookOpen,
  RotateCcw,
  Flame,
  Brain,
  Target,
  Clock,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  Tooltip,
  Cell,
} from 'recharts';
import { AudioItem, DailyStudyStats, RevisionItem } from '../types';
import { getPlayCountTheme, formatPlayCountBadge } from '../utils/playCountColor';
import { formatDuration, calculateMemoryStrength } from '../services/learningEngine';
import { AdSlot } from './sponsor/FocusCoverStage';

export interface ProgressTabProps {
  audioItems?: AudioItem[];
  dailyStats?: DailyStudyStats[];
  revisionItems?: RevisionItem[];
  dailyGoalMinutes?: number;
  onPlayAudio?: (audio: AudioItem) => void;
  onStartRevision?: (items: RevisionItem[]) => void;
}

export type MasteryFilter =
  | 'most_played'
  | 'yet_to_learn'
  | 'in_memory'
  | 'learned'
  | 'needs_revision';

function computeStudyStreak(dailyStats: DailyStudyStats[]): number {
  if (!dailyStats || dailyStats.length === 0) return 0;
  const activeDates = new Set(
    dailyStats
      .filter((s) => (s.total_listening_seconds || 0) > 0 || (s.completed_plays || 0) > 0)
      .map((s) => s.study_date)
  );
  if (activeDates.size === 0) return 0;

  let streak = 0;
  const cursor = new Date();
  const todayIso = cursor.toISOString().split('T')[0];
  if (!activeDates.has(todayIso)) {
    // Allow streak to continue if yesterday was studied and today is just starting
    cursor.setDate(cursor.getDate() - 1);
  }
  while (true) {
    const key = cursor.toISOString().split('T')[0];
    if (!activeDates.has(key)) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export const ProgressTab: React.FC<ProgressTabProps> = ({
  audioItems = [],
  dailyStats = [],
  revisionItems = [],
  dailyGoalMinutes = 30,
  onPlayAudio,
  onStartRevision,
}) => {
  const [activeFilter, setActiveFilter] = useState<MasteryFilter>('most_played');

  const todayIso = new Date().toISOString().split('T')[0];

  // Aggregate Analytics: Memory Strength, 4 Tiers, Streak, Goal, Recall Accuracy, Subject Mastery
  const analytics = useMemo(() => {
    let tier1 = 0; // < 20 (Not Still Learned)
    let tier2 = 0; // 20..49 (Building Memory)
    let tier3 = 0; // 50..70 (In Memory)
    let tier4 = 0; // > 70 (Learned by Heart)
    let needsRevisionCount = 0;
    let totalStrengthScore = 0;
    let totalPlays = 0;

    const subjectAccum = new Map<
      string,
      {
        name: string;
        tracks: number;
        totalPlays: number;
        totalStrength: number;
        engagedTracks: number;
        reinforcingTracks: number;
      }
    >();

    for (const item of audioItems) {
      const count = item.play_count || 0;
      totalPlays += count;
      if (count < 20) tier1++;
      else if (count < 50) tier2++;
      else if (count <= 70) tier3++;
      else tier4++;

      const mem = calculateMemoryStrength(
        count,
        item.last_played_at || item.last_listened_at
      );
      totalStrengthScore += mem.score;
      if (mem.status === 'needs_revision') {
        needsRevisionCount++;
      }

      const subName = item.subject_name || 'General';
      const entry = subjectAccum.get(subName) || {
        name: subName,
        tracks: 0,
        totalPlays: 0,
        totalStrength: 0,
        engagedTracks: 0,
        reinforcingTracks: 0,
      };
      entry.tracks += 1;
      entry.totalPlays += count;
      entry.totalStrength += mem.score;
      if (count > 0) entry.engagedTracks += 1;
      if (count >= 20) entry.reinforcingTracks += 1;
      subjectAccum.set(subName, entry);
    }

    const avgStrength =
      audioItems.length > 0 ? Math.round(totalStrengthScore / audioItems.length) : 0;

    // Logical multi-track Subject Retention: blends individual track strength (75%)
    // with subject breadth & reinforced coverage (25%), and dampens single-track over-repetition
    // in multi-track folders so playing one note repeatedly cannot inflate subject mastery.
    const subjectBreakdown = Array.from(subjectAccum.values())
      .map((s) => {
        const meanTrackStrength = s.tracks > 0 ? s.totalStrength / s.tracks : 0;
        const weightedBreadth =
          s.tracks > 0
            ? ((s.engagedTracks * 0.3 + s.reinforcingTracks * 0.7) / s.tracks) * 100
            : 0;
        const breadthGuard =
          s.tracks > 1 ? Math.min(1, 0.45 + 0.55 * (s.engagedTracks / s.tracks)) : 1;
        const retentionScore = Math.round(
          Math.min(100, (0.75 * meanTrackStrength + 0.25 * weightedBreadth) * breadthGuard)
        );
        return {
          ...s,
          avgStrength: retentionScore,
        };
      })
      .sort((a, b) =>
        b.avgStrength !== a.avgStrength ? b.avgStrength - a.avgStrength : b.totalPlays - a.totalPlays
      )
      .slice(0, 6);

    const todayStat = dailyStats.find((d) => d.study_date === todayIso);
    const todayMinutes = Math.round((todayStat?.total_listening_seconds || 0) / 60);
    const goalPct = Math.min(
      100,
      Math.round((todayMinutes / Math.max(1, dailyGoalMinutes)) * 100)
    );
    const streakDays = computeStudyStreak(dailyStats);

    const totalAssessments = dailyStats.reduce((a, b) => a + (b.assessments_taken || 0), 0);
    const totalSuccess = dailyStats.reduce((a, b) => a + (b.successful_recalls || 0), 0);
    const recallAccuracy =
      totalAssessments > 0 ? Math.round((totalSuccess / totalAssessments) * 100) : null;

    const dueRevisions = revisionItems.filter(
      (r) => !r.next_review_due || r.next_review_due <= todayIso
    );

    // Build contiguous 7-day telemetry window
    const byDate = new Map(dailyStats.map((d) => [d.study_date, d]));
    const weeklySeries: Array<{ label: string; minutes: number; plays: number; isToday: boolean }> = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      const iso = d.toISOString().split('T')[0];
      const stat = byDate.get(iso);
      const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2);
      weeklySeries.push({
        label: dayLabel,
        minutes: Math.round((stat?.total_listening_seconds || 0) / 60),
        plays: stat?.completed_plays || 0,
        isToday: iso === todayIso,
      });
    }

    return {
      tier1,
      tier2,
      tier3,
      tier4,
      needsRevisionCount,
      total: audioItems.length,
      totalPlays,
      avgStrength,
      subjectBreakdown,
      todayMinutes,
      goalPct,
      streakDays,
      recallAccuracy,
      dueRevisions,
      weeklySeries,
    };
  }, [audioItems, dailyStats, revisionItems, dailyGoalMinutes, todayIso]);

  // Filter and sort tracks according to the active tab
  const displayedTracks = useMemo(() => {
    const list = [...audioItems];

    switch (activeFilter) {
      case 'needs_revision':
        return list
          .filter((a) => {
            const mem = calculateMemoryStrength(a.play_count || 0, a.last_played_at || a.last_listened_at);
            return mem.status === 'needs_revision';
          })
          .sort((a, b) => {
            const memA = calculateMemoryStrength(a.play_count || 0, a.last_played_at || a.last_listened_at);
            const memB = calculateMemoryStrength(b.play_count || 0, b.last_played_at || b.last_listened_at);
            return memA.score - memB.score;
          });

      case 'yet_to_learn':
        return list
          .filter((a) => (a.play_count || 0) < 50)
          .sort((a, b) => (a.play_count || 0) - (b.play_count || 0));

      case 'in_memory':
        return list
          .filter((a) => {
            const c = a.play_count || 0;
            return c >= 50 && c <= 70;
          })
          .sort((a, b) => (b.play_count || 0) - (a.play_count || 0));

      case 'learned':
        return list
          .filter((a) => (a.play_count || 0) > 70)
          .sort((a, b) => (b.play_count || 0) - (a.play_count || 0));

      case 'most_played':
      default:
        return list.sort((a, b) => (b.play_count || 0) - (a.play_count || 0));
    }
  }, [audioItems, activeFilter]);

  return (
    <div className="space-y-4 pb-28 pt-3 px-4 max-w-md mx-auto">
      {/* 1. Samsung One UI Viewing Area Headline */}
      <div className="flex items-end justify-between gap-2 pt-1">
        <div>
          <h2 className="text-[26px] font-extrabold text-[var(--smriti-ink)] tracking-tight leading-tight">
            Mastery Analytics
          </h2>
          <p className="text-xs text-[var(--smriti-ink-muted)] mt-0.5 font-medium">
            Learning strength, streak &amp; spaced recall insights
          </p>
        </div>
        {analytics.dueRevisions.length > 0 && onStartRevision && (
          <button
            type="button"
            onClick={() => onStartRevision(analytics.dueRevisions)}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--smriti-saffron)] text-white text-xs font-bold shadow-xs active:scale-95 transition-all cursor-pointer"
          >
            <Brain size={13} />
            <span>{analytics.dueRevisions.length} Due</span>
          </button>
        )}
      </div>

      {/* 2. Samsung One UI Summary Focus Block: Strength · Daily Goal · Streak */}
      <div className="rounded-[24px] bg-[var(--smriti-surface)] border border-[var(--smriti-border)] p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-[18px] bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)]/70 p-3">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)]">
              <Sparkles size={11} className="text-[var(--smriti-saffron)]" />
              <span>Strength</span>
            </div>
            <div className="text-lg font-extrabold text-[var(--smriti-ink)] tabular-nums mt-1">
              {analytics.avgStrength}%
            </div>
            <div className="text-[10px] font-medium text-[var(--smriti-ink-muted)] tabular-nums">
              {analytics.totalPlays} total plays
            </div>
          </div>

          <div className="rounded-[18px] bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)]/70 p-3">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)]">
              <Target size={11} className="text-[var(--smriti-emerald)]" />
              <span>Daily Goal</span>
            </div>
            <div className="text-lg font-extrabold text-[var(--smriti-ink)] tabular-nums mt-1">
              {analytics.todayMinutes}m
            </div>
            <div className="text-[10px] font-medium text-[var(--smriti-emerald)] tabular-nums">
              of {dailyGoalMinutes}m ({analytics.goalPct}%)
            </div>
          </div>

          <div className="rounded-[18px] bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)]/70 p-3">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)]">
              <Flame size={11} className="text-[var(--smriti-gold)]" />
              <span>Streak</span>
            </div>
            <div className="text-lg font-extrabold text-[var(--smriti-ink)] tabular-nums mt-1">
              {analytics.streakDays}d
            </div>
            <div className="text-[10px] font-medium text-[var(--smriti-ink-muted)] tabular-nums">
              {analytics.recallAccuracy !== null
                ? `${analytics.recallAccuracy}% recall`
                : 'Verified only'}
            </div>
          </div>
        </div>

        {/* 7-Day Listening Exposure Chart */}
        <div className="pt-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--smriti-ink-muted)] mb-1.5">
            <span className="inline-flex items-center gap-1">
              <Clock size={11} />
              <span>7-Day Verified Listening (mins)</span>
            </span>
            <span className="tabular-nums font-mono text-[10px]">
              {analytics.weeklySeries.reduce((s, d) => s + d.plays, 0)} plays / 7d
            </span>
          </div>
          <div className="h-28 w-full">
            <ResponsiveContainer width="100%" height={112}>
              <BarChart data={analytics.weeklySeries} margin={{ top: 4, right: 2, left: 2, bottom: 0 }}>
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 10, fill: 'var(--smriti-ink-muted)' }}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(181, 137, 30, 0.08)' }}
                  contentStyle={{
                    backgroundColor: 'var(--smriti-surface)',
                    borderColor: 'var(--smriti-border)',
                    borderRadius: '12px',
                    fontSize: '11px',
                    color: 'var(--smriti-ink)',
                  }}
                />
                <Bar dataKey="minutes" radius={[6, 6, 4, 4]} maxBarSize={24}>
                  {analytics.weeklySeries.map((entry, idx) => (
                    <Cell
                      key={`bar-${idx}`}
                      fill={entry.isToday ? 'var(--smriti-saffron)' : 'var(--smriti-brand)'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 3. 4-Tier Play Count Mastery Cards Grid (Preserved Exact Labels & Ranges) */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setActiveFilter(activeFilter === 'learned' ? 'most_played' : 'learned')}
          className={`text-left rounded-[22px] border p-3.5 transition-all cursor-pointer active:scale-[0.98] ${
            activeFilter === 'learned'
              ? 'bg-[var(--smriti-surface-subtle)] border-emerald-600 ring-1 ring-emerald-600/30'
              : 'bg-[var(--smriti-surface)] border-[var(--smriti-border)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="size-2.5 rounded-full bg-emerald-700" />
            <span className="text-[10px] font-mono font-bold text-emerald-600">&gt; 70 Plays</span>
          </div>
          <div className="text-xl font-black text-[var(--smriti-ink)] tabular-nums mt-1.5">
            {analytics.tier4}
          </div>
          <div className="text-xs font-bold text-[var(--smriti-ink)] leading-tight mt-0.5">
            Learned by Heart
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveFilter(activeFilter === 'in_memory' ? 'most_played' : 'in_memory')}
          className={`text-left rounded-[22px] border p-3.5 transition-all cursor-pointer active:scale-[0.98] ${
            activeFilter === 'in_memory'
              ? 'bg-[var(--smriti-surface-subtle)] border-amber-500 ring-1 ring-amber-500/30'
              : 'bg-[var(--smriti-surface)] border-[var(--smriti-border)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="size-2.5 rounded-full bg-amber-500" />
            <span className="text-[10px] font-mono font-bold text-amber-600">50–70 Plays</span>
          </div>
          <div className="text-xl font-black text-[var(--smriti-ink)] tabular-nums mt-1.5">
            {analytics.tier3}
          </div>
          <div className="text-xs font-bold text-[var(--smriti-ink)] leading-tight mt-0.5">
            In Memory
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveFilter(activeFilter === 'yet_to_learn' ? 'most_played' : 'yet_to_learn')}
          className={`text-left rounded-[22px] border p-3.5 transition-all cursor-pointer active:scale-[0.98] ${
            activeFilter === 'yet_to_learn'
              ? 'bg-[var(--smriti-surface-subtle)] border-orange-500 ring-1 ring-orange-500/30'
              : 'bg-[var(--smriti-surface)] border-[var(--smriti-border)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="size-2.5 rounded-full bg-orange-500" />
            <span className="text-[10px] font-mono font-bold text-orange-600">20–49 Plays</span>
          </div>
          <div className="text-xl font-black text-[var(--smriti-ink)] tabular-nums mt-1.5">
            {analytics.tier2}
          </div>
          <div className="text-xs font-bold text-[var(--smriti-ink)] leading-tight mt-0.5">
            Building Memory
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveFilter(activeFilter === 'yet_to_learn' ? 'most_played' : 'yet_to_learn')}
          className="text-left rounded-[22px] border border-[var(--smriti-border)] bg-[var(--smriti-surface)] p-3.5 transition-all cursor-pointer active:scale-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="size-2.5 rounded-full bg-rose-600" />
            <span className="text-[10px] font-mono font-bold text-rose-600">&lt; 20 Plays</span>
          </div>
          <div className="text-xl font-black text-[var(--smriti-ink)] tabular-nums mt-1.5">
            {analytics.tier1}
          </div>
          <div className="text-xs font-bold text-[var(--smriti-ink)] leading-tight mt-0.5">
            Not Still Learned
          </div>
        </button>
      </div>

      {/* 4. Subject Mastery Breakdown */}
      {analytics.subjectBreakdown.length > 0 && (
        <div className="rounded-[24px] bg-[var(--smriti-surface)] border border-[var(--smriti-border)] p-4 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] inline-flex items-center gap-1.5">
              <TrendingUp size={12} />
              <span>Subject Retention</span>
            </span>
            <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)]">
              {analytics.subjectBreakdown.length} subjects
            </span>
          </div>
          <div className="space-y-2">
            {analytics.subjectBreakdown.map((sub) => (
              <div key={sub.name} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-[var(--smriti-ink)] truncate">{sub.name}</span>
                  <span className="text-[var(--smriti-ink-muted)] tabular-nums text-[11px] shrink-0">
                    {sub.avgStrength}% retention · {sub.engagedTracks}/{sub.tracks} {sub.tracks === 1 ? 'track' : 'tracks'} · {sub.totalPlays}×
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[var(--smriti-surface-subtle)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--smriti-saffron)] transition-all duration-300"
                    style={{ width: `${Math.max(4, sub.avgStrength)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Modern Segmented Mastery Filter Strip (Scrollbar-free tactile tabs) */}
      <div
        role="tablist"
        aria-label="Filter tracks by mastery"
        className="flex items-center gap-1 p-1 rounded-2xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] overflow-x-auto no-scrollbar snap-x"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'most_played'}
          onClick={() => setActiveFilter('most_played')}
          className={`shrink-0 snap-start px-3 py-1.5 rounded-xl text-[11.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeFilter === 'most_played'
              ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-bold shadow-xs'
              : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface)]/70'
          }`}
        >
          <span>Most Played</span>
          <span className="text-[10px] font-mono tabular-nums opacity-75">
            {analytics.total}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'needs_revision'}
          onClick={() => setActiveFilter('needs_revision')}
          className={`shrink-0 snap-start px-3 py-1.5 rounded-xl text-[11.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeFilter === 'needs_revision'
              ? 'bg-[var(--smriti-rose)] text-white font-bold shadow-xs'
              : 'text-[var(--smriti-rose)] hover:bg-[var(--smriti-surface)]/70'
          }`}
        >
          <RotateCcw size={11} className="shrink-0" />
          <span>Needs Revision</span>
          {analytics.needsRevisionCount > 0 && (
            <span
              className={`px-1.5 py-0 rounded-md text-[10px] font-mono font-bold tabular-nums ${
                activeFilter === 'needs_revision'
                  ? 'bg-white/20 text-white'
                  : 'bg-[var(--smriti-rose)]/12 text-[var(--smriti-rose)]'
              }`}
            >
              {analytics.needsRevisionCount}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'yet_to_learn'}
          onClick={() => setActiveFilter('yet_to_learn')}
          className={`shrink-0 snap-start px-3 py-1.5 rounded-xl text-[11.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeFilter === 'yet_to_learn'
              ? 'bg-[var(--smriti-saffron)] text-white font-bold shadow-xs'
              : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface)]/70'
          }`}
        >
          <span>Yet to Learn</span>
          {analytics.tier1 > 0 && (
            <span className="text-[10px] font-mono tabular-nums opacity-75">
              {analytics.tier1}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'in_memory'}
          onClick={() => setActiveFilter('in_memory')}
          className={`shrink-0 snap-start px-3 py-1.5 rounded-xl text-[11.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeFilter === 'in_memory'
              ? 'bg-[var(--smriti-gold)] text-white font-bold shadow-xs'
              : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface)]/70'
          }`}
        >
          <span>In Memory</span>
          {analytics.tier3 > 0 && (
            <span className="text-[10px] font-mono tabular-nums opacity-75">
              {analytics.tier3}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'learned'}
          onClick={() => setActiveFilter('learned')}
          className={`shrink-0 snap-start px-3 py-1.5 rounded-xl text-[11.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeFilter === 'learned'
              ? 'bg-[var(--smriti-emerald)] text-white font-bold shadow-xs'
              : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface)]/70'
          }`}
        >
          <span>Learned</span>
          {analytics.tier4 > 0 && (
            <span className="text-[10px] font-mono tabular-nums opacity-75">
              {analytics.tier4}
            </span>
          )}
        </button>
      </div>

      {/* 6. Track Mastery & Play Count Analytics List */}
      {displayedTracks.length === 0 ? (
        <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] p-8 text-center shadow-xs space-y-2.5">
          <div className="w-11 h-11 rounded-full bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink-muted)] mx-auto flex items-center justify-center">
            <BookOpen size={20} />
          </div>
          <h4 className="text-xs font-bold text-[var(--smriti-ink)]">No tracks in this category</h4>
          <p className="text-[11px] text-[var(--smriti-ink-muted)] max-w-xs mx-auto leading-relaxed">
            {activeFilter === 'needs_revision'
              ? 'Great consistency! None of your notes have faded into critical revision debt right now.'
              : 'Upload or record study notes to begin your memorization journey'}
          </p>
        </div>
      ) : (
        <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[24px] shadow-xs divide-y divide-[var(--smriti-border)]/60 overflow-hidden">
          {displayedTracks.map((audio) => {
            const count = audio.play_count || 0;
            const theme = getPlayCountTheme(count);
            const memory = calculateMemoryStrength(count, audio.last_played_at || audio.last_listened_at);

            return (
              <div
                key={audio.id}
                onClick={() => onPlayAudio?.(audio)}
                className="p-3.5 flex items-center justify-between gap-3 hover:bg-[var(--smriti-surface-subtle)]/65 transition-colors cursor-pointer group"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                    <span className="text-[10px] font-mono font-bold uppercase text-[var(--smriti-ink-muted)]">
                      {audio.subject_name || 'Academic'}
                    </span>
                    <span className="text-[var(--smriti-border-strong)]">·</span>
                    <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)]">
                      {formatDuration(audio.duration_seconds)}
                    </span>
                    {memory.daysSinceLastPlay > 0 && (
                      <>
                        <span className="text-[var(--smriti-border-strong)]">·</span>
                        <span
                          className={`text-[10px] font-semibold ${
                            memory.status === 'needs_revision'
                              ? 'text-[var(--smriti-rose)]'
                              : 'text-[var(--smriti-ink-muted)]'
                          }`}
                        >
                          {memory.daysSinceLastPlay}d ago · {memory.score}% mem
                        </span>
                      </>
                    )}
                  </div>

                  <h4 className="text-xs font-bold text-[var(--smriti-ink)] truncate group-hover:text-[var(--smriti-saffron)] transition-colors">
                    {audio.title}
                  </h4>

                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--smriti-surface-subtle)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(4, theme.progressPercent)}%`,
                          backgroundColor: theme.hex,
                        }}
                      />
                    </div>
                    <span className="text-[9.5px] font-bold text-[var(--smriti-ink-muted)] shrink-0">
                      {theme.label}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-mono text-xs font-bold px-2 py-0.5 rounded-lg border ${theme.badgeClass}`}
                  >
                    {formatPlayCountBadge(count)}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayAudio?.(audio);
                    }}
                    className="size-8 rounded-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] group-hover:bg-[var(--smriti-brand)] group-hover:text-[var(--smriti-brand-ink)] text-[var(--smriti-ink)] flex items-center justify-center transition-all cursor-pointer"
                    aria-label={`Play ${audio.title}`}
                  >
                    <Play size={12} fill="currentColor" className="translate-x-0.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Policy-Safe Footer Ad Slot */}
      <AdSlot placement="progress_footer" className="mt-2" />
    </div>
  );
};
