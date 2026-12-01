-- PROPOSED, NOT APPLIED. Review, then apply by hand BEFORE setting ALLOWANCE_STORE_MODE=enforce or LLM_BUDGET_MODE=enforce.
-- Undo: ../rollbacks/020_durable_allowances_and_budget_kinds_down.sql
--
-- Why: (1) the daily on-demand allowances (deep dive, question, tell me more, station, source summary, episode generation) were counted in
-- memory per machine and started again at every deploy. allowance_take() books one unit atomically against the per-client, per-address,
-- per-feature and combined-estimate limits the backend sends, so the counts survive deploys and are shared by every machine.
-- (2) llm_budget_daily gets a per-kind split of the day's spend (qa, deepdive, station, ...) so the backend can keep a share of the daily
-- model budget for scheduled content (LLM_ONDEMAND_SHARE).
--
-- Without this migration: ALLOWANCE_STORE_MODE=report (the default) only logs "durable allowance store unavailable"; enforce mode refuses
-- the paid on-demand actions (503) until it is applied. The model budget keeps its totals through llm_budget_add as before; only the
-- per-kind split is missing, so the partition cannot see on-demand spend.
--
-- Additive and idempotent: new objects, plus one new column and one replaced read function (same signature, one extra key in its answer).
-- Access: service role only (RLS on, every privilege removed from anon / authenticated / PUBLIC; functions executable by service_role).
-- Keys: client and address keys arrive already hashed by the backend; no address or id is stored.
-- Retention: rows older than 7 days are deleted when the first booking of a new UTC day creates that day's row.
--
-- Verify afterwards (no rows expected):
--   select grantee, table_name, privilege_type from information_schema.role_table_grants
--    where table_schema = 'public' and table_name in ('allowance_day','allowance_client') and grantee in ('anon','authenticated','PUBLIC');

begin;

create table if not exists public.allowance_day (
    day      date primary key,
    cents    numeric(12,3) not null default 0 check (cents >= 0),
    features jsonb not null default '{}'::jsonb,   -- feature -> units taken today, all clients together
    updated_at timestamptz not null default now()
);

create table if not exists public.allowance_client (
    day     date not null,
    feature text not null check (feature ~ '^[a-z_]{1,24}$'),
    client  text not null check (client ~ '^[0-9a-f]{32}$'),   -- hash of the client key or of the address (the backend hashes both)
    kind    text not null check (kind in ('c', 'a')),          -- c: a client (user, install, address), a: an address (all clients behind it)
    n       integer not null default 0 check (n >= 0),
    primary key (day, feature, client, kind)
);

alter table public.allowance_day enable row level security;
alter table public.allowance_client enable row level security;
revoke all on table public.allowance_day from public, anon, authenticated;
revoke all on table public.allowance_client from public, anon, authenticated;

-- Takes one unit when every limit has room, else answers why not and changes nothing.
-- Atomic: the day row is locked first, so parallel callers (and other machines) are checked one at a time against the same counts.
-- p_address null = no separate per-address count. Order of checks: client, address, feature, combined estimate.
create or replace function public.allowance_take(
    p_day date, p_feature text, p_client text, p_address text,
    p_client_limit integer, p_address_limit integer, p_feature_limit integer, p_cents numeric, p_total_cents numeric)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_cents numeric;
    v_features jsonb;
    v_feat integer;
    v_client integer;
    v_addr integer;
    v_new integer;
