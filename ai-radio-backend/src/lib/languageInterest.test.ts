import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  createInterestHandler,
  INTEREST_LANGUAGES,
  InterestLimiter,
  readInterestConfig,
  supabaseInterestStore,
  validateInterestBody,
  type InterestConfig,
  type InterestStore,
  type InterestWrite,
} from './languageInterest.ts';
import type { TokenVerifier } from './user-auth.ts';

const INSTALL = '0F8E2C1A-1111-2222-3333-444455556666';
const INSTALL_LC = INSTALL.toLowerCase();
const USER_ID = '11111111-1111-1111-1111-111111111111';
const verifier: TokenVerifier = async (t) => (t === 'tok-me' ? { id: USER_ID, email: 'me@example.com' } : null);
const CFG: InterestConfig = { enabled: true, perSubjectPerHour: 30, globalPerMinute: 600 };

/** In-memory twin of language_interest_upsert (migration 022): one row per identity and language, notify only goes false -> true. */
function memoryStore() {
  const rows = new Map<string, { userId: string | null; installId: string | null; language: string; notify: boolean }>();
  const calls: InterestWrite[] = [];
  const store: InterestStore = async (w) => {
    calls.push(w);
    const key = `${w.userId ?? w.installId}|${w.language}`;
    const prev = rows.get(key);
    const notify = (prev?.notify ?? false) || w.notify;
    rows.set(key, { userId: w.userId, installId: w.installId, language: w.language, notify });
    return { notify };
  };
  return { store, rows, calls };
}

