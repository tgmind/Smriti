import { AudioEffectsSettings, NoiseReductionLevel } from '../types';

/**
 * Pure Web Audio API DSP Engine for SMRITI:
 * 1. Adaptive AudioWorklet spectral noise gate processor (zero extra disk bloat, pure JS)
 * 2. Live Web playback Equalizer + DynamicsCompressor voice clarity chain
 * 3. Offline studio polish: noise-floor reduction + -16 LUFS RMS/peak leveling + WAV encoding
 */

export const SMRITI_WORKLET_PROCESSOR_NAME = 'smriti-voice-dsp-processor';

const WORKLET_PROCESSOR_SOURCE = `
class SmritiVoiceDspProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: 0.014, minValue: 0.0, maxValue: 0.25 },
      { name: 'attenuation', defaultValue: 0.14, minValue: 0.02, maxValue: 1.0 },
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1 }
    ];
  }

  constructor() {
    super();
    this.gain = 1.0;
    this.holdFrames = 0;
    this.noiseFloor = 0.008;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) return true;

    const enabled = (parameters.enabled && parameters.enabled[0]) > 0.5;
    const baseThresh = parameters.threshold ? parameters.threshold[0] : 0.014;
    const atten = parameters.attenuation ? parameters.attenuation[0] : 0.14;

    const inCh = input[0];
    if (!inCh) return true;

    let sumSq = 0;
    for (let i = 0; i < inCh.length; i++) {
      sumSq += inCh[i] * inCh[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, inCh.length));

    // Adaptive ambient floor tracking when signal is very soft
    if (rms < baseThresh * 1.35) {
      this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
    }

    const effectiveThresh = Math.max(baseThresh, this.noiseFloor * 1.55);
    const active = rms >= effectiveThresh;

    if (active) {
      this.holdFrames = Math.round((sampleRate / 128) * 0.14); // 140ms hold avoids word tail cuts
    } else if (this.holdFrames > 0) {
      this.holdFrames--;
    }

    const targetGain = !enabled || active || this.holdFrames > 0 ? 1.0 : atten;
    const coeff = targetGain > this.gain ? 0.35 : 0.09;
    this.gain += (targetGain - this.gain) * coeff;

    for (let c = 0; c < output.length; c++) {
      const src = input[c] || inCh;
      const dst = output[c];
      for (let i = 0; i < dst.length; i++) {
        dst[i] = enabled ? src[i] * this.gain : src[i];
      }
    }
    return true;
  }
}

registerProcessor('${SMRITI_WORKLET_PROCESSOR_NAME}', SmritiVoiceDspProcessor);
`;

export function getNoiseReductionParams(level: NoiseReductionLevel = 'balanced'): {
  threshold: number;
  attenuation: number;
  compressorThreshold: number;
  compressorRatio: number;
  presenceGainDb: number;
  enabled: boolean;
} {
  switch (level) {
    case 'studio':
      return {
        threshold: 0.02,
        attenuation: 0.08,
        compressorThreshold: -28,
        compressorRatio: 4.5,
        presenceGainDb: 3.0,
        enabled: true,
      };
    case 'light':
      return {
        threshold: 0.008,
        attenuation: 0.28,
        compressorThreshold: -20,
        compressorRatio: 2.5,
        presenceGainDb: 1.5,
        enabled: true,
      };
    case 'off':
      return {
        threshold: 0,
        attenuation: 1.0,
        compressorThreshold: -18,
        compressorRatio: 1,
        presenceGainDb: 0,
        enabled: false,
      };
    case 'balanced':
    default:
      return {
        threshold: 0.014,
        attenuation: 0.14,
        compressorThreshold: -24,
        compressorRatio: 3.5,
        presenceGainDb: 2.2,
        enabled: true,
      };
  }
}

export async function createAdaptiveNoiseGateWorklet(
  ctx: AudioContext,
  level: NoiseReductionLevel = 'balanced'
): Promise<AudioWorkletNode | null> {
  try {
    if (
      typeof AudioWorkletNode === 'undefined' ||
      !ctx.audioWorklet ||
      typeof ctx.audioWorklet.addModule !== 'function' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return null;
    }

    const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: 'application/javascript' });
    const moduleUrl = URL.createObjectURL(blob);
    try {
      await ctx.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }

    const params = getNoiseReductionParams(level);
    return new AudioWorkletNode(ctx, SMRITI_WORKLET_PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      parameterData: {
        threshold: params.threshold,
        attenuation: params.attenuation,
        enabled: params.enabled ? 1 : 0,
      },
    });
  } catch {
    return null;
  }
}

