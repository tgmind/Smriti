# SMRITI PLATFORM AUDIT REPORT

**Audit Date:** 2026-11-30  
**Repository:** `/home/thoughtful/Documents/antigravity/brave-mendeleev` (`main` @ `4b6ff92`)  
**Version:** `1.2.0` (`frontend/package.json` & `android/app/build.gradle.kts` `versionCode = 3`)  
**Scope:** End-to-end technical audit of Frontend (`frontend/`), Backend (`supabase/`), Native Android (`android/`), Google Drive Sync, Documentation (`docs/`), and CI/CD (`.github/workflows/`).

---

## 1. Executive Summary & Health Scorecard

SMRITI has a compelling product core—sovereign Google Drive audio storage (`drive.file` scope), anti-cheat verified listening coverage (`VerifiedPlayTracker`), client-side audio trimming/cutting (`audioTrimmerEngine.ts`), a 4-tier Vedic Memory Strength model, and an evocative "The Vedic Memory" onboarding identity (`AuthScreen.tsx`).

However, a deep code-level audit reveals **critical disconnects between documented architecture and actual implementation**, alongside **high-severity security, synchronization, audio-playback, and maintainability issues** that must be resolved in a major platform upgrade.

| Subsystem | Current State | Severity | Key Verified Findings |
| :--- | :--- | :---: | :--- |
| **Frontend Architecture** | 268 Vitest tests pass (49 files); single 1.35 MB JS bundle | High | `App.tsx` (2,648 lines), `LibraryTab.tsx` (3,242 lines), `googleDrive.ts` (2,673 lines) are monolithic; `HomeTab` & `AssessmentModal` are orphaned; state/storage key mismatches (`smriti_settings` vs `smriti_user_settings`, `smriti_play_count_*` vs `smriti_play_counts_`). |
| **UI / Theme Consistency** | Rich components, inconsistent visual identity | Medium | Three conflicting themes across files: `frontend/DESIGN.md` specifies Lovable Cream (`#f7f4ed` + `#1c1c1c` + Camera Plain); `index.css`/`LibraryTab`/`FullScreenPlayer` use Cold Slate (`#f8fafc` + `#0f172a` + Plus Jakarta Sans); `AuthScreen`/Guest Banner use Warm Vedic Parchment (`#FAF5EE` + `#241F3B` + `#D96B43`). |
| **Auth & Supabase Sync** | Schema deployed; client auth disconnected | **Critical** | `AuthScreen` authenticates only with Google Identity Services (GIS) for a 1-hour Drive access token—it **never** creates a Supabase Auth session. Thus `supabase.auth.getSession()` is `null`, `increment_audio_play_count` is never authenticated, and `audio_items`, `daily_statistics`, `revision_schedule`, and `playback_events` never sync to PostgreSQL. |
| **Database Security & RPCs** | RLS enabled on 15 tables; unsafe `anon` RPCs | **Critical** | `register_or_sync_student` and `check_user_status` are `SECURITY DEFINER` granted to `anon`, allowing unauthenticated `auth.users` creation, profile overwrites, and email/role/block enumeration. `daily_statistics` `UNIQUE (user_id, study_date, subject_id)` allows duplicate rows when `subject_id IS NULL`. |
| **Google Drive Sync** | Working CRUD/discovery, race-prone catalog | High | Hardcoded developer folder fallback (`DEFAULT_SMRITI_FOLDER_ID = '1hFil8zHpWljgGhhcfUWvBLjqxs49Yeyn'`); `fetchDriveData()` unconditionally writes `smriti_catalog.json` (last-writer-wins race across devices); `cancelActiveTransfers` writes `error` instead of `errorMessage`. |
| **Android Native Shell** | Media3 + Room v2 + Recorder compiled | **Critical** | ExoPlayer receives `blob:` URLs or falls back to a SoundHelix URL and lacks Google Drive Bearer auth; `downloadForOffline` writes Room metadata only (`localFilePath = null`); `PendingPlaybackEventEntity` is never synced (no `WorkManager` worker); `EncryptedSharedPreferences` is unused; WebView debugging, `MIXED_CONTENT_ALWAYS_ALLOW`, and `allowUniversalAccessFromFileURLs` are enabled; Android unit/UI tests reference deleted template classes. |
| **CI/CD & Packaging** | Keepalive & Cloudflare workflows active | High | `.github/workflows/release.yml` builds `frontend/dist` without copying it into `android/app/src/main/assets/dist/` (web & APK assets are already out of sync: `index-CAg1YcQ6.js` vs `index-BetBL0nI.js`) and releases an unsigned release APK. |

