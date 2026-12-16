-- Audexa product analytics: ready-to-run queries over public.analytics_events (summaries read the view analytics_events_real).
-- Run in the Supabase SQL editor (service role). Days are UTC. Time ranges are the last 30 days unless stated.
-- Only meaningful after migration 011 is applied and ANALYTICS_ENABLED is on. Numbers count installs (random per-install ids),
-- not people: a reinstall, a cleared browser or an opt-out reset creates a new id.
--
-- Summaries read public.analytics_events_real (migration 019): installs that ever sent test_device: true are left out.
-- Testers whose client does not send the flag (every Android release up to 12.13.2) are still counted. To exclude more installs, add
--   AND install_id NOT IN (...)
-- To see what is being left out: SELECT count(DISTINCT install_id) FROM public.analytics_events WHERE is_test;

-- 1. Daily active installs, by platform -----------------------------------------------------------------------------------
SELECT day, platform, count(DISTINCT install_id) AS active_installs
FROM public.analytics_events_real
WHERE name = 'app_open' AND day >= current_date - 30
GROUP BY day, platform
ORDER BY day DESC, platform;

-- 2. Install -> first play funnel (by day of first app_open) ---------------------------------------------------------------
-- "Reached first play" = a first_play_start event from the same install on or after the first app_open day.
WITH first_open AS (
  SELECT install_id, platform, min(day) AS first_day
  FROM public.analytics_events_real
  WHERE name = 'app_open'
  GROUP BY install_id, platform
), first_play AS (
  SELECT install_id, min(day) AS play_day
  FROM public.analytics_events_real
  WHERE name = 'first_play_start'
  GROUP BY install_id
)
SELECT o.first_day,
       o.platform,
       count(*)                                                        AS new_installs,
       count(p.install_id)                                             AS reached_first_play,
       round(100.0 * count(p.install_id) / nullif(count(*), 0), 1)     AS pct_reached_first_play,
       count(*) FILTER (WHERE p.play_day = o.first_day)                AS played_same_day
FROM first_open o
LEFT JOIN first_play p ON p.install_id = o.install_id
WHERE o.first_day >= current_date - 30
GROUP BY o.first_day, o.platform
ORDER BY o.first_day DESC, o.platform;

-- 3. Listener-minutes per day by source and language ------------------------------------------------------------------------
-- seconds is reported in 30 s buckets (rounded down, the remainder carries to the next report), so this is accurate to
-- about half a minute per listening session.
SELECT day,
       props->>'source'   AS source,
       props->>'language' AS language,
       round(sum((props->>'seconds')::int) / 60.0, 1) AS listener_minutes,
       count(DISTINCT install_id)                     AS listening_installs
FROM public.analytics_events_real
WHERE name = 'listen_progress' AND day >= current_date - 30
GROUP BY day, source, language
ORDER BY day DESC, listener_minutes DESC;

-- 3b. Average listening per active listening install per day (minutes) -------------------------------------------------------
SELECT day,
       round(sum((props->>'seconds')::int) / 60.0 / nullif(count(DISTINCT install_id), 0), 1) AS avg_minutes_per_listening_install
FROM public.analytics_events_real
WHERE name = 'listen_progress' AND day >= current_date - 30
GROUP BY day
ORDER BY day DESC;

-- 4. D1 / D7 return, by first-open cohort day ------------------------------------------------------------------------------
-- D1 = opened the app the day after the first open; D7 = opened the app exactly 7 days after. Cohorts too recent to have
-- reached D1 / D7 are included: read only cohorts that are at least 1 / 7 days old.
WITH first_open AS (
  SELECT install_id, min(day) AS first_day
  FROM public.analytics_events_real
  WHERE name = 'app_open'
  GROUP BY install_id
), opens AS (
  SELECT DISTINCT install_id, day FROM public.analytics_events_real WHERE name = 'app_open'
)
SELECT f.first_day AS cohort_day,
       count(*)    AS installs,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM opens o WHERE o.install_id = f.install_id AND o.day = f.first_day + 1)) AS returned_d1,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM opens o WHERE o.install_id = f.install_id AND o.day = f.first_day + 7)) AS returned_d7,
       round(100.0 * count(*) FILTER (WHERE EXISTS (SELECT 1 FROM opens o WHERE o.install_id = f.install_id AND o.day = f.first_day + 1)) / count(*), 1) AS pct_d1,
       round(100.0 * count(*) FILTER (WHERE EXISTS (SELECT 1 FROM opens o WHERE o.install_id = f.install_id AND o.day = f.first_day + 7)) / count(*), 1) AS pct_d7
