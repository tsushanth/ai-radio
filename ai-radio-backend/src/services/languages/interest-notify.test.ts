import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CAP, HARD_CAP, interestPushCap, interestPushFlagOn, interestPushMessage, runInterestNotify,
  type InterestRow, type MarkStatus, type NotifyDeps, type PushMessage, type Recipient,
} from './interest-notify.ts';
import { LANGUAGE_AVAILABLE_BODY } from '../../config/i18n/language-interest-push.ts';
import { INTEREST_LANGUAGES } from '../../lib/languageInterest.ts';

const U = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

/** In-memory twin of language_interest_claim: rows still to notify, claimed (attempt recorded) unless a dry run. */
function fixture(opts: { rows?: Array<Partial<InterestRow> & { notify?: boolean }>; recipients?: Record<number, Recipient>; sendOk?: (id: number) => boolean; env?: Record<string, string>; enabled?: boolean; paused?: string | null; configured?: boolean; throwOn?: number } = {}) {
  const table = (opts.rows ?? []).map((r, i) => ({ id: r.id ?? i + 1, userId: r.userId ?? U(i + 1), installId: null as string | null, notify: r.notify ?? true, attempts: 0, status: null as MarkStatus | null, notified: false }));
  const sentTo: Array<{ tokens: string[]; message: PushMessage }> = [];
  const claims: Array<{ limit: number; dryRun: boolean }> = [];
  const resolved: number[] = [];
  const eligible = () => table.filter((r) => r.notify && !r.notified && r.attempts < 3);
  const deps: NotifyDeps = {
    store: {
      async claim(_language, limit, dryRun) {
        claims.push({ limit, dryRun });
        const rows = eligible().filter((r) => r.attempts === 0).slice(0, limit);
        if (!dryRun) for (const r of rows) r.attempts++;
        return rows.map((r) => ({ id: r.id, userId: r.userId, installId: r.installId }));
      },
      async mark(id, status) {
        const r = table.find((x) => x.id === id)!;
        r.status = status;
        if (status === 'sent') r.notified = true;
      },
    },
    async resolveRecipient(row) {
      resolved.push(row.id);
      if (opts.throwOn === row.id) throw new Error('lookup failed');
      return opts.recipients?.[row.id] ?? { pushEnabled: true, tokens: [`tok-${row.id}`] };
    },
    async send(tokens, message) {
      sentTo.push({ tokens, message });
      const id = Number(tokens[0].replace('tok-', ''));
      return { successCount: (opts.sendOk ?? (() => true))(id) ? tokens.length : 0 };
    },
    isLanguageEnabled: async () => opts.enabled ?? true,
    pausedReason: async () => opts.paused ?? null,
    pushConfigured: () => opts.configured ?? true,
    env: opts.env ?? {},
  };
  return { table, deps, sentTo, claims, resolved };
}
const ON = { LANGUAGE_INTEREST_PUSH: 'on' };

test('flag OFF (the default): a live run is forced to a dry run, nothing is claimed or sent', async () => {
  const f = fixture({ rows: [{}, {}, {}] });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.equal(r.mode, 'dry-run');
  assert.equal(r.forcedDryRun, true);
  assert.equal(r.flagOn, false);
  assert.equal(r.rows, 3);
  assert.equal(r.sent, 3); // "would send"
  assert.equal(f.sentTo.length, 0);
  assert.ok(f.claims.every((c) => c.dryRun));
  assert.ok(f.table.every((x) => x.attempts === 0 && !x.notified && x.status === null));
});

test('dry run asked for with the flag ON still sends nothing and writes nothing', async () => {
  const f = fixture({ rows: [{}, {}], env: ON });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: true });
  assert.equal(r.mode, 'dry-run');
  assert.equal(r.forcedDryRun, false);
  assert.equal(f.sentTo.length, 0);
  assert.ok(f.table.every((x) => x.attempts === 0 && x.status === null));
});

test('omitting dryRun is a dry run', async () => {
  const f = fixture({ rows: [{}], env: ON });
  assert.equal((await runInterestNotify(f.deps, { language: 'cs' })).mode, 'dry-run');
  assert.equal(f.sentTo.length, 0);
});