---

## 2. Verified Toolchain & Build Audit

| Component | Verified Version / Metric | Status | Notes |
| :--- | :--- | :---: | :--- |
| **Frontend Runtime** | React `19.0.0`, Vite `6.2.1` (built `6.4.6`), TypeScript `5.8.2`, Tailwind CSS `4.3.5` | Operational | `tsc -b && vite build` succeeds in `8.44s`, producing `dist/assets/index-CAg1YcQ6.js` (`1,352.60 kB`, gzip `365.04 kB`) — triggers Vite `>1000 kB` chunk warning due to zero dynamic imports/route splitting. |
| **Frontend Test Suite** | Vitest `5.1.0` | Passing | `49` test files, `268` tests passed in `12.05s`. Tests rely heavily on mocked Drive/DOM APIs; no live Supabase contract tests or hydration parity tests exist. |
| **Android Toolchain** | AGP `8.13.0`, Kotlin `2.0.21`, `compileSdk 36`, `targetSdk 36`, `minSdk 24`, Java `17` target (JDK 21), Media3 `1.4.1`, Room `2.6.1`, WebKit `1.12.0`, Work `2.9.1`, Security Crypto `1.1.0-alpha06` | Broken Tests / Asset Drift | `WorkManager` and `EncryptedSharedPreferences` dependencies are declared in `android/app/build.gradle.kts` but **never imported or used** in Kotlin source. `src/test/.../MainScreenViewModelTest.kt` and `src/androidTest/.../MainScreenTest.kt` still reference missing template symbols (`MainScreenViewModel`, `DataRepository`, `MainScreen`). |
| **Database** | Supabase PostgreSQL 15+ | Partially Active | 3 migrations in `supabase/migrations/`: `20261111000001_initial_smriti_schema.sql`, `20261118000001_track_play_counts.sql`, `20261119000001_add_user_blocking_and_roles.sql`. |

---

## 3. Detailed Findings by Layer

### 3.1 Frontend (`frontend/src/`)

1. **Monolithic Files & Tight Coupling:**
   - `App.tsx` (2,648 lines) combines auth gating, guest mode, network listeners, Drive sync orchestration, playback queue state, Android back-press handling, cache purging, and tab layout.
   - `LibraryTab.tsx` (3,242 lines) mixes subject CRUD, track CRUD, file upload modal, trimmer modal, multi-select long-press, search, sort, and two-level routing.
   - `googleDrive.ts` (2,673 lines) mixes OAuth token lifecycle, folder hierarchy healing, catalog JSON sync, XHR upload/download progress, quota parsing, and simulated transfers.
   - `FullScreenPlayer.tsx` (1,370 lines) mixes vinyl/wave stage, A-B loop modal, sleep timer, speed selector, and searchable multi-scope queue studio.
2. **Orphaned & Unwired Educational Features:**
   - `HomeTab.tsx` (1,100 lines) and `AssessmentModal.tsx` (321 lines) exist in `frontend/src/components/` and `WaveHeroVisualizer.tsx` (193 lines) exists, but none are imported or rendered in `App.tsx`.
   - `App.tsx` line 171 declares `const [revisionItems] = useState<RevisionItem[]>(...)` with **no state setter** and never loads or persists spaced-repetition reviews from Supabase (`recall_assessments` / `revision_schedule`).
   - `dailyStats` is updated only in client React state/localStorage (`recordCompletedPlayStats`) and never synced to Supabase `daily_statistics` or `playback_events`.
3. **State, Storage & Timing Bugs:**
   - **Settings key split:** `App.tsx` reads/writes `localStorage['smriti_settings']`, while `networkService.ts` reads/writes `localStorage['smriti_user_settings']`. `bridge.ts` reads `smriti_settings`.
   - **Cache purge miss:** `App.tsx` `handleClearCache` deletes `smriti_play_count_*` (singular), missing `playCountService.ts`'s `smriti_play_counts_<userId>` (plural).
   - **Non-reactive memoization:** `computedSyncState` `useMemo` (`App.tsx` lines 1441–1449) invokes `networkService.isOnline()`, `isCellular()`, `isWifi()` directly without subscribing to `networkService` state changes, causing stale UI status.
   - **Listener churn & timer reset:** `bridge.subscribe` in `App.tsx` includes `audioItems` in its dependency array (re-subscribing on every play-count or metadata update); cyclic sync `useEffect` includes `isSyncingDrive` (resetting the 5-minute interval on every sync).
   - **Hardcoded listening increment:** `App.tsx` line 632 increments `currentSessionListeningSeconds.current += 0.25` per `playbackPositionUpdated` event regardless of actual elapsed time (Android emits every `300ms`, web emits on browser-dependent `timeupdate`).
   - **Blob URL memory leak:** `bridge.ts` calls `URL.createObjectURL(blob)` on playback without revoking previous object URLs.
