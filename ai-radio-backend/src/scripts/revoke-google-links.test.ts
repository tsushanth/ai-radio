import test from 'node:test';
import assert from 'node:assert/strict';
import { processRow, type Row } from './revoke-google-links';

const row = (over: Partial<Row> = {}): Row => ({ id: 'r1', user_email: 'A@Example.com', oauth_email: 'b@example.com', refresh_token: 'rt', ...over });

async function run(r: Row, status: number | 'down', keep: string[] = []) {
  const revoked: string[] = [];
  const removed: string[] = [];
  const outcome = await processRow(r, new Set(keep), async (t) => {
    revoked.push(t);
    if (status === 'down') throw new Error('network');
    return status;
  }, async (id) => { removed.push(id); });
  return { outcome, revoked, removed };
}

test('revokes the refresh token, then deletes the row', async () => {
  assert.deepEqual(await run(row(), 200), { outcome: 'revoked', revoked: ['rt'], removed: ['r1'] });
  assert.deepEqual(await run(row(), 400), { outcome: 'already_invalid', revoked: ['rt'], removed: ['r1'] });
});

test('a row without a refresh token, or of a TidyMail user, is deleted without asking Google', async () => {
  assert.deepEqual(await run(row({ refresh_token: null }), 200), { outcome: 'no_refresh_token', revoked: [], removed: ['r1'] });
  assert.deepEqual(await run(row(), 200, ['a@example.com']), { outcome: 'kept_grant', revoked: [], removed: ['r1'] });
  assert.deepEqual(await run(row(), 200, ['b@example.com']), { outcome: 'kept_grant', revoked: [], removed: ['r1'] });
});

test('when Google cannot be asked the row stays for a second run', async () => {
  for (const s of [500, 429, 'down'] as const) assert.deepEqual((await run(row(), s)).removed, [], String(s));
});
