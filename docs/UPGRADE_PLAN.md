# SMRITI MAJOR UPGRADE & IMPROVEMENT PLAN

**Version Target:** SMRITI `2.0.0`  
**Core Mandate:** Make SMRITI **beautiful, reliable, and robust** across Frontend, Backend, Google Drive Sync, and Native Android — **preserving and elevating Smriti's Warm Vedic Memory theme** to best-in-market quality, while drawing architectural inspiration (without copying any code) from proven production reliability patterns observed in offline-first/realtime study systems.

---

## 1. Design Philosophy: Elevated Warm Vedic Parchment (Crafted Depth, Zero Glassmorphism, Hero Play Count)

### 1.1 Resolving Theme Fragmentation Without Making the App Sterile or Boring
Currently, SMRITI splits across three visual languages (`#f7f4ed` in `DESIGN.md`, cold `#f8fafc` Slate in the main tabs/players, and `#FAF5EE` Warm Vedic Parchment in `AuthScreen.tsx`), uses GPU-heavy glassmorphism (`22+` `backdrop-blur-*` usages), clips titles (`70+` `truncate` rules), and mixes tacky/cluttered effects (`animate-ping`/`animate-bounce`, emojis, clashing rose/rainbow gradients, oversized faux-vinyl dial).

**Upgrade Decision:** Standardize on an **editorial, tactile, elevated "Warm Vedic Parchment & Midnight Indigo"** design system (with **"Dark Sanctum"** night-study mode) that feels **rich, meditative, and alive — never plain or sterile**. Instead of glassmorphism blur or arcade clutter, visual richness comes from:
- **Crafted Material Depth:** Subtle warm tonal elevation (`#FFFDF9` over `#FAF5EE` with hairline `#E8DBC8` borders and crisp resting shadows), smooth `cubic-bezier(0.22, 1, 0.36, 1)` spring transitions, sliding tab pills, and live subtle `OrganicSoundwave` animation on the currently playing item.
- **Strategic Play Count Architecture:** Because **Play Count & spaced repetition** are the heart of SMRITI, Play Count stays front-and-center as a refined, signature architectural instrument (precision `JetBrains Mono` counter + segmented Vedic Mastery progress bar + celebratory gold-terracotta shimmer tick on verified completion), rather than being hidden away or stuck inside a cartoonish vinyl sticker.

| Token Role | Warm Parchment (Daylight — Default) | Dark Sanctum (Night Study Mode) | Semantic Meaning |
| :--- | :--- | :--- | :--- |
| **Canvas** | `#FAF5EE` | `#121016` | Warm paper / deep obsidian inkwell |
| **Elevated Surface** | `#FFFDF9` | `#1A1722` | Solid matte cards, player stage, bottom nav (NO `backdrop-blur`) |
| **Subtle Surface** | `#F4ECE0` | `#231F2E` | Inputs, nested groups, segmented tracks |
| **Hairline Border** | `#E8DBC8` | `#2E283B` | Crisp `1px` containment |
| **Primary Ink** | `#1C1613` | `#FAF5EE` | Espresso charcoal / warm ivory |
| **Secondary Ink** | `#6B5E55` | `#AEA398` | Muted stone metadata & captions |
| **Brand Primary CTA** | `#241F3B` (Midnight Indigo) | `#EFE5D7` | Primary actions, Hero Play, active nav pill |
| **Vedic Accent** | `#D96B43` (Terracotta) & `#B5891E` (Gold) | `#E5855E` & `#EAB308` | Active playback highlight, A-B loop brackets, bookmarks |
| **Mastery 4-Tier Scale** | `0–3` Amber-Clay `#C85A32` · `4–7` Terracotta `#D96B43` · `8–14` Gold `#B5891E` · `15+` Emerald `#1B6E4A` | High-contrast legible variants | Strategic Play Count & Retention progression meters |

### 1.2 Detailed Step-by-Step UI, Audio Player & Monetization Implementation Blueprint (Phase 3)

#### Step 3.1: Design Token & CSS Foundation (`frontend/index.html`, `frontend/src/index.css`, `MainActivity.kt`)
1. Pre-bundle `Plus Jakarta Sans`, `Newsreader`, and `JetBrains Mono` into `frontend/public/fonts/` with `@font-face` declarations for 100% offline Android APK parity.
2. Replace `#f8fafc` Slate tokens in `index.html`, `index.css`, and `MainActivity.kt` (`setBackgroundColor`) with `--smriti-canvas: #FAF5EE` (and `.theme-dark-sanctum` variables `#121016`), plus crisp spring easing curves (`--ease-smriti: cubic-bezier(0.22, 1, 0.36, 1)`), subtle tactile press feedback, and a refined **milestone increment shimmer** keyframe for verified Play Count updates.
3. Delete `.glass-dock`, `.glass-card`, and `vinyl-grooves` from `index.css`; remove all `backdrop-blur-*` classes across all components (`Navigation.tsx`, `MiniPlayer.tsx`, `FullScreenPlayer.tsx`, `LibraryTab.tsx`, `BackgroundSyncBanner.tsx`, `ToastContainer.tsx`, `SyncStatusToast.tsx`, `SyncModePill.tsx`, `AssessmentModal.tsx`, `DownloadsTab.tsx`, `ProfileTab.tsx`, `ui/badge.tsx`, `ui/carousel.tsx`, `ui/dropdown-menu.tsx`). Replace modal overlays with flat `bg-[#1C1613]/48` scrims.
4. Retire broken/clashing decorative components (`WaveHeroVisualizer.tsx`, `LineArtAudioVisualizer.tsx`, `BlueWaveDesign.tsx`), while **retaining and refining** SMRITI's bespoke `SacredMandala.tsx` (used cleanly in offline Focus Sanctuary / subtle background watermarks) and `OrganicSoundwave.tsx` (smooth subtle active-playback indicator).