4. **Theme & Design System Fragmentation:**
   - `frontend/DESIGN.md` describes a Lovable-inspired cream parchment (`#f7f4ed`) + Camera Plain Variable system.
   - `index.css`, `index.html`, `LibraryTab.tsx`, `DownloadsTab.tsx`, `ProgressTab.tsx`, `ProfileTab.tsx`, `FullScreenPlayer.tsx`, `MiniPlayer.tsx`, and `Navigation.tsx` implement cold Slate (`#f8fafc` / `#0f172a`) + Plus Jakarta Sans + Tailwind v4, while `LibraryTab.tsx` uses a rose-pink Subject Folders container (`from-rose-100/95 via-pink-100/85 to-fuchsia-100/80`).
   - `AuthScreen.tsx` and the Guest Mode Banner in `App.tsx` implement the signature **"The Vedic Memory"** Warm Parchment palette (`#FAF5EE`, `#FDF9F2`, `#EFE5D7`, `#DFCEB5`, `#1C1613`, `#241F3B`, `#D96B43`, `#C59B27`, `#1B6E4A`).

### 3.2 Backend & Database (`supabase/`)

1. **Broken Client-to-Supabase Authentication Bridge:**
   - Users sign in via Google Identity Services (`google.accounts.oauth2.initTokenClient`), which returns an OAuth **access token** (no OIDC ID token, no Supabase session).
   - Consequently, `supabase.auth.getSession()` always returns `null`. RLS policies (`auth.uid() = user_id`) block all direct client table access, and `increment_audio_play_count` aborts early on the client because `sessionData?.session?.user` is missing.
2. **Critical Security Vulnerabilities in Migration `20261119000001`:**
   - `register_or_sync_student(p_email, p_display_name, p_avatar_url)` is `SECURITY DEFINER` (`SET search_path = public, auth`) and granted to `anon` and `authenticated`. Any unauthenticated caller with the public `sb_publishable_` key can insert rows directly into `auth.users` (without `auth.identities`), overwrite `display_name`/`avatar_url` for any existing user email, and enumerate `is_blocked`, `role`, and registration status.
   - `check_user_status(p_email)` is `SECURITY DEFINER` granted to `anon`, exposing account existence, `role`, `is_blocked`, and `blocked_reason` for any arbitrary email address.
3. **Schema & Integrity Defects:**
   - `daily_statistics` has `unique (user_id, study_date, subject_id)`. In standard PostgreSQL `UNIQUE` constraints (without `NULLS NOT DISTINCT`), multiple rows with `subject_id IS NULL` do **not** trigger `ON CONFLICT (user_id, study_date, subject_id)`, causing duplicate daily stat rows for uncategorized tracks.
   - `record_playback_event_atomic` exists in `20261111000001` (`security invoker`), while `increment_audio_play_count` in `20261118000001` (`security definer`) separately increments `audio_items.play_count` without touching `audio_statistics`, `daily_statistics`, or `playback_events`.
   - `register_or_sync_student` and `handle_new_user` are out of sync for default subjects (`Physics/Chemistry/Biology/Mathematics` in SQL trigger vs `General` in frontend `DEFAULT_SUBJECTS`).
   - Workspace root contains a Google OAuth client secret JSON file (`client_secret_964954219665-...json`, ignored by `.gitignore`, but present on disk in workspace).

### 3.3 Google Drive Layer (`frontend/src/services/googleDrive.ts`)

1. **Hardcoded Developer Folder Fallback:** `DEFAULT_SMRITI_FOLDER_ID = '1hFil8zHpWljgGhhcfUWvBLjqxs49Yeyn'` is checked before querying the authenticated user's own `My Drive/Smriti` folder.
2. **Last-Writer-Wins Catalog Overwrite:** `fetchDriveData()` calls `saveCatalog()` on line 2514 at the end of every read/sync, risking data loss when two devices sync concurrently.
3. **1-Hour GIS Token Cliff:** Implicit GIS tokens expire after ~3600s and `refreshAccessTokenSilent()` (`prompt: ''`) fails in Android WebView or browsers blocking third-party cookies, leaving Drive transfers stalled until manual re-auth.
4. **Type Bug:** `cancelActiveTransfers()` (line 121) sets `error: reason` instead of `errorMessage: reason` on `DriveTransferItem`.
5. **No Offline Mutation Outbox:** Renames, deletes, moves, or uploads attempted while offline or interrupted on cellular are not persisted in a durable retry queue across app restarts.

