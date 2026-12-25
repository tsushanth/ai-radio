-- Reverses 025_analytics_device_fields.sql. Roll the backend image back first (the new one writes these columns).
-- The view is put back exactly as migration 019 made it (outcome_checks() reads it), then the columns are dropped.
BEGIN;
DROP VIEW IF EXISTS public.analytics_events_real;
CREATE VIEW public.analytics_events_real WITH (security_invoker = true) AS
  SELECT e.id, e.received_at, e.install_id, e.platform, e.app_version, e.name, e.props, e.day
  FROM public.analytics_events e
  WHERE NOT EXISTS (SELECT 1 FROM public.analytics_events t WHERE t.is_test AND t.install_id = e.install_id);
REVOKE ALL ON public.analytics_events_real FROM anon, authenticated, PUBLIC;
GRANT SELECT ON public.analytics_events_real TO service_role;
ALTER TABLE public.analytics_events
  DROP COLUMN IF EXISTS device_model,
  DROP COLUMN IF EXISTS sdk_int,
  DROP COLUMN IF EXISTS installer,
  DROP COLUMN IF EXISTS is_test_lab,
  DROP COLUMN IF EXISTS robot_suspect,
  DROP COLUMN IF EXISTS prtest;
COMMIT;
