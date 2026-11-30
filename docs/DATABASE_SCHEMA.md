# SMRITI DATABASE SCHEMA, MIGRATIONS & STORAGE REFERENCE

**Platform:** Supabase PostgreSQL 15+ (Layer B) + Android Room v2 (Layer A)  
**Migrations Applied:**
1. `supabase/migrations/20261111000001_initial_smriti_schema.sql`
2. `supabase/migrations/20261118000001_track_play_counts.sql`
3. `supabase/migrations/20261119000001_add_user_blocking_and_roles.sql`

---

## 1. Entity Relationship Overview

```
                      ┌──────────────────┐
                      │    auth.users    │
                      └─────────┬────────┘
                                │ (on_auth_user_created)
        ┌───────────────────────┼────────────────────────┐
        ▼                       ▼                        ▼
  ┌──────────┐          ┌──────────────┐          ┌──────────────┐
  │ profiles │          │user_settings │          │ user_devices │
  │ (+role,  │          └──────────────┘          └──────────────┘
  │  blocked)│                                           │
  └─────┬────┘                                    ┌──────────────┐
        │                                         │  sync_state  │
        ├─────────────────────────────┬───────────┴──────────────┐
        ▼                             ▼                          ▼
  ┌──────────┐                 ┌─────────────┐            ┌─────────────┐
  │ subjects │                 │ collections │            │  playlists  │
  └─────┬────┘                 └──────┬──────┘            └──────┬──────┘
        │                             │                          │
        └──────────────┬──────────────┘                          ▼
                       ▼                                  ┌──────────────┐
                ┌─────────────┐                           │playlist_items│
                │ audio_items │◄──────────────────────────┴──────────────┘
                │ (+play_count│
                │ last_played)│
                └──────┬──────┘
                       │
        ┌──────────────┼──────────────────────┬─────────────────────┐
        ▼              ▼                      ▼                     ▼
┌───────────────┐┌───────────┐        ┌───────────────┐     ┌───────────────┐
│playback_events││audio_stats│        │recall_assessm.│     │revision_sched.│
└───────────────┘└───────────┘        └───────────────┘     └───────────────┘
```

---

## 2. Supabase PostgreSQL Tables (15 Tables)

### 2.1 `profiles`
Linked 1:1 with `auth.users(id)` (`ON DELETE CASCADE`).
- **Base (`20261111000001`):** `id uuid PK`, `email text NOT NULL`, `display_name text`, `avatar_url text`, `google_drive_connected boolean DEFAULT false`, `google_drive_folder_id text`, `created_at timestamptz`, `updated_at timestamptz`.
- **Governance (`20261119000001`):**
  - `is_blocked boolean NOT NULL DEFAULT false`
  - `blocked_reason text DEFAULT NULL`
  - `role text NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin', 'teacher'))`
  - `last_seen_at timestamptz DEFAULT now()`
- **Indexes:** `idx_profiles_email (lower(email))`, `idx_profiles_is_blocked`, `idx_profiles_role`, `idx_profiles_last_seen (last_seen_at DESC)`.

### 2.2 `user_settings`
`id uuid PK`, `user_id uuid UNIQUE`, `daily_listening_goal_minutes int DEFAULT 30`, `default_playback_speed numeric(3,2) DEFAULT 1.00`, `auto_rewind_seconds int DEFAULT 5`, `ab_loop_default_padding_ms int DEFAULT 0`, `cache_limit_mb int DEFAULT 250`, `theme_mode text DEFAULT 'system'`, `offline_sync_wifi_only boolean DEFAULT true`, `spaced_repetition_algorithm text DEFAULT 'sm2'`, `created_at`, `updated_at`.

### 2.3 `subjects` & `collections`
- **`subjects`:** `id uuid PK`, `user_id uuid`, `name text`, `icon_name text DEFAULT 'BookOpen'`, `color_hex text DEFAULT '#6366f1'`, `description text`, `sort_order int DEFAULT 0`, `created_at`, `updated_at`. Index: `idx_subjects_user(user_id)`.
- **`collections`:** `id uuid PK`, `user_id uuid`, `subject_id uuid REFERENCES subjects ON DELETE SET NULL`, `title text`, `description text`, `sort_order int DEFAULT 0`, `created_at`, `updated_at`. Index: `idx_collections_user_subject(user_id, subject_id)`.