#### Step 3.2: Eliminate All Text Clipping Across Every Screen
1. **Track Rows (`LibraryTab.tsx` / `TrackRow.tsx` & `FullScreenPlayer.tsx` Queue):** Remove single-line `truncate` on `h4` lesson titles — allow clean 2-line wrap (`line-clamp-2` or natural multi-line wrap with `leading-snug`). Replace `whitespace-nowrap overflow-hidden` on metadata rows (`LibraryTab.tsx:2502`) with `flex flex-wrap items-center gap-x-2 gap-y-1` so duration, size, listen count, and `Offline`/`Cloud` badges never clip on `360px` screens.
2. **Headers & Folder Cards (`LibraryTab.tsx`, `FullScreenPlayer.tsx`):** Remove `max-w-[210px]` and `truncate` on Subject Detail `h1` (`LibraryTab.tsx:2117`), `FullScreenPlayer.tsx:310` header, and folder card titles (`LibraryTab.tsx:2868`) so multi-word subject names wrap gracefully.
3. **MiniPlayer (`MiniPlayer.tsx`):** Give track title full available width (`flex-1 min-w-0`), paired with compact Play Count badge + `OrganicSoundwave` bars and `Play/Pause` + `Expand/Close` so titles remain legible without cramping.

#### Step 3.3: Strip Cheap Clutter — Elevate Craft Motion & Strategic Play Count Design
1. **Remove Only Cheap/Noisy Effects (Preserve Tactile Visual Polish):**
   - Strip erratic `animate-ping`, `animate-bounce`, and generic decorative `animate-pulse` from `SyncModePill`, `ProfileTab`, `ProgressTab`, `DownloadsTab`, `HomeTab`, `RecordTab`, `BackgroundSyncBanner`, and `FullScreenPlayer`.
   - **Keep crafted, purposeful motion:** Smooth `200–320ms` spring transitions on tab pills/cards, responsive active-press micro-scales (`active:scale-[0.98]`), live SVG `OrganicSoundwave` bars while audio plays, rotating `SacredMandala` geometry (low opacity `4–8%`) in focus/empty views, and a **subtle Terracotta-Gold shimmer sweep + odometer number roll** when a verified listen increments Play Count.
2. **Replace Emojis & Scattered Unicode Glyphs:**
   - Replace emoji rating buttons (`⚡`, `🤔`, `🤷`) in `AssessmentModal.tsx` (`lines 196,206,216`) with bespoke minimal line-art SVG / Lucide icons + tactile tinted pills.
   - Replace scattered `✦`/`✤` glyphs in `AuthScreen.tsx` and the Guest Banner (`App.tsx`) with fine geometric border hairlines and subtle mandala corner motifs.
3. **Unify Clashing Gradients Into Warm Editorial Depth:**
   - Replace the loud rose-pink Subject Folders container (`LibraryTab.tsx:2805`), rainbow progress bar (`BackgroundSyncBanner.tsx:139`), and sunset gradient Play button (`Navigation.tsx:80`) with layered warm parchment surfaces (`#FFFDF9` / `#FDF9F2`), subtle inner rules, and deep Midnight Indigo (`#241F3B`) + Terracotta (`#D96B43`) accents.
4. **Strategic Play Count Architecture Across All Screens (Core Feature Design):**
   - **Track Cards (`TrackRow.tsx` / `LibraryTab.tsx` & `HomeTab.tsx`):** Give Play Count dedicated visual hierarchy — a crisp **Play Count Telemetry Anchor** (e.g., bold `JetBrains Mono` `tabular-nums` counter `14×`, named Vedic Mastery tier chip `Śravaṇa` / `Manana` / `Nididhyāsana` / `Siddha`, and a `3px` stage-colored baseline micro-bar showing progress toward the next mastery threshold, e.g. `14 / 15`).
   - **Folder / Subject Cards:** Display aggregate **Subject Total Listens** & **Mastered %** bar clearly alongside track count so daily progress is immediately tangible.
   - **Hero Play Count Telemetry Module (`FullScreenPlayer.tsx`):** Rather than burying Play Count in tiny text or keeping the oversized cartoon vinyl sticker, anchor a sleek **Architectural Play Count & Milestone Strip** inside the player directly below the `player_cover` ad slot (paired seamlessly with track identity): displaying large crisp `PLAY COUNT` (`tabular-nums`), current retention stage badge, subtle segmented milestone progress (`Next goal: 15 plays`), and verified live-listen credit fill (`0% -> 80%` threshold glow) so the student watches each listen count toward mastery in real time.

