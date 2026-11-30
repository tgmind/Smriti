/**
 * Web Audio Recorder & Lightweight DSP Noise-Removal Engine
 * Zero-dependency browser/WebView capture pipeline with:
 * - Mode-aware WebAudio DSP (high-pass, 50/60Hz notch, gentle de-esser, speech compressor)
 * - Clean DSP bypass when noise suppression is disabled
 * - Throttled ~10Hz (100ms) amplitude metering (no requestAnimationFrame churn)
 * - Accurate active-recording stopwatch across pause/resume
 * - Strict AudioContext, node, timer, and MediaStreamTrack cleanup on stop & error paths
 */
import { downsamplePeaks } from '../utils/audioUtils';
import { NoiseReductionLevel } from '../types';
import {
  createAdaptiveNoiseGateWorklet,
  getNoiseReductionParams,
  polishRecordedBlob
} from './audioPostProcessor';

export type RecordingMode = 'voice' | 'lecture' | 'music' | 'standard';
export type NormalizedRecordingMode = 'voice' | 'lecture' | 'music';
export type WebAudioRecorderState = 'idle' | 'recording' | 'paused' | 'stopping';

export interface WebAudioRecorderOptions {
  enableNoiseSuppression?: boolean;
  noiseReductionLevel?: NoiseReductionLevel;
  normalizeLoudnessOnStop?: boolean;
  recordingMode?: RecordingMode;
  audioBitsPerSecond?: number;
  amplitudeIntervalMs?: number;
  onAmplitudeSample?: (amplitude: number) => void;
  onError?: (error: Error) => void;
}

export interface WebAudioRecordingResult {
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
  peaks: number[];
}

const DEFAULT_AMPLITUDE_INTERVAL_MS = 100;
const MAX_RECORDED_PEAK_SAMPLES = 18_000; // ~30 min at 10Hz
const STOP_TIMEOUT_MS = 2000;

function normalizeRecordingMode(mode?: RecordingMode): NormalizedRecordingMode {
  if (mode === 'lecture') return 'lecture';
  if (mode === 'music') return 'music';
  return 'voice';
}

function getAudioContextConstructor(): (typeof AudioContext) | null {
  if (typeof window !== 'undefined') {
    const win = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    if (win.AudioContext) return win.AudioContext;
    if (win.webkitAudioContext) return win.webkitAudioContext;
  }
  if (typeof globalThis !== 'undefined') {
    const g = globalThis as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    if (g.AudioContext) return g.AudioContext;
    if (g.webkitAudioContext) return g.webkitAudioContext;
  }
  return null;
}

