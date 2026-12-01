import test from 'node:test';
import assert from 'node:assert/strict';
import { AllowanceGate, allowanceMode, limitsOf } from './allowanceGate';
import { MemoryAllowanceStore, SupabaseAllowanceStore, hashKey, type AllowanceStore } from './allowanceStore';
import { DailyAllowance, clientKey } from './dailyAllowance';
import { GenerateGuard, callerKey } from './generateGuard';

const failing = (): AllowanceStore => ({ take: async () => { throw new Error('store down'); } });
const slow = (): AllowanceStore => ({ take: () => new Promise(() => {}) });

function make(env: Record<string, string> = {}, store: AllowanceStore = new MemoryAllowanceStore()) {
  const logs: string[] = []; const reports: string[] = [];
  const gate = new AllowanceGate({ store, env: () => env, now: () => new Date('2026-11-30T10:00:00Z'), log: (m) => logs.push(m), report: (f) => reports.push(f) });
  return { gate, logs, reports, env };
}
const mem = (a: DailyAllowance, feature: 'qa' | 'deepdive' | 'station', key: string) => () => a.take(feature, key);
const quiet = (env: Record<string, string> = {}) => new DailyAllowance(() => env, () => new Date('2026-11-30T10:00:00Z'), () => {});

test('mode: default is report; off spellings; an unknown value reads as enforce', () => {
  assert.equal(allowanceMode({}), 'report');
  assert.equal(allowanceMode({ ALLOWANCE_STORE_MODE: 'report' }), 'report');
  for (const v of ['off', '0', 'false', 'no']) assert.equal(allowanceMode({ ALLOWANCE_STORE_MODE: v }), 'off');
  assert.equal(allowanceMode({ ALLOWANCE_STORE_MODE: 'enforse' }), 'enforce');
  assert.equal(allowanceMode({ ALLOWANCE_STORE_MODE: 'enforce' }), 'enforce');
});

test('enforce: the count survives a restart (a new in-process counter on the same durable store still refuses)', async () => {
  const store = new MemoryAllowanceStore();
  const env = { ALLOWANCE_STORE_MODE: 'enforce', ALLOWANCE_QA_CLIENT: '2' };
  const first = make(env, store);
  const a1 = quiet();
  assert.equal((await first.gate.admit('qa', 'ip:1.2.3.4', null, mem(a1, 'qa', 'ip:1.2.3.4'))).allowed, true);
  assert.equal((await first.gate.admit('qa', 'ip:1.2.3.4', null, mem(a1, 'qa', 'ip:1.2.3.4'))).allowed, true);
  // deploy: new process, empty memory counter, same store
  const second = make(env, store);
  const a2 = quiet();
  const d = await second.gate.admit('qa', 'ip:1.2.3.4', null, mem(a2, 'qa', 'ip:1.2.3.4'));
  assert.deepEqual([d.allowed, d.reason, d.status], [false, 'client_limit', 429]);
  // and the old in-process counter alone would have let it through again: that is the defect this closes
  assert.equal(a2.take('qa', 'ip:1.2.3.4').allowed, true);
});

test('report: the in-process counter decides, the store is written, would-be refusals are counted and nothing is refused', async () => {
  const store = new MemoryAllowanceStore();
  const { gate, logs } = make({ ALLOWANCE_QA_CLIENT: '1' }, store);
  const a = quiet({ ALLOWANCE_QA_CLIENT: '1' });
  // pre-fill the durable store as if another machine / an earlier run had used the client's unit
  await store.take('2026-11-30', 'qa', 'ip:9.9.9.9', null, limitsOf('qa', { ALLOWANCE_QA_CLIENT: '1' }));
  const d = await gate.admit('qa', 'ip:9.9.9.9', null, mem(a, 'qa', 'ip:9.9.9.9'));
  assert.equal(d.allowed, true, 'report mode never refuses on the durable store');
  assert.deepEqual(gate.stats().wouldRefuse, { 'qa:client_limit': 1 });
  assert.ok(logs.some((l) => /would refuse qa: client_limit/.test(l)));
  // the in-process counter still decides: second request is over its limit of 1
  const d2 = await gate.admit('qa', 'ip:9.9.9.9', null, mem(a, 'qa', 'ip:9.9.9.9'));
  assert.deepEqual([d2.allowed, d2.status], [false, 429]);
});

test('report: a store that fails admits (nothing changes for users) and is counted and reported once a day', async () => {
  const { gate, reports } = make({}, failing());
  const a = quiet();
  for (let i = 0; i < 3; i++) assert.equal((await gate.admit('qa', 'ip:1.1.1.1', null, mem(a, 'qa', 'ip:1.1.1.1'))).allowed, true);
  assert.equal(gate.stats().storeFailures, 3);
  assert.deepEqual(reports, ['allowance_store_unavailable']);
});