#### Step 3.4: Industry-Best Studio Audio Player + Cover-Space Ad Slot (`FullScreenPlayer.tsx` & `MiniPlayer.tsx`)
1. **Studio Header (`56px`):** `44×44px` solid matte `ChevronDown` button · Wrapping Subject Name + `Track X of Y` label · `44×44px` Offline Download & Tools buttons.
2. **Center Cover-Art Stage -> Dedicated Ad Container (`<AdSlot placement="player_cover" />`):**
   - Reserve the centered **`max-w-[336px] w-full min-h-[220px] sm:min-h-[250px]`** matte cover stage (`bg-[#FFFDF9]`, `border-[#E8DBC8]`, `rounded-2xl`) exclusively for monetization when online.
   - **Online / Monetized State:** Displays a Google AdSense (`300×250` Web/PWA) or AdMob Native/MREC (Android APK) unit with a discreet `10px` `"Sponsored"` label and `>=16px` safety clearance from player controls.
   - **Offline / Rewarded Focus Pass Fallback:** Seamlessly transforms that exact `300×250` stage into SMRITI's **Sacred Mandala & Hero Play Count Sanctuary** — rendering an understated animated `SacredMandala`, large `PLAY COUNT` odometer readout, retention stage, and active timestamp bookmarks (so the player stays visually rich and never looks empty offline).
3. **Strategic Play Count + Track Identity Strip (Directly Under Cover Stage):**
   - Left/Main: Wrap-safe 2-line track title (`text-[20px] font-bold leading-snug`) + subject chip + speed/duration readout.
   - Right/Anchor: High-craft **Play Count Instrument Pill** (oversized `JetBrains Mono` count, Vedic stage dot + label, hairline progress bar toward next tier, subtle shimmer on increment) + `44×44px` Favorite toggle.
4. **Precision Scrubber & Clickable Bookmarks:** Tactile `4px` progress well (`#241F3B` fill) showing live verified-listen threshold marker, A-B Loop brackets in `#D96B43`, interactive bookmark pins from `audio.bookmarks`, and `tabular-nums` timestamps.
5. **Ergonomic Transport & Secondary Tool Strip:**
   - 5 balanced controls: `Repeat` · `-10s / Prev` · **Crisp Tactile `#241F3B` `64px` Play/Pause** with active Terracotta halo ring · `+30s / Next` · `Queue`.
   - Clean tool bar below: `1.0× Speed` · `A⇄B Loop` · `Sleep Timer` · `Recall Check` (triggers `AssessmentModal`).
6. **Upgraded `MiniPlayer.tsx` & `Navigation.tsx`:** Solid matte capsule (`#FFFDF9`, `1px solid #E8DBC8`), top `2px` hairline progress bar, live miniature `OrganicSoundwave`, inline Play Count pill (`14×`), legible track title, `44px` touch targets, sliding active navigation pill, and zero backdrop-blur.

#### Step 3.5: Cross-Platform Ad Monetization Architecture (`AdSlot` + `adService` + Android AdMob)
1. **Create `frontend/src/services/adService.ts` & `frontend/src/components/ads/AdSlot.tsx`:**
   - Centralizes ad configuration (`VITE_ADSENSE_CLIENT`, per-slot `VITE_ADSENSE_SLOT_*`, AdMob unit IDs, `isAdFreeFocusPassActive()`), `navigator.onLine` gating, and GDPR/consent readiness.
   - **4 Policy-Compliant Placements:**
     1. `player_cover` (`FullScreenPlayer` cover-art stage — `300×250` / Native Card).
     2. `library_banner` (`LibraryTab` inline between Subject Folders and Recent Notes — `320×50` adaptive, collapses to `0px` offline).
     3. `progress_footer` (`ProgressTab` & `DownloadsTab` bottom banner above nav clearance — `320×50` adaptive, collapses offline).
     4. `rewarded_focus_pass` (`ProfileTab` opt-in Rewarded Ad button — grants e.g. 24-hour ad-free study mode or batch export bonus; **never** interrupts listening or recording).
2. **Web / PWA AdSense Integration:** Injects AdSense script lazily only when online and `VITE_ADSENSE_CLIENT` is configured; cleans up slots cleanly on unmount/navigation.
3. **Native Android AdMob Bridge (`SmritiWebBridge.kt` + `AdMobManager.kt`):**
   - Integrate `com.google.android.gms:play-services-ads` in `android/app/build.gradle.kts` (`APPLICATION_ID` meta-data in `AndroidManifest.xml`).
   - Add bridge methods `showBannerAd(placement, rectJson)` / `hideBannerAd(placement)` / `showRewardedAd(callbackId)` so native Android renders genuine high-fill **AdMob Medium Rectangle (`300×250` in `player_cover`)** and **Adaptive Banners** aligned to `<AdSlot />` bounds (with scroll/modal auto-hide so ads never overlap dialogs or bottom nav).
   - **Strict Ad-Free Zones:** Zero ads in `RecordTab`, `AuthScreen`, or modal sheets.

#### Step 3.6: Re-Wire `HomeTab` ("Today"), `AssessmentModal`, Skeletons & Code Splitting
1. Connect `HomeTab` (redesigned as calm **"Today" / Quick Revision** view with daily listening goal bar, due SM-2 cards, and decaying tracks) and `AssessmentModal` (emoji-free, solid Warm Parchment modal wired to `revision_schedule`).
2. Add structural-parity Warm Parchment shimmer skeletons during initial Drive/Supabase hydration and truthful sync badges (`Live Sync`, `Syncing…`, `Queued (N)`, `Paused (Mobile Data)`, `Offline`).
3. Lazy-load `FullScreenPlayer`, `AudioTrimmer`, `GoogleDriveStorage`, `ProgressTab`, and `RecordTab` to cut initial JS bundle from `1,352 kB` to `<350 kB`.

