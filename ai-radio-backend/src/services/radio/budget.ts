/**
 * The hard daily budget of the non-English radio, and the cost telemetry that goes with it.
 *
 * One ceiling (RadioConfig.dailyUsd, never above USD 2) is shared by every radio language, plus a per-language ceiling and an episode
 * cap per language. Money is counted in micro-USD (integers) and "booked": speech at the tier's list price per character (the characters
 * actually sent, one count per HTTP attempt, retries included), script calls at the cost the model call reported.
 *
 *   reserve   before an episode starts: holds a worst-case estimate; refused when booked + held + estimate would pass either ceiling,
 *             when the language has used its episode cap, or when the language / the whole radio has tripped for the day.
 *   spend     while the episode runs: books the real speech characters and script calls as they happen. The first spend that takes the
 *             booked total past a ceiling throws BudgetTripped: the episode in flight stops (no more speech is bought) and nothing more starts.
 *   settle    when the episode ends: releases the hold and records the outcome (ok / failed / skipped / gate_fail). The share of gate
 *             failures trips a language for the rest of the UTC day (circuit breaker).
 *
 * The ceiling holds across restarts and machines because the counters live in the database (migration 020). If the store cannot be
 * read or written the budget FAILS CLOSED: nothing is generated. An alert goes out (failure reporter e-mail path) at 80% of the ceiling,
 * when the ceiling is hit, and when a language trips.
 */
import { createClient } from '@supabase/supabase-js';
import { reportFailure } from '../../lib/failureReporter';
import { fromMicro, langCapUsd, readRadioConfig, toMicro, type RadioConfig } from './config';

export type Outcome = 'ok' | 'failed' | 'skipped' | 'gate_fail';

export interface DayRow {
  episodes: number; ok: number; failed: number; skipped: number; gateFail: number;
  ttsChars: number; ttsMicro: number; llmCalls: number; llmMicro: number; reservedMicro: number;
  marks: string[];
}
export const emptyRow = (): DayRow => ({ episodes: 0, ok: 0, failed: 0, skipped: 0, gateFail: 0, ttsChars: 0, ttsMicro: 0, llmCalls: 0, llmMicro: 0, reservedMicro: 0, marks: [] });
export const bookedMicro = (r: Pick<DayRow, 'ttsMicro' | 'llmMicro'>): number => r.ttsMicro + r.llmMicro;

export type ReserveResult =
  | { ok: true; langBooked: number; globalBooked: number }
  | { ok: false; reason: 'global_cap' | 'language_cap' | 'episode_cap' | 'language_tripped' | 'global_tripped'; langBooked: number; globalBooked: number };

export interface Spend { ttsChars?: number; ttsMicro?: number; llmCalls?: number; llmMicro?: number }

/** The key of the '*' row (all radio languages together) in the day's table. */
export const ALL = '*';

export interface RadioStore {
  reserve(day: string, lang: string, estMicro: number, langCapMicro: number, globalCapMicro: number, episodeCap: number): Promise<ReserveResult>;
  spend(day: string, lang: string, s: Spend): Promise<{ langBooked: number; globalBooked: number }>;
  settle(day: string, lang: string, holdMicro: number, outcome: Outcome): Promise<DayRow>;
  getDay(day: string): Promise<Record<string, DayRow>>;
  /** True for exactly the first caller per (day, lang, key). */
  mark(day: string, lang: string, key: string): Promise<boolean>;
  getControl(): Promise<{ paused: boolean; reason: string | null }>;
  setControl(paused: boolean, reason: string | null): Promise<void>;
}

export class BudgetTripped extends Error {
  readonly code = 'radio_budget_tripped';
  constructor(readonly scope: 'global' | 'language', message = 'The non-English radio budget for today is used up.') { super(message); this.name = 'BudgetTripped'; }
}
export const isBudgetTripped = (e: unknown): e is BudgetTripped => e instanceof BudgetTripped || (e as { code?: string } | null)?.code === 'radio_budget_tripped';