async function serve(deps: Partial<Parameters<typeof createInterestHandler>[0]> & { store: InterestStore | null }) {
  const app = express();
  app.use(express.json());
  app.post('/api/language-interest', createInterestHandler({ getVerifier: () => verifier, getConfig: () => CFG, ...deps }) as any);
  const server = await new Promise<import('node:http').Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/language-interest`;
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any, headers: res.headers };
  };
  return { post, close: () => new Promise<void>((r) => server.close(() => r())) };
}

// ---- validation -----------------------------------------------------------------------------------------------------------

test('known languages: every additional podcast language plus ko and fil; never the ones that always work', () => {
  for (const c of ['cs', 'ja', 'hi', 'zh', 'ar', 'th', 'sr', 'ko', 'fil']) assert.ok(INTEREST_LANGUAGES.includes(c), c);
  for (const c of ['en', 'es', 'fr', 'de', 'pt', 'it', 'da']) assert.equal(INTEREST_LANGUAGES.includes(c), false, c);
});

test('validateInterestBody: accepts a language, defaults notify to false, lower-cases the install id', () => {
  assert.deepEqual(validateInterestBody({ language: 'cs' }), { ok: true, language: 'cs', notify: false, installId: null });
  assert.deepEqual(validateInterestBody({ language: 'ko', notify: true, install_id: INSTALL }), { ok: true, language: 'ko', notify: true, installId: INSTALL_LC });
});

test('validateInterestBody: regional and legacy tags map to the stored code', () => {
  const lang = (l: string) => (validateInterestBody({ language: l }) as any).language;
  assert.equal(lang('zh-TW'), 'zh');
  assert.equal(lang('zh_CN'), 'zh');
  assert.equal(lang('tl'), 'fil');
  assert.equal(lang('nb'), 'no');
  assert.equal(lang('CS'), 'cs');
  assert.equal(lang('sr-Latn'), 'sr');
});

test('validateInterestBody: rejects everything else with a code', () => {
  const err = (b: unknown) => { const r = validateInterestBody(b); return r.ok ? 'ok' : `${r.status}:${r.error}`; };
  assert.equal(err(null), '400:invalid_request');
  assert.equal(err([]), '400:invalid_request');
  assert.equal(err('cs'), '400:invalid_request');
  assert.equal(err({ language: 'cs', email: 'a@b.c' }), '400:invalid_request'); // no personal data accepted, ever
  assert.equal(err({}), '400:invalid_language');
  assert.equal(err({ language: 7 }), '400:invalid_language');
  assert.equal(err({ language: '' }), '400:invalid_language');
  assert.equal(err({ language: "cs'; drop table x;--" }), '400:invalid_language');
  assert.equal(err({ language: 'x'.repeat(40) }), '400:invalid_language');
  assert.equal(err({ language: 'xx' }), '400:unknown_language');
  assert.equal(err({ language: 'en' }), '400:unknown_language');
  assert.equal(err({ language: '__proto__' }), '400:invalid_language');
  assert.equal(err({ language: 'cs', notify: 'yes' }), '400:invalid_notify');
  assert.equal(err({ language: 'cs', notify: 1 }), '400:invalid_notify');
  assert.equal(err({ language: 'cs', install_id: 'not-a-uuid' }), '400:invalid_install_id');
  assert.equal(err({ language: 'cs', install_id: 5 }), '400:invalid_install_id');
});

test('readInterestConfig: on by default; off, false and 0 switch it off', () => {
  assert.equal(readInterestConfig({}).enabled, true);
  for (const v of ['off', 'OFF', 'false', '0']) assert.equal(readInterestConfig({ LANGUAGE_INTEREST: v }).enabled, false, v);
  assert.equal(readInterestConfig({ LANGUAGE_INTEREST: 'on' }).enabled, true);
  assert.equal(readInterestConfig({ LANGUAGE_INTEREST_PER_SUBJECT_PER_HOUR: '5' }).perSubjectPerHour, 5);
  assert.equal(readInterestConfig({ LANGUAGE_INTEREST_PER_SUBJECT_PER_HOUR: 'abc' }).perSubjectPerHour, 30);
});

// ---- handler --------------------------------------------------------------------------------------------------------------

test('anonymous: filed under the install id, answer {ok, notify, linked:false}', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    const r = await s.post({ language: 'cs', notify: false, install_id: INSTALL });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, notify: false, linked: false, stored: true });
    assert.deepEqual(m.calls, [{ language: 'cs', userId: null, installId: INSTALL_LC, notify: false }]);
  } finally { await s.close(); }
});

test('opt-in while signed in: filed under the user id and NO install id, even when the client sent one', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    const r = await s.post({ language: 'ko', notify: true, install_id: INSTALL }, { Authorization: 'Bearer tok-me' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, notify: true, linked: true, stored: true });
    assert.deepEqual(m.calls, [{ language: 'ko', userId: USER_ID, installId: null, notify: true }]);
  } finally { await s.close(); }
});

test('opt-in while signed in without an install id works (the way the app sends it)', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    const r = await s.post({ language: 'fil', notify: true }, { Authorization: 'Bearer tok-me' });
    assert.deepEqual(r.json, { ok: true, notify: true, linked: true, stored: true });
    assert.deepEqual(m.calls, [{ language: 'fil', userId: USER_ID, installId: null, notify: true }]);
  } finally { await s.close(); }
});

test('a plain pick is NEVER linked to the account: the token is ignored and the row goes under the install id', async () => {
  const m = memoryStore();
  const verified: string[] = [];
  const s = await serve({ store: m.store, getVerifier: () => async (t) => { verified.push(t); return verifier(t); } });
  try {
    const r = await s.post({ language: 'ko', notify: false, install_id: INSTALL }, { Authorization: 'Bearer tok-me' });
    assert.deepEqual(r.json, { ok: true, notify: false, linked: false, stored: true });
    assert.deepEqual(m.calls, [{ language: 'ko', userId: null, installId: INSTALL_LC, notify: false }]);
    const omitted = await s.post({ language: 'ko', install_id: INSTALL }, { Authorization: 'Bearer tok-me' }); // notify left out = plain pick
    assert.equal(omitted.json.linked, false);
    assert.equal(m.calls[1].userId, null);
    assert.deepEqual(verified, []); // the token is not even looked at
  } finally { await s.close(); }
});

test('a plain pick with a token and no install id: nothing to file it under, so 200 stored:false and nothing is written', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    const r = await s.post({ language: 'ko' }, { Authorization: 'Bearer tok-me' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, notify: false, linked: false, stored: false });
    assert.equal(m.calls.length, 0);
    assert.equal(m.rows.size, 0);
  } finally { await s.close(); }
});

test('an opt-in is never downgraded: a later plain pick from the same install does not touch it', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    await s.post({ language: 'ko', notify: true }, { Authorization: 'Bearer tok-me' });
    await s.post({ language: 'ko', notify: false, install_id: INSTALL }, { Authorization: 'Bearer tok-me' });
    assert.equal(m.rows.get(`${USER_ID}|ko`)!.notify, true);
    assert.equal(m.rows.get(`${INSTALL_LC}|ko`)!.notify, false);
  } finally { await s.close(); }
});

test('opt-in with an invalid or expired token falls back to the install id; with no install id it is 401 (the app retries)', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    const fallback = await s.post({ language: 'cs', notify: true, install_id: INSTALL }, { Authorization: 'Bearer expired' });
    assert.deepEqual(fallback.json, { ok: true, notify: true, linked: false, stored: true });
    assert.equal(m.calls[0].userId, null);
    const bare = await s.post({ language: 'cs', notify: true }, { Authorization: 'Bearer expired' });
    assert.equal(bare.status, 401);
    assert.deepEqual(bare.json, { ok: false, error: 'unauthorized' });
    const junk = await s.post({ language: 'cs', notify: true }, { Authorization: 'Basic abc' });
    assert.equal(junk.status, 401);
    assert.equal(m.calls.length, 1);
  } finally { await s.close(); }
});

test('no token and no install id: 400 identity_required, nothing stored (plain pick or opt-in)', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    const r = await s.post({ language: 'cs' });
    assert.equal(r.status, 400);
    assert.deepEqual(r.json, { ok: false, error: 'identity_required' });
    assert.equal((await s.post({ language: 'cs', notify: true })).status, 400);
    assert.equal(m.calls.length, 0);
  } finally { await s.close(); }
});

test('notify only goes false -> true: a later pick without the tap keeps it, and it never goes back', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    assert.equal((await s.post({ language: 'cs', install_id: INSTALL })).json.notify, false);
    assert.equal((await s.post({ language: 'cs', notify: true, install_id: INSTALL })).json.notify, true);
    assert.equal((await s.post({ language: 'cs', notify: false, install_id: INSTALL })).json.notify, true);
    assert.equal((await s.post({ language: 'cs', install_id: INSTALL })).json.notify, true);
    assert.equal(m.rows.size, 1);
    // another language is another row and starts without the tap
    assert.equal((await s.post({ language: 'ja', install_id: INSTALL })).json.notify, false);
    assert.equal(m.rows.size, 2);
  } finally { await s.close(); }
});

test('bad bodies are 400 with a code and store nothing', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    for (const [body, code] of [[{ language: 'en', install_id: INSTALL }, 'unknown_language'], [{ language: 'cs', notify: 'x', install_id: INSTALL }, 'invalid_notify'], [{ language: 'cs', email: 'a@b.c', install_id: INSTALL }, 'invalid_request']] as const) {
      const r = await s.post(body);
      assert.equal(r.status, 400);
      assert.equal(r.json.error, code);
    }
    assert.equal(m.calls.length, 0);
  } finally { await s.close(); }
});

test('kill switch: 503 disabled, nothing read or stored', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store, getConfig: () => ({ ...CFG, enabled: false }) });
  try {
    const r = await s.post({ language: 'cs', install_id: INSTALL });
    assert.equal(r.status, 503);
    assert.deepEqual(r.json, { ok: false, error: 'disabled' });
    assert.equal(m.calls.length, 0);
  } finally { await s.close(); }
});

test('storage: not configured and failing writes are 503 storage_unavailable', async () => {
  const none = await serve({ store: null });
  const failing = await serve({ store: async () => null });
  try {
    for (const s of [none, failing]) {
      const r = await s.post({ language: 'cs', install_id: INSTALL });
      assert.equal(r.status, 503);
      assert.deepEqual(r.json, { ok: false, error: 'storage_unavailable' });
    }
  } finally { await none.close(); await failing.close(); }
});

test('a throwing store is a 500 internal_error without details', async () => {
  const s = await serve({ store: async () => { throw new Error('secret detail'); } });
  try {
    const r = await s.post({ language: 'cs', install_id: INSTALL });
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { ok: false, error: 'internal_error' });
  } finally { await s.close(); }
});

test('rate limit per install: 429 with Retry-After once the hourly cap is used, other installs unaffected', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store, getConfig: () => ({ ...CFG, perSubjectPerHour: 3 }), limiter: new InterestLimiter() });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await s.post({ language: 'cs', install_id: INSTALL })).status, 200);
    const blocked = await s.post({ language: 'cs', install_id: INSTALL });
    assert.equal(blocked.status, 429);
    assert.deepEqual(blocked.json, { ok: false, error: 'rate_limited' });
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    assert.equal((await s.post({ language: 'cs', install_id: '0f8e2c1a-1111-2222-3333-999955556666' })).status, 200);
    assert.equal(m.calls.length, 4); // the blocked one never reached the store
  } finally { await s.close(); }
});

test('rate limit per signed-in user, and a global cap', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store, getConfig: () => ({ ...CFG, perSubjectPerHour: 2, globalPerMinute: 4 }), limiter: new InterestLimiter() });
  try {
    const me = { Authorization: 'Bearer tok-me' };
    assert.equal((await s.post({ language: 'cs', notify: true }, me)).status, 200);
    assert.equal((await s.post({ language: 'ja', notify: true }, me)).status, 200);
    assert.equal((await s.post({ language: 'ko', notify: true }, me)).status, 429);
    assert.equal((await s.post({ language: 'cs', install_id: INSTALL })).status, 200);
    assert.equal((await s.post({ language: 'cs', install_id: '0f8e2c1a-1111-2222-3333-999955556666' })).status, 200);
    assert.equal((await s.post({ language: 'cs', install_id: '0f8e2c1a-1111-2222-3333-888855556666' })).status, 429); // global 4 a minute
  } finally { await s.close(); }
});

test('the response and the store call carry nothing beyond ids and the language', async () => {
  const m = memoryStore();
  const s = await serve({ store: m.store });
  try {
    const r = await s.post({ language: 'cs', notify: true }, { Authorization: 'Bearer tok-me' });
    assert.deepEqual(Object.keys(r.json).sort(), ['linked', 'notify', 'ok', 'stored']);
    assert.deepEqual(Object.keys(m.calls[0]).sort(), ['installId', 'language', 'notify', 'userId']);
    assert.equal(JSON.stringify(m.calls).includes('example.com'), false); // the email address is never passed on
  } finally { await s.close(); }
});

// ---- Supabase store ----------------------------------------------------------------------------------------------------------

test('supabaseInterestStore calls the RPC with the row and returns the stored notify; errors and odd answers are null', async () => {
  const seen: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const make = (result: { data: any; error: unknown }) => supabaseInterestStore({ rpc: async (fn, args) => { seen.push({ fn, args }); return result; } })!;
  const row: InterestWrite = { language: 'cs', userId: null, installId: INSTALL_LC, notify: true };
  assert.deepEqual(await make({ data: { notify: true }, error: null })(row), { notify: true });
  assert.deepEqual(seen[0], { fn: 'language_interest_upsert', args: { p_language: 'cs', p_user_id: null, p_install_id: INSTALL_LC, p_notify: true } });
  assert.equal(await make({ data: null, error: { message: 'relation does not exist' } })(row), null);
  assert.equal(await make({ data: { notify: 'maybe' }, error: null })(row), null);
  assert.equal(await supabaseInterestStore({ rpc: async () => { throw new Error('network'); } })!(row), null);
  assert.equal(supabaseInterestStore(null), null);
});
