# Cost guard: durable allowances, a partitioned daily model budget, a kill switch

Backend only (`ai-radio-backend`). Migration `supabase/migrations/020_durable_allowances_and_budget_kinds.sql` is a file, not applied.
Every new control defaults to report mode or off: merging and deploying changes nothing for users until a flag is set.

## What was wrong before

- The daily on-demand allowances (`lib/dailyAllowance.ts`, `lib/generateGuard.ts`) were counted in memory per machine: a deploy or a restart gave every client a fresh day, and two machines each allowed the full number.
- Episode generation keyed its allowance on an install id sent in the request body, so a caller who invented a new id per request got a new per-caller allowance each time.
- The model budget (`lib/llmBudget.ts`) had one pool: on-demand use (questions, deep dives, stations) could use the whole day's dollar cap and leave the scheduled content nothing. When the store was unreachable it fell back to this process's own tally for everything.
- No way to stop all paid model calls at once.
- Request limits and allowances read the client address from `X-Forwarded-For` (Express `trust proxy` = 2 on Fly). That is correct only while Fly adds exactly "client, app address" at the end of the header; a request that arrives with one entry gets that entry as its address (see the findings in the pull request).

## Controls

| Control | Setting | Default | Effect |
|---|---|---|---|
| Durable allowances | `ALLOWANCE_STORE_MODE` off / report / enforce | report | report: the in-process counter still decides, the durable store is also written and would-be refusals are logged and counted. enforce: the durable store decides (per client, per address, per feature, combined cents); when it cannot be asked the paid action is refused (503, `Retry-After: 60`); a station serves its latest episode, a source summary keeps the start of the text. off: previous behaviour. Unknown value = enforce. |
| Address | automatic | | `Fly-Client-IP` when `FLY_APP_NAME` is set, else `req.ip`; IPv6 per /64. Used by allowances, `generateGuard` and all express-rate-limit limiters. |
| Per-address count | `ALLOWANCE_<FEATURE>_ADDRESS` | 4 x the per-client number | all clients behind one address, together, per feature. For episode generation 4 x `GENERATE_CALLER_DAILY_LIMIT`. |
| Model budget partition | `LLM_BUDGET_MODE` off / report / enforce | report | on-demand calls may book at most `LLM_ONDEMAND_SHARE` (0.7) of the daily dollar and call caps, and any one kind (qa, deepdive, station, tell_me_more, source_summary, ask) at most `LLM_KIND_SHARE` (0.5) of the dollar cap. Scheduled generation keeps the rest. report counts and logs `would_*` decisions. |
| Fail closed | `LLM_BUDGET_MODE=enforce` | | an on-demand call is refused (503 `llm_budget_unavailable`) while the persisted budget store cannot be read or written. Scheduled generation continues on the local tally, bounded by the same caps. |
| Kill switch | `LLM_KILL_SWITCH` | unset | any value except unset / 0 / false / off / no stops every paid model call, on-demand and scheduled (503 `llm_paused`). Active in every mode. The global daily cap (`LLM_DAILY_CAP_USD`, `LLM_DAILY_CAP_CALLS`) is unchanged and enforced in every mode. |
| Input sizes | automatic | | a question must be text of at most 500 characters and ids at most 128 characters, checked before the allowance is taken; one expansion prompt carries at most 4000 characters of a stored script. |

`ALLOWANCE_STORE_TIMEOUT_MS` (default 2000) is how long a request waits for the durable store.

## Rollout order

1. Apply migration 020 (SQL editor, service role). Check: the two grants queries in its header return no rows.
2. Deploy from main with the defaults. Read for a day: log lines `[Allowance] report: would refuse ...`, `[llm-budget] guard: would_...`, `durable allowance store unavailable`, the `daily_allowance_reached` and `allowance_store_unavailable` reports, and the tables below.
3. `ALLOWANCE_STORE_MODE=enforce` once `would refuse` is about zero for normal use and no store failures were logged.
4. `LLM_BUDGET_MODE=enforce` once `would_ondemand_pool`, `would_kind_cap` and `would_store_unavailable` are about zero.
5. `LLM_KILL_SWITCH` stays unset; it is the emergency stop (`flyctl secrets set` or `fly deploy` with the value, then unset to resume).

## Spend visibility (SELECT only)

```sql
-- units taken today per feature (all clients) and the combined estimate in cents
select day, features, cents from public.allowance_day order by day desc limit 7;
-- model spend today by kind
select day, calls, cost_usd, kinds from public.llm_budget_daily order by day desc limit 7;
-- the heaviest clients today (hashes only)
select feature, kind, n from public.allowance_client where day = current_date order by n desc limit 20;
```

## Rollback

Flags first: `ALLOWANCE_STORE_MODE=report` (or `off`), `LLM_BUDGET_MODE=report`, unset `LLM_KILL_SWITCH`. A code rollback is a redeploy of the previous image. `supabase/rollbacks/020_durable_allowances_and_budget_kinds_down.sql` removes the objects (set both modes to report first).

## Known limits

- The model partition books spend after each call finishes and syncs every few seconds, so it is a soft cap by a few calls. The hard per-request bound is the allowance (units and cents, booked before the call).
- The partition needs the per-kind split from migration 020; without it the dollar and call totals still work but the pool looks empty.
- Episode generation spend is labelled `topic_script` like the daily batch, so it counts as scheduled in the partition; `GENERATE_*` allowances bound it.
- This budget cannot see the Anthropic organisation's total or another product's breaker; the dollar cap is a local number.
