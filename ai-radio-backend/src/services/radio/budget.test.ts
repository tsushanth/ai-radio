import test from 'node:test';
import assert from 'node:assert/strict';
import { RadioBudget, MemoryRadioStore, SupabaseRadioStore, defaultStore, BudgetTripped, isBudgetTripped, ALL, BREAKER_MIN_DECISIONS } from './budget.ts';
import { readRadioConfig, toMicro } from './config.ts';

function setup(env: Record<string, string> = {}, store = new MemoryRadioStore()) {
  const reports: Array<{ flow: string; ctx: Record<string, string> }> = [];
  const e = { RADIO_NONEN_LANGS: 'es,pt,de', ...env };
  const budget = new RadioBudget({ store, config: () => readRadioConfig(e), now: () => new Date('2026-11-29T10:00:00Z'), report: (flow, _err, ctx) => reports.push({ flow, ctx: ctx ?? {} }), log: () => {} });
  return { budget, store, reports };
}
const hold = toMicro(0.05);

test('reserve, spend and settle book the cost per language and for the whole radio', async () => {
  const { budget } = setup();
  const r = await budget.reserveEpisode('es', hold);
  assert.ok(!('reason' in r));
  if ('reason' in r) return;
  await budget.spend(r, { ttsChars: 3000, ttsMicro: 12_000, llmCalls: 1, llmMicro: 600 });
  await budget.settle(r, 'ok');
  const st = await budget.status();
  assert.equal(st.languages.es.ttsChars, 3000); assert.equal(st.languages.es.llmCalls, 1);
  assert.equal(st.languages.es.bookedUsd, 0.0126); assert.equal(st.bookedUsd, 0.0126); assert.equal(st.heldUsd, 0);
  assert.equal(st.languages.es.ok, 1); assert.equal(st.languages.es.episodes, 1);
});

test('a language that is not enabled in the configuration cannot reserve anything', async () => {
  const { budget, store } = setup({ RADIO_NONEN_LANGS: 'es' });
  const r = await budget.reserveEpisode('pt', hold);
  assert.deepEqual('reason' in r && r.reason, 'disabled');
  assert.equal(Object.keys(await store.getDay('2026-11-29')).length, 0);
});

test('the global ceiling is hard: reservations are refused once booked + held + estimate would pass it, and the cap alert goes out once', async () => {
  const { budget, reports } = setup({ RADIO_NONEN_DAILY_USD: '0.10', RADIO_NONEN_LANG_USD: '0.10' });
  const a = await budget.reserveEpisode('es', toMicro(0.06)); assert.ok(!('reason' in a));
  const b = await budget.reserveEpisode('pt', toMicro(0.06));
  assert.equal('reason' in b && b.reason, 'global_cap');
  assert.equal((await budget.reserveEpisode('de', toMicro(0.06)) as any).reason, 'global_cap');
  assert.equal(reports.filter((r) => r.flow === 'audexa_radio_nonen_budget_cap_reached').length, 1, 'alert once per day');
});

test('spending past the ceiling stops the episode in flight and every later spend, without booking more', async () => {
  const { budget, store, reports } = setup({ RADIO_NONEN_DAILY_USD: '0.10', RADIO_NONEN_LANG_USD: '0.10' });
  const r = await budget.reserveEpisode('es', toMicro(0.05)) as any;
  await budget.spend(r, { ttsChars: 100, ttsMicro: toMicro(0.06) });
  await budget.spend(r, { ttsChars: 100, ttsMicro: toMicro(0.03) }); // 0.09: still inside
  await assert.rejects(() => budget.spend(r, { ttsChars: 100, ttsMicro: toMicro(0.03) }), (e: unknown) => isBudgetTripped(e) && (e as BudgetTripped).scope === 'global');
  const booked = (await store.getDay('2026-11-29')).es.ttsMicro;
  await assert.rejects(() => budget.spend(r, { ttsChars: 100, ttsMicro: toMicro(0.03) }), isBudgetTripped);
  assert.equal((await store.getDay('2026-11-29')).es.ttsMicro, booked, 'a tripped budget books nothing more');
  await budget.settle(r, 'failed');
  assert.equal((await budget.reserveEpisode('pt', hold) as any).reason, 'global_tripped');
  assert.ok(reports.some((x) => x.flow === 'audexa_radio_nonen_budget_cap_reached'));
  assert.equal((await budget.status()).tripped, true);
});

