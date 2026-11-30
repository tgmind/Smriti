# SMRITI SYSTEM ARCHITECTURE SPECIFICATION

**Product:** SMRITI — Offline-First Audio Learning & Memory Reinforcement Platform  
**Architecture Style:** Hybrid Native Android (`WebViewAssetLoader` + Media3) + React 19 / Vite 6 PWA with Zero-Cost Cloud Sync  
**Current Version:** `1.2.0` (Android `versionCode = 3`, `compileSdk/targetSdk = 36`, `minSdk = 24`)

---

## 1. High-Level Architectural Overview (As-Is vs Target)

```
 ┌─────────────────────────────────────────────────────────────────────────┐
 │                         STUDENT / USER DEVICE                           │
 │                                                                         │
 │  ┌───────────────────────────────────────────────────────────────────┐  │
 │  │   Frontend UI (React 19 + TypeScript 5.8 + Vite 6 + Tailwind v4)  │  │
 │  │  - AuthScreen ("The Vedic Memory" Google OAuth / Guest Gateway)   │  │
 │  │  - LibraryTab (Subjects, Tracks, Search, Long-Press Multi-Select) │  │
 │  │  - ProgressTab (4-Tier Play Count Mastery & Ebbinghaus Decay)     │  │
 │  │  - DownloadsTab (Pinned Offline Cache & Drive Quota/Transfers)    │  │
 │  │  - RecordTab (Live Waveform, Bookmarks, AudioTrimmer Slice/Cut)   │  │
 │  │  - ProfileTab (Drive Storage Charts, Wi-Fi Policy, JSON/CSV)      │  │
 │  │  - MiniPlayer & FullScreenPlayer (Ring Visualizer, A-B, Queue)    │  │
 │  │  - [Orphaned in v1.2.0]: HomeTab, AssessmentModal, WaveHero       │  │
 │  └───────────────────────────────▲───────────────────────────────────┘  │
 │                                  │ window.SmritiBridge /                │
 │                                  ▼ window.onSmritiNativeEvent           │
 │  ┌───────────────────────────────────────────────────────────────────┐  │
 │  │          Android Native Container (Kotlin + Compose Shell)        │  │
 │  │  - MainActivity (AndroidView WebView + WebViewAssetLoader)        │  │
 │  │  - SmritiMediaPlaybackService (Media3 ExoPlayer + MediaSession)   │  │
 │  │  - AudioRecorderHelper (MediaRecorder AAC 128kbps / 44.1kHz)      │  │
 │  │  - SmritiDatabase (Room v2: cached_audio, pending_events, rev.)   │  │
 │  │  - ConnectivityManager NetworkCallback (wifi / cellular / offline)│  │
 │  │  - [Planned v2.0]: WorkManager Workers & EncryptedSharedPrefs     │  │
 │  └──────────────────▲──────────────────────────────▲─────────────────┘  │
 └─────────────────────┼──────────────────────────────┼────────────────────┘
                       │ HTTPS REST / RPC             │ OAuth 2.0 / REST
                       ▼                              ▼
 ┌──────────────────────────────────────┐  ┌──────────────────────────────┐
 │    Layer B: Supabase PostgreSQL      │  │ Layer C: Personal Google     │
 │  - 15 relational tables + RLS        │  │ Drive (drive.file scope)     │
 │  - 4 RPCs + on_auth_user_created     │  │ - My Drive/Smriti/<Subject>/ │
 │  - Keepalive via GitHub Actions      │  │ - smriti_catalog.json        │
 │  - [Gap]: Client lacks Supabase JWT  │  │ - Audio files owned by user  │
 └──────────────────────────────────────┘  └──────────────────────────────┘
```

---

## 2. Three-Tier Storage Architecture

