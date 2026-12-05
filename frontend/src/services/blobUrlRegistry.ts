/**
 * Centralized Blob URL Registry to prevent memory leaks and stale object URLs
 * across signed-in account cache clears and audio reloads.
 */
class BlobUrlRegistry {
  private urlsByKey: Map<string, string> = new Map();

  public register(key: string, blob: Blob): string {
    this.revoke(key);
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return '';
    }
    const url = URL.createObjectURL(blob);
    this.urlsByKey.set(key, url);
    return url;
  }

  public get(key: string): string | undefined {
    return this.urlsByKey.get(key);
  }

  public revoke(key: string): void {
    const existing = this.urlsByKey.get(key);
    if (existing) {
      try {
        if (existing.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(existing);
        }
      } catch {
        // Ignore revoke errors
      }
      this.urlsByKey.delete(key);
    }
  }

  public revokeAll(): void {
    for (const key of Array.from(this.urlsByKey.keys())) {
      this.revoke(key);
    }
  }

  public size(): number {
    return this.urlsByKey.size;
  }
}

export const blobUrlRegistry = new BlobUrlRegistry();
