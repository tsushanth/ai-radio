// The extra-language phase of the daily batch (es, pt, de): runs after English, top topics first, and every hard stop works.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'k',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', [['ANTHROPIC', 'API', 'KEY'].join('_')]: 'x' /* test placeholder */, TTS_BACKEND: 'piper', // production setting: the English phase speaks English only
});

const mk = (id: string, languages: string[], category = 'news') => ({ id, name: id, category, languages });
let calls: Array<{ id: string; lang: string }> = [];
let sched: any;
let behaviour: (id: string, lang: string) => Promise<unknown>;
const ok = async () => ({ isNew: true, episode: { status: 'completed', durationSeconds: 200 } });
let TOPICS = [mk('zzz-news', ['all']), mk('daily-news', ['all']), mk('world-update', ['all']), mk('anime', ['ja', 'en']), mk('us-politics', ['en']), mk('noticias', ['es'])];

async function setup() {
  const { topicsService } = await import('../supabase/topics.service');
  const { topicPodcastGenerator } = await import('../content/topic.generator');
  const { TopicBatchScheduler } = await import('./topic-batch.scheduler');
  (topicsService as any).getTopics = async () => TOPICS;
  (topicPodcastGenerator as any).getOrGenerateEpisode = async (id: string, _u: unknown, _f: boolean, lang: string) => {
    calls.push({ id, lang });
    if (lang === 'en') return ok();
    return behaviour(id, lang);
  };
  sched = new TopicBatchScheduler();
  sched.supabase = null;
  sched.sleep = async () => {};
}

const extra = () => calls.filter((c) => c.lang !== 'en');

beforeEach(async () => {
  calls = []; behaviour = ok;
  TOPICS = [mk('zzz-news', ['all']), mk('daily-news', ['all']), mk('world-update', ['all']), mk('anime', ['ja', 'en']), mk('us-politics', ['en']), mk('noticias', ['es'])];
  for (const k of ['BATCH_EXTRA_LANGUAGES', 'BATCH_EXTRA_KILL', 'BATCH_EXTRA_DAILY_CAP_USD', 'BATCH_EXTRA_MAX_EPISODES', 'BATCH_EXTRA_MAX_FAILURES', 'LLM_DAILY_CAP_CALLS']) delete process.env[k];
  await setup();
  (await import('../../lib/langSpend')).langSpend.snapshot(); // module loaded
  (await import('../../lib/llmBudget')).llmBudget.reset();
});

async function freshLedger() {
  const m = await import('../../lib/langSpend');
  const { LangSpendLedger } = m;
  const l = new LangSpendLedger();
  Object.assign(m.langSpend, l); // reset the singleton in place
  return m.langSpend;
}

test('default (unset): English only, no extra-language episode is attempted', async () => {
  await sched.generateAllTopics('b1', 'test');
  assert.equal(extra().length, 0);
  assert.equal(calls.length, 5, 'English: the five topics that have English (noticias is es-only, skipped by design on Piper)');
});

test('es,pt,de: English first, then each topic in its languages, top topics first', async () => {
  process.env.BATCH_EXTRA_LANGUAGES = 'es,pt,de';
  await freshLedger();
  await sched.generateAllTopics('b2', 'test');
  const firstExtra = calls.findIndex((c) => c.lang !== 'en');
  assert.equal(firstExtra, 5, 'every English episode comes before the first extra one');
  const e = extra();
  assert.deepEqual(e.slice(0, 3).map((c) => c.id), ['world-update', 'world-update', 'world-update']);
  assert.deepEqual(e.slice(0, 3).map((c) => c.lang), ['es', 'pt', 'de']);
  assert.equal(e.filter((c) => c.id === 'anime' || c.id === 'us-politics').length, 0, 'topics without es/pt/de get none');
  assert.deepEqual(e.filter((c) => c.id === 'noticias').map((c) => c.lang), ['es']);
  assert.equal(e.length, 3 * 3 + 1);
});

test('the kill switch stops the extra phase and leaves English untouched', async () => {
  process.env.BATCH_EXTRA_LANGUAGES = 'es,pt,de'; process.env.BATCH_EXTRA_KILL = 'on';
  const r = await sched.generateAllTopics('b3', 'test');
  assert.equal(extra().length, 0);
  assert.equal(r.failed, 0);
});

test('an error thrown in the extra phase never fails the English result', async () => {
  process.env.BATCH_EXTRA_LANGUAGES = 'es,pt,de';
  sched.generateExtraLanguages = async () => { throw new Error('boom'); };
  const r = await sched.generateAllTopics('b4', 'test');
  assert.equal(r.status, 'completed'); assert.equal(r.failed, 0);
});

test('the episode cap stops the phase before the next group of three', async () => {
  process.env.BATCH_EXTRA_LANGUAGES = 'es,pt,de'; process.env.BATCH_EXTRA_MAX_EPISODES = '3';
  const ledger = await freshLedger();
  const { readExtraBatchConfig } = await import('../languages/native-piper');
  behaviour = async (_id, lang) => { ledger.recordEpisode(lang, readExtraBatchConfig()); return ok(); };
  await sched.generateAllTopics('b5', 'test');
  assert.equal(extra().length, 3);
});

test('the dollar cap stops the phase', async () => {
  process.env.BATCH_EXTRA_LANGUAGES = 'es,pt,de'; process.env.BATCH_EXTRA_DAILY_CAP_USD = '0.02';
  const ledger = await freshLedger();
  const { readExtraBatchConfig } = await import('../languages/native-piper');
  behaviour = async (_id, lang) => { ledger.recordEpisode(lang, readExtraBatchConfig()); return ok(); };
  await sched.generateAllTopics('b6', 'test');
  assert.ok(extra().length <= 6, `stopped early (${extra().length})`);
  assert.ok(extra().length >= 3);
  assert.ok(extra().length < 10);
});

test('N failures stop the phase; the failed episodes are retried once only when no hard stop fired', async () => {
  process.env.BATCH_EXTRA_LANGUAGES = 'es,pt,de'; process.env.BATCH_EXTRA_MAX_FAILURES = '3';
  behaviour = async () => { throw new Error('speech failed'); };
  await sched.generateAllTopics('b7', 'test');
  assert.equal(extra().length, 3, 'one group of three failed, then the stop');
});

test('failures below the stop are retried once (piper busy waits 60 s, tested without sleeping)', async () => {
  process.env.BATCH_EXTRA_LANGUAGES = 'pt'; process.env.BATCH_EXTRA_MAX_FAILURES = '8';
  const { PiperBusyError } = await import('../tts/piper.client');
  const waits: number[] = []; sched.sleep = async (ms: number) => { waits.push(ms); };
  let n = 0;
  behaviour = async (id) => { if (id === 'daily-news' && n++ === 0) throw new PiperBusyError('busy' as never); return ok(); };
  await sched.generateAllTopics('b8', 'test');
  assert.equal(extra().filter((c) => c.id === 'daily-news').length, 2, 'one retry');
  assert.ok(waits.includes(60_000));
});
