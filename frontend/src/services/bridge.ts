import {
  AudioEffectsSettings,
  AudioItem,
  NoiseReductionLevel,
  StorageOverview
} from '../types';
import { audioStorage } from './audioStorage';
import { blobUrlRegistry } from './blobUrlRegistry';
import { googleDriveService } from './googleDrive';
import { dataUsageService } from './dataUsageService';
import { WebPlaybackDspChain } from './audioPostProcessor';
import { webAudioRecorder } from './webAudioRecorder';

export type NativeEventCallback = (eventName: string, data: any) => void;

interface ISmritiBridgeNative {
  getDeviceInfo(): string;
  getPlaybackState(): string;
  playAudio(audioJson: string): void;
  pauseAudio(): void;
  resumeAudio(): void;
  seekAudio(positionMs: number): void;
  setPlaybackSpeed(speed: number): void;
  setABLoop?(enabled: boolean, startMs: number, endMs: number): void;
  setAudioEffects?(effectsJson: string): void;
  setCacheLimitMb?(limitMb: number): void;
  getMobileDataUsage?(): string;
  resetMobileDataCycle?(): void;
  recordDataTransferBytes?(direction: string, networkType: string, bytes: number, savedBytes: number): void;
  startRecording(): void;
  startRecordingWithOptions?(optionsJson: string): void;
  pauseRecording(): void;
  resumeRecording(): void;
  stopRecording(): void;
  downloadForOffline(audioJson: string): void;
  removeOfflineDownload(audioId: string): void;
  getOfflineDownloads?(): string;
  getStorageInformation(): string;
  clearTemporaryCache(): void;
  purgeAllLocalData(): void;
  triggerHapticFeedback(patternType: string): void;
  getNetworkStatus?(): string;
  getNetworkTransportType?(): string;
  exitApp?(): void;
  shareText?(title: string, text: string): void;
  recordVerifiedFullPlay?(audioId: string, durationSeconds: number, speed: number): void;
  syncAuthTokens?(tokensJson: string): void;
  getPendingPlaybackEvents?(): string;
  markPlaybackEventsSynced?(idsJson: string): void;
  requestGoogleAuthCode?(): string | void;
  // Pre-arranged AdMob Bridge APIs
  isAdsConfigured?(): boolean;
  showBannerAd?(placement: string, rectJson: string): void;
  hideBannerAd?(placement: string): void;
  showRewardedAd?(requestId: string): void;
}

declare global {
  interface Window {
    SmritiBridge?: ISmritiBridgeNative;
    onSmritiNativeEvent?: (eventName: string, payloadJson: string) => void;
    onNativeNetworkChange?: (transportType: string) => void;
  }
}

class BridgeManager {
  private listeners: Set<NativeEventCallback> = new Set();
  private browserAudio: HTMLAudioElement | null = null;
  private playbackDspChain = new WebPlaybackDspChain();
  private activeAudioEffects: AudioEffectsSettings | undefined;
  private userPlaybackRate: number = 1.0;
  private skipSilenceAccelerated: boolean = false;
  private quietFramesCount: number = 0;
  private speechUtterance: SpeechSynthesisUtterance | null = null;
  private isSpeakingSpeech: boolean = false;
  private speechPositionSeconds: number = 0;
  private speechInterval: any = null;
  private cachedStorageInfo: StorageOverview = {
    cachedAudioBytes: 0,
    explicitDownloadsBytes: 0,
    metadataDbBytes: 0,
    pendingSyncCount: 0,
    googleDriveUsedBytes: 0
  };

  constructor() {
    this.initNativeListener();
    if (!this.isNativeApp()) {
      this.initBrowserFallback();
    }
  }

  public isNativeApp(): boolean {
    return typeof window !== 'undefined' && !!window.SmritiBridge;
  }

  public exitApp(): void {
    if (this.isNativeApp() && window.SmritiBridge?.exitApp) {
      window.SmritiBridge.exitApp();
    } else if (typeof window !== 'undefined') {
      if (window.history.length > 1) {
        window.history.back();
      }
    }
  }