### 3.4 Native Android Container (`android/`)

1. **Audio Playback Breakage:** `SmritiWebBridge.playAudio()` passes `file_url` to `ExoPlayer` (defaulting to `https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3` if missing). `ExoPlayer` cannot resolve WebView `blob:` URLs from recordings/IndexedDB, and cannot authenticate `https://www.googleapis.com/drive/v3/files/...?alt=media` requests without an OAuth `Authorization: Bearer` header or local cached file path.
2. **Stubbed Offline Sync & Storage:**
   - `downloadForOffline()` inserts metadata into Room (`CachedAudioEntity`) with `localFilePath = null` and never downloads audio bytes to `filesDir`.
   - `recordVerifiedFullPlay()` inserts into `PendingPlaybackEventEntity`, but **no `WorkManager` worker or bridge method ever reads or flushes `pending_playback_events`**.
   - `SmritiWebBridge.getStorageInformation()` returns `pendingSyncCount = 0` and `googleDriveUsedBytes = 0L` hardcoded.
   - `SmritiWebBridge` lacks `setABLoop` and `getOfflineDownloads` (both previously listed in docs).
3. **Recorder DSP:** `AudioRecorderHelper` uses `MediaRecorder.AudioSource.VOICE_RECOGNITION` and logs `NoiseSuppressor.isAvailable()`, but never attaches `NoiseSuppressor` (which requires `AudioRecord` audio session IDs).
4. **Security & Lifecycle Risks:**
   - `MainActivity.kt` unconditionally calls `WebView.setWebContentsDebuggingEnabled(true)`, sets `mixedContentMode = MIXED_CONTENT_ALWAYS_ALLOW`, `allowFileAccessFromFileURLs = true`, `allowUniversalAccessFromFileURLs = true`, and has no `onRenderProcessGone()` recovery.
   - `SmritiWebBridge.sendEventToJs()` only escapes `'` (`replace("'", "\\'")`), risking broken JS or injection on backslashes/newlines.
   - `AndroidManifest.xml` sets `android:allowBackup="true"` with template backup XML rules.
   - `MainActivity.kt` sets WebView background `#f8fafc`, mismatching the Warm Parchment onboarding screen (`#FAF5EE`).

### 3.5 CI/CD & Distribution (`.github/workflows/`)

1. **`release.yml` Asset & Signing Gap:** Builds `frontend/dist` and then builds Android APKs without copying `frontend/dist` into `android/app/src/main/assets/dist/`, causing APKs to bundle stale web assets. Also publishes `app-release-unsigned.apk` rather than a signed release APK.
2. **`deploy-cloudflare.yml`:** Guards deployment with `${{ env.CLOUDFLARE_API_TOKEN != '' ... }}`; runs unit tests and builds before deploying `frontend/dist`.
3. **`keepalive.yml`:** Runs every 2 days (`0 6 */2 * *`), pings PostgREST `subjects`, `check_user_status` RPC, and `/auth/v1/health`, and fails loudly on HTTP 540 / NXDOMAIN. (Note: if `check_user_status` is restricted from `anon` during security hardening, `keepalive.yml` should ping a dedicated minimal public health view/RPC instead.)

### 3.6 Deep Frontend UI/UX & Monetization Audit

A line-by-line UI inspection across `frontend/src/components/` and `frontend/src/index.css` identified four systemic visual and UX barriers preventing SMRITI from achieving a calm, premium, market-ready standard:

