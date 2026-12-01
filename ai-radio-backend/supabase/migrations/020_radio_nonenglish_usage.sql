-- PROPOSED, NOT APPLIED. Review, then apply by hand in the AIRadio Supabase project BEFORE enabling any radio language.
--
-- Why: the non-English radio playlists (docs/RADIO_NONENGLISH.md) have their own hard daily budget (at most USD 2 a day booked for all
-- languages together, plus a per-language ceiling and an episode cap) and their own cost telemetry. This migration adds ONLY new
-- objects: two tables and seven functions. It does not touch language_flags, language_usage_daily, language_breaker or any function of
-- migrations 013 to 019, so the podcast languages are unaffected.
--
-- Without this migration the radio fails CLOSED: the budget cannot be read, so nothing is reserved and nothing is generated.
--
-- Money is stored in micro-USD (1 USD = 1,000,000) as integers. "Booked" = speech characters at the tier's list price (counted per HTTP
-- attempt, retries included) + script model calls at the cost the call reported. A row with language '*' holds flags for the whole
-- radio (budget alerts sent, ceiling tripped); real languages hold their own counters and flags ('tripped', alert marks).
--
-- Access: service role only (same lockdown as migrations 010, 011, 013, 014 and 015): RLS on, every privilege taken from anon /
-- authenticated / PUBLIC, functions executable by service_role only.
-- Retention: one small row per language per UTC day.
--
-- Verify afterwards (no rows expected for anon / authenticated):
--   SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--   WHERE table_schema = 'public' AND table_name IN ('radio_usage_daily','radio_control') AND grantee IN ('anon','authenticated','PUBLIC');
--
-- ROLLBACK: supabase/rollbacks/020_radio_nonenglish_usage_down.sql (the backend then cannot reserve budget: radio generation stops).

BEGIN;

CREATE TABLE IF NOT EXISTS public.radio_usage_daily (
  day            date    NOT NULL,
  language       text    NOT NULL,
  episodes       integer NOT NULL DEFAULT 0 CHECK (episodes >= 0),     -- attempts started and not skipped (capped at twice the episode cap)
  ok             integer NOT NULL DEFAULT 0 CHECK (ok >= 0),           -- saved as playable
  failed         integer NOT NULL DEFAULT 0 CHECK (failed >= 0),       -- technical failure, nothing published
  skipped        integer NOT NULL DEFAULT 0 CHECK (skipped >= 0),      -- no native sources / speech unavailable: nothing spent
  gate_fail      integer NOT NULL DEFAULT 0 CHECK (gate_fail >= 0),    -- rejected by the publish gates (language-level: wrong language, bad audio), nothing published
  rejected       integer NOT NULL DEFAULT 0 CHECK (rejected >= 0),     -- rejected for CONTENT (deny-list, host name): nothing published, ignored by the breaker
  tts_chars      bigint  NOT NULL DEFAULT 0 CHECK (tts_chars >= 0),
  tts_micro      bigint  NOT NULL DEFAULT 0 CHECK (tts_micro >= 0),
  llm_calls      integer NOT NULL DEFAULT 0 CHECK (llm_calls >= 0),
  llm_micro      bigint  NOT NULL DEFAULT 0 CHECK (llm_micro >= 0),
  reserved_micro bigint  NOT NULL DEFAULT 0 CHECK (reserved_micro >= 0), -- held for episodes in flight
  marks          text[]  NOT NULL DEFAULT '{}',                          -- 'tripped', 'alert_warn', 'alert_cap'
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, language)
);