test('off: the store is not called at all', async () => {
  let called = 0;
  const { gate } = make({ ALLOWANCE_STORE_MODE: 'off' }, { take: async () => { called++; return { ok: true }; } });
  assert.equal((await gate.admit('qa', 'ip:1.1.1.1', null, () => ({ allowed: true }))).allowed, true);
  assert.equal(called, 0);
});

test('enforce fails closed: a store that errors or does not answer refuses the paid action with a retryable 503', async () => {
  for (const store of [failing(), slow()]) {
    const { gate } = make({ ALLOWANCE_STORE_MODE: 'enforce', ALLOWANCE_STORE_TIMEOUT_MS: '100' }, store);
    const d = await gate.admit('deepdive', 'u:abc', null, () => ({ allowed: true }));
    assert.deepEqual([d.allowed, d.reason, d.status], [false, 'store_unavailable', 503]);
  }
});

test('enforce: one address cannot get around its count by changing the id it sends (generate, install id in the body)', async () => {
  const env = { ALLOWANCE_STORE_MODE: 'enforce', GENERATE_CALLER_DAILY_LIMIT: '2', GENERATE_GLOBAL_DAILY_LIMIT: '1000' }; // address limit = 4 x client
  const { gate } = make(env);
  const guard = new GenerateGuard(() => ({ perCaller: 2, global: 1000 }));
  let admitted = 0;
  for (let i = 0; i < 30; i++) {
    const key = callerKey({ body: { installId: `install-${String(i).padStart(8, '0')}` }, ip: '203.0.113.7' } as never);
    const d = await gate.admit('generate', key, '203.0.113.7', () => guard.take(key));
    if (d.allowed) admitted++; else assert.equal(d.reason, 'address_limit');
  }
  assert.equal(admitted, 8, 'client limit 2 x 4 = 8 from one address, however many install ids it invents');
  // the in-process guard alone admits all 30 (each fresh id has its own allowance)
  const bare = new GenerateGuard(() => ({ perCaller: 2, global: 1000 }));
  let n = 0; for (let i = 0; i < 30; i++) if (bare.take(`i:install-${i}`).allowed) n++;
  assert.equal(n, 30);
});

test('enforce: the feature total and the combined estimate hold across clients and across processes', async () => {
  const store = new MemoryAllowanceStore();
  const env = { ALLOWANCE_STORE_MODE: 'enforce' };
  const gates = [make(env, store).gate, make(env, store).gate]; // two machines
  let spent = 0;
  for (let i = 0; i < 40; i++) {
    const d = await gates[i % 2].admit('deepdive', `u:user${i}`, null, () => ({ allowed: true }));
    if (d.allowed) spent += 10;
  }
  assert.equal(spent, 200, 'deep dive: 20 units of 10 cents, the 200-cent day, never more');
  assert.equal((await gates[0].admit('station', 'u:z', null, () => ({ allowed: true }))).reason, 'total_limit');
});

test('the durable store gets hashes, never the address or id; the Supabase store maps the answer and throws on anything else', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  let reply: { data: unknown; error: { message: string } | null } = { data: { ok: true }, error: null };
  const s = new SupabaseAllowanceStore({ rpc: async (fn, args) => { calls.push([fn, args]); return reply; } });
  const l = limitsOf('qa', {});
  assert.deepEqual(await s.take('2026-11-30', 'qa', 'ip:203.0.113.7', 'u:alice', l), { ok: true });
  assert.equal(calls[0][0], 'allowance_take');
  const sent = JSON.stringify(calls[0][1]);
  assert.ok(!sent.includes('203.0.113.7') && !sent.includes('alice'));
  assert.equal(calls[0][1].p_client, hashKey('ip:203.0.113.7'));
  reply = { data: { ok: false, reason: 'address_limit' }, error: null };
  assert.deepEqual(await s.take('2026-11-30', 'qa', 'a', null, l), { ok: false, reason: 'address_limit' });
  reply = { data: { ok: false, reason: 'surprise' }, error: null };
  await assert.rejects(s.take('2026-11-30', 'qa', 'a', null, l), /malformed/);
  reply = { data: null, error: { message: 'function not found' } };
  await assert.rejects(s.take('2026-11-30', 'qa', 'a', null, l), /function not found/);
});

test('clientKey and callerKey use the Fly address when FLY_APP_NAME is set', () => {
  const was = process.env.FLY_APP_NAME;
  process.env.FLY_APP_NAME = 'ai-radio-backend';
  try {
    const r = { ip: '172.16.0.1', headers: { 'fly-client-ip': '203.0.113.7' }, body: {} } as never;
    assert.equal(clientKey(r), 'ip:203.0.113.7');
    assert.equal(callerKey(r), 'ip:203.0.113.7');
  } finally {
    if (was === undefined) delete process.env.FLY_APP_NAME; else process.env.FLY_APP_NAME = was;
  }
});
