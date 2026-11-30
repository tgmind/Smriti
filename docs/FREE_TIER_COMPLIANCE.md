# FREE-TIER COMPLIANCE & ZERO-COST GUARANTEE

**Platform:** SMRITI — Audio Learning & Spaced Repetition Platform  
**Status:** 100% Free-Tier & Open Source Compliant  
**Credit Card Required:** **NO**  
**Updated:** 2026-11-30  

---

## 1. External Services Inventory & Verification

| Service | Role | Free Plan Limits | Billing Policy | Inactivity Policy | Cost Safeguards |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Cloudflare Pages** | Web PWA Hosting | Unlimited bandwidth & requests, 500 builds/month | No credit card required | Never pauses | No automatic paid overages |
| **Supabase** | PostgreSQL DB, Auth, RPCs & Edge Functions | 500 MB DB, 50,000 MAU, 500,000 Edge Function invocations/mo, 5 GB egress/mo | No credit card required | Pauses after 7 days inactivity; mitigated by 2-day `keepalive.yml` | Hard quota cap; no surprise billing |
| **Google Drive API** | Sovereign Student Audio Storage | 15 GB free per personal Google account, 12,000 req/min | Standard OAuth Client ID requires no billing account | Files remain in student's Drive | Zero central audio hosting cost |
| **GitHub** | Source, CI/CD & Releases Mirror | 2,000 Actions minutes/month (private) / Unlimited (public) | Free, no credit card | No expiration | Keepalive + builds use <60 min/month |
| **Android Open Source** | Native Kotlin + Media3 + Room | 100% on-device | Apache 2.0 / MIT | Indefinite | Zero server compute |

---

## 2. Architectural Safeguards (Preserved in v2.0 Upgrade)

1. **Audio Bypasses Central Servers:** All audio files stay in `My Drive/Smriti/` on the student's Google Drive and local IndexedDB/`filesDir`.
2. **Compact Metadata Footprint:** Playback events, `daily_statistics` rollups, and SM-2 `revision_schedule` rows use <15 MB per student across years of study.
3. **On-Device DSP & Trimming:** All waveform generation, Web Audio filtering, and PCM WAV trimming/cutting run 100% client-side with zero paid speech/AI APIs.
4. **Resumable Uploads, Long-Lived Token Refresh & Outbox:** Planned v2.0 upgrades use native Google Drive resumable upload sessions, Supabase Edge Functions for silent OAuth refresh-token exchange (~1 invocation/hr per active user across Web, PWA, and Android), and IndexedDB/Room outboxes — zero paid queue brokers or external compute required.
