-- PROPOSED, NOT APPLIED. Review, then apply by hand BEFORE deploying the backend that reads it.
-- (Numbered 022 on purpose: two other open branches already hold 020 for their own tables, and 021 is left free for whichever of them renumbers.)
--
-- Why: the Android app lists languages that have no podcasts yet ("coming soon"). When someone picks one, POST /api/language-interest records the
-- interest, so we can tell the people who asked when the language is switched on, and so we can see which languages are worth enabling.
-- Nothing is sent by this migration or by the endpoint. The "now available" push is a separate job that is OFF (docs/LANGUAGE_INTEREST.md).
--
-- What is stored per row: the language code, EXACTLY ONE of user_id (the sign-in user's Supabase auth id; only for a person who tapped "Tell me when
-- it is available", never for a plain pick) or install_id (the random per-install id, for a plain pick or an opt-in made while signed out),
-- whether the person tapped that button (notify), and the bookkeeping of the "now available" message. No email address, no device token, no IP address. A signed-in row deliberately carries NO install_id, so this table never
-- joins an account to the anonymous analytics id (analytics_events.install_id).
--
-- Access: service role only. RLS ON with no policies, every privilege taken from anon / authenticated / PUBLIC (same lockdown as 010, 011, 015).
--
-- Account deletion: DELETE /api/user/:email removes the user's rows (services/user/account-deletion.ts); the foreign key to auth.users with
-- ON DELETE CASCADE is a second net for the same thing. Rows of an anonymous install cannot be tied to an account and are not account data.
--
-- Verify afterwards (no rows expected for anon / authenticated / PUBLIC):
--   SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--   WHERE table_schema = 'public' AND table_name IN ('language_interest','language_interest_by_language') AND grantee IN ('anon','authenticated','PUBLIC');
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.language_interest'::regclass;      -- true
--
-- ROLLBACK: supabase/rollbacks/022_language_interest_down.sql

BEGIN;

CREATE TABLE IF NOT EXISTS public.language_interest (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),              -- last time this person picked / tapped this language
  -- Shape only. WHICH codes are accepted is the backend's list (lib/languageInterest.ts), so adding a language needs no migration.
  language            text        NOT NULL CHECK (language ~ '^[a-z]{2,3}$'),
  user_id             uuid        REFERENCES auth.users (id) ON DELETE CASCADE,
  install_id          uuid,
  notify              boolean     NOT NULL DEFAULT false,              -- true only after the person tapped "Tell me when it is available"
  notified_at         timestamptz,                                     -- set when the "now available" push was sent
  notify_attempted_at timestamptz,                                     -- last time a send was started for this row
  notify_attempts     integer     NOT NULL DEFAULT 0 CHECK (notify_attempts >= 0),
  notify_status       text        CHECK (notify_status IN ('sent', 'push_off', 'no_device', 'failed')),
  CONSTRAINT language_interest_one_identity CHECK (num_nonnulls(user_id, install_id) = 1),
  -- Owner rule: an account is linked only to an explicit opt-in. A plain pick is kept by install id only, whatever session sent it.
  CONSTRAINT language_interest_user_only_with_notify CHECK (user_id IS NULL OR notify)
);

-- One row per person per language: the signed-in user when there is one, else the install.
CREATE UNIQUE INDEX IF NOT EXISTS language_interest_identity_language_uq
  ON public.language_interest ((COALESCE(user_id, install_id)), language);