### Layer A: On-Device Operational Storage
1. **Browser / WebView Persistent Storage:**
   - **IndexedDB (`smriti_local_storage` v1, store `audio_blobs`):** Stores `CachedAudioRecord { id, blob, sizeBytes, lastAccessedAt, isPinned }` managed by `AudioStorageManager` (`frontend/src/services/audioStorage.ts`).
     - Capacity estimation via `navigator.storage.estimate()` allocates ~8% of available space clamped between `150 MB` and `1000 MB` (default `250 MB`).
     - `enforceLRUEviction(cacheLimitMB, incomingBytes)` evicts oldest unpinned entries first; pinned (`isPinned: true`) offline downloads are protected.
   - **`localStorage` Keys (Isolated Guest vs Connected Context):**
     - `smriti_guest_mode`: `'true'` when exploring offline guest mode.
     - `smriti_subjects` / `smriti_guest_subjects`
     - `smriti_audio_items` / `smriti_guest_audio_items`
     - `smriti_revisions` / `smriti_guest_revisions`
     - `smriti_daily_stats` / `smriti_guest_daily_stats`
     - `smriti_settings` (used by `App.tsx` & `bridge.ts`) and `smriti_user_settings` (read/written by `networkService.ts` — **scheduled for unification in v2.0**).
     - `smriti_play_counts_<userId>` (`PlayCountService`).
     - `smriti_google_access_token`, `smriti_google_token_expiry`, `smriti_google_profile`, `smriti_google_connected`, `smriti_drive_root_folder_id`, `smriti_drive_transfers`.
     - `smriti_blocked_user`, `smriti_blocked_reason`, `smriti_user_status`.
2. **Android Native Room SQLite (`smriti_operational.db` v2):**
   - `cached_audio_items`: Metadata mirror for offline items and native play counts.
   - `pending_playback_events`: Stores `recordVerifiedFullPlay` rows locally (currently lacks a `WorkManager` flush worker — planned in v2.0).
   - `offline_revisions`: Schema defined (`RevisionDao`), currently unpopulated by the bridge.

### Layer B: Synchronized Relational Database (Supabase Free Tier)
- **Tables (15):** `profiles`, `user_settings`, `subjects`, `collections`, `audio_items`, `playlists`, `playlist_items`, `playback_events`, `audio_statistics`, `daily_statistics`, `recall_assessments`, `revision_schedule`, `listening_sessions`, `user_devices`, `sync_state`.
- **Current Sync Status:** Only `register_or_sync_student` and `check_user_status` are actively invoked by the client (`frontend/src/services/supabase.ts`). `increment_audio_play_count` requires a Supabase Auth JWT (`auth.uid()`), which `AuthScreen` does not currently mint (see [`docs/PROJECT_AUDIT.md`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/docs/PROJECT_AUDIT.md)).

### Layer C: Sovereign Audio Storage (Google Drive API v3)
- **OAuth Scopes:** `https://www.googleapis.com/auth/drive.file`, `userinfo.profile`, `userinfo.email` via Google Identity Services (`accounts.google.com/gsi/client`) or OAuth popup fallback.
- **Folder Hierarchy:**
  ```
  My Drive/
    Smriti/
      smriti_catalog.json    # Account catalog (subjects + audio metadata)
      General/               # Default folder
      <Subject Name>/        # User-defined academic folders
  ```
- **Automatic Legacy Migration (`googleDrive.ts`):** `migrateLegacyRecordings()` automatically moves audio files out of legacy folders (`My Recordings`, `Imported Audio`, `Enhanced Audio`, `Subjects`, `Backups`) or the `Smriti` root into canonical subject folders.

---

## 3. Audio Playback, Recording & DSP Pipelines

### 3.1 Dual-Runtime Audio Engine (`frontend/src/services/bridge.ts`)
1. **Native Android Mode (`window.SmritiBridge` present):**
   - `SmritiMediaPlaybackService` runs `ExoPlayer` (`C.USAGE_MEDIA`, `C.AUDIO_CONTENT_TYPE_SPEECH`, automatic `AudioFocus`, `setHandleAudioBecomingNoisy(true)`).
   - `SmritiWebBridge` polls `activePlayerInstance` every `300ms` on the main looper and emits `playbackPositionUpdated` / `playbackStateChanged` to JS.
   - **A-B Loop & Sleep Timer:** Currently enforced in React (`App.tsx`) rather than inside `SmritiMediaPlaybackService` (native service A-B enforcement planned for v2.0).
