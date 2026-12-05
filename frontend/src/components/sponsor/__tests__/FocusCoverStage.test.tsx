import { describe, it, expect, beforeEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AdSlot } from '../FocusCoverStage';
import { adService } from '../../../services/monetizationService';
import { networkService } from '../../../services/networkService';

describe('Pre-Arranged AdSlot Architecture & Graceful Offline / Hero Fallback', () => {
  let store: Record<string, string> = {};

  beforeEach(() => {
    store = {};
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store[k] || null,
        setItem: (k: string, v: string) => {
          store[k] = v;
        },
        removeItem: (k: string) => {
          delete store[k];
        },
        clear: () => {
          store = {};
        },
      },
      writable: true,
      configurable: true,
    });
    adService.setUserId('test-scholar');
    adService.clearFocusPass();
    networkService.setMockStatus({ isOnline: true, connectionType: 'wifi', isWifi: true });
  });

  it('preserves 300x250 cover-space container in player_cover placement and renders Mandala Sanctuary when unlinked', () => {
    const html = renderToString(
      <AdSlot
        placement="player_cover"
        focusContext={{
          title: 'Bhagavad Gita Chapter 2',
          subjectName: 'Sanskrit',
          playCount: 14,
          bookmarkCount: 2,
          keyTerms: ['Sankhya', 'Yoga'],
          isPlaying: true,
        }}
      />
    );

    expect(html).toContain('data-ad-placement="player_cover"');
    expect(html).toContain('data-ad-mode="unconfigured_ready"');
    expect(html).toContain('data-ad-size="300x250"');
    expect(html).not.toContain('300×250 Ready');
    expect(html).not.toContain('COVER AD SPACE');
    expect(html).toContain('14');
    expect(html).toContain('Verified Plays');
    expect(html).toContain('Sankhya');
  });

  it('switches player_cover cleanly to Offline Study Mode when device is offline', () => {
    networkService.setMockStatus({ isOnline: false, connectionType: 'none', isWifi: false });

    const html = renderToString(
      <AdSlot
        placement="player_cover"
        focusContext={{
          title: 'Offline Lecture',
          playCount: 5,
          isPlaying: false,
        }}
      />
    );

    expect(html).toContain('data-ad-mode="offline_fallback"');
    expect(html).toContain('Offline Sanctuary');
    expect(html).toContain('Offline Study Mode');
  });

  it('collapses library_banner and progress_footer to zero height before Ad IDs are linked or when offline', () => {
    const libHtml = renderToString(<AdSlot placement="library_banner" />);
    const progHtml = renderToString(<AdSlot placement="progress_footer" />);

    expect(libHtml).toBe('');
    expect(progHtml).toBe('');
  });

  it('activates 24h Focus Pass ad-free Sanctuary cleanly', () => {
    adService.activateFocusPass(60_000);
    expect(adService.isAdFreeFocusPassActive()).toBe(true);

    const html = renderToString(
      <AdSlot
        placement="player_cover"
        focusContext={{ title: 'Deep Recall', playCount: 25 }}
      />
    );
    expect(html).toContain('data-ad-mode="focus_pass_active"');
    expect(html).toContain('Focus Sanctuary');
  });
});
