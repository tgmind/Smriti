import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  Square,
  Sparkles,
  Trash2,
  HardDrive,
  RefreshCw,
  Tag,
  X,
  Check,
  BookOpen,
  Cloud,
  CheckCircle2,
  AlertCircle,
  Pause,
  Play,
  Bookmark
} from 'lucide-react';
import { bridge } from '../services/bridge';
import { webAudioRecorder } from '../services/webAudioRecorder';
import { Subject, AudioItem, UploadProgressState, NoiseReductionLevel } from '../types';
import { formatDuration } from '../services/learningEngine';
import { AudioTrimmer } from './AudioTrimmer';
import { trimAudioBlob, cutMiddleAudioBlob } from '../services/audioTrimmerEngine';
import { resolveSubjectVisual } from '../utils/subjectVisuals';
import { toastService } from '../services/toastService';

interface RecordTabProps {
  subjects: Subject[];
  onSaveAudio: (
    audioItem: Partial<AudioItem>,
    fileBlob?: Blob,
    options?: { syncToDrive?: boolean },
    onProgress?: (progress: UploadProgressState) => void
  ) => Promise<AudioItem | void>;
  onCancel: () => void;
  isDriveConnected?: boolean;
  onConnectDrive?: () => Promise<void>;
  initialState?: 'idle' | 'recording' | 'paused' | 'review';
  initialTitle?: string;
  initialUploadProgress?: UploadProgressState | null;
  initialIsSaving?: boolean;
}

