-- SMRITI Platform v2.1: Audio Engineering Preferences, Mobile Data Telemetry Flag, & Bookmarks Schema
-- Additive, idempotent migration matching frontend types.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS show_mobile_data_meter boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS audio_effects jsonb NOT NULL DEFAULT '{"eqPreset":"voice_clarity","skipSilence":false,"loudnessBoost":false,"noiseReductionLevel":"balanced","normalizeOnSave":true}'::jsonb;

ALTER TABLE public.audio_items
  ADD COLUMN IF NOT EXISTS bookmarks jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS last_listened_at timestamptz;