function getMediaRecorderConstructor(): (typeof MediaRecorder) | null {
  if (typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined') {
    return window.MediaRecorder;
  }
  if (typeof globalThis !== 'undefined' && typeof (globalThis as unknown as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder !== 'undefined') {
    return (globalThis as unknown as { MediaRecorder: typeof MediaRecorder }).MediaRecorder;
  }
  return null;
}

function selectPreferredMimeType(RecorderCtor: typeof MediaRecorder): string {
  if (typeof RecorderCtor.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4'
  ];
  for (const candidate of candidates) {
    try {
      if (RecorderCtor.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // try next mime candidate
    }
  }
  return '';
}

function createMediaRecorderWithFallback(
  RecorderCtor: typeof MediaRecorder,
  stream: MediaStream,
  mimeType: string,
  audioBitsPerSecond: number
): MediaRecorder {
  const attempts: Array<MediaRecorderOptions | undefined> = [];
  if (mimeType) {
    attempts.push({ mimeType, audioBitsPerSecond });
    attempts.push({ mimeType });
  } else {
    attempts.push({ audioBitsPerSecond });
  }
  attempts.push(undefined);

  let lastErr: unknown;
  for (const opts of attempts) {
    try {
      return opts ? new RecorderCtor(stream, opts) : new RecorderCtor(stream);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Unable to initialize MediaRecorder');
}

export class WebAudioRecorder {
  private state: WebAudioRecorderState = 'idle';
  private lastError: string | null = null;

  private rawStream: MediaStream | null = null;
  private destinationStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private nodes: AudioNode[] = [];
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private selectedMimeType = '';

  private amplitudeTimer: ReturnType<typeof setInterval> | null = null;
  private amplitudeIntervalMs = DEFAULT_AMPLITUDE_INTERVAL_MS;
  private onAmplitudeSample?: (amplitude: number) => void;
  private onError?: (error: Error) => void;

  private accumulatedActiveMs = 0;
  private segmentStartMs = 0;
  private recordedSamples: number[] = [];

  private stopPromise: Promise<WebAudioRecordingResult> | null = null;
  private activeStopReject: ((err: Error) => void) | null = null;
  private normalizeLoudnessOnStop = false;
  private activeNsLevel: NoiseReductionLevel = 'balanced';

  public isSupported(): boolean {
    const hasGetUserMedia =
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function';
    const hasRecorder = getMediaRecorderConstructor() !== null;
    const hasAudioContext = getAudioContextConstructor() !== null;
    return hasGetUserMedia && hasRecorder && hasAudioContext;
  }

  public getState(): WebAudioRecorderState {
    return this.state;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getElapsedSeconds(): number {
    let totalMs = this.accumulatedActiveMs;
    if (this.state === 'recording' && this.segmentStartMs > 0) {
      totalMs += Math.max(0, Date.now() - this.segmentStartMs);
    }
    return Number((totalMs / 1000).toFixed(3));
  }

  public async start(options: WebAudioRecorderOptions = {}): Promise<boolean> {
    if (this.state !== 'idle') {
      await this.dispose();
    }

    this.lastError = null;
    this.onAmplitudeSample = options.onAmplitudeSample;
    this.onError = options.onError;
    this.amplitudeIntervalMs = Math.max(
      40,
      options.amplitudeIntervalMs ?? DEFAULT_AMPLITUDE_INTERVAL_MS
    );

    const normalizedMode = normalizeRecordingMode(options.recordingMode);
    const nsLevel: NoiseReductionLevel = options.noiseReductionLevel || 'balanced';
    this.activeNsLevel = nsLevel;
    this.normalizeLoudnessOnStop = Boolean(options.normalizeLoudnessOnStop);
    const enableNoiseSuppression =
      nsLevel === 'off'
        ? false
        : (options.enableNoiseSuppression ?? (normalizedMode !== 'music'));
    const targetBitrate =
      options.audioBitsPerSecond ?? (normalizedMode === 'music' ? 96_000 : 64_000);
    const nsParams = getNoiseReductionParams(nsLevel);

    try {
      if (!this.isSupported()) {
        throw new Error('Web Audio recording APIs are not supported in this environment');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          noiseSuppression: enableNoiseSuppression,
          echoCancellation: enableNoiseSuppression,
          autoGainControl: enableNoiseSuppression,
          channelCount: 1,
          sampleRate: 44100
        }
      });
      this.rawStream = stream;

      const AudioContextCtor = getAudioContextConstructor();
      if (!AudioContextCtor) {
        throw new Error('AudioContext is unavailable');
      }

      const ctx = new AudioContextCtor();
      this.audioContext = ctx;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);
      this.nodes.push(source);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      this.analyser = analyser;
      this.nodes.push(analyser);

      let recordStream: MediaStream = stream;

      if (enableNoiseSuppression && typeof ctx.createMediaStreamDestination === 'function') {
        const destination = ctx.createMediaStreamDestination();
        this.destinationStream = destination.stream;
        this.nodes.push(destination);

        const notch50 = ctx.createBiquadFilter();
        notch50.type = 'notch';
        notch50.frequency.value = 50;
        notch50.Q.value = 4.0;
        this.nodes.push(notch50);

        const notch60 = ctx.createBiquadFilter();
        notch60.type = 'notch';
        notch60.frequency.value = 60;
        notch60.Q.value = 4.0;
        this.nodes.push(notch60);

        const compressor = ctx.createDynamicsCompressor();
        this.nodes.push(compressor);

        if (normalizedMode === 'music') {
          // Preserve musical bass and high-frequency sparkle; only notch mains hum + gentle leveling
          compressor.threshold.value = -14;
          compressor.knee.value = 18;
          compressor.ratio.value = 2.0;
          compressor.attack.value = 0.01;
          compressor.release.value = 0.3;

          source.connect(notch50);
          notch50.connect(notch60);
          notch60.connect(compressor);
          compressor.connect(analyser);
          compressor.connect(destination);
        } else {
          // Speech DSP chain: High-pass rumble cut -> 50/60Hz notch -> 9.5kHz de-esser -> speech leveling
          const highPass = ctx.createBiquadFilter();
          highPass.type = 'highpass';
          highPass.frequency.value = normalizedMode === 'lecture' ? 100 : 85;
          highPass.Q.value = 0.7;
          this.nodes.push(highPass);

          const deEsser = ctx.createBiquadFilter();
          deEsser.type = 'highshelf';
          deEsser.frequency.value = 9500;
          deEsser.gain.value = normalizedMode === 'lecture' ? -3.5 : -3.0;
          this.nodes.push(deEsser);

          compressor.threshold.value =
            normalizedMode === 'lecture'
              ? -28
              : nsLevel === 'studio'
              ? nsParams.compressorThreshold
              : nsLevel === 'light'
              ? nsParams.compressorThreshold
              : -24;
          compressor.knee.value = 12;
          compressor.ratio.value =
            normalizedMode === 'lecture'
              ? 4.5
              : nsLevel === 'studio' || nsLevel === 'light'
              ? nsParams.compressorRatio
              : 3.5;
          compressor.attack.value = 0.003;
          compressor.release.value = 0.25;

          const workletNode = await createAdaptiveNoiseGateWorklet(ctx, nsLevel);
          source.connect(highPass);
          highPass.connect(notch50);
          notch50.connect(notch60);
          notch60.connect(deEsser);
          if (workletNode) {
            this.nodes.push(workletNode);
            deEsser.connect(workletNode);
            workletNode.connect(compressor);
          } else {
            deEsser.connect(compressor);
          }
          compressor.connect(analyser);
          compressor.connect(destination);
        }

        recordStream = destination.stream;
      } else {
        // Bypass DSP filter nodes cleanly while keeping AnalyserNode connected for live metering
        source.connect(analyser);
      }

      const RecorderCtor = getMediaRecorderConstructor();
      if (!RecorderCtor) {
        throw new Error('MediaRecorder is unavailable');
      }

      const preferredMime = selectPreferredMimeType(RecorderCtor);
      const recorder = createMediaRecorderWithFallback(
        RecorderCtor,
        recordStream,
        preferredMime,
        targetBitrate
      );
      this.mediaRecorder = recorder;
      this.selectedMimeType = preferredMime || recorder.mimeType || 'audio/webm';
      this.audioChunks = [];
      this.recordedSamples = [];
      this.accumulatedActiveMs = 0;
      this.segmentStartMs = Date.now();

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          this.audioChunks.push(event.data);
        }
      };

      recorder.onerror = (event: Event) => {
        const err = new Error(
          `MediaRecorder error${(event as { error?: { message?: string } })?.error?.message ? `: ${(event as { error?: { message?: string } }).error!.message}` : ''}`
        );
        this.lastError = err.message;
        this.onError?.(err);
        if (this.activeStopReject) {
          const rejectStop = this.activeStopReject;
          this.activeStopReject = null;
          rejectStop(err);
        }
        void this.cleanup();
      };

      recorder.start(250);
      this.state = 'recording';
      this.startAmplitudeTimer();
      return true;
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error('Failed to start audio recording');
      this.lastError = errorObj.message;
      this.onError?.(errorObj);
      await this.cleanup();
      return false;
    }
  }

  public pause(): boolean {
    if (this.state !== 'recording' || !this.mediaRecorder) {
      return false;
    }
    this.stopAmplitudeTimer();
    if (this.segmentStartMs > 0) {
      this.accumulatedActiveMs += Math.max(0, Date.now() - this.segmentStartMs);
      this.segmentStartMs = 0;
    }
    try {
      if (this.mediaRecorder.state === 'recording' && typeof this.mediaRecorder.pause === 'function') {
        this.mediaRecorder.pause();
      }
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error('Failed to pause recording');
      this.lastError = errorObj.message;
      this.onError?.(errorObj);
      return false;
    }
    this.state = 'paused';
    return true;
  }

  public resume(): boolean {
    if (this.state !== 'paused' || !this.mediaRecorder) {
      return false;
    }
    try {
      if (this.mediaRecorder.state === 'paused' && typeof this.mediaRecorder.resume === 'function') {
        this.mediaRecorder.resume();
      }
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error('Failed to resume recording');
      this.lastError = errorObj.message;
      this.onError?.(errorObj);
      return false;
    }
    this.segmentStartMs = Date.now();
    this.state = 'recording';
    this.startAmplitudeTimer();
    return true;
  }

  public stop(): Promise<WebAudioRecordingResult> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    if (this.state === 'idle' || !this.mediaRecorder) {
      return Promise.reject(new Error('No active recording to stop'));
    }

    if (this.state === 'recording' && this.segmentStartMs > 0) {
      this.accumulatedActiveMs += Math.max(0, Date.now() - this.segmentStartMs);
      this.segmentStartMs = 0;
    }

    this.stopAmplitudeTimer();
    this.state = 'stopping';

    const recorder = this.mediaRecorder;
    const totalActiveMs = this.accumulatedActiveMs;

    const promise = (async (): Promise<WebAudioRecordingResult> => {
      try {
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          let timeoutId: ReturnType<typeof setTimeout> | null = null;

          const finish = () => {
            if (!settled) {
              settled = true;
              if (timeoutId !== null) clearTimeout(timeoutId);
              this.activeStopReject = null;
              resolve();
            }
          };

          this.activeStopReject = (err: Error) => {
            if (!settled) {
              settled = true;
              if (timeoutId !== null) clearTimeout(timeoutId);
              this.activeStopReject = null;
              reject(err);
            }
          };

          recorder.onstop = finish;

          timeoutId = setTimeout(finish, STOP_TIMEOUT_MS);

          if (recorder.state === 'inactive') {
            finish();
            return;
          }

          try {
            recorder.stop();
          } catch (stopErr) {
            if (!settled) {
              settled = true;
              clearTimeout(timeoutId);
              this.activeStopReject = null;
              reject(stopErr instanceof Error ? stopErr : new Error('Failed to stop MediaRecorder'));
            }
          }
        });

        const rawMimeType = recorder.mimeType || this.selectedMimeType || 'audio/webm';
        let blob = new Blob(this.audioChunks, { type: rawMimeType });
        let finalMimeType = rawMimeType;
        if (this.normalizeLoudnessOnStop && blob.size > 0) {
          const polished = await polishRecordedBlob(blob, {
            applyNoiseClean: this.activeNsLevel !== 'off',
            normalizeLoudness: true,
          });
          if (polished && polished.size > 0) {
            blob = polished;
            finalMimeType = polished.type || finalMimeType;
          }
        }
        const durationSeconds =
          totalActiveMs > 0 ? Math.max(0.1, Number((totalActiveMs / 1000).toFixed(3))) : 0;
        const peaks = downsamplePeaks(this.recordedSamples, 32);

        return {
          blob,
          mimeType: finalMimeType,
          durationSeconds,
          peaks
        };
      } finally {
        await this.cleanup();
      }
    })();

    this.stopPromise = promise;
    return promise;
  }

  public async dispose(): Promise<void> {
    this.stopAmplitudeTimer();
    if (this.activeStopReject) {
      const rejectStop = this.activeStopReject;
      this.activeStopReject = null;
      rejectStop(new Error('Recording disposed'));
    }
    if (this.mediaRecorder) {
      try {
        this.mediaRecorder.onstop = null;
        this.mediaRecorder.ondataavailable = null;
        this.mediaRecorder.onerror = null;
        if (this.mediaRecorder.state !== 'inactive') {
          this.mediaRecorder.stop();
        }
      } catch {
        // ignore recorder abort errors
      }
    }
    await this.cleanup();
  }

  private startAmplitudeTimer(): void {
    this.stopAmplitudeTimer();
    this.amplitudeTimer = setInterval(() => {
      if (this.state !== 'recording' || !this.analyser) return;
      const amp = this.readNormalizedAmplitude(this.analyser);
      if (this.recordedSamples.length < MAX_RECORDED_PEAK_SAMPLES) {
        this.recordedSamples.push(amp);
      }
      this.onAmplitudeSample?.(amp);
    }, this.amplitudeIntervalMs);
  }

  private stopAmplitudeTimer(): void {
    if (this.amplitudeTimer !== null) {
      clearInterval(this.amplitudeTimer);
      this.amplitudeTimer = null;
    }
  }

  private readNormalizedAmplitude(analyser: AnalyserNode): number {
    const binCount = analyser.frequencyBinCount || 32;
    if (typeof analyser.getByteTimeDomainData === 'function') {
      const data = new Uint8Array(analyser.fftSize || binCount * 2);
      analyser.getByteTimeDomainData(data);
      let sumSquares = 0;
      for (let i = 0; i < data.length; i++) {
        const centered = (data[i] - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / Math.max(1, data.length));
      return Math.max(12, Math.min(95, Math.round(12 + rms * 220)));
    }
    if (typeof analyser.getByteFrequencyData === 'function') {
      const data = new Uint8Array(binCount);
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        sum += data[i];
      }
      const avg = sum / Math.max(1, data.length);
      return Math.max(12, Math.min(95, Math.round((avg / 128) * 100)));
    }
    return 15;
  }

  private async cleanup(): Promise<void> {
    this.stopAmplitudeTimer();
    this.activeStopReject = null;

    if (this.mediaRecorder) {
      this.mediaRecorder.ondataavailable = null;
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.onerror = null;
      this.mediaRecorder = null;
    }

    for (const node of this.nodes) {
      try {
        if (typeof node.disconnect === 'function') {
          node.disconnect();
        }
      } catch {
        // ignore node disconnect errors
      }
    }
    this.nodes = [];
    this.analyser = null;

    const stopTracks = (stream: MediaStream | null) => {
      if (!stream || typeof stream.getTracks !== 'function') return;
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track stop errors
        }
      }
    };
    stopTracks(this.rawStream);
    stopTracks(this.destinationStream);
    this.rawStream = null;
    this.destinationStream = null;

    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        try {
          await ctx.close();
        } catch {
          // ignore AudioContext close errors
        }
      }
    }

    this.audioChunks = [];
    this.recordedSamples = [];
    this.accumulatedActiveMs = 0;
    this.segmentStartMs = 0;
    this.stopPromise = null;
    this.state = 'idle';
  }
}

export function createWebAudioRecorder(): WebAudioRecorder {
  return new WebAudioRecorder();
}

export const webAudioRecorder = new WebAudioRecorder();