---

## 2. Frontend Architecture & Reliability Upgrade Plan

Inspired by deterministic state, monotonic ordering, and self-healing queue patterns (re-engineered cleanly for SMRITI's audio learning domain):

### 2.1 Decompose Monoliths into Focused Domain Stores & Hooks
Break `App.tsx` (2,648 lines), `LibraryTab.tsx` (3,242 lines), and `googleDrive.ts` (2,673 lines) into clean, single-responsibility modules:
- `src/state/useAuthStore.ts` — Unified Google OAuth + Supabase Auth session + Account-scoped cache isolation.
- `src/state/useLibraryStore.ts` — Subjects, collections, audio items, optimistic mutations, undo/redo safety.
- `src/state/usePlaybackStore.ts` — Queue, repeat modes, A-B loop, sleep timer, synced refs (`playbackStateRef`, `queueRef`) to eliminate stale-closure bugs.
- `src/state/useSyncStore.ts` — Reactive network state, Drive sync state machine, durable outbox count, `computedSyncState` derived strictly from reactive subscriptions (fixing the non-reactive `networkService` bug).
- `src/services/drive/` — Split `googleDrive.ts` into `driveAuth.ts`, `driveFolders.ts`, `driveTransfers.ts`, and `driveCatalog.ts`.
- `src/components/library/` — Split `LibraryTab.tsx` into `SubjectGrid.tsx`, `SubjectDetailView.tsx`, `TrackRow.tsx`, `FolderActionModals.tsx`, `UploadAudioModal.tsx`, `LibraryHeader.tsx`.

### 2.2 Durable Offline Mutation Outbox & Sync Mutex
- Create `src/services/syncOutbox.ts` backed by IndexedDB (`smriti_outbox` store):
  - Enqueues offline mutations (`PLAYBACK_EVENT`, `INCREMENT_PLAY_COUNT`, `RENAME_ITEM`, `MOVE_ITEM`, `DELETE_ITEM`, `UPSERT_REVISION`, `UPLOAD_AUDIO`) with client-generated idempotent UUIDs and `expected_user_id`.
  - Runs behind an **in-process async mutex** (`isFlushing`) with exponential backoff, deduplicating contradictory updates (e.g., rename followed by delete collapses to delete) and dead-lettering items after 10 permanent failures so one bad record never wedges the queue.
  - Automatically drains on `online`, `visibilitychange`, Wi-Fi restoration, and post-auth login.

### 2.3 Account-Scoped Cache Isolation & Cross-Account Bleed Prevention
- Prefix or tag **every** `localStorage` and IndexedDB record with `userId` (`guest` vs `<supabase_user_uuid>`).
- Unify `smriti_settings` and `smriti_user_settings` into a single canonical key `smriti_settings_<userId>` with schema version migration.
- Fix `handleClearCache` to purge `playCountService` keys (`smriti_play_counts_<userId>`) and revoke all active `URL.createObjectURL` handles via a centralized `BlobUrlRegistry`.

### 2.4 Accurate Monotonic Listening Time & Anti-Cheat Hardening
- Replace the hardcoded `+= 0.25` tick assumption in `App.tsx` with **wall-clock / `performance.now()` monotonic delta tracking** bounded by `[0, 2.0s]` per tick and adjusted properly for playback speed or actual audio-time coverage.
- Track active listening sessions cleanly across WebView backgrounding, browser tab suspension, and device sleep (`visibilitychange` / `pageshow` wake reconciliation).
- Add a React `ErrorBoundary` around the app shell and around heavy sub-views (`FullScreenPlayer`, `RecordTab`, `ProgressTab`) with one-tap "Recover Safely" without losing local recordings or outbox events.

---

## 3. Backend, Long-Lived Auth & Database Upgrade Plan (`supabase/`)

### 3.1 Unified Long-Lived Authentication & Drive Token Architecture (App + Web + PWA)
**Root Cause:** Currently, Google GIS implicit token-only auth (`initTokenClient`) issues a 1-hour `access_token` without a `refresh_token` and never creates a Supabase Auth JWT session. That breaks PostgreSQL RLS/sync and causes 401 failures after 1 hour whenever third-party cookies/WebView silent refresh fail.

**Unified Target Architecture ($0.00 Free Tier across Web, Installed PWA & Android APK):**
1. **Single Identity + Offline Consent Flow:**
   - **Web & Installed PWA:** Sign in via **Supabase Auth Google OAuth (PKCE)** requesting `https://www.googleapis.com/auth/drive.file` with `access_type: 'offline'` and `prompt: 'consent'` (only on initial link/re-auth), giving both a long-lived **Supabase session** (auto-refreshed for months via Supabase's own `refresh_token`) AND Google's `provider_refresh_token`.
   - **Native Android APK:** Sign in via **Android Credential Manager / Google `AuthorizationClient`** (using an **Android OAuth Client ID** bound to `com.smriti.app` + signing SHA-1, requiring no `client_secret`) -> `supabase.auth.signInWithIdToken` for the Supabase JWT + one-time `serverAuthCode` exchanged for a Google `refresh_token`.
   - **Google Cloud Console Requirement:** Publish OAuth Consent Screen to **`In Production`** (the narrow `drive.file` scope is non-sensitive/recommended, avoiding paid CASA audits) so Google refresh tokens do **not** expire in 7 days (`Testing` mode limit) and remain valid for months.
2. **Encrypted Server-Side Token Vault (`private.user_drive_tokens`) + Supabase Edge Functions (500k invocations/mo Free):**
   - `private.user_drive_tokens` (`user_id uuid PK`, `encrypted_refresh_token text`, `token_iv text`, `updated_at timestamptz`) with `REVOKE ALL` from `PUBLIC, anon, authenticated` — readable/writable **only** by `service_role` inside Edge Functions.
   - **`drive-token-store` Edge Function:** Authenticates caller via Supabase JWT (`auth.uid()`), exchanges `serverAuthCode` (Android) or accepts initial `provider_refresh_token` (Web/PWA), encrypts the refresh token with **AES-256-GCM** (`DRIVE_TOKEN_ENCRYPTION_KEY` secret), and stores it in `private.user_drive_tokens`.
   - **`drive-token-refresh` Edge Function:** Authenticates caller via Supabase JWT, decrypts the stored `refresh_token`, calls `https://oauth2.googleapis.com/token` using `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (Supabase Secrets), persists any rotated `refresh_token`, and returns a fresh 1-hour `access_token` silently across **Web, PWA, and Android** — with **zero reliance on third-party cookies**.
   - **`drive-token-revoke` Edge Function:** On explicit disconnect, revokes Google's token (`oauth2.googleapis.com/revoke`), deletes the row from `private.user_drive_tokens`, and signs out of Supabase Auth.
   - **Dead-Token Handling (`invalid_grant`):** If a user revokes SMRITI externally in Google Account Permissions, `drive-token-refresh` deletes the stale row and returns `401 { code: 'DRIVE_REAUTH_REQUIRED' }`, surfacing a non-destructive reconnect prompt while keeping local offline files playable.
3. **Offline Continuity & Native Keystore Mirror:**
   - When the student opens Web, PWA, or Android **offline**, an expired 1-hour Drive token **never** logs them out or disconnects their account; cached IndexedDB/Room audio remains playable, mutations queue in `syncOutbox`, and `drive-token-refresh` runs automatically when connectivity returns.
   - Android caches the active Drive `access_token` and Supabase JWT inside **`EncryptedSharedPreferences`** (via `SmritiWebBridge.syncAuthTokens()`) so `SmritiMediaPlaybackService` (ExoPlayer) and `WorkManager` workers can authenticate Drive streams even when WebView is backgrounded.

### 3.2 Critical Security Migration (`20261130000001_harden_auth_and_rpcs.sql`)
1. **Eliminate Unauthenticated Account Creation & Enumeration:**
   - **REVOKE** `EXECUTE` on `register_or_sync_student` and `check_user_status` from `anon`.
   - Refactor `sync_my_profile(p_display_name, p_avatar_url)` to derive `v_user_id := auth.uid()` directly from the verified JWT (never trusting a client-supplied `p_email`), `SECURITY INVOKER` or `SECURITY DEFINER` with `SET search_path = ''`, updating only the caller's own `profiles` row and returning `{ is_blocked, blocked_reason, role }`.
   - Remove direct `INSERT INTO auth.users` from SQL RPCs entirely — user creation happens exclusively through Supabase GoTrue (`auth.users` + `auth.identities` + `on_auth_user_created` trigger).
2. **Prevent Privilege Escalation on `profiles`:**
   - Add a `BEFORE UPDATE` trigger (`trg_prevent_profile_privilege_escalation`) on `public.profiles` blocking client updates to `role`, `is_blocked`, and `blocked_reason` unless executed by `service_role` or a verified admin RPC.
3. **Fix `daily_statistics` Uniqueness & `NULL` Subject Bug:**
   - Alter `daily_statistics` unique constraint to `UNIQUE NULLS NOT DISTINCT (user_id, study_date, subject_id)` (supported in PostgreSQL 15+), or enforce a sentinel/coalesced unique index `CREATE UNIQUE INDEX uq_daily_stats_user_date_subj ON public.daily_statistics (user_id, study_date, COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid))`.
4. **Unify & Make Playback + Mastery Authoritative:**
   - Deprecate the split between `record_playback_event_atomic` and `increment_audio_play_count`.
   - Build a unified, idempotent `rpc_record_verified_listen(p_event_id uuid, p_audio_id uuid, p_google_drive_file_id text, p_title text, p_subject_name text, p_device_id text, p_start_ts timestamptz, p_end_ts timestamptz, p_actual_seconds numeric, p_completion_pct numeric, p_is_completed boolean, p_speed numeric, p_client_recorded_at timestamptz)` that:
     - Checks `auth.uid()` (fail-closed) and `is_blocked = false`.
     - Deduplicates on `p_event_id` (`ON CONFLICT (id) DO NOTHING`).
     - Validates sane bounds (`p_actual_seconds >= 0 AND p_actual_seconds <= 43200`, `p_speed BETWEEN 0.5 AND 3.0`).
     - Atomically updates `playback_events`, `audio_items` (`play_count`, `last_played_at`, `last_listened_at`), `audio_statistics`, and `daily_statistics` inside one row-locked transaction (`SELECT ... FOR UPDATE`).
5. **Add Server-Authoritative Spaced Repetition & Full Library Sync RPCs:**
   - `rpc_submit_recall_review(p_assessment_id uuid, p_rating integer, p_reviewed_at timestamptz)` computing SM-2 server-side inside a transaction, updating `revision_schedule` and `daily_statistics` (`assessments_taken`, `successful_recalls`).
   - `rpc_bootstrap_user_workspace()` single round-trip JSON fetch returning `profile`, `user_settings`, `subjects`, `audio_items`, `revision_schedule` (due + upcoming), and recent `daily_statistics` for instant, consistent hydration.
6. **Keepalive Hardening:**
   - Add a dedicated minimal `rpc_health_ping()` (returns `jsonb_build_object('ok', true, 'ts', now())`, touches zero user PII) or rely on `/auth/v1/health` + `SELECT count(*) FROM public.subjects WHERE false`, so `keepalive.yml` keeps working after revoking `anon` access to `check_user_status`.

---

## 4. Google Drive Sync Engine Upgrade Plan

1. **Remove `DEFAULT_SMRITI_FOLDER_ID`:** Every authenticated user must resolve or create their *own* `My Drive/Smriti` folder via Drive API (`name = 'Smriti' and mimeType = 'application/vnd.google-apps.folder' and trashed = false` in `'root'`), caching the resulting ID scoped by `userEmail` (`smriti_drive_root_<email>`).
2. **Conflict-Safe Catalog Sync (ETags / `modifiedTime` + Non-Destructive Merge):**
   - Never call `saveCatalog()` unconditionally inside `fetchDriveData()`.
   - Fetch `smriti_catalog.json` with `head/fields(id,modifiedTime,md5Checksum)`. Only write back if local dirty mutations exist or legacy migration actually moved files, using `If-Match` ETag or a deterministic field-level merge (`play_count = max(local, remote)`, `updated_at` LWW for titles/subjects, tombstone list for explicit deletes so deleted tracks aren't resurrected by another offline device).
3. **True Resumable Uploads for Large Lectures:**
   - Replace `multipart` upload (`uploadType=multipart`) with Google Drive **Resumable Upload Protocol** (`uploadType=resumable` session URI + chunked `Content-Range` PUTs) so 30–90 minute lectures survive flaky mobile/Wi-Fi handoffs without restarting from 0%.
4. **Fix `DriveTransferItem` error field, `drive-token-refresh` Integration & Backoff:**
   - Fix `cancelActiveTransfers` to set `errorMessage: reason`.
   - Replace GIS `refreshAccessTokenSilent()` (`prompt: ''`) with `drive-token-refresh` Edge Function calls (using Supabase JWT), eliminating 1-hour disconnects across Web, PWA, and Android.
   - Wrap all Drive `fetch`/`XHR` calls in a single `executeDriveRequest()` helper with automatic 401 token refresh (`DRIVE_REAUTH_REQUIRED` distinction) + jittered exponential backoff for `429`/`5xx`.

---

## 5. Native Android Container Upgrade Plan (`android/`)

1. **Native Audio Streaming & Offline Caching Pipeline:**
   - Stop passing WebView `blob:` URLs or SoundHelix fallbacks to `ExoPlayer`.
   - Implement a real **`OfflineDownloadWorker` (`WorkManager`)** + local file repository in `context.filesDir/audio/<audioId>.<ext>` storing the real `localFilePath` in Room `CachedAudioEntity`.
   - For Drive streaming when not yet cached locally, pass the Drive download URL + current OAuth Bearer token via a custom Media3 `DataSource.Factory` (`DefaultHttpDataSource.Factory` with `Authorization` header) or download-through-cache (`SimpleCache` + `CacheDataSource`) so **ExoPlayer plays directly from Google Drive or local disk seamlessly in background/lock-screen**.
   - Wire `SmritiMediaPlaybackService` notification actions cleanly (`Seek -10s`, `Play/Pause`, `Seek +30s`, `Next`, `Previous`, plus native A-B Loop support directly inside `SmritiMediaPlaybackService` via `Player.Listener` / handler loop check so A-B looping keeps working even when the screen is off and WebView JS is throttled!).
2. **WorkManager Offline Sync Queue (`PendingPlaybackEventWorker`):**
   - Activate the already-declared `androidx-work-runtime` dependency to drain `PendingPlaybackEventEntity` rows when network constraints (`NetworkType.CONNECTED` or `NetworkType.UNMETERED` per user Wi-Fi policy) are satisfied, or expose a bridge method `getPendingPlaybackEvents()` / `markEventsSynced(ids)` for unified frontend/Supabase flush.
3. **Hardware-Accelerated Native Recording (`AudioRecord` + `NoiseSuppressor` + `AcousticEchoCanceler` + `AutomaticGainControl`):**
   - Upgrade `AudioRecorderHelper` (or expose `AudioRecord` PCM -> `MediaCodec` AAC encoder) so `NoiseSuppressor.create(audioRecord.audioSessionId)` is genuinely attached when supported, with clean fallback and persistent recording output in `filesDir/recordings/` (not volatile `cacheDir/` where Android OS can purge unsaved recordings!).
4. **Encrypted Credential & Token Storage:**
   - Activate `androidx-security-crypto` (`EncryptedSharedPreferences` backed by Android Keystore) for caching Google OAuth tokens / Supabase refresh tokens on device, enabling silent token refresh without WebView third-party cookie fragility.
5. **WebView Hardening & Lifecycle Polish:**
   - Gate `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)` strictly to debug builds.
   - Remove `MIXED_CONTENT_ALWAYS_ALLOW`, `allowFileAccessFromFileURLs`, and `allowUniversalAccessFromFileURLs` (not needed since `WebViewAssetLoader` serves assets over `https://appassets.androidplatform.net`).
   - Implement `onRenderProcessGone()` recovery (recreate WebView cleanly instead of crashing on low-RAM devices).
   - Escape bridge events using `JSONObject.quote(...)` instead of `.replace("'", "\\'")`.
   - Update `MainActivity.kt` WebView background color to `#FAF5EE` (and add `androidx.core:core-splashscreen` matching Warm Parchment) to eliminate any cold-boot white/slate flash.
   - Set `android:allowBackup="false"` (or restrict `backup_rules.xml`) to protect student study metadata and tokens.