test('80% warning goes out once', async () => {
  const { budget, reports } = setup({ RADIO_NONEN_DAILY_USD: '1', RADIO_NONEN_LANG_USD: '1' });
  const r = await budget.reserveEpisode('es', hold) as any;
  await budget.spend(r, { ttsMicro: toMicro(0.79) });
  assert.equal(reports.length, 0);
  await budget.spend(r, { ttsMicro: toMicro(0.02) });
  await budget.spend(r, { ttsMicro: toMicro(0.02) });
  assert.equal(reports.filter((x) => x.flow === 'audexa_radio_nonen_budget_80pct').length, 1);
});

test('per-language ceiling stops one language, not the others, and alerts once', async () => {
  const { budget, reports } = setup({ RADIO_NONEN_LANG_USD: '0.10' });
  const a = await budget.reserveEpisode('es', toMicro(0.04)) as any;
  await budget.spend(a, { ttsMicro: toMicro(0.04) }); await budget.settle(a, 'ok');
  const b = await budget.reserveEpisode('es', toMicro(0.04)) as any;
  await assert.rejects(() => budget.spend(b, { ttsMicro: toMicro(0.07) }), (e: unknown) => isBudgetTripped(e) && (e as BudgetTripped).scope === 'language');
  await budget.settle(b, 'failed');
  assert.equal((await budget.reserveEpisode('es', toMicro(0.04)) as any).reason, 'language_cap');
  assert.ok(!('reason' in (await budget.reserveEpisode('pt', toMicro(0.04)))), 'other languages continue');
  assert.equal(reports.filter((x) => x.flow === 'audexa_radio_nonen_language_cap_reached').length, 1, 'the language cap alerts (once)');
});

test('the episode cap counts SUCCESSES: a topic that failed can be retried later the same day; attempts are bounded at twice the cap', async () => {
  const { budget } = setup({ RADIO_NONEN_LANG_EPISODES: '2' });
  const f1 = await budget.reserveEpisode('es', hold) as any; await budget.settle(f1, 'gate_fail');
  const f2 = await budget.reserveEpisode('es', hold) as any; await budget.settle(f2, 'failed');
  const o1 = await budget.reserveEpisode('es', hold) as any; assert.ok(!('reason' in o1), 'a retry is allowed after two failures'); await budget.settle(o1, 'ok');
  const o2 = await budget.reserveEpisode('es', hold) as any; await budget.settle(o2, 'ok');
  assert.equal((await budget.reserveEpisode('es', hold) as any).reason, 'episode_cap', '2 successes reached the cap');
  const t = setup({ RADIO_NONEN_LANG_EPISODES: '2', RADIO_NONEN_LANG_USD: '1', RADIO_NONEN_DAILY_USD: '2' });
  for (let i = 0; i < 4; i++) { const r = await t.budget.reserveEpisode('es', hold) as any; assert.ok(!('reason' in r), String(i)); await t.budget.settle(r, 'failed'); }
  assert.equal((await t.budget.reserveEpisode('es', hold) as any).reason, 'episode_cap', 'four failed attempts reached the attempt cap');
});

test('a skipped episode gives its slot back and spends nothing', async () => {
  const { budget } = setup({ RADIO_NONEN_LANG_EPISODES: '1' });
  const a = await budget.reserveEpisode('es', hold) as any; await budget.settle(a, 'skipped');
  assert.ok(!('reason' in (await budget.reserveEpisode('es', hold))));
  assert.equal((await budget.status()).bookedUsd, 0);
});

