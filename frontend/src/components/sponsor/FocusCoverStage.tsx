import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Bookmark, WifiOff, Volume2 } from 'lucide-react';
import { adService, AdPlacement } from '../../services/monetizationService';
import { networkService } from '../../services/networkService';
import { SacredMandala } from '../ui/SacredMandala';
import { getPlayCountTheme } from '../../utils/playCountColor';

export interface AdSlotProps {
  placement: AdPlacement;
  className?: string;
  /** Whether to display Subject & Play Count inside the fallback cover (false inside FullScreenPlayer to avoid repetition) */
  showSanctuaryTelemetry?: boolean;
  /** Track context for offline / Focus Pass Sanctuary fallback in `player_cover` */
  focusContext?: {
    title: string;
    subjectName?: string;
    playCount?: number;
    bookmarkCount?: number;
    keyTerms?: string[];
    isPlaying?: boolean;
  };
}

export const AdSlot: React.FC<AdSlotProps> = ({
  placement,
  className = '',
  showSanctuaryTelemetry = true,
  focusContext,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() => networkService.isOnline());
  const [, setTick] = useState(0);

  useEffect(() => {
    const unsubNet = networkService.subscribe((status) => {
      setIsOnline(status.isOnline);
    });
    const unsubAd = adService.subscribe(() => {
      setTick((t) => t + 1);
    });
    return () => {
      unsubNet();
      unsubAd();
    };
  }, []);

  const renderMode = adService.resolveRenderMode(placement, isOnline);
  const slotConfig = adService.getSlotConfig(placement);

  // Sync bounding box for Native Android AdMob overlay when configured
  useEffect(() => {
    if (renderMode !== 'admob' || !containerRef.current) {
      adService.hideNativeBanner(placement);
      return;
    }

    const syncBounds = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        adService.showNativeBanner(placement, {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };

    syncBounds();
    window.addEventListener('resize', syncBounds);
    return () => {
      window.removeEventListener('resize', syncBounds);
      adService.hideNativeBanner(placement);
    };
  }, [placement, renderMode]);

  // Inject Web/PWA AdSense script & request push when live AdSense IDs are linked
  useEffect(() => {
    if (renderMode !== 'adsense') return;
    if (!adService.ensureAdSenseScriptLoaded()) return;

    try {
      const adsbygoogle = ((window as any).adsbygoogle = (window as any).adsbygoogle || []);
      adsbygoogle.push({});
    } catch {
      // AdSense script still initializing
    }
  }, [renderMode, slotConfig.adsenseSlotId]);

  // Feed/footer banners collapse cleanly when offline, during Focus Pass, or before IDs are linked
  if (placement === 'library_banner' || placement === 'progress_footer') {
    if (renderMode !== 'adsense' && renderMode !== 'admob') {
      return null;
    }

    return (
      <div
        ref={containerRef}
        data-ad-placement={placement}
        data-ad-mode={renderMode}
        className={`w-full rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface)] px-3 py-2 flex flex-col items-center justify-center overflow-hidden ${className}`}
      >
        <div className="w-full flex items-center justify-between mb-1">
          <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--smriti-ink-muted)]">
            Sponsored
          </span>
        </div>
        {renderMode === 'adsense' ? (
          <ins
            className="adsbygoogle block w-full min-h-[50px]"
            data-ad-client={slotConfig.adsenseClient}
            data-ad-slot={slotConfig.adsenseSlotId}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        ) : (
          <div className="w-full h-[52px]" aria-label="Sponsored banner container" />
        )}
      </div>
    );
  }

  // Player Cover Stage (`player_cover`) — always preserves the clean 300×250 space
  if (placement === 'player_cover') {
    const playCount = focusContext?.playCount ?? 0;
    const playTheme = getPlayCountTheme(playCount);
    const terms = (focusContext?.keyTerms || []).slice(0, 3);
    const bookmarksCount = focusContext?.bookmarkCount ?? 0;

    return (
      <div
        ref={containerRef}
        data-ad-placement="player_cover"
        data-ad-mode={renderMode}
        data-ad-size="300x250"
        className={`w-full max-w-[336px] mx-auto ${className}`}
      >
        {/* Clean status header only when Sponsored, Focus Pass Active, or Offline */}
        {(renderMode === 'adsense' ||
          renderMode === 'admob' ||
          renderMode === 'focus_pass_active' ||
          !isOnline) && (
          <div className="flex items-center justify-between px-1 mb-1">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--smriti-ink-muted)]">
              {renderMode === 'adsense' || renderMode === 'admob'
                ? 'Sponsored'
                : renderMode === 'focus_pass_active'
                ? 'Focus Pass · Ad-Free'
                : 'Offline Sanctuary'}
            </span>
          </div>
        )}

        <div className="relative w-full min-h-[164px] sm:min-h-[210px] rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface)] shadow-xs overflow-hidden flex flex-col items-center justify-center p-4">
          {renderMode === 'adsense' ? (
            <ins
              className="adsbygoogle block w-[300px] h-[250px]"
              data-ad-client={slotConfig.adsenseClient}
              data-ad-slot={slotConfig.adsenseSlotId}
            />
          ) : renderMode === 'admob' ? (
            <div className="w-[300px] h-[250px]" aria-label="Sponsored cover space" />
          ) : (
            /* Graceful Sanctuary Cover Artwork (Mandala Stage without repeating Subject or Play Count inside Player) */
            <div className="relative w-full h-full flex flex-col items-center justify-center text-center px-3 py-1">
              <div
                className={`flex items-center justify-center pointer-events-none transition-opacity ${
                  showSanctuaryTelemetry
                    ? `absolute inset-0 opacity-[0.08] ${
                        focusContext?.isPlaying ? 'animate-spin-slow' : ''
                      }`
                    : `${focusContext?.isPlaying ? 'animate-spin-slow opacity-25' : 'opacity-15'}`
                }`}
              >
                <SacredMandala
                  className={showSanctuaryTelemetry ? 'w-44 h-44' : 'w-28 h-28 sm:w-36 sm:h-36'}
                />
              </div>

              {(showSanctuaryTelemetry || !isOnline || renderMode === 'focus_pass_active' || terms.length > 0 || bookmarksCount > 0) && (
                <div
                  className={`relative z-10 flex flex-col items-center gap-1.5 max-w-[260px] ${
                    showSanctuaryTelemetry ? '' : '-mt-3'
                  }`}
                >
                  {(showSanctuaryTelemetry || !isOnline || renderMode === 'focus_pass_active') && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[10px] font-semibold uppercase tracking-wider text-[var(--smriti-ink-muted)]">
                      {!isOnline ? (
                        <>
                          <WifiOff size={10} />
                          <span>Offline Study Mode</span>
                        </>
                      ) : renderMode === 'focus_pass_active' ? (
                        <>
                          <Sparkles size={10} className="text-[var(--smriti-gold)]" />
                          <span>Focus Sanctuary</span>
                        </>
                      ) : (
                        <>
                          <Volume2 size={10} className="text-[var(--smriti-saffron)]" />
                          <span>{focusContext?.subjectName || 'Active Listening'}</span>
                        </>
                      )}
                    </div>
                  )}

                  {showSanctuaryTelemetry && (
                    <div className="flex flex-col items-center">
                      <span className="font-mono text-4xl font-bold tabular-nums tracking-tight text-[var(--smriti-ink)]">
                        {playCount}
                      </span>
                      <span className="text-[11px] font-semibold text-[var(--smriti-ink-muted)] mt-0.5">
                        {playCount === 1 ? 'Verified Play' : 'Verified Plays'} ·{' '}
                        <span style={{ color: playTheme.hex }}>{playTheme.label}</span>
                      </span>
                    </div>
                  )}

                  {(terms.length > 0 || bookmarksCount > 0) && (
                    <div className="flex flex-wrap items-center justify-center gap-1 mt-0.5">
                      {terms.map((term) => (
                        <span
                          key={term}
                          className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-[var(--smriti-surface-tint)] border border-[var(--smriti-border)] text-[var(--smriti-ink-muted)]"
                        >
                          {term}
                        </span>
                      ))}
                      {bookmarksCount > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-[var(--smriti-surface-tint)] border border-[var(--smriti-border)] text-[var(--smriti-gold)]">
                          <Bookmark size={10} />
                          {bookmarksCount}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return null;
};
