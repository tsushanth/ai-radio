/**
 * Language-change flow at the HTTP edge: GET /topics/:id/episode in a language the daily batch makes (es, pt, de) with nothing for today
 * serves the nearest episode and queues today's, under the same hard stops. The generator is stubbed: no model, no speech, no database.
 */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'test-service-key',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', [['ANTHROPIC', 'API', 'KEY'].join('_')]: 'x' /* test placeholder */, BATCH_SECRET: 'admin-secret-for-tests',
});
delete process.env.LLM_USAGE_KEY;

const topics: Record<string, any> = {
  'daily-news': { id: 'daily-news', name: 'Daily News', description: 'd', category: 'news', languages: ['all'] },
  'us-politics': { id: 'us-politics', name: 'US Politics', description: 'd', category: 'news', languages: ['en'] },
};
const gen = { generated: [] as Array<{ topicId: string; lang: string }>, today: null as any, nearest: {} as Record<string, any> };
let router: express.Router; let guard: any;

async function load() {
  const { topicPodcastGenerator } = await import('../services/content/topic.generator');
  const g = topicPodcastGenerator as any;
  g.getTopic = async (id: string) => topics[id];
  g.getExistingEpisode = async () => gen.today;
  g.getNearestPlayableEpisode = async (_t: string, lang: string) => gen.nearest[lang] ?? null;
  g.getOrGenerateEpisode = async (topicId: string, _u: unknown, _f: boolean, lang: string) => { gen.generated.push({ topicId, lang }); return { episode: {}, isNew: true, message: 'ok' }; };
  router = (await import('./topics')).default;
  guard = (await import('./topics')).generateGuard;
}

beforeEach(async () => {
  if (!router) await load();
  gen.generated.length = 0; gen.today = null; gen.nearest = {};
  for (const k of ['BATCH_EXTRA_LANGUAGES', 'BATCH_EXTRA_KILL', 'BATCH_EXTRA_DAILY_CAP_USD', 'BATCH_EXTRA_MAX_EPISODES', 'LANG_FALLBACK', 'LANG_QUEUE_DAILY_LIMIT']) delete process.env[k];
  process.env.BATCH_EXTRA_LANGUAGES = 'es,pt,de';
  (await import('../lib/llmBudget')).llmBudget.reset();
  const m = await import('../lib/langSpend'); Object.assign(m.langSpend, new m.LangSpendLedger());
  guard.day = '';
});

async function get(path: string) {
  const app = express(); app.use('/api/topics', router);
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/topics${path}`);
    return { status: res.status, json: (await res.json()) as any };
  } finally { server.close(); }
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const ep = (id: string, lang: string, date = '2026-12-01') => ({ id, language: lang, date, status: 'completed', audioUrl: 'https://x/a.mp3' });

test('today exists: served as before, no fallback key, nothing queued', async () => {
  gen.today = ep('today-pt', 'pt');
  const r = await get('/daily-news/episode?lang=pt');
  assert.equal(r.json.data.episode.id, 'today-pt'); assert.equal(r.json.data.fallback, undefined);
  await settle(); assert.equal(gen.generated.length, 0);
});

test('nothing for today, a recent same-language episode exists: it is served as previous_day and today is queued', async () => {
  gen.nearest.pt = ep('yesterday-pt', 'pt');
  const r = await get('/daily-news/episode?lang=pt');
  assert.equal(r.status, 200); assert.equal(r.json.data.episode.id, 'yesterday-pt');
  assert.equal(r.json.data.fallback.kind, 'previous_day'); assert.equal(r.json.data.fallback.servedLanguage, 'pt'); assert.equal(r.json.data.fallback.requestedLanguage, 'pt');
  assert.equal(r.json.data.queued, true);
  await settle(); assert.deepEqual(gen.generated, [{ topicId: 'daily-news', lang: 'pt' }]);
});

test('no same-language episode: the English one is served and today is queued', async () => {
  gen.nearest.en = ep('en-1', 'en');
  const r = await get('/daily-news/episode?lang=de');
  assert.equal(r.json.data.episode.id, 'en-1'); assert.equal(r.json.data.fallback.kind, 'english'); assert.equal(r.json.data.fallback.servedLanguage, 'en'); assert.equal(r.json.data.queued, true);
});

test('nothing at all to serve: the old "coming soon" answer', async () => {
  const r = await get('/daily-news/episode?lang=es');
  assert.equal(r.status, 200); assert.equal(r.json.data.episode.status, 'not_generated'); assert.equal(r.json.data.fallback, undefined);
});

test('a second request while today is being made does not start a second run', async () => {
  gen.nearest.es = ep('y-es', 'es');
  const { topicPodcastGenerator } = await import('../services/content/topic.generator');
  let release: () => void = () => {};
  (topicPodcastGenerator as any).getOrGenerateEpisode = async (topicId: string, _u: unknown, _f: boolean, lang: string) => { gen.generated.push({ topicId, lang }); await new Promise<void>((r) => { release = r; }); return { episode: {}, isNew: true, message: 'ok' }; };
  const a = await get('/daily-news/episode?lang=es'); const b = await get('/daily-news/episode?lang=es');
  assert.equal(a.json.data.queued, true); assert.equal(b.json.data.queued, false);
  assert.equal(b.json.data.fallback.kind, 'previous_day', 'still served');
  assert.equal(gen.generated.length, 1);
  release(); await settle();
});

test('hard stops: kill switch and the episode cap still serve the nearest episode but queue nothing', async () => {
  gen.nearest.pt = ep('y-pt', 'pt');
  process.env.BATCH_EXTRA_MAX_EPISODES = '0'; // cap of zero episodes
  const capped = await get('/daily-news/episode?lang=pt');
  assert.equal(capped.json.data.episode.id, 'y-pt'); assert.equal(capped.json.data.queued, false);
  delete process.env.BATCH_EXTRA_MAX_EPISODES;
  process.env.BATCH_EXTRA_KILL = 'on';
  const killed = await get('/daily-news/episode?lang=pt');
  assert.equal(killed.json.data.episode.status, 'not_generated', 'killed: the language is off, old behaviour');
  await settle(); assert.equal(gen.generated.length, 0);
});

test('LANG_FALLBACK=off, a language the batch does not make, English, and an English-only topic: no fallback', async () => {
  gen.nearest.pt = ep('y-pt', 'pt'); gen.nearest.en = ep('en-1', 'en'); gen.nearest.fr = ep('y-fr', 'fr');
  process.env.LANG_FALLBACK = 'off';
  assert.equal((await get('/daily-news/episode?lang=pt')).json.data.episode.status, 'not_generated');
  delete process.env.LANG_FALLBACK;
  assert.equal((await get('/daily-news/episode?lang=fr')).json.data.fallback, undefined);
  assert.equal((await get('/daily-news/episode?lang=en')).json.data.fallback, undefined);
  assert.equal((await get('/us-politics/episode?lang=pt')).json.data.fallback, undefined);
  await settle(); assert.equal(gen.generated.length, 0);
});

test('the dollar cap blocks the queue but not the fallback', async () => {
  gen.nearest.de = ep('y-de', 'de');
  process.env.BATCH_EXTRA_DAILY_CAP_USD = '0.001';
  const r = await get('/daily-news/episode?lang=de');
  assert.equal(r.json.data.episode.id, 'y-de'); assert.equal(r.json.data.queued, false);
});