export class MemoryRadioStore implements RadioStore {
  days = new Map<string, Map<string, DayRow>>();
  control = { paused: false, reason: null as string | null };
  failing = false;
  private row(day: string, lang: string): DayRow {
    let d = this.days.get(day); if (!d) this.days.set(day, (d = new Map()));
    let r = d.get(lang); if (!r) d.set(lang, (r = emptyRow()));
    return r;
  }
  private check() { if (this.failing) throw new Error('store unavailable'); }
  private totals(day: string) {
    let booked = 0, held = 0;
    for (const [k, r] of this.days.get(day) ?? []) if (k !== ALL) { booked += bookedMicro(r); held += r.reservedMicro; }
    return { booked, held };
  }
  async reserve(day: string, lang: string, est: number, langCap: number, globalCap: number, episodeCap: number): Promise<ReserveResult> {
    this.check();
    const r = this.row(day, lang); const t = this.totals(day);
    const base = { langBooked: bookedMicro(r), globalBooked: t.booked };
    if (this.row(day, ALL).marks.includes('tripped')) return { ok: false, reason: 'global_tripped', ...base };
    if (r.marks.includes('tripped')) return { ok: false, reason: 'language_tripped', ...base };
    if (r.episodes >= episodeCap) return { ok: false, reason: 'episode_cap', ...base };
    if (t.booked + t.held + est > globalCap) return { ok: false, reason: 'global_cap', ...base };
    if (bookedMicro(r) + r.reservedMicro + est > langCap) return { ok: false, reason: 'language_cap', ...base };
    r.episodes++; r.reservedMicro += est;
    return { ok: true, ...base };
  }
  async spend(day: string, lang: string, s: Spend) {
    this.check();
    const r = this.row(day, lang);
    r.ttsChars += s.ttsChars ?? 0; r.ttsMicro += s.ttsMicro ?? 0; r.llmCalls += s.llmCalls ?? 0; r.llmMicro += s.llmMicro ?? 0;
    return { langBooked: bookedMicro(r), globalBooked: this.totals(day).booked };
  }
  async settle(day: string, lang: string, hold: number, outcome: Outcome) {
    this.check();
    const r = this.row(day, lang);
    r.reservedMicro = Math.max(0, r.reservedMicro - hold);
    if (outcome === 'ok') r.ok++; else if (outcome === 'failed') r.failed++; else if (outcome === 'skipped') { r.skipped++; r.episodes = Math.max(0, r.episodes - 1); } else r.gateFail++;
    return { ...r, marks: [...r.marks] };
  }
  async getDay(day: string) {
    this.check();
    const out: Record<string, DayRow> = {};
    for (const [k, r] of this.days.get(day) ?? []) out[k] = { ...r, marks: [...r.marks] };
    return out;
  }
  async mark(day: string, lang: string, key: string) {
    this.check();
    const r = this.row(day, lang);
    if (r.marks.includes(key)) return false;
    r.marks.push(key); return true;
  }
  async getControl() { this.check(); return { ...this.control }; }
  async setControl(paused: boolean, reason: string | null) { this.check(); this.control = { paused, reason: paused ? reason : null }; }
}

interface Rpc { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> }
type Row = Record<string, unknown>;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const rowFrom = (o: Row): DayRow => ({
  episodes: n(o.episodes), ok: n(o.ok), failed: n(o.failed), skipped: n(o.skipped), gateFail: n(o.gate_fail),
  ttsChars: n(o.tts_chars), ttsMicro: n(o.tts_micro), llmCalls: n(o.llm_calls), llmMicro: n(o.llm_micro), reservedMicro: n(o.reserved_micro),
  marks: Array.isArray(o.marks) ? (o.marks as unknown[]).map(String) : [],
});