const formatBytes = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const RecordTab: React.FC<RecordTabProps> = ({
  subjects,
  onSaveAudio,
  onCancel,
  isDriveConnected = false,
  onConnectDrive,
  initialState = 'idle',
  initialTitle = '',
  initialUploadProgress = null,
  initialIsSaving = false
}) => {
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused' | 'review'>(initialState);
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [liveAmplitudes, setLiveAmplitudes] = useState<number[]>(new Array(32).fill(15));
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);

  // Post-recording Review & Edit state
  const [title, setTitle] = useState(initialTitle);
  const [selectedSubjectId, setSelectedSubjectId] = useState(subjects[0]?.id || '');
  const [tags, setTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [enhancementEnabled, setEnhancementEnabled] = useState(true);
  const [syncToDrive, setSyncToDrive] = useState(isDriveConnected);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(initialUploadProgress);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);

  useEffect(() => {
    if (isDriveConnected) {
      setSyncToDrive(true);
    }
  }, [isDriveConnected]);

  // Trim & Edit state
  const [trimStartSeconds, setTrimStartSeconds] = useState(0);
  const [trimEndSeconds, setTrimEndSeconds] = useState(0);
  const [trimFadeIn, setTrimFadeIn] = useState(true);
  const [trimFadeOut, setTrimFadeOut] = useState(true);
  const [editMode, setEditMode] = useState<'trim' | 'cut'>('trim');
  const [recordingMode, setRecordingMode] = useState<'standard' | 'lecture'>('standard');
  const [noiseReductionLevel, setNoiseReductionLevel] = useState<NoiseReductionLevel>('balanced');
  const [normalizeLoudness, setNormalizeLoudness] = useState<boolean>(true);
  const [bookmarks, setBookmarks] = useState<Array<{ id: string; timestampSeconds: number; label: string }>>([]);

  const [isSaving, setIsSaving] = useState(initialIsSaving);
  const recordedDurationRef = useRef(recordedDuration);
  recordedDurationRef.current = recordedDuration;
  const recordedUrlRef = useRef<string | null>(recordedUrl);
  recordedUrlRef.current = recordedUrl;

  const revokeRecordedUrl = () => {
    const prev = recordedUrlRef.current;
    if (prev && prev.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(prev);
      } catch {
        // Ignore
      }
    }
  };

  // Single stable subscription for live amplitude, completion, and error recovery
  useEffect(() => {
    const unsubscribe = bridge.subscribe((eventName, data) => {
      if (eventName === 'recordingAmplitudeSample') {
        const amp = data.amplitude || 15;
        setLiveAmplitudes(prev => [...prev.slice(1), amp]);
      } else if (eventName === 'recordingCompleted') {
        revokeRecordedUrl();
        const finalUrl = data.fileUri || (data.blob ? URL.createObjectURL(data.blob) : null);
        setRecordedUrl(finalUrl);
        const curDur = recordedDurationRef.current;
        const finalDur =
          typeof data.durationSeconds === 'number' && data.durationSeconds > 0
            ? Math.max(curDur, Math.round(data.durationSeconds))
            : Math.max(1, curDur || 15);
        setRecordedDuration(finalDur);
        setTrimEndSeconds(finalDur);
        setRecordingState('review');

        if (data.blob) {
          setRecordedBlob(data.blob);
        } else if (finalUrl) {
          fetch(finalUrl)
            .then(res => res.blob())
            .then(blob => setRecordedBlob(blob))
            .catch(err => console.warn('Note: Could not convert fileUri to blob', err));
        }
      } else if (eventName === 'recordingError') {
        setRecordingState('idle');
        toastService.danger(
          'Recording Interrupted',
          data?.message || 'Microphone stream stopped unexpectedly. Please try again.'
        );
      }
    });

    return () => {
      unsubscribe();
      revokeRecordedUrl();
    };
  }, []);

  // Drift-resistant Recording Timer (aligns with WebAudioRecorder elapsed stopwatch on Web)
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    if (recordingState === 'recording') {
      timer = setInterval(() => {
        if (!bridge.isNativeApp()) {
          const exactSec = Math.floor(webAudioRecorder.getElapsedSeconds());
          if (exactSec > 0) {
            setRecordedDuration(exactSec);
            return;
          }
        }
        setRecordedDuration(prev => prev + 1);
      }, 500);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [recordingState]);

  // Initialize title on entering review
  useEffect(() => {
    if (recordingState === 'review' && !title) {
      setTitle(`Lecture Note ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`);
    }
  }, [recordingState, title]);

  // Subject Visual Helpers - Generalized for all academic and study subjects
  const getSubjectVisual = (name: string, iconName?: string, colorHex?: string) => {
    const visual = resolveSubjectVisual({
      subjectName: name,
      iconName,
      colorHex,
      subjects
    });

    const bgParts = visual.bg.split(' ');
    const bgClass = bgParts[0] || 'bg-indigo-50';
    const colorClass = bgParts[1] || 'text-indigo-600';

    return {
      icon: visual.icon,
      colorClass,
      bgClass,
      activeBorder: `border-indigo-600 ring-2 ring-indigo-500/20 ${visual.cardBg}`,
      badgeBg: visual.badgeBg
    };
  };

  // Title Category Shortcuts
  const categoryPills = [
    'Concept',
    'Derivation',
    'Formula',
    'Revision',
    'Exam Note'
  ];

  const applyCategory = (category: string) => {
    if (!title.trim() || title.startsWith('Lecture Note')) {
      const curSub = subjects.find(s => s.id === selectedSubjectId);
      setTitle(`${curSub?.name || 'Academic'} - ${category}`);
    } else if (!title.includes(category)) {
      setTitle(prev => `${prev} (${category})`);
    }
  };

  // Subject-specific smart concept suggestions
  const subjectConcepts: Record<string, string[]> = {
    'Physics': ['Derivation', 'Formulas', 'SI Units', 'Conservation Laws', 'Numericals'],
    'Chemistry': ['Mechanism', 'Equilibrium', 'Periodic Trends', 'Enthalpy', 'Isomerism'],
    'Biology': ['Cell Biology', 'Metabolic Pathway', 'Physiology', 'Genetics', 'Diagrams'],
    'Mathematics': ['Theorem Proof', 'Identities', 'Calculus', 'Matrix Rules', 'Vectors']
  };

  const currentSubject = subjects.find(s => s.id === selectedSubjectId);
  const currentSubjectName = currentSubject?.name || 'General';
  const suggestedConcepts = subjectConcepts[currentSubjectName] || ['Core Concept', 'Summary', 'Key Note'];

  // Tag Handlers
  const addTag = (tagText: string) => {
    const trimmed = tagText.trim().replace(/^#+/, '');
    if (trimmed && !tags.includes(trimmed)) {
      setTags(prev => [...prev, trimmed]);
    }
  };

  const removeTag = (tagToRemove: string) => {
    setTags(prev => prev.filter(t => t !== tagToRemove));
  };

  const handleTagInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(newTagInput);
      setNewTagInput('');
    }
  };

  // Recording Controls
  const handleStartRecording = async () => {
    const success = await bridge.startRecording({
      enableNoiseSuppression: enhancementEnabled && noiseReductionLevel !== 'off',
      noiseReductionLevel,
      normalizeLoudnessOnStop: normalizeLoudness,
      recordingMode
    });
    if (success) {
      revokeRecordedUrl();
      setRecordedUrl(null);
      setRecordedBlob(null);
      setRecordedDuration(0);
      setBookmarks([]);
      setRecordingState('recording');
    } else {
      toastService.danger(
        'Microphone Access Needed',
        webAudioRecorder.getLastError() || 'Unable to access microphone. Please check browser or app permissions.'
      );
    }
  };

  const handleTogglePauseRecording = () => {
    if (recordingState === 'recording') {
      bridge.pauseRecording();
      setRecordingState('paused');
    } else if (recordingState === 'paused') {
      bridge.resumeRecording();
      setRecordingState('recording');
    }
  };

  const handleAddBookmark = () => {
    bridge.triggerHaptic('medium');
    const newBm = {
      id: `bm-${Date.now()}`,
      timestampSeconds: recordedDuration,
      label: `Marker ${bookmarks.length + 1} (${formatDuration(recordedDuration)})`
    };
    setBookmarks(prev => [...prev, newBm]);
    toastService.show({
      title: 'Bookmark Added',
      description: `Marker placed at ${formatDuration(recordedDuration)}`,
      section: 'record'
    });
  };

  const handleStopRecording = () => {
    bridge.stopRecording();
  };

  const handleTrimChange = (
    start: number,
    end: number,
    fadeIn: boolean,
    fadeOut: boolean,
    mode: 'trim' | 'cut' = 'trim'
  ) => {
    setTrimStartSeconds(start);
    setTrimEndSeconds(end);
    setTrimFadeIn(fadeIn);
    setTrimFadeOut(fadeOut);
    setEditMode(mode);
  };

  const handleSave = async () => {
    if (!title.trim()) return;
    setIsSaving(true);
    try {
      let finalBlob = recordedBlob;
      if (!finalBlob && recordedUrl) {
        try {
          const res = await fetch(recordedUrl);
          finalBlob = await res.blob();
        } catch (e) {
          console.warn('Note: Could not extract blob from url', e);
        }
      }

      const effectiveEnd = (trimEndSeconds && trimEndSeconds > 0) ? trimEndSeconds : recordedDuration;
      let effectiveDuration = Math.max(1, Math.round(effectiveEnd - trimStartSeconds));
      let peaksToSave = liveAmplitudes;

      // CLIENT-SIDE AUDIO TRIMMING & CUTTING
      if (
        finalBlob &&
        (trimStartSeconds > 0.05 || effectiveEnd < recordedDuration - 0.05 || trimFadeIn || trimFadeOut)
      ) {
        try {
          if (editMode === 'cut') {
            const cutResult = await cutMiddleAudioBlob(
              finalBlob,
              trimStartSeconds,
              effectiveEnd,
              { fadeDurationSeconds: 0.03 }
            );
            finalBlob = cutResult.blob;
            effectiveDuration = Math.round(cutResult.durationSeconds);
            peaksToSave = cutResult.peaks;
          } else {
            const trimmedResult = await trimAudioBlob(
              finalBlob,
              trimStartSeconds,
              effectiveEnd,
              {
                fadeIn: trimFadeIn,
                fadeOut: trimFadeOut
              }
            );
            finalBlob = trimmedResult.blob;
            effectiveDuration = Math.round(trimmedResult.durationSeconds);
            peaksToSave = trimmedResult.peaks;
          }
        } catch (trimErr) {
          console.warn('Audio trimming fallback, keeping original blob:', trimErr);
        }
      }

      const sub = subjects.find(s => s.id === selectedSubjectId);

      await onSaveAudio(
        {
          title: title.trim(),
          subject_id: selectedSubjectId,
          subject_name: sub?.name || 'General',
          duration_seconds: effectiveDuration,
          audio_enhancement_applied: enhancementEnabled,
          waveform_peaks: peaksToSave,
          key_terms: tags,
          bookmarks: bookmarks.length > 0 ? bookmarks : undefined
        },
        finalBlob || undefined,
        { syncToDrive },
        (progress) => setUploadProgress(progress)
      );

      // Reset
      revokeRecordedUrl();
      setRecordingState('idle');
      setRecordedDuration(0);
      setRecordedBlob(null);
      setRecordedUrl(null);
      setTags([]);
      setUploadProgress(null);

      toastService.record(
        'Recording Saved',
        `"${title.trim()}" organized into ${sub?.name || 'General'}.`
      );
    } catch (e) {
      console.error('Failed to save audio', e);
      toastService.danger('Failed to Save Recording', 'An error occurred while saving the audio note.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDiscard = () => {
    revokeRecordedUrl();
    setRecordingState('idle');
    setRecordedDuration(0);
    setRecordedBlob(null);
    setRecordedUrl(null);
    setTags([]);
    toastService.neutral('Recording discarded');
    onCancel();
  };

  const handleConnectDriveFromRecord = async () => {
    if (!onConnectDrive) return;
    setIsConnectingDrive(true);
    try {
      await onConnectDrive();
      setSyncToDrive(true);
    } finally {
      setIsConnectingDrive(false);
    }
  };

  return (
    <div className="space-y-4 pb-36 pt-3 px-4 max-w-md mx-auto">
      {/* Header */}
      <div className="pt-1">
        <h1 className="text-[26px] font-extrabold text-[var(--smriti-ink)] tracking-tight leading-tight">
          {recordingState === 'review' ? 'Review & Organize' : 'Record Note'}
        </h1>
        <p className="text-xs text-[var(--smriti-ink-muted)] mt-0.5 font-medium">
          {recordingState === 'review'
            ? 'Trim audio, assign to a subject folder, and tag key concepts.'
            : 'Studio voice capture with adaptive DSP noise removal & smart leveling.'}
        </p>
      </div>

      {/* RECORDING / IDLE STATE */}
      {recordingState !== 'review' ? (
        <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[28px] p-5 sm:p-6 shadow-xs flex flex-col items-center justify-center space-y-5 min-h-[410px]">
          {/* Status Indicator Pill */}
          <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] text-[var(--smriti-ink)]">
            <span
              className={`w-2 h-2 rounded-full ${
                recordingState === 'recording'
                  ? 'bg-[var(--smriti-rose)]'
                  : recordingState === 'paused'
                  ? 'bg-[var(--smriti-gold)]'
                  : 'bg-[var(--smriti-ink-muted)]'
              }`}
            />
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider">
              {recordingState === 'recording'
                ? 'Recording Live'
                : recordingState === 'paused'
                ? 'Recording Paused'
                : 'Ready to Record'}
            </span>
          </div>

          {/* Recording Mode & Noise Reduction Strength Selector (Samsung Voice Recorder One UI) */}
          {recordingState === 'idle' && (
            <div className="w-full space-y-2.5 flex flex-col items-center">
              <div className="flex items-center gap-1 p-1 bg-[var(--smriti-surface-subtle)] rounded-2xl border border-[var(--smriti-border)] text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setRecordingMode('standard')}
                  className={`py-1.5 px-3.5 rounded-xl transition-all cursor-pointer ${
                    recordingMode === 'standard'
                      ? 'bg-[var(--smriti-surface)] text-[var(--smriti-ink)] shadow-2xs font-bold'
                      : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                  }`}
                >
                  Standard Voice
                </button>
                <button
                  type="button"
                  onClick={() => setRecordingMode('lecture')}
                  className={`py-1.5 px-3.5 rounded-xl transition-all cursor-pointer ${
                    recordingMode === 'lecture'
                      ? 'bg-[var(--smriti-surface)] text-[var(--smriti-saffron)] shadow-2xs font-bold'
                      : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)]'
                  }`}
                >
                  Focus / Lecture
                </button>
              </div>

              <div className="w-full rounded-[18px] bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] p-2.5 space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] flex items-center gap-1">
                    <Sparkles size={11} className="text-[var(--smriti-saffron)]" />
                    Noise Removal Engine
                  </span>
                  <button
                    type="button"
                    onClick={() => setNormalizeLoudness(!normalizeLoudness)}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border cursor-pointer transition-all ${
                      normalizeLoudness
                        ? 'bg-[var(--smriti-emerald)]/15 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/35'
                        : 'bg-[var(--smriti-surface)] text-[var(--smriti-ink-muted)] border-[var(--smriti-border)]'
                    }`}
                  >
                    {normalizeLoudness ? 'Auto-Level ON' : 'Raw Gain'}
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: 'studio', label: 'Studio' },
                      { id: 'balanced', label: 'Balanced' },
                      { id: 'light', label: 'Light' },
                      { id: 'off', label: 'Off' },
                    ] as const
                  ).map((lvl) => (
                    <button
                      key={lvl.id}
                      type="button"
                      onClick={() => setNoiseReductionLevel(lvl.id)}
                      className={`py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                        noiseReductionLevel === lvl.id
                          ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] shadow-2xs'
                          : 'bg-[var(--smriti-surface)] text-[var(--smriti-ink-muted)] border border-[var(--smriti-border)]/70'
                      }`}
                    >
                      {lvl.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Large Digital Timer */}
          <div className="text-5xl font-black font-mono text-[var(--smriti-ink)] tracking-tight tabular-nums">
            {formatDuration(recordedDuration)}
          </div>

          {/* Live Waveform Visualizer */}
          <div className="w-full flex items-center justify-center gap-1.5 h-20 px-4">
            {liveAmplitudes.map((amp, idx) => (
              <div
                key={idx}
                className={`w-1.5 rounded-full transition-all duration-100 ${
                  recordingState === 'recording'
                    ? recordingMode === 'lecture'
                      ? 'bg-[var(--smriti-saffron)]'
                      : 'bg-[var(--smriti-brand)]'
                    : 'bg-[var(--smriti-border-strong)]'
                }`}
                style={{
                  height: recordingState === 'recording' ? `${Math.max(12, amp)}%` : '15%'
                }}
              />
            ))}
          </div>

          {/* Main Action Buttons */}
          <div className="flex items-center gap-4 pt-2">
            {recordingState === 'idle' ? (
              <button
                onClick={handleStartRecording}
                className="w-20 h-20 rounded-full bg-[var(--smriti-saffron)] hover:opacity-95 text-white flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-all cursor-pointer"
                aria-label="Start recording"
              >
                <Mic size={30} strokeWidth={2.4} />
              </button>
            ) : (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleTogglePauseRecording}
                  className="px-3.5 py-2.5 rounded-2xl bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink)] border border-[var(--smriti-border)] text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                  aria-label={recordingState === 'paused' ? 'Resume recording' : 'Pause recording'}
                >
                  {recordingState === 'paused' ? <Play size={15} /> : <Pause size={15} />}
                  <span>{recordingState === 'paused' ? 'Resume' : 'Pause'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleAddBookmark}
                  className="px-3 py-2.5 rounded-2xl bg-[var(--smriti-gold)]/15 text-[var(--smriti-gold)] border border-[var(--smriti-gold)]/35 text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                  title="Place timeline marker"
                  aria-label="Place timeline marker"
                >
                  <Bookmark size={15} />
                  <span>Mark ({bookmarks.length})</span>
                </button>

                <button
                  onClick={handleStopRecording}
                  className="w-18 h-18 rounded-full bg-[var(--smriti-rose)] text-white flex items-center justify-center shadow-lg active:scale-95 transition-all cursor-pointer"
                  aria-label="Stop and review recording"
                >
                  <Square size={24} fill="currentColor" />
                </button>
              </div>
            )}
          </div>

          <p className="text-[11px] text-[var(--smriti-ink-muted)] text-center max-w-xs leading-relaxed">
            {recordingState === 'idle'
              ? 'Tap microphone to start recording. Active DSP cleans background noise before saving.'
              : 'Speak clearly into the microphone. Tap Mark to bookmark key moments or Pause anytime.'}
          </p>
        </div>
      ) : (
        /* POST-RECORDING REVIEW & INTERACTIVE TRIM STATE */
        <div className="space-y-4">
          {/* Top Status Header */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[var(--smriti-emerald)]" />
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--smriti-ink)]">
                Recording Finished
              </span>
            </div>
            <span className="text-xs font-mono font-semibold text-[var(--smriti-ink-muted)]">
              {formatDuration(recordedDuration)} total
            </span>
          </div>

          {/* 1. VISUAL AUDIO TRIMMER (Studio dark waveform, tactile handles & timeline) */}
          <AudioTrimmer
            durationSeconds={recordedDuration}
            audioUrl={recordedUrl}
            waveformPeaks={liveAmplitudes}
            initialStartSeconds={0}
            initialEndSeconds={recordedDuration}
            onTrimChange={handleTrimChange}
          />

          {/* Timeline Bookmarks Bar if any added */}
          {bookmarks.length > 0 && (
            <div className="bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] rounded-2xl p-3 space-y-1.5 shadow-2xs">
              <div className="flex items-center justify-between text-[11px] font-bold text-[var(--smriti-ink)]">
                <span className="flex items-center gap-1.5">
                  <Bookmark size={13} className="text-[var(--smriti-gold)]" />
                  <span>Timeline Bookmarks ({bookmarks.length})</span>
                </span>
                <span className="text-[10px] text-[var(--smriti-ink-muted)] font-mono">Saved with note</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {bookmarks.map((bm) => (
                  <span
                    key={bm.id}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--smriti-surface)] border border-[var(--smriti-border)] text-xs font-mono font-medium text-[var(--smriti-ink)] shadow-2xs"
                  >
                    <span className="text-[var(--smriti-gold)] font-bold">{formatDuration(bm.timestampSeconds)}</span>
                    <span className="text-[var(--smriti-ink-muted)]">•</span>
                    <span className="text-[var(--smriti-ink-muted)]">{bm.label}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* 2. SUBJECT ASSIGNMENT (4 Clean Modern Cards) */}
          <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-3xl p-4 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] flex items-center gap-1.5">
                <BookOpen size={13} className="text-[var(--smriti-ink-muted)]" />
                <span>Assign to Subject</span>
              </label>
              <span className="text-[10px] font-mono text-[var(--smriti-ink-muted)]">
                1 tap assignment
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {subjects.map((s) => {
                const visual = getSubjectVisual(s.name, s.icon_name, s.color_hex);
                const Icon = visual.icon;
                const isSelected = selectedSubjectId === s.id;

                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSubjectId(s.id)}
                    className={`p-3 rounded-2xl border text-left transition-all flex items-center gap-3 cursor-pointer ${
                      isSelected
                        ? visual.activeBorder
                        : 'bg-[var(--smriti-surface)] border-[var(--smriti-border)] hover:border-[var(--smriti-border-strong)] hover:bg-[var(--smriti-surface-subtle)]/50'
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-xl ${visual.bgClass} ${visual.colorClass} flex items-center justify-center shrink-0 shadow-2xs`}>
                      <Icon size={18} strokeWidth={2.2} />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-[var(--smriti-ink)] truncate">
                          {s.name}
                        </span>
                        {isSelected && (
                          <div className="w-4 h-4 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] flex items-center justify-center shrink-0">
                            <Check size={10} strokeWidth={3} />
                          </div>
                        )}
                      </div>
                      <span className="text-[10px] text-[var(--smriti-ink-muted)] font-mono block truncate">
                        {s.item_count ? `${s.item_count} notes` : 'Folder'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. LESSON TITLE & CATEGORY CHIPS */}
          <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-3xl p-4 shadow-2xs space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)]">
                  Lesson Title
                </label>
                <span className="text-[10px] text-[var(--smriti-ink-muted)] font-mono">
                  Clear & descriptive
                </span>
              </div>

              {/* Title Input */}
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Thermodynamics Carnot Cycle Derivation"
                className="w-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] focus:border-[var(--smriti-border-strong)] focus:bg-[var(--smriti-surface)] rounded-xl px-3.5 py-2.5 text-xs text-[var(--smriti-ink)] placeholder:text-[var(--smriti-ink-muted)] focus:outline-none shadow-2xs transition-all font-medium"
              />

              {/* Quick Category Chips (Linear style) */}
              <div className="flex items-center gap-1.5 pt-1 overflow-x-auto no-scrollbar">
                <span className="text-[10px] text-[var(--smriti-ink-muted)] uppercase font-mono mr-0.5 shrink-0">Type:</span>
                {categoryPills.map((pill) => (
                  <button
                    key={pill}
                    type="button"
                    onClick={() => applyCategory(pill)}
                    className="px-2 py-1 rounded-lg bg-[var(--smriti-surface-subtle)] hover:bg-[var(--smriti-border)]/60 text-[var(--smriti-ink)] text-[10px] font-medium transition-all active:scale-95 cursor-pointer whitespace-nowrap border border-[var(--smriti-border)]"
                  >
                    + {pill}
                  </button>
                ))}
              </div>
            </div>

            {/* TAGS & KEY CONCEPTS */}
            <div className="space-y-2 pt-2 border-t border-[var(--smriti-border)]">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--smriti-ink-muted)] flex items-center gap-1.5">
                  <Tag size={12} className="text-[var(--smriti-ink-muted)]" />
                  <span>Key Concepts & Tags</span>
                </label>
                <span className="text-[10px] text-[var(--smriti-ink-muted)] font-mono">
                  {tags.length} added
                </span>
              </div>

              {/* Active Tags Chips */}
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)]">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--smriti-surface)] border border-[var(--smriti-border)] text-xs font-mono font-medium text-[var(--smriti-ink)] shadow-2xs group"
                    >
                      <span className="text-[var(--smriti-ink-muted)]">#</span>
                      <span>{tag}</span>
                      <button
                        type="button"
                        onClick={() => removeTag(tag)}
                        className="text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-rose)] transition-colors ml-0.5 cursor-pointer"
                        title="Remove tag"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Suggested Concept Tags from Curriculum */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                <span className="text-[10px] text-[var(--smriti-ink-muted)] uppercase font-mono mr-0.5 shrink-0">Suggest:</span>
                {suggestedConcepts.map((concept) => {
                  const isAlreadyAdded = tags.includes(concept);
                  return (
                    <button
                      key={concept}
                      type="button"
                      onClick={() => isAlreadyAdded ? removeTag(concept) : addTag(concept)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-medium transition-all active:scale-95 cursor-pointer whitespace-nowrap border ${
                        isAlreadyAdded
                          ? 'bg-[var(--smriti-brand)] border-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-bold'
                          : 'bg-[var(--smriti-surface)] border-[var(--smriti-border)] text-[var(--smriti-ink-muted)] hover:border-[var(--smriti-border-strong)] hover:text-[var(--smriti-ink)]'
                      }`}
                    >
                      {isAlreadyAdded ? `✓ ${concept}` : `+ ${concept}`}
                    </button>
                  );
                })}
              </div>

              {/* Custom Tag Input */}
              <div className="relative flex items-center">
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={handleTagInputKeyDown}
                  placeholder="Type a custom tag and press Enter or comma..."
                  className="w-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] focus:border-[var(--smriti-border-strong)] focus:bg-[var(--smriti-surface)] rounded-xl pl-3 pr-16 py-2 text-[11px] text-[var(--smriti-ink)] placeholder:text-[var(--smriti-ink-muted)] focus:outline-none shadow-2xs transition-all font-mono"
                />
                {newTagInput.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      addTag(newTagInput);
                      setNewTagInput('');
                    }}
                    className="absolute right-2 px-2 py-0.5 rounded-md bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] text-[10px] font-semibold active:scale-95 cursor-pointer"
                  >
                    Add
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 4. ON-DEVICE DSP NOISE SUPPRESSION */}
          <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[22px] p-3.5 flex items-center justify-between gap-3 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-sky-500/12 text-sky-500 border border-sky-500/30 flex items-center justify-center shrink-0">
                <Sparkles size={16} />
              </div>
              <div>
                <span className="text-xs font-bold text-[var(--smriti-ink)] block">
                  Neural DSP Voice Clarity
                </span>
                <span className="text-[10px] text-[var(--smriti-ink-muted)]">
                  On-device background noise reduction applied ({noiseReductionLevel})
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setEnhancementEnabled(!enhancementEnabled)}
              className={`w-11 h-6 rounded-full transition-colors relative flex items-center px-0.5 cursor-pointer ${
                enhancementEnabled ? 'bg-[var(--smriti-brand)]' : 'bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)]'
              }`}
              aria-label="Toggle DSP Noise Suppression"
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  enhancementEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* 5. GOOGLE DRIVE CLOUD BACKUP SYNC */}
          <div className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-[22px] p-3.5 flex items-center justify-between gap-3 shadow-2xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
                  isDriveConnected
                    ? 'bg-sky-500/12 text-sky-500 border-sky-500/30 shadow-2xs'
                    : 'bg-[var(--smriti-surface-subtle)] text-[var(--smriti-ink-muted)] border-[var(--smriti-border)]'
                }`}
              >
                <Cloud size={16} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-[var(--smriti-ink)] truncate">
                    Google Drive Backup
                  </span>
                  {isDriveConnected && (
                    <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold font-mono bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border border-[var(--smriti-emerald)]/30">
                      CONNECTED
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-[var(--smriti-ink-muted)] block truncate">
                  {isDriveConnected
                    ? 'Sync audio note to Google Drive cloud folder'
                    : 'Connect Drive for free cloud storage backup'}
                </span>
              </div>
            </div>

            {isDriveConnected ? (
              <button
                type="button"
                onClick={() => setSyncToDrive(!syncToDrive)}
                className={`w-11 h-6 rounded-full transition-colors relative flex items-center px-0.5 cursor-pointer ${
                  syncToDrive ? 'bg-sky-500' : 'bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)]'
                }`}
                aria-label="Toggle Google Drive Sync"
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                    syncToDrive ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectDriveFromRecord}
                disabled={isConnectingDrive}
                className="px-2.5 py-1.5 rounded-full bg-sky-500/12 text-sky-600 border border-sky-500/30 text-[11px] font-semibold flex items-center gap-1 active:scale-95 transition-all shrink-0 cursor-pointer disabled:opacity-50"
              >
                {isConnectingDrive ? (
                  <RefreshCw size={11} className="animate-spin" />
                ) : (
                  <Cloud size={11} />
                )}
                <span>Connect</span>
              </button>
            )}
          </div>

          {/* 6. LIVE UPLOAD & BACKUP PROGRESS BAR */}
          {(isSaving || uploadProgress) && uploadProgress && (
            <div
              role="status"
              aria-live="polite"
              className="bg-[var(--smriti-surface)] border border-[var(--smriti-border)] rounded-2xl p-4 shadow-sm space-y-3 animate-in fade-in slide-in-from-bottom-2 duration-300 ring-1 ring-sky-500/10"
            >
              {/* Header: Icon, Stage Info & Percentage Badge */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border transition-all ${
                      uploadProgress.stage === 'done'
                        ? 'bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/30'
                        : uploadProgress.stage === 'error'
                        ? 'bg-[var(--smriti-rose)]/12 text-[var(--smriti-rose)] border-[var(--smriti-rose)]/30'
                        : 'bg-sky-500/12 text-sky-500 border-sky-500/30 shadow-2xs'
                    }`}
                  >
                    {uploadProgress.stage === 'done' ? (
                      <CheckCircle2 size={18} className="text-[var(--smriti-emerald)]" />
                    ) : uploadProgress.stage === 'error' ? (
                      <AlertCircle size={18} className="text-[var(--smriti-rose)]" />
                    ) : (
                      <Cloud size={18} className="text-[var(--smriti-brand)]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-[var(--smriti-ink)] truncate">
                      {uploadProgress.stage === 'done'
                        ? 'Backup Complete'
                        : uploadProgress.stage === 'error'
                        ? 'Upload Interrupted (Saved Locally)'
                        : uploadProgress.stage === 'uploading'
                        ? 'Saving to Google Drive'
                        : uploadProgress.stage === 'optimizing'
                        ? 'Optimizing Audio'
                        : 'Saving Audio Note'}
                    </h4>
                    <p className="text-[11px] text-[var(--smriti-ink-muted)] truncate mt-0.5">
                      {uploadProgress.message || 'Processing and synchronizing note...'}
                    </p>
                  </div>
                </div>

                {/* Real-time Percentage Badge */}
                <div className="shrink-0 flex items-center gap-1.5">
                  <span
                    data-testid="upload-percentage"
                    className={`font-mono font-bold text-xs px-2.5 py-1 rounded-full border transition-all shadow-2xs ${
                      uploadProgress.stage === 'done'
                        ? 'bg-[var(--smriti-emerald)]/12 text-[var(--smriti-emerald)] border-[var(--smriti-emerald)]/30'
                        : uploadProgress.stage === 'error'
                        ? 'bg-amber-500/12 text-[var(--smriti-gold)] border-amber-500/30'
                        : 'bg-sky-500/12 text-sky-500 border-sky-500/30'
                    }`}
                  >
                    {uploadProgress.percent}%
                  </span>
                </div>
              </div>

              {/* Modern Aesthetic Multi-Stop Progress Bar with Shimmer */}
              <div className="space-y-1.5">
                <div className="w-full bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] rounded-full h-3 p-0.5 overflow-hidden relative shadow-inner">
                  <div
                    data-testid="upload-progress-bar"
                    role="progressbar"
                    aria-valuenow={uploadProgress.percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className={`h-full rounded-full transition-all duration-300 ease-out shadow-xs relative overflow-hidden ${
                      uploadProgress.stage === 'done'
                        ? 'bg-[var(--smriti-emerald)]'
                        : uploadProgress.stage === 'error'
                        ? 'bg-[var(--smriti-gold)]'
                        : 'bg-[var(--smriti-saffron)]'
                    }`}
                    style={{ width: `${Math.max(4, uploadProgress.percent)}%` }}
                  >
                    {/* Animated Shimmer Sweep */}
                    {uploadProgress.stage !== 'done' && (
                      <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent animate-shimmer" />
                    )}
                  </div>
                </div>

                {/* Byte Metrics & Transfer Status Footer */}
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 px-0.5">
                  <div className="flex items-center gap-1">
                    <span className="font-semibold text-slate-700">
                      {uploadProgress.loadedBytes > 0
                        ? formatBytes(uploadProgress.loadedBytes)
                        : '0 KB'}
                    </span>
                    <span>/</span>
                    <span>
                      {uploadProgress.totalBytes > 0
                        ? formatBytes(uploadProgress.totalBytes)
                        : 'Estimating size...'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {uploadProgress.stage === 'uploading' && (
                      <span className="flex items-center gap-1 text-[var(--smriti-saffron)] font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--smriti-saffron)] inline-block" />
                        <span>Real-time transfer</span>
                      </span>
                    )}
                    {uploadProgress.stage === 'done' && (
                      <span className="text-emerald-600 font-bold flex items-center gap-0.5">
                        <span>Synced to Drive</span>
                      </span>
                    )}
                    {uploadProgress.stage === 'local_save' && (
                      <span className="text-slate-500 font-medium">Local Storage</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 7. ACTION BUTTONS (Generous bottom padding so never obscured by floating nav) */}
          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleDiscard}
              disabled={isSaving}
              className="flex-1 py-3.5 rounded-full bg-[var(--smriti-surface)] border border-[var(--smriti-border)] text-[var(--smriti-ink)] hover:text-[var(--smriti-rose)] hover:border-[var(--smriti-rose)]/40 font-semibold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all shadow-2xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 size={14} />
              <span>Discard</span>
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || !title.trim()}
              className="flex-[2] py-3.5 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] font-semibold text-xs active:scale-98 transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <RefreshCw size={14} className="animate-spin text-[var(--smriti-gold)]" />
                  <span>
                    {uploadProgress?.stage === 'uploading'
                      ? `Saving to Drive (${uploadProgress.percent}%)`
                      : uploadProgress?.stage === 'done'
                      ? 'Saved & Uploaded!'
                      : uploadProgress
                      ? `Saving Note (${uploadProgress.percent}%)...`
                      : 'Saving Note...'}
                  </span>
                </>
              ) : (
                <>
                  <HardDrive size={14} className="text-[var(--smriti-emerald)]" />
                  <span>Save Audio Note</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
