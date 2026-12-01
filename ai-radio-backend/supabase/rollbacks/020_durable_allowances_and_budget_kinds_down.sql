-- Reverses 020_durable_allowances_and_budget_kinds.sql. Set ALLOWANCE_STORE_MODE=report (or off) and LLM_BUDGET_MODE=report first:
-- in enforce mode the paid on-demand actions answer 503 while the allowance function is missing.
BEGIN;
DROP FUNCTION IF EXISTS public.allowance_take(date, text, text, text, integer, integer, integer, numeric, numeric);
DROP TABLE IF EXISTS public.allowance_client;
DROP TABLE IF EXISTS public.allowance_day;
DROP FUNCTION IF EXISTS public.llm_budget_add_kinds(date, integer, numeric, jsonb);
-- llm_budget_get goes back to the migration 014 version (no kinds key).
CREATE OR REPLACE FUNCTION public.llm_budget_get(p_day date)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE
AS $$ SELECT jsonb_build_object('calls', COALESCE(MAX(calls), 0), 'usd', COALESCE(MAX(cost_usd), 0)) FROM public.llm_budget_daily WHERE day = p_day; $$;
ALTER TABLE public.llm_budget_daily DROP COLUMN IF EXISTS kinds;
COMMIT;