/** Supabase store (service role, migration 020). Every method throws when the migration is not applied or the network fails. */
export class SupabaseRadioStore implements RadioStore {
  constructor(private readonly db: Rpc) {}
  private async call(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data;
  }
  async reserve(day: string, lang: string, est: number, langCap: number, globalCap: number, episodeCap: number): Promise<ReserveResult> {
    const o = (await this.call('radio_usage_reserve', { p_day: day, p_language: lang, p_est_micro: est, p_lang_cap_micro: langCap, p_global_cap_micro: globalCap, p_episode_cap: episodeCap })) as Row | null;
    const base = { langBooked: n(o?.lang_booked), globalBooked: n(o?.global_booked) };
    if (o?.ok === true) return { ok: true, ...base };
    const reason = String(o?.reason);
    if (['global_cap', 'language_cap', 'episode_cap', 'language_tripped', 'global_tripped'].includes(reason)) return { ok: false, reason: reason as never, ...base };
    throw new Error('radio_usage_reserve: malformed answer');
  }
  async spend(day: string, lang: string, s: Spend) {
    const o = (await this.call('radio_usage_spend', { p_day: day, p_language: lang, p_tts_chars: Math.round(s.ttsChars ?? 0), p_tts_micro: Math.round(s.ttsMicro ?? 0), p_llm_calls: Math.round(s.llmCalls ?? 0), p_llm_micro: Math.round(s.llmMicro ?? 0) })) as Row | null;
    if (!o || !Number.isFinite(Number(o.global_booked))) throw new Error('radio_usage_spend: malformed answer');
    return { langBooked: n(o.lang_booked), globalBooked: n(o.global_booked) };
  }
  async settle(day: string, lang: string, hold: number, outcome: Outcome) {
    const o = (await this.call('radio_usage_settle', { p_day: day, p_language: lang, p_hold_micro: hold, p_outcome: outcome })) as Row | null;
    if (!o) throw new Error('radio_usage_settle: malformed answer');
    return rowFrom(o);
  }
  async getDay(day: string) {
    const o = ((await this.call('radio_usage_get', { p_day: day })) ?? {}) as Record<string, Row>;
    const out: Record<string, DayRow> = {};
    for (const [k, v] of Object.entries(o)) out[k] = rowFrom(v);
    return out;
  }
  async mark(day: string, lang: string, key: string) { return (await this.call('radio_usage_mark', { p_day: day, p_language: lang, p_key: key })) === true; }
  async getControl() {
    const o = (await this.call('radio_control_get', {})) as Row | null;
    return { paused: o?.paused === true, reason: (o?.reason as string | null) ?? null };
  }
  async setControl(paused: boolean, reason: string | null) { await this.call('radio_control_set', { p_paused: paused, p_reason: reason }); }
}

export interface Reservation { day: string; lang: string; holdMicro: number }
export type Refusal = Extract<ReserveResult, { ok: false }> | { ok: false; reason: 'paused' | 'disabled' | 'store_unavailable'; langBooked: 0; globalBooked: 0 };

export interface BudgetDeps {
  store?: RadioStore | (() => RadioStore);
  config?: () => RadioConfig;
  now?: () => Date;
  report?: (flow: string, err: unknown, ctx?: Record<string, string>) => void;
  log?: (m: string) => void;
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);
/** More than this share of a language's gate decisions failing (after MIN_DECISIONS) trips the language for the day. */
export const BREAKER_FAIL_SHARE = 0.2;
export const BREAKER_MIN_DECISIONS = 5;

export class RadioBudget {
  private resolved: RadioStore | null = null;
  /** Ceilings already passed in this process today: later spend is refused without booking another character. */
  private readonly localTrips = new Set<string>();
  constructor(private readonly deps: BudgetDeps = {}) {}
  private get cfg(): RadioConfig { return (this.deps.config ?? (() => readRadioConfig()))(); }
  private now(): Date { return this.deps.now ? this.deps.now() : new Date(); }
  private log(m: string) { (this.deps.log ?? ((x: string) => console.warn(`[radio-budget] ${x}`)))(m); }
  private report(flow: string, msg: string, ctx: Record<string, string>) { (this.deps.report ?? reportFailure)(flow, new Error(msg), ctx); }
  get store(): RadioStore {
    if (this.resolved) return this.resolved;
    const s = this.deps.store;
    this.resolved = typeof s === 'function' ? s() : s ?? defaultStore();
    return this.resolved;
  }
  today(): string { return utcDay(this.now()); }

