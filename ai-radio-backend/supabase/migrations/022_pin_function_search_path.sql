-- Supabase project AIRadio (lxtuvvsrtpoqgikbpasm): pins search_path on the 17 public functions the security advisor flagged as
-- role-mutable (lint 0011). Already applied on 2026-12-18 with apply_migration (pin_function_search_path_20261218);
-- this file keeps the repo in step with the database.
-- Search path: public, extensions, pg_temp (the schemas the API roles already use, minus "$user"; pg_temp last so a
-- temp table cannot shadow a real one). Each body was checked: every bare name was matched against the catalog and the
-- few hits read by hand; bare names resolve in public, extensions or pg_catalog, other schemas are written out
-- (auth.uid()), and no flagged function is fired by an auth or storage trigger.
-- Skipped, left unpinned: none.
-- Metadata only, safe to run more than once. Undo: ../rollbacks/022_pin_function_search_path_down.sql.

BEGIN;
ALTER FUNCTION public.cleanup_expired_linked_accounts() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.cleanup_expired_tokens() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.get_user_linked_accounts(p_user_email text) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.get_user_stats(user_uuid uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.increment_listener_count(station_id text) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.increment_play_count(episode_id text) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.is_token_expiring(p_user_email text, p_provider text) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_ask_episodes_updated_at() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_custom_source_timestamp() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_deep_dive_episodes_updated_at() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_live_station_timestamp() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_qa_session_timestamp() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_source_item_count() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_topic_episodes_updated_at() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_topic_requests_updated_at() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_topics_updated_at() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.update_updated_at_column() SET search_path = public, extensions, pg_temp;
COMMIT;
