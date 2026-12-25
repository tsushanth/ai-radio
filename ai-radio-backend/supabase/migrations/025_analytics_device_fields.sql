-- Device fields on analytics events (robot tagging, 2026-12-25), written by POST /api/events (src/lib/analytics.ts +
-- src/lib/deviceTags.ts). Contract: ~/.claude/threads/robot-tagging-1225.md.
--   device_model text, sdk_int int, installer text, is_test_lab bool, robot_suspect bool (server-recomputed), prtest bool.
-- Data added: phone model name, Android SDK level and the installing store package per event. No device id, advertising id
-- or account id is added. All columns nullable: rows from old app versions keep null and stay in the view.
-- analytics_events_real keeps its old rule (drop every row of an install that ever sent test_device) and now also drops robot
-- rows: robot_suspect, prtest, is_test_lab, or a known robot model. The six columns are appended to the view (same leading
-- columns, so outcome_checks() and the summaries keep working). security_invoker = on, service role only.
-- Additive, safe to run more than once. Apply BEFORE deploying the backend that writes these columns.
-- Rollback: supabase/rollbacks/025_analytics_device_fields_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.analytics_events
  ADD COLUMN IF NOT EXISTS device_model  text,
  ADD COLUMN IF NOT EXISTS sdk_int       integer,
  ADD COLUMN IF NOT EXISTS installer     text,
  ADD COLUMN IF NOT EXISTS is_test_lab   boolean,
  ADD COLUMN IF NOT EXISTS robot_suspect boolean,
  ADD COLUMN IF NOT EXISTS prtest        boolean;

-- Known robot models (Play pre-launch / Test Lab fleet, emulators). device_model may be Build.MODEL ("OnePlus8Pro") or
-- "<MANUFACTURER> <MODEL>" ("OnePlus OnePlus8Pro"): both forms match. Same rule as deviceTags.isKnownRobotModel.
CREATE OR REPLACE VIEW public.analytics_events_real WITH (security_invoker = on) AS
  SELECT e.id, e.received_at, e.install_id, e.platform, e.app_version, e.name, e.props, e.day,
         e.device_model, e.sdk_int, e.installer, e.is_test_lab, e.robot_suspect, e.prtest
  FROM public.analytics_events e
  WHERE NOT EXISTS (SELECT 1 FROM public.analytics_events t WHERE t.is_test AND t.install_id = e.install_id)
    AND NOT coalesce(e.robot_suspect, false)
    AND NOT coalesce(e.prtest, false)
    AND NOT coalesce(e.is_test_lab, false)
    AND NOT coalesce(
          (lower(e.device_model) ~ '(^| )(oneplus8pro|in2025|in2023)$' AND e.sdk_int = 30)
       OR (lower(e.device_model) ~ '(^| )pixel 8 pro$' AND e.sdk_int IN (30, 33, 35))
       OR lower(e.device_model) ~ '(^| )(hry-lx1t|a0001)$'
       OR e.device_model ILIKE ANY (ARRAY['sdk_gphone%', 'generic%', '%emulator%', 'qemu%', '% sdk_gphone%', '% generic%', '% qemu%']),
        false);

REVOKE ALL ON public.analytics_events_real FROM anon, authenticated, PUBLIC;
GRANT SELECT ON public.analytics_events_real TO service_role;

COMMIT;