  /** Is generation allowed at all right now (kill switch, operator pause)? Returns the reason, or null. Fails closed. */
  async pausedReason(): Promise<string | null> {
    if (this.cfg.killSwitch) return 'kill_switch_env';
    if (this.cfg.dailyUsd <= 0) return 'budget_zero';
    try { const c = await this.store.getControl(); return c.paused ? `operator_pause${c.reason ? `: ${c.reason}` : ''}` : null; }
    catch (e) { this.log(`control unreadable, generation stopped: ${e instanceof Error ? e.message : 'error'}`); return 'store_unavailable'; }
  }

  async reserveEpisode(lang: string, estMicro: number): Promise<Reservation | Refusal> {
    const cfg = this.cfg;
    if (!cfg.langs.includes(lang)) return { ok: false, reason: 'disabled', langBooked: 0, globalBooked: 0 };
    const paused = await this.pausedReason();
    if (paused) return { ok: false, reason: paused === 'store_unavailable' ? 'store_unavailable' : 'paused', langBooked: 0, globalBooked: 0 };
    const day = this.today();
    let r: ReserveResult;
    try { r = await this.store.reserve(day, lang, estMicro, toMicro(langCapUsd(cfg, lang)), toMicro(cfg.dailyUsd), cfg.langEpisodes); }
    catch (e) { this.log(`could not reserve, refusing: ${e instanceof Error ? e.message : 'error'}`); return { ok: false, reason: 'store_unavailable', langBooked: 0, globalBooked: 0 }; }
    if (r.ok === false) {
      if (r.reason === 'global_cap') await this.alertOnce(day, ALL, 'cap', 'audexa_radio_nonen_budget_cap_reached', 'Non-English radio reached its daily budget ceiling: generation stops until the next UTC day', r.globalBooked);
      return r;
    }
    return { day, lang, holdMicro: estMicro };
  }

  /** Books spend as it happens; throws BudgetTripped when a ceiling is passed (the episode in flight must stop). */
  async spend(res: Reservation, s: Spend): Promise<void> {
    const cfg = this.cfg;
    if (this.localTrips.has(`${res.day}|${ALL}`)) throw new BudgetTripped('global');
    if (this.localTrips.has(`${res.day}|${res.lang}`)) throw new BudgetTripped('language', `The ${res.lang} radio budget for today is used up.`);
    let t: { langBooked: number; globalBooked: number };
    try { t = await this.store.spend(res.day, res.lang, s); }
    catch (e) { this.log(`could not book spend, stopping the episode: ${e instanceof Error ? e.message : 'error'}`); throw new BudgetTripped('global', 'The radio budget store is unavailable.'); }
    const globalCap = toMicro(cfg.dailyUsd);
    if (t.globalBooked >= globalCap * cfg.alertFraction) await this.alertOnce(res.day, ALL, 'warn', 'audexa_radio_nonen_budget_80pct', `Non-English radio spend reached ${Math.round(cfg.alertFraction * 100)}% of the daily ceiling`, t.globalBooked);
    if (t.globalBooked > globalCap) {
      await this.alertOnce(res.day, ALL, 'cap', 'audexa_radio_nonen_budget_cap_reached', 'Non-English radio reached its daily budget ceiling: generation stops until the next UTC day', t.globalBooked);
      this.localTrips.add(`${res.day}|${ALL}`);
      await this.store.mark(res.day, ALL, 'tripped').catch(() => false);
      throw new BudgetTripped('global');
    }
    if (t.langBooked > toMicro(langCapUsd(cfg, res.lang))) {
      this.localTrips.add(`${res.day}|${res.lang}`);
      throw new BudgetTripped('language', `The ${res.lang} radio budget for today is used up.`);
    }
  }

