import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MobileDataMeterCard, MobileDataMeterButton } from '../ui/MobileDataMeterCard';
import { CacheMonitorCard } from '../ui/CacheMonitorCard';
import { TrackRow } from '../ui/TrackRow';
import { ProgressTab } from '../ProgressTab';
import { LibraryTab } from '../LibraryTab';
import { ProfileTab } from '../ProfileTab';
import { FullScreenPlayer } from '../FullScreenPlayer';
import { AudioItem, DailyStudyStats, PlaybackState, RevisionItem, UserSettings } from '../../types';

describe('One UI Upgraded Views: Mobile Data Meter, Cache Monitor, Compact TrackRow, Analytics & Audio FX', () => {
  const sampleAudio: AudioItem = {
    id: 'aud-oneui-1',
    title: 'Samkhya Philosophy Overview',
    subject_id: 'sub-phil',
    subject_name: 'Philosophy',
    duration_seconds: 210,
    file_size_bytes: 2_048_000,
    file_format: 'm4a',
    source_type: 'recorded',
    google_drive_file_id: 'drive-phil-1',
    audio_enhancement_applied: true,
    waveform_peaks: [20, 45, 70, 50],
    key_terms: ['Purusha', 'Prakriti'],
    is_favorite: true,
    is_downloaded_offline: true,
    play_count: 28,
    bookmarks: [{ id: 'bm-1', timestampSeconds: 45, label: 'Core Thesis' }],
    created_at: '2026-11-28T10:00:00.000Z',
  };

  it('MobileDataMeterCard renders cellular usage, cache savings, and Wi-Fi Saver control', () => {
    const html = renderToString(
      <MobileDataMeterCard
        usage={{
          cellularRxBytes: 4_500_000,
          cellularTxBytes: 500_000,
          wifiRxBytes: 24_000_000,
          wifiTxBytes: 1_000_000,
          cacheSavedBytes: 48_000_000,
          cycleStartedAt: '2026-11-01T00:00:00.000Z',
          isMetered: true,
          networkType: 'cellular',
          nativeSupported: true,
        }}
        wifiOnlyEnabled={true}
        onToggleWifiOnly={vi.fn()}
        onResetCycle={vi.fn()}
      />
    );

    expect(html).toContain('Mobile Data Meter');
    expect(html).toContain('Mobile Data');
    expect(html).toContain('Cellular Used');
    expect(html).toContain('Cache Saved');
    expect(html).toContain('Wi-Fi Total');
    expect(html).toContain('Wi-Fi Saver');
    expect(html).toContain('Cycle since');
    expect(html).toContain('whitespace-nowrap');
    expect(html).toContain('divide-x');
  });

  it('MobileDataMeterButton renders compact header pill and LibraryTab omits full meter card on Home', () => {
    const compactHtml = renderToString(
      <MobileDataMeterButton
        usage={{
          cellularRxBytes: 4_500_000,
          cellularTxBytes: 500_000,
          wifiRxBytes: 24_000_000,
          wifiTxBytes: 1_000_000,
          cacheSavedBytes: 48_000_000,
          cycleStartedAt: '2026-11-01T00:00:00.000Z',
          isMetered: true,
          networkType: 'cellular',
          nativeSupported: true,
        }}
        wifiOnlyEnabled={true}
        onClick={vi.fn()}
      />
    );

    expect(compactHtml).toContain('data-testid="mobile-data-meter-compact-btn"');
    expect(compactHtml).toContain('Data Meter');
    expect(compactHtml).toContain('4.77 MB');
    expect(compactHtml).toContain('saved');
    expect(compactHtml).toContain('Open full meter in Settings');

    const settings: UserSettings = {
      daily_listening_goal_minutes: 30,
      default_playback_speed: 1.0,
      auto_rewind_seconds: 5,
      cache_limit_mb: 250,
      theme_mode: 'light',
      offline_sync_wifi_only: true,
    };

    const homeHtml = renderToString(
      <LibraryTab
        audioItems={[sampleAudio]}
        subjects={[]}
        userSettings={settings}
        onPlayAudio={vi.fn()}
        onToggleFavorite={vi.fn()}
        onToggleOffline={vi.fn()}
        onGoToRecord={vi.fn()}
      />
    );

    expect(homeHtml).toContain('data-testid="mobile-data-meter-compact-btn"');
    expect(homeHtml).toContain('Data Meter');
    expect(homeHtml).toContain('Wi-Fi Sync');
    expect(homeHtml).toContain('grid-cols-2');
    expect(homeHtml).toContain('aria-label="Account and Settings"');
    expect(homeHtml).not.toContain('data-testid="mobile-data-meter-card"');
    expect(homeHtml).not.toContain('Cellular Used');

    const profileHtml = renderToString(
      <ProfileTab
        userSettings={settings}
        storageInfo={{
          cachedAudioBytes: 0,
          explicitDownloadsBytes: 0,
          metadataDbBytes: 0,
          pendingSyncCount: 0,
        }}
        audioItems={[sampleAudio]}
        revisionItems={[]}
        dailyStats={[]}
        isDriveConnected={true}
        onUpdateSettings={vi.fn()}
        onConnectDrive={vi.fn()}
        onDisconnectDrive={vi.fn()}
        onClearCache={vi.fn()}
      />
    );

    expect(profileHtml).toContain('data-testid="mobile-data-meter-card"');
    expect(profileHtml).toContain('Mobile Data Meter');
    expect(profileHtml).toContain('Cellular Used');
    expect(profileHtml).toContain('Cache Saved');
    expect(profileHtml).toContain('Wi-Fi Total');
    expect(profileHtml).not.toContain('Show Mobile Data Meter on Home');
  });

  it('CacheMonitorCard warns at high cache pressure and highlights low-RAM protection', () => {
    const html = renderToString(
      <CacheMonitorCard
        storageInfo={{
          cachedAudioBytes: 60 * 1024 * 1024,
          explicitDownloadsBytes: 30 * 1024 * 1024,
          metadataDbBytes: 1024 * 1024,
          pendingSyncCount: 0,
          isLowEndDevice: true,
          availableDeviceBytes: 800 * 1024 * 1024,
        }}
        cacheLimitMb={100}
        onChangeCacheLimitMb={vi.fn()}
        onClearStreamingCache={vi.fn()}
      />
    );

    expect(html).toContain('Device Cache Monitor');
    expect(html).toContain('Low-RAM Cap Active');
    expect(html).toContain('Clean Cache');
    expect(html).toContain('auto-evict cleanly');
  });

  it('TrackRow displays compact name, duration, file size, formatted date, sync status, bookmark count, and play count', () => {
    const html = renderToString(
      <ul>
        <TrackRow
          audio={sampleAudio}
          index={0}
          isLast={true}
          isCurrent={false}
          isPlaying={false}
          isSelected={false}
          isSelectionMode={false}
          onClick={vi.fn()}
          onOpenMenu={vi.fn()}
        />
      </ul>
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('Samkhya Philosophy Overview');
    expect(html).toContain('3:30');
    expect(html).toContain('1.95 MB');
    expect(html).toContain('Nov 28');
    expect(html).toContain('Offline');
    expect(html).toContain('28×');
  });

  it('ProgressTab displays Strength %, Daily Goal, Streak, Subject Retention, and Due Reviews CTA', () => {
    const today = new Date().toISOString().split('T')[0];
    const stats: DailyStudyStats[] = [
      {
        study_date: today,
        total_listening_seconds: 1200,
        completed_plays: 4,
        assessments_taken: 5,
        successful_recalls: 4,
      },
    ];
    const revisions: RevisionItem[] = [
      {
        id: 'rev-1',
        assessment_id: 'ass-1',
        audio_id: sampleAudio.id,
        audio_title: sampleAudio.title,
        subject_name: 'Philosophy',
        prompt: 'Explain Prakriti',
        correct_answer: 'Nature / Matter',
        assessment_type: 'self_rating',
        ease_factor: 2.5,
        repetition_count: 1,
        interval_days: 1,
        next_review_due: today,
        status: 'learning',
      },
    ];

    const html = renderToString(
      <ProgressTab
        audioItems={[sampleAudio]}
        dailyStats={stats}
        revisionItems={revisions}
        dailyGoalMinutes={30}
        onPlayAudio={vi.fn()}
        onStartRevision={vi.fn()}
      />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('Mastery Analytics');
    expect(html).toContain('20m');
    expect(html).toContain('1d');
    expect(html).toContain('1 Due');
    expect(html).toContain('Subject Retention');
    expect(html).toContain('Philosophy');
  });

  it('FullScreenPlayer surfaces Audio FX and Pin controls cleanly in study toolbar', () => {
    const playback: PlaybackState = {
      currentAudio: sampleAudio,
      isPlaying: false,
      positionSeconds: 45,
      durationSeconds: 210,
      playbackSpeed: 1.0,
      isRepeatTrack: false,
      isRepeatQueue: false,
      abLoop: null,
      sleepTimerRemainingSeconds: null,
      learningModeActive: false,
    };

    const html = renderToString(
      <FullScreenPlayer
        playbackState={playback}
        onClose={vi.fn()}
        onTogglePlay={vi.fn()}
        onSeek={vi.fn()}
        onSeekRelative={vi.fn()}
        onSetSpeed={vi.fn()}
        onToggleRepeat={vi.fn()}
        onToggleABLoop={vi.fn()}
        onSetSleepTimer={vi.fn()}
        onToggleFavorite={vi.fn()}
        onToggleOffline={vi.fn()}
        onAddBookmark={vi.fn()}
        audioEffects={{
          eqPreset: 'voice_clarity',
          skipSilence: true,
          loudnessBoost: false,
          noiseReductionLevel: 'balanced',
          normalizeOnSave: true,
        }}
      />
    );

    expect(html).toContain('Audio FX');
    expect(html).toContain('Pin');
  });
});
