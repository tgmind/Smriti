import { bridge } from './bridge';

export type AdPlacement =
  | 'player_cover'
  | 'library_banner'
  | 'progress_footer'
  | 'rewarded_focus_pass';

export type AdRenderMode =
  | 'adsense'
  | 'admob'
  | 'unconfigured_ready'
  | 'offline_fallback'
  | 'focus_pass_active';

export interface AdSlotConfig {
  placement: AdPlacement;
  adsenseClient: string;
  adsenseSlotId: string;
  admobUnitId: string;
  recommendedSize: string;
}

const FOCUS_PASS_KEY_PREFIX = 'smriti_ad_free_until_';
const DEFAULT_FOCUS_PASS_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
let adsenseScriptInjected = false;

class AdService {
  private currentUserId = 'guest';
  private listeners: Set<() => void> = new Set();

  public setUserId(userId?: string | null) {
    this.currentUserId = userId && userId.trim() ? userId.trim() : 'guest';
    this.emit();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber error
      }
    });
  }

  public getAdsenseClient(): string {
    return (import.meta.env.VITE_ADSENSE_CLIENT || '').trim();
  }

  public getSlotConfig(placement: AdPlacement): AdSlotConfig {
    const adsenseClient = this.getAdsenseClient();
    const slotMap: Record<AdPlacement, { envSlot: string; admobDefault: string; size: string }> = {
      player_cover: {
        envSlot: (import.meta.env.VITE_ADSENSE_SLOT_PLAYER_COVER || '').trim(),
        admobDefault: (import.meta.env.VITE_ADMOB_UNIT_PLAYER_COVER || '').trim(),
        size: '300×250 Medium Rectangle / Native',
      },
      library_banner: {
        envSlot: (import.meta.env.VITE_ADSENSE_SLOT_LIBRARY || '').trim(),
        admobDefault: (import.meta.env.VITE_ADMOB_UNIT_LIBRARY || '').trim(),
        size: 'Adaptive Banner (320×50)',
      },
      progress_footer: {
        envSlot: (import.meta.env.VITE_ADSENSE_SLOT_PROGRESS || '').trim(),
        admobDefault: (import.meta.env.VITE_ADMOB_UNIT_PROGRESS || '').trim(),
        size: 'Adaptive Banner (320×50)',
      },
      rewarded_focus_pass: {
        envSlot: '',
        admobDefault: (import.meta.env.VITE_ADMOB_UNIT_REWARDED || '').trim(),
        size: 'Rewarded Video (24h Ad-Free)',
      },
    };

    const meta = slotMap[placement];
    return {
      placement,
      adsenseClient,
      adsenseSlotId: meta.envSlot,
      admobUnitId: meta.admobDefault,
      recommendedSize: meta.size,
    };
  }

  public getFocusPassExpiresAt(): number {
    if (typeof localStorage === 'undefined') return 0;
    try {
      const raw = localStorage.getItem(`${FOCUS_PASS_KEY_PREFIX}${this.currentUserId}`);
      const ts = raw ? parseInt(raw, 10) : 0;
      return Number.isFinite(ts) ? ts : 0;
    } catch {
      return 0;
    }
  }

  public isAdFreeFocusPassActive(): boolean {
    return this.getFocusPassExpiresAt() > Date.now();
  }

  public activateFocusPass(durationMs: number = DEFAULT_FOCUS_PASS_DURATION_MS): number {
    const expiresAt = Date.now() + durationMs;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(`${FOCUS_PASS_KEY_PREFIX}${this.currentUserId}`, String(expiresAt));
      } catch {
        // Ignore storage errors
      }
    }
    this.emit();
    return expiresAt;
  }

  public clearFocusPass() {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(`${FOCUS_PASS_KEY_PREFIX}${this.currentUserId}`);
      } catch {
        // Ignore
      }
    }
    this.emit();
  }

  public isWebAdSenseConfigured(placement: AdPlacement): boolean {
    const cfg = this.getSlotConfig(placement);
    return Boolean(cfg.adsenseClient && cfg.adsenseSlotId);
  }

  public isNativeAdMobConfigured(): boolean {
    if (!bridge.isNativeApp()) return false;
    return bridge.hasAdBridgeSupport();
  }

  public resolveRenderMode(placement: AdPlacement, isOnline: boolean): AdRenderMode {
    if (this.isAdFreeFocusPassActive()) {
      return 'focus_pass_active';
    }
    if (!isOnline) {
      return 'offline_fallback';
    }
    if (bridge.isNativeApp()) {
      return this.isNativeAdMobConfigured() && bridge.isNativeAdsConfigured()
        ? 'admob'
        : 'unconfigured_ready';
    }
    if (this.isWebAdSenseConfigured(placement)) {
      return 'adsense';
    }
    return 'unconfigured_ready';
  }

  public ensureAdSenseScriptLoaded(): boolean {
    const client = this.getAdsenseClient();
    if (!client || typeof document === 'undefined' || bridge.isNativeApp()) return false;
    if (adsenseScriptInjected) return true;

    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-smriti-adsense="true"]'
    );
    if (existing) {
      adsenseScriptInjected = true;
      return true;
    }

    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.smritiAdsense = 'true';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
    document.head.appendChild(script);
    adsenseScriptInjected = true;
    return true;
  }

  public showNativeBanner(placement: AdPlacement, rect: { left: number; top: number; width: number; height: number }) {
    if (bridge.isNativeApp()) {
      bridge.showBannerAd(placement, rect);
    }
  }

  public hideNativeBanner(placement: AdPlacement) {
    if (bridge.isNativeApp()) {
      bridge.hideBannerAd(placement);
    }
  }

  public async requestRewardedFocusPass(): Promise<{ granted: boolean; reason?: string }> {
    if (bridge.isNativeApp() && bridge.isNativeAdsConfigured()) {
      const result = await bridge.showRewardedAd();
      if (result.rewarded) {
        this.activateFocusPass();
        return { granted: true };
      }
      return { granted: false, reason: result.error || 'Ad was not completed.' };
    }

    // Future-ready pre-arrangement: when live AdMob/AdSense unit IDs are not linked yet,
    // gracefully notify caller without blocking or pretending an ad ran
    return {
      granted: false,
      reason: 'Ad unit IDs not linked yet. Focus Pass auto-activates once AdMob/AdSense IDs are added.',
    };
  }
}

export const adService = new AdService();