FROM first_open f
WHERE f.first_day >= current_date - 60
GROUP BY f.first_day
ORDER BY f.first_day DESC;

-- 5. Top topics -------------------------------------------------------------------------------------------------------------
-- Opens, listening minutes and distinct installs per topic (last 30 days). Radio listening has no topic id and is not here.
SELECT t.topic_id,
       t.opens,
       t.open_installs,
       coalesce(l.listener_minutes, 0)   AS listener_minutes,
       coalesce(l.listening_installs, 0) AS listening_installs
FROM (
  SELECT props->>'topic_id' AS topic_id, count(*) AS opens, count(DISTINCT install_id) AS open_installs
  FROM public.analytics_events_real
  WHERE name = 'topic_open' AND day >= current_date - 30
  GROUP BY 1
) t
LEFT JOIN (
  SELECT props->>'topic_id' AS topic_id,
         round(sum((props->>'seconds')::int) / 60.0, 1) AS listener_minutes,
         count(DISTINCT install_id) AS listening_installs
  FROM public.analytics_events_real
  WHERE name = 'listen_progress' AND props ? 'topic_id' AND day >= current_date - 30
  GROUP BY 1
) l USING (topic_id)
ORDER BY t.opens DESC
LIMIT 25;

-- 6. Languages: current spread and switches ----------------------------------------------------------------------------------
SELECT props->>'language' AS language, count(DISTINCT install_id) AS installs, round(sum((props->>'seconds')::int) / 60.0, 1) AS listener_minutes
FROM public.analytics_events_real
WHERE name = 'listen_progress' AND day >= current_date - 30
GROUP BY 1
ORDER BY listener_minutes DESC;

SELECT props->>'from' AS from_language, props->>'language' AS to_language, count(*) AS switches
FROM public.analytics_events_real
WHERE name = 'language_change' AND day >= current_date - 30
GROUP BY 1, 2
ORDER BY switches DESC;

-- 7. Generate Episode and Suggest-a-topic usage -------------------------------------------------------------------------------
SELECT day,
       count(*) FILTER (WHERE name = 'topic_generate_requested') AS generate_requested,
       count(*) FILTER (WHERE name = 'topic_generate_succeeded') AS generate_succeeded,
       count(*) FILTER (WHERE name = 'topic_generate_failed')    AS generate_failed,
       count(DISTINCT install_id) FILTER (WHERE name = 'topic_generate_requested') AS installs_generating,
       count(*) FILTER (WHERE name = 'topic_suggest_submitted')  AS suggestions_submitted,
       count(DISTINCT install_id) FILTER (WHERE name = 'topic_suggest_submitted') AS installs_suggesting
FROM public.analytics_events_real
WHERE name IN ('topic_generate_requested','topic_generate_succeeded','topic_generate_failed','topic_suggest_submitted')
  AND day >= current_date - 30
GROUP BY day
ORDER BY day DESC;

-- 7b. Share taps and shown errors -----------------------------------------------------------------------------------------------
SELECT name, coalesce(props->>'source', props->>'code') AS detail, count(*) AS n, count(DISTINCT install_id) AS installs
FROM public.analytics_events_real
WHERE name IN ('share_tap', 'error_shown') AND day >= current_date - 30
GROUP BY 1, 2
ORDER BY n DESC;

-- 8. Health of the pipeline itself ----------------------------------------------------------------------------------------------
-- Rows per day and distinct installs: a sudden drop to zero means the kill switch is off, the migration is missing or clients are blocked.
SELECT received_at::date AS received_day, count(*) AS rows, count(DISTINCT install_id) AS installs, max(received_at) AS last_received
FROM public.analytics_events_real
WHERE received_at >= now() - interval '14 days'
GROUP BY 1
ORDER BY 1 DESC;

-- 9. Retention: delete rows older than 180 days (the backend does this daily while ANALYTICS_ENABLED is on) ----------------------------
-- DELETE FROM public.analytics_events WHERE day < (now() AT TIME ZONE 'utc')::date - 180;

-- 10. Erase one install (only possible if you are given the install id; the id is never linked to an account, so there is no lookup by person) ---------
-- DELETE FROM public.analytics_events WHERE install_id = '00000000-0000-0000-0000-000000000000';

