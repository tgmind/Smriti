import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FullScreenPlayer } from '../FullScreenPlayer';
import { MiniPlayer } from '../MiniPlayer';
import { WaveformScrubber } from '../ui/WaveformScrubber';
import { AudioItem, PlaybackState } from '../../types';

describe('Industry-Best Studio Audio Player (REA-Benchmarked Upgrade)', () => {
  const sampleAudio: AudioItem = {
    id: 'aud-industry-1',
    title: 'Bhagavad Gita Chapter 2 — Sankhya Yoga Overview',
    subject_id: 'sub-gita',
    subject_name: 'Vedanta',
    duration_seconds: 300,
    file_size_bytes: 4_200_000,
    file_format: 'm4a',
    source_type: 'recorded',
    audio_enhancement_applied: true,
    waveform_peaks: [18, 42, 68, 84, 55, 32, 74, 90, 48, 25],
    key_terms: ['Atman', 'Sthitaprajna'],
    is_favorite: true,
    is_downloaded_offline: true,
    play_count: 14,
    bookmarks: [
      { id: 'bm-1', timestampSeconds: 60, label: 'Verse 2.47' },
      { id: 'bm-2', timestampSeconds: 180, label: 'Equanimity' },
    ],
    created_at: '2026-11-30T10:00:00.000Z',
  };

  const samplePlayback: PlaybackState = {
    currentAudio: sampleAudio,
    isPlaying: true,
    positionSeconds: 90,
    durationSeconds: 300,
    playbackSpeed: 1.25,
    isRepeatTrack: false,
    isRepeatQueue: false,
    repeatMode: 'off',
    abLoop: {
      enabled: true,
      startSeconds: 50,
      endSeconds: 110,
    },
    sleepTimerRemainingSeconds: null,
    learningModeActive: false,
  };

  it('WaveformScrubber renders amplitude bars, 80% verified credit tick, A-B loop band, and clickable bookmark pins', () => {
    const html = renderToString(
      <WaveformScrubber
        value={90}
        max={300}
        audioId={sampleAudio.id}
        waveformPeaks={sampleAudio.waveform_peaks}
        bookmarks={sampleAudio.bookmarks}
        loopRange={{ startPercent: 16.6, endPercent: 36.6 }}
        onChange={vi.fn()}
      />
    );

    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-label="Audio scrubber"');
    expect(html).toContain('80% verified play credit threshold');
    expect(html).toContain('aria-label="Jump to bookmark Verse 2.47 at 1:00"');
    expect(html).toContain('aria-label="Jump to bookmark Equanimity at 3:00"');
    expect(html).toContain('>A<');
    expect(html).toContain('>B<');
  });

  it('FullScreenPlayer surfaces spoken-word -10s/+15s controls, Speed Studio trigger, bookmark removal, and semantic timers', () => {
    const html = renderToString(
      <FullScreenPlayer
        playbackState={samplePlayback}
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
        onRemoveBookmark={vi.fn()}
      />
    );

    // Semantic dialog & ARIA timers (Apple Music / Podcasts pattern)
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Elapsed 1:30"');
    expect(html).toContain('aria-label="Remaining 3:30"');

    // Spoken-word dedicated skip controls separate from Previous/Next track
    expect(html).toContain('aria-label="Rewind 10 seconds"');
    expect(html).toContain('aria-label="Forward 15 seconds"');
    expect(html).toContain('aria-label="Previous track"');
    expect(html).toContain('aria-label="Next track"');

    // Fine Speed Studio button + Bookmark removal
    expect(html).toContain('aria-label="Open fine speed studio"');
    expect(html).toContain('aria-label="Remove bookmark Verse 2.47"');

    // Strict Dark Sanctum / Warm Parchment token hygiene (zero leftover slate-* or backdrop-blur)
    expect(html).not.toContain('backdrop-blur');
    expect(html).not.toContain('bg-slate-');
    expect(html).not.toContain('text-slate-');
  });

  it('MiniPlayer renders instant -10s rewind, A-B loop indicator, and 80% credit tick', () => {
    const html = renderToString(
      <MiniPlayer
        playbackState={samplePlayback}
        onTogglePlay={vi.fn()}
        onSeek={vi.fn()}
        onSeekRelative={vi.fn()}
        onOpenFullScreen={vi.fn()}
        onCycleSpeed={vi.fn()}
        onDismiss={vi.fn()}
      />
    );

    expect(html).toContain('aria-label="Rewind 10 seconds"');
    expect(html).toContain('A⇄B');
    expect(html).toContain('1.25×');
    expect(html).not.toContain('backdrop-blur');
  });
});
