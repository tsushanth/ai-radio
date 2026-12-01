/** The on-demand routes with the durable allowance store in enforce mode, and the input sizes checked before anything is spent. No network, no model calls. */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'test-service-key',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', GOOGLE_REDIRECT_URI: 'https://example.invalid/callback',
  PODCAST_RATE_LIMIT_MAX: '1000',
});
process.env[['ANTHROPIC', 'API', 'KEY'].join('_')] = 'placeholder'; // the config requires a value; no model is ever called here
delete process.env.FLY_APP_NAME;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
  return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

async function mount(t: { after(fn: () => void): void }) {
  const reached: string[] = [];
  const stub = (target: any, method: string, result: unknown) => { target[method] = async () => { reached.push(method); return result; }; };
  const { qaGenerator } = await import('../services/content/qa.generator');
  const { deepDiveGenerator } = await import('../services/content/deepdive.generator');
  const { interactionsService } = await import('../services/content/interactions.service');
  const { liveStationGenerator } = await import('../services/content/livestation.generator');
  stub(qaGenerator, 'askQuestion', {});
  stub(deepDiveGenerator, 'generateDeepDive', {});
  stub(interactionsService, 'generateExpansion', { success: true });
  const old = { id: 'old', generatedAt: new Date(0), expiresAt: new Date(0), durationSeconds: 1 };
  stub(liveStationGenerator, 'incrementListenerCount', undefined);
  (liveStationGenerator as any).getStationDetail = async () => ({ station: { id: 's1', name: 'S', refreshIntervalMinutes: 15, currentEpisode: old }, recentEpisodes: [] });
  (liveStationGenerator as any).generateEpisode = async () => { reached.push('generateEpisode'); return { ...old, id: 'new', generatedAt: new Date() }; };
  const app = express();
  app.set('trust proxy', 2);
  app.use(express.json());
  app.use('/qa', (await import('./qa')).default);
  app.use('/deepdive', (await import('./deepdive')).default);
  app.use('/interactions', (await import('./interactions')).default);
  app.use('/livestation', (await import('./livestation')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.on('listening', () => resolve()));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, ip = '203.0.113.1') => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `${ip}, 198.51.100.1` }, body: JSON.stringify(body) });
    return { status: r.status, retryAfter: r.headers.get('retry-after'), body: (await r.json()) as any };
  };
  return { reached, post };
}

test('enforce with the store down: paid on-demand actions answer 503 and reach no model; a station serves its latest episode', async (t) => {
  const { allowanceGate } = await import('../lib/allowanceGate');
  process.env.ALLOWANCE_STORE_MODE = 'enforce';
  allowanceGate.useStore({ take: async () => { throw new Error('store down'); } });
  t.after(() => { delete process.env.ALLOWANCE_STORE_MODE; });
  const { reached, post } = await mount(t);
  for (const [path, body] of [
    ['/qa/ask', { question: 'why', contextType: 'topic', contextId: 'c', userId: 'install-1' }],
    ['/interactions/tell-me-more', { context_type: 'topic', context_id: 'c' }],
    ['/deepdive/generate', { query: 'tides', userId: 'install-1' }],
  ] as const) {
    const r = await post(path, body);
    assert.equal(r.status, 503, path);
    assert.ok(Number(r.retryAfter) > 0);
    assert.equal(r.body.success, false);
  }
  assert.deepEqual(reached, [], 'nothing was spent');
  const station = await post('/livestation/s1/refresh', {});
  assert.equal(station.status, 200);
  assert.equal(station.body.data.episode.id, 'old');
  assert.ok(!reached.includes('generateEpisode'));
});

test('enforce with a working store: the durable count refuses the second request even from a process with an empty in-process counter', async (t) => {
  const { allowanceGate } = await import('../lib/allowanceGate');
  const { MemoryAllowanceStore } = await import('../lib/allowanceStore');
  process.env.ALLOWANCE_STORE_MODE = 'enforce';
  process.env.ALLOWANCE_QA_CLIENT = '1';
  const store = new MemoryAllowanceStore();
  allowanceGate.useStore(store);
  t.after(() => { delete process.env.ALLOWANCE_STORE_MODE; delete process.env.ALLOWANCE_QA_CLIENT; });
  const { post } = await mount(t);
  const body = { question: 'why', contextType: 'topic', contextId: 'c', userId: 'install-1' };
  assert.equal((await post('/qa/ask', body)).status, 200);
  const { dailyAllowance } = await import('../lib/dailyAllowance');
  dailyAllowance.reset(); // a deploy: the in-process counter starts again
  assert.equal((await post('/qa/ask', { ...body, userId: 'install-2' })).status, 429);
});

test('question size and type are checked before the allowance is taken or a model is reached', async (t) => {
  const { allowanceGate } = await import('../lib/allowanceGate');
  const { MemoryAllowanceStore } = await import('../lib/allowanceStore');
  process.env.ALLOWANCE_STORE_MODE = 'enforce';
  process.env.ALLOWANCE_QA_CLIENT = '1';
  allowanceGate.useStore(new MemoryAllowanceStore());
  t.after(() => { delete process.env.ALLOWANCE_STORE_MODE; delete process.env.ALLOWANCE_QA_CLIENT; });
  const { reached, post } = await mount(t);
  const ok = { question: 'why', contextType: 'topic', contextId: 'c', userId: 'install-1' };
  assert.equal((await post('/qa/ask', { ...ok, question: 'x'.repeat(501) })).status, 400);
  assert.equal((await post('/qa/ask', { ...ok, question: ['a', 'b'] })).status, 400);
  assert.equal((await post('/qa/ask', { ...ok, contextId: 'c'.repeat(129) })).status, 400);
  assert.equal((await post('/interactions/tell-me-more', { context_type: 'topic', context_id: 'c'.repeat(129) })).status, 400);
  assert.equal((await post('/interactions/tell-me-more', { context_type: 'topic', context_id: 'c', segment_type: { a: 1 } })).status, 400);
  assert.deepEqual(reached, []);
  assert.equal((await post('/qa/ask', ok)).status, 200, 'the rejected requests used none of the one allowed question');
});