test('dry run counts who could be reached: push off, no device, would send', async () => {
  const f = fixture({ rows: [{}, {}, {}, {}], recipients: { 2: { pushEnabled: false, tokens: ['x'] }, 3: { pushEnabled: true, tokens: [] } } });
  const r = await runInterestNotify(f.deps, { language: 'cs' });
  assert.deepEqual([r.rows, r.sent, r.pushOff, r.noDevice, r.failed], [4, 2, 1, 1, 0]);
});

test('dry run can preview a language that is not enabled yet; a live run cannot', async () => {
  const f = fixture({ rows: [{}], enabled: false, env: ON });
  const dry = await runInterestNotify(f.deps, { language: 'cs' });
  assert.equal(dry.languageEnabled, false);
  assert.equal(dry.rows, 1);
  assert.equal(dry.stopped, null);
  const live = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.equal(live.stopped, 'language_not_enabled');
  assert.equal(f.sentTo.length, 0);
  assert.equal(f.claims.filter((c) => !c.dryRun).length, 0);
});

test('a live run refuses while new languages are paused or no push provider is configured, before claiming anything', async () => {
  const paused = fixture({ rows: [{}], env: ON, paused: 'kill_switch' });
  assert.equal((await runInterestNotify(paused.deps, { language: 'cs', dryRun: false })).stopped, 'paused:kill_switch');
  const none = fixture({ rows: [{}], env: ON, configured: false });
  assert.equal((await runInterestNotify(none.deps, { language: 'cs', dryRun: false })).stopped, 'push_not_configured');
  for (const f of [paused, none]) {
    assert.equal(f.claims.length, 0);
    assert.equal(f.sentTo.length, 0);
    assert.equal(f.table[0].attempts, 0);
  }
});

test('live run: sends in the language asked for, marks sent, and the same people are not sent again', async () => {
  const f = fixture({ rows: [{}, {}, {}], env: ON });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.equal(r.mode, 'send');
  assert.deepEqual([r.rows, r.sent, r.failed, r.stopped], [3, 3, 0, null]);
  assert.equal(f.sentTo.length, 3);
  assert.equal(f.sentTo[0].message.body, LANGUAGE_AVAILABLE_BODY.cs);
  assert.equal(f.sentTo[0].message.title, 'Audexa: Čeština');
  assert.deepEqual(f.sentTo[0].message.data, { type: 'language_available', language: 'cs' });
  assert.ok(f.table.every((x) => x.notified && x.status === 'sent'));
  const again = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.equal(again.rows, 0);
  assert.equal(f.sentTo.length, 3);
});

test('rows that did not ask to be told are never taken', async () => {
  const f = fixture({ rows: [{ notify: false }, {}], env: ON });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.equal(r.rows, 1);
  assert.equal(f.sentTo.length, 1);
  assert.equal(f.table[0].attempts, 0);
});

test('per-person push preference is honoured: push off and no device are recorded, nothing is sent to them', async () => {
  const f = fixture({ rows: [{}, {}, {}], env: ON, recipients: { 1: { pushEnabled: false, tokens: ['tok-1'] }, 2: { pushEnabled: true, tokens: [] } } });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.deepEqual([r.sent, r.pushOff, r.noDevice], [1, 1, 1]);
  assert.deepEqual(f.sentTo.map((s) => s.tokens), [['tok-3']]);
  assert.deepEqual(f.table.map((x) => x.status), ['push_off', 'no_device', 'sent']);
});

test('hard per-run cap: the option, the environment and the absolute ceiling', async () => {
  const f = fixture({ rows: Array.from({ length: 50 }, () => ({})), env: { ...ON, LANGUAGE_INTEREST_PUSH_MAX_PER_RUN: '25' } });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.equal(r.cap, 25);
  assert.equal(r.rows, 25);
  assert.equal(f.sentTo.length, 25);
  assert.equal(f.table.filter((x) => x.attempts > 0).length, 25); // the rest were never claimed
  const second = await runInterestNotify(f.deps, { language: 'cs', dryRun: false, cap: 10 });
  assert.equal(second.rows, 10);
  assert.equal(interestPushCap(undefined, {}), DEFAULT_CAP);
  assert.equal(interestPushCap(100000, {}), HARD_CAP);
  assert.equal(interestPushCap(undefined, { LANGUAGE_INTEREST_PUSH_MAX_PER_RUN: '9999' }), HARD_CAP);
  assert.equal(interestPushCap(undefined, { LANGUAGE_INTEREST_PUSH_MAX_PER_RUN: 'abc' }), DEFAULT_CAP);
  assert.equal(interestPushCap(-5, {}), 0);
  const zero = await runInterestNotify(fixture({ rows: [{}], env: ON }).deps, { language: 'cs', dryRun: false, cap: 0 });
  assert.equal(zero.stopped, 'cap_is_zero');
});