-- Operator pause for all non-English radio generation (the env kill switch RADIO_NONEN=off needs no table).
CREATE TABLE IF NOT EXISTS public.radio_control (
  name       text PRIMARY KEY CHECK (name = 'pause'),
  paused     boolean NOT NULL DEFAULT false,
  reason     text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.radio_control (name) VALUES ('pause') ON CONFLICT (name) DO NOTHING;

-- Atomically holds p_est_micro for one episode. Refuses (and holds nothing) when the radio or the language has tripped, the language is
-- at its episode cap (successes) or attempt cap, or booked + held + estimate would pass the global or the language ceiling.
CREATE OR REPLACE FUNCTION public.radio_usage_reserve(p_day date, p_language text, p_est_micro bigint, p_lang_cap_micro bigint, p_global_cap_micro bigint, p_episode_cap integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r        public.radio_usage_daily%ROWTYPE;
  g_marks  text[];
  g_booked bigint;
  g_held   bigint;
  l_booked bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('radio_usage_reserve'));
  INSERT INTO public.radio_usage_daily (day, language) VALUES (p_day, '*') ON CONFLICT (day, language) DO NOTHING;
  INSERT INTO public.radio_usage_daily (day, language) VALUES (p_day, p_language) ON CONFLICT (day, language) DO NOTHING;
  SELECT marks INTO g_marks FROM public.radio_usage_daily WHERE day = p_day AND language = '*';
  SELECT * INTO r FROM public.radio_usage_daily WHERE day = p_day AND language = p_language;
  SELECT COALESCE(SUM(tts_micro + llm_micro), 0), COALESCE(SUM(reserved_micro), 0) INTO g_booked, g_held
    FROM public.radio_usage_daily WHERE day = p_day AND language <> '*';
  l_booked := r.tts_micro + r.llm_micro;
  IF 'tripped' = ANY (g_marks) THEN RETURN jsonb_build_object('ok', false, 'reason', 'global_tripped', 'lang_booked', l_booked, 'global_booked', g_booked); END IF;
  IF 'tripped' = ANY (r.marks) THEN RETURN jsonb_build_object('ok', false, 'reason', 'language_tripped', 'lang_booked', l_booked, 'global_booked', g_booked); END IF;
  -- the cap counts SUCCESSES, so a topic that was rejected can be retried later the same day; attempts are bounded at twice the cap
  IF r.ok >= p_episode_cap OR r.episodes >= 2 * p_episode_cap THEN RETURN jsonb_build_object('ok', false, 'reason', 'episode_cap', 'lang_booked', l_booked, 'global_booked', g_booked); END IF;
  IF g_booked + g_held + p_est_micro > p_global_cap_micro THEN RETURN jsonb_build_object('ok', false, 'reason', 'global_cap', 'lang_booked', l_booked, 'global_booked', g_booked); END IF;
  IF l_booked + r.reserved_micro + p_est_micro > p_lang_cap_micro THEN RETURN jsonb_build_object('ok', false, 'reason', 'language_cap', 'lang_booked', l_booked, 'global_booked', g_booked); END IF;
  UPDATE public.radio_usage_daily SET episodes = episodes + 1, reserved_micro = reserved_micro + p_est_micro, updated_at = now() WHERE day = p_day AND language = p_language;
  RETURN jsonb_build_object('ok', true, 'lang_booked', l_booked, 'global_booked', g_booked);
END;
$$;

-- Books spend as it happens; returns the language's and the whole radio's booked micro-USD for the day.
CREATE OR REPLACE FUNCTION public.radio_usage_spend(p_day date, p_language text, p_tts_chars bigint, p_tts_micro bigint, p_llm_calls integer, p_llm_micro bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l_booked bigint;
  g_booked bigint;
BEGIN
  INSERT INTO public.radio_usage_daily AS u (day, language, tts_chars, tts_micro, llm_calls, llm_micro)
  VALUES (p_day, p_language, GREATEST(p_tts_chars, 0), GREATEST(p_tts_micro, 0), GREATEST(p_llm_calls, 0), GREATEST(p_llm_micro, 0))
  ON CONFLICT (day, language) DO UPDATE SET
    tts_chars = u.tts_chars + GREATEST(p_tts_chars, 0), tts_micro = u.tts_micro + GREATEST(p_tts_micro, 0),
    llm_calls = u.llm_calls + GREATEST(p_llm_calls, 0), llm_micro = u.llm_micro + GREATEST(p_llm_micro, 0), updated_at = now()
  RETURNING u.tts_micro + u.llm_micro INTO l_booked;
  SELECT COALESCE(SUM(tts_micro + llm_micro), 0) INTO g_booked FROM public.radio_usage_daily WHERE day = p_day AND language <> '*';
  RETURN jsonb_build_object('lang_booked', l_booked, 'global_booked', g_booked);
END;
$$;

-- Ends an episode: releases the hold, records the outcome. 'skipped' also gives the episode slot back. Returns the language's row.
CREATE OR REPLACE FUNCTION public.radio_usage_settle(p_day date, p_language text, p_hold_micro bigint, p_outcome text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.radio_usage_daily%ROWTYPE;
BEGIN
  IF p_outcome NOT IN ('ok', 'failed', 'skipped', 'gate_fail', 'rejected') THEN RAISE EXCEPTION 'bad outcome %', p_outcome; END IF;
  INSERT INTO public.radio_usage_daily (day, language) VALUES (p_day, p_language) ON CONFLICT (day, language) DO NOTHING;
  UPDATE public.radio_usage_daily SET
    reserved_micro = GREATEST(reserved_micro - GREATEST(p_hold_micro, 0), 0),
    ok        = ok        + CASE WHEN p_outcome = 'ok' THEN 1 ELSE 0 END,
    failed    = failed    + CASE WHEN p_outcome = 'failed' THEN 1 ELSE 0 END,
    skipped   = skipped   + CASE WHEN p_outcome = 'skipped' THEN 1 ELSE 0 END,
    gate_fail = gate_fail + CASE WHEN p_outcome = 'gate_fail' THEN 1 ELSE 0 END,
    rejected  = rejected  + CASE WHEN p_outcome = 'rejected' THEN 1 ELSE 0 END,
    episodes  = CASE WHEN p_outcome = 'skipped' THEN GREATEST(episodes - 1, 0) ELSE episodes END,
    updated_at = now()
  WHERE day = p_day AND language = p_language
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END;
$$;

-- The day: {"es": {row}, "pt": {row}, "*": {row}, ...}
CREATE OR REPLACE FUNCTION public.radio_usage_get(p_day date)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
  SELECT COALESCE(jsonb_object_agg(language, to_jsonb(u) - 'day' - 'language' - 'updated_at'), '{}'::jsonb) FROM public.radio_usage_daily u WHERE day = p_day;
$$;

-- True for exactly the first caller per (day, language, key): used for the 'tripped' flag and the alert marks.
CREATE OR REPLACE FUNCTION public.radio_usage_mark(p_day date, p_language text, p_key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  INSERT INTO public.radio_usage_daily (day, language) VALUES (p_day, p_language) ON CONFLICT (day, language) DO NOTHING;
  UPDATE public.radio_usage_daily SET marks = array_append(marks, p_key), updated_at = now()
  WHERE day = p_day AND language = p_language AND NOT (p_key = ANY (marks));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.radio_control_get()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
  SELECT jsonb_build_object('paused', paused, 'reason', reason) FROM public.radio_control WHERE name = 'pause';
$$;

CREATE OR REPLACE FUNCTION public.radio_control_set(p_paused boolean, p_reason text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE public.radio_control SET paused = p_paused, reason = CASE WHEN p_paused THEN p_reason ELSE NULL END, updated_at = now() WHERE name = 'pause';
$$;

ALTER TABLE public.radio_usage_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radio_control     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.radio_usage_daily, public.radio_control FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.radio_usage_reserve(date, text, bigint, bigint, bigint, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radio_usage_spend(date, text, bigint, bigint, integer, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radio_usage_settle(date, text, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radio_usage_get(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radio_usage_mark(date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radio_control_get() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radio_control_set(boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radio_usage_reserve(date, text, bigint, bigint, bigint, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.radio_usage_spend(date, text, bigint, bigint, integer, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.radio_usage_settle(date, text, bigint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.radio_usage_get(date) TO service_role;
GRANT EXECUTE ON FUNCTION public.radio_usage_mark(date, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.radio_control_get() TO service_role;
GRANT EXECUTE ON FUNCTION public.radio_control_set(boolean, text) TO service_role;

COMMIT;
