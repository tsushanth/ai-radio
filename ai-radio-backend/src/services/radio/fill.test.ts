import test from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, { NODE_ENV: 'test' });
import { fillRadioPlaylists, isFillRunning } from './fill.ts';
import { setup, topic, nativeStories, englishStories, scriptOf } from './testkit.fixture.ts';
import { PARAGRAPH, ENGLISH } from './samples.fixture.ts';
import { ReadAloudClient } from '../languages/tts.ts';

/** A fake generator: runs the build closure like the real one and records what would be saved. */
function harness(o: Parameters<typeof setup>[0] = {}, perLang: Record<string, any> = {}) {
  const s = setup({ ...o, env: { RADIO_NONEN_LANGS: 'pt,es,de', RADIO_NONEN_TOPICS: 'world-update,tech-news,gaming', ...o.env } });
  const existDays: string[] = []; const saved: string[] = []; const dates: string[] = []; const existing = new Map<string, any>();
  const deps = {
    budget: s.budget, config: (s.deps as any).config, log: () => {},
    existing: async (t: string, d: string, l: string) => { existDays.push(d); return existing.get(`${t}|${l}`) ?? null; },
    getTopic: async (id: string) => topic(id),
    generate: async (t: string, l: string, build: any, date: string) => { dates.push(date); const p = await build(topic(t), date); saved.push(`${l}/${t}`); return { id: `${t}-${date}-${l}`, ...p } as any; },
    pipeline: { ...s.deps, ...perLang },
  };
  return { s, deps, saved, existing, dates, existDays };
}

test('fills every enabled language, in the evidence order (es before pt before de), one episode per topic', async () => {
  const h = harness();
  await fillRadioPlaylists({}, h.deps as any);
  assert.deepEqual(h.saved.map((x) => x.split('/')[0]).filter((v, i, a) => a.indexOf(v) === i), ['es', 'pt', 'de']);
  assert.equal(h.saved.length, 9);
});

test('nothing is generated for a language that is not enabled, whatever is asked', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' } });
  const sum = await fillRadioPlaylists({ languages: ['fr', 'es'] }, h.deps as any);
  assert.deepEqual(sum.languages.map((l) => l.language), ['es']);
});

test('idempotent: episodes that already exist today are left alone; a stale "generating" row is retried', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' } });
  h.existing.set('world-update|es', { status: 'completed' });
  h.existing.set('tech-news|es', { status: 'generating', updatedAt: new Date() });
  h.existing.set('gaming|es', { status: 'generating', updatedAt: new Date(Date.now() - 3 * 3600_000) });
  const sum = await fillRadioPlaylists({}, { ...h.deps, now: () => new Date() } as any);
  assert.equal(sum.languages[0].existing, 2); assert.deepEqual(h.saved, ['es/gaming']);
});

test('dry run reserves and generates nothing', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' } });
  const sum = await fillRadioPlaylists({ dryRun: true }, h.deps as any);
  assert.equal(h.saved.length, 0); assert.equal(sum.languages[0].made, 3);
  assert.equal((await h.s.budget.status()).bookedUsd, 0);
});

test('THE DAILY CEILING stops the run: later languages wait for tomorrow, spend never passes the ceiling by more than the pieces in flight', async () => {
  const h = harness({ ceiling: '0.03', env: { RADIO_NONEN_LANG_USD: '0.03' } });
  const sum = await fillRadioPlaylists({}, h.deps as any);
  assert.equal(sum.stoppedBecause, 'global_cap');
  const st = await h.s.budget.status();
  assert.ok(st.bookedUsd <= 0.03 + 0.002, `booked ${st.bookedUsd}`);
  assert.ok(h.saved.length >= 1 && h.saved.length < 9);
  assert.ok(!h.saved.some((x) => x.startsWith('de/')) || h.saved.some((x) => x.startsWith('es/')), 'a later language never runs before an earlier one');
  // a second run the same day does not spend more
  const before = st.bookedUsd;
  const again = await fillRadioPlaylists({}, h.deps as any);
  assert.ok(['global_cap', 'global_tripped'].includes(again.stoppedBecause!), String(again.stoppedBecause));
  assert.equal((await h.s.budget.status()).bookedUsd, before);
});

test('a language over its own ceiling stops alone; the others still fill', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es,pt', RADIO_NONEN_LANG_CAPS_USD: 'es=0.012' } });
  const sum = await fillRadioPlaylists({}, h.deps as any);
  const es = sum.languages.find((l) => l.language === 'es')!; const pt = sum.languages.find((l) => l.language === 'pt')!;
  assert.equal(es.stoppedBecause === 'language_cap', true, JSON.stringify(es)); assert.ok(pt.made >= 1 && !pt.stoppedBecause);
});

test('native topics with only English sources are skipped (nothing spent), counted, and do not stop the language', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' }, stories: englishStories, stage: 'english' });
  const sum = await fillRadioPlaylists({}, h.deps as any);
  const es = sum.languages[0];
  assert.equal(es.skipped, 2, 'world-update and tech-news are native topics'); assert.equal(es.made, 1, 'gaming is a translate topic');
  assert.equal((await h.s.budget.status()).languages.es.episodes, 1);
});

