-- ============================================================================
-- SMRITI: SCALABLE 5,000-USER DELTA SYNC, TOMBSTONES & FREE-TIER OPTIMIZATIONS
-- Migration: 20261206000001_scalable_delta_sync.sql
-- ============================================================================

-- 1. ADD SOFT-DELETE TOMBSTONES & UNIQUE DRIVE-FILE CONSTRAINT ON AUDIO_ITEMS
ALTER TABLE public.subjects
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE public.audio_items
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- Safely deduplicate any pre-existing duplicate (user_id, google_drive_file_id) rows
-- while preserving maximum verified play_count and latest timestamps before adding unique index.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.audio_items
    WHERE google_drive_file_id IS NOT NULL AND trim(google_drive_file_id) <> ''
    GROUP BY user_id, google_drive_file_id
    HAVING count(*) > 1
  ) THEN
    WITH grouped AS (
      SELECT
        id,
        user_id,
        google_drive_file_id,
        first_value(id) OVER (
          PARTITION BY user_id, google_drive_file_id
          ORDER BY play_count DESC, updated_at DESC, created_at ASC
        ) AS keep_id,
        max(play_count) OVER (PARTITION BY user_id, google_drive_file_id) AS max_plays,
        max(last_played_at) OVER (PARTITION BY user_id, google_drive_file_id) AS max_played_at,
        max(last_listened_at) OVER (PARTITION BY user_id, google_drive_file_id) AS max_listened_at
      FROM public.audio_items
      WHERE google_drive_file_id IS NOT NULL AND trim(google_drive_file_id) <> ''
    )
    UPDATE public.audio_items a
    SET play_count = g.max_plays,
        last_played_at = coalesce(g.max_played_at, a.last_played_at),
        last_listened_at = coalesce(g.max_listened_at, a.last_listened_at),
        updated_at = now()
    FROM grouped g
    WHERE a.id = g.keep_id;

    DELETE FROM public.audio_items a
    USING (
      SELECT
        id,
        first_value(id) OVER (
          PARTITION BY user_id, google_drive_file_id
          ORDER BY play_count DESC, updated_at DESC, created_at ASC
        ) AS keep_id
      FROM public.audio_items
      WHERE google_drive_file_id IS NOT NULL AND trim(google_drive_file_id) <> ''
    ) d
    WHERE a.id = d.id AND a.id <> d.keep_id;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_audio_items_user_drive_file
  ON public.audio_items(user_id, google_drive_file_id)
  WHERE google_drive_file_id IS NOT NULL AND trim(google_drive_file_id) <> '';