1. **Pervasive Glassmorphism & Translucent Layering (22+ occurrences):**
   - `index.css` defines `.glass-dock` and `.glass-card` with `backdrop-filter: blur(...)`.
   - `backdrop-blur-*` and translucent `bg-white/90–95` or `bg-slate-950/75` appear across `Navigation.tsx:36`, `MiniPlayer.tsx:99,236`, `FullScreenPlayer.tsx:537,1118`, `LibraryTab.tsx` (7 modal/menu backdrops), `BackgroundSyncBanner.tsx:43`, `ToastContainer.tsx:170`, `SyncStatusToast.tsx:72`, `SyncModePill.tsx:174`, `AssessmentModal.tsx:39,100`, `DownloadsTab.tsx:487`, `ProfileTab.tsx:456`, `WaveHeroVisualizer.tsx:29,47,60`, `badge.tsx:17`, `carousel.tsx:191,221`, and `dropdown-menu.tsx:35`.
   - **Impact:** Creates muddy, washed-out layering, incurs unnecessary GPU blur overhead on mid/low-end Android WebViews, and clashes with SMRITI's warm editorial parchment identity.
2. **Widespread Text Clipping & Overflow Truncation (70+ occurrences):**
   - `LibraryTab.tsx` alone uses `truncate` / `line-clamp` **28 times**: track titles (`line 2500`) truncate after ~1 line, metadata strips (`line 2502`) use `whitespace-nowrap overflow-hidden` which slices off `"Offline"`/`"Cloud"` badges on `360px` viewports, and Subject Detail `h1` (`line 2117`) truncates instead of wrapping cleanly.
   - `FullScreenPlayer.tsx` uses `truncate` / `line-clamp` **16 times**, including `max-w-[210px]` on the top subject header (`line 310`), `truncate` on metadata (`line 880`), and `truncate` on queue subject labels (`lines 743, 814`).
   - `MiniPlayer.tsx:120,137`, `GoogleDriveStorage.tsx` (8 occurrences), `DownloadsTab.tsx` (6), `RecordTab.tsx` (6), and `HomeTab.tsx` (6) similarly clip titles, subject labels, and emails.
3. **Cheap Gamification, Clutter & Under-Leveraged Play Count Hierarchy:**
   - **Oversized Faux-Vinyl Play-Count Dial (`FullScreenPlayer.tsx:371–528`):** Renders a `size-60 sm:size-68` concentric clock-tick vinyl ring showcasing a giant `text-6xl` `PLAY COUNT` readout, pulsing status dot, and milestone dots (`20, 50, 70`) over `OrganicSoundwave` (`animate-disc-pulse`). While Play Count is SMRITI's core learning signal, wrapping it inside a giant cartoon vinyl disc steals the player's natural cover-space ad stage and feels skeumorphic rather than modern and strategic.
   - **Emoji Controls (`AssessmentModal.tsx:196,206,216`):** Uses `⚡ Confident`, `🤔 Vague`, `🤷 Forgot`.
   - **Distracting Low-Value Motion (`30+` occurrences):** `animate-ping` dots (`SyncModePill`, `ProfileTab`, `RecordTab`, `HomeTab`, `LineArtAudioVisualizer`), `animate-bounce` upload/download icons (`DownloadsTab.tsx:320,322`, `HomeTab.tsx:806,808`), and `animate-pulse` badges (`ProgressTab.tsx:125`, `FullScreenPlayer.tsx:521,1065,1088`). (Notice: purposeful domain craft like subtle `SacredMandala` geometry and live `OrganicSoundwave` playback bars should be refined and kept — not replaced with a sterile/plain UI.)
   - **Clashing Decorative & Gradient Elements:** Loud rose-pink Subject Folders container (`LibraryTab.tsx:2805`), rainbow gradient progress bar (`BackgroundSyncBanner.tsx:139`), sunset gradient Play button (`Navigation.tsx:80`), scattered `✦`/`✤` unicode stars (`AuthScreen.tsx`, Guest Banner), and redundant/unused visualizers (`LineArtAudioVisualizer.tsx`, `WaveHeroVisualizer.tsx`, `BlueWaveDesign.tsx`).
4. **Zero Ad / Monetization Architecture:**
   - No `<AdSlot />` abstraction, no AdSense / AdMob bridge hooks, no offline ad-collapse handling, and the `FullScreenPlayer` center stage is occupied by the faux-vinyl play-count dial rather than a clean, policy-compliant cover-space ad container.

---

## 4. Next Steps & Resolution Status

All architectural, security, synchronization, UI consistency, audio engineering, cache monitoring, and Android engine gaps identified in this audit have been resolved in the codebase (`frontend/`, `supabase/`, `android/`)—with manual cloud provisioning (Supabase migration push / Edge Functions / OAuth redirect config) and final APK assembly intentionally left for operator execution per [`docs/MANUAL_SETUP_REQUIREMENTS.md`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/docs/MANUAL_SETUP_REQUIREMENTS.md).
