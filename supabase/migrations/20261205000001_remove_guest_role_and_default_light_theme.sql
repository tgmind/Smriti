-- Remove legacy 'guest' role fallback from check_my_status() and set user_settings.theme_mode default to 'light'

ALTER TABLE public.user_settings
  ALTER COLUMN theme_mode SET DEFAULT 'light';

UPDATE public.user_settings
SET theme_mode = 'light'
WHERE theme_mode = 'system';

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

  UPDATE public.profiles SET last_seen_at = now() WHERE id = v_user_id;

  RETURN jsonb_build_object(
    'is_blocked', coalesce(v_profile.is_blocked, false),
    'blocked_reason', v_profile.blocked_reason,
    'role', coalesce(v_profile.role, 'student'),
    'registered', true
  );
END;
$$;
