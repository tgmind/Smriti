# SMRITI KNOWN LIMITATIONS & HONEST ARCHITECTURAL BOUNDS

**Platform:** SMRITI — Offline-First Audio Learning & Memory Reinforcement Platform  
**Updated:** 2026-11-30  

---

## 1. Google Drive Integration Bounds
- **Narrow OAuth Scope (`drive.file`):** SMRITI can only access folders and files it created or files explicitly opened by the student. It cannot read unrelated Drive folders.
- **Personal Quota:** Storage is bounded by the student's personal Google account (15 GB free across Gmail, Drive, Photos). Exhausting quota causes uploads to fail while keeping notes safe in device IndexedDB.
- **1-Hour GIS Access Token Expiry:** Browser/WebView sessions using implicit GIS tokens expire after ~3600 seconds; silent renewal (`prompt: ''`) can fail in WebViews blocking third-party cookies, requiring user re-authorization until PKCE/native Credential Manager + refresh token handling is rolled out in Upgrade Phase 1/4.
- **Concurrent Multi-Device Catalog Edits:** Currently `smriti_catalog.json` uses whole-file writes (and `fetchDriveData()` auto-writes back), so concurrent edits across devices risk last-writer-wins overwrites until ETag/merge + tombstones land in Upgrade Phase 4.

---

## 2. Supabase Free Tier & Sync Bounds
- **Inactivity Pause:** Free-tier Supabase projects pause after 7 consecutive days of zero traffic. `.github/workflows/keepalive.yml` pings every 2 days to prevent pausing.
- **Database Limits:** 500 MB database limit, 50,000 MAU, 5 GB egress/month.
- **v1.2.0 Client Sync Limitation:** Because `AuthScreen.tsx` does not establish a Supabase Auth JWT session (`supabase.auth.signInWith...`), cloud persistence of `audio_items`, `playback_events`, `daily_statistics`, `increment_audio_play_count`, and `revision_schedule` is currently inactive in production; metadata lives primarily in `localStorage`, IndexedDB, and Google Drive `smriti_catalog.json` until Upgrade Phase 1.

---

## 3. Native Android Engine Bounds
- **ExoPlayer Media Sources (`v1.2.0`):** `SmritiMediaPlaybackService` currently plays URLs passed directly as `file_url` (falling back to a sample URL if absent). It cannot play WebView `blob:` URLs or Drive `alt=media` endpoints requiring `Authorization: Bearer` headers, and `downloadForOffline` currently writes Room metadata only without downloading audio bytes (`localFilePath = null`).
- **Background Offline Queue:** `PendingPlaybackEventEntity` rows recorded by `recordVerifiedFullPlay` are stored in Room but not yet drained by a `WorkManager` worker.
- **Hardware DSP Variation:** `AudioRecorderHelper` sets `AudioSource.VOICE_RECOGNITION` on `MediaRecorder`; explicit `NoiseSuppressor` attachment requires `AudioRecord` audio session IDs (planned in Upgrade Phase 5).
- **A-B Loop & Sleep Timer:** Currently managed by React WebView timers; aggressive Android OEM battery savers may throttle WebView JS timers when the screen is off until native Media3 A-B loop enforcement lands in Upgrade Phase 5.

---

## 4. Disconnected Cognitive Features (`v1.2.0`)
- **Spaced Repetition UI:** `AssessmentModal.tsx`, `HomeTab.tsx`, and `calculateNextReview` (SM-2) are implemented and unit-tested, but are **not yet wired** into `App.tsx` navigation (`revisionItems` has no setter in `App.tsx`). Study progress in `ProgressTab.tsx` currently displays verified play counts and Ebbinghaus memory strength decay (`calculateMemoryStrength`), while active recall quizzes await Upgrade Phase 3.

---

## 5. Educational Analytics Integrity
- **Exposure ≠ Retention:** SMRITI never converts raw click counts into mastery scores. `VerifiedPlayTracker` requires sequential `0.5s` bucket coverage across `>= 95%` of track duration reaching the natural end before incrementing `play_count`.
