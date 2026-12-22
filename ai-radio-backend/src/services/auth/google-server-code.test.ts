import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'test-service-key',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', ['ANTHROPIC_API_KEY']: 'x', // placeholder: environment.ts requires it
});

test('a server auth code is exchanged with an empty redirect_uri and yields a refresh token and the real expiry', async () => {
  const { exchangeGoogleServerAuthCode, GOOGLE_TOKEN_URL } = await import('./google-server-code');
  let seen: { url: string; body: URLSearchParams } | undefined;
  const fetchFn = (async (url: any, init: any) => {
    seen = { url: String(url), body: new URLSearchParams(String(init.body)) };
    return new Response(JSON.stringify({ access_token: 'acc', refresh_token: 'ref', expires_in: 3599, scope: 'openid https://www.googleapis.com/auth/gmail.modify' }), { status: 200 });
  }) as typeof fetch;
  const r = await exchangeGoogleServerAuthCode('fake-code', { fetchFn, clientId: 'cid', clientSecret: 'sec', now: () => 1_000_000 });
  assert.equal(seen!.url, GOOGLE_TOKEN_URL);
  assert.equal(seen!.body.get('code'), 'fake-code');
  assert.equal(seen!.body.get('grant_type'), 'authorization_code');
  assert.equal(seen!.body.get('client_id'), 'cid');
  assert.equal(seen!.body.get('redirect_uri'), '', 'Android codes carry no redirect; GOOGLE_REDIRECT_URI would be a redirect_uri_mismatch');
  assert.deepEqual(r, { accessToken: 'acc', refreshToken: 'ref', expiresAt: new Date(1_000_000 + 3599_000), scopes: ['openid', 'https://www.googleapis.com/auth/gmail.modify'] });
});

test('a refused or broken exchange returns null (the caller keeps the app\'s access token)', async () => {
  const { exchangeGoogleServerAuthCode } = await import('./google-server-code');
  const refuse = (async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })) as typeof fetch;
  assert.equal(await exchangeGoogleServerAuthCode('c', { fetchFn: refuse, clientId: 'a', clientSecret: 'b' }), null);
  const boom = (async () => { throw new TypeError('network'); }) as typeof fetch;
  assert.equal(await exchangeGoogleServerAuthCode('c', { fetchFn: boom, clientId: 'a', clientSecret: 'b' }), null);
  assert.equal(await exchangeGoogleServerAuthCode('', { fetchFn: refuse, clientId: 'a', clientSecret: 'b' }), null);
});