  /** Ends an episode: releases the hold, records the outcome, and runs the gate-failure breaker. Never throws. */
  async settle(res: Reservation, outcome: Outcome): Promise<void> {
    try {
      const row = await this.store.settle(res.day, res.lang, res.holdMicro, outcome);
      const fails = row.gateFail + row.failed; // a gate rejection and a technical failure both cost money and publish nothing
      const decisions = row.ok + fails;
      if (decisions >= BREAKER_MIN_DECISIONS && fails / decisions > BREAKER_FAIL_SHARE) {
        if (await this.store.mark(res.day, res.lang, 'tripped')) {
          const ctx = { language: res.lang, gate_fail: String(row.gateFail), failed: String(row.failed), ok: String(row.ok) };
          this.log(`${res.lang} tripped: ${fails} of ${decisions} episodes failed or were rejected by the publish gates`);
          this.report('audexa_radio_nonen_language_tripped', `Radio language ${res.lang} is stopped for today: more than ${BREAKER_FAIL_SHARE * 100}% of its episodes failed or were rejected by the publish gates`, ctx);
        }
      }
    } catch (e) { this.log(`settle failed: ${e instanceof Error ? e.message : 'error'}`); }
  }

  private async alertOnce(day: string, lang: string, key: string, flow: string, msg: string, bookedMicro: number): Promise<void> {
    try {
      if (!(await this.store.mark(day, lang, `alert_${key}`))) return;
      this.log(`${msg} (booked USD ${fromMicro(bookedMicro).toFixed(4)})`);
      this.report(flow, msg, { booked_usd: fromMicro(bookedMicro).toFixed(4), ceiling_usd: String(this.cfg.dailyUsd), day });
    } catch { /* an alert must never stop the budget from working */ }
  }

  async operatorPause(paused: boolean, reason: string | null): Promise<void> { await this.store.setControl(paused, reason); }

  /** Everything the status output and the telemetry digest need. */
  async status() {
    const cfg = this.cfg; const day = this.today();
    const rows = await this.store.getDay(day);
    const control = await this.store.getControl().catch(() => ({ paused: false, reason: 'unreadable' as string | null }));
    let booked = 0, held = 0;
    for (const [k, r] of Object.entries(rows)) if (k !== ALL) { booked += bookedMicro(r); held += r.reservedMicro; }
    const languages: Record<string, { episodes: number; ok: number; failed: number; skipped: number; gateFail: number; ttsChars: number; llmCalls: number; ttsUsd: number; llmUsd: number; bookedUsd: number; tripped: boolean }> = {};
    for (const [k, r] of Object.entries(rows)) {
      if (k === ALL) continue;
      languages[k] = { episodes: r.episodes, ok: r.ok, failed: r.failed, skipped: r.skipped, gateFail: r.gateFail, ttsChars: r.ttsChars, llmCalls: r.llmCalls, ttsUsd: fromMicro(r.ttsMicro), llmUsd: fromMicro(r.llmMicro), bookedUsd: fromMicro(bookedMicro(r)), tripped: r.marks.includes('tripped') };
    }
    return {
      day, config: cfg, control, rows, languages,
      bookedUsd: fromMicro(booked), heldUsd: fromMicro(held), ceilingUsd: cfg.dailyUsd,
      fraction: cfg.dailyUsd > 0 ? fromMicro(booked) / cfg.dailyUsd : 1,
      tripped: !!rows[ALL]?.marks.includes('tripped') || booked > toMicro(cfg.dailyUsd),
    };
  }
}

function defaultStore(): RadioStore {
  if (process.env.NODE_ENV !== 'test' && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    return new SupabaseRadioStore(createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY) as unknown as Rpc);
  }
  return new MemoryRadioStore();
}

export const radioBudget = new RadioBudget();
