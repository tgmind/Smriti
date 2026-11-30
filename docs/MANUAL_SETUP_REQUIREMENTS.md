# MANUAL SETUP REQUIREMENTS & OWNER GUIDE

**Product:** SMRITI — Offline-First Audio Learning & Memory Reinforcement Platform  
**Cost:** $0.00 (Free-Tier Stack — Zero Credit Card Required)  
**Updated:** 2026-11-30  

---

## 1. Environment & Provisioned Services Inventory

### Frontend Environment (`frontend/.env`)
Required Vite environment variables (see [`frontend/.env.example`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/.env.example)):
- `VITE_SUPABASE_URL`: Supabase Project URL (`https://<project-ref>.supabase.co`).
- `VITE_SUPABASE_ANON_KEY`: Supabase public publishable/anon key (never bundle `service_role` keys in client code).
- `VITE_GOOGLE_CLIENT_ID`: Google OAuth 2.0 Web Client ID (`*.apps.googleusercontent.com`).
- `VITE_ENABLE_SUPABASE_GOOGLE_PKCE`: Set to `"true"` after enabling Google Provider in Supabase Auth URL/Provider settings (defaults to `"false"` so GIS fallback works without external redirect errors).
- **Ad Monetization (Phase 3 Optional until AdSense/AdMob approval):**
  - `VITE_ADSENSE_CLIENT`: Google AdSense Publisher ID (`ca-pub-...`) for Web & PWA.
  - `VITE_ADSENSE_SLOT_PLAYER_COVER`: Slot ID for `FullScreenPlayer` `300×250` cover-space ad unit.
  - `VITE_ADSENSE_SLOT_LIBRARY`: Slot ID for `LibraryTab` responsive leaderboard banner.
  - `VITE_ADSENSE_SLOT_PROGRESS`: Slot ID for `ProgressTab` footer banner.

### Security Hygiene Note
- Ensure downloaded Google OAuth `client_secret_*.json` files are **not** stored inside the workspace directory (move them to a secure vault; they are ignored by `.gitignore`, but keeping them outside the project tree prevents accidental bundling or exposure).

---

## 2. Google Cloud & Drive OAuth 2.0 Setup