-- Composite delta-sync indexes for fast `updated_at > p_since` lookups
CREATE INDEX IF NOT EXISTS idx_audio_items_user_updated
  ON public.audio_items(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_subjects_user_updated
  ON public.subjects(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_revision_schedule_user_updated
  ON public.revision_schedule(user_id, updated_at DESC);

-- 2. AUTOMATIC UPDATED_AT TRIGGER SO EVERY SERVER/CLIENT MUTATION ADVANCES DELTA CURSOR
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_subjects_touch_updated ON public.subjects;
CREATE TRIGGER trg_subjects_touch_updated
  BEFORE UPDATE ON public.subjects
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_audio_items_touch_updated ON public.audio_items;
CREATE TRIGGER trg_audio_items_touch_updated
  BEFORE UPDATE ON public.audio_items
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_revision_schedule_touch_updated ON public.revision_schedule;
CREATE TRIGGER trg_revision_schedule_touch_updated
  BEFORE UPDATE ON public.revision_schedule
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_user_settings_touch_updated ON public.user_settings;
CREATE TRIGGER trg_user_settings_touch_updated
  BEFORE UPDATE ON public.user_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- 3. THROTTLED STATUS CHECK (ELIMINATES >90% OF PROFILES WRITE AMPLIFICATION AT 5K USERS)
CREATE OR REPLACE FUNCTION public.check_my_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('is_blocked', false, 'role', 'unauthenticated', 'registered', false);
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('is_blocked', false, 'role', 'student', 'registered', false);
  END IF;

  -- Throttle last_seen_at writes to once per 15 minutes per user to protect WAL/IOPS
  IF v_profile.last_seen_at IS NULL OR v_profile.last_seen_at < (now() - interval '15 minutes') THEN
    UPDATE public.profiles SET last_seen_at = now() WHERE id = v_user_id;
  END IF;

  RETURN jsonb_build_object(
    'is_blocked', coalesce(v_profile.is_blocked, false),
    'blocked_reason', v_profile.blocked_reason,
    'role', coalesce(v_profile.role, 'student'),
    'registered', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_my_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_my_status() TO authenticated, service_role;

-- 4. LIGHTWEIGHT WORKSPACE BOOTSTRAP (OMITS HEAVY WAVEFORM_PEAKS ARRAY TO SAVE EGRESS)
CREATE OR REPLACE FUNCTION public.rpc_bootstrap_user_workspace()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_profile jsonb;
  v_settings jsonb;
  v_subjects jsonb;
  v_audio jsonb;
  v_revisions jsonb;
  v_daily jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT jsonb_build_object(
    'id', p.id,
    'email', p.email,
    'display_name', p.display_name,
    'avatar_url', p.avatar_url,
    'google_drive_connected', p.google_drive_connected,
    'role', coalesce(p.role, 'student'),
    'is_blocked', coalesce(p.is_blocked, false)
  ) INTO v_profile
  FROM public.profiles p WHERE p.id = v_user_id;

  SELECT jsonb_build_object(
    'daily_listening_goal_minutes', s.daily_listening_goal_minutes,
    'default_playback_speed', s.default_playback_speed,
    'auto_rewind_seconds', s.auto_rewind_seconds,
    'cache_limit_mb', s.cache_limit_mb,
    'theme_mode', s.theme_mode,
    'offline_sync_wifi_only', s.offline_sync_wifi_only,
    'show_mobile_data_meter', s.show_mobile_data_meter,
    'audio_effects', s.audio_effects,
    'updated_at', s.updated_at
  ) INTO v_settings
  FROM public.user_settings s WHERE s.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', sub.id,
      'name', sub.name,
      'icon_name', sub.icon_name,
      'color_hex', sub.color_hex,
      'description', sub.description,
      'sort_order', sub.sort_order,
      'deleted_at', sub.deleted_at,
      'updated_at', sub.updated_at
    ) ORDER BY sub.sort_order
  ), '[]'::jsonb)
  INTO v_subjects
  FROM public.subjects sub
  WHERE sub.user_id = v_user_id AND sub.deleted_at IS NULL;

  -- Project light metadata only (waveform_peaks stay in Drive catalog / IndexedDB)
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', a.id,
      'subject_id', a.subject_id,
      'subject_name', s.name,
      'title', a.title,
      'duration_seconds', a.duration_seconds,
      'source_type', a.source_type,
      'file_format', a.file_format,
      'google_drive_file_id', a.google_drive_file_id,
      'file_size_bytes', a.file_size_bytes,
      'audio_enhancement_applied', a.audio_enhancement_applied,
      'key_terms', a.key_terms,
      'is_favorite', a.is_favorite,
      'bookmarks', a.bookmarks,
      'play_count', a.play_count,
      'last_listened_at', a.last_listened_at,
      'created_at', a.created_at,
      'updated_at', a.updated_at
    ) ORDER BY a.created_at DESC
  ), '[]'::jsonb)
  INTO v_audio
  FROM public.audio_items a
  LEFT JOIN public.subjects s ON s.id = a.subject_id
  WHERE a.user_id = v_user_id AND a.deleted_at IS NULL;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'assessment_id', r.assessment_id,
      'audio_id', r.audio_id,
      'ease_factor', r.ease_factor,
      'repetition_count', r.repetition_count,
      'interval_days', r.interval_days,
      'last_rating', r.last_rating,
      'last_reviewed_at', r.last_reviewed_at,
      'next_review_due', r.next_review_due,
      'status', r.status,
      'updated_at', r.updated_at
    ) ORDER BY r.next_review_due ASC
  ), '[]'::jsonb)
  INTO v_revisions
  FROM public.revision_schedule r WHERE r.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'study_date', d.study_date,
      'subject_id', d.subject_id,
      'total_listening_seconds', d.total_listening_seconds,
      'completed_plays', d.completed_plays,
      'assessments_taken', d.assessments_taken,
      'successful_recalls', d.successful_recalls
    ) ORDER BY d.study_date DESC
  ), '[]'::jsonb)
  INTO v_daily
  FROM public.daily_statistics d
  WHERE d.user_id = v_user_id AND d.study_date >= ((v_now AT TIME ZONE 'UTC')::date - interval '30 days')::date;

  RETURN jsonb_build_object(
    'server_time', v_now,
    'profile', v_profile,
    'settings', v_settings,
    'subjects', v_subjects,
    'audio_items', v_audio,
    'revision_schedule', v_revisions,
    'daily_statistics', v_daily
  );