test('gate rejections are counted, nothing is saved, and the circuit breaker stops the language after too many', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es', RADIO_NONEN_TOPICS: 'world-update,tech-news,science-discoveries,space-nasa,health-wellness,markets-finance,sports-roundup,gaming' }, script: scriptOf('es', ENGLISH) });
  const sum = await fillRadioPlaylists({}, h.deps as any);
  const es = sum.languages[0];
  assert.equal(h.saved.length, 0); assert.ok(es.gateFailed >= 5); assert.equal(es.stoppedBecause, 'language_tripped');
  assert.ok(es.gateFailed < 8, 'the breaker stopped it before the last topics');
});

test('kill switch and operator pause: the run does not start', async () => {
  const a = harness({ env: { RADIO_NONEN: 'off' } });
  assert.equal((await fillRadioPlaylists({}, a.deps as any)).stoppedBecause, 'kill_switch_env');
  const b = harness(); await b.s.budget.operatorPause(true, 'x');
  assert.match((await fillRadioPlaylists({}, b.deps as any)).stoppedBecause!, /operator_pause/);
  assert.equal(b.saved.length, 0);
  assert.equal((await fillRadioPlaylists({}, harness({ env: { RADIO_NONEN_LANGS: '' } }).deps as any)).stoppedBecause, 'no_languages_enabled');
});

test('a language whose speech is unavailable (no key) stops alone and is not counted as a gate failure', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' }, key: undefined });
  const sum = await fillRadioPlaylists({}, h.deps as any);
  assert.equal(sum.languages[0].stoppedBecause, 'tts_unavailable'); assert.equal((await h.s.budget.status()).languages.es.gateFail, 0);
});

test('only one run at a time', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' } });
  let release: () => void = () => {}; const gate = new Promise<void>((r) => { release = r; });
  const slow = { ...h.deps, getTopic: async (id: string) => { await gate; return topic(id); } };
  const first = fillRadioPlaylists({}, slow as any);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(isFillRunning(), true);
  assert.equal((await fillRadioPlaylists({}, h.deps as any)).stoppedBecause, 'already_running');
  release(); await first; assert.equal(isFillRunning(), false);
});

const EIGHT = 'world-update,tech-news,science-discoveries,space-nasa,health-wellness,markets-finance,sports-roundup,gaming';

test('a language filter that matches no enabled language is NOT widened to all enabled languages', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es,pt' } });
  const sum = await fillRadioPlaylists({ languages: ['fr'] }, h.deps as any);
  assert.equal(sum.stoppedBecause, 'no_matching_languages'); assert.equal(h.saved.length, 0); assert.equal(sum.languages.length, 0);
  assert.equal((await h.s.budget.status()).bookedUsd, 0);
});

test('a CONTENT rejection (deny-listed word) is recorded as rejected, nothing is saved, and it never trips the language breaker', async () => {
  const bad = JSON.parse(scriptOf('es')); bad[3].text = `${bad[3].text} Qué mierda de decisión.`;
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es', RADIO_NONEN_TOPICS: EIGHT }, script: JSON.stringify(bad) });
  const sum = await fillRadioPlaylists({}, h.deps as any);
  const st = (await h.s.budget.status()).languages.es;
  assert.equal(h.saved.length, 0); assert.equal(st.rejected, 8); assert.equal(st.gateFail, 0); assert.equal(st.tripped, false);
  assert.equal(sum.languages[0].stoppedBecause, undefined, 'the language was tried for every topic');
});

test('the UTC day is pinned at the start of the run: a run that crosses 00:00 UTC stays on one day', async () => {
  let calls = 0;
  const now = () => (calls++ < 2 ? new Date('2026-11-29T23:59:50Z') : new Date('2026-11-30T00:00:10Z'));
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' }, now });
  await fillRadioPlaylists({}, h.deps as any);
  assert.equal(h.saved.length, 3);
  assert.ok(h.dates.every((d) => d === '2026-11-29'), h.dates.join()); assert.ok(h.existDays.every((d) => d === '2026-11-29'));
  assert.deepEqual(Object.keys(await h.s.store.getDay('2026-11-30')), []);
  assert.equal((await h.s.store.getDay('2026-11-29')).es.ok, 3);
});

test('speech unavailable raises an alert with the reason, once', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' }, key: undefined });
  await fillRadioPlaylists({}, h.deps as any);
  const r = h.s.reports.filter((x) => x.flow === 'audexa_radio_nonen_tts_unavailable');
  assert.equal(r.length, 1); assert.equal(r[0].ctx.reason, 'no_key'); assert.equal(r[0].ctx.language, 'es');
});

test('a 402 from the speech API pauses the radio persistently and alerts', async () => {
  const h = harness({ env: { RADIO_NONEN_LANGS: 'es' } });
  const ra402 = { ...(h.deps.pipeline as any).engine, readaloud: (x: any) => new ReadAloudClient({ format: 'pcm', apiKey: () => 'k', fetchImpl: (async () => new Response('x', { status: 402 })) as any, sleep: async () => {}, ...x }) };
  const deps = { ...h.deps, pipeline: { ...h.deps.pipeline, engine: ra402 } };
  await fillRadioPlaylists({}, deps as any);
  assert.ok(h.s.reports.some((x) => x.flow === 'audexa_radio_nonen_tts_out_of_credits'));
  assert.match((await h.s.budget.pausedReason())!, /readaloud_out_of_credits/);
  assert.equal(h.saved.length, 0);
});
