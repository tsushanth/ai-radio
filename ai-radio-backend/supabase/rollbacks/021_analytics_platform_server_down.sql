-- Reverses 021_analytics_platform_server.sql. Delete the server rows first or the constraint cannot be re-added.
BEGIN;
DELETE FROM public.analytics_events WHERE platform = 'server';
ALTER TABLE public.analytics_events DROP CONSTRAINT IF EXISTS analytics_events_platform_check;
ALTER TABLE public.analytics_events
  ADD CONSTRAINT analytics_events_platform_check CHECK (platform = ANY (ARRAY['android'::text, 'web'::text, 'ios'::text]));
COMMIT;