### 2.4 `audio_items`
- **Base (`20261111000001`):** `id uuid PK`, `user_id uuid`, `subject_id uuid`, `collection_id uuid`, `title text`, `description text`, `duration_seconds numeric(8,2) DEFAULT 0.00`, `source_type text DEFAULT 'recorded'`, `file_format text DEFAULT 'm4a'`, `google_drive_file_id text`, `google_drive_web_content_link text`, `file_size_bytes bigint DEFAULT 0`, `audio_enhancement_applied boolean DEFAULT false`, `waveform_peaks jsonb DEFAULT '[]'`, `key_terms text[] DEFAULT '{}'`, `is_favorite boolean DEFAULT false`, `last_listened_at timestamptz`, `created_at`, `updated_at`.
- **Play Count (`20261118000001`):**
  - `play_count integer NOT NULL DEFAULT 0 CHECK (play_count >= 0)`
  - `last_played_at timestamptz`
- **Indexes:** `idx_audio_items_user(user_id)`, `idx_audio_items_subject(user_id, subject_id)`, `idx_audio_items_favorite(user_id, is_favorite)`, `idx_audio_items_user_play_count(user_id, play_count DESC)`.

### 2.5 `playlists` & `playlist_items`
- **`playlists`:** `id`, `user_id`, `title`, `description`, `is_smart`, `smart_filter_criteria jsonb`, `created_at`, `updated_at`.
- **`playlist_items`:** `id`, `playlist_id REFERENCES playlists ON DELETE CASCADE`, `audio_id REFERENCES audio_items ON DELETE CASCADE`, `sort_order`, `added_at`, `UNIQUE (playlist_id, audio_id)`.

### 2.6 `playback_events`, `audio_statistics`, & `daily_statistics`
- **`playback_events`:** `id uuid PK` (client-generated UUID for idempotency), `user_id`, `audio_id`, `device_id`, `start_timestamp`, `end_timestamp`, `actual_listening_duration_seconds numeric(8,2)`, `completion_percentage numeric(5,2)`, `is_completed_play boolean`, `playback_speed numeric(3,2)`, `client_recorded_at`, `server_synced_at`.
- **`audio_statistics`:** `audio_id uuid PK`, `user_id`, `total_listening_seconds numeric(12,2)`, `play_count int`, `completion_count int`, `first_listened_at`, `last_listened_at`, `updated_at`.
- **`daily_statistics`:** `id uuid PK`, `user_id`, `study_date date`, `subject_id uuid`, `total_listening_seconds numeric(10,2)`, `completed_plays int`, `assessments_taken int`, `successful_recalls int`, `UNIQUE (user_id, study_date, subject_id)`.
  - **Known Audit Bug:** Standard `UNIQUE (user_id, study_date, subject_id)` treats `NULL` `subject_id` values as distinct in PostgreSQL unless `NULLS NOT DISTINCT` is specified, allowing duplicate rows per date when `subject_id IS NULL`.

### 2.7 `recall_assessments` & `revision_schedule`
- **`recall_assessments`:** `id`, `user_id`, `audio_id`, `subject_id`, `assessment_type` (`self_rating` | `flashcard` | `mcq` | `short_answer`), `prompt`, `correct_answer`, `options jsonb`, `explanation`, `audio_timestamp_seconds`, `created_at`, `updated_at`.
- **`revision_schedule`:** `id`, `user_id`, `assessment_id`, `audio_id`, `ease_factor numeric(4,2) DEFAULT 2.50`, `repetition_count int DEFAULT 0`, `interval_days int DEFAULT 1`, `last_rating int`, `last_reviewed_at`, `next_review_due date DEFAULT current_date`, `status text DEFAULT 'learning'`, `created_at`, `updated_at`, `UNIQUE (user_id, assessment_id)`.

### 2.8 `listening_sessions`, `user_devices`, & `sync_state`
- **`listening_sessions`:** `id`, `user_id`, `audio_id`, `last_position_seconds`, `speed`, `ab_loop_start`, `ab_loop_end`, `is_active`, `updated_at`.
- **`user_devices`:** `id`, `user_id`, `device_identifier`, `device_model`, `app_version`, `last_seen_at`, `UNIQUE (user_id, device_identifier)`.
- **`sync_state`:** `id`, `user_id`, `device_id`, `last_sync_timestamp`, `pending_client_mutations`, `UNIQUE (user_id, device_id)`.