test('circuit breaker: more than 20% of a language\'s episodes rejected or failed trips it for the day, with one alert', async () => {
  const { budget, reports } = setup({ RADIO_NONEN_LANG_EPISODES: '50' });
  for (let i = 0; i < BREAKER_MIN_DECISIONS - 1; i++) { const r = await budget.reserveEpisode('es', hold) as any; await budget.settle(r, 'ok'); }
  assert.ok(!('reason' in (await budget.reserveEpisode('es', hold))), 'healthy so far'); // that one is held, settle it as a gate failure
  const r = await budget.reserveEpisode('es', hold) as any; await budget.settle(r, 'gate_fail');
  const r2 = await budget.reserveEpisode('es', hold); // 4 ok, 1 gate fail = 20%: not above 20%, still open
  assert.ok(!('reason' in r2)); await budget.settle(r2 as any, 'gate_fail'); // 2 of 6 = 33%
  assert.equal((await budget.reserveEpisode('es', hold) as any).reason, 'language_tripped');
  assert.equal(reports.filter((x) => x.flow === 'audexa_radio_nonen_language_tripped').length, 1);
  assert.ok(!('reason' in (await budget.reserveEpisode('pt', hold))), 'other languages are not affected');
});

test('kill switch, zero budget and operator pause stop everything', async () => {
  assert.equal((await setup({ RADIO_NONEN: 'off' }).budget.reserveEpisode('es', hold) as any).reason, 'paused');
  assert.equal((await setup({ RADIO_NONEN_DAILY_USD: '0' }).budget.reserveEpisode('es', hold) as any).reason, 'paused');
  const s = setup(); await s.budget.operatorPause(true, 'test');
  assert.equal((await s.budget.reserveEpisode('es', hold) as any).reason, 'paused');
  assert.match((await s.budget.pausedReason())!, /operator_pause: test/);
  await s.budget.operatorPause(false, null);
  assert.ok(!('reason' in (await s.budget.reserveEpisode('es', hold))));
});

test('FAIL CLOSED: an unreadable store reserves nothing; a store that dies mid-episode stops the episode', async () => {
  const s = setup(); s.store.failing = true;
  assert.equal((await s.budget.reserveEpisode('es', hold) as any).reason, 'store_unavailable');
  const t = setup(); const r = await t.budget.reserveEpisode('es', hold) as any;
  t.store.failing = true;
  await assert.rejects(() => t.budget.spend(r, { ttsMicro: 1 }), isBudgetTripped);
});

test('the key of the whole-radio row never collides with a language', () => { assert.equal(ALL, '*'); });

// ---- review fixes ----

test('the fail-closed paths are each tested ALONE (reserve() and pausedReason() used to mask each other)', async () => {
  // only the reserve call fails: reserve() itself must refuse
  const a = setup(); a.store.failOn.add('reserve');
  assert.equal(await a.budget.pausedReason(), null, 'the control is readable');
  assert.equal((await a.budget.reserveEpisode('es', hold) as any).reason, 'store_unavailable');
  // only the control read fails: the pause check must refuse, even though reserve would work
  const b = setup(); b.store.failOn.add('getControl');
  assert.equal(await b.budget.pausedReason(), 'store_unavailable');
  assert.equal((await b.budget.reserveEpisode('es', hold) as any).reason, 'store_unavailable');
  assert.equal(Object.keys(await b.store.getDay('2026-11-29')).length, 0, 'nothing was reserved');
  // only spend fails: the episode in flight stops
  const c = setup(); const r = await c.budget.reserveEpisode('es', hold) as any; c.store.failOn.add('spend');
  await assert.rejects(() => c.budget.spend(r, { ttsMicro: 1 }), isBudgetTripped);
  // only settle fails: no throw (it must never mask the real error), an alert is raised
  const d = setup(); const r2 = await d.budget.reserveEpisode('es', hold) as any; d.store.failOn.add('settle');
  await d.budget.settle(r2, 'ok');
  assert.ok(d.reports.some((x) => x.flow === 'audexa_radio_nonen_store_unavailable'));
});

test('store failures alert (once per day), they do not only log', async () => {
  const s = setup(); s.store.failing = true;
  await s.budget.reserveEpisode('es', hold); await s.budget.reserveEpisode('pt', hold); await s.budget.pausedReason();
  assert.equal(s.reports.filter((x) => x.flow === 'audexa_radio_nonen_store_unavailable').length, 1);
});

