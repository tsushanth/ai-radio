/**
 * Daily spend ledger for the extra-language episodes (es, pt, de on Piper: the batch and the on-demand taps).
 *
 * What is counted per finished episode: the model dollars the script call actually cost (from the provider's usage, same price table as
 * the budget module) plus a fixed estimate for everything that is not a metered API call (Piper compute, storage, egress):
 * BATCH_EXTRA_INFRA_USD_PER_EPISODE. The ledger lives in memory per UTC day and is cross-checked against the database before the batch
 * starts an episode: the number of today's es/pt/de episodes in topic_episodes times the per-episode estimate is a floor, so a restart
 * in the middle of the day cannot reset the cap to zero. Nothing here needs a migration.
 *
 * The cap check happens BEFORE an episode is started (`canStart`), so the cap is never exceeded by more than the episodes already in
 * flight (at most the batch concurrency, 3, about a cent).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExtraBatchConfig } from '../services/languages/native-piper';

export interface DayTally { day: string; llmUsd: number; infraUsd: number; episodes: number; failures: number; byLanguage: Record<string, { episodes: number; failures: number; usd: number }> }

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const empty = (day: string): DayTally => ({ day, llmUsd: 0, infraUsd: 0, episodes: 0, failures: 0, byLanguage: {} });

export class LangSpendLedger {
  private tally: DayTally;
  constructor(private readonly now: () => Date = () => new Date()) { this.tally = empty(dayOf(now())); }

  private cur(): DayTally {
    const d = dayOf(this.now());
    if (this.tally.day !== d) this.tally = empty(d);
    return this.tally;
  }

  private lang(language: string) { const t = this.cur(); return (t.byLanguage[language] ??= { episodes: 0, failures: 0, usd: 0 }); }

  /** Model dollars of one script call (also the retries): call it for every call, finished episode or not. */
  recordLlm(language: string, usd: number): void {
    const u = Number.isFinite(usd) && usd > 0 ? usd : 0;
    this.cur().llmUsd += u;
    this.lang(language).usd += u;
  }

  /** An episode that reached storage: books the non-model estimate and counts it. */
  recordEpisode(language: string, cfg: Pick<ExtraBatchConfig, 'infraUsdPerEpisode'>): void {
    const t = this.cur();
    t.episodes += 1;
    t.infraUsd += cfg.infraUsdPerEpisode;
    const l = this.lang(language);
    l.episodes += 1;
    l.usd += cfg.infraUsdPerEpisode;
  }

  recordFailure(language: string): void {
    this.cur().failures += 1;
    this.lang(language).failures += 1;
  }

  snapshot(): DayTally { const t = this.cur(); return { ...t, byLanguage: JSON.parse(JSON.stringify(t.byLanguage)) }; }

  spentUsd(dbEpisodes = 0, cfg?: Pick<ExtraBatchConfig, 'infraUsdPerEpisode'>): number {
    const t = this.cur();
    const mem = t.llmUsd + t.infraUsd;
    // the database floor: episodes already stored today, each at (average model cost seen so far, else nothing) + the fixed estimate
    const floor = cfg ? dbEpisodes * cfg.infraUsdPerEpisode : 0;
    return Math.max(mem, floor);
  }

  /** May one more episode start? Reasons are stable codes for the log and the alert. */
  canStart(cfg: ExtraBatchConfig, dbEpisodes = 0): { ok: true } | { ok: false; reason: 'killed' | 'cap_usd' | 'cap_episodes' } {
    if (cfg.killed) return { ok: false, reason: 'killed' };
    const t = this.cur();
    if (Math.max(t.episodes, dbEpisodes) >= cfg.maxEpisodes) return { ok: false, reason: 'cap_episodes' };
    // one more episode would add about its estimate; refuse when that would pass the cap
    if (this.spentUsd(dbEpisodes, cfg) + cfg.infraUsdPerEpisode > cfg.dailyCapUsd) return { ok: false, reason: 'cap_usd' };
    return { ok: true };
  }
}

export const langSpend = new LangSpendLedger();

/** Today's es/pt/de-style episodes already stored (any status that spent money: completed or still generating). Null when unreadable. */
export async function countExtraEpisodesToday(db: SupabaseClient | null, languages: readonly string[], now: Date = new Date()): Promise<number | null> {
  if (!db || languages.length === 0) return 0;
  try {
    const { count, error } = await db.from('topic_episodes').select('id', { count: 'exact', head: true })
      .eq('date', dayOf(now)).in('language', [...languages]).in('status', ['completed', 'generating']);
    if (error) return null;
    return count ?? 0;
  } catch { return null; }
}

/** The one-line daily summary the batch logs and alerts from. Constant shape, counts and dollars only. */
export function spendSummaryLine(t: DayTally, cfg: ExtraBatchConfig, dbEpisodes?: number): string {
  const spent = t.llmUsd + t.infraUsd;
  const per = Object.entries(t.byLanguage).map(([l, v]) => `${l}:${v.episodes}ok/${v.failures}fail/$${v.usd.toFixed(3)}`).join(' ');
  return `[LangSpend] day=${t.day} spent=$${spent.toFixed(4)} (model $${t.llmUsd.toFixed(4)} + infra est $${t.infraUsd.toFixed(4)}) cap=$${cfg.dailyCapUsd} (${cfg.dailyCapUsd > 0 ? Math.round((spent / cfg.dailyCapUsd) * 100) : 0}%) episodes=${t.episodes}/${cfg.maxEpisodes}${dbEpisodes !== undefined ? ` stored_today=${dbEpisodes}` : ''} failures=${t.failures} ${per}`.trim();
}
