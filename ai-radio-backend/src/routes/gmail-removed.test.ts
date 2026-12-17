/** What released apps get now that Gmail, Calendar and the Daily Brief are gone: readable text, nothing stored, never a 5xx. */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';

// The settings only have to exist: no request leaves this process.
for (const k of ['JWT_SECRET', 'SUPABASE_SERVICE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ANTHROPIC_API_KEY', 'BATCH_SECRET']) {
  process.env[k] = 'x'.repeat(40);
}
Object.assign(process.env, { NODE_ENV: 'test', SUPABASE_URL: 'https://example.invalid' });

const ME = 'me@example.com';
const AUTH = { Authorization: 'Bearer tok-me' };

async function withServer(fn: (send: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>, stored: unknown[]) => Promise<void>) {
  (await import('../lib/user-auth-runtime')).setTokenVerifierForTests(async (t) => (t === 'tok-me' ? { id: 'u1', email: ME } : null));
  const { tokenManager } = await import('../services/auth/token.manager');
  const stored: unknown[] = [];
  (tokenManager as any).storeTokenFromLinkedAccount = async (...a: unknown[]) => { stored.push(a); };
  const app = express();
  app.use(express.json());
  app.use('/podcast', (await import('./podcast')).default);
  app.use('/auth', (await import('./auth')).default);
  app.use('/linked-accounts', (await import('./linked-accounts')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    await fn((method, path, body, headers = {}) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
    }), stored);
  } finally {
    server.close();
  }
}

test('connect links: a page for a browser, JSON for an API caller, no redirect to Google', async () => {
  await withServer(async (send) => {
    for (const path of ['/auth/oauth/google?scope=gmail.modify', '/auth/oauth/google?scope=calendar', '/auth/oauth/google/callback?code=c&state=s']) {
      const page = await send('GET', path, undefined, { Accept: 'text/html,*/*;q=0.8' });
      assert.equal(page.status, 410, path);
      assert.equal(page.headers.get('location'), null);
      assert.match(await page.text(), /no longer connects to Gmail/);
      const api = await send('GET', path, undefined, { Accept: 'application/json' });
      assert.equal(((await api.json()) as any).error, 'GMAIL_REMOVED');
    }
  });
});

test('linking from a released app stores nothing and is not an error status', async () => {
  await withServer(async (send, stored) => {
    const res = await send('POST', `/linked-accounts/${ME}`, { provider: 'google', email: ME, access_token: 'a' }, AUTH);
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as any).success, false);
    assert.deepEqual(stored, []);
  });
});

test('the Daily Brief of a released app ends in a failed job that carries the message (the shape Android parses)', async () => {
  await withServer(async (send) => {
    const script = (await (await send('POST', '/podcast/script', { user_id: ME }, AUTH)).json()) as any;
    assert.equal(script.script, undefined); // Android then falls through to generate-async
    const started = await send('POST', '/podcast/generate-async', { user_id: ME }, AUTH);
    assert.equal(started.status, 202);
    const { jobId, status, message } = (await started.json()) as any;
    assert.ok(jobId && status && message);
    const job = (await (await send('GET', `/podcast/job/${jobId}`, undefined, AUTH)).json()) as any;
    assert.equal(job.status, 'failed');
    for (const k of ['success', 'jobId', 'progress', 'message', 'createdAt', 'updatedAt']) assert.notEqual(job[k], undefined, k);
    assert.deepEqual(Object.keys(job.error).sort(), ['action', 'code', 'message', 'retryable']);
    assert.notEqual(job.error.action, 'RELINK_GMAIL');
    assert.match(job.error.message, /no longer connects to Gmail/);
  });
});
