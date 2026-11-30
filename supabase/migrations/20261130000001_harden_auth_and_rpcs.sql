-- ============================================================================
-- SMRITI v2.0 SECURITY, AUTH & ATOMIC SYNC HARDENING MIGRATION
-- Migration: 20261130000001_harden_auth_and_rpcs.sql
-- ============================================================================

-- 1. REVOKE EXPOSED ANON ACCESS ON LEGACY PRIVILEGED RPCS
REVOKE ALL ON FUNCTION public.register_or_sync_student(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_user_status(text) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.register_or_sync_student(text, text, text);
DROP FUNCTION IF EXISTS public.check_user_status(text);

-- 2. PRIVATE ENCRYPTED DRIVE REFRESH TOKEN VAULT (SERVICE_ROLE ONLY)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

CREATE TABLE IF NOT EXISTS private.user_drive_tokens (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  encrypted_refresh_token text NOT NULL,
  token_iv text NOT NULL,
  google_email text,
  scope text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.user_drive_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.user_drive_tokens TO service_role;

-- 3. PREVENT CLIENT PRIVILEGE ESCALATION ON PUBLIC.PROFILES
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(auth.role(), ''),
    ''
  );
BEGIN
  IF v_jwt_role <> 'service_role'
     AND current_user NOT IN ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.role IS DISTINCT FROM 'student'
         OR coalesce(NEW.is_blocked, false)
         OR NEW.blocked_reason IS NOT NULL THEN
        RAISE EXCEPTION 'Forbidden: role and moderation fields can only be set by administrators';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.role IS DISTINCT FROM OLD.role
         OR NEW.is_blocked IS DISTINCT FROM OLD.is_blocked
         OR NEW.blocked_reason IS DISTINCT FROM OLD.blocked_reason THEN
        RAISE EXCEPTION 'Forbidden: role and moderation fields can only be changed by administrators';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_privilege_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_privilege_escalation
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- 3B. SERVICE_ROLE-ONLY VAULT RPCS (AVOIDS EXPOSING `private` SCHEMA IN POSTGREST)
CREATE OR REPLACE FUNCTION public.private_upsert_drive_token(
  p_user_id uuid,
  p_encrypted_refresh_token text,
  p_token_iv text,
  p_google_email text DEFAULT NULL,
  p_scope text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, public
AS $$
BEGIN
  INSERT INTO private.user_drive_tokens (
    user_id,
    encrypted_refresh_token,
    token_iv,
    google_email,
    scope,
    updated_at
  ) VALUES (
    p_user_id,
    p_encrypted_refresh_token,
    p_token_iv,
    p_google_email,
    coalesce(p_scope, 'https://www.googleapis.com/auth/drive.file'),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    encrypted_refresh_token = EXCLUDED.encrypted_refresh_token,
    token_iv = EXCLUDED.token_iv,
    google_email = coalesce(EXCLUDED.google_email, private.user_drive_tokens.google_email),
    scope = coalesce(EXCLUDED.scope, private.user_drive_tokens.scope),
    updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.private_get_drive_token(
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = private, public
AS $$
  SELECT jsonb_build_object(
    'encrypted_refresh_token', t.encrypted_refresh_token,
    'token_iv', t.token_iv,
    'google_email', t.google_email,
    'scope', t.scope,
    'updated_at', t.updated_at
  )
  FROM private.user_drive_tokens t
  WHERE t.user_id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION public.private_delete_drive_token(
  p_user_id uuid
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = private, public
AS $$
  DELETE FROM private.user_drive_tokens WHERE user_id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.private_upsert_drive_token(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.private_upsert_drive_token(uuid, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.private_get_drive_token(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.private_get_drive_token(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.private_delete_drive_token(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.private_delete_drive_token(uuid) TO service_role;

-- 4. SAFE JWT-SCOPED PROFILE SYNC & STATUS CHECK (NO ANON, NO AUTH.USERS INSERT)
CREATE OR REPLACE FUNCTION public.sync_my_profile(
  p_display_name text DEFAULT NULL,
  p_avatar_url text DEFAULT NULL,
  p_google_drive_connected boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_email text;
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_user_id;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;

  IF NOT FOUND THEN
    INSERT INTO public.profiles (
      id, email, display_name, avatar_url, google_drive_connected,
      is_blocked, role, last_seen_at, created_at, updated_at
    ) VALUES (
      v_user_id,
      coalesce(v_email, ''),
      coalesce(NULLIF(trim(p_display_name), ''), split_part(coalesce(v_email, 'student'), '@', 1)),
      NULLIF(trim(p_avatar_url), ''),
      coalesce(p_google_drive_connected, false),
      false,
      'student',
      now(),
      now(),
      now()
    )
    RETURNING * INTO v_profile;
  ELSE
    UPDATE public.profiles
    SET display_name = coalesce(NULLIF(trim(p_display_name), ''), display_name),
        avatar_url = coalesce(NULLIF(trim(p_avatar_url), ''), avatar_url),
        google_drive_connected = coalesce(p_google_drive_connected, google_drive_connected),
        last_seen_at = now(),
        updated_at = now()
    WHERE id = v_user_id
    RETURNING * INTO v_profile;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'profile_id', v_profile.id,
    'is_blocked', coalesce(v_profile.is_blocked, false),
    'blocked_reason', CASE WHEN coalesce(v_profile.is_blocked, false)
      THEN coalesce(v_profile.blocked_reason, 'Your student account has been suspended by the administrator.')
      ELSE NULL END,
    'role', coalesce(v_profile.role, 'student')
  );
END;
$$;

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
    RETURN jsonb_build_object('is_blocked', false, 'role', 'guest', 'registered', false);
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('is_blocked', false, 'role', 'student', 'registered', false);
  END IF;

  UPDATE public.profiles SET last_seen_at = now() WHERE id = v_user_id;

  RETURN jsonb_build_object(
    'is_blocked', coalesce(v_profile.is_blocked, false),
    'blocked_reason', v_profile.blocked_reason,
    'role', coalesce(v_profile.role, 'student'),
    'registered', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_my_profile(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_my_profile(text, text, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.check_my_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_my_status() TO authenticated, service_role;

-- 5. CLEAN PUBLIC HEALTH PING FOR KEEPALIVE (ZERO PII)
CREATE OR REPLACE FUNCTION public.rpc_health_ping()
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
AS $$
  SELECT jsonb_build_object('ok', true, 'ts', now());
$$;

GRANT EXECUTE ON FUNCTION public.rpc_health_ping() TO anon, authenticated, service_role;

-- 6. FIX DAILY_STATISTICS NULL SUBJECT COLLISIONS & CONSISTENT DEFAULT SUBJECT SEED
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'daily_statistics_user_id_study_date_subject_id_key'
      AND conrelid = 'public.daily_statistics'::regclass
  ) THEN
    -- Merge any pre-existing duplicate NULL subject rows before replacing constraint
    WITH ranked AS (
      SELECT id,
             first_value(id) OVER (PARTITION BY user_id, study_date ORDER BY id) AS keep_id,
             SUM(total_listening_seconds) OVER (PARTITION BY user_id, study_date) AS sum_sec,
             SUM(completed_plays) OVER (PARTITION BY user_id, study_date) AS sum_plays,
             SUM(assessments_taken) OVER (PARTITION BY user_id, study_date) AS sum_assess,
             SUM(successful_recalls) OVER (PARTITION BY user_id, study_date) AS sum_recalls
      FROM public.daily_statistics
      WHERE subject_id IS NULL
    )
    UPDATE public.daily_statistics d
    SET total_listening_seconds = r.sum_sec,
        completed_plays = r.sum_plays,
        assessments_taken = r.sum_assess,
        successful_recalls = r.sum_recalls
    FROM ranked r
    WHERE d.id = r.keep_id AND r.id = r.keep_id;

    DELETE FROM public.daily_statistics d
    USING (
      SELECT id, first_value(id) OVER (PARTITION BY user_id, study_date ORDER BY id) AS keep_id
      FROM public.daily_statistics
      WHERE subject_id IS NULL
    ) r
    WHERE d.id = r.id AND d.id <> r.keep_id;

    ALTER TABLE public.daily_statistics
      DROP CONSTRAINT daily_statistics_user_id_study_date_subject_id_key;
  END IF;
END $$;

ALTER TABLE public.daily_statistics
  DROP CONSTRAINT IF EXISTS uq_daily_statistics_user_date_subject_nulls;

ALTER TABLE public.daily_statistics
  ADD CONSTRAINT uq_daily_statistics_user_date_subject_nulls
  UNIQUE NULLS NOT DISTINCT (user_id, study_date, subject_id);

-- Align handle_new_user() trigger with frontend single 'General' folder
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, display_name, avatar_url)
  VALUES (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, 'student'), '@', 1)),
    new.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_settings (user_id)
  VALUES (new.id)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.subjects (user_id, name, icon_name, color_hex, description, sort_order)
  SELECT new.id, 'General', 'BookOpen', '#241F3B', 'General study & lecture notes', 1
  WHERE NOT EXISTS (
    SELECT 1 FROM public.subjects WHERE user_id = new.id
  );

  RETURN new;
END;
$$;

-- 7. UNIFIED IDEMPOTENT VERIFIED LISTEN RPC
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

  -- Resolve subject if provided
  IF p_subject_name IS NOT NULL AND trim(p_subject_name) <> '' THEN
    SELECT id INTO v_subject_id
    FROM public.subjects
    WHERE user_id = v_user_id AND lower(name) = lower(trim(p_subject_name))
    LIMIT 1;

    IF v_subject_id IS NULL THEN
      INSERT INTO public.subjects (user_id, name, color_hex, icon_name)
      VALUES (v_user_id, trim(p_subject_name), '#241F3B', 'BookOpen')
      RETURNING id INTO v_subject_id;
    END IF;
  END IF;

  -- Resolve or create audio_item row under lock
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

  IF v_effective_audio_id IS NULL AND p_google_drive_file_id IS NOT NULL AND trim(p_google_drive_file_id) <> '' THEN
    SELECT id, subject_id, play_count
    INTO v_effective_audio_id, v_existing_subject_id, v_updated_play_count
    FROM public.audio_items
    WHERE google_drive_file_id = trim(p_google_drive_file_id) AND user_id = v_user_id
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
      coalesce(NULLIF(trim(p_title), ''), 'Untitled Note'),
      greatest(coalesce(p_duration_seconds, 0), 0),
      NULLIF(trim(p_google_drive_file_id), ''),
      0,
      now(),
      now()
    )
    RETURNING id INTO v_effective_audio_id;
  END IF;

  -- Idempotent playback event insert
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

  -- Duplicate replay: return current state without re-incrementing
  IF v_inserted_event_id IS NULL THEN
    SELECT play_count INTO v_updated_play_count
    FROM public.audio_items WHERE id = v_effective_audio_id;

    RETURN jsonb_build_object(
      'deduplicated', true,
      'audio_id', v_effective_audio_id,
      'play_count', coalesce(v_updated_play_count, 0)
    );
  END IF;

  -- Atomic rollups
  UPDATE public.audio_items
  SET play_count = play_count + (CASE WHEN coalesce(p_is_completed, true) THEN 1 ELSE 0 END),
      last_played_at = CASE WHEN coalesce(p_is_completed, true) THEN now() ELSE last_played_at END,
      last_listened_at = greatest(coalesce(last_listened_at, p_client_recorded_at), coalesce(p_client_recorded_at, now())),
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

-- 8. SERVER-AUTHORITATIVE SM-2 RECALL REVIEW & WORKSPACE BOOTSTRAP
CREATE OR REPLACE FUNCTION public.rpc_submit_recall_review(
  p_revision_id uuid,
  p_rating integer,
  p_reviewed_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rev public.revision_schedule%ROWTYPE;
  v_ease numeric(4,2);
  v_reps integer;
  v_interval integer;
  v_status text;
  v_next_due date;
  v_subject_id uuid;
  v_study_date date := (coalesce(p_reviewed_at, now()) AT TIME ZONE 'UTC')::date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_rating IS NULL OR p_rating < 0 OR p_rating > 3 THEN
    RAISE EXCEPTION 'Rating must be between 0 and 3';
  END IF;

  SELECT * INTO v_rev
  FROM public.revision_schedule
  WHERE id = p_revision_id AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Revision item not found';
  END IF;

  IF p_rating < 2 THEN
    v_reps := 0;
    v_interval := 1;
    v_ease := greatest(1.30, v_rev.ease_factor - (CASE WHEN p_rating = 0 THEN 0.20 ELSE 0.14 END));
  ELSE
    v_reps := v_rev.repetition_count + 1;
    IF v_reps = 1 THEN
      v_interval := 1;
    ELSIF v_reps = 2 THEN
      v_interval := 6;
    ELSE
      v_interval := round(v_rev.interval_days * v_rev.ease_factor)::integer;
    END IF;
    v_ease := greatest(
      1.30,
      v_rev.ease_factor + (0.1 - (3 - p_rating) * (0.08 + (3 - p_rating) * 0.02))
    );
    IF p_rating = 3 THEN
      v_interval := greatest(v_interval, round(v_interval * 1.3)::integer);
    END IF;
  END IF;

  v_status := CASE
    WHEN v_reps >= 4 AND v_interval >= 21 THEN 'mastered'
    WHEN v_reps >= 1 THEN 'review'
    ELSE 'learning'
  END;
  v_next_due := v_study_date + v_interval;

  UPDATE public.revision_schedule
  SET ease_factor = v_ease,
      repetition_count = v_reps,
      interval_days = v_interval,
      last_rating = p_rating,
      last_reviewed_at = coalesce(p_reviewed_at, now()),
      next_review_due = v_next_due,
      status = v_status,
      updated_at = now()
  WHERE id = v_rev.id;

  SELECT subject_id INTO v_subject_id
  FROM public.audio_items WHERE id = v_rev.audio_id AND user_id = v_user_id;

  INSERT INTO public.daily_statistics (
    user_id, study_date, subject_id, assessments_taken, successful_recalls
  ) VALUES (
    v_user_id, v_study_date, v_subject_id, 1, CASE WHEN p_rating >= 2 THEN 1 ELSE 0 END
  )
  ON CONFLICT (user_id, study_date, subject_id) DO UPDATE SET
    assessments_taken = public.daily_statistics.assessments_taken + 1,
    successful_recalls = public.daily_statistics.successful_recalls + (CASE WHEN p_rating >= 2 THEN 1 ELSE 0 END);

  RETURN jsonb_build_object(
    'id', v_rev.id,
    'ease_factor', v_ease,
    'repetition_count', v_reps,
    'interval_days', v_interval,
    'next_review_due', v_next_due,
    'status', v_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_bootstrap_user_workspace()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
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

  SELECT to_jsonb(p.*) INTO v_profile FROM public.profiles p WHERE p.id = v_user_id;
  SELECT to_jsonb(s.*) INTO v_settings FROM public.user_settings s WHERE s.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(to_jsonb(sub.*) ORDER BY sub.sort_order), '[]'::jsonb)
  INTO v_subjects FROM public.subjects sub WHERE sub.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(to_jsonb(a.*) ORDER BY a.created_at DESC), '[]'::jsonb)
  INTO v_audio FROM public.audio_items a WHERE a.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(to_jsonb(r.*) ORDER BY r.next_review_due ASC), '[]'::jsonb)
  INTO v_revisions FROM public.revision_schedule r WHERE r.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(to_jsonb(d.*) ORDER BY d.study_date DESC), '[]'::jsonb)
  INTO v_daily FROM public.daily_statistics d
  WHERE d.user_id = v_user_id AND d.study_date >= ((now() AT TIME ZONE 'UTC')::date - interval '30 days')::date;

  RETURN jsonb_build_object(
    'profile', v_profile,
    'settings', v_settings,
    'subjects', v_subjects,
    'audio_items', v_audio,
    'revision_schedule', v_revisions,
    'daily_statistics', v_daily
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_submit_recall_review(uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_submit_recall_review(uuid, integer, timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_bootstrap_user_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_bootstrap_user_workspace() TO authenticated, service_role;
