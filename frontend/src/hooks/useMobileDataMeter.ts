import { useEffect, useState, useCallback } from 'react';
import { MobileDataUsageSnapshot } from '../types';
import { dataUsageService } from '../services/dataUsageService';
import { networkService } from '../services/networkService';

export function useMobileDataMeter() {
  const [usage, setUsage] = useState<MobileDataUsageSnapshot>(() => dataUsageService.getSnapshot());

  const refresh = useCallback(() => {
    setUsage(dataUsageService.getSnapshot());
  }, []);

  useEffect(() => {
    const unsubData = dataUsageService.subscribe((snap) => {
      setUsage(snap);
    });
    const unsubNet = networkService.subscribe(() => {
      refresh();
    });

    // Periodic lightweight sync so native OS TrafficStats deltas appear live when visible
    const interval = typeof window !== 'undefined'
      ? window.setInterval(refresh, 8000)
      : null;

    return () => {
      unsubData();
      unsubNet();
      if (interval !== null) clearInterval(interval);
    };
  }, [refresh]);

  const resetCycle = useCallback(() => {
    dataUsageService.resetCycle();
  }, []);

  return {
    usage,
    refresh,
    resetCycle,
    cellularTotalBytes: usage.cellularRxBytes + usage.cellularTxBytes,
    wifiTotalBytes: usage.wifiRxBytes + usage.wifiTxBytes,
  };
}
