import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_KEY: 'test-service-key',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', ['ANTHROPIC_API_KEY']: 'x', // placeholder: environment.ts requires it
});

test('link body: server_auth_code may be absent, null (Android encodes defaults) or a code; older apps keep working', async () => {
  const { createLinkedAccountSchema } = await import('./linked-accounts');
  const base = { provider: 'google', email: 'a@b.co', access_token: 'acc', refresh_token: '' };
  assert.equal(createLinkedAccountSchema.safeParse(base).success, true);
  assert.equal(createLinkedAccountSchema.safeParse({ ...base, server_auth_code: null }).success, true);
  const r = createLinkedAccountSchema.safeParse({ ...base, server_auth_code: 'fake-server-code' });
  assert.equal(r.success && r.data.server_auth_code, 'fake-server-code');
  assert.equal(createLinkedAccountSchema.safeParse({ ...base, server_auth_code: 'x'.repeat(5000) }).success, false);
});
