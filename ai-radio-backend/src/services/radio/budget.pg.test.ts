/**
 * The budget SQL (migration 020) against a REAL Postgres, started and removed by this test (a throwaway cluster in a temp directory,
 * unix socket only: it never touches Supabase or any network database). Optional: runs only with RADIO_PG_TEST=1 and PostgreSQL binaries
 * (initdb, pg_ctl, psql) on PATH, in PG_BIN, or in a Homebrew postgresql@N install; otherwise the tests are skipped.
 *
 *   RADIO_PG_TEST=1 npx tsx --test src/services/radio/budget.pg.test.ts        (or: npm run test:radio-sql)
 *
 * What it proves that MemoryRadioStore cannot: the reserve is atomic under real concurrency (the ceiling holds exactly), a database
 * without the migration fails closed, the pause function works, the SQL and the in-memory store give the same answers for the same
 * sequence, and the grants / search_path lockdown is in place.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
Object.assign(process.env, { NODE_ENV: 'test' });
import { RadioBudget, MemoryRadioStore, SupabaseRadioStore, type RadioStore } from './budget.ts';
import { readRadioConfig, toMicro } from './config.ts';

const ENABLED = process.env.RADIO_PG_TEST === '1';
const sql = ENABLED ? test : test.skip;

function findBin(): string | null {
  const names = ['initdb', 'pg_ctl', 'psql', 'postgres'];
  const dirs = [process.env.PG_BIN, ...(process.env.PATH ?? '').split(':'), ...['17', '16', '15', '14'].map((v) => `/opt/homebrew/opt/postgresql@${v}/bin`), ...['17', '16', '15', '14'].map((v) => `/usr/lib/postgresql/${v}/bin`)].filter(Boolean) as string[];
  return dirs.find((d) => names.every((n) => fs.existsSync(path.join(d, n)))) ?? null;
}

const MIGRATION = path.join(__dirname, '../../../supabase/migrations/020_radio_nonenglish_usage.sql');
const ROLLBACK = path.join(__dirname, '../../../supabase/rollbacks/020_radio_nonenglish_usage_down.sql');
let bin = ''; let dir = ''; let sock = '';
const PORT = String(54000 + (process.pid % 900));

const psql = (db: string, args: string[]): Promise<{ out: string; err: string; code: number }> => new Promise((resolve) => {
  execFile(path.join(bin, 'psql'), ['-h', sock, '-p', PORT, '-U', 'pgtest', '-d', db, '-v', 'ON_ERROR_STOP=1', '-At', ...args], (e, stdout, stderr) => resolve({ out: stdout.trim(), err: stderr.trim(), code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0 }));
});

const lit = (v: unknown): string => (v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
/** The subset of the Supabase client the store uses: rpc() over psql. */
const rpcOn = (db: string) => ({
  rpc(fn: string, args: Record<string, unknown>) {
    const a = Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ');
    const q = fn === 'radio_control_set' ? `select 1 from (select public.${fn}(${a})) x` : `select to_jsonb(public.${fn}(${a}))::text`;
    return psql(db, ['-c', q]).then((r) => (r.code !== 0 ? { data: null, error: { message: r.err.split('\n')[0] } } : { data: fn === 'radio_control_set' ? null : JSON.parse(r.out), error: null }));
  },
});

const DAY = '2026-11-29';
const budgetOn = (db: string, env: Record<string, string> = {}, store: RadioStore = new SupabaseRadioStore(rpcOn(db) as never)) => {
  const config = readRadioConfig({ RADIO_NONEN_LANGS: 'es,pt,de', ...env });
  return { config, store, budget: new RadioBudget({ store, config: () => config, now: () => new Date(`${DAY}T10:00:00Z`), report: () => {}, log: () => {} }) };
};
const clear = () => psql('radio', ['-c', 'truncate public.radio_usage_daily', '-c', 'update public.radio_control set paused = false, reason = null']);

before(async () => {
  if (!ENABLED) return;
  const b = findBin();
  assert.ok(b, 'RADIO_PG_TEST=1 needs initdb, pg_ctl, postgres and psql (set PG_BIN)');
  bin = b!;
  dir = fs.mkdtempSync(path.join('/tmp', 'rpg-')); sock = dir;
  execFileSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '-A', 'trust', '-U', 'pgtest'], { stdio: 'ignore' });
  execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-o', `-p ${PORT} -k ${dir} -c listen_addresses=''`, '-l', path.join(dir, 'log'), '-w', 'start'], { stdio: 'ignore' });
  assert.equal((await psql('postgres', ['-c', 'create role anon', '-c', 'create role authenticated', '-c', 'create role service_role', '-c', 'create database radio', '-c', 'create database emptydb'])).code, 0);
  const m = await psql('radio', ['-f', MIGRATION]);
  assert.equal(m.code, 0, m.err);
});

