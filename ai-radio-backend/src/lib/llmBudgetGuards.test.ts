import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LlmBudget, LlmBudgetExceeded, LlmBudgetUnavailable, LlmPaused, MemoryBudgetStore, SupabaseBudgetStore, isBudgetRefusal, kindOf, readGuardConfig, type BudgetStore,
} from './llmBudget.ts';

function make(env: Record<string, string> = {}, store: BudgetStore = new MemoryBudgetStore()) {
  let now = Date.parse('2026-11-30T10:00:00Z');
  const b = new LlmBudget({ store, env, now: () => now, flushMs: 5, refreshMs: -1, report: () => {}, log: () => {} });
  return { b, store };
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const BASE = { LLM_DAILY_CAP_USD: '10', LLM_DAILY_CAP_CALLS: '0' };
const spend = (b: LlmBudget, feature: string, usd: number) => b.record({ ok: true, usd, feature });

test('guard config: defaults are report mode, no kill switch, 70% on-demand pool, 50% per kind', () => {
  assert.deepEqual(readGuardConfig({}), { killSwitch: false, mode: 'report', onDemandShare: 0.7, kindShare: 0.5 });
  for (const v of ['', '0', 'false', 'off', 'no']) assert.equal(readGuardConfig({ LLM_KILL_SWITCH: v }).killSwitch, false);
  for (const v of ['1', 'true', 'yes', 'maintenance']) assert.equal(readGuardConfig({ LLM_KILL_SWITCH: v }).killSwitch, true);
  assert.equal(readGuardConfig({ LLM_BUDGET_MODE: 'enforce' }).mode, 'enforce');
  assert.equal(readGuardConfig({ LLM_BUDGET_MODE: 'enforec' }).mode, 'enforce', 'a typo never switches protection off');
  assert.equal(readGuardConfig({ LLM_BUDGET_MODE: 'off' }).mode, 'off');
  assert.equal(readGuardConfig({ LLM_ONDEMAND_SHARE: '2' }).onDemandShare, 0.7);
});

test('kinds: on-demand labels map to the kind a person sees; unknown labels are their own kind', () => {
  assert.equal(kindOf('deepdive_research'), 'deepdive');
  assert.equal(kindOf('live_station_news'), 'station');
  assert.equal(kindOf('topic_script'), 'topic_script');
  assert.equal(kindOf(undefined), 'other');
  assert.equal(kindOf('Bad Label!'), 'other');
});

test('kill switch: every paid call is refused with 503, on-demand and batch, in every mode, before the store is read', async () => {
  for (const mode of ['report', 'enforce', 'off']) {
    let reads = 0;
    const store = new MemoryBudgetStore();
    const get = store.get.bind(store); store.get = async (d) => { reads++; return get(d); };
    const { b } = make({ ...BASE, LLM_KILL_SWITCH: '1', LLM_BUDGET_MODE: mode }, store);
    for (const f of ['qa', 'topic_script', undefined]) {
      await assert.rejects(b.assert(f), (e: unknown) => e instanceof LlmPaused && e.status === 503 && isBudgetRefusal(e));
    }
    assert.equal(reads, 0);
  }
  const { b } = make({ ...BASE, LLM_KILL_SWITCH: '0' });
  await b.assert('qa'); // off spellings do not pause
});

test('partition, enforce: on-demand spend stops at its share of the day while scheduled content keeps running', async () => {
  const { b } = make({ ...BASE, LLM_BUDGET_MODE: 'enforce' }); // $10 day: on-demand pool $7, any one kind $5
  spend(b, 'qa', 3); spend(b, 'interaction', 3.5);   // 6.5 of 7
  await b.assert('deepdive');
  spend(b, 'live_station', 0.6);                      // 7.1 >= 7
  await assert.rejects(b.assert('deepdive'), (e: unknown) => e instanceof LlmBudgetExceeded && e.status === 429);
  await b.assert('topic_script');                     // scheduled content: still allowed ($7.1 of $10 spent)
  await b.assert(undefined);
  assert.equal(b.guardStats().ondemand_pool, 1);
});

test('partition, enforce: one kind cannot take more than its share of the day', async () => {
  const { b } = make({ ...BASE, LLM_BUDGET_MODE: 'enforce' });
  spend(b, 'deepdive', 3); spend(b, 'deepdive_research', 2.1); // one kind: 5.1 >= 5 (pool 5.1 < 7)
  await assert.rejects(b.assert('deepdive'), LlmBudgetExceeded);
  await b.assert('qa'); // another kind still has room
  assert.equal(b.guardStats().kind_cap, 1);
});

test('partition, report (the default): the same spend is counted as would-refuse and nothing is refused', async () => {
  const { b } = make({ ...BASE });
  spend(b, 'qa', 5.1); spend(b, 'interaction', 2);
  await b.assert('qa'); await b.assert('deepdive');
  assert.ok((b.guardStats().would_ondemand_pool ?? 0) >= 1);
  assert.equal(b.guardStats().ondemand_pool, undefined);
});

test('the global daily cap is enforced in every mode, as before', async () => {
  for (const mode of ['report', 'enforce', 'off']) {
    const { b } = make({ LLM_DAILY_CAP_USD: '1', LLM_DAILY_CAP_CALLS: '0', LLM_BUDGET_MODE: mode });
    spend(b, 'topic_script', 1.2);
    await assert.rejects(b.assert('topic_script'), LlmBudgetExceeded);
  }
});

test('fail closed (enforce): while the store cannot be read, on-demand calls are refused with 503; scheduled calls keep running on the local tally', async () => {
  const down: BudgetStore = { add: async () => { throw new Error('down'); }, get: async () => { throw new Error('down'); }, markAlert: async () => { throw new Error('down'); } };
  const { b } = make({ ...BASE, LLM_BUDGET_MODE: 'enforce' }, down);
  await assert.rejects(b.assert('qa'), (e: unknown) => e instanceof LlmBudgetUnavailable && e.status === 503);
  await b.assert('topic_script');
  await b.assert(undefined);
  // report mode (default): admitted, counted
  const r = make({ ...BASE }, down);
  await r.b.assert('qa');
  assert.equal(r.b.guardStats().would_store_unavailable, 1);
  // and it recovers when the store comes back
  let ok = false;
  const flaky: BudgetStore = { add: async (_d, c, u) => ({ calls: c, usd: u }), get: async () => { if (!ok) throw new Error('down'); return { calls: 0, usd: 0 }; }, markAlert: async () => true };
  const f = make({ ...BASE, LLM_BUDGET_MODE: 'enforce' }, flaky);
  await assert.rejects(f.b.assert('qa'), LlmBudgetUnavailable);
  ok = true;
  await f.b.assert('qa');
});

test('persistence: the per-kind split is pushed with the totals and read back by a new process', async () => {
  const store = new MemoryBudgetStore();
  const a = make({ ...BASE }, store);
  spend(a.b, 'qa', 0.2); spend(a.b, 'qa', 0.1); spend(a.b, 'topic_script', 0.5);
  await a.b.flush(); await settle();
  const b = make({ ...BASE }, store);
  const st = await b.b.status();
  assert.ok(Math.abs(st.usd - 0.8) < 1e-9);
  assert.deepEqual(Object.keys(st.kinds ?? {}).sort(), ['qa', 'topic_script']);
  assert.ok(Math.abs((st.kinds?.qa.usd ?? 0) - 0.3) < 1e-9 && st.kinds?.qa.calls === 2);
  // flushing twice does not double count
  await a.b.flush();
  assert.ok(Math.abs((await store.get('2026-11-30')).usd - 0.8) < 1e-9);
});

test('Supabase store: uses the kinds function when there are kinds, and falls back to the plain add when migration 020 is missing', async () => {
  const calls: string[] = [];
  let missing = false;
  const s = new SupabaseBudgetStore({
    rpc: async (fn) => {
      calls.push(fn);
      if (fn === 'llm_budget_add_kinds') return missing ? { data: null, error: { message: 'Could not find the function public.llm_budget_add_kinds' } } : { data: { calls: 2, usd: 0.3, kinds: { qa: { calls: 2, usd: 0.3 } } }, error: null };
      return { data: { calls: 2, usd: 0.3 }, error: null };
    },
  });
  assert.deepEqual(await s.add('2026-11-30', 2, 0.3, { qa: { calls: 2, usd: 0.3 } }), { calls: 2, usd: 0.3, kinds: { qa: { calls: 2, usd: 0.3 } } });
  assert.deepEqual(await s.add('2026-11-30', 1, 0.1), { calls: 2, usd: 0.3 });
  missing = true;
  assert.deepEqual(await s.add('2026-11-30', 2, 0.3, { qa: { calls: 2, usd: 0.3 } }), { calls: 2, usd: 0.3 });
  await s.add('2026-11-30', 2, 0.3, { qa: { calls: 2, usd: 0.3 } });
  assert.deepEqual(calls, ['llm_budget_add_kinds', 'llm_budget_add', 'llm_budget_add_kinds', 'llm_budget_add', 'llm_budget_add'], 'a missing function is asked about once');
  const t = new SupabaseBudgetStore({ rpc: async () => ({ data: null, error: { message: 'connection reset' } }) });
  await assert.rejects(t.add('2026-11-30', 1, 0.1, { qa: { calls: 1, usd: 0.1 } }), /connection reset/);
});
