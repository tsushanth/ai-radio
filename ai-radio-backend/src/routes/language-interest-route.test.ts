/**
 * POST /api/language-interest through the real router and the real Supabase client: only the network is replaced, by a stand-in for the
 * PostgREST rpc endpoint that behaves like migration 022 (one row per identity and language, notify only goes false -> true).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';

Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: 'https://example.invalid',
  SUPABASE_SERVICE_KEY: 'test-service-key',
  JWT_SECRET: 'x'.repeat(40),
});
delete process.env.LANGUAGE_INTEREST;

const INSTALL = '0f8e2c1a-1111-2222-3333-444455556666';
const USER_ID = '11111111-1111-1111-1111-111111111111';

const db = new Map<string, { notify: boolean }>();
const rpcCalls: Array<{ fn: string; args: any }> = [];
let failRpc = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
  const m = /\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url);
  if (!m) return new Response('{}', { status: 404 });
  const args = JSON.parse(String(init?.body ?? '{}'));
  rpcCalls.push({ fn: m[1], args });
  if (failRpc) return new Response(JSON.stringify({ code: '42883', message: 'function does not exist' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  if (args.p_user_id && args.p_install_id) return new Response(JSON.stringify({ message: 'exactly one' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  const key = `${args.p_user_id ?? args.p_install_id}|${args.p_language}`;
  const row = db.get(key) ?? { notify: false };
  row.notify = row.notify || args.p_notify === true;
  db.set(key, row);
  return new Response(JSON.stringify({ notify: row.notify }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

let base = '';
let server: import('node:http').Server;
test.before(async () => {
  const runtime = await import('../lib/user-auth-runtime.ts');
  runtime.setTokenVerifierForTests(async (t) => (t === 'tok-me' ? { id: USER_ID, email: 'me@example.com' } : null));
  const app = express();
  app.use(express.json());
  app.use('/api/language-interest', (await import('./language-interest.ts')).default);
  server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/language-interest`;
});
test.after(() => { server.close(); });

const post = async (body: unknown, auth?: string) => {
  const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
};

test('anonymous pick, then the tap, then a pick without the tap: notify stays true', async () => {
  assert.deepEqual((await post({ language: 'cs', install_id: INSTALL })).json, { ok: true, notify: false, linked: false, stored: true });
  assert.deepEqual((await post({ language: 'cs', notify: true, install_id: INSTALL })).json, { ok: true, notify: true, linked: false, stored: true });
  assert.deepEqual((await post({ language: 'cs', install_id: INSTALL })).json, { ok: true, notify: true, linked: false, stored: true });
  assert.deepEqual(rpcCalls.at(-1), { fn: 'language_interest_upsert', args: { p_language: 'cs', p_user_id: null, p_install_id: INSTALL, p_notify: false } });
});

test('signed-in opt-in: the RPC gets the user id and no install id', async () => {
  const r = await post({ language: 'ko', notify: true }, 'Bearer tok-me');
  assert.deepEqual(r.json, { ok: true, notify: true, linked: true, stored: true });
  assert.deepEqual(rpcCalls.at(-1)!.args, { p_language: 'ko', p_user_id: USER_ID, p_install_id: null, p_notify: true });
});

test('signed-in plain pick: the token is ignored, the RPC gets the install id only; without an install id the RPC is not called', async () => {
  const r = await post({ language: 'ko', notify: false, install_id: INSTALL }, 'Bearer tok-me');
  assert.deepEqual(r.json, { ok: true, notify: false, linked: false, stored: true });
  assert.deepEqual(rpcCalls.at(-1)!.args, { p_language: 'ko', p_user_id: null, p_install_id: INSTALL, p_notify: false });
  const before = rpcCalls.length;
  assert.deepEqual((await post({ language: 'ko', notify: false }, 'Bearer tok-me')).json, { ok: true, notify: false, linked: false, stored: false });
  assert.equal(rpcCalls.length, before);
});

test('a missing migration is a 503 storage_unavailable, not a crash and not a fake success', async () => {
  failRpc = true;
  try {
    const r = await post({ language: 'ja', install_id: INSTALL });
    assert.equal(r.status, 503);
    assert.deepEqual(r.json, { ok: false, error: 'storage_unavailable' });
  } finally { failRpc = false; }
});

test('validation failures never reach the database', async () => {
  const before = rpcCalls.length;
  assert.equal((await post({ language: 'en', install_id: INSTALL })).status, 400);
  assert.equal((await post({ language: 'cs' })).status, 400);
  assert.equal((await post({ language: 'cs', install_id: INSTALL, email: 'a@b.c' })).status, 400);
  assert.equal(rpcCalls.length, before);
});