6. **Fix Android Test Suite:**
   - Remove broken template files (`MainScreenTest.kt`, `MainScreenViewModelTest.kt` under `com.example.smriti`) and write real JUnit unit tests for `SmritiDatabase` migrations, `AudioDao` / `PlaybackEventDao`, and `SmritiWebBridge` JSON contracts.
7. **Native AdMob SDK, UMP Consent & Bridge (`play-services-ads`):**
   - Add `com.google.android.gms:play-services-ads` and Google User Messaging Platform (`com.google.android.ump:user-messaging-platform`) to `android/app/build.gradle.kts`, plus `com.google.android.gms.ads.APPLICATION_ID` meta-data in `AndroidManifest.xml`.
   - Implement `AdMobManager.kt` managing a `300×250` `AdView` (`AdSize.MEDIUM_RECTANGLE`) positioned accurately over the `FullScreenPlayer` `player_cover` bounding rect (sent from JS on resize/open and hidden immediately on close/background) plus `320×50` inline banners and `RewardedAd` support.
   - Expose `@JavascriptInterface` bridge methods `showBannerAd(placement, rectJson)`, `hideBannerAd(placement)`, and `showRewardedAd()` in `SmritiWebBridge.kt` -> firing `onAdRewardEarned` / `onAdLoadState` callbacks back to `adService.ts`.

