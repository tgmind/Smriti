# SMRITI (स्मृति)
### Offline-First Audio Learning & Memory Reinforcement Platform
> **"Listen. Repeat. Recall. Remember."**

SMRITI is an educational audio platform designed for high-school, university, and competitive examination students who need to memorize complex formulas, derivations, chronologies, and foundational concepts through active listening, retrieval practice, and spaced repetition — while keeping 100% ownership of their audio files in personal Google Drive.

---

## 1. Core Architectural Pillars

- **100% Zero-Cost Infrastructure:** Cloudflare Pages Free, Supabase Free, personal Google Drive storage (`drive.file` scope), and open-source AndroidX Media3 / Room libraries.
- **Sovereign Student Storage:** Audio files live in each student's personal Google Drive (`My Drive/Smriti/<Subject>/`). Zero central audio storage fees.
- **Tripartite Cognitive Model:** Strictly separates **Exposure** (sequential verified listening via `VerifiedPlayTracker`), **Recall** (active retrieval via SM-2), and **Retention** (Vedic Memory Strength + Ebbinghaus decay curve).
- **Offline-First Hybrid Runtime:**
  - **Web / PWA:** React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4, IndexedDB (`smriti_local_storage` with LRU eviction & pinned downloads), Web Audio DSP recorder, and client-side WAV trimmer/cutter.
  - **Android Native Shell:** Kotlin + Jetpack Compose `WebViewAssetLoader` container (`MainActivity.kt`), `SmritiMediaPlaybackService` (AndroidX Media3 `ExoPlayer` + `MediaSessionService`), `AudioRecorderHelper`, and Room SQLite v2 (`smriti_operational.db`).

---

## 2. Directory Structure

```text
.
├── frontend/                  # React 19, TypeScript, Vite 6, Tailwind v4 PWA
│   ├── src/
│   │   ├── components/        # AuthScreen, LibraryTab, ProgressTab, DownloadsTab, RecordTab,
│   │   │                      # ProfileTab, MiniPlayer, FullScreenPlayer, AudioTrimmer, ui/
│   │   ├── hooks/             # useDriveSyncPolicy
│   │   ├── services/          # bridge, learningEngine, googleDrive, audioStorage,
│   │   │                      # audioTrimmerEngine, networkService, playCountService, supabase, toastService
│   │   ├── utils/             # audioUtils, playCountColor, subjectVisuals
│   │   └── types/             # Core TypeScript domain contracts
│   └── DESIGN.md              # Unified Warm Vedic Parchment & Dark Sanctum Design System
├── android/                   # Native Android wrapper (AGP 8.13, Kotlin 2.0.21, compileSdk 36)
│   └── app/src/main/kotlin/com/smriti/app/
│       ├── MainActivity.kt
│       ├── bridge/SmritiWebBridge.kt
│       ├── data/              # SmritiDatabase (Room v2), Entities, Daos
│       ├── media/SmritiMediaPlaybackService.kt
│       └── recorder/AudioRecorderHelper.kt
├── supabase/migrations/       # PostgreSQL schema, play counts, and user governance migrations
├── docs/                      # Complete Audit, Specs & Major Upgrade Plan
│   ├── PROJECT_AUDIT.md       # Full technical audit of current v1.2.0 platform
│   ├── UPGRADE_PLAN.md        # Phased v2.0 Frontend, Backend, Drive & Android upgrade plan
│   ├── ARCHITECTURE.md        # As-Is system architecture & bridge contract
│   ├── DATABASE_SCHEMA.md     # 15 PostgreSQL tables, 4 RPCs, Room v2 & localStorage
│   ├── PRIVACY_AND_SECURITY.md
│   ├── KNOWN_LIMITATIONS.md
│   ├── DEPLOYMENT_GUIDE.md
│   ├── MANUAL_SETUP_REQUIREMENTS.md
│   └── FREE_TIER_COMPLIANCE.md
└── .github/workflows/         # deploy-cloudflare.yml, keepalive.yml, release.yml
```

---

## 3. Quick Start & Verification

### Frontend (`frontend/`)
```bash
cd frontend
npm install
npm run dev        # Local Vite dev server at http://localhost:3000
npm test           # Vitest suite (49 files, 268 tests)
npm run build      # TypeScript check + Vite production bundle (dist/)
```

### Android Native (`android/`)
```bash
# Sync fresh web bundle into Android assets before assembling APK:
cd frontend && npm run build
rm -rf ../android/app/src/main/assets/dist/*
cp -r dist/* ../android/app/src/main/assets/dist/

cd ../android
./gradlew assembleDebug
```

---

## 4. Spaced Repetition & Memory Strength

- **Verified Play Tracking (`VerifiedPlayTracker`):** Awards `+1` play count only on sequential `0.5s` bucket coverage across `>=95%` of duration reaching track end (prevents scrubbing inflation).
- **4-Tier Play-Count Mastery:** `<20` (Not Still Learned), `20–49` (Building Memory), `50–70` (In Memory), `>70` (Learned by Heart).
- **Ebbinghaus Decay + Vedic Stages:** Calculates continuous `0–100%` memory strength across **श्रवण (Śravaṇa)**, **आवर्तन (Āvartana)**, **मनन (Manana)**, **पुनरावर्तन (Review Due)**, and **स्मृति सिद्धि (Smṛti-Siddhi)**.
- **SuperMemo SM-2 (`calculateNextReview`):** Updates Ease Factor ($EF' = \max(1.3, EF + (0.1 - (3 - q)(0.08 + (3 - q)\cdot 0.02)))$) across ratings `Again (0)`, `Hard (1)`, `Good (2)`, `Easy (3)`.

---

## 5. Audit & Major Upgrade Roadmap

See [`docs/PROJECT_AUDIT.md`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/docs/PROJECT_AUDIT.md) for the complete technical audit and [`docs/UPGRADE_PLAN.md`](file:///home/thoughtful/Documents/antigravity/brave-mendeleev/docs/UPGRADE_PLAN.md) for the 5-phase v2.0 upgrade plan covering Supabase Auth & RLS hardening, modular state & IndexedDB outbox, unified Warm Vedic Parchment UI, resumable Google Drive sync, and Media3/WorkManager native Android upgrades.

---

## 6. Two-Repository Release Architecture

- **Private Core (`tgmind/Smriti`):** Source code, tests, CI/CD.
- **Public Releases (`tgmind/Smriti-Releases`):** Binary APKs + SHA-256 checksums ([Latest Releases](https://github.com/tgmind/Smriti-Releases/releases/latest)).

## 7. License
Open source under Apache 2.0 / MIT.
