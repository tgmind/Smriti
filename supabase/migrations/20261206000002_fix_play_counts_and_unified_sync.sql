-- ============================================================================
-- SMRITI: FIX LIVE PLAY_COUNT SCHEMA PARITY & UNIFIED CROSS-DEVICE SYNC RPCS
-- Migration: 20261206000002_fix_play_counts_and_unified_sync.sql
-- ============================================================================

-- 1. Guarantee play_count & last_played_at columns exist on public.audio_items
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'audio_items'
      AND column_name = 'play_count'
  ) THEN
    ALTER TABLE public.audio_items
      ADD COLUMN play_count integer NOT NULL DEFAULT 0 CHECK (play_count >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'audio_items'
      AND column_name = 'last_played_at'
  ) THEN
    ALTER TABLE public.audio_items
      ADD COLUMN last_played_at timestamptz;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_audio_items_user_play_count
  ON public.audio_items(user_id, play_count DESC);

-- Ensure partial unique index for non-empty Drive File IDs exists
CREATE UNIQUE INDEX IF NOT EXISTS uq_audio_items_user_drive_file
  ON public.audio_items(user_id, google_drive_file_id)
  WHERE google_drive_file_id IS NOT NULL AND trim(google_drive_file_id) <> '';

-- 2. Harden atomic increment_audio_play_count (handles +1 listens & "Learned" 50-play jumps)
CREATE OR REPLACE FUNCTION public.increment_audio_play_count(
  p_audio_id uuid DEFAULT NULL,
  p_google_drive_file_id text DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_subject_name text DEFAULT NULL,
  p_duration_seconds numeric DEFAULT 0,
  p_increment integer DEFAULT 1
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_effective_id uuid;
  v_subject_id uuid;
  v_updated_count integer;
  v_drive_id text := NULLIF(trim(p_google_drive_file_id), '');
  v_clean_title text := coalesce(NULLIF(trim(p_title), ''), 'Untitled Note');
  v_inc integer := GREATEST(coalesce(p_increment, 1), 1);
  v_now timestamptz := now();
  v_study_date date := (v_now AT TIME ZONE 'UTC')::date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_subject_name IS NOT NULL AND trim(p_subject_name) <> '' THEN
    SELECT id INTO v_subject_id
    FROM public.subjects
    WHERE user_id = v_user_id
      AND lower(name) = lower(trim(p_subject_name))
      AND deleted_at IS NULL
    LIMIT 1;

    IF v_subject_id IS NULL THEN
      INSERT INTO public.subjects (user_id, name, color_hex, icon_name)
      VALUES (v_user_id, trim(p_subject_name), '#241F3B', 'BookOpen')
      RETURNING id INTO v_subject_id;
    END IF;
  END IF;

  IF p_audio_id IS NOT NULL THEN
    SELECT id, coalesce(subject_id, v_subject_id)
    INTO v_effective_id, v_subject_id
    FROM public.audio_items
    WHERE id = p_audio_id AND user_id = v_user_id
    LIMIT 1;
  END IF;

  IF v_effective_id IS NULL AND v_drive_id IS NOT NULL THEN
    SELECT id, coalesce(subject_id, v_subject_id)
    INTO v_effective_id, v_subject_id
    FROM public.audio_items
    WHERE google_drive_file_id = v_drive_id AND user_id = v_user_id
    LIMIT 1;
  END IF;

  IF v_effective_id IS NULL THEN
    SELECT id, coalesce(subject_id, v_subject_id)
    INTO v_effective_id, v_subject_id
    FROM public.audio_items
    WHERE user_id = v_user_id
      AND deleted_at IS NULL
      AND lower(trim(title)) = lower(v_clean_title)
      AND (subject_id IS NOT DISTINCT FROM v_subject_id OR v_subject_id IS NULL OR subject_id IS NULL)
    ORDER BY play_count DESC, updated_at DESC
    LIMIT 1;
  END IF;

  IF v_effective_id IS NOT NULL THEN
    UPDATE public.audio_items
    SET play_count = play_count + v_inc,
        subject_id = coalesce(subject_id, v_subject_id),
        google_drive_file_id = coalesce(google_drive_file_id, v_drive_id),
        last_played_at = v_now,
        last_listened_at = v_now,
        deleted_at = NULL,
        updated_at = v_now
    WHERE id = v_effective_id AND user_id = v_user_id
    RETURNING play_count INTO v_updated_count;
  ELSE
    INSERT INTO public.audio_items (
      id, user_id, subject_id, title, duration_seconds, google_drive_file_id,
      play_count, last_played_at, last_listened_at, deleted_at, created_at, updated_at
    ) VALUES (
      coalesce(p_audio_id, gen_random_uuid()),
      v_user_id,
      v_subject_id,
      v_clean_title,
      greatest(coalesce(p_duration_seconds, 0), 0),
      v_drive_id,
      v_inc,
      v_now,
      v_now,
      NULL,
      v_now,
      v_now
    )
    ON CONFLICT (user_id, google_drive_file_id)
      WHERE google_drive_file_id IS NOT NULL AND trim(google_drive_file_id) <> ''
    DO UPDATE SET
      play_count = public.audio_items.play_count + v_inc,
      last_played_at = v_now,
      last_listened_at = v_now,
      deleted_at = NULL,
      updated_at = v_now
    RETURNING play_count INTO v_updated_count;
  END IF;

  INSERT INTO public.daily_statistics (
    user_id, study_date, subject_id, total_listening_seconds, completed_plays
  ) VALUES (
    v_user_id, v_study_date, v_subject_id, 0, v_inc
  )
  ON CONFLICT (user_id, study_date, subject_id) DO UPDATE SET
    completed_plays = public.daily_statistics.completed_plays + v_inc;

  RETURN v_updated_count;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_audio_play_count(uuid, text, text, text, numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_audio_play_count(uuid, text, text, text, numeric, integer) TO authenticated, service_role;

-- 3. Harden rpc_record_verified_listen against empty Drive ID strings and deleted subjects
CREATE OR REPLACE FUNCTION public.rpc_record_verified_listen(
  p_event_id uuid,
  p_audio_id uuid DEFAULT NULL,
  p_google_drive_file_id text DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_subject_name text DEFAULT NULL,
  p_duration_seconds numeric DEFAULT 0,
  p_device_id text DEFAULT NULL,
  p_start_ts timestamptz DEFAULT now(),
  p_end_ts timestamptz DEFAULT now(),
  p_actual_seconds numeric DEFAULT 0,
  p_completion_pct numeric DEFAULT 100,
  p_is_completed boolean DEFAULT true,
  p_speed numeric DEFAULT 1.0,
  p_client_recorded_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_blocked boolean := false;
  v_effective_audio_id uuid;
  v_subject_id uuid;
  v_existing_subject_id uuid;
  v_updated_play_count integer := 0;
  v_study_date date := (coalesce(p_client_recorded_at, now()) AT TIME ZONE 'UTC')::date;
  v_inserted_event_id uuid;
  v_drive_id text := NULLIF(trim(p_google_drive_file_id), '');
  v_clean_title text := coalesce(NULLIF(trim(p_title), ''), 'Untitled Note');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT coalesce(is_blocked, false) INTO v_is_blocked
  FROM public.profiles WHERE id = v_user_id;
  IF v_is_blocked THEN
    RAISE EXCEPTION 'Account suspended';
  END IF;

  IF p_actual_seconds IS NULL OR p_actual_seconds < 0 OR p_actual_seconds > 43200 THEN
    RAISE EXCEPTION 'Invalid listening duration';
  END IF;
  IF p_speed IS NULL OR p_speed < 0.5 OR p_speed > 3.0 THEN
    RAISE EXCEPTION 'Invalid playback speed';
  END IF;

  IF p_subject_name IS NOT NULL AND trim(p_subject_name) <> '' THEN
    SELECT id INTO v_subject_id
    FROM public.subjects
    WHERE user_id = v_user_id
      AND lower(name) = lower(trim(p_subject_name))
      AND deleted_at IS NULL
    LIMIT 1;

    IF v_subject_id IS NULL THEN
      INSERT INTO public.subjects (user_id, name, color_hex, icon_name)
      VALUES (v_user_id, trim(p_subject_name), '#241F3B', 'BookOpen')
      RETURNING id INTO v_subject_id;
    END IF;
  END IF;

  IF p_audio_id IS NOT NULL THEN
    SELECT id, subject_id, play_count
    INTO v_effective_audio_id, v_existing_subject_id, v_updated_play_count
    FROM public.audio_items
    WHERE id = p_audio_id AND user_id = v_user_id
    FOR UPDATE;
    IF FOUND THEN
      v_subject_id := coalesce(v_existing_subject_id, v_subject_id);
    END IF;
  END IF;

  IF v_effective_audio_id IS NULL AND v_drive_id IS NOT NULL THEN
    SELECT id, subject_id, play_count
    INTO v_effective_audio_id, v_existing_subject_id, v_updated_play_count
    FROM public.audio_items
    WHERE google_drive_file_id = v_drive_id AND user_id = v_user_id
    FOR UPDATE;
    IF FOUND THEN
      v_subject_id := coalesce(v_existing_subject_id, v_subject_id);
    END IF;
  END IF;

  IF v_effective_audio_id IS NULL THEN
    INSERT INTO public.audio_items (
      id, user_id, subject_id, title, duration_seconds,
      google_drive_file_id, play_count, created_at, updated_at
    ) VALUES (
      coalesce(p_audio_id, gen_random_uuid()),
      v_user_id,
      v_subject_id,
      v_clean_title,
      greatest(coalesce(p_duration_seconds, 0), 0),
      v_drive_id,
      0,
      now(),
      now()
    )
    ON CONFLICT (user_id, google_drive_file_id)
      WHERE google_drive_file_id IS NOT NULL AND trim(google_drive_file_id) <> ''
    DO UPDATE SET
      updated_at = now()
    RETURNING id INTO v_effective_audio_id;
  END IF;

  INSERT INTO public.playback_events (
    id, user_id, audio_id, device_id, start_timestamp, end_timestamp,
    actual_listening_duration_seconds, completion_percentage, is_completed_play,
    playback_speed, client_recorded_at, server_synced_at
  ) VALUES (
    coalesce(p_event_id, gen_random_uuid()),
    v_user_id,
    v_effective_audio_id,
    p_device_id,
    coalesce(p_start_ts, now()),
    coalesce(p_end_ts, now()),
    round(p_actual_seconds::numeric, 2),
    greatest(0, least(100, round(coalesce(p_completion_pct, 100)::numeric, 2))),
    coalesce(p_is_completed, true),
    round(coalesce(p_speed, 1.0)::numeric, 2),
    coalesce(p_client_recorded_at, now()),
    now()
  )
  ON CONFLICT (id) DO NOTHING
  RETURNING id INTO v_inserted_event_id;

  IF v_inserted_event_id IS NULL THEN
    SELECT play_count INTO v_updated_play_count
    FROM public.audio_items WHERE id = v_effective_audio_id;

    RETURN jsonb_build_object(
      'deduplicated', true,
      'audio_id', v_effective_audio_id,
      'play_count', coalesce(v_updated_play_count, 0)
    );
  END IF;

  UPDATE public.audio_items
  SET play_count = play_count + (CASE WHEN coalesce(p_is_completed, true) THEN 1 ELSE 0 END),
      last_played_at = CASE WHEN coalesce(p_is_completed, true) THEN now() ELSE last_played_at END,
      last_listened_at = greatest(coalesce(last_listened_at, p_client_recorded_at), coalesce(p_client_recorded_at, now())),
      deleted_at = NULL,
      updated_at = now()
  WHERE id = v_effective_audio_id AND user_id = v_user_id
  RETURNING play_count INTO v_updated_play_count;

  INSERT INTO public.audio_statistics (
    audio_id, user_id, total_listening_seconds, play_count, completion_count,
    first_listened_at, last_listened_at, updated_at
  ) VALUES (
    v_effective_audio_id,
    v_user_id,
    round(p_actual_seconds::numeric, 2),
    1,
    CASE WHEN coalesce(p_is_completed, true) THEN 1 ELSE 0 END,
    coalesce(p_client_recorded_at, now()),
    coalesce(p_client_recorded_at, now()),
    now()
  )
  ON CONFLICT (audio_id) DO UPDATE SET
    total_listening_seconds = public.audio_statistics.total_listening_seconds + round(p_actual_seconds::numeric, 2),
    play_count = public.audio_statistics.play_count + 1,
    completion_count = public.audio_statistics.completion_count + (CASE WHEN coalesce(p_is_completed, true) THEN 1 ELSE 0 END),
    last_listened_at = greatest(public.audio_statistics.last_listened_at, coalesce(p_client_recorded_at, now())),
    updated_at = now();

  INSERT INTO public.daily_statistics (
    user_id, study_date, subject_id, total_listening_seconds, completed_plays
  ) VALUES (
    v_user_id,
    v_study_date,
    v_subject_id,
    round(p_actual_seconds::numeric, 2),
    CASE WHEN coalesce(p_is_completed, true) THEN 1 ELSE 0 END
  )
  ON CONFLICT (user_id, study_date, subject_id) DO UPDATE SET
    total_listening_seconds = public.daily_statistics.total_listening_seconds + round(p_actual_seconds::numeric, 2),
    completed_plays = public.daily_statistics.completed_plays + (CASE WHEN coalesce(p_is_completed, true) THEN 1 ELSE 0 END);

  RETURN jsonb_build_object(
    'deduplicated', false,
    'audio_id', v_effective_audio_id,
    'play_count', coalesce(v_updated_play_count, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_record_verified_listen(uuid, uuid, text, text, text, numeric, text, timestamptz, timestamptz, numeric, numeric, boolean, numeric, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_record_verified_listen(uuid, uuid, text, text, text, numeric, text, timestamptz, timestamptz, numeric, numeric, boolean, numeric, timestamptz) TO authenticated, service_role;

-- 4. Upgrade rpc_sync_workspace_delta:
--    - Adds fallback title+subject match so non-UUID local notes never duplicate
--    - Keeps play_count & last_played_at monotonically updated
--    - Supports optional monotonic daily_statistics sync (p_daily_stats)
DROP FUNCTION IF EXISTS public.rpc_sync_workspace_delta(jsonb, jsonb, uuid[], text[], uuid[], jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.rpc_sync_workspace_delta(
  p_subjects jsonb DEFAULT '[]'::jsonb,
  p_audio_upserts jsonb DEFAULT '[]'::jsonb,
  p_deleted_audio_ids uuid[] DEFAULT '{}'::uuid[],
  p_deleted_drive_ids text[] DEFAULT '{}'::text[],
  p_deleted_subject_ids uuid[] DEFAULT '{}'::uuid[],
  p_revisions jsonb DEFAULT '[]'::jsonb,
  p_settings jsonb DEFAULT NULL,
  p_daily_stats jsonb DEFAULT '[]'::jsonb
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
  v_stat jsonb;
  v_subject_id uuid;
  v_audio_id uuid;
  v_drive_id text;
  v_subject_name text;
  v_clean_title text;
  v_raw_uuid uuid;
  v_incoming_plays integer;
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

  -- D. Upsert audio items (UUID -> Drive File ID -> Title+Subject fallback; monotonic play_count)
  FOR v_aud IN SELECT * FROM jsonb_array_elements(coalesce(p_audio_upserts, '[]'::jsonb)) LOOP
    v_drive_id := NULLIF(trim(v_aud->>'google_drive_file_id'), '');
    v_subject_name := NULLIF(trim(v_aud->>'subject_name'), '');
    v_clean_title := coalesce(NULLIF(trim(v_aud->>'title'), ''), 'Untitled Note');
    v_subject_id := NULL;
    v_audio_id := NULL;
    v_incoming_plays := greatest(coalesce((v_aud->>'play_count')::integer, 0), 0);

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
    IF v_audio_id IS NULL THEN
      SELECT id INTO v_audio_id
      FROM public.audio_items
      WHERE user_id = v_user_id
        AND deleted_at IS NULL
        AND lower(trim(title)) = lower(v_clean_title)
        AND (subject_id IS NOT DISTINCT FROM v_subject_id OR v_subject_id IS NULL OR subject_id IS NULL)
      ORDER BY play_count DESC, updated_at DESC
      LIMIT 1;
    END IF;

    IF v_audio_id IS NOT NULL THEN
      UPDATE public.audio_items
      SET title = coalesce(NULLIF(trim(v_aud->>'title'), ''), title),
          subject_id = coalesce(v_subject_id, subject_id),
          google_drive_file_id = coalesce(google_drive_file_id, v_drive_id),
          duration_seconds = greatest(duration_seconds, coalesce((v_aud->>'duration_seconds')::numeric, 0)),
          file_size_bytes = greatest(file_size_bytes, coalesce((v_aud->>'file_size_bytes')::bigint, 0)),
          is_favorite = CASE WHEN v_aud ? 'is_favorite' THEN coalesce((v_aud->>'is_favorite')::boolean, is_favorite) ELSE is_favorite END,
          bookmarks = CASE
            WHEN v_aud ? 'bookmarks' AND jsonb_typeof(v_aud->'bookmarks') = 'array' THEN v_aud->'bookmarks'
            ELSE bookmarks
          END,
          play_count = greatest(play_count, v_incoming_plays),
          last_played_at = greatest(
            coalesce(last_played_at, 'epoch'::timestamptz),
            CASE
              WHEN v_incoming_plays > play_count THEN coalesce(NULLIF(v_aud->>'last_listened_at', '')::timestamptz, v_now)
              ELSE coalesce(NULLIF(v_aud->>'last_played_at', '')::timestamptz, 'epoch'::timestamptz)
            END
          ),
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
        bookmarks, play_count, last_played_at, last_listened_at, deleted_at, created_at, updated_at
      ) VALUES (
        coalesce(v_raw_uuid, gen_random_uuid()),
        v_user_id,
        v_subject_id,
        v_clean_title,
        greatest(coalesce((v_aud->>'duration_seconds')::numeric, 0), 0),
        coalesce(NULLIF(v_aud->>'source_type', ''), 'recorded'),
        coalesce(NULLIF(v_aud->>'file_format', ''), 'm4a'),
        v_drive_id,
        greatest(coalesce((v_aud->>'file_size_bytes')::bigint, 0), 0),
        coalesce((v_aud->>'audio_enhancement_applied')::boolean, false),
        coalesce((v_aud->>'is_favorite')::boolean, false),
        CASE WHEN jsonb_typeof(v_aud->'bookmarks') = 'array' THEN v_aud->'bookmarks' ELSE '[]'::jsonb END,
        v_incoming_plays,
        CASE WHEN v_incoming_plays > 0 THEN coalesce(NULLIF(v_aud->>'last_listened_at', '')::timestamptz, v_now) ELSE NULL END,
        NULLIF(v_aud->>'last_listened_at', '')::timestamptz,
        NULL,
        coalesce(NULLIF(v_aud->>'created_at', '')::timestamptz, v_now),
        v_now
      );
    END IF;
  END LOOP;

  -- E. Upsert spaced-repetition reviews (only UUID items)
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

  -- G. Monotonic daily_statistics upsert if provided
  FOR v_stat IN SELECT * FROM jsonb_array_elements(coalesce(p_daily_stats, '[]'::jsonb)) LOOP
    CONTINUE WHEN NULLIF(trim(v_stat->>'study_date'), '') IS NULL;
    INSERT INTO public.daily_statistics (
      user_id, study_date, subject_id, total_listening_seconds, completed_plays, assessments_taken, successful_recalls
    ) VALUES (
      v_user_id,
      (v_stat->>'study_date')::date,
      NULL,
      greatest(coalesce((v_stat->>'total_listening_seconds')::numeric, 0), 0),
      greatest(coalesce((v_stat->>'completed_plays')::integer, 0), 0),
      greatest(coalesce((v_stat->>'assessments_taken')::integer, 0), 0),
      greatest(coalesce((v_stat->>'successful_recalls')::integer, 0), 0)
    )
    ON CONFLICT (user_id, study_date, subject_id) DO UPDATE SET
      total_listening_seconds = greatest(public.daily_statistics.total_listening_seconds, EXCLUDED.total_listening_seconds),
      completed_plays = greatest(public.daily_statistics.completed_plays, EXCLUDED.completed_plays),
      assessments_taken = greatest(public.daily_statistics.assessments_taken, EXCLUDED.assessments_taken),
      successful_recalls = greatest(public.daily_statistics.successful_recalls, EXCLUDED.successful_recalls);
  END LOOP;

  -- H. Opportunistic 90-day rolled-up playback_events retention cleanup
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

REVOKE ALL ON FUNCTION public.rpc_sync_workspace_delta(jsonb, jsonb, uuid[], text[], uuid[], jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_sync_workspace_delta(jsonb, jsonb, uuid[], text[], uuid[], jsonb, jsonb, jsonb) TO authenticated, service_role;

-- Reload PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
