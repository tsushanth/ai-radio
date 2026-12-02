-- Server-side events (platform 'server': srv_lang_episode, srv_lang_fallback, srv_lang_spend) were rejected by the platform CHECK
-- (android | web | ios), so none ever reached analytics_events (checked 2026-12-02: 104 episodes made, 0 rows). Allow 'server'.
-- Those rows are written with is_test = true, so analytics_events_real (and every summary built on it) still leaves them out.
-- The public POST /api/events route validates platform itself and still refuses 'server'; only the backend inserts it directly.
-- Additive. Rollback: supabase/rollbacks/021_analytics_platform_server_down.sql

BEGIN;

ALTER TABLE public.analytics_events DROP CONSTRAINT IF EXISTS analytics_events_platform_check;
ALTER TABLE public.analytics_events
  ADD CONSTRAINT analytics_events_platform_check CHECK (platform = ANY (ARRAY['android'::text, 'web'::text, 'ios'::text, 'server'::text]));

COMMIT;