after(() => {
  if (!ENABLED || !dir) return;
  try { execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), 'stop', '-m', 'immediate'], { stdio: 'ignore' }); } catch { /* already down */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

sql('CONCURRENCY: 80 simultaneous reserves of 0.05 USD against a 0.50 USD ceiling admit exactly 10 (the advisory lock holds)', async () => {
  await clear();
  const { store } = budgetOn('radio');
  const langs = ['es', 'pt', 'de', 'fr'];
  const res = await Promise.all(Array.from({ length: 80 }, (_, i) => store.reserve(DAY, langs[i % 4], toMicro(0.05), toMicro(0.5), toMicro(0.5), 50)));
  const ok = res.filter((r) => r.ok).length;
  assert.equal(ok, 10);
  assert.ok(res.filter((r) => !r.ok).every((r) => !r.ok && (r.reason === 'global_cap' || r.reason === 'language_cap')));
  const day = await store.getDay(DAY);
  const held = Object.entries(day).filter(([k]) => k !== '*').reduce((n, [, r]) => n + r.reservedMicro, 0);
  assert.equal(held, toMicro(0.5), 'held exactly the ceiling');
});

sql('CONCURRENCY: 60 simultaneous spends add up exactly (no lost update)', async () => {
  await clear();
  const { store } = budgetOn('radio');
  await Promise.all(Array.from({ length: 60 }, () => store.spend(DAY, 'es', { ttsChars: 100, ttsMicro: 400, llmCalls: 1, llmMicro: 7 })));
  const es = (await store.getDay(DAY)).es;
  assert.equal(es.ttsChars, 6000); assert.equal(es.ttsMicro, 24000); assert.equal(es.llmCalls, 60); assert.equal(es.llmMicro, 420);
});

sql('FAIL CLOSED: a database where the migration was NOT applied reserves nothing, and the budget says store_unavailable', async () => {
  const { budget } = budgetOn('emptydb');
  assert.equal((await budget.reserveEpisode('es', 1000) as { reason?: string }).reason, 'store_unavailable');
  assert.equal(await budget.pausedReason(), 'store_unavailable');
});

sql('PAUSE: the pause function pauses and resumes; the reason is kept', async () => {
  await clear();
  const { budget } = budgetOn('radio');
  assert.equal(await budget.pausedReason(), null);
  await budget.operatorPause(true, 'test reason');
  assert.match((await budget.pausedReason())!, /operator_pause: test reason/);
  assert.equal((await budget.reserveEpisode('es', 1000) as { reason?: string }).reason, 'paused');
  await budget.operatorPause(false, null);
  assert.equal(await budget.pausedReason(), null);
});

sql('PARITY: the SQL store and MemoryRadioStore answer the same for the same sequence (reserve, spend, settle of every outcome, marks, caps)', async () => {
  await clear();
  const pg = new SupabaseRadioStore(rpcOn('radio') as never); const mem = new MemoryRadioStore();
  const trace = async (s: RadioStore) => {
    const out: unknown[] = [];
    const R = async (lang: string, est: number, lc: number, gc: number, ec: number) => { const r = await s.reserve(DAY, lang, est, lc, gc, ec); out.push(r); return r; };
    await R('es', 50_000, 500_000, 2_000_000, 2);
    out.push(await s.spend(DAY, 'es', { ttsChars: 3000, ttsMicro: 12_000, llmCalls: 1, llmMicro: 600 }));
    out.push(await s.settle(DAY, 'es', 50_000, 'ok'));
    await R('es', 50_000, 500_000, 2_000_000, 2); out.push(await s.settle(DAY, 'es', 50_000, 'gate_fail'));
    await R('es', 50_000, 500_000, 2_000_000, 2); out.push(await s.settle(DAY, 'es', 50_000, 'rejected'));
    await R('es', 50_000, 500_000, 2_000_000, 2); out.push(await s.settle(DAY, 'es', 50_000, 'failed'));
    await R('es', 50_000, 500_000, 2_000_000, 2); out.push(await s.settle(DAY, 'es', 50_000, 'ok'));   // second success
    await R('es', 50_000, 500_000, 2_000_000, 2);                                                       // episode_cap (2 successes)
    await R('pt', 50_000, 500_000, 2_000_000, 12); out.push(await s.settle(DAY, 'pt', 50_000, 'skipped'));
    await R('pt', 1_990_000, 500_000, 2_000_000, 12);                                                   // language / global cap
    out.push(await s.mark(DAY, 'pt', 'tripped'), await s.mark(DAY, 'pt', 'tripped'));
    await R('pt', 1, 500_000, 2_000_000, 12);                                                           // language_tripped
    out.push(await s.mark(DAY, '*', 'tripped'));
    await R('de', 1, 500_000, 2_000_000, 12);                                                           // global_tripped
    out.push(await s.getDay(DAY));
    return out;
  };
  assert.deepEqual(await trace(pg), await trace(mem));
});

sql('LOCKDOWN: anon / authenticated cannot read the tables or run the functions; service_role can; every function pins search_path', async () => {
  const q = async (s: string) => (await psql('radio', ['-c', s])).out;
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await q(`select has_table_privilege('${role}', 'public.radio_usage_daily', 'select,insert,update,delete')`), 'f', role);
    assert.equal(await q(`select has_table_privilege('${role}', 'public.radio_control', 'select,insert,update,delete')`), 'f', role);
    for (const fn of ['radio_usage_reserve(date,text,bigint,bigint,bigint,integer)', 'radio_usage_spend(date,text,bigint,bigint,integer,bigint)', 'radio_usage_settle(date,text,bigint,text)', 'radio_usage_get(date)', 'radio_usage_mark(date,text,text)', 'radio_control_get()', 'radio_control_set(boolean,text)']) {
      assert.equal(await q(`select has_function_privilege('${role}', 'public.${fn}', 'execute')`), 'f', `${role} ${fn}`);
    }
  }
  assert.equal(await q(`select has_function_privilege('service_role', 'public.radio_usage_reserve(date,text,bigint,bigint,bigint,integer)', 'execute')`), 't');
  assert.equal(await q(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'radio\\_%' and p.prosecdef and not coalesce(p.proconfig::text like '%search_path=public, pg_temp%', false)`), '0');
});

sql('ROLLBACK: the down script removes every object', async () => {
  assert.equal((await psql('radio', ['-f', ROLLBACK])).code, 0);
  assert.equal((await psql('radio', ['-c', `select count(*) from pg_proc where proname like 'radio\\_%'`])).out, '0');
  assert.equal((await psql('radio', ['-c', `select count(*) from information_schema.tables where table_name like 'radio\\_%'`])).out, '0');
});
