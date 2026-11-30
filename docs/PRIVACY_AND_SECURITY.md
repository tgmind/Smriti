# PRIVACY AND SECURITY SPECIFICATION & AUDIT STATUS

**Platform:** SMRITI — Offline-First Audio Learning & Memory Reinforcement Platform  
**Last Audited:** 2026-11-30  

---

## 1. Sovereign Audio Storage Model

1. **Personal Google Drive Storage:**
   - Audio recordings and imported lessons are stored in the student's personal Google Drive under `My Drive/Smriti/`.
   - Uses narrow OAuth 2.0 scope `https://www.googleapis.com/auth/drive.file` alongside `userinfo.profile` and `userinfo.email`.
   - `fetchDriveData()` filters folder discovery strictly to `Smriti` and its direct subfolders and purges any external records from `smriti_catalog.json`.
2. **Zero Central Audio Hosting & On-Device DSP:**
   - Audio bytes are never uploaded to Supabase Storage or third-party speech/AI APIs.
   - Noise suppression and trimming run entirely client-side (Web Audio API / Android `MediaRecorder`).
3. **Guest Mode Privacy Isolation:**
   - Guest mode stores all data strictly under `smriti_guest_*` `localStorage` keys and IndexedDB (`smriti_local_storage`), separated from signed-in account keys (`smriti_*`).
   - Disconnecting Google Drive (`handleDisconnectDrive`) halts playback and calls `bridge.purgeAllLocalData()` to wipe IndexedDB blobs, Browser Cache API, Room tables, and local audio files.

---

## 2. Database & Authentication Security Posture

### Implemented Controls
- RLS enabled on all 15 PostgreSQL tables (`auth.uid() = user_id` / `auth.uid() = id`).
- No `service_role` key is bundled in `frontend/.env`, `frontend/dist/`, or `smriti-debug.apk`.
- `client_secret*.json`, `*.env`, `frontend/.env`, and `*.apk` are excluded in `.gitignore`.

### Verified Security Vulnerabilities & Remediation Plan (Tracked in `UPGRADE_PLAN.md` Phase 1)
1. **[CRITICAL] Unauthenticated `SECURITY DEFINER` RPCs Exposed to `anon`:**
   - `register_or_sync_student` and `check_user_status` in `20261119000001_add_user_blocking_and_roles.sql` are granted to `anon`, allowing unauthenticated `auth.users` insertion, profile overwrites, and email/block/role enumeration.
   - **Fix:** Revoke `anon` execution; derive user identity exclusively from `auth.uid()` via real Supabase Google Auth (`signInWithIdToken` / `signInWithOAuth`).
2. **[HIGH] Self-Privilege Escalation Risk on `profiles`:**
   - `profiles` RLS allows `UPDATE` where `auth.uid() = id`, and no trigger currently prevents a signed-in user from modifying their own `role` or `is_blocked` columns if they obtain a Supabase JWT.
   - **Fix:** Add `BEFORE UPDATE` trigger blocking changes to `role`, `is_blocked`, and `blocked_reason` from non-service roles.
3. **[MEDIUM] Hardcoded Root Drive Folder ID Fallback:**
   - `DEFAULT_SMRITI_FOLDER_ID` in `googleDrive.ts` (`'1hFil8zHpWljgGhhcfUWvBLjqxs49Yeyn'`) is probed before creating the user's own `Smriti` folder.
   - **Fix:** Remove constant completely; resolve/create `'Smriti'` in `'root'` per signed-in user.
4. **[MEDIUM] Workspace Secret File Hygiene:**
   - `client_secret_964954219665-...json` is present in the local workspace root (untracked by Git). Remove from local workspace or move outside repo into a password manager.

---

## 3. Native Android Security Posture

### Implemented Controls
- Assets served via `WebViewAssetLoader` on `https://appassets.androidplatform.net/assets/dist/index.html` instead of insecure `file://` URLs.
- `@JavascriptInterface` exposes only explicit methods in `SmritiWebBridge` (no arbitrary shell/reflection APIs).

### Verified Android Security Gaps (Tracked in `UPGRADE_PLAN.md` Phase 5)
1. `MainActivity.kt` unconditionally enables `WebView.setWebContentsDebuggingEnabled(true)` even in release builds -> Gate on `BuildConfig.DEBUG`.
2. `MainActivity.kt` enables `MIXED_CONTENT_ALWAYS_ALLOW`, `allowFileAccessFromFileURLs = true`, and `allowUniversalAccessFromFileURLs = true` -> Remove all three; restrict `shouldOverrideUrlLoading` to trusted origins and offload external URLs.
3. `SmritiWebBridge.sendEventToJs()` escapes only single quotes (`replace("'", "\\'")`) -> Use `JSONObject.quote()` to eliminate JS string breakout risks.
4. `androidx-security-crypto` (`EncryptedSharedPreferences`) is declared in Gradle but not yet wired -> Wire for native token storage.
5. `AndroidManifest.xml` has `android:allowBackup="true"` -> Set `false` to prevent ADB/cloud backup extraction of local DB/cache.

---

## 4. Ad Monetization & Consent Compliance (Planned for Phase 3)

When Google AdSense (Web/PWA) and Google AdMob (Android) are enabled in Phase 3:
1. **Strict Separation of User Audio & Ad Networks:** Google Drive audio filenames, transcripts, recordings, and personal metadata are **never** sent to AdSense/AdMob targeting APIs.
2. **Consent & Regional Privacy (GDPR / UMP):**
   - Android uses Google User Messaging Platform (`UMP`) before initializing `MobileAds` for EEA/UK users.
   - Web/PWA respects Google's Consent Mode / AdSense CMP before activating personalized ad cookies, falling back cleanly to non-personalized ads or the Study Focus Card.
3. **Policy-Safe Placement Guardrails:**
   - Every ad slot carries an explicit `"Sponsored"` label (`10px`) and maintains `>= 16px` clearance from interactive player transport controls (`player_cover`) and navigation docks.
   - Zero ads are shown during active voice recording (`RecordTab`), inside full-screen modals (`AssessmentModal`, `AudioTrimmer`), or over offline/errored screens (instant collapse to offline Study Focus Card with zero layout shift).
