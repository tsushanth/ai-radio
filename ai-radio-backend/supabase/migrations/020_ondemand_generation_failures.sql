-- PROPOSED, NOT APPLIED. Review, then apply by hand. The backend works without it (it logs one warning and keeps writing the
-- `[ondemand_failure]` log line); apply it before or after deploying the backend that writes to it.
--
-- Why: when an on-demand request failed or was refused (language off, topic not offered in that language, caps, budget, no content,
-- speech, upload) nothing durable recorded WHY. Refusals left no row at all, and a failed topic_episodes row is overwritten by the
-- next retry of the same episode. This table keeps one row per failed or refused request, so "failures by cause by language" is one
-- SELECT (view ondemand_failures_daily).
--
-- Privacy: no user text, no install id, no user id, no IP address, no error message text. Only: kind, language, a catalogue topic id,
-- stage, a stable cause code, HTTP status, duration and retry count. The backend checks every value against a fixed shape before
-- inserting (src/lib/ondemandFailures.ts) and the CHECK constraints below repeat it.
--
-- Access: service role only (the backend inserts with the service key). Same lockdown as migrations 010, 011, 013 and 014: row-level
-- security ON with no policy, every privilege taken from anon / authenticated / PUBLIC, the view and the sequence included.
-- Retention: 180 days, by hand or from a cron:
--   DELETE FROM public.ondemand_generation_failures WHERE created_at < now() - interval '180 days';
--
-- Example, last 14 days, failures by cause by language:
--   SELECT cause_code, language, sum(failures) FROM public.ondemand_failures_daily
--   WHERE day >= current_date - 14 GROUP BY 1, 2 ORDER BY 3 DESC;
--
-- Verify afterwards (no rows expected for anon / authenticated):
--   SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--   WHERE table_schema = 'public' AND table_name IN ('ondemand_generation_failures', 'ondemand_failures_daily')
--     AND grantee IN ('anon','authenticated','PUBLIC');
--
-- ROLLBACK: see supabase/rollbacks/020_ondemand_generation_failures_down.sql

BEGIN;

CREATE TABLE IF NOT EXISTS public.ondemand_generation_failures (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  kind        text        NOT NULL CHECK (kind IN ('topic', 'ask', 'deep_dive')),
  language    text        CHECK (language IS NULL OR language ~ '^[a-z]{2,3}$'),
  topic_id    text        CHECK (topic_id IS NULL OR topic_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  stage       text        NOT NULL CHECK (stage IN ('request', 'gate', 'cap', 'queue', 'sources', 'script', 'tts', 'upload', 'save', 'unknown')),
  cause_code  text        NOT NULL CHECK (cause_code ~ '^[a-z0-9_]{1,40}$'),
  http_status integer     CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  duration_ms integer     CHECK (duration_ms IS NULL OR duration_ms >= 0),
  retry_count smallint    NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 20)
);

CREATE INDEX IF NOT EXISTS ondemand_generation_failures_created_idx ON public.ondemand_generation_failures (created_at);
CREATE INDEX IF NOT EXISTS ondemand_generation_failures_cause_idx   ON public.ondemand_generation_failures (cause_code, language);

-- Failures by day, kind, language, stage and cause (UTC days).
CREATE OR REPLACE VIEW public.ondemand_failures_daily WITH (security_invoker = true) AS
SELECT
  (created_at AT TIME ZONE 'utc')::date AS day,
  kind,
  coalesce(language, '-')               AS language,
  stage,
  cause_code,
  count(*)                              AS failures,
  count(DISTINCT topic_id)              AS topics,
  round(avg(duration_ms))::integer      AS avg_duration_ms,
  max(http_status)                      AS http_status,
  max(retry_count)                      AS max_retry_count
FROM public.ondemand_generation_failures
GROUP BY 1, 2, 3, 4, 5;

ALTER TABLE public.ondemand_generation_failures ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: with RLS on and no policy, anon and authenticated see and change nothing even if a grant slips back in.

REVOKE ALL ON public.ondemand_generation_failures FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.ondemand_failures_daily FROM anon, authenticated, PUBLIC;
DO $$
BEGIN
  IF to_regclass('public.ondemand_generation_failures_id_seq') IS NOT NULL THEN
    REVOKE ALL ON SEQUENCE public.ondemand_generation_failures_id_seq FROM anon, authenticated, PUBLIC;
  END IF;
END $$;

COMMIT;
