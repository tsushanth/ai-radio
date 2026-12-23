-- Supabase project AIRadio (lxtuvvsrtpoqgikbpasm). "Ask the hosts" no longer fails a whole episode when a sentence states a number the
-- headlines do not support (owner, 2026-12-23): it drops those sentences and fails (could_not_ground) only when too little is left.
-- This column counts the dropped sentences per request so the change can be watched next to status / reason:
--   NULL = the request never reached the end of the script step (or ran before this change); 0 = clean script; N = sentences dropped.
--   On a could_not_ground row it holds the drop count of the refused attempt.
-- Additive, nullable, no default backfill. Applied 2026-12-23 through the Supabase management API, before the backend deploy that writes it (the store's update
-- would fail on an unknown column). Undo: ../rollbacks/024_ask_sentences_dropped_down.sql.
--
-- Watch:
--   SELECT date_trunc('day', created_at) d, status, reason, count(*), sum(sentences_dropped_ungrounded_numbers) dropped,
--          count(*) FILTER (WHERE sentences_dropped_ungrounded_numbers > 0) episodes_with_drops
--   FROM public.ask_episodes WHERE created_at > now() - interval '14 days' GROUP BY 1, 2, 3 ORDER BY 1 DESC;

BEGIN;
ALTER TABLE public.ask_episodes ADD COLUMN IF NOT EXISTS sentences_dropped_ungrounded_numbers INTEGER
  CHECK (sentences_dropped_ungrounded_numbers IS NULL OR sentences_dropped_ungrounded_numbers >= 0);
COMMIT;