begin
    if p_day is null or p_feature is null or p_feature !~ '^[a-z_]{1,24}$' or p_client is null or p_client !~ '^[0-9a-f]{32}$'
       or (p_address is not null and p_address !~ '^[0-9a-f]{32}$')
       or p_client_limit is null or p_client_limit < 0 or p_address_limit is null or p_address_limit < 0
       or p_feature_limit is null or p_feature_limit < 0 or p_cents is null or p_cents < 0 or p_total_cents is null or p_total_cents < 0 then
        raise exception 'invalid arguments';
    end if;

    insert into public.allowance_day (day) values (p_day) on conflict (day) do nothing;
    get diagnostics v_new = row_count;
    if v_new = 1 then
        delete from public.allowance_client where day < p_day - 7;
        delete from public.allowance_day where day < p_day - 7;
    end if;

    select cents, features into v_cents, v_features from public.allowance_day where day = p_day for update;
    v_feat := coalesce((v_features ->> p_feature)::integer, 0);
    select n into v_client from public.allowance_client where day = p_day and feature = p_feature and client = p_client and kind = 'c';
    v_client := coalesce(v_client, 0);
    if p_address is not null then
        select n into v_addr from public.allowance_client where day = p_day and feature = p_feature and client = p_address and kind = 'a';
        v_addr := coalesce(v_addr, 0);
    end if;

    if v_client >= p_client_limit then return jsonb_build_object('ok', false, 'reason', 'client_limit'); end if;
    if p_address is not null and v_addr >= p_address_limit then return jsonb_build_object('ok', false, 'reason', 'address_limit'); end if;
    if v_feat >= p_feature_limit then return jsonb_build_object('ok', false, 'reason', 'feature_limit'); end if;
    if v_cents + p_cents > p_total_cents + 0.000001 then return jsonb_build_object('ok', false, 'reason', 'total_limit'); end if;

    insert into public.allowance_client (day, feature, client, kind, n) values (p_day, p_feature, p_client, 'c', 1)
        on conflict (day, feature, client, kind) do update set n = public.allowance_client.n + 1;
    if p_address is not null then
        insert into public.allowance_client (day, feature, client, kind, n) values (p_day, p_feature, p_address, 'a', 1)
            on conflict (day, feature, client, kind) do update set n = public.allowance_client.n + 1;
    end if;
    update public.allowance_day
       set cents = cents + p_cents,
           features = jsonb_set(features, array[p_feature], to_jsonb(v_feat + 1)),
           updated_at = now()
     where day = p_day;
    return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.allowance_take(date, text, text, text, integer, integer, integer, numeric, numeric) from public, anon, authenticated;
grant execute on function public.allowance_take(date, text, text, text, integer, integer, integer, numeric, numeric) to service_role;

-- Per-kind split of the day's model spend: {"qa": {"calls": 3, "usd": 0.012}, ...}.
alter table public.llm_budget_daily add column if not exists kinds jsonb not null default '{}'::jsonb;

-- Same as llm_budget_add, plus the kinds of this push. Totals and kinds are added in one statement, so they cannot drift apart.
create or replace function public.llm_budget_add_kinds(p_day date, p_calls integer, p_usd numeric, p_kinds jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_calls integer;
    v_usd numeric;
    v_kinds jsonb;
    e record;
begin
    if p_kinds is null or jsonb_typeof(p_kinds) <> 'object' then raise exception 'invalid arguments'; end if;
    insert into public.llm_budget_daily as b (day, calls, cost_usd)
    values (p_day, greatest(p_calls, 0), greatest(p_usd, 0))
    on conflict (day) do update
        set calls = b.calls + greatest(p_calls, 0), cost_usd = b.cost_usd + greatest(p_usd, 0), updated_at = now()
    returning b.calls, b.cost_usd, b.kinds into v_calls, v_usd, v_kinds;
    for e in select key, value from jsonb_each(p_kinds) loop
        if e.key !~ '^[a-z_]{1,24}$' or jsonb_typeof(e.value) <> 'object' then continue; end if;
        v_kinds := jsonb_set(v_kinds, array[e.key], jsonb_build_object(
            'calls', coalesce((v_kinds -> e.key ->> 'calls')::bigint, 0) + greatest(coalesce((e.value ->> 'calls')::bigint, 0), 0),
            'usd', coalesce((v_kinds -> e.key ->> 'usd')::numeric, 0) + greatest(coalesce((e.value ->> 'usd')::numeric, 0), 0)));
    end loop;
    update public.llm_budget_daily set kinds = v_kinds where day = p_day;
    return jsonb_build_object('calls', v_calls, 'usd', v_usd, 'kinds', v_kinds);
end;
$$;

-- Same signature as before; the answer gains a "kinds" key (callers that read only calls and usd are unaffected).
create or replace function public.llm_budget_get(p_day date)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
    select jsonb_build_object('calls', coalesce(max(calls), 0), 'usd', coalesce(max(cost_usd), 0), 'kinds', coalesce((array_agg(kinds))[1], '{}'::jsonb))
      from public.llm_budget_daily where day = p_day;
$$;

revoke all on function public.llm_budget_add_kinds(date, integer, numeric, jsonb) from public, anon, authenticated;
revoke all on function public.llm_budget_get(date) from public, anon, authenticated;
grant execute on function public.llm_budget_add_kinds(date, integer, numeric, jsonb) to service_role;
grant execute on function public.llm_budget_get(date) to service_role;

commit;