---

## 6. Testing, Observability & CI/CD Upgrade Plan

1. **Automated Asset Sync & Signed APK Releases (`.github/workflows/release.yml`):**
   - Add a mandatory build step after `npm run build`: sync `frontend/dist/` into `android/app/src/main/assets/dist/` (and fail CI in PR checks if `assets/dist` differs or remove `assets/dist` from git and generate it cleanly during CI & local Gradle preBuild task).
   - Configure Android release keystore signing via GitHub Actions Secrets (`ANDROID_KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`) so `Smriti-Releases` publishes an installable signed release APK alongside `checksums.sha256`.
2. **Expanded Test Coverage Inspired by Forensic Verification Discipline:**
   - **Outbox & Sync Tests:** Offline mutation queueing, contradictory transition coalescing, retry backoff, 10-failure dead-lettering, and cross-account cache isolation.
   - **Playback & Anti-Cheat Tests:** Speed-adjusted coverage, A-B loop non-inflation, monotonic delta across sleep/backgrounding, queue end-of-track transitions (`off`/`one`/`all`).
   - **UI & Ad Monetization Tests:** Update existing class assertions in `TelegramPlayerArchitecture.test.tsx`, `ToastMobileResponsive.test.tsx`, and `attachment.test.tsx` to verify solid-matte surface classes instead of removed `backdrop-blur-md`/`animate-pulse`; add unit tests for `<AdSlot />` offline fallback, rewarded 30-min ad-free timer, and zero clipping layout rules.
   - **Catalog Conflict & Migration Tests:** Simultaneous multi-device `smriti_catalog.json` merges, `play_count` monotonicity (`max`), and tombstone delete preservation.
   - **SQL / Security Contract Tests:** Verify `anon` cannot execute `register_or_sync_student` or `check_user_status`, `auth.uid()` isolation holds on all 15 tables, and `daily_statistics` handles `NULL` `subject_id` without duplicate rows.
   - **Android Gradle CI Job:** Add `./gradlew testDebugUnitTest lintDebug` to GitHub Actions on every PR touching `android/`.