  public async shareText(title: string, text: string): Promise<boolean> {
    if (this.isNativeApp() && window.SmritiBridge?.shareText) {
      try {
        window.SmritiBridge.shareText(title, text);
        return true;
      } catch (err) {
        console.warn('[Bridge] Native shareText failed', err);
      }
    }
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title, text, url: text });
        return true;
      } catch (e: any) {
        if (e.name !== 'AbortError') {
          console.warn('[Bridge] Web Share failed', e);
        }
      }
    }
    return false;
  }

  public getNetworkStatus(): {
    isOnline: boolean;
    connectionType: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'none' | 'unknown';
    isWifi: boolean;
    isCellular: boolean;
  } | null {
    if (this.isNativeApp() && window.SmritiBridge?.getNetworkStatus) {
      try {
        const raw = window.SmritiBridge.getNetworkStatus();
        if (raw) return JSON.parse(raw);
      } catch (e) {
        console.warn('[Bridge] Failed getting native network status', e);
      }
    }
    return null;
  }

  public getNetworkTransportType(): 'wifi' | 'cellular' | 'offline' | null {
    if (this.isNativeApp() && window.SmritiBridge?.getNetworkTransportType) {
      try {
        const raw = window.SmritiBridge.getNetworkTransportType();
        if (raw === 'wifi' || raw === 'cellular' || raw === 'offline') {
          return raw;
        }
      } catch (e) {
        console.warn('[Bridge] Failed getting native network transport type', e);
      }
    }
    return null;
  }

  private initNativeListener() {
    if (typeof window === 'undefined') return;
    window.onSmritiNativeEvent = (eventName: string, payloadJson: string) => {
      try {
        const data = payloadJson ? JSON.parse(payloadJson) : {};
        this.emit(eventName, data);
      } catch (err) {
        console.error('[Bridge] Error parsing native event', eventName, err);
      }
    };
  }

  private applyPitchPreservation(audioEl: HTMLAudioElement) {
    try {
      audioEl.preservesPitch = true;
      (audioEl as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
    } catch {
      // Ignore in restricted environments
    }
  }

  private restoreUserSpeedOnWebAudio() {
    this.skipSilenceAccelerated = false;
    this.quietFramesCount = 0;
    if (this.browserAudio && Math.abs(this.browserAudio.playbackRate - this.userPlaybackRate) > 0.02) {
      this.browserAudio.playbackRate = this.userPlaybackRate;
    }
  }

  private initBrowserFallback() {
    if (typeof window === 'undefined') return;
    this.browserAudio = new Audio();
    this.applyPitchPreservation(this.browserAudio);

    this.browserAudio.addEventListener('timeupdate', () => {
      if (!this.browserAudio) return;
      const cur = this.browserAudio.currentTime;
      const dur = this.browserAudio.duration;

      // Dynamic Web Skip-Silence engine (speeds smoothly through silent pauses when enabled)
      if (
        this.activeAudioEffects?.skipSilence &&
        !this.browserAudio.paused &&
        Number.isFinite(dur) &&
        dur > 4 &&
        cur > 0.5 &&
        dur - cur > 1.5
      ) {
        const rms = this.playbackDspChain.getCurrentRms();
        if (rms !== null) {
          if (rms < 0.0085) {
            this.quietFramesCount++;
            if (this.quietFramesCount >= 2 && !this.skipSilenceAccelerated) {
              this.skipSilenceAccelerated = true;
              this.browserAudio.playbackRate = Math.min(2.75, Math.max(2.1, this.userPlaybackRate * 1.75));
            }
          } else if (rms >= 0.012) {
            if (this.skipSilenceAccelerated || this.quietFramesCount > 0) {
              this.restoreUserSpeedOnWebAudio();
            }
          }
        }
      } else if (this.skipSilenceAccelerated) {
        this.restoreUserSpeedOnWebAudio();
      }

      // Strictly guard against Infinity or NaN from Chromium MediaRecorder streams
      const validDuration = (typeof dur === 'number' && Number.isFinite(dur) && dur > 0)
        ? dur
        : undefined;

      this.emit('playbackPositionUpdated', {
        positionSeconds: (typeof cur === 'number' && Number.isFinite(cur) && cur >= 0) ? cur : 0,
        durationSeconds: validDuration
      });
    });

    this.browserAudio.addEventListener('loadedmetadata', () => {
      if (!this.browserAudio) return;
      this.applyPitchPreservation(this.browserAudio);
      this.browserAudio.playbackRate = this.userPlaybackRate;
      const dur = this.browserAudio.duration;
      if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
        this.emit('playbackPositionUpdated', {
          positionSeconds: this.browserAudio.currentTime || 0,
          durationSeconds: dur
        });
      }
    });

    this.browserAudio.addEventListener('play', () => {
      this.emit('playbackStateChanged', { isPlaying: true });
    });

    this.browserAudio.addEventListener('pause', () => {
      this.emit('playbackStateChanged', { isPlaying: false });
    });

    this.browserAudio.addEventListener('ended', () => {
      this.emit('playbackStateChanged', { isPlaying: false, isEnded: true });
    });

    this.browserAudio.addEventListener('error', (e) => {
      console.warn('[Audio Playback] Audio element error event', e);
    });
  }

  public subscribe(callback: NativeEventCallback): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  private emit(eventName: string, data: any) {
    this.listeners.forEach(cb => {
      try {
        cb(eventName, data);
      } catch (e) {
        console.error('[Bridge] Listener error', e);
      }
    });
  }

  // AUDIO PLAYBACK ACTIONS //

  private updateWebMediaSession(audio: AudioItem, state: 'playing' | 'paused' = 'playing') {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
      return;
    }
    try {
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: audio.title || 'Smriti Audio Note',
          artist: audio.subject_name || 'General',
          album: 'Smriti Study Sanctuary',
        });
      }
      navigator.mediaSession.playbackState = state;
      navigator.mediaSession.setActionHandler('play', () => this.resume());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
    } catch {
      // Ignore in restricted WebView environments
    }
  }

  public async play(audio: AudioItem, speed: number = 1.0) {
    this.stopSpeech();
    this.userPlaybackRate = Number.isFinite(speed) && speed > 0 ? speed : 1.0;
    this.skipSilenceAccelerated = false;
    this.quietFramesCount = 0;

    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.playAudio(JSON.stringify(audio));
      window.SmritiBridge.setPlaybackSpeed(this.userPlaybackRate);
      return;
    }

    if (!this.browserAudio) return;
    this.updateWebMediaSession(audio, 'playing');

    // 1. Check local IndexedDB storage for offline recorded or downloaded blob
    try {
      const localBlob = await audioStorage.getAudioBlob(audio.id);
      if (localBlob && localBlob.size > 0) {
        if (audio.google_drive_file_id) {
          dataUsageService.recordCacheHitSaved(audio.file_size_bytes || localBlob.size);
        }
        const blobUrl = blobUrlRegistry.register(audio.id, localBlob);
        this.browserAudio.src = blobUrl;
        this.applyPitchPreservation(this.browserAudio);
        this.playbackDspChain.applySettings(this.browserAudio, this.activeAudioEffects);
        this.browserAudio.playbackRate = this.userPlaybackRate;
        await this.browserAudio.play();
        return;
      }
    } catch (e) {
      console.warn('[Bridge] IndexedDB audio fetch check note:', e);
    }

    // 2. FETCH DIRECTLY FROM SOVEREIGN GOOGLE DRIVE IF NOT IN CACHE (SINGLE FILE ONLY)
    if (audio.google_drive_file_id && googleDriveService.isConnected()) {
      try {
        this.emit('playbackLoading', { audioId: audio.id, status: 'downloading_from_drive' });
        const driveBlob = await googleDriveService.downloadAudio(audio.google_drive_file_id, audio.title);
        if (driveBlob && driveBlob.size > 0) {
          // Read user cache limit setting (or fallback to 250 MB)
          let cacheLimitMb = 250;
          try {
            const uid = localStorage.getItem('smriti_active_uid') || 'local';
            const raw =
              localStorage.getItem(`smriti_settings_${uid}`) ||
              localStorage.getItem('smriti_settings') ||
              localStorage.getItem('smriti_user_settings');
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed.cache_limit_mb && Number.isFinite(parsed.cache_limit_mb)) {
                cacheLimitMb = parsed.cache_limit_mb;
              }
            }
          } catch {}

          // Enforce smart LRU eviction before saving new blob
          await audioStorage.enforceLRUEviction(cacheLimitMb, driveBlob.size);

          // Cache single file in IndexedDB for zero-data repeat plays
          await audioStorage.saveAudioBlob(audio.id, driveBlob, {
            isPinned: Boolean(audio.is_downloaded_offline)
          });
          this.emit('audioCached', { audioId: audio.id, bytes: driveBlob.size });
          const blobUrl = blobUrlRegistry.register(audio.id, driveBlob);
          this.browserAudio.src = blobUrl;
          this.applyPitchPreservation(this.browserAudio);
          this.playbackDspChain.applySettings(this.browserAudio, this.activeAudioEffects);
          this.browserAudio.playbackRate = this.userPlaybackRate;
          await this.browserAudio.play();
          return;
        }
      } catch (err) {
        console.warn('[Bridge] Failed to fetch directly from Google Drive:', err);
      }
    }

    // 3. Play remote URL if provided
    if (audio.file_url) {
      try {
        this.browserAudio.src = audio.file_url;
        this.applyPitchPreservation(this.browserAudio);
        this.playbackDspChain.applySettings(this.browserAudio, this.activeAudioEffects);
        this.browserAudio.playbackRate = this.userPlaybackRate;
        await this.browserAudio.play();
        return;
      } catch (e) {
        console.warn('[Bridge] Remote audio play failed, falling back to educational narration:', e);
      }
    }

    // 4. Fallback: Educational Speech Synthesis Narration (Reads study note out loud)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.playSpeechNarration(audio, speed);
      return;
    }

    // 5. Fallback: Clean generative tone
    this.playTonePreview(audio);
  }

  private playSpeechNarration(audio: AudioItem, speed: number) {
    const textToSpeak = `${audio.title}. Subject: ${audio.subject_name || 'Academic'}. ${
      audio.description || ''
    }. Key terms: ${(audio.key_terms || []).join(', ')}.`;

    this.speechUtterance = new SpeechSynthesisUtterance(textToSpeak);
    this.speechUtterance.rate = Math.min(2.0, Math.max(0.75, speed));
    this.speechUtterance.pitch = 1.0;
    this.speechPositionSeconds = 0;
    this.isSpeakingSpeech = true;

    const estimatedDuration = Math.max(15, Math.round(textToSpeak.split(' ').length / 2.5));

    this.emit('playbackStateChanged', { isPlaying: true });

    this.speechInterval = setInterval(() => {
      this.speechPositionSeconds += 0.5;
      this.emit('playbackPositionUpdated', {
        positionSeconds: this.speechPositionSeconds,
        durationSeconds: estimatedDuration
      });
      if (this.speechPositionSeconds >= estimatedDuration) {
        this.stopSpeech();
        this.emit('playbackStateChanged', { isPlaying: false, isEnded: true });
      }
    }, 500);

    this.speechUtterance.onend = () => {
      this.stopSpeech();
      this.emit('playbackStateChanged', { isPlaying: false, isEnded: true });
    };

    this.speechUtterance.onerror = () => {
      this.stopSpeech();
      this.emit('playbackStateChanged', { isPlaying: false });
    };

    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(this.speechUtterance);
  }

  private stopSpeech() {
    if (this.speechInterval) {
      clearInterval(this.speechInterval);
      this.speechInterval = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && this.isSpeakingSpeech) {
      window.speechSynthesis.cancel();
    }
    this.isSpeakingSpeech = false;
    this.speechUtterance = null;
  }

  private playTonePreview(_audio?: AudioItem) {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.5);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.5);

      this.emit('playbackStateChanged', { isPlaying: true });
      setTimeout(() => {
        this.emit('playbackStateChanged', { isPlaying: false, isEnded: true });
      }, 1500);
    } catch (e) {
      console.warn('[Bridge] Tone preview failed', e);
    }
  }

  public pause() {
    this.restoreUserSpeedOnWebAudio();
    if (typeof navigator !== 'undefined' && navigator.mediaSession) {
      try { navigator.mediaSession.playbackState = 'paused'; } catch {}
    }
    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.pauseAudio();
      return;
    }
    if (this.isSpeakingSpeech) {
      window.speechSynthesis?.pause();
      if (this.speechInterval) clearInterval(this.speechInterval);
      this.emit('playbackStateChanged', { isPlaying: false });
      return;
    }
    this.browserAudio?.pause();
  }

  public stopAudio() {
    this.pause();
    this.stopSpeech();
    if (this.browserAudio) {
      try {
        this.browserAudio.pause();
        this.browserAudio.currentTime = 0;
        this.browserAudio.removeAttribute('src');
        this.browserAudio.load();
      } catch (e) {
        // ignore
      }
    }
    this.emit('playbackStateChanged', { isPlaying: false });
  }

  public resume() {
    if (typeof navigator !== 'undefined' && navigator.mediaSession) {
      try { navigator.mediaSession.playbackState = 'playing'; } catch {}
    }
    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.resumeAudio();
      return;
    }
    if (this.isSpeakingSpeech) {
      window.speechSynthesis?.resume();
      this.emit('playbackStateChanged', { isPlaying: true });
      return;
    }
    this.browserAudio?.play().catch(e => console.warn('[Audio Web Fallback] Resume error', e));
  }

  public seek(positionSeconds: number) {
    this.restoreUserSpeedOnWebAudio();
    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.seekAudio(Math.round(positionSeconds * 1000));
      return;
    }
    if (this.browserAudio) {
      this.browserAudio.currentTime = positionSeconds;
    }
    if (this.isSpeakingSpeech) {
      this.speechPositionSeconds = positionSeconds;
    }
  }

  public setSpeed(speed: number) {
    this.userPlaybackRate = Number.isFinite(speed) && speed > 0 ? speed : 1.0;
    this.skipSilenceAccelerated = false;
    this.quietFramesCount = 0;
    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.setPlaybackSpeed(this.userPlaybackRate);
      return;
    }
    if (this.browserAudio) {
      this.applyPitchPreservation(this.browserAudio);
      this.browserAudio.playbackRate = this.userPlaybackRate;
    }
  }

  public setAudioEffects(effects?: AudioEffectsSettings) {
    this.activeAudioEffects = effects;
    if (!effects?.skipSilence) {
      this.restoreUserSpeedOnWebAudio();
    }
    if (this.isNativeApp() && window.SmritiBridge?.setAudioEffects) {
      try {
        window.SmritiBridge.setAudioEffects(
          JSON.stringify({
            eqPreset: effects?.eqPreset || 'voice_clarity',
            skipSilence: Boolean(effects?.skipSilence),
            loudnessBoost: Boolean(effects?.loudnessBoost),
          })
        );
      } catch {
        // Ignore bridge errors on older APKs
      }
      return;
    }
    this.playbackDspChain.applySettings(this.browserAudio, effects);
  }

  public setCacheLimitMb(limitMb: number) {
    if (!Number.isFinite(limitMb) || limitMb <= 0) return;
    if (this.isNativeApp() && window.SmritiBridge?.setCacheLimitMb) {
      try {
        window.SmritiBridge.setCacheLimitMb(Math.round(limitMb));
      } catch {
        // Ignore bridge errors on older APKs
      }
    }
  }

  // RECORDING ACTIONS DELEGATED TO WEBAUDIORECORDER / NATIVE AUDIORECORD+DSP //

  public async startRecording(options: {
    enableNoiseSuppression?: boolean;
    noiseReductionLevel?: NoiseReductionLevel;
    normalizeLoudnessOnStop?: boolean;
    recordingMode?: 'standard' | 'lecture' | 'voice' | 'music';
  } = { enableNoiseSuppression: true, recordingMode: 'standard' }): Promise<boolean> {
    if (this.isNativeApp() && window.SmritiBridge) {
      if (typeof window.SmritiBridge.startRecordingWithOptions === 'function') {
        window.SmritiBridge.startRecordingWithOptions(
          JSON.stringify({
            mode: options.recordingMode === 'standard' ? 'voice' : (options.recordingMode || 'voice'),
            noiseReductionLevel: options.noiseReductionLevel || 'balanced',
            enableNoiseSuppression: options.enableNoiseSuppression !== false,
          })
        );
      } else {
        window.SmritiBridge.startRecording();
      }
      return true;
    }

    return webAudioRecorder.start({
      enableNoiseSuppression: options.enableNoiseSuppression,
      noiseReductionLevel: options.noiseReductionLevel,
      normalizeLoudnessOnStop: options.normalizeLoudnessOnStop,
      recordingMode: options.recordingMode,
      onAmplitudeSample: (amplitude) => {
        this.emit('recordingAmplitudeSample', { amplitude });
      },
      onError: (err) => {
        this.emit('recordingError', { message: err.message });
      },
    });
  }

  public pauseRecording(): boolean {
    if (this.isNativeApp() && window.SmritiBridge?.pauseRecording) {
      window.SmritiBridge.pauseRecording();
      return true;
    }
    return webAudioRecorder.pause();
  }

  public resumeRecording(): boolean {
    if (this.isNativeApp() && window.SmritiBridge?.resumeRecording) {
      window.SmritiBridge.resumeRecording();
      return true;
    }
    return webAudioRecorder.resume();
  }

  public async stopRecording(): Promise<void> {
    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.stopRecording();
      return;
    }
    try {
      const result = await webAudioRecorder.stop();
      const url = URL.createObjectURL(result.blob);
      this.emit('recordingCompleted', {
        fileUri: url,
        durationSeconds: result.durationSeconds,
        peaks: result.peaks,
        mimeType: result.mimeType,
        blob: result.blob,
      });
    } catch (err: any) {
      console.warn('[Bridge] Web recording stop notice:', err);
    }
  }

  // OFFLINE & STORAGE MANAGEMENT //

  public async getStorageInfoAsync(): Promise<StorageOverview> {
    if (this.isNativeApp() && window.SmritiBridge) {
      try {
        const info = JSON.parse(window.SmritiBridge.getStorageInformation());
        this.cachedStorageInfo = info;
        return info;
      } catch (e) {
        console.error('Failed reading native storage info', e);
      }
    }

    let cachedAudioBytes = 0;
    let explicitDownloadsBytes = 0;

    try {
      const breakdown = await audioStorage.getStorageBreakdown();
      cachedAudioBytes = breakdown.cachedAudioBytes;
      explicitDownloadsBytes = breakdown.explicitDownloadsBytes;
    } catch (e) {
      // ignore
    }

    let metadataDbBytes = 0;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith('smriti')) {
            const v = localStorage.getItem(k) || '';
            metadataDbBytes += (k.length + v.length) * 2;
          }
        }
      }
    } catch {}

    let availableDeviceBytes: number | undefined;
    let totalDeviceBytes: number | undefined;
    let isLowEndDevice = false;
    let recommendedCacheLimitMb = 250;

    try {
      const cap = await audioStorage.estimateDeviceCapacity();
      if (cap) {
        availableDeviceBytes = cap.quotaBytes ? Math.max(0, cap.quotaBytes - cap.usageBytes) : undefined;
        totalDeviceBytes = cap.quotaBytes;
        isLowEndDevice = Boolean(cap.isConstrainedDevice);
        recommendedCacheLimitMb = cap.recommendedCacheLimitMb ?? cap.optimalCacheLimitMB ?? 250;
      }
    } catch {
      // Ignore capacity probe errors in headless envs
    }

    const info: StorageOverview = {
      cachedAudioBytes,
      explicitDownloadsBytes,
      metadataDbBytes,
      pendingSyncCount: 0,
      googleDriveUsedBytes: 0,
      availableDeviceBytes,
      totalDeviceBytes,
      isLowEndDevice,
      recommendedCacheLimitMb
    };

    this.cachedStorageInfo = info;
    return info;
  }

  public getStorageInfo(): StorageOverview {
    if (this.isNativeApp() && window.SmritiBridge) {
      try {
        const info = JSON.parse(window.SmritiBridge.getStorageInformation());
        this.cachedStorageInfo = info;
        return info;
      } catch (e) {
        // fallback
      }
    }
    return this.cachedStorageInfo;
  }

  public async clearTemporaryCache(): Promise<void> {
    if (this.isNativeApp() && window.SmritiBridge?.clearTemporaryCache) {
      try {
        window.SmritiBridge.clearTemporaryCache();
      } catch (e) {
        console.warn('Native clearTemporaryCache error', e);
      }
    }

    try {
      await audioStorage.clearStreamingCache(true);
    } catch (e) {
      console.warn('audioStorage.clearStreamingCache error', e);
    }

    this.cachedStorageInfo = {
      ...this.cachedStorageInfo,
      cachedAudioBytes: 0
    };
  }

  /**
   * Safely and comprehensively purges all local cache, downloaded files,
   * IndexedDB blobs, and Room database records across native Android and Web apps.
   * Invoked upon Google Drive disconnection or user empty slate reset to protect user privacy.
   */
  public async purgeAllLocalData(): Promise<void> {
    // 1. Native Android purge
    if (this.isNativeApp() && window.SmritiBridge?.purgeAllLocalData) {
      try {
        window.SmritiBridge.purgeAllLocalData();
      } catch (e) {
        console.warn('Native purgeAllLocalData failed', e);
      }
    }

    // 2. Stop browser audio and revoke managed Blob URLs
    blobUrlRegistry.revokeAll();
    if (this.browserAudio) {
      try {
        this.browserAudio.pause();
        this.browserAudio.currentTime = 0;
        this.browserAudio.removeAttribute('src');
        this.browserAudio.load();
      } catch (e) {
        // ignore
      }
    }

    // 3. Purge IndexedDB offline audio blobs
    try {
      await audioStorage.clearAllAudioBlobs();
    } catch (e) {
      console.warn('IndexedDB clearAllAudioBlobs error', e);
    }

    // 4. Purge browser CacheStorage API if available
    if (typeof window !== 'undefined' && 'caches' in window) {
      try {
        const cacheKeys = await window.caches.keys();
        await Promise.all(cacheKeys.map(key => window.caches.delete(key)));
      } catch (e) {
        console.warn('Browser Cache API purge error', e);
      }
    }

    // 5. Reset cached storage info
    this.cachedStorageInfo = {
      cachedAudioBytes: 0,
      explicitDownloadsBytes: 0,
      metadataDbBytes: 0,
      pendingSyncCount: 0,
      googleDriveUsedBytes: 0
    };
  }

  public async downloadForOffline(audio: AudioItem) {
    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.downloadForOffline(JSON.stringify(audio));
      return;
    }
    // Web: Fetch and save to IndexedDB
    if (audio.file_url) {
      try {
        const res = await fetch(audio.file_url);
        const blob = await res.blob();
        await audioStorage.saveAudioBlob(audio.id, blob);
      } catch (e) {
        console.warn('Failed to download audio for offline', e);
      }
    }
  }

  public async removeOfflineDownload(audioId: string) {
    if (this.isNativeApp() && window.SmritiBridge) {
      window.SmritiBridge.removeOfflineDownload(audioId);
      return;
    }
    try {
      await audioStorage.deleteAudioBlob(audioId);
    } catch (e) {
      console.warn('Failed removing offline blob', e);
    }
  }

  public recordVerifiedFullPlay(audioId: string, durationSeconds: number, speed: number = 1.0) {
    if (this.isNativeApp() && window.SmritiBridge?.recordVerifiedFullPlay) {
      try {
        window.SmritiBridge.recordVerifiedFullPlay(audioId, durationSeconds, speed);
      } catch (e) {
        console.warn('[Bridge] Native recordVerifiedFullPlay error', e);
      }
    }
  }

  /**
   * Triggers crisp, tactile vibrate haptic feedback across native Android (via Vibrator)
   * and Web browsers (via navigator.vibrate).
   */
  public triggerHaptic(type: 'light' | 'medium' | 'heavy' | 'double' = 'light') {
    if (this.isNativeApp() && window.SmritiBridge?.triggerHapticFeedback) {
      try {
        window.SmritiBridge.triggerHapticFeedback(type);
        return;
      } catch (e) {
        // fallback to navigator.vibrate
      }
    }
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        const pattern =
          type === 'heavy'
            ? [35]
            : type === 'medium'
            ? [22]
            : type === 'double'
            ? [12, 40, 15]
            : [12];
        navigator.vibrate(pattern);
      } catch (e) {
        // ignore
      }
    }
  }

  public setABLoop(enabled: boolean, startSeconds: number, endSeconds: number): void {
    if (this.isNativeApp() && window.SmritiBridge?.setABLoop) {
      try {
        window.SmritiBridge.setABLoop(
          enabled,
          Math.max(0, Math.round(startSeconds * 1000)),
          Math.max(0, Math.round(endSeconds * 1000))
        );
      } catch (e) {
        console.warn('[Bridge] Native setABLoop error:', e);
      }
    }
  }

  public getOfflineDownloads(): string[] {
    if (this.isNativeApp() && window.SmritiBridge?.getOfflineDownloads) {
      try {
        const raw = window.SmritiBridge.getOfflineDownloads();
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  public syncAuthTokens(payload: {
    driveAccessToken?: string;
    supabaseJwt?: string;
    userId?: string;
  }): void {
    if (this.isNativeApp() && window.SmritiBridge?.syncAuthTokens) {
      try {
        window.SmritiBridge.syncAuthTokens(JSON.stringify(payload));
      } catch (e) {
        console.warn('[Bridge] Native syncAuthTokens error:', e);
      }
    }
  }

  public getPendingPlaybackEvents(): Array<any> {
    if (this.isNativeApp() && window.SmritiBridge?.getPendingPlaybackEvents) {
      try {
        const raw = window.SmritiBridge.getPendingPlaybackEvents();
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  public markPlaybackEventsSynced(eventIds: string[]): void {
    if (this.isNativeApp() && window.SmritiBridge?.markPlaybackEventsSynced && eventIds.length > 0) {
      try {
        window.SmritiBridge.markPlaybackEventsSynced(JSON.stringify(eventIds));
      } catch (e) {
        console.warn('[Bridge] Native markPlaybackEventsSynced error:', e);
      }
    }
  }

  public requestNativeGoogleAuthCode(): boolean {
    if (this.isNativeApp() && window.SmritiBridge?.requestGoogleAuthCode) {
      try {
        window.SmritiBridge.requestGoogleAuthCode();
        return true;
      } catch (e) {
        console.warn('[Bridge] Native requestGoogleAuthCode error:', e);
      }
    }
    return false;
  }

  public hasAdBridgeSupport(): boolean {
    return this.isNativeApp() && typeof window.SmritiBridge?.showBannerAd === 'function';
  }

  public isNativeAdsConfigured(): boolean {
    if (this.isNativeApp() && typeof window.SmritiBridge?.isAdsConfigured === 'function') {
      try {
        return Boolean(window.SmritiBridge.isAdsConfigured());
      } catch {
        return false;
      }
    }
    return false;
  }

  public showBannerAd(
    placement: string,
    rect: { left: number; top: number; width: number; height: number }
  ): void {
    if (this.isNativeApp() && window.SmritiBridge?.showBannerAd) {
      try {
        window.SmritiBridge.showBannerAd(placement, JSON.stringify(rect));
      } catch (e) {
        console.warn('[Bridge] Native showBannerAd error:', e);
      }
    }
  }

  public hideBannerAd(placement: string): void {
    if (this.isNativeApp() && window.SmritiBridge?.hideBannerAd) {
      try {
        window.SmritiBridge.hideBannerAd(placement);
      } catch (e) {
        console.warn('[Bridge] Native hideBannerAd error:', e);
      }
    }
  }

  public showRewardedAd(): Promise<{ rewarded: boolean; error?: string }> {
    if (!this.isNativeApp() || !window.SmritiBridge?.showRewardedAd) {
      return Promise.resolve({ rewarded: false, error: 'AdMob not available on this device.' });
    }

    const requestId = `rew_${Date.now()}`;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        unsub();
        resolve({ rewarded: false, error: 'Rewarded ad timed out.' });
      }, 60_000);

      const unsub = this.subscribe((eventName, data) => {
        if (eventName === 'onAdRewardEarned' && data?.requestId === requestId) {
          clearTimeout(timeout);
          unsub();
          resolve({ rewarded: Boolean(data?.rewarded), error: data?.error });
        }
      });

      try {
        window.SmritiBridge!.showRewardedAd!(requestId);
      } catch (err: any) {
        clearTimeout(timeout);
        unsub();
        resolve({ rewarded: false, error: err?.message || 'Unable to launch ad.' });
      }
    });
  }
}

export const bridge = new BridgeManager();
