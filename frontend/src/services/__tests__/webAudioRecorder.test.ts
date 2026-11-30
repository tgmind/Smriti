import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebAudioRecorder, createWebAudioRecorder } from '../webAudioRecorder';

interface MockTrack {
  stop: ReturnType<typeof vi.fn>;
}

interface MockNode {
  type?: string;
  frequency?: { value: number };
  Q?: { value: number };
  gain?: { value: number };
  threshold?: { value: number };
  knee?: { value: number };
  ratio?: { value: number };
  attack?: { value: number };
  release?: { value: number };
  fftSize?: number;
  frequencyBinCount?: number;
  stream?: MediaStream;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  getByteTimeDomainData?: (arr: Uint8Array) => void;
}

describe('WebAudioRecorder', () => {
  let rawTracks: MockTrack[];
  let destTracks: MockTrack[];
  let createdFilters: MockNode[];
  let createdCompressors: MockNode[];
  let createdAnalysers: MockNode[];
  let createdSources: MockNode[];
  let createdDestinations: MockNode[];
  let mockContext: {
    state: AudioContextState;
    resume: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    createMediaStreamSource: ReturnType<typeof vi.fn>;
    createAnalyser: ReturnType<typeof vi.fn>;
    createBiquadFilter: ReturnType<typeof vi.fn>;
    createDynamicsCompressor: ReturnType<typeof vi.fn>;
    createMediaStreamDestination: ReturnType<typeof vi.fn>;
  };
  let getUserMediaMock: ReturnType<typeof vi.fn>;
  let mediaRecorderInstances: any[];
  let supportedMimes: Set<string>;
  let throwOnMediaRecorderConstruct: boolean;

  beforeEach(() => {
    rawTracks = [{ stop: vi.fn() }];
    destTracks = [{ stop: vi.fn() }];
    createdFilters = [];
    createdCompressors = [];
    createdAnalysers = [];
    createdSources = [];
    createdDestinations = [];
    mediaRecorderInstances = [];
    supportedMimes = new Set(['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']);
    throwOnMediaRecorderConstruct = false;

    mockContext = {
      state: 'suspended',
      resume: vi.fn(async () => {
        mockContext.state = 'running';
      }),
      close: vi.fn(async () => {
        mockContext.state = 'closed';
      }),
      createMediaStreamSource: vi.fn(() => {
        const node: MockNode = { connect: vi.fn(), disconnect: vi.fn() };
        createdSources.push(node);
        return node;
      }),
      createAnalyser: vi.fn(() => {
        const node: MockNode = {
          fftSize: 64,
          frequencyBinCount: 32,
          connect: vi.fn(),
          disconnect: vi.fn(),
          getByteTimeDomainData: (arr: Uint8Array) => {
            for (let i = 0; i < arr.length; i++) {
              arr[i] = i % 2 === 0 ? 180 : 80;
            }
          }
        };
        createdAnalysers.push(node);
        return node;
      }),
      createBiquadFilter: vi.fn(() => {
        const node: MockNode = {
          type: 'lowpass',
          frequency: { value: 0 },
          Q: { value: 1 },
          gain: { value: 0 },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
        createdFilters.push(node);
        return node;
      }),
      createDynamicsCompressor: vi.fn(() => {
        const node: MockNode = {
          threshold: { value: 0 },
          knee: { value: 0 },
          ratio: { value: 1 },
          attack: { value: 0 },
          release: { value: 0 },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
        createdCompressors.push(node);
        return node;
      }),
      createMediaStreamDestination: vi.fn(() => {
        const node: MockNode = {
          stream: { getTracks: () => destTracks } as unknown as MediaStream,
          connect: vi.fn(),
          disconnect: vi.fn()
        };
        createdDestinations.push(node);
        return node;
      })
    };

    getUserMediaMock = vi.fn(async () => ({
      getTracks: () => rawTracks
    }));

    class MockMediaRecorder {
      static isTypeSupported = vi.fn((mime: string) => supportedMimes.has(mime));
      public state: RecordingState = 'inactive';
      public mimeType: string;
      public audioBitsPerSecond?: number;
      public ondataavailable: ((ev: BlobEvent) => void) | null = null;
      public onstop: (() => void) | null = null;
      public onerror: ((ev: Event) => void) | null = null;
      public start = vi.fn(() => {
        this.state = 'recording';
      });
      public pause = vi.fn(() => {
        this.state = 'paused';
      });
      public resume = vi.fn(() => {
        this.state = 'recording';
      });
      public stop = vi.fn(() => {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['opus-frame'], { type: this.mimeType }) } as BlobEvent);
        this.onstop?.();
      });

      constructor(_stream: MediaStream, opts?: MediaRecorderOptions) {
        if (throwOnMediaRecorderConstruct) {
          throw new Error('Mock MediaRecorder failure');
        }
        this.mimeType = opts?.mimeType || 'audio/webm';
        this.audioBitsPerSecond = opts?.audioBitsPerSecond;
        mediaRecorderInstances.push(this);
      }
    }

    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: getUserMediaMock
      }
    });
    vi.stubGlobal('AudioContext', vi.fn(function () {
      return mockContext;
    }));
    vi.stubGlobal('MediaRecorder', MockMediaRecorder);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reports support accurately based on browser APIs', () => {
    const recorder = createWebAudioRecorder();
    expect(recorder.isSupported()).toBe(true);

    vi.stubGlobal('MediaRecorder', undefined);
    expect(recorder.isSupported()).toBe(false);
  });

  it('wires voice DSP chain (85Hz highpass, 50/60Hz notches, 9.5kHz de-esser, compressor) at 64kbps', async () => {
    const recorder = new WebAudioRecorder();
    const ok = await recorder.start({ recordingMode: 'voice', enableNoiseSuppression: true });

    expect(ok).toBe(true);
    expect(recorder.getState()).toBe('recording');
    expect(mockContext.resume).toHaveBeenCalledTimes(1);
    expect(getUserMediaMock).toHaveBeenCalledWith({
      audio: {
        noiseSuppression: true,
        echoCancellation: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 44100
      }
    });

    expect(createdFilters).toHaveLength(4);
    expect(createdFilters[2].type).toBe('highpass');
    expect(createdFilters[2].frequency?.value).toBe(85);
    expect(createdFilters[0].type).toBe('notch');
    expect(createdFilters[0].frequency?.value).toBe(50);
    expect(createdFilters[1].frequency?.value).toBe(60);
    expect(createdFilters[3].type).toBe('highshelf');
    expect(createdFilters[3].frequency?.value).toBe(9500);
    expect(createdCompressors[0].ratio?.value).toBe(3.5);

    expect(mediaRecorderInstances[0].mimeType).toBe('audio/webm;codecs=opus');
    expect(mediaRecorderInstances[0].audioBitsPerSecond).toBe(64_000);

    await recorder.dispose();
  });

  it('configures lecture mode with 100Hz highpass and stronger compression', async () => {
    const recorder = new WebAudioRecorder();
    await recorder.start({ recordingMode: 'lecture' });

    const highPass = createdFilters.find(f => f.type === 'highpass');
    expect(highPass?.frequency?.value).toBe(100);
    expect(createdCompressors[0].threshold?.value).toBe(-28);
    expect(createdCompressors[0].ratio?.value).toBe(4.5);

    await recorder.dispose();
  });

  it('defaults music mode noise suppression to false at 96kbps and avoids speech cutoff when NS is enabled', async () => {
    const recorder = new WebAudioRecorder();
    await recorder.start({ recordingMode: 'music' });

    expect(getUserMediaMock).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        noiseSuppression: false,
        echoCancellation: false,
        autoGainControl: false
      })
    });
    expect(createdFilters).toHaveLength(0);
    expect(createdAnalysers).toHaveLength(1);
    expect(mediaRecorderInstances[0].audioBitsPerSecond).toBe(96_000);

    await recorder.dispose();

    const recorderNs = new WebAudioRecorder();
    await recorderNs.start({ recordingMode: 'music', enableNoiseSuppression: true });
    expect(createdFilters.some(f => f.type === 'highpass')).toBe(false);
    expect(createdFilters.some(f => f.type === 'highshelf')).toBe(false);
    expect(createdFilters.filter(f => f.type === 'notch')).toHaveLength(2);
    await recorderNs.dispose();
  });

  it('bypasses DSP filters cleanly when enableNoiseSuppression is false while keeping AnalyserNode metered', async () => {
    const recorder = new WebAudioRecorder();
    await recorder.start({ recordingMode: 'voice', enableNoiseSuppression: false });

    expect(createdFilters).toHaveLength(0);
    expect(createdCompressors).toHaveLength(0);
    expect(createdDestinations).toHaveLength(0);
    expect(createdSources[0].connect).toHaveBeenCalledWith(createdAnalysers[0]);

    await recorder.dispose();
  });

  it('throttles amplitude callbacks at ~100ms, freezes during pause, and computes active duration excluding pause', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T07:00:00Z'));

    const samples: number[] = [];
    const recorder = new WebAudioRecorder();
    await recorder.start({
      recordingMode: 'voice',
      amplitudeIntervalMs: 100,
      onAmplitudeSample: (amp) => samples.push(amp)
    });

    vi.advanceTimersByTime(350);
    expect(samples.length).toBe(3);

    expect(recorder.pause()).toBe(true);
    expect(recorder.getState()).toBe('paused');
    expect(mediaRecorderInstances[0].pause).toHaveBeenCalledTimes(1);

    // Advance 2000ms while paused — neither amplitude callbacks nor active duration should increase
    vi.advanceTimersByTime(2000);
    expect(samples.length).toBe(3);

    expect(recorder.resume()).toBe(true);
    expect(recorder.getState()).toBe('recording');
    expect(mediaRecorderInstances[0].resume).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(250);
    expect(samples.length).toBe(5);

    const result = await recorder.stop();
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.mimeType).toBe('audio/webm;codecs=opus');
    // 350ms + 250ms = 0.6s active recording (excluding the 2000ms pause)
    expect(result.durationSeconds).toBeCloseTo(0.6, 2);
    expect(result.peaks).toHaveLength(32);

    // Ensure no further callbacks after stop
    vi.advanceTimersByTime(500);
    expect(samples.length).toBe(5);
  });

  it('cleans up all tracks, nodes, and AudioContext on normal stop, mid-start error, and recorder.onerror', async () => {
    const recorder = new WebAudioRecorder();
    await recorder.start();
    await recorder.stop();

    expect(rawTracks[0].stop).toHaveBeenCalledTimes(1);
    expect(destTracks[0].stop).toHaveBeenCalledTimes(1);
    expect(mockContext.close).toHaveBeenCalledTimes(1);
    createdFilters.forEach(f => expect(f.disconnect).toHaveBeenCalled());
    createdSources.forEach(s => expect(s.disconnect).toHaveBeenCalled());
    createdAnalysers.forEach(a => expect(a.disconnect).toHaveBeenCalled());

    // Error mid-setup (MediaRecorder constructor throws after getUserMedia & AudioContext)
    throwOnMediaRecorderConstruct = true;
    rawTracks[0].stop.mockClear();
    mockContext.close.mockClear();
    mockContext.state = 'suspended';
    const onError = vi.fn();
    const ok = await recorder.start({ onError });
    expect(ok).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(rawTracks[0].stop).toHaveBeenCalledTimes(1);
    expect(mockContext.close).toHaveBeenCalledTimes(1);
    expect(recorder.getState()).toBe('idle');

    // Runtime MediaRecorder onerror while awaiting stop flush
    throwOnMediaRecorderConstruct = false;
    rawTracks[0].stop.mockClear();
    mockContext.close.mockClear();
    mockContext.state = 'suspended';
    await recorder.start({ onError });
    const latestRecorder = mediaRecorderInstances[mediaRecorderInstances.length - 1];
    latestRecorder.stop.mockImplementationOnce(() => {});
    const stopPromise = recorder.stop();
    latestRecorder.onerror?.({
      error: { message: 'hardware failure' }
    } as unknown as Event);

    await expect(stopPromise).rejects.toThrow(/MediaRecorder error/);
    expect(rawTracks[0].stop).toHaveBeenCalledTimes(1);
    expect(mockContext.close).toHaveBeenCalledTimes(1);
    expect(recorder.getState()).toBe('idle');
  });

  it('falls back to audio/mp4 when webm mime types are unsupported and rejects stop when idle', async () => {
    supportedMimes = new Set(['audio/mp4']);
    const recorder = new WebAudioRecorder();
    await expect(recorder.stop()).rejects.toThrow('No active recording to stop');

    await recorder.start();
    expect(mediaRecorderInstances[0].mimeType).toBe('audio/mp4');
    const res = await recorder.stop();
    expect(res.mimeType).toBe('audio/mp4');
  });
});
