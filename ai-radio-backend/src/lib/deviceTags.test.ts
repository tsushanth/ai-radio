import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceColumns, hasDeviceKeys, isKnownRobotModel } from './deviceTags.ts';
import { validateBatch, type AnalyticsConfig } from './analytics.ts';

const PLAY = 'com.android.vending';
const ID = '5b0e2f6a-3c1d-4e7a-9b8c-1a2b3c4d5e6f';
const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const cfg = { maxEventsPerRequest: 25 } as AnalyticsConfig;
const ev = (over: Record<string, unknown> = {}) => ({ name: 'topic_open', props: { topic_id: 'ai-ml' }, ...over });
const batch = (events: unknown[], over: Record<string, unknown> = {}) => ({ install_id: ID, platform: 'android', app_version: '12.16.12', events, ...over });

test('deviceColumns: nothing sent -> all null (old app versions)', () => {
  assert.deepEqual(deviceColumns({}, {}), { device_model: null, sdk_int: null, installer: null, is_test_lab: null, robot_suspect: null, prtest: null });
});

test('deviceColumns: top level applies, per-event wins, bad types -> null', () => {
  const body = { device_model: 'SM-S901U', sdk_int: 34, installer: PLAY, is_test_lab: false, prtest: false };
  assert.deepEqual(deviceColumns(body, {}), { device_model: 'SM-S901U', sdk_int: 34, installer: PLAY, is_test_lab: false, robot_suspect: false, prtest: false });
  assert.equal(deviceColumns(body, { device_model: 'Pixel 7' }).device_model, 'Pixel 7');
  assert.deepEqual(deviceColumns({ device_model: 1, sdk_int: 'x', installer: [], is_test_lab: 'no', robot_suspect: 0, prtest: {} }, null),
    { device_model: null, sdk_int: null, installer: null, is_test_lab: null, robot_suspect: null, prtest: null });
  assert.equal(deviceColumns({ sdk_int: '33' }, {}).sdk_int, 33);
});

test('deviceColumns: robot_suspect = client OR model OR non-Play installer OR test lab', () => {
  const base = { device_model: 'SM-S901U', sdk_int: 34, installer: PLAY, is_test_lab: false };
  assert.equal(deviceColumns(base, {}).robot_suspect, false);
  assert.equal(deviceColumns({ ...base, robot_suspect: true }, {}).robot_suspect, true);
  assert.equal(deviceColumns({ ...base, installer: 'com.android.shell' }, {}).robot_suspect, true);
  assert.equal(deviceColumns({ ...base, installer: null }, {}).robot_suspect, false);
  assert.equal(deviceColumns({ ...base, is_test_lab: true }, {}).robot_suspect, true);
  assert.equal(deviceColumns({ ...base, device_model: 'IN2025', sdk_int: 30 }, {}).robot_suspect, true);
});

test('isKnownRobotModel: list, sdk conditions, manufacturer prefix', () => {
  for (const [m, s] of [['OnePlus8Pro', 30], ['OnePlus OnePlus8Pro', 30], ['IN2023', 30], ['Pixel 8 Pro', 33], ['Google Pixel 8 Pro', 30], ['HRY-LX1T', 31], ['A0001', null], ['sdk_gphone64_arm64', 34], ['generic_x86', 28], ['Some emulator', 28], ['QEMU', 1]] as const) {
    assert.equal(isKnownRobotModel(m, s), true, `${m} ${s}`);
  }
  for (const [m, s] of [['OnePlus8Pro', 33], ['Pixel 8 Pro', 34], ['SM-S901U', 34], [null, 30]] as const) {
    assert.equal(isKnownRobotModel(m, s), false, `${m} ${s}`);
  }
});

test('hasDeviceKeys', () => {
  assert.equal(hasDeviceKeys({ events: [] }, [{ name: 'x' }]), false);
  assert.equal(hasDeviceKeys({ sdk_int: 'junk' }, []), true);
  assert.equal(hasDeviceKeys({}, [{ prtest: true }]), true);
});

test('validateBatch: device keys accepted at top level and per event, never a 400', () => {
  const r: any = validateBatch(batch([ev(), ev({ device_model: 'Pixel 7', is_test_lab: 'garbage' })], { device_model: 'SM-S901U', sdk_int: 34, installer: PLAY, is_test_lab: false, robot_suspect: false, prtest: false }), cfg, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.rejected, 0);
  assert.equal(r.rows[0].device_model, 'SM-S901U');
  assert.equal(r.rows[0].robot_suspect, false);
  assert.equal(r.rows[1].device_model, 'Pixel 7');
  assert.equal(r.rows[1].is_test_lab, false); // invalid per-event value falls back to the top level
  const bad: any = validateBatch(batch([ev()], { sdk_int: { x: 1 }, installer: 7 }), cfg, NOW);
  assert.equal(bad.ok, true);
  assert.equal(bad.rows[0].sdk_int, null);
  assert.equal(bad.rows[0].robot_suspect, null); // nothing valid sent
});

test('validateBatch: an old client (no device keys) gets rows without device columns', () => {
  const r: any = validateBatch(batch([ev()]), cfg, NOW);
  assert.deepEqual(Object.keys(r.rows[0]).sort(), ['app_version', 'day', 'install_id', 'name', 'platform', 'props']);
});

test('validateBatch: other unknown keys are still refused', () => {
  const r: any = validateBatch(batch([ev()], { android_id: 'x' }), cfg, NOW);
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
});
