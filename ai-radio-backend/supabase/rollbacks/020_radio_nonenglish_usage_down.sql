-- Rollback of 020_radio_nonenglish_usage.sql. The backend then cannot reserve radio budget, so non-English radio generation stops
-- (fail closed); stored episodes keep playing. Nothing else uses these objects.
BEGIN;
DROP FUNCTION IF EXISTS public.radio_control_set(boolean, text);
DROP FUNCTION IF EXISTS public.radio_control_get();
DROP FUNCTION IF EXISTS public.radio_usage_mark(date, text, text);
DROP FUNCTION IF EXISTS public.radio_usage_get(date);
DROP FUNCTION IF EXISTS public.radio_usage_settle(date, text, bigint, text);
DROP FUNCTION IF EXISTS public.radio_usage_spend(date, text, bigint, bigint, integer, bigint);
DROP FUNCTION IF EXISTS public.radio_usage_reserve(date, text, bigint, bigint, bigint, integer);
DROP TABLE IF EXISTS public.radio_control;
DROP TABLE IF EXISTS public.radio_usage_daily;
COMMIT;