test('PRODUCTION without database settings: no in-memory fallback (it would fail open, per process)', async () => {
  assert.throws(() => defaultStore({ NODE_ENV: 'production' }), /not configured/);
  assert.throws(() => defaultStore({}), /not configured/);
  assert.ok(defaultStore({ NODE_ENV: 'test' }) instanceof MemoryRadioStore);
  assert.ok(defaultStore({ NODE_ENV: 'production', SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'k' }) instanceof SupabaseRadioStore);
  // and a budget built on it refuses everything
  const saved = { ...process.env }; process.env.NODE_ENV = 'production'; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  try {
    const reports: string[] = [];
    const b = new RadioBudget({ config: () => readRadioConfig({ RADIO_NONEN_LANGS: 'es' }), report: (f) => { reports.push(f); }, log: () => {} });
    assert.equal((await b.reserveEpisode('es', hold) as any).reason, 'store_unavailable');
    assert.deepEqual(reports, ['audexa_radio_nonen_store_unavailable']);
  } finally { process.env.NODE_ENV = saved.NODE_ENV; if (saved.SUPABASE_URL) process.env.SUPABASE_URL = saved.SUPABASE_URL; if (saved.SUPABASE_SERVICE_KEY) process.env.SUPABASE_SERVICE_KEY = saved.SUPABASE_SERVICE_KEY; }
});

test('out of credits (402): persistent pause AND an alert; the pause survives into the next UTC day', async () => {
  let now = new Date('2026-11-29T23:59:00Z');
  const store = new MemoryRadioStore(); const reports: string[] = [];
  const budget = new RadioBudget({ store, config: () => readRadioConfig({ RADIO_NONEN_LANGS: 'es' }), now: () => now, report: (f) => { reports.push(f); }, log: () => {} });
  await budget.pauseForOutOfCredits(); await budget.pauseForOutOfCredits();
  assert.deepEqual(reports, ['audexa_radio_nonen_tts_out_of_credits'], 'one alert');
  now = new Date('2026-11-30T05:30:00Z');
  assert.match((await budget.pausedReason())!, /readaloud_out_of_credits/);
  assert.equal((await budget.reserveEpisode('es', hold) as any).reason, 'paused');
});

test('reportLocal alerts once per language per day', () => {
  const s = setup();
  s.budget.reportLocal('es', 'audexa_radio_nonen_tts_unavailable', 'x'); s.budget.reportLocal('es', 'audexa_radio_nonen_tts_unavailable', 'x'); s.budget.reportLocal('pt', 'audexa_radio_nonen_tts_unavailable', 'x');
  assert.deepEqual(s.reports.map((r) => r.ctx.language), ['es', 'pt']);
});

test('the day can be pinned: a run that crosses 00:00 UTC books on the day it started', async () => {
  let now = new Date('2026-11-29T23:59:30Z');
  const store = new MemoryRadioStore();
  const budget = new RadioBudget({ store, config: () => readRadioConfig({ RADIO_NONEN_LANGS: 'es' }), now: () => now, report: () => {}, log: () => {} });
  const day = budget.today(); now = new Date('2026-11-30T00:00:30Z');
  const r = await budget.reserveEpisode('es', hold, day) as any;
  assert.equal(r.day, '2026-11-29'); await budget.spend(r, { ttsMicro: 100 }); await budget.settle(r, 'ok');
  assert.deepEqual(Object.keys(await store.getDay('2026-11-30')), []); assert.equal((await store.getDay('2026-11-29')).es.ok, 1);
});

test('a CONTENT rejection (deny-list, host name) is counted separately and never trips the language', async () => {
  const s = setup({ RADIO_NONEN_LANG_EPISODES: '50' });
  for (let i = 0; i < 8; i++) { const r = await s.budget.reserveEpisode('es', hold) as any; await s.budget.settle(r, 'rejected'); }
  const st = await s.budget.status();
  assert.equal(st.languages.es.rejected, 8); assert.equal(st.languages.es.tripped, false);
  assert.ok(!('reason' in (await s.budget.reserveEpisode('es', hold))));
});