2. **Web / PWA Fallback Mode (`window.SmritiBridge === undefined`):**
   - Playback priority chain:
     1. Local IndexedDB blob (`audioStorage.getAudioBlob(audio.id)`).
     2. Authenticated download from Google Drive (`files/<id>?alt=media`) with LRU cache eviction and storage in IndexedDB.
     3. Direct `audio.file_url` playback via `HTMLAudioElement`.
     4. Educational Web Speech API narration (`window.speechSynthesis`) reading title, subject, description, and key terms.
     5. 1.5s 440Hz sine wave preview fallback via `AudioContext`.

### 3.2 Recording, DSP & Client-Side Audio Editing
- **Web Audio DSP Chain (`bridge.ts`):** Microphone capture (`44100 Hz`, mono, browser AEC/NS/AGC) routed through `HighPass (85Hz / 100Hz lecture)` -> `Notch 50Hz` -> `Notch 60Hz` -> `De-Esser HighShelf (9.5kHz, -3dB)` -> `DynamicsCompressor` -> `AnalyserNode` (`fftSize = 64`) -> `MediaRecorder` (`audio/webm;codecs=opus` or `audio/mp4`).
- **Android Native Recording (`AudioRecorderHelper.kt`):** `MediaRecorder` with `AudioSource.VOICE_RECOGNITION`, `MPEG_4`, `AAC`, `128 kbps`, `44.1 kHz`, polling `maxAmplitude` every `120ms` for live waveform bars, saving to `cacheDir/recordings/rec_<ts>.m4a`.
- **Client-Side Non-Destructive Editing (`audioTrimmerEngine.ts`):**
  - `trimAudioBlob()` slices `[startSeconds, endSeconds]` with equal-power quarter-sine fade-in/fade-out (`40ms`), extracts 32 normalized peaks, and encodes 16-bit Linear PCM WAV.
  - `cutMiddleAudioBlob()` removes a middle mistake segment and stitches Part A + Part B with a `30ms` equal-power crossfade.

---

## 4. Cognitive & Spaced Repetition Engine (`frontend/src/services/learningEngine.ts`)

SMRITI separates passive exposure from active recall and tracks four complementary models:

1. **Anti-Cheat Verified Play Coverage (`VerifiedPlayTracker`):**
   - Divides track duration into `0.5s` buckets.
   - Accumulates coverage only when playback advances monotonically (`0 < delta <= 2.0s`); forward seeks (`handleSeek`) update `lastPositionSeconds` without awarding bucket coverage.
   - Awards `+1` verified play count (`recordCompletion`) **only** when playback reaches `currentTime >= duration - 0.5s` (or `isEnded`) **and** verified bucket coverage is `>= 95%` of total duration. Resets immediately upon completion to prevent double-counting.
2. **4-Tier Play Count Mastery Scale (`frontend/src/utils/playCountColor.ts`):**
   - **Tier 1 (`< 20` plays):** *Not Still Learned* (`#DC2626` Red)
   - **Tier 2 (`20–49` plays):** *Building Memory* (`#EA580C` Orange)
   - **Tier 3 (`50–70` plays):** *In Memory* (`#CA8A04` Yellow)
   - **Tier 4 (`> 70` plays):** *Learned by Heart* (`#166534` Dark Green)
3. **Vedic Memory Strength & Ebbinghaus Forgetting Decay (`calculateMemoryStrength`):**
   - Computes raw strength `min(100, round((count / 70) * 100))`, then applies exponential forgetting decay after a grace period (`2` days if `<20` plays, `5` days if `>=20` plays) using repetition-scaled half-life $\tau \in \{5, 12, 24, 45\}$ days:
     $$S(t) = \max\left(5, \text{round}\left(S_0 \cdot e^{-\frac{\Delta t - \text{grace}}{\tau}}\right)\right)$$
   - Maps tracks to Vedic stages: **नवीन (Fresh)**, **श्रवण (Śravaṇa, 1–5)**, **आवर्तन (Āvartana, 6–19)**, **मनन (Manana, 20+)**, **पुनरावर्तन (Needs Revision when `count >= 10` and `score < 70`)**, and **स्मृति सिद्धि (Permanent Mastery when `count >= 50` and `score >= 70`)**.