/**
 * Web Playback Equalizer & Broadcast Leveler attached lazily to same-origin / blob <audio> elements.
 */
export class WebPlaybackDspChain {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private bassFilter: BiquadFilterNode | null = null;
  private presenceFilter: BiquadFilterNode | null = null;
  private airFilter: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private makeupGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private timeDomainBuf: Float32Array | null = null;
  private attachedElement: HTMLAudioElement | null = null;

  public applySettings(audioEl: HTMLAudioElement | null, effects?: AudioEffectsSettings): void {
    if (!audioEl || typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    // Only attach MediaElementSource for local blob/data URLs to avoid CORS zeroing cross-origin streams
    const src = audioEl.currentSrc || audioEl.src || '';
    if (src && !src.startsWith('blob:') && !src.startsWith('data:') && !this.attachedElement) {
      return;
    }

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      if (this.attachedElement !== audioEl && typeof this.ctx.createMediaElementSource === 'function') {
        this.source = this.ctx.createMediaElementSource(audioEl);
        this.bassFilter = this.ctx.createBiquadFilter();
        this.bassFilter.type = 'lowshelf';
        this.bassFilter.frequency.value = 140;

        this.presenceFilter = this.ctx.createBiquadFilter();
        this.presenceFilter.type = 'peaking';
        this.presenceFilter.frequency.value = 2600;
        this.presenceFilter.Q.value = 1.0;

        this.airFilter = this.ctx.createBiquadFilter();
        this.airFilter.type = 'highshelf';
        this.airFilter.frequency.value = 7200;

        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.knee.value = 12;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.22;

        this.makeupGain = this.ctx.createGain();
        this.makeupGain.gain.value = 1.0;

        this.analyser = typeof this.ctx.createAnalyser === 'function' ? this.ctx.createAnalyser() : null;
        if (this.analyser) {
          this.analyser.fftSize = 256;
          this.timeDomainBuf = new Float32Array(this.analyser.fftSize);
        }

        this.source.connect(this.bassFilter);
        this.bassFilter.connect(this.presenceFilter);
        this.presenceFilter.connect(this.airFilter);
        this.airFilter.connect(this.compressor);
        this.compressor.connect(this.makeupGain);
        if (this.analyser) {
          this.makeupGain.connect(this.analyser);
          this.analyser.connect(this.ctx.destination);
        } else {
          this.makeupGain.connect(this.ctx.destination);
        }
        this.attachedElement = audioEl;
      }

      const eqPreset = effects?.eqPreset || 'voice_clarity';
      const boost = Boolean(effects?.loudnessBoost);

      if (this.bassFilter && this.presenceFilter && this.airFilter && this.compressor) {
        if (eqPreset === 'voice_clarity') {
          this.bassFilter.gain.value = -2.5;
          this.presenceFilter.gain.value = 3.5;
          this.airFilter.gain.value = 1.0;
        } else if (eqPreset === 'lecture_boost') {
          this.bassFilter.gain.value = -4.0;
          this.presenceFilter.gain.value = 5.0;
          this.airFilter.gain.value = 2.0;
        } else if (eqPreset === 'warm_bass') {
          this.bassFilter.gain.value = 3.5;
          this.presenceFilter.gain.value = 1.0;
          this.airFilter.gain.value = -1.0;
        } else {
          this.bassFilter.gain.value = 0;
          this.presenceFilter.gain.value = 0;
          this.airFilter.gain.value = 0;
        }

        this.compressor.threshold.value = boost ? -28 : -16;
        this.compressor.ratio.value = boost ? 4.2 : 1.5;
        if (this.makeupGain) {
          // +4.5 dB (~1.68x) post-compression loudness boost when enabled
          this.makeupGain.gain.value = boost ? 1.68 : 1.0;
        }
      }
    } catch {
      // Safe bypass in headless or restricted WebView contexts
    }
  }

  /**
   * Computes instantaneous playback output RMS (0..1) from the WebAudio analyser for silence-skip detection.
   */
  public getCurrentRms(): number | null {
    if (!this.analyser || !this.timeDomainBuf || !this.attachedElement) return null;
    try {
      const target = this.timeDomainBuf as Float32Array<ArrayBuffer>;
      this.analyser.getFloatTimeDomainData(target);
      let sumSq = 0;
      for (let i = 0; i < target.length; i++) {
        sumSq += target[i] * target[i];
      }
      return Math.sqrt(sumSq / Math.max(1, target.length));
    } catch {
      return null;
    }
  }
}