CREATE INDEX IF NOT EXISTS language_interest_user_idx ON public.language_interest (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS language_interest_language_updated_idx ON public.language_interest (language, updated_at);
CREATE INDEX IF NOT EXISTS language_interest_pending_idx ON public.language_interest (language, id) WHERE notify AND notified_at IS NULL;

ALTER TABLE public.language_interest ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: with RLS on and no policy, anon and authenticated see and change nothing even if a grant slips back in.
REVOKE ALL ON public.language_interest FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF to_regclass('public.language_interest_id_seq') IS NOT NULL THEN
    REVOKE ALL ON SEQUENCE public.language_interest_id_seq FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- Records one pick. Exactly one of p_user_id / p_install_id must be set, and p_user_id only with p_notify = true. notify can only go false -> true, and only when the caller says true:
-- a later pick without the tap never switches it on, and nothing here ever switches it off. Returns {"notify": <value now stored>}.
CREATE OR REPLACE FUNCTION public.language_interest_upsert(p_language text, p_user_id uuid, p_install_id uuid, p_notify boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_notify boolean;
BEGIN
  IF p_language IS NULL OR p_language !~ '^[a-z]{2,3}$' THEN
    RAISE EXCEPTION 'invalid language' USING ERRCODE = '22023';
  END IF;
  IF num_nonnulls(p_user_id, p_install_id) <> 1 THEN
    RAISE EXCEPTION 'exactly one of user_id and install_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_user_id IS NOT NULL AND p_notify IS NOT TRUE THEN
    RAISE EXCEPTION 'a user id is only stored with an opt-in' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.language_interest AS li (language, user_id, install_id, notify)
  VALUES (p_language, p_user_id, p_install_id, COALESCE(p_notify, false))
  ON CONFLICT ((COALESCE(user_id, install_id)), language)
  DO UPDATE SET notify = li.notify OR EXCLUDED.notify, updated_at = now()
  RETURNING li.notify INTO v_notify;
  RETURN jsonb_build_object('notify', v_notify);
END;
$$;

-- The "now available" push job (OFF; see docs/LANGUAGE_INTEREST.md). Rows still to notify for a language: notify = true, never sent, fewer than
-- p_max_attempts tries, and not tried within p_retry_after. p_dry_run = true only lists them; otherwise the rows are claimed in the same statement
-- (attempt time and count recorded, FOR UPDATE SKIP LOCKED) so two runs at once never take the same row, and a crashed run leaves a row that is
-- retried after p_retry_after rather than sent twice at once.
CREATE OR REPLACE FUNCTION public.language_interest_claim(p_language text, p_limit integer, p_dry_run boolean DEFAULT false,
                                                          p_max_attempts integer DEFAULT 3, p_retry_after interval DEFAULT interval '1 day')
RETURNS TABLE (row_id bigint, row_user_id uuid, row_install_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 0 THEN
    RAISE EXCEPTION 'invalid limit' USING ERRCODE = '22023';
  END IF;
  IF p_dry_run THEN
    RETURN QUERY
      SELECT li.id, li.user_id, li.install_id FROM public.language_interest li
      WHERE li.language = p_language AND li.notify AND li.notified_at IS NULL AND li.notify_attempts < p_max_attempts
        AND (li.notify_attempted_at IS NULL OR li.notify_attempted_at < now() - p_retry_after)
      ORDER BY li.id LIMIT p_limit;
    RETURN;
  END IF;
  RETURN QUERY
    WITH picked AS (
      SELECT li.id FROM public.language_interest li
      WHERE li.language = p_language AND li.notify AND li.notified_at IS NULL AND li.notify_attempts < p_max_attempts
        AND (li.notify_attempted_at IS NULL OR li.notify_attempted_at < now() - p_retry_after)
      ORDER BY li.id LIMIT p_limit FOR UPDATE SKIP LOCKED
    )
    UPDATE public.language_interest u
       SET notify_attempted_at = now(), notify_attempts = u.notify_attempts + 1
      FROM picked WHERE u.id = picked.id
    RETURNING u.id, u.user_id, u.install_id;
END;
$$;

-- Owner view: how many distinct signed-in users and anonymous installs picked each language in the last 30 days, and how many of them asked to
-- be told. Counts only: no identifiers. A row counts while its last pick (updated_at) is inside the window.
CREATE OR REPLACE VIEW public.language_interest_by_language WITH (security_invoker = true) AS
  SELECT
    language,
    count(DISTINCT user_id)                              AS users,
    count(DISTINCT install_id)                           AS installs,
    count(DISTINCT user_id)    FILTER (WHERE notify)     AS users_notify,
    count(DISTINCT install_id) FILTER (WHERE notify)     AS installs_notify,
    count(*) FILTER (WHERE notified_at IS NOT NULL)      AS notified,
    max(updated_at)::date                                AS last_pick_day
  FROM public.language_interest
  WHERE updated_at >= now() - interval '30 days'
  GROUP BY language;

REVOKE ALL ON public.language_interest_by_language FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.language_interest_by_language TO service_role;

REVOKE ALL ON FUNCTION public.language_interest_upsert(text, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.language_interest_claim(text, integer, boolean, integer, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.language_interest_upsert(text, uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.language_interest_claim(text, integer, boolean, integer, interval) TO service_role;

COMMIT;
