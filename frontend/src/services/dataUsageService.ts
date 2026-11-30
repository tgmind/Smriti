import { MobileDataUsageSnapshot } from '../types';

const STORAGE_KEY_PREFIX = 'smriti_data_usage_v1';

interface PersistedUsage {
  cellularRxBytes: number;
  cellularTxBytes: number;
  wifiRxBytes: number;
  wifiTxBytes: number;
  cacheSavedBytes: number;
  cycleStartedAt: string;
}

type NetworkStateProvider = () => {
  networkType: 'wifi' | 'cellular' | 'offline' | 'unknown';
  isMetered: boolean;
};

class DataUsageService {
  private listeners: Set<(snapshot: MobileDataUsageSnapshot) => void> = new Set();
  private userId: string = 'guest';
  private cache: PersistedUsage | null = null;
  private networkProvider: NetworkStateProvider | null = null;

  public registerNetworkProvider(provider: NetworkStateProvider): void {
    this.networkProvider = provider;
  }

  private resolveNetworkState(): {
    networkType: 'wifi' | 'cellular' | 'offline' | 'unknown';
    isMetered: boolean;
  } {
    if (this.networkProvider) {
      try {
        return this.networkProvider();
      } catch {
        // Fallback below
      }
    }
    try {
      const nativeBridge = typeof window !== 'undefined' ? (window as any).SmritiBridge : null;
      const transport = nativeBridge?.getNetworkTransportType?.();
      if (transport === 'cellular') return { networkType: 'cellular', isMetered: true };
      if (transport === 'wifi') return { networkType: 'wifi', isMetered: false };
      if (transport === 'offline') return { networkType: 'offline', isMetered: false };
    } catch {
      // ignore
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { networkType: 'offline', isMetered: false };
    }
    return { networkType: 'wifi', isMetered: false };
  }

  private getStorageKey(): string {
    return `${STORAGE_KEY_PREFIX}_${this.userId || 'guest'}`;
  }

  public setUserId(uid?: string | null): void {
    const normalized = uid && uid.trim() ? uid.trim() : 'guest';
    if (normalized === this.userId && this.cache) return;
    this.userId = normalized;
    this.cache = null;
    this.load();
    this.notify();
  }

  private defaultUsage(): PersistedUsage {
    return {
      cellularRxBytes: 0,
      cellularTxBytes: 0,
      wifiRxBytes: 0,
      wifiTxBytes: 0,
      cacheSavedBytes: 0,
      cycleStartedAt: new Date().toISOString(),
    };
  }