---

## 7. Phased Execution Roadmap

| Phase | Scope | Deliverables | Exit Gate |
| :--- | :--- | :--- | :--- |
| **Phase 1: Security, Auth & Long-Lived Token Vault** | Supabase migrations + Unified App/Web/PWA Auth & Edge Functions | Migration `20261130000001` (revoke `anon` RPCs, add `private.user_drive_tokens`, `rpc_record_verified_listen`, `rpc_submit_recall_review`, `rpc_bootstrap_user_workspace`, `rpc_health_ping`, fix `daily_statistics` index, `profiles` privilege trigger); deploy `drive-token-store`, `drive-token-refresh`, `drive-token-revoke` Edge Functions; wire Supabase PKCE Google Auth (`AuthScreen.tsx`) + Android `AuthorizationClient`; remove `DEFAULT_SMRITI_FOLDER_ID`; update `keepalive.yml`. | `anon` calls rejected; users stay connected across Web, PWA & Android for months via encrypted refresh tokens; real JWT syncs `audio_items`, `playback_events`, `daily_statistics`, `revision_schedule`. |
| **Phase 2: Frontend State, Outbox & Code Splitting** | Modular stores, IndexedDB outbox, bug fixes | Extract `useAuthStore`, `useLibraryStore`, `usePlaybackStore`, `useSyncStore`; IndexedDB `syncOutbox`; unify `smriti_settings_<uid>`; fix `BlobUrlRegistry`, monotonic time tracking, `computedSyncState`; lazy-load heavy routes/modals; add `ErrorBoundary`. | Initial bundle `<350 kB`; zero settings/play-count key mismatches; offline outbox tests passing. |
| **Phase 3: Elevated UI Overhaul, Strategic Play Count, Studio Player & Ad Monetization** | Solid Warm Parchment + Dark Sanctum, Tactile Motion, Hero Play Count, Cover-Space Ad Slot | Execute Steps 3.1–3.6: remove all `backdrop-blur-*` & glass classes; eliminate `truncate` text clipping; keep crafted spring/waveform/shimmer effects & elevate Play Count as the hero telemetry centerpiece across track cards, folders, and `FullScreenPlayer`; remove only cheap emojis/ping-bounce/vinyl dial/loud gradients; add `300×250` cover-space `<AdSlot placement="player_cover" />` + offline Mandala Sanctuary fallback; add `<AdSlot />` (`library_banner`, `progress_footer`, opt-in `rewarded_focus_pass`) wired to AdSense & AdMob bridge; re-wire `HomeTab` & `AssessmentModal`. | Zero `backdrop-blur` classes; zero clipped track titles on `360px` viewports; elevated Play Count hierarchy across UI; functional `player_cover` & inline AdSlots (Web + Android AdMob) with rich offline Sanctuary fallback. |
| **Phase 4: Google Drive Resumable Sync & Conflict Safety** | Robust Drive engine | Split `googleDrive.ts`; resumable chunked uploads; ETag/merge catalog sync with delete tombstones; unified 401 refresh + backoff. | Interrupted uploads resume cleanly; multi-device catalog edits never clobber play counts or deletes. |
| **Phase 5: Native Android Engine & CI/CD Hardening** | Media3 streaming/looping, WorkManager, Security, CI | Media3 authenticated Drive + local cache playback; native A-B loop in service; `WorkManager` offline download & event sync workers; `EncryptedSharedPreferences`; secure WebView flags + `onRenderProcessGone`; Gradle `copyFrontendDist` task + signed release APK CI. | Background A-B loop works with screen off; Android unit tests pass in CI; signed APK + synced assets verified. |