-- 11. Non-English listening (es, pt, de and the rest): first plays, listener-minutes, installs ---------------------------------
-- first_play_start carries the language only when the app sends it (new clients); listen_progress always does.
SELECT day, props->>'language' AS language,
       count(DISTINCT install_id) FILTER (WHERE name = 'first_play_start') AS first_play_installs,
       count(DISTINCT install_id) FILTER (WHERE name = 'listen_progress')  AS listening_installs,
       round(sum((props->>'seconds')::int) FILTER (WHERE name = 'listen_progress') / 60.0, 1) AS listener_minutes
FROM public.analytics_events_real
WHERE name IN ('first_play_start', 'listen_progress') AND coalesce(props->>'language', 'en') <> 'en' AND day >= current_date - 30
GROUP BY day, language
ORDER BY day DESC, listener_minutes DESC NULLS LAST;

-- 11b. Return of language-changers: installs that switched TO a non-English language, and whether they listened or opened the app again later
WITH changed AS (
  SELECT install_id, props->>'language' AS to_language, min(day) AS change_day
  FROM public.analytics_events_real
  WHERE name = 'language_change' AND coalesce(props->>'language', 'en') <> 'en' AND day >= current_date - 60
  GROUP BY install_id, props->>'language'
)
SELECT c.to_language,
       count(*)                                                                                    AS changers,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.analytics_events_real e WHERE e.install_id = c.install_id
                                      AND e.name = 'listen_progress' AND e.props->>'language' = c.to_language AND e.day >= c.change_day)) AS listened_in_language,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.analytics_events_real e WHERE e.install_id = c.install_id
                                      AND e.name = 'app_open' AND e.day > c.change_day))           AS opened_again_after,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.analytics_events_real e WHERE e.install_id = c.install_id
                                      AND e.name = 'app_open' AND e.day >= c.change_day + 7))      AS opened_7_days_later
FROM changed c
GROUP BY c.to_language
ORDER BY changers DESC;

-- 12. Server-side extra-language events (platform 'server', is_test = true, so they are NOT in analytics_events_real) --------------
-- srv_lang_episode: one row per episode made or failed (props: language, topic_id, source batch|tap, outcome ok|failed, code, ms).
-- Per language, per day: made, failed, failure codes and the median time to make one.
SELECT day, props->>'language' AS language, props->>'source' AS source,
       count(*) FILTER (WHERE props->>'outcome' = 'ok')     AS made,
       count(*) FILTER (WHERE props->>'outcome' = 'failed') AS failed,
       round(100.0 * count(*) FILTER (WHERE props->>'outcome' = 'failed') / nullif(count(*), 0), 1) AS pct_failed,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'ms')::int) / 1000.0 AS median_seconds
FROM public.analytics_events
WHERE platform = 'server' AND name = 'srv_lang_episode' AND day >= current_date - 30
GROUP BY day, language, source
ORDER BY day DESC, language, source;

-- 12b. Why they fail (codes such as piper_busy, timeout, no_content), per language
SELECT props->>'language' AS language, coalesce(props->>'code', 'unknown') AS code, count(*) AS n, max(day) AS last_seen
FROM public.analytics_events
WHERE platform = 'server' AND name = 'srv_lang_episode' AND props->>'outcome' = 'failed' AND day >= current_date - 30
GROUP BY 1, 2
ORDER BY n DESC;

-- 12c. Daily spend line of the batch (props: spent_usd, cap_usd, episodes, failures, planned, made, failed, stopped) --------------
SELECT day, (props->>'spent_usd')::numeric AS spent_usd, (props->>'cap_usd')::numeric AS cap_usd,
       props->>'episodes' AS episodes, props->>'made' AS made, props->>'failed' AS failed, props->>'stopped' AS stopped_early
FROM public.analytics_events
WHERE platform = 'server' AND name = 'srv_lang_spend' AND day >= current_date - 30
ORDER BY day DESC, received_at DESC;

