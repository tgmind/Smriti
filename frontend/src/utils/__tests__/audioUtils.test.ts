import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  sanitizeAudioTitle,
  generateWaveformPeaks,
  downsamplePeaks,
  inferAudioFileFormat,
  formatFileSize,
  getAudioFileDuration
} from '../audioUtils';

describe('audioUtils', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as any).window;
    delete (globalThis as any).Audio;
    delete (globalThis as any).AudioContext;
  });

  describe('sanitizeAudioTitle', () => {
    it('strips extension and cleans underscores and hyphens into clean titles', () => {
      expect(sanitizeAudioTitle('Physics_Lecture_04-Optics.mp3')).toBe('Physics Lecture 04 Optics');
      expect(sanitizeAudioTitle('thermodynamics_chapter_1.m4a')).toBe('thermodynamics chapter 1');
      expect(sanitizeAudioTitle('Organic-Chemistry---Part.1.wav')).toBe('Organic Chemistry Part 1');
    });

    it('handles empty or extension-only input gracefully', () => {
      expect(sanitizeAudioTitle('')).toBe('Audio Note');
      expect(sanitizeAudioTitle('.mp3')).toBe('Audio Note');
    });
  });

  describe('generateWaveformPeaks', () => {
    it('generates the specified count of peaks within 15-95 range', () => {
      const peaks = generateWaveformPeaks(32);
      expect(peaks).toHaveLength(32);
      peaks.forEach(peak => {
        expect(peak).toBeGreaterThanOrEqual(15);
        expect(peak).toBeLessThanOrEqual(95);
      });
    });

    it('returns an empty array when sampleCount <= 0', () => {
      expect(generateWaveformPeaks(0)).toEqual([]);
      expect(generateWaveformPeaks(-4)).toEqual([]);
    });
  });

  describe('downsamplePeaks', () => {
    it('falls back to generated peaks on empty input and downsamples large arrays within [15, 95]', () => {
      const emptyFallback = downsamplePeaks([], 16);
      expect(emptyFallback).toHaveLength(16);

      const upsampled = downsamplePeaks([5, 50, 120], 6);
      expect(upsampled).toHaveLength(6);
      upsampled.forEach(v => {
        expect(v).toBeGreaterThanOrEqual(15);
        expect(v).toBeLessThanOrEqual(95);
      });

      const raw = Array.from({ length: 200 }, (_, i) => (i % 10 === 0 ? 90 : 20));
      const downsampled = downsamplePeaks(raw, 20);
      expect(downsampled).toHaveLength(20);
      downsampled.forEach(v => {
        expect(v).toBe(90);
      });
    });
  });

  describe('inferAudioFileFormat', () => {
    it('accurately maps MIME types and file extensions', () => {
      expect(inferAudioFileFormat('audio/webm;codecs=opus')).toBe('webm');
      expect(inferAudioFileFormat('audio/mp4')).toBe('m4a');
      expect(inferAudioFileFormat('audio/wav')).toBe('wav');
      expect(inferAudioFileFormat('audio/mpeg')).toBe('mp3');
      expect(inferAudioFileFormat('audio/ogg')).toBe('ogg');
      expect(inferAudioFileFormat('lecture_01.m4a')).toBe('m4a');
      expect(inferAudioFileFormat('clip.webm')).toBe('webm');
      expect(inferAudioFileFormat('')).toBe('m4a');
      expect(inferAudioFileFormat(undefined)).toBe('m4a');
    });
  });

  describe('formatFileSize', () => {
    it('formats megabytes, kilobytes, sub-KB bytes, and invalid values accurately', () => {
      expect(formatFileSize(4.2 * 1024 * 1024)).toBe('4.20 MB');
      expect(formatFileSize(15.5 * 1024 * 1024)).toBe('15.5 MB');
      expect(formatFileSize(850 * 1024)).toBe('850 KB');
      expect(formatFileSize(512)).toBe('512 B');
      expect(formatFileSize(1023)).toBe('1023 B');
      expect(formatFileSize(0)).toBe('0 B');
      expect(formatFileSize(-100)).toBe('0 B');
      expect(formatFileSize(Number.NaN)).toBe('0 B');
    });
  });

  describe('getAudioFileDuration', () => {
    it('returns a fallback duration when Audio API is unavailable or mocked', async () => {
      const mockBlob = new Blob(['fake audio content'], { type: 'audio/mp3' });
      const duration = await getAudioFileDuration(mockBlob);
      expect(duration).toBeGreaterThan(0);
    });

    it('clamps short clips (< 0.5s) to 1s and cleans up object URL and audio element', async () => {
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-short');
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

      let createdAudio: any = null;
      class MockAudio {
        preload = '';
        duration = 0.3;
        onloadedmetadata: (() => void) | null = null;
        onerror: (() => void) | null = null;
        removeAttribute = vi.fn();
        load = vi.fn();
        set src(_value: string) {
          queueMicrotask(() => this.onloadedmetadata?.());
        }
        constructor() {
          createdAudio = this;
        }
      }

      (globalThis as any).window = {};
      (globalThis as any).Audio = MockAudio;

      const blob = new Blob(['tiny'], { type: 'audio/webm' });
      const duration = await getAudioFileDuration(blob);

      expect(duration).toBe(1);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-short');
      expect(createdAudio.removeAttribute).toHaveBeenCalledWith('src');
      expect(createdAudio.load).toHaveBeenCalledTimes(1);
      expect(createdAudio.onloadedmetadata).toBeNull();
      expect(createdAudio.onerror).toBeNull();
    });

    it('falls back to bounded AudioContext.decodeAudioData when Audio reports Infinity duration and closes context', async () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-inf');
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

      class MockAudio {
        preload = '';
        duration = Infinity;
        onloadedmetadata: (() => void) | null = null;
        onerror: (() => void) | null = null;
        removeAttribute = vi.fn();
        load = vi.fn();
        set src(_value: string) {
          queueMicrotask(() => this.onloadedmetadata?.());
        }
      }

      const closeSpy = vi.fn(async () => {
        ctxState = 'closed';
      });
      let ctxState = 'running';
      class MockAudioContext {
        get state() {
          return ctxState;
        }
        decodeAudioData = vi.fn(async () => ({ duration: 14.6 }));
        close = closeSpy;
      }

      (globalThis as any).window = { AudioContext: MockAudioContext };
      (globalThis as any).Audio = MockAudio;
      (globalThis as any).AudioContext = MockAudioContext;

      const blob = new Blob(['webm-stream-bytes'], { type: 'audio/webm' });
      const duration = await getAudioFileDuration(blob);

      expect(duration).toBe(15);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-inf');
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    it('cleans up and resolves 60 on audio error or timeout', async () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-err');
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

      class MockErrorAudio {
        preload = '';
        duration = 0;
        onloadedmetadata: (() => void) | null = null;
        onerror: (() => void) | null = null;
        removeAttribute = vi.fn();
        load = vi.fn();
        set src(_value: string) {
          queueMicrotask(() => this.onerror?.());
        }
      }

      (globalThis as any).window = {};
      (globalThis as any).Audio = MockErrorAudio;

      const blob = new Blob(['broken'], { type: 'audio/mp3' });
      const duration = await getAudioFileDuration(blob);
      expect(duration).toBe(60);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-err');
    });
  });
});
