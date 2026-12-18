import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createPersonalFailures } from './personalFailures';
import { requireSelf } from './user-auth';
import type { UserFailureReport } from './userFailures';

const A = '1f7a0000-1111-4222-8333-444444444444';
async function run(on: boolean, email = 'person@host.io', token = 'Bearer t') {
  if (on) process.env.REPORT_USER_REF = '1'; else delete process.env.REPORT_USER_REF;
  const sent: UserFailureReport[] = []; const answers = [429, 500, 200];
  const app = express();
  app.use(createPersonalFailures((r) => sent.push(r)));
  const r = express.Router();
  r.post('/:userId/brief', requireSelf(() => async () => ({ id: A, email })), (_req, res) => { const s = answers.shift()!; res.status(s).json(s === 429 ? { error: 'daily_limit', limit: 3 } : {}); });
  app.use('/api/user', r);
  const srv = app.listen(0);
  for (let i = 0; i < 3; i++) await (await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/user/${encodeURIComponent(email)}/brief`, { method: 'POST', headers: token ? { authorization: token } : {} })).text();
  await new Promise((d) => setTimeout(d, 20));
  srv.close(); delete process.env.REPORT_USER_REF;
  return sent;
}
test('switched on: the limit by name, the server error and the success, with the account id and never the address in the path', async () => {
  const sent = await run(true);
  assert.deepEqual(sent.map((s) => [s.kind, s.flow, s.message, s.userRef]), [
    ['refusal', 'POST /api/user/:userId/brief', 'HTTP 429 daily_limit', A], ['refusal', 'POST /api/user/:userId/brief', 'HTTP 500', A],
    ['recovered', 'POST /api/user/:userId/brief', 'worked after failing', A]]);
  assert.equal(sent[0].context.limit, '3');
  assert.ok(!/host\.io/.test(JSON.stringify(sent)));
});
test('switched off (today): only the refusal is counted, without an account', async () => {
  const sent = await run(false);
  assert.equal(sent.length, 1); assert.ok(!JSON.stringify(sent).includes(A));
});
test('nobody signed in, or a test account: nothing', async () => {
  assert.deepEqual(await run(true, 'person@host.io', ''), []);
  assert.deepEqual(await run(true, 'first.last.12345@gmail.com'), []);
});
