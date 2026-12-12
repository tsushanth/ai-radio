-- Assertions for 022_language_interest.sql. Run against a SCRATCH database only (never production): it writes and deletes its own rows.
--   createdb scratch && psql scratch -c "create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);"
--   psql scratch -v ON_ERROR_STOP=1 -f supabase/migrations/022_language_interest.sql -f supabase/tests/022_language_interest_test.sql
-- Prints PASS when every assertion holds; any failure raises an exception.
BEGIN;
INSERT INTO auth.users VALUES ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');

DO $$
DECLARE
  a uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  u1 uuid := '11111111-1111-1111-1111-111111111111';
  u2 uuid := '22222222-2222-2222-2222-222222222222';
  r jsonb; n integer;
BEGIN
  -- notify only goes false -> true
  ASSERT (public.language_interest_upsert('cs', NULL, a, false)->>'notify')::boolean = false, 'plain pick is notify=false';
  ASSERT (public.language_interest_upsert('cs', NULL, a, true)->>'notify')::boolean = true, 'tap sets notify';
  ASSERT (public.language_interest_upsert('cs', NULL, a, false)->>'notify')::boolean = true, 'later plain pick keeps notify';
  ASSERT (SELECT count(*) FROM public.language_interest WHERE install_id = a) = 1, 'one row per identity and language';
  -- another language and another identity are other rows
  PERFORM public.language_interest_upsert('ja', NULL, a, false);
  PERFORM public.language_interest_upsert('cs', u1, NULL, true);
  PERFORM public.language_interest_upsert('cs', u2, NULL, true);
  ASSERT (SELECT count(*) FROM public.language_interest) = 4, 'four rows';
  BEGIN PERFORM public.language_interest_upsert('cs', u1, NULL, false); ASSERT false, 'user id stored for a plain pick'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  BEGIN INSERT INTO public.language_interest (language, user_id) VALUES ('ko', u1); ASSERT false, 'table accepts a user row without opt-in'; EXCEPTION WHEN check_violation THEN NULL; END;
  -- exactly one identity, valid language
  BEGIN PERFORM public.language_interest_upsert('cs', u1, a, false); ASSERT false, 'both ids accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  BEGIN PERFORM public.language_interest_upsert('cs', NULL, NULL, false); ASSERT false, 'no id accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  BEGIN PERFORM public.language_interest_upsert('CS', NULL, a, false); ASSERT false, 'bad language accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  BEGIN INSERT INTO public.language_interest (language, user_id, install_id) VALUES ('cs', u1, a); ASSERT false, 'table accepts both ids'; EXCEPTION WHEN check_violation THEN NULL; END;
  -- claim: dry run lists, a real claim records the attempt, the same row is not taken twice in a day, notified rows are never taken
  SELECT count(*) INTO n FROM public.language_interest_claim('cs', 10, true);
  ASSERT n = 3, 'dry run lists the three notify rows';
  ASSERT (SELECT max(notify_attempts) FROM public.language_interest) = 0, 'dry run writes nothing';
  SELECT count(*) INTO n FROM public.language_interest_claim('cs', 1);
  ASSERT n = 1, 'limit is honoured';
  SELECT count(*) INTO n FROM public.language_interest_claim('cs', 10);
  ASSERT n = 2, 'the claimed row is not taken again';
  SELECT count(*) INTO n FROM public.language_interest_claim('cs', 10);
  ASSERT n = 0, 'nothing left today';
  UPDATE public.language_interest SET notify_attempted_at = now() - interval '2 days' WHERE notify AND language = 'cs';
  SELECT count(*) INTO n FROM public.language_interest_claim('cs', 10);
  ASSERT n = 3, 'retried after a day';
  UPDATE public.language_interest SET notified_at = now(), notify_status = 'sent', notify_attempted_at = now() - interval '2 days' WHERE notify AND language = 'cs';
  SELECT count(*) INTO n FROM public.language_interest_claim('cs', 10);
  ASSERT n = 0, 'sent rows are never taken';
  SELECT count(*) INTO n FROM public.language_interest_claim('ja', 10);
  ASSERT n = 0, 'rows without notify are never taken';
  -- owner view: counts only
  ASSERT (SELECT users FROM public.language_interest_by_language WHERE language = 'cs') = 2, 'view: users';
  ASSERT (SELECT installs FROM public.language_interest_by_language WHERE language = 'cs') = 1, 'view: installs';
  ASSERT (SELECT users_notify FROM public.language_interest_by_language WHERE language = 'cs') = 2, 'view: users_notify';
  ASSERT (SELECT installs_notify FROM public.language_interest_by_language WHERE language = 'cs') = 1, 'view: installs_notify';
  ASSERT (SELECT notified FROM public.language_interest_by_language WHERE language = 'cs') = 3, 'view: notified';
  UPDATE public.language_interest SET updated_at = now() - interval '40 days' WHERE language = 'ja';
  ASSERT (SELECT count(*) FROM public.language_interest_by_language WHERE language = 'ja') = 0, 'view: 30 day window';
  -- deleting the auth user removes the user's rows only
  DELETE FROM auth.users WHERE id = u1;
  ASSERT (SELECT count(*) FROM public.language_interest WHERE user_id = u1) = 0, 'cascade';
  ASSERT (SELECT count(*) FROM public.language_interest WHERE user_id = u2) = 1, 'other user untouched';
  -- lockdown: RLS on, no policies, nothing for anon / authenticated / PUBLIC
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.language_interest'::regclass), 'rls on';
  ASSERT (SELECT count(*) FROM pg_policies WHERE tablename = 'language_interest') = 0, 'no policies';
  ASSERT (SELECT count(*) FROM information_schema.role_table_grants WHERE table_name IN ('language_interest', 'language_interest_by_language') AND grantee IN ('anon', 'authenticated', 'PUBLIC')) = 0, 'no public grants';
  ASSERT NOT has_function_privilege('anon', 'public.language_interest_upsert(text,uuid,uuid,boolean)', 'EXECUTE'), 'anon cannot upsert';
  ASSERT NOT has_function_privilege('authenticated', 'public.language_interest_claim(text,integer,boolean,integer,interval)', 'EXECUTE'), 'authenticated cannot claim';
  ASSERT has_function_privilege('service_role', 'public.language_interest_upsert(text,uuid,uuid,boolean)', 'EXECUTE'), 'service role can upsert';
END $$;
ROLLBACK;
SELECT 'PASS' AS result;