test('claims happen in small batches, never more than the cap', async () => {
  const f = fixture({ rows: Array.from({ length: 45 }, () => ({})), env: ON });
  await runInterestNotify(f.deps, { language: 'cs', dryRun: false, cap: 45 });
  assert.ok(f.claims.every((c) => c.limit <= 20 && !c.dryRun));
  assert.equal(f.sentTo.length, 45);
});

test('a failed send is recorded as failed and does not stop the run', async () => {
  const f = fixture({ rows: [{}, {}, {}], env: ON, sendOk: (id) => id !== 2 });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.deepEqual([r.sent, r.failed, r.stopped], [2, 1, null]);
  assert.deepEqual(f.table.map((x) => x.status), ['sent', 'failed', 'sent']);
  assert.equal(f.table[1].notified, false); // not marked sent, so it stays eligible for a later try
});

test('a lookup error is a failed row, not a crash', async () => {
  const f = fixture({ rows: [{}, {}], env: ON, throwOn: 1 });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.deepEqual([r.sent, r.failed], [1, 1]);
});

test('5 failed sends in a row stop the run (a broken push provider must not use up everyone\'s attempts)', async () => {
  const f = fixture({ rows: Array.from({ length: 60 }, () => ({})), env: ON, sendOk: () => false });
  const logs: string[] = [];
  f.deps.log = (m) => logs.push(m);
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false, cap: 60 });
  assert.equal(r.stopped, 'consecutive_failures');
  assert.equal(r.failed, 5);
  assert.equal(f.sentTo.length, 5);
  assert.ok(f.table.filter((x) => x.attempts > 0).length <= 20); // only the first batch was claimed
  assert.equal(logs.length, 1);
  assert.equal(logs[0].includes(U(1)), false); // no identifiers in the log
});

test('a success resets the failure streak', async () => {
  const f = fixture({ rows: Array.from({ length: 12 }, () => ({})), env: ON, sendOk: (id) => id % 5 !== 0 });
  const r = await runInterestNotify(f.deps, { language: 'cs', dryRun: false });
  assert.equal(r.stopped, null);
  assert.equal(r.failed, 2);
});

test('unknown languages are refused; the two without a registry entry still work', async () => {
  const f = fixture({ rows: [{}] });
  await assert.rejects(() => runInterestNotify(f.deps, { language: 'en' }), /unknown language/);
  await assert.rejects(() => runInterestNotify(f.deps, { language: 'xx' }), /unknown language/);
  const r = await runInterestNotify(f.deps, { language: 'KO' });
  assert.equal(r.language, 'ko');
});

test('copy: every language people can ask for has its own line, and the title names the language in itself', () => {
  for (const l of INTEREST_LANGUAGES) {
    assert.ok(LANGUAGE_AVAILABLE_BODY[l], `no copy for ${l}`);
    const m = interestPushMessage(l);
    assert.match(m.title, /^Audexa: \S/);
    assert.equal(m.body, LANGUAGE_AVAILABLE_BODY[l]);
    assert.ok(m.body.length <= 120, l);
    assert.deepEqual(m.data, { type: 'language_available', language: l });
  }
  assert.equal(interestPushMessage('ko').title, 'Audexa: 한국어');
  assert.equal(interestPushMessage('fil').title, 'Audexa: Tagalog');
  assert.equal(interestPushMessage('xx').body, LANGUAGE_AVAILABLE_BODY.en);
  assert.equal(interestPushMessage('xx').title, 'Audexa');
});

test('flag reading: only on / true / 1 turn it on', () => {
  for (const v of ['on', 'ON', 'true', '1']) assert.equal(interestPushFlagOn({ LANGUAGE_INTEREST_PUSH: v }), true, v);
  for (const v of [undefined, '', 'off', 'yes', '0', 'enabled']) assert.equal(interestPushFlagOn({ LANGUAGE_INTEREST_PUSH: v }), false, String(v));
});
