-- Reverses 022_language_interest.sql. Turn the backend's language-interest route off or roll the backend back first
-- (until then POST /api/language-interest answers 503 "storage unavailable", which clients ignore). DELETES every stored interest row.
BEGIN;
DROP VIEW IF EXISTS public.language_interest_by_language;
DROP FUNCTION IF EXISTS public.language_interest_claim(text, integer, boolean, integer, interval);
DROP FUNCTION IF EXISTS public.language_interest_upsert(text, uuid, uuid, boolean);
DROP TABLE IF EXISTS public.language_interest;
COMMIT;