1. Open [console.cloud.google.com](https://console.cloud.google.com) and create/select project `Smriti Audio Learning`.
2. Enable **Google Drive API**.
3. Configure **OAuth consent screen** (`External`) & **Publish to `In Production`**:
   - App name: `SMRITI`
   - Scope: `https://www.googleapis.com/auth/drive.file`, `userinfo.profile`, `userinfo.email`.
   - **Critical:** Publish the OAuth Consent Screen from **`Testing`** to **`In Production`**. In `Testing` mode, Google forcibly expires all refresh tokens after **7 days**. Because SMRITI uses only the non-sensitive `drive.file` scope (not full-Drive access), production verification does **not** require a paid CASA security audit.
4. Create **OAuth Client IDs**:
   - **Web application Client ID** (Web, PWA & Supabase Auth):
     - **Authorized JavaScript origins:** `http://localhost:3000`, `https://smriti.pages.dev`, `https://appassets.androidplatform.net`
     - **Authorized redirect URIs:** `https://<project-ref>.supabase.co/auth/v1/callback`
   - **Android Client ID** (Native Android `CredentialManager` / `AuthorizationClient` in Upgrade Phase 1/5):
     - Package name: `com.smriti.app`
     - SHA-1 fingerprints of debug and release keystores.

---

## 3. Supabase Project Setup & Upgrade Prerequisites

### Already Applied (`v1.2.0`)
- All 3 migrations in [`supabase/migrations/`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/migrations) (`20261111000001`, `20261118000001`, `20261119000001`).
- Automated 2-day keepalive via [`.github/workflows/keepalive.yml`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/.github/workflows/keepalive.yml).

### Required Manual Steps for Major Upgrade (`v2.0.0` / `v2.1.0`)
1. **Apply Database Migrations (`20261130000001` & `20261130000002`):**
   - Run `supabase db push` (or run both [`supabase/migrations/20261130000001_harden_auth_and_rpcs.sql`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/migrations/20261130000001_harden_auth_and_rpcs.sql) and [`supabase/migrations/20261130000002_oneui_audio_preferences.sql`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/migrations/20261130000002_oneui_audio_preferences.sql) in the Supabase Dashboard SQL Editor).
   - `20261130000001` locks down legacy unauthenticated RPCs (`register_or_sync_student`, `check_user_status`), creates `private.user_drive_tokens`, adds privilege-escalation protection on `profiles`, adds JWT-scoped RPCs (`sync_my_profile`, `check_my_status`, `rpc_record_verified_listen`, `rpc_submit_recall_review`, `rpc_bootstrap_user_workspace`), and adds PII-free `rpc_health_ping`.
   - `20261130000002` adds `show_mobile_data_meter` and `audio_effects` JSONB columns to `user_settings`, plus `bookmarks` and `last_listened_at` columns to `audio_items`.
2. **Deploy Supabase Edge Functions (Zero-Secret Client Drive Vault):**
   - Deploy the 3 Edge Functions in [`supabase/functions/`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/functions):
     - `supabase functions deploy drive-token-store --no-verify-jwt`
     - `supabase functions deploy drive-token-refresh --no-verify-jwt`
     - `supabase functions deploy drive-token-revoke --no-verify-jwt`
3. **Enable Google Provider in Supabase Auth:**
   - Open Supabase Dashboard > **Authentication** > **Providers** > **Google**.
   - Enable Google provider and paste your Web OAuth **Client ID** and **Client Secret** (from Google Cloud Console).
   - Add `http://localhost:3000`, `https://smriti.pages.dev`, and `https://appassets.androidplatform.net` under **Authentication > URL Configuration > Redirect URLs**.
4. **Supabase Edge Function Secrets (for Long-Lived Drive Refresh Tokens):**
   - Set via `supabase secrets set`:
     - `GOOGLE_CLIENT_ID`: Web OAuth Client ID
     - `GOOGLE_CLIENT_SECRET`: Google OAuth Client Secret (server-only)
     - `DRIVE_TOKEN_ENCRYPTION_KEY`: 32-byte random base64 AES-256-GCM key (`openssl rand -base64 32`)
5. **GitHub Actions Repository Secrets:**
   - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_CLIENT_ID`
   - `VITE_ADSENSE_CLIENT`, `VITE_ADSENSE_SLOT_PLAYER_COVER`, `VITE_ADSENSE_SLOT_LIBRARY`, `VITE_ADSENSE_SLOT_PROGRESS` (when AdSense monetization is live)
   - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (for Cloudflare Pages auto-deploy)
   - `RELEASES_PAT` (for cross-repo release to `tgmind/Smriti-Releases`)
   - `ANDROID_KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` (for signed release APKs in Upgrade Phase 5).
6. **Ad Monetization Activation (Pre-Arranged — Optional until AdSense/AdMob IDs are issued):**
   - **Web / PWA (AdSense):** Place `google.com, pub-<publisher-id>, DIRECT, f08c47fec0942fa0` inside [`frontend/public/ads.txt`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/frontend/public/ads.txt) and set `VITE_ADSENSE_*` in `.env` / GitHub Secrets. Until configured, `<AdSlot placement="player_cover" />` displays the `300×250 Ready` / Sacred Mandala Sanctuary frame cleanly.
   - **Android APK (AdMob):** Add Play Services Ads dependency + uncomment `com.google.android.gms.ads.APPLICATION_ID` in [`AndroidManifest.xml`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/AndroidManifest.xml), supply `SMRITI_ADMOB_APP_ID`, `SMRITI_ADMOB_BANNER_UNIT_ID`, `SMRITI_ADMOB_PLAYER_UNIT_ID`, and `SMRITI_ADMOB_REWARDED_UNIT_ID` Gradle properties (or values in [`strings.xml`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/android/app/src/main/res/values/strings.xml)), and host `app-ads.txt` at your domain root.

---

## 4. Admin Operations (User Governance)

1. **View Registered Students:** Supabase Dashboard > **Table Editor** > `profiles` (`email`, `display_name`, `role`, `is_blocked`, `last_seen_at`).
2. **Suspend / Restore Access:** Toggle `is_blocked` (`true`/`false`) and optionally set `blocked_reason`. Blocked users see an "Access Suspended" lock screen on startup/sync.

---

## 5. Android Build, Asset Sync & Remote Debugging (Run Manually When Ready)

1. **Bundle Frontend & Copy into Android WebView Assets:**
   ```bash
   cd frontend && npm run build
   rm -rf ../android/app/src/main/assets/dist/*
   cp -r dist/* ../android/app/src/main/assets/dist/
   ```
2. **Verify Android Unit Tests & Build APK Locally:**
   ```bash
   cd android
   ./gradlew testDebugUnitTest
   ./gradlew assembleDebug   # or assembleRelease once signing keystore is configured
   ```
3. **Optional Browser / WebView Remote Debugging (`127.0.0.1:9222`):**
   - **Desktop Chrome/Chromium:** Launch with `--remote-debugging-port=9222`.
   - **USB-Connected Android WebView:** Run `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>` while a debug build is open.
