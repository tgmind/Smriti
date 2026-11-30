# SMRITI Design System — Elevated Warm Vedic Parchment (v2.0)

**Version:** 2.0 Target Specification  
**Design Mandate:** A **warm, refined, editorial & instrument-grade** scholarly experience on **Warm Vedic Parchment** (`#FAF5EE`, `#FFFDF9`, `#241F3B`, `#D96B43`) with optional **Dark Sanctum** (`#121016`). **Zero glassmorphism, zero text clipping, zero tacky arcade clutter — while keeping rich tactile craft, purposeful meditative motion, and hero Play Count telemetry.**

---

## 1. Non-Negotiable Visual & Craft Rules

1. **No Glassmorphism Anywhere (Solid Tactile Depth Instead):**
   - **Banned:** `backdrop-blur-*`, `.glass-dock`, `.glass-card`, translucent `bg-white/80–95` cards, and frosted-glass overlays.
   - **Standard:** Rich **solid matte surfaces** (`#FFFDF9`, `#FAF5EE`, `#F4ECE0` in Daylight; `#1A1722`, `#121016`, `#231F2E` in Dark Sanctum) layered with subtle paper-warmth shading, `1px` hairline borders (`#E8DBC8`), realistic elevation on the floating dock (`0 6px 20px rgba(28, 22, 19, 0.08)`), and crisp tactile transitions (`cubic-bezier(0.22, 1, 0.36, 1)`). Modal scrims use flat `rgba(28, 22, 19, 0.48)` without blur.
2. **Replace Cheap Clutter With Purposeful Motion & Hero Play Count Design (Never Plain or Sterile):**
   - **Banned:** Oversized faux-vinyl turntable dials, erratic `animate-ping`/`animate-bounce` notification spam, rainbow multi-stop bars, clashing rose-pink panels, emoji rating buttons (`⚡`, `🤔`, `🤷`), and scattered unicode stars (`✦`, `✤`).
   - **Kept & Elevated:**
     - **Strategic Play Count Centerpiece:** Play Count is SMRITI's primary metric — rendered as a crisp precision instrument (`JetBrains Mono` `tabular-nums`, named Vedic stage badge `Śravaṇa` / `Manana` / `Nididhyāsana` / `Siddha`, next-milestone micro-meter, and a subtle Terracotta-Gold shimmer sweep + smooth odometer roll when a verified listen increments).
     - **Meditative & Alive Motion:** Smooth sliding tab pills, tactile `active:scale-[0.98]` press states, live `OrganicSoundwave` bars on currently playing tracks, subtle breathing `SacredMandala` geometry in Focus Sanctuary / empty states, and active Terracotta halo around the Play/Pause control.
3. **Zero Unexpected Text Clipping:**
   - **Banned:** Single-line `truncate` on primary lesson titles, folder names, or headers; `whitespace-nowrap overflow-hidden` on multi-item metadata rows; arbitrary `max-w-[210px]` header caps.
   - **Standard:** Lesson titles wrap cleanly up to **2 full lines** (`leading-snug`); metadata rows use `flex-wrap items-center gap-x-2 gap-y-1` so duration, size, Play Count, and offline badge always remain readable on `360px` screens.

---

## 2. Unified Color Tokens (CSS Variables)

| Token | Daylight (`Warm Parchment`) | Night (`Dark Sanctum`) | Role |
| :--- | :--- | :--- | :--- |
| `--smriti-canvas` | `#FAF5EE` | `#121016` | Page & Android WebView background |
| `--smriti-surface` | `#FFFDF9` | `#1A1722` | Cards, player stage, sheets, bottom nav |
| `--smriti-surface-subtle` | `#F4ECE0` | `#231F2E` | Inputs, nested lists, segmented tracks |
| `--smriti-surface-tint` | `#FDF9F2` | `#1F1B29` | Callouts, shloka card, subtle highlights |
| `--smriti-border` | `#E8DBC8` | `#2E283B` | Hairline card borders & dividers |
| `--smriti-border-strong` | `#D7C4AA` | `#3F3750` | Interactive outlines & focused borders |
| `--smriti-ink` | `#1C1613` | `#FAF5EE` | Primary headings & titles |
| `--smriti-ink-muted` | `#6B5E55` | `#AEA398` | Secondary labels, metadata, timestamps |
| `--smriti-brand` | `#241F3B` | `#EFE5D7` | Primary CTA buttons, active tabs, Hero Play |
| `--smriti-brand-ink` | `#FFFDF9` | `#121016` | Text/icons inside primary buttons |
| `--smriti-saffron` | `#D96B43` | `#E5855E` | Active playback accent, A-B loop pins |
| `--smriti-gold` | `#B5891E` | `#EAB308` | Bookmarks, review-due subtle indicator |
| `--smriti-emerald` | `#1B6E4A` | `#34D399` | Offline ready, Wi-Fi synced, mastered |
| `--smriti-rose` | `#C83232` | `#FB7185` | Destructive actions & errors |

---

## 3. Typography & Numeric Precision

