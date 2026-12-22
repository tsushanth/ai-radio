import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'test-service-key',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', ANTHROPIC_API_KEY: 'x',
});

test('an expired token held in memory is re-read from the database (a newer one may be linked through another machine)', async () => {
  const { TokenManager } = await import('./token.manager');
  const m = new TokenManager() as any;
  let reads = 0;
  let row: any;
  const chain: any = { select: () => chain, eq: () => chain, single: async () => { reads++; return { data: row, error: null }; } };
  const stored = (token: string, expiresAt: Date) => ({ user_id: 'u', user_email: 'owner-key', provider: 'google', oauth_email: 'linked', access_token: token, refresh_token: null, expires_at: expiresAt.toISOString(), scopes: [], created_at: new Date().toISOString() });
  m.supabase = { from: () => chain };

  row = stored('old', new Date(Date.now() - 1000));
  assert.equal((await m.getToken('owner-key', 'google')).accessToken, 'old');
  row = stored('new', new Date(Date.now() + 3_600_000));
  assert.equal((await m.getToken('owner-key', 'google')).accessToken, 'new');
  assert.equal(reads, 2);
  assert.equal((await m.getToken('owner-key', 'google')).accessToken, 'new'); // current token: served from memory
  assert.equal(reads, 2);
});

// ax_daily_brief_token: the app re-sends a fresh access token (refresh_token "") before each Daily Brief. That must not erase a refresh
// token the server already holds, or the link stops working again an hour later.
test('a link without a refresh token keeps the stored one; an expired token is then refreshed with it', async () => {
  const { TokenManager } = await import('./token.manager');
  const m = new TokenManager() as any;
  const upserts: any[] = [];
  const row: any = { user_email: 'owner', provider: 'google', oauth_email: 'g', access_token: 'a0', refresh_token: 'keep-me', expires_at: new Date(Date.now() - 1000).toISOString(), scopes: [], created_at: new Date().toISOString() };
  const chain: any = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { refresh_token: row.refresh_token }, error: null }), single: async () => ({ data: row, error: null }) };
  m.supabase = { from: () => ({ ...chain, upsert: async (r: any) => { upserts.push(r); Object.assign(row, r); return { error: null }; } }) };

  await m.storeTokenFromLinkedAccount('owner', 'google', 'g', 'a1', null);
  assert.equal(upserts[0].refresh_token, 'keep-me');

  // Expire it and check getToken refreshes with the kept refresh token.
  let usedRefresh: string | undefined;
  m.providers.set('google', { refreshAccessToken: async (rt: string) => { usedRefresh = rt; return { accessToken: 'a2', refreshToken: rt, expiresAt: new Date(Date.now() + 3_600_000), scopes: [], provider: 'google' }; } });
  assert.equal((await m.getToken('owner', 'google')).accessToken, 'a1', 'a current token is served as is');
  // The hour passes (stored again already expired, still without a refresh token from the app).
  await m.storeTokenFromLinkedAccount('owner', 'google', 'g', 'a1', null, { expiresAt: new Date(Date.now() - 1000) });
  row.expires_at = new Date(Date.now() - 1000).toISOString();
  const t1 = await m.getToken('owner', 'google');
  assert.equal(usedRefresh, 'keep-me');
  assert.equal(t1.accessToken, 'a2');
});

test('an exchanged link stores the real expiry and scopes it was given', async () => {
  const { TokenManager } = await import('./token.manager');
  const m = new TokenManager() as any;
  const upserts: any[] = [];
  const chain: any = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: null }) };
  m.supabase = { from: () => ({ ...chain, upsert: async (r: any) => { upserts.push(r); return { error: null }; } }) };
  const exp = new Date(Date.now() + 3599_000);
  await m.storeTokenFromLinkedAccount('owner2', 'google', 'g', 'acc', 'ref', { expiresAt: exp, scopes: ['s1'] });
  assert.equal(upserts[0].refresh_token, 'ref');
  assert.equal(upserts[0].expires_at, exp.toISOString());
  assert.deepEqual(upserts[0].scopes, ['s1']);
});
