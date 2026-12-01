import test from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, { NODE_ENV: 'test' });
import { checkRadioFreshness, resetDeadman } from './deadman.ts';
import { RadioBudget, MemoryRadioStore } from './budget.ts';
import { readRadioConfig } from './config.ts';

function run(env: Record<string, string>, at: string, counts: Record<string, number>, opts: { paused?: boolean; throwCount?: boolean } = {}) {
  const config = readRadioConfig({ RADIO_NONEN_LANGS: 'es,pt', ...env });
  const store = new MemoryRadioStore();
  const budget = new RadioBudget({ store, config: () => config, now: () => new Date(at), report: () => {}, log: () => {} });
  const reports: Array<{ flow: string; ctx: any }> = [];
  return (async () => {
    if (opts.paused) await budget.operatorPause(true, 'x');
    const fired = await checkRadioFreshness({ config, budget, env, now: () => new Date(at), report: (flow, _e, ctx) => { reports.push({ flow, ctx }); }, count: async () => { if (opts.throwCount) throw new Error('db'); return counts; } });
    return { fired, reports, budget, store };
  })();
}

test('nothing enabled: nothing is checked', async () => { resetDeadman(); assert.deepEqual((await run({ RADIO_NONEN_LANGS: '' }, '2026-11-29T12:00:00Z', {})).fired, []); });

test('before the first check hour nothing is raised; after it, a language with NO episode today alerts', async () => {
  resetDeadman();
  assert.deepEqual((await run({}, '2026-11-29T08:59:00Z', {})).fired, []);
  const r = await run({}, '2026-11-29T09:30:00Z', { es: 12 });
  assert.deepEqual(r.fired, ['pt:audexa_radio_nonen_no_episodes_today']);
  assert.equal(r.reports[0].ctx.language, 'pt'); assert.equal(r.reports[0].ctx.episodes, '0');
});

test('one alert per language per kind per day', async () => {
  resetDeadman();
  await run({}, '2026-11-29T10:00:00Z', {});
  assert.deepEqual((await run({}, '2026-11-29T10:30:00Z', {})).fired, []);
  assert.equal((await run({}, '2026-11-30T10:00:00Z', {})).fired.length, 2, 'a new day alerts again');
});

test('late in the day a playlist below the minimum alerts as short', async () => {
  resetDeadman();
  assert.deepEqual((await run({}, '2026-11-29T12:00:00Z', { es: 12, pt: 3 })).fired, []);
  assert.deepEqual((await run({}, '2026-11-29T19:05:00Z', { es: 12, pt: 3 })).fired, ['pt:audexa_radio_nonen_playlist_short']);
});

test('quiet while paused or killed on purpose, after the ceiling tripped, and when the database cannot be read', async () => {
  resetDeadman();
  assert.deepEqual((await run({}, '2026-11-29T12:00:00Z', {}, { paused: true })).fired, []);
  assert.deepEqual((await run({ RADIO_NONEN: 'off' }, '2026-11-29T12:00:00Z', {})).fired, []);
  assert.deepEqual((await run({}, '2026-11-29T12:00:00Z', {}, { throwCount: true })).fired, []);
  const cfg = readRadioConfig({ RADIO_NONEN_LANGS: 'es' });
  const store = new MemoryRadioStore(); await store.mark('2026-11-29', '*', 'tripped');
  const budget = new RadioBudget({ store, config: () => cfg, now: () => new Date('2026-11-29T12:00:00Z'), report: () => {}, log: () => {} });
  assert.deepEqual(await checkRadioFreshness({ config: cfg, budget, now: () => new Date('2026-11-29T12:00:00Z'), report: () => assert.fail('must be quiet'), count: async () => ({}) }), []);
});
