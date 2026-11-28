/** POST /api/batch/radio-playlists and GET /api/batch/radio-status: operator secret, validated language filter (never widened). */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'test-service-key',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', [['ANTHROPIC', 'API', 'KEY'].join('_')]: 'x', BATCH_SECRET: 'admin-secret-for-tests', RADIO_NONEN_LANGS: 'es,pt',
});

async function withServer(fn: (call: (method: string, path: string, body?: unknown, auth?: boolean) => Promise<Response>) => Promise<void>) {
  const router = (await import('./batch')).default;
  const app = express(); app.use(express.json()); app.use('/api/batch', router);
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/batch`;
    await fn((method, path, body, auth = true) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer admin-secret-for-tests' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }));
  } finally { server.close(); }
}

test('both radio routes need the operator secret', async () => {
  await withServer(async (call) => {
    assert.equal((await call('POST', '/radio-playlists', {}, false)).status, 401);
    assert.equal((await call('GET', '/radio-status', undefined, false)).status, 401);
  });
});

test('a language filter that is not a non-empty list, names an unknown language or a language that is not enabled is a 400, never "run everything"', async () => {
  await withServer(async (call) => {
    for (const body of [{ languages: [] }, { languages: 'es' }, { languages: ['xx'] }, { languages: ['fr'] }, { languages: ['es', 'de'] }]) {
      const r = await call('POST', '/radio-playlists', { ...body, dryRun: true });
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    const bad = await (await call('POST', '/radio-playlists', { languages: ['es', 'de', 'xx'] })).json() as any;
    assert.deepEqual(bad.languages, ['de', 'xx']);
  });
});

test('radio-status answers 200 with today\'s ceiling and no secret material', async () => {
  await withServer(async (call) => {
    const r = await call('GET', '/radio-status'); assert.equal(r.status, 200);
    const txt = await r.text(); const j = JSON.parse(txt);
    assert.equal(j.data.ceilingUsd, 2); assert.equal(j.data.bookedUsd, 0);
    assert.ok(!/admin-secret|test-service-key|RADIO_READALOUD/.test(txt));
  });
});
