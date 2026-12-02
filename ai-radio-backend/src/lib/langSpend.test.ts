import test from 'node:test';
import assert from 'node:assert/strict';
import { LangSpendLedger, countExtraEpisodesToday, spendSummaryLine } from './langSpend.ts';
import { readExtraBatchConfig } from '../services/languages/native-piper.ts';

const cfg = (o: Record<string, string> = {}) => readExtraBatchConfig({ BATCH_EXTRA_LANGUAGES: 'es,pt,de', ...o } as unknown as NodeJS.ProcessEnv);

test('records model dollars, episodes and failures per language', () => {
  const l = new LangSpendLedger(() => new Date('2026-12-02T10:00:00Z'));
  const c = cfg();
  l.recordLlm('pt', 0.0006); l.recordEpisode('pt', c); l.recordLlm('es', 0.0007); l.recordFailure('es');
  const s = l.snapshot();
  assert.equal(s.day, '2026-12-02'); assert.equal(s.episodes, 1); assert.equal(s.failures, 1);
  assert.ok(Math.abs(s.llmUsd - 0.0013) < 1e-9); assert.equal(s.infraUsd, 0.004);
  assert.equal(s.byLanguage.pt.episodes, 1); assert.equal(s.byLanguage.es.failures, 1);
});

test('junk costs are ignored', () => {
  const l = new LangSpendLedger();
  l.recordLlm('pt', NaN); l.recordLlm('pt', -1); l.recordLlm('pt', Infinity);
  assert.equal(l.snapshot().llmUsd, 0);
});

test('the ledger rolls over at the UTC day boundary', () => {
  let now = new Date('2026-12-02T23:59:00Z');
  const l = new LangSpendLedger(() => now);
  l.recordEpisode('pt', cfg());
  now = new Date('2026-12-03T00:01:00Z');
  assert.equal(l.snapshot().episodes, 0); assert.equal(l.snapshot().day, '2026-12-03');
});

test('canStart: kill switch, dollar cap and episode cap each stop with a stable reason', () => {
  const l = new LangSpendLedger();
  assert.deepEqual(l.canStart(cfg()), { ok: true });
  assert.deepEqual(l.canStart(cfg({ BATCH_EXTRA_KILL: 'on' })), { ok: false, reason: 'killed' });
  const tiny = cfg({ BATCH_EXTRA_DAILY_CAP_USD: '0.01' });
  l.recordEpisode('pt', tiny); l.recordEpisode('pt', tiny);
  assert.deepEqual(l.canStart(tiny), { ok: false, reason: 'cap_usd' });
  const l2 = new LangSpendLedger();
  const few = cfg({ BATCH_EXTRA_MAX_EPISODES: '2' });
  l2.recordEpisode('es', few); l2.recordEpisode('es', few);
  assert.deepEqual(l2.canStart(few), { ok: false, reason: 'cap_episodes' });
});

test('a restart cannot reset the cap: the stored-episode count from the database is a floor', () => {
  const l = new LangSpendLedger(); // fresh memory, as after a restart
  const c = cfg({ BATCH_EXTRA_DAILY_CAP_USD: '0.4', BATCH_EXTRA_MAX_EPISODES: '1000' });
  assert.deepEqual(l.canStart(c, 0), { ok: true });
  assert.deepEqual(l.canStart(c, 100), { ok: false, reason: 'cap_usd' }); // 100 x 0.004 = 0.40, one more passes the cap
  assert.deepEqual(l.canStart(cfg({ BATCH_EXTRA_MAX_EPISODES: '50' }), 50), { ok: false, reason: 'cap_episodes' });
  assert.equal(l.spentUsd(100, c), 0.4);
});

test('the default cap of 15 dollars is far above a normal day (about 115 episodes)', () => {
  const l = new LangSpendLedger();
  const c = cfg();
  for (let i = 0; i < 115; i++) { l.recordLlm('pt', 0.0006); l.recordEpisode('pt', c); }
  assert.deepEqual(l.canStart(c, 115), { ok: true });
  assert.ok(l.spentUsd(115, c) < 1);
});

test('summary line has the fixed shape and no secrets or text', () => {
  const l = new LangSpendLedger(() => new Date('2026-12-02T10:00:00Z'));
  const c = cfg();
  l.recordLlm('pt', 0.0006); l.recordEpisode('pt', c);
  const line = spendSummaryLine(l.snapshot(), c, 7);
  assert.match(line, /^\[LangSpend\] day=2026-12-02 spent=\$0\.0046 .* cap=\$15 \(0%\) episodes=1\/150 stored_today=7 failures=0 pt:1ok\/0fail\/\$0\.005$/);
});

test('countExtraEpisodesToday: no database means 0, a database error means null (unreadable)', async () => {
  assert.equal(await countExtraEpisodesToday(null, ['es']), 0);
  assert.equal(await countExtraEpisodesToday({} as never, []), 0);
  const chain = (res: unknown): any => { let n = 0; const q: any = { select: () => q, eq: () => q, in: () => (++n < 2 ? q : Promise.resolve(res)) }; return q; };
  const q = chain({ count: null, error: { message: 'x' } });
  assert.equal(await countExtraEpisodesToday({ from: () => q } as never, ['es']), null);
  const ok = chain({ count: 12, error: null });
  assert.equal(await countExtraEpisodesToday({ from: () => ok } as never, ['es']), 12);
});
