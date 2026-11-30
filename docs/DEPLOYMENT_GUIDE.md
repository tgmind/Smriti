# SMRITI DEPLOYMENT & RELEASE GUIDE

**Target:** Zero-Cost Production Deployment  
**Hosting Platforms:** Cloudflare Pages Free, Supabase Free, GitHub Free  
**Updated:** 2026-11-30  

---

## 1. Automated GitHub Actions CI/CD

### 1.1 Web Frontend Deployment (`.github/workflows/deploy-cloudflare.yml`)
- **Triggers:** Push to `master`/`main` (when `frontend/**` or `.github/workflows/**` changes), pull requests to `master`/`main`, or `workflow_dispatch`.
- **Pipeline Steps:**
  1. Setup Node.js `22` with npm cache (`frontend/package.json`).
  2. `cd frontend && npm ci`.
  3. `cd frontend && npm test` (Vitest suite — currently 49 files / 268 tests).
  4. `cd frontend && npm run build` (`tsc -b && vite build`).
  5. Deploy `frontend/dist` to Cloudflare Pages (`project-name=smriti`) when `CLOUDFLARE_API_TOKEN` is set on `push` to `main`/`master`.
- **Required GitHub Secrets:** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_CLIENT_ID`.

### 1.2 Supabase Free-Tier Keepalive (`.github/workflows/keepalive.yml`)
- **Schedule:** `0 6 */2 * *` (every 2 days at 06:00 UTC) + `workflow_dispatch`.
- **Checks Performed:**
  1. `GET /rest/v1/subjects?select=id&limit=1` (fails loudly on `curl` exit 6 NXDOMAIN or HTTP `540` paused project).
  2. `POST /rest/v1/rpc/check_user_status` (`404` tolerated as warning; non-`200` fails). *(Planned in Upgrade Phase 1: switch to dedicated `rpc_health_ping()` after revoking `anon` access to `check_user_status`.)*
  3. `GET /auth/v1/health`.

### 1.3 Cross-Repository Android Release (`.github/workflows/release.yml`)
- **Triggers:** Tag push `v*` or `workflow_dispatch`.
- **Distribution Topology:**
  - **Private Core (`tgmind/Smriti`):** Source code, tests, CI/CD.
  - **Public Releases Mirror (`tgmind/Smriti-Releases`):** Binary APKs + `checksums.sha256` via `softprops/action-gh-release@v2` (`RELEASES_PAT`).
- **Known CI Gaps to Fix (Upgrade Phase 5):**
  1. **Asset Sync:** Currently `release.yml` runs `npm run build` in `frontend/` and then `./gradlew assembleDebug assembleRelease` in `android/` **without copying `frontend/dist` into `android/app/src/main/assets/dist/`**. Until automated in Gradle/`release.yml`, always copy `frontend/dist/*` into `android/app/src/main/assets/dist/` before building an APK:
     ```bash
     cd frontend && npm run build
     rm -rf ../android/app/src/main/assets/dist/*
     cp -r dist/* ../android/app/src/main/assets/dist/
     ```
  2. **Release APK Signing:** `release.yml` currently publishes `app-release-unsigned.apk`, which Android devices cannot install directly. Configure `ANDROID_KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, and `KEY_PASSWORD` secrets and sign during CI.

---

## 2. Supabase Migration Deployment

Apply all migrations in `supabase/migrations/` in chronological order via Supabase CLI (`supabase db push`) or SQL Editor:
1. [`20261111000001_initial_smriti_schema.sql`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/migrations/20261111000001_initial_smriti_schema.sql) — 15 tables, RLS policies, `record_playback_event_atomic`, `handle_new_user` trigger.
2. [`20261118000001_track_play_counts.sql`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/migrations/20261118000001_track_play_counts.sql) — `audio_items.play_count`, `last_played_at`, `increment_audio_play_count` RPC.
3. [`20261119000001_add_user_blocking_and_roles.sql`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/supabase/migrations/20261119000001_add_user_blocking_and_roles.sql) — `profiles` governance columns (`is_blocked`, `blocked_reason`, `role`, `last_seen_at`), `register_or_sync_student`, `check_user_status`.

---

## 3. Android Local Build & Signing Guide

- **Toolchain:** JDK 21 (compiling Java 17 bytecode), Android Gradle Plugin `8.13.0`, Kotlin `2.0.21`, `compileSdk = 36`, `targetSdk = 36`, `minSdk = 24`.
- **Debug APK:**
  ```bash
  cd android
  ./gradlew assembleDebug
  # Output: android/app/build/outputs/apk/debug/app-debug.apk
  ```
- **Release Signing:**
  ```bash
  keytool -genkey -v -keystore smriti-release-key.jks \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -alias smriti -storepass "<PASS>" -keypass "<PASS>" \
    -dname "CN=Smriti, OU=Education, O=Smriti, L=Global, S=Global, C=IN"

  cd android && ./gradlew assembleRelease
  $ANDROID_HOME/build-tools/35.0.0/apksigner sign \
    --ks smriti-release-key.jks \
    --out app-release-signed.apk \
    app/build/outputs/apk/release/app-release-unsigned.apk
  $ANDROID_HOME/build-tools/35.0.0/apksigner verify app-release-signed.apk
  ```