---

## 3. Stored Procedures, Triggers & RLS

### 3.1 Functions & Triggers
1. **`handle_new_user()` (`AFTER INSERT ON auth.users`, `SECURITY DEFINER`):**
   - Inserts `profiles` row, `user_settings` row, and 4 default subjects (`Physics`, `Chemistry`, `Biology`, `Mathematics`). *(Note: Frontend `DEFAULT_SUBJECTS` uses `General`.)*
2. **`record_playback_event_atomic(...)` (`SECURITY INVOKER`):**
   - Checks `auth.uid()`, deduplicates by `p_event_id`, inserts `playback_events`, rolls up `audio_statistics` and `daily_statistics`, updates `audio_items.last_listened_at`. *(Currently unused by frontend.)*
3. **`increment_audio_play_count(...)` (`SECURITY DEFINER`, `SET search_path = public`, `GRANT TO authenticated`):**
   - Checks `auth.uid()`, locates audio by `p_audio_id` or `p_google_drive_file_id`, atomically increments `audio_items.play_count`, or auto-creates `subjects` + `audio_items` rows. *(Currently blocked in production because frontend never establishes a Supabase Auth session.)*
4. **`register_or_sync_student(p_email, p_display_name, p_avatar_url)` (`SECURITY DEFINER`, `GRANT TO anon, authenticated, service_role`):**
   - Looks up or inserts directly into `auth.users` and `public.profiles`, returns `{ success, profile_id, is_blocked, blocked_reason, role }`. **CRITICAL AUDIT FINDING:** `anon` grant allows unauthenticated user creation/enumeration and must be revoked in Upgrade Phase 1.
5. **`check_user_status(p_email)` (`SECURITY DEFINER`, `GRANT TO anon, authenticated, service_role`):**
   - Returns `{ is_blocked, blocked_reason, role, registered }` for `p_email`. **CRITICAL AUDIT FINDING:** `anon` grant leaks email registration and block status; must be restricted in Upgrade Phase 1.

### 3.2 Row-Level Security (RLS)
- RLS is enabled on all 15 tables.
- `profiles`: `SELECT`, `INSERT`, `UPDATE` restricted to `auth.uid() = id`. *(No trigger yet preventing users from updating their own `role` or `is_blocked` column via direct PostgREST `UPDATE` once authenticated! Fix planned in Phase 1.)*
- 13 `user_id`-scoped tables: `SELECT`, `INSERT`, `UPDATE`, `DELETE` restricted to `auth.uid() = user_id`.
- `playlist_items`: `FOR ALL` restricted via `EXISTS (SELECT 1 FROM public.playlists p WHERE p.id = playlist_items.playlist_id AND p.user_id = auth.uid())`.

---

## 4. Android Room Database (`smriti_operational.db`, Version 2)

Defined in `android/app/src/main/kotlin/com/smriti/app/data/`:
- **`cached_audio_items` (`CachedAudioEntity`):** `id`, `title`, `subjectName`, `durationSeconds`, `localFilePath`, `googleDriveFileId`, `fileSizeBytes`, `isFavorite`, `lastListenedAt`, `addedAt`, `playCount`, `lastPlayedAt`.
- **`pending_playback_events` (`PendingPlaybackEventEntity`):** `id`, `audioId`, `startTimestamp`, `endTimestamp`, `actualDurationSeconds`, `completionPercentage`, `isCompletedPlay`, `playbackSpeed`, `clientRecordedAt`, `retryCount`, `verifiedFullPlay`.
- **`offline_revisions` (`OfflineRevisionEntity`):** `id`, `assessmentId`, `audioId`, `prompt`, `correctAnswer`, `optionsJson`, `easeFactor`, `repetitionCount`, `intervalDays`, `nextReviewDue`, `status`, `updatedAt`.
- **Migration `1 -> 2`:** Adds `playCount`, `lastPlayedAt` to `cached_audio_items` and `verifiedFullPlay` to `pending_playback_events`. Configured with `.fallbackToDestructiveMigration()`.
