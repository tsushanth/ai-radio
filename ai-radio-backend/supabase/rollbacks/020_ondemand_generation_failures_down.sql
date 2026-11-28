-- Reverses 020_ondemand_generation_failures.sql. The backend then logs one warning and keeps writing only the log line.
BEGIN;
DROP VIEW IF EXISTS public.ondemand_failures_daily;
DROP TABLE IF EXISTS public.ondemand_generation_failures;
COMMIT;