END;
$$;

-- 5. INCREMENTAL DELTA PULL RPC (~85 BYTES WHEN UNCHANGED)
CREATE OR REPLACE FUNCTION public.rpc_pull_workspace_changes(
  p_since timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_latest timestamptz;
  v_settings jsonb;
  v_subjects jsonb;
  v_audio jsonb;
  v_revisions jsonb;
  v_daily jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  -- First sync on fresh session delegates to lightweight full snapshot
  IF p_since IS NULL THEN
    RETURN (
      SELECT public.rpc_bootstrap_user_workspace() || jsonb_build_object('has_changes', true)
    );
  END IF;

  -- Fast index-only max(updated_at) check across user tables
  SELECT greatest(
    (SELECT max(updated_at) FROM public.audio_items WHERE user_id = v_user_id),
    (SELECT max(updated_at) FROM public.subjects WHERE user_id = v_user_id),
    (SELECT max(updated_at) FROM public.revision_schedule WHERE user_id = v_user_id),
    (SELECT updated_at FROM public.user_settings WHERE user_id = v_user_id)
  ) INTO v_latest;

  IF v_latest IS NULL OR v_latest <= p_since THEN
    RETURN jsonb_build_object(
      'has_changes', false,
      'server_time', v_now
    );
  END IF;

  SELECT jsonb_build_object(
    'daily_listening_goal_minutes', s.daily_listening_goal_minutes,
    'default_playback_speed', s.default_playback_speed,
    'auto_rewind_seconds', s.auto_rewind_seconds,
    'cache_limit_mb', s.cache_limit_mb,
    'theme_mode', s.theme_mode,
    'offline_sync_wifi_only', s.offline_sync_wifi_only,
    'show_mobile_data_meter', s.show_mobile_data_meter,
    'audio_effects', s.audio_effects,
    'updated_at', s.updated_at
  ) INTO v_settings
  FROM public.user_settings s
  WHERE s.user_id = v_user_id AND s.updated_at > p_since;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', sub.id,
      'name', sub.name,
      'icon_name', sub.icon_name,
      'color_hex', sub.color_hex,
      'description', sub.description,
      'sort_order', sub.sort_order,
      'deleted_at', sub.deleted_at,
      'updated_at', sub.updated_at
    ) ORDER BY sub.sort_order
  ), '[]'::jsonb)
  INTO v_subjects
  FROM public.subjects sub
  WHERE sub.user_id = v_user_id AND sub.updated_at > p_since;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', a.id,
      'subject_id', a.subject_id,
      'subject_name', s.name,
      'title', a.title,
      'duration_seconds', a.duration_seconds,
      'source_type', a.source_type,
      'file_format', a.file_format,
      'google_drive_file_id', a.google_drive_file_id,
      'file_size_bytes', a.file_size_bytes,
      'audio_enhancement_applied', a.audio_enhancement_applied,
      'key_terms', a.key_terms,
      'is_favorite', a.is_favorite,
      'bookmarks', a.bookmarks,
      'play_count', a.play_count,
      'last_listened_at', a.last_listened_at,
      'deleted_at', a.deleted_at,
      'created_at', a.created_at,
      'updated_at', a.updated_at
    ) ORDER BY a.updated_at DESC
  ), '[]'::jsonb)
  INTO v_audio
  FROM public.audio_items a
  LEFT JOIN public.subjects s ON s.id = a.subject_id
  WHERE a.user_id = v_user_id AND a.updated_at > p_since;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'assessment_id', r.assessment_id,
      'audio_id', r.audio_id,
      'ease_factor', r.ease_factor,
      'repetition_count', r.repetition_count,
      'interval_days', r.interval_days,
      'last_rating', r.last_rating,
      'last_reviewed_at', r.last_reviewed_at,
      'next_review_due', r.next_review_due,
      'status', r.status,
      'updated_at', r.updated_at
    )
  ), '[]'::jsonb)
  INTO v_revisions
  FROM public.revision_schedule r
  WHERE r.user_id = v_user_id AND r.updated_at > p_since;

  -- Daily stats rollup for active window (small ~1-30 integer rows)
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'study_date', d.study_date,
      'subject_id', d.subject_id,
      'total_listening_seconds', d.total_listening_seconds,
      'completed_plays', d.completed_plays,
      'assessments_taken', d.assessments_taken,
      'successful_recalls', d.successful_recalls
    ) ORDER BY d.study_date DESC
  ), '[]'::jsonb)
  INTO v_daily
  FROM public.daily_statistics d
  WHERE d.user_id = v_user_id AND d.study_date >= ((v_now AT TIME ZONE 'UTC')::date - interval '7 days')::date;

  RETURN jsonb_build_object(
    'has_changes', true,
    'server_time', v_now,
    'settings', v_settings,
    'subjects', v_subjects,
    'audio_items', v_audio,
    'revision_schedule', v_revisions,
    'daily_statistics', v_daily
  );