  private load(): PersistedUsage {
    if (this.cache) return this.cache;
    let parsed: PersistedUsage = this.defaultUsage();
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(this.getStorageKey());
        if (raw) {
          const obj = JSON.parse(raw);
          parsed = {
            cellularRxBytes: Number(obj.cellularRxBytes) || 0,
            cellularTxBytes: Number(obj.cellularTxBytes) || 0,
            wifiRxBytes: Number(obj.wifiRxBytes) || 0,
            wifiTxBytes: Number(obj.wifiTxBytes) || 0,
            cacheSavedBytes: Number(obj.cacheSavedBytes) || 0,
            cycleStartedAt: typeof obj.cycleStartedAt === 'string' && obj.cycleStartedAt ? obj.cycleStartedAt : new Date().toISOString(),
          };
        }
      } catch {
        // Use defaults cleanly
      }
    }
    this.cache = parsed;
    return parsed;
  }

  private persist(): void {
    if (!this.cache || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.getStorageKey(), JSON.stringify(this.cache));
    } catch {
      // Ignore storage quota errors
    }
  }

  private notify(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {
        // Ignore subscriber errors
      }
    });
  }

  /**
   * Records exact RX (download/stream) or TX (upload/sync) bytes broken down by cellular vs wifi.
   */
  public recordTransfer(
    direction: 'download' | 'upload',
    bytes: number,
    explicitNetworkType?: 'wifi' | 'cellular' | 'offline' | 'unknown'
  ): void {
    if (!Number.isFinite(bytes) || bytes <= 0) return;
    const rounded = Math.round(bytes);
    const usage = this.load();
    const netType = explicitNetworkType || this.resolveNetworkState().networkType;

    if (netType === 'cellular') {
      if (direction === 'download') {
        usage.cellularRxBytes += rounded;
      } else {
        usage.cellularTxBytes += rounded;
      }
    } else if (netType === 'wifi') {
      if (direction === 'download') {
        usage.wifiRxBytes += rounded;
      } else {
        usage.wifiTxBytes += rounded;
      }
    }

    this.persist();

    // Mirror explicitly into native Android stats manager if running in APK WebView
    try {
      const nativeBridge = typeof window !== 'undefined' ? (window as any).SmritiBridge : null;
      if (nativeBridge && typeof nativeBridge.recordDataTransferBytes === 'function') {
        nativeBridge.recordDataTransferBytes(direction, netType, rounded, 0);
      }
    } catch {
      // Ignore bridge reflection errors
    }

    this.notify();
  }

  /**
   * Records bytes avoided over network thanks to local IndexedDB / ExoPlayer SimpleCache hit.
   */
  public recordCacheHitSaved(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0) return;
    const rounded = Math.round(bytes);
    const usage = this.load();
    usage.cacheSavedBytes += rounded;
    this.persist();

    try {
      const nativeBridge = typeof window !== 'undefined' ? (window as any).SmritiBridge : null;
      if (nativeBridge && typeof nativeBridge.recordDataTransferBytes === 'function') {
        nativeBridge.recordDataTransferBytes('cache_hit', this.resolveNetworkState().networkType, 0, rounded);
      }
    } catch {
      // Ignore bridge errors
    }

    this.notify();
  }

  public getSnapshot(): MobileDataUsageSnapshot {
    const local = this.load();
    const netState = this.resolveNetworkState();
    const netType = netState.networkType;

    let nativeCellularRx = 0;
    let nativeCellularTx = 0;
    let nativeWifiRx = 0;
    let nativeWifiTx = 0;
    let nativeSaved = 0;
    let nativeSupported = false;
    let nativeMetered = netType === 'cellular' || netState.isMetered;

    try {
      const nativeBridge = typeof window !== 'undefined' ? (window as any).SmritiBridge : null;
      if (nativeBridge && typeof nativeBridge.getMobileDataUsage === 'function') {
        const raw = nativeBridge.getMobileDataUsage();
        if (raw) {
          const parsed = JSON.parse(raw);
          nativeSupported = Boolean(parsed.nativeSupported);
          nativeCellularRx = Number(parsed.cellularRxBytes) || 0;
          nativeCellularTx = Number(parsed.cellularTxBytes) || 0;
          nativeWifiRx = Number(parsed.wifiRxBytes) || 0;
          nativeWifiTx = Number(parsed.wifiTxBytes) || 0;
          nativeSaved = Number(parsed.cacheSavedBytes) || 0;
          if (typeof parsed.isMetered === 'boolean') {
            nativeMetered = parsed.isMetered;
          }
        }
      }
    } catch {
      // Fallback to web/persisted accounting
    }

    return {
      cellularRxBytes: Math.max(local.cellularRxBytes, nativeCellularRx),
      cellularTxBytes: Math.max(local.cellularTxBytes, nativeCellularTx),
      wifiRxBytes: Math.max(local.wifiRxBytes, nativeWifiRx),
      wifiTxBytes: Math.max(local.wifiTxBytes, nativeWifiTx),
      cacheSavedBytes: Math.max(local.cacheSavedBytes, nativeSaved),
      cycleStartedAt: local.cycleStartedAt,
      isMetered: nativeMetered,
      networkType: netType,
      nativeSupported,
    };
  }

  public resetCycle(): void {
    this.cache = this.defaultUsage();
    this.persist();
    try {
      const nativeBridge = typeof window !== 'undefined' ? (window as any).SmritiBridge : null;
      if (nativeBridge && typeof nativeBridge.resetMobileDataCycle === 'function') {
        nativeBridge.resetMobileDataCycle();
      }
    } catch {
      // Ignore bridge error
    }
    this.notify();
  }

  public subscribe(listener: (snapshot: MobileDataUsageSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const dataUsageService = new DataUsageService();
