import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReport, parseArgs } from './language-interest-notify.ts';
import type { NotifyReport } from '../services/languages/interest-notify.ts';

test('parseArgs: dry-run and send, language lower-cased, optional --cap', () => {
  assert.deepEqual(parseArgs(['dry-run', 'CS']), { language: 'cs', dryRun: true });
  assert.deepEqual(parseArgs(['send', 'ko', '--cap', '25']), { language: 'ko', dryRun: false, cap: 25 });
  assert.deepEqual(parseArgs(['dry-run', 'cs', '--cap', '0']), { language: 'cs', dryRun: true, cap: 0 });
});

test('parseArgs: anything else is a usage error (no default that sends)', () => {
  for (const a of [[], ['cs'], ['send'], ['go', 'cs'], ['send', '--cap', '5'], ['send', 'cs', '--cap'], ['send', 'cs', '--cap', 'x'], ['send', 'cs', '--cap', '-1'], ['send', 'cs', '--cap', '1.5']]) {
    assert.throws(() => parseArgs(a), /usage|--cap/, JSON.stringify(a));
  }
});

const base: NotifyReport = { language: 'cs', mode: 'dry-run', forcedDryRun: false, flagOn: false, languageEnabled: true, paused: null, pushConfigured: false, cap: 100, rows: 4, sent: 2, pushOff: 1, noDevice: 1, failed: 0, stopped: null };

test('formatReport: counts only, says when a send was refused to a dry run and why a run stopped', () => {
  const dry = formatReport(base);
  assert.match(dry, /cs: dry-run/);
  assert.match(dry, /would send 2; push off 1; no device 1; failed 0/);
  assert.match(dry, /flag LANGUAGE_INTEREST_PUSH off; language enabled; paused no; push provider NOT configured/);
  assert.match(formatReport({ ...base, forcedDryRun: true }), /send was asked for but LANGUAGE_INTEREST_PUSH is not on, so nothing was sent/);
  const live = formatReport({ ...base, mode: 'send', flagOn: true, stopped: 'consecutive_failures' });
  assert.match(live, /cs: send/);
  assert.match(live, /sent 2;/);
  assert.match(live, /stopped: consecutive_failures/);
});