END;
$$;

-- 6. ATOMIC BATCHED WORKSPACE DELTA PUSH RPC (1 ROUNDTRIP FOR ALL METADATA/SETTINGS/TOMBSTONES)
CREATE OR REPLACE FUNCTION public.rpc_sync_workspace_delta(
  p_subjects jsonb DEFAULT '[]'::jsonb,
  p_audio_upserts jsonb DEFAULT '[]'::jsonb,
  p_deleted_audio_ids uuid[] DEFAULT '{}'::uuid[],
  p_deleted_drive_ids text[] DEFAULT '{}'::text[],
  p_deleted_subject_ids uuid[] DEFAULT '{}'::uuid[],
  p_revisions jsonb DEFAULT '[]'::jsonb,
  p_settings jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_sub jsonb;
  v_aud jsonb;
  v_rev jsonb;
  v_subject_id uuid;
  v_audio_id uuid;
  v_drive_id text;
  v_subject_name text;
  v_raw_uuid uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  -- A. Soft-delete tombstoned subjects
  IF p_deleted_subject_ids IS NOT NULL AND array_length(p_deleted_subject_ids, 1) > 0 THEN
    UPDATE public.subjects
    SET deleted_at = coalesce(deleted_at, v_now), updated_at = v_now
    WHERE user_id = v_user_id AND id = ANY(p_deleted_subject_ids);
  END IF;

  -- B. Upsert subjects
  FOR v_sub IN SELECT * FROM jsonb_array_elements(coalesce(p_subjects, '[]'::jsonb)) LOOP
    v_subject_name := NULLIF(trim(v_sub->>'name'), '');
    CONTINUE WHEN v_subject_name IS NULL;

    v_subject_id := NULL;
    IF (v_sub->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_subject_id := (v_sub->>'id')::uuid;
    END IF;

    UPDATE public.subjects
    SET name = v_subject_name,
        icon_name = coalesce(NULLIF(v_sub->>'icon_name', ''), icon_name),
        color_hex = coalesce(NULLIF(v_sub->>'color_hex', ''), color_hex),
        description = coalesce(v_sub->>'description', description),
        sort_order = coalesce((v_sub->>'sort_order')::integer, sort_order),
        deleted_at = NULL,
        updated_at = v_now
    WHERE user_id = v_user_id
      AND ((v_subject_id IS NOT NULL AND id = v_subject_id) OR lower(name) = lower(v_subject_name));

    IF NOT FOUND THEN
      INSERT INTO public.subjects (
        id, user_id, name, icon_name, color_hex, description, sort_order, deleted_at, created_at, updated_at
      ) VALUES (
        coalesce(v_subject_id, gen_random_uuid()),
        v_user_id,
        v_subject_name,
        coalesce(NULLIF(v_sub->>'icon_name', ''), 'BookOpen'),
        coalesce(NULLIF(v_sub->>'color_hex', ''), '#241F3B'),
        v_sub->>'description',
        coalesce((v_sub->>'sort_order')::integer, 0),
        NULL,
        v_now,
        v_now
      );
    END IF;
  END LOOP;

  -- C. Soft-delete tombstoned audio items (by UUID or Drive File ID)
  IF p_deleted_audio_ids IS NOT NULL AND array_length(p_deleted_audio_ids, 1) > 0 THEN
    UPDATE public.audio_items
    SET deleted_at = coalesce(deleted_at, v_now), updated_at = v_now
    WHERE user_id = v_user_id AND id = ANY(p_deleted_audio_ids);
  END IF;

  IF p_deleted_drive_ids IS NOT NULL AND array_length(p_deleted_drive_ids, 1) > 0 THEN
    UPDATE public.audio_items
    SET deleted_at = coalesce(deleted_at, v_now), updated_at = v_now
    WHERE user_id = v_user_id AND google_drive_file_id = ANY(p_deleted_drive_ids);
  END IF;

  -- D. Upsert audio items (matching safely by id OR google_drive_file_id; monotonic play_count)
  FOR v_aud IN SELECT * FROM jsonb_array_elements(coalesce(p_audio_upserts, '[]'::jsonb)) LOOP
    v_drive_id := NULLIF(trim(v_aud->>'google_drive_file_id'), '');
    v_subject_name := NULLIF(trim(v_aud->>'subject_name'), '');
    v_subject_id := NULL;
    v_audio_id := NULL;

    IF (v_aud->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_raw_uuid := (v_aud->>'id')::uuid;
    ELSE
      v_raw_uuid := NULL;
    END IF;

    IF v_subject_name IS NOT NULL THEN
      SELECT id INTO v_subject_id
      FROM public.subjects
      WHERE user_id = v_user_id AND lower(name) = lower(v_subject_name) AND deleted_at IS NULL
      LIMIT 1;
      IF v_subject_id IS NULL THEN
        INSERT INTO public.subjects (user_id, name, icon_name, color_hex)
        VALUES (v_user_id, v_subject_name, 'BookOpen', '#241F3B')
        RETURNING id INTO v_subject_id;
      END IF;
    END IF;

    IF v_raw_uuid IS NOT NULL THEN
      SELECT id INTO v_audio_id FROM public.audio_items WHERE user_id = v_user_id AND id = v_raw_uuid LIMIT 1;
    END IF;
    IF v_audio_id IS NULL AND v_drive_id IS NOT NULL THEN
      SELECT id INTO v_audio_id FROM public.audio_items WHERE user_id = v_user_id AND google_drive_file_id = v_drive_id LIMIT 1;
    END IF;

    IF v_audio_id IS NOT NULL THEN
      UPDATE public.audio_items
      SET title = coalesce(NULLIF(trim(v_aud->>'title'), ''), title),
          subject_id = coalesce(v_subject_id, subject_id),
          duration_seconds = greatest(duration_seconds, coalesce((v_aud->>'duration_seconds')::numeric, 0)),
          file_size_bytes = greatest(file_size_bytes, coalesce((v_aud->>'file_size_bytes')::bigint, 0)),
          is_favorite = CASE WHEN v_aud ? 'is_favorite' THEN coalesce((v_aud->>'is_favorite')::boolean, is_favorite) ELSE is_favorite END,
          bookmarks = CASE
            WHEN v_aud ? 'bookmarks' AND jsonb_typeof(v_aud->'bookmarks') = 'array' THEN v_aud->'bookmarks'
            ELSE bookmarks
          END,
          play_count = greatest(play_count, coalesce((v_aud->>'play_count')::integer, 0)),
          last_listened_at = greatest(
            coalesce(last_listened_at, 'epoch'::timestamptz),
            coalesce(NULLIF(v_aud->>'last_listened_at', '')::timestamptz, 'epoch'::timestamptz)
          ),
          deleted_at = NULL,
          updated_at = v_now
      WHERE id = v_audio_id AND user_id = v_user_id;
    ELSE
      INSERT INTO public.audio_items (
        id, user_id, subject_id, title, duration_seconds, source_type, file_format,
        google_drive_file_id, file_size_bytes, audio_enhancement_applied, is_favorite,
        bookmarks, play_count, last_listened_at, deleted_at, created_at, updated_at
      ) VALUES (
        coalesce(v_raw_uuid, gen_random_uuid()),
        v_user_id,
        v_subject_id,
        coalesce(NULLIF(trim(v_aud->>'title'), ''), 'Untitled Note'),
        greatest(coalesce((v_aud->>'duration_seconds')::numeric, 0), 0),
        coalesce(NULLIF(v_aud->>'source_type', ''), 'recorded'),
        coalesce(NULLIF(v_aud->>'file_format', ''), 'm4a'),
        v_drive_id,
        greatest(coalesce((v_aud->>'file_size_bytes')::bigint, 0), 0),
        coalesce((v_aud->>'audio_enhancement_applied')::boolean, false),
        coalesce((v_aud->>'is_favorite')::boolean, false),
        CASE WHEN jsonb_typeof(v_aud->'bookmarks') = 'array' THEN v_aud->'bookmarks' ELSE '[]'::jsonb END,
        greatest(coalesce((v_aud->>'play_count')::integer, 0), 0),
        NULLIF(v_aud->>'last_listened_at', '')::timestamptz,
        NULL,
        coalesce(NULLIF(v_aud->>'created_at', '')::timestamptz, v_now),
        v_now
      );
    END IF;
  END LOOP;

  -- E. Upsert spaced-repetition reviews (only UUID items or resolve audio)
  FOR v_rev IN SELECT * FROM jsonb_array_elements(coalesce(p_revisions, '[]'::jsonb)) LOOP
    CONTINUE WHEN NOT ((v_rev->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
    v_raw_uuid := (v_rev->>'id')::uuid;
    INSERT INTO public.revision_schedule (
      id, user_id, audio_id, ease_factor, repetition_count, interval_days,
      last_rating, last_reviewed_at, next_review_due, status, created_at, updated_at
    ) VALUES (
      v_raw_uuid,
      v_user_id,
      CASE WHEN (v_rev->>'audio_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_rev->>'audio_id')::uuid ELSE NULL END,
      coalesce((v_rev->>'ease_factor')::numeric, 2.50),
      coalesce((v_rev->>'repetition_count')::integer, 0),
      coalesce((v_rev->>'interval_days')::integer, 1),
      (v_rev->>'last_rating')::integer,
      NULLIF(v_rev->>'last_reviewed_at', '')::timestamptz,
      coalesce(NULLIF(v_rev->>'next_review_due', '')::date, (v_now AT TIME ZONE 'UTC')::date),
      coalesce(NULLIF(v_rev->>'status', ''), 'learning'),
      v_now,
      v_now
    )
    ON CONFLICT (id) DO UPDATE SET
      ease_factor = EXCLUDED.ease_factor,
      repetition_count = greatest(public.revision_schedule.repetition_count, EXCLUDED.repetition_count),
      interval_days = EXCLUDED.interval_days,
      last_rating = EXCLUDED.last_rating,
      last_reviewed_at = greatest(coalesce(public.revision_schedule.last_reviewed_at, 'epoch'::timestamptz), coalesce(EXCLUDED.last_reviewed_at, 'epoch'::timestamptz)),
      next_review_due = EXCLUDED.next_review_due,
      status = EXCLUDED.status,
      updated_at = v_now
    WHERE public.revision_schedule.user_id = v_user_id;
  END LOOP;

  -- F. Upsert User Settings if provided
  IF p_settings IS NOT NULL AND jsonb_typeof(p_settings) = 'object' THEN
    INSERT INTO public.user_settings (
      user_id,
      daily_listening_goal_minutes,
      default_playback_speed,
      auto_rewind_seconds,
      cache_limit_mb,
      theme_mode,
      offline_sync_wifi_only,
      show_mobile_data_meter,
      audio_effects,
      updated_at
    ) VALUES (
      v_user_id,
      coalesce((p_settings->>'daily_listening_goal_minutes')::integer, 30),
      coalesce((p_settings->>'default_playback_speed')::numeric, 1.00),
      coalesce((p_settings->>'auto_rewind_seconds')::integer, 5),
      coalesce((p_settings->>'cache_limit_mb')::integer, 250),
      coalesce(NULLIF(p_settings->>'theme_mode', ''), 'light'),
      coalesce((p_settings->>'offline_sync_wifi_only')::boolean, true),
      coalesce((p_settings->>'show_mobile_data_meter')::boolean, true),
      coalesce(p_settings->'audio_effects', '{"eqPreset":"voice_clarity","skipSilence":false,"loudnessBoost":false,"noiseReductionLevel":"balanced","normalizeOnSave":true}'::jsonb),
      v_now
    )
    ON CONFLICT (user_id) DO UPDATE SET
      daily_listening_goal_minutes = EXCLUDED.daily_listening_goal_minutes,
      default_playback_speed = EXCLUDED.default_playback_speed,
      auto_rewind_seconds = EXCLUDED.auto_rewind_seconds,
      cache_limit_mb = EXCLUDED.cache_limit_mb,
      theme_mode = EXCLUDED.theme_mode,
      offline_sync_wifi_only = EXCLUDED.offline_sync_wifi_only,
      show_mobile_data_meter = EXCLUDED.show_mobile_data_meter,
      audio_effects = EXCLUDED.audio_effects,
      updated_at = v_now;
  END IF;

  -- G. Opportunistic 90-day rolled-up playback_events retention cleanup (keeps 500 MB free DB cap safe at 5k users)
  IF random() < 0.01 THEN
    DELETE FROM public.playback_events
    WHERE user_id = v_user_id
      AND server_synced_at < (v_now - interval '90 days');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'server_time', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_bootstrap_user_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_bootstrap_user_workspace() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_pull_workspace_changes(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_pull_workspace_changes(timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_sync_workspace_delta(jsonb, jsonb, uuid[], text[], uuid[], jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_sync_workspace_delta(jsonb, jsonb, uuid[], text[], uuid[], jsonb, jsonb) TO authenticated, service_role;
