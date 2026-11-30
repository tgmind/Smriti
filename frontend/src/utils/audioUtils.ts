/**
 * Audio Utilities for Smriti
 * Handles audio duration extraction, waveform generation/downsampling,
 * format inference, title sanitization, and size formatting.
 */

const MAX_DECODE_DURATION_FALLBACK_BYTES = 25 * 1024 * 1024; // 25 MB safety cap

async function decodeDurationWithAudioContext(file: File | Blob): Promise<number | null> {
  if (!file || file.size <= 0 || file.size > MAX_DECODE_DURATION_FALLBACK_BYTES) {
    return null;
  }

  const AudioContextClass =
    (typeof window !== 'undefined' &&
      (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)) ||
    (typeof globalThis !== 'undefined' && (globalThis as unknown as { AudioContext?: typeof AudioContext }).AudioContext);

  if (!AudioContextClass) {
    return null;
  }

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContextClass();
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    if (decoded && Number.isFinite(decoded.duration) && decoded.duration > 0) {
      return Math.max(1, Math.round(decoded.duration));
    }
    return null;
  } catch {
    return null;
  } finally {
    if (ctx && ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

/**
 * Extracts audio duration in seconds from a File or Blob.
 * Uses HTML5 Audio in browser with safe timeout, decoder cleanup, and bounded
 * AudioContext fallback for WebM streams reporting Infinity duration.
 * Falls back to 60s in environments without Audio API support (e.g., node/SSR).
 */
export const getAudioFileDuration = (file: File | Blob, timeoutMs = 3000): Promise<number> => {
  return new Promise((resolve) => {
    if (
      typeof window === 'undefined' ||
      typeof Audio === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      resolve(60);
      return;
    }

    try {
      const url = URL.createObjectURL(file);
      const audio = new Audio();
      audio.preload = 'metadata';

      let settled = false;
      const cleanup = () => {
        if (!settled) {
          settled = true;
          try {
            audio.onloadedmetadata = null;
            audio.onerror = null;
            if (typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(url);
            }
            audio.removeAttribute('src');
            if (typeof audio.load === 'function') {
              audio.load();
            }
          } catch {
            // ignore media cleanup errors
          }
        }
      };

      const timer = setTimeout(() => {
        cleanup();
        resolve(60); // 60s fallback on metadata timeout
      }, timeoutMs);

      audio.onloadedmetadata = () => {
        clearTimeout(timer);
        const rawDuration = audio.duration;
        cleanup();

        if (Number.isFinite(rawDuration) && rawDuration > 0) {
          resolve(Math.max(1, Math.round(rawDuration)));
          return;
        }

        // Chromium MediaRecorder WebM streams can report Infinity duration.
        // Try a bounded Web Audio decode before falling back to 60s.
        void decodeDurationWithAudioContext(file).then((decodedDuration) => {
          resolve(decodedDuration ?? 60);
        });
      };

      audio.onerror = () => {
        clearTimeout(timer);
        cleanup();
        resolve(60);
      };

      audio.src = url;
    } catch {
      resolve(60);
    }
  });
};

/**
 * Sanitizes a raw audio file name into a clean, human-readable study note title.
 * e.g., "Physics_Lecture_04-Optics.mp3" -> "Physics Lecture 04 Optics"
 */
export const sanitizeAudioTitle = (fileName: string): string => {
  if (!fileName) return 'Audio Note';
  // Remove file extension
  const withoutExt = fileName.replace(/\.[^/.]+$/, '');
  // Replace underscores, hyphens, and multiple dots with single spaces
  const clean = withoutExt
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return clean || 'Audio Note';
};

/**
 * Generates an array of normalized waveform peaks (15-95) for visual audio rendering.
 */
export const generateWaveformPeaks = (sampleCount = 32): number[] => {
  if (!Number.isFinite(sampleCount) || sampleCount <= 0) return [];
  const count = Math.floor(sampleCount);
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    // Generate organic-looking speech/audio energy curves
    const base = Math.sin((i / count) * Math.PI) * 45;
    const variation = Math.sin(i * 1.5) * 20 + 20;
    peaks.push(Math.max(15, Math.min(95, Math.round(base + variation))));
  }
  return peaks;
};

/**
 * Downsamples a variable-length array of live amplitude samples into a fixed-size
 * normalized peak array in [15, 95]. Falls back to generateWaveformPeaks if empty.
 */
export const downsamplePeaks = (samples: number[], targetCount = 32): number[] => {
  if (!Number.isFinite(targetCount) || targetCount <= 0) return [];
  const count = Math.floor(targetCount);
  if (!Array.isArray(samples) || samples.length === 0) {
    return generateWaveformPeaks(count);
  }

  const clampPeak = (v: number): number => {
    if (!Number.isFinite(v)) return 15;
    return Math.max(15, Math.min(95, Math.round(v)));
  };

  if (samples.length <= count) {
    const result: number[] = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.min(samples.length - 1, Math.floor((i / count) * samples.length));
      result.push(clampPeak(samples[idx]));
    }
    return result;
  }

  const bucketSize = samples.length / count;
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * bucketSize);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((i + 1) * bucketSize)));
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const val = Number.isFinite(samples[j]) ? samples[j] : 0;
      if (val > maxVal) maxVal = val;
    }
    peaks.push(clampPeak(maxVal));
  }
  return peaks;
};

/**
 * Infers a short file format identifier from a MIME type or filename.
 */
export const inferAudioFileFormat = (mimeTypeOrName?: string): string => {
  if (!mimeTypeOrName || typeof mimeTypeOrName !== 'string') return 'm4a';
  const normalized = mimeTypeOrName.trim().toLowerCase();
  if (!normalized) return 'm4a';

  if (normalized.includes('webm')) return 'webm';
  if (normalized.includes('wav') || normalized.includes('wave')) return 'wav';
  if (normalized.includes('ogg') || normalized.includes('opus')) return 'ogg';
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return 'mp3';
  if (normalized.includes('mp4') || normalized.includes('m4a') || normalized.includes('aac')) {
    return 'm4a';
  }

  const extMatch = normalized.match(/\.([a-z0-9]{2,5})(?:[?#].*)?$/);
  if (extMatch && extMatch[1]) {
    const ext = extMatch[1];
    if (ext === 'mp4' || ext === 'aac') return 'm4a';
    return ext;
  }

  return 'm4a';
};

/**
 * Formats byte count into human-readable string (e.g. "4.20 MB", "850 KB", "512 B").
 */
export const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
  }
  const kb = bytes / 1024;
  return `${Math.round(kb)} KB`;
};

/**
 * Formats an ISO date string into compact music-player date badge (e.g. "Nov 30").
 */
export const formatShortDate = (isoString?: string | null): string => {
  if (!isoString) return '';
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
};