---

## 8. Executed Upgrade Summary (Samsung One UI, Audio Engineering, Data & Cache Governance)

In addition to Phases 1–5 above, the following production modules were implemented directly in code:

- **Mobile Data Metering & Single-File On-Demand Drive Sync:** [`dataUsageService.ts`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/services/dataUsageService.ts), [`useMobileDataMeter.ts`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/hooks/useMobileDataMeter.ts), [`MobileDataMeterCard.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/ui/MobileDataMeterCard.tsx), [`MobileDataStatsManager.kt`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/kotlin/com/smriti/app/data/MobileDataStatsManager.kt), [`OfflineDownloadWorker.kt`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/kotlin/com/smriti/app/workers/OfflineDownloadWorker.kt), and delete tombstones + monotonic `play_count` merge in [`googleDrive.ts`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/services/googleDrive.ts). No batch downloading occurs on Drive connect; uncached tracks stream/download strictly per track with cellular confirmation guards.
- **Studio Playback DSP, Noise-Reduced Recorder & Low-RAM Cache Cap:** [`audioPostProcessor.ts`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/services/audioPostProcessor.ts), [`webAudioRecorder.ts`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/services/webAudioRecorder.ts), [`audioStorage.ts`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/services/audioStorage.ts), [`useCacheMonitor.ts`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/hooks/useCacheMonitor.ts), [`CacheMonitorCard.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/ui/CacheMonitorCard.tsx), [`PlayerCacheManager.kt`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/kotlin/com/smriti/app/media/PlayerCacheManager.kt), [`SmritiMediaPlaybackService.kt`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/kotlin/com/smriti/app/media/SmritiMediaPlaybackService.kt), [`PcmDspProcessor.kt`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/kotlin/com/smriti/app/recorder/PcmDspProcessor.kt), and [`AudioRecorderHelper.kt`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/kotlin/com/smriti/app/recorder/AudioRecorderHelper.kt).
- **One UI Views, Compact Folder Track Rows & Mastery Analytics:** [`TrackRow.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/ui/TrackRow.tsx), [`LibraryTab.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/LibraryTab.tsx), [`ProgressTab.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/ProgressTab.tsx), [`DownloadsTab.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/DownloadsTab.tsx), [`ProfileTab.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/ProfileTab.tsx), [`FullScreenPlayer.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/FullScreenPlayer.tsx), [`RecordTab.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/RecordTab.tsx), [`AssessmentModal.tsx`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/src/components/AssessmentModal.tsx), and schema extension [`20261130000002_oneui_audio_preferences.sql`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/migrations/20261130000002_oneui_audio_preferences.sql).
