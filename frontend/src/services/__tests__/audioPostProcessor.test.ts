import { describe, it, expect } from 'vitest';
import {
  getNoiseReductionParams,
  normalizeAndCleanMonoSamples,
  encodePcm16MonoWav,
} from '../audioPostProcessor';

describe('AudioPostProcessor DSP Engine', () => {
  it('configures noise reduction profiles monotonically across studio, balanced, light, and off', () => {
    const studio = getNoiseReductionParams('studio');
    const balanced = getNoiseReductionParams('balanced');
    const light = getNoiseReductionParams('light');
    const off = getNoiseReductionParams('off');

    expect(studio.enabled).toBe(true);
    expect(studio.threshold).toBeGreaterThan(balanced.threshold);
    expect(balanced.threshold).toBeGreaterThan(light.threshold);
    expect(studio.attenuation).toBeLessThan(balanced.attenuation);
    expect(off.enabled).toBe(false);
    expect(off.attenuation).toBe(1.0);
  });

  it('attenuates quiet background hiss while lifting soft speech cleanly and soft-limiting clipping spikes', () => {
    const samples = new Float32Array(2048);
    // First 1024 samples: very quiet ambient fan hum (~0.004)
    for (let i = 0; i < 1024; i++) {
      samples[i] = (i % 2 === 0 ? 1 : -1) * 0.004;
    }
    // Second 1024 samples: soft voice signal (~0.04) + one sudden spike (> 1.1)
    for (let i = 1024; i < 2048; i++) {
      samples[i] = Math.sin((i - 1024) * 0.15) * 0.04;
    }
    samples[1500] = 1.25;

    const cleaned = normalizeAndCleanMonoSamples(samples, {
      targetRms: 0.16,
      noiseGateFloor: 0.012,
      applyNoiseClean: true,
    });

    // Noise floor stays damped while speech gains clarity & spike soft-limits safely below 1.0
    const peakNoise = Math.max(...Array.from(cleaned.slice(256, 768)).map(Math.abs));
    const speechRms = Math.sqrt(
      Array.from(cleaned.slice(1100, 1400)).reduce((s, x) => s + x * x, 0) / 300
    );
    expect(peakNoise).toBeLessThan(0.01);
    expect(speechRms).toBeGreaterThan(0.02);
    expect(Math.abs(cleaned[1500])).toBeLessThanOrEqual(0.92);
  });

  it('encodes valid RIFF/WAVE PCM16 mono blobs with exact byte length', () => {
    const pcm = new Float32Array([0, 0.25, -0.25, 0.5, -0.5, 0]);
    const wav = encodePcm16MonoWav(pcm, 44100);
    expect(wav).toBeInstanceOf(Blob);
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + pcm.length * 2);
  });
});