4. **SuperMemo SM-2 Active Recall (`calculateNextReview`):**
   - Ratings $q \in \{0=\text{Again}, 1=\text{Hard}, 2=\text{Good}, 3=\text{Easy}\}$.
   - Updates Ease Factor $EF' = \max(1.3, EF + (0.1 - (3 - q)(0.08 + (3 - q)\cdot 0.02)))$ and schedules `next_review_due` (`learning`, `review`, `mastered` at `interval_days >= 21`).
   - *(Note: `AssessmentModal.tsx` and `revisionItems` state exist in the codebase and are scheduled to be wired into the main navigation in Upgrade Phase 3.)*

---

## 5. Native JavaScript Bridge Contract (`window.SmritiBridge`)

### JS -> Android (`ISmritiBridgeNative`)

| Method | Signature | Current Implementation Status |
| :--- | :--- | :--- |
| `getDeviceInfo()` | `(): string` | Implemented (`isNative`, `appVersion: "1.0.0"`, `os: "Android"`, `sdkVersion`) |
| `getPlaybackState()` | `(): string` | Declared in TS interface (`bridge.ts`); **missing in `SmritiWebBridge.kt`** |
| `playAudio(audioJson)` | `(string): void` | Implemented (uses `file_url` or SoundHelix fallback; lacks `blob:`/Drive auth) |
| `pauseAudio()` / `resumeAudio()` | `(): void` | Implemented via `activePlayerInstance` |
| `seekAudio(positionMs)` | `(Long): void` | Implemented via `activePlayerInstance.seekTo()` |
| `setPlaybackSpeed(speed)` | `(Float): void` | Implemented via `PlaybackParameters(speed)` |
| `start/pause/resume/stopRecording()` | `(): void` | Implemented via `AudioRecorderHelper` |
| `downloadForOffline(audioJson)` | `(string): void` | Writes Room metadata only (`localFilePath = null`) |
| `removeOfflineDownload(audioId)` | `(string): void` | Deletes Room row (`audioDao.deleteAudio`) |
| `getStorageInformation()` | `(): string` | Implemented (`cachedAudioBytes`, `explicitDownloadsBytes`, `metadataDbBytes`) |
| `clearTemporaryCache()` | `(): void` | Clears WebView cache + `context.cacheDir` |
| `purgeAllLocalData()` | `(): void` | Clears ExoPlayer, WebView cache, Room tables, `cacheDir`, `filesDir` audio |
| `triggerHapticFeedback(pattern)` | `(string): void` | Implemented via `VibratorManager`/`Vibrator` (`light`, `medium`, `heavy`, `double`) |
| `getNetworkStatus()` / `getNetworkTransportType()` | `(): string` | Implemented via `ConnectivityManager.NetworkCapabilities` |
| `recordVerifiedFullPlay(id, dur, spd)` | `(String, Double, Float): void` | Inserts `PendingPlaybackEventEntity` + increments Room `playCount` |
| `exitApp()` / `shareText(title, text)` | `(): void` | Implemented (`Activity.finish()`, Android `ACTION_SEND` chooser) |

### Android -> JS (`window.onSmritiNativeEvent` & `window.onNativeNetworkChange`)
- `playbackPositionUpdated`: `{ positionSeconds, durationSeconds }` (polled every `300ms`).
- `playbackStateChanged`: `{ isPlaying, isEnded? }`.
- `recordingAmplitudeSample`: `{ amplitude }` (`0–100`, polled every `120ms`).
- `recordingCompleted`: `{ fileUri, filePath, fileSizeBytes }` (`https://appassets.androidplatform.net/cache/...`).
- `networkStatusChanged`: `{ isOnline, connectionType, isWifi, isCellular }` + `window.onNativeNetworkChange(transport)`.

---

## 6. Network-Aware Sync Policy (`NetworkService`)

`NetworkService` (`frontend/src/services/networkService.ts`) coordinates Wi-Fi Only protection:
- On Android, listens to `ConnectivityManager.NetworkCallback` (`wifi`, `cellular`, `offline`).
- On Web/PWA, reads `navigator.onLine` and `navigator.connection` (`type`, `saveData`). On desktop browsers where cellular detection is unavailable, online traffic is treated as `'wifi'` so sync is never falsely blocked.
- Automatically pauses in-flight Drive transfers (`googleDriveService.cancelActiveTransfers`) when transitioning to cellular while `wifiOnly` is enabled, offers a one-tap **Sync Anyway** (`enableMobileDataForSession()`), and auto-resumes sync upon reconnecting to Wi-Fi.