- **UI Sans:** `'Plus Jakarta Sans', system-ui, sans-serif` (locally pre-bundled in `frontend/public/fonts/` for offline APK parity).
- **Editorial Serif:** `'Newsreader', Georgia, serif` (used sparingly for `Smriti` brand mark & Sanskrit shloka card).
- **Monospace / Timers:** `'JetBrains Mono', monospace` with **`font-variant-numeric: tabular-nums`** on all timers, durations, percentages, and counts.
- **Scale:**
  - Page Title: `24px`, `font-bold`, `-0.02em` tracking.
  - Section Label: `11px`, `font-semibold`, uppercase, `0.06em` tracking, `--smriti-ink-muted`.
  - Track / Card Title: `14px–15px`, `font-semibold`, `leading-snug` (`1.35`).
  - Player Track Title: `20px–22px`, `font-bold`, `leading-snug` (`1.25`), full multi-line display.

---

## 4. Industry-Best Audio Player & Cover-Space Ad Layout

### 4.1 Full-Screen Player (`FullScreenPlayer`)
Designed with calm studio instrumentation & high-value Play Count visibility:
1. **Studio Top Bar (`56px`):** Solid matte `ChevronDown` button (`44×44px`) · Clean wrapping Subject + Queue Position (`Track 2 of 8`) · Offline toggle & Tools menu (`44×44px` each).
2. **Center Cover-Art Stage -> Dedicated Ad Slot (`AdSlot placement="player_cover"`):**
   - Replaces the old faux-vinyl ring with a clean, centered **`300×250` (or fluid `min-h-[220px] max-h-[260px]` `max-w-[336px]`) matte frame** (`bg-[#FFFDF9]`, `border-[#E8DBC8]`, `rounded-2xl`).
   - **Online / Monetized State:** Renders Google AdSense (Web/PWA) or AdMob Native/Medium-Rectangle (Android APK) with a quiet `10px` `"Sponsored"` label above/top-left and strict `16px` safety margin from any player buttons (preventing accidental misclicks).
   - **Offline / Rewarded Focus Pass Fallback:** Seamlessly displays SMRITI's **Sacred Mandala & Hero Play Count Sanctuary Card** inside the exact same `300×250` frame (breathing concentric `SacredMandala`, oversized `PLAY COUNT` readout, Vedic retention tier, and saved bookmarks) so offline sessions feel serene and visually rich.
3. **Strategic Play Count Instrument + Track Identity Row (Always Visible):**
   - Left/Main: Wrap-safe 2–3 line title + subtle Subject chip + Speed/Duration summary.
   - Right/Anchored Telemetry: A crafted **Play Count & Mastery Pill** (`JetBrains Mono` `14×`, stage label `Manana`, hairline progress bar toward `15` listens, subtle shimmer sweep on verified listen increment) paired with `44×44px` Favorite toggle.
4. **Precision Scrubber & Bookmarks:** Clean `4px` tactile progress well (`--smriti-brand` fill) with verified-listen credit marker (`80%`), highlighted A-B loop segment (`--smriti-saffron`), clickable bookmark pins from `audio.bookmarks`, and `tabular-nums` timestamps.
5. **Primary Transport Row (5 Balanced Controls, `44px–64px` targets):**
   - `Repeat (Off / 1 / All)` · `Skip Back (-10s)` · **Solid `#241F3B` Play/Pause (`64px`) with subtle active `#D96B43` halo** · `Skip Forward (+30s / Next)` · `Queue`.
6. **Secondary Tool Strip:** Clean matte tactile buttons (`1.0× Speed`, `A⇄B Loop`, `Sleep`, `Bookmarks / Recall`) with spring hover/active transitions.

### 4.2 Docked Compact Player (`MiniPlayer`) & Bottom Navigation (`Navigation`)
- **Unified Solid Matte Capsule:** `#FFFDF9` solid background, `1px solid #E8DBC8` border, `rounded-2xl` (when player docked) or `rounded-full` (nav only), with sliding active indicator pill.
- **MiniPlayer Layout:** Top `2px` hairline progress bar (`--smriti-brand`), miniature live `OrganicSoundwave` bars during playback, generous readable track title, crisp inline Play Count pill (`14×`), and `Play/Pause` + `Expand/Close` (`44px` targets).

---

## 5. Monetization Ad Placement & UX Policy Rules

| Placement ID | Screen | Format / Size | Policy & UX Guardrails |
| :--- | :--- | :--- | :--- |
| `player_cover` | `FullScreenPlayer` | `300×250` Medium Rectangle / Native Card | Sits in cover-art slot with `>=16px` buffer above Track Title & Scrubber; falls back to Study Focus Card offline. |
| `library_banner` | `LibraryTab` | Adaptive Banner (`320×50` / `320×100`) | Inline between Subject Folders and Recent Notes; collapses to `0px` when offline so no dead box appears. |
| `progress_footer` | `ProgressTab` / `DownloadsTab` | Adaptive Banner (`320×50`) | Positioned at bottom of scroll content with `16px` clearance above bottom nav. |
| `rewarded_unlock` | `ProfileTab` / `Export` | Opt-in Rewarded Ad (Web/AdMob) | Strictly user-initiated (e.g., optional 24-hour ad-free Focus Pass); **never** interrupts active playback or recording. |

- **Ad-Free Recording Guarantee:** `RecordTab` displays **zero ads** while recording or trimming so audio focus, microphone capture, and UI responsiveness are never disrupted.