/**
 * Pure float-sample offline DSP helper: applies gentle soft noise-floor gating and
 * RMS loudness normalization (-16 LUFS equivalent target) with -1dBTP soft ceiling.
 */
export function normalizeAndCleanMonoSamples(
  samples: Float32Array,
  options: { targetRms?: number; noiseGateFloor?: number; applyNoiseClean?: boolean } = {}
): Float32Array {
  const targetRms = options.targetRms ?? 0.16; // ~ -16 dBFS speech standard
  const gateFloor = options.noiseGateFloor ?? 0.012;
  const applyNoiseClean = options.applyNoiseClean ?? true;

  const out = new Float32Array(samples.length);
  if (samples.length === 0) return out;

  // Step 1: Optional soft quiet-floor damping on 256-sample windows with hangover
  if (applyNoiseClean) {
    const winSize = 256;
    let hold = 0;
    let gain = 1.0;
    for (let start = 0; start < samples.length; start += winSize) {
      const end = Math.min(samples.length, start + winSize);
      let sumSq = 0;
      for (let i = start; i < end; i++) {
        sumSq += samples[i] * samples[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - start));
      if (rms >= gateFloor) {
        hold = 6;
      } else if (hold > 0) {
        hold--;
      }
      const targetGain = rms >= gateFloor || hold > 0 ? 1.0 : 0.18;
      gain += (targetGain - gain) * 0.35;
      for (let i = start; i < end; i++) {
        out[i] = samples[i] * gain;
      }
    }
  } else {
    out.set(samples);
  }

  // Step 2: Active speech RMS measurement (ignoring near-silence frames)
  let speechSumSq = 0;
  let speechCount = 0;
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
    if (a > 0.015) {
      speechSumSq += out[i] * out[i];
      speechCount++;
    }
  }

  if (speechCount === 0 || peak < 1e-5) {
    return out;
  }

  const activeRms = Math.sqrt(speechSumSq / speechCount);
  const rawGain = Math.min(4.5, Math.max(0.5, targetRms / Math.max(1e-4, activeRms)));
  const maxSafeGain = 0.9 / Math.max(1e-4, peak);
  const finalGain = Math.min(rawGain, maxSafeGain * 1.15);

  for (let i = 0; i < out.length; i++) {
    const v = out[i] * finalGain;
    // Soft knee ceiling at -1 dBTP (~0.891)
    out[i] = Math.abs(v) > 0.85 ? 0.891 * Math.tanh(v / 0.891) : v;
  }

  return out;
}

export function encodePcm16MonoWav(samples: Float32Array, sampleRate: number): Blob {
  const numBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + numBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numBytes, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function polishRecordedBlob(
  blob: Blob,
  options: { applyNoiseClean?: boolean; normalizeLoudness?: boolean } = {}
): Promise<Blob> {
  if (
    typeof window === 'undefined' ||
    (!options.applyNoiseClean && !options.normalizeLoudness) ||
    blob.size > 15 * 1024 * 1024 // Skip WAV expansion on >15MB streams; real-time Worklet DSP already processed it
  ) {
    return blob;
  }
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx || typeof blob.arrayBuffer !== 'function') return blob;

  const ctx = new AudioCtx();
  try {
    const arrayBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    if (decoded.duration > 600) {
      // Preserve compact compressed stream for 10m+ lectures to protect WebView RAM & Drive quota
      return blob;
    }
    const channels = decoded.numberOfChannels;
    const mono = new Float32Array(decoded.length);

    for (let c = 0; c < channels; c++) {
      const ch = decoded.getChannelData(c);
      for (let i = 0; i < decoded.length; i++) {
        mono[i] += ch[i] / channels;
      }
    }

    const processed = normalizeAndCleanMonoSamples(mono, {
      applyNoiseClean: options.applyNoiseClean ?? true,
      targetRms: options.normalizeLoudness === false ? 0.12 : 0.16,
    });

    return encodePcm16MonoWav(processed, decoded.sampleRate);
  } catch {
    return blob;
  } finally {
    if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
      await ctx.close().catch(() => {});
    }
  }
}