-- 12d. Language-change fallbacks served (what a listener got when today's episode in their language did not exist yet)
SELECT day, props->>'requested' AS requested, props->>'served' AS served, props->>'reason' AS reason,
       count(*) AS served_n, count(*) FILTER (WHERE (props->>'queued')::boolean) AS queued_n
FROM public.analytics_events
WHERE platform = 'server' AND name = 'srv_lang_fallback' AND day >= current_date - 30
GROUP BY 1, 2, 3, 4
ORDER BY day DESC, served_n DESC;

-- 13. Daily check: listening per language (episodes played and unique listeners per day) --------------------------------------------
-- Point a daily check at this. Source: the app's own events in analytics_events_real (test devices left out), so it is Android and web
-- listeners, not server rows. unique_listeners = installs with at least 30 s of listening that day in that language (any source);
-- episodes_played_30s_plus = listen_progress rows of source 'topic' (one per stop, plus one per 5 minutes of a long listen, so a
-- 2-3 minute episode is one row); episodes_started = first_audio ok (counts a start even if the listener left in under 30 s).
-- Station playlist plays (Android 12.14.0 and later) are source 'topic' with the station's language, so they are inside these numbers.
-- Baseline before the stations: 44 installs chose a non-English language in 28 days; 42 of those who changed language did not return (11b).
SELECT day,
       coalesce(props->>'language', 'en') AS language,
       count(DISTINCT install_id) FILTER (WHERE name = 'listen_progress')                                       AS unique_listeners,
       count(*) FILTER (WHERE name = 'listen_progress' AND props->>'source' = 'topic')                          AS episodes_played_30s_plus,
       count(*) FILTER (WHERE name = 'first_audio' AND props->>'outcome' = 'ok' AND props->>'source' = 'topic') AS episodes_started,
       round(coalesce(sum((props->>'seconds')::int) FILTER (WHERE name = 'listen_progress'), 0) / 60.0, 1)      AS listener_minutes
FROM public.analytics_events_real
WHERE name IN ('listen_progress', 'first_audio') AND day >= current_date - 28
GROUP BY day, language
ORDER BY day DESC, unique_listeners DESC, language;

-- 13b. Same, for the three station languages only, yesterday (UTC): one row each, zero when nobody listened (what a daily alert reads)
SELECT l.language,
       count(DISTINCT e.install_id) FILTER (WHERE e.name = 'listen_progress')                                   AS unique_listeners,
       count(*) FILTER (WHERE e.name = 'listen_progress' AND e.props->>'source' = 'topic')                      AS episodes_played_30s_plus
FROM (VALUES ('es'), ('pt'), ('de')) AS l(language)
LEFT JOIN public.analytics_events_real e
       ON e.day = (now() AT TIME ZONE 'utc')::date - 1 AND e.name IN ('listen_progress', 'first_audio') AND e.props->>'language' = l.language
GROUP BY l.language
ORDER BY l.language;

-- 13c. Is the measurement itself alive? Server rows per day (needs migration 021; first rows appear after the next 05:00 UTC batch)
SELECT day, count(*) AS server_rows, count(DISTINCT name) AS event_names
FROM public.analytics_events
WHERE platform = 'server' AND day >= current_date - 7
GROUP BY day ORDER BY day DESC;

-- 14. Live radio start, per app version. Target: under_3s_pct at 90 or more ------------------------------------------------------
-- Before the first Android version that sends test_device, most "no sound" rows come from automated devices that run the app
-- right after each upload to Google Play (checked 2026-12-15: 44 of 44 installs that never got sound). Do not read those versions
-- as listeners.
SELECT app_version,
       count(*)                                                                                                  AS starts,
       count(DISTINCT install_id)                                                                                AS installs,
       round(100.0 * count(*) FILTER (WHERE props->>'outcome' = 'ok' AND (props->>'ms')::int < 3000) / count(*), 1) AS under_3s_pct,
       count(*) FILTER (WHERE props->>'outcome' <> 'ok' AND (props->>'ms')::int >= 8000)                           AS no_sound_at_8s
FROM public.analytics_events_real
WHERE name = 'first_audio' AND platform = 'android' AND props->>'source' = 'radio' AND day >= current_date - 30
GROUP BY app_version
ORDER BY app_version DESC;

-- 15. Daily reminder: permission answers, then shown and tapped per day --------------------------------------------------------
SELECT props->>'asked_by' AS asked_by, props->>'result' AS result, count(*) AS answers, count(DISTINCT install_id) AS installs
FROM public.analytics_events_real
WHERE name = 'reminder_permission' AND day >= current_date - 30
GROUP BY 1, 2 ORDER BY 1, 2;

SELECT day,
       count(*) FILTER (WHERE name = 'reminder_shown')  AS shown,
       count(*) FILTER (WHERE name = 'reminder_tapped') AS tapped
FROM public.analytics_events_real
WHERE name IN ('reminder_shown', 'reminder_tapped') AND day >= current_date - 30
GROUP BY day ORDER BY day DESC;

-- 16. Cross-promotion: taps on "More from us" rows per target app, last 30 days ---------------------------------------------
SELECT props->>'target' AS target, props->>'placement' AS placement, count(*) AS taps, count(DISTINCT install_id) AS installs
FROM public.analytics_events_real
WHERE name = 'cross_promo_tap' AND day >= current_date - 30
GROUP BY 1, 2 ORDER BY taps DESC;
