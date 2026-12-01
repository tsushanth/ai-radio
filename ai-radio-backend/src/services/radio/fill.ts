/**
 * Fills the non-English radio playlists: for every enabled radio language, today's episode of each launch topic, once, shared by all
 * listeners (a playlist station is those episodes played back to back; no live mount, no per-listener cost).
 *
 * Idempotent: a topic that already has a completed episode today is left alone, so the job can run several times a day and a rerun only
 * fills what is missing. Languages are served in the approved evidence order, so when the day's ceiling bites it is the LAST languages
 * that wait for tomorrow. One episode at a time (the speech API takes two requests in flight for the whole process).
 *
 * Stops: the whole run when the global budget is gone, the budget store is unreadable, the radio is paused / killed, or the daily LLM
 * budget is used up; one language when its own cap, its episode cap or its circuit breaker trips.
 */
import { isBudgetExceeded } from '../../lib/llmBudget';
import { isTtsUnavailable } from '../languages/tts';
import { reportUsage } from '../../lib/failureReporter';
import { radioBudget, isBudgetTripped, type RadioBudget, type Outcome } from './budget';
import { priorityOrder, readRadioConfig, type RadioConfig } from './config';
import { getRadioLanguage } from './languages';
import { buildRadioEpisode, estimateEpisodeMicro, isGateFailure, isSkip, type GateFailedError, type RadioParts, type RadioPipelineDeps } from './pipeline';
import type { TopicDefinition, TopicEpisode } from '../../types/topics';
import type { Reservation } from './budget';

export interface FillDeps {
  budget?: RadioBudget;
  config?: RadioConfig;
  pipeline?: RadioPipelineDeps;
  /** Existing episode of today, if any. Default: the generator's reader. */
  existing?: (topicId: string, date: string, lang: string) => Promise<Pick<TopicEpisode, 'status' | 'updatedAt'> | null>;
  /** Saves an episode through the generator. Default: topicPodcastGenerator.generateRadioEpisode. */
  generate?: (topicId: string, lang: string, build: (topic: TopicDefinition, date: string) => Promise<RadioParts>, date: string) => Promise<TopicEpisode>;
  getTopic?: (id: string) => Promise<TopicDefinition | undefined>;
  now?: () => Date;
  log?: (m: string) => void;
}

export interface LangSummary { language: string; made: number; existing: number; skipped: number; gateFailed: number; failed: number; stoppedBecause?: string }
export interface FillSummary { day: string; languages: LangSummary[]; stoppedBecause?: string; dryRun: boolean }

/** Daily counters for the reporter dashboard (idempotent per day and metric): booked cents, episodes made, rejected by the gates. */
async function publishDigest(budget: RadioBudget): Promise<void> {
  const st = await budget.status();
  const l = Object.values(st.languages);
  reportUsage({
    audexa_radio_nonen_booked_usd_cents: Math.round(st.bookedUsd * 100),
    audexa_radio_nonen_episodes_ok: l.reduce((n, x) => n + x.ok, 0),
    audexa_radio_nonen_gate_rejected: l.reduce((n, x) => n + x.gateFail, 0),
    audexa_radio_nonen_tts_chars: l.reduce((n, x) => n + x.ttsChars, 0),
  });
}

let running = false;
export const isFillRunning = (): boolean => running;

const GENERATING_STALE_MS = 2 * 3600_000;

export async function fillRadioPlaylists(opts: { languages?: string[]; dryRun?: boolean } = {}, deps: FillDeps = {}): Promise<FillSummary> {
  const cfg = deps.config ?? readRadioConfig();
  const budget = deps.budget ?? radioBudget;
  const log = deps.log ?? ((m: string) => console.log(`[radio-fill] ${m}`));
  const now = deps.now ?? (() => new Date());
  // The UTC day is pinned at the start: a run that crosses 00:00 UTC keeps reading, reserving, booking and saving on the day it began.
  const day = budget.today();
  const summary: FillSummary = { day, languages: [], dryRun: !!opts.dryRun };

  if (running) { summary.stoppedBecause = 'already_running'; return summary; }
  running = true;
  try {
    const paused = await budget.pausedReason();
    if (paused) { summary.stoppedBecause = paused; log(`not running: ${paused}`); return summary; }
    const langs = priorityOrder(cfg.langs).filter((l) => !opts.languages?.length || opts.languages.includes(l));
    if (cfg.langs.length === 0) { summary.stoppedBecause = 'no_languages_enabled'; return summary; }
    // a filter that matches no enabled language is an error, never "run everything"
    if (langs.length === 0) { summary.stoppedBecause = 'no_matching_languages'; log(`none of ${opts.languages?.join(',')} is enabled in RADIO_NONEN_LANGS`); return summary; }
    // loaded only when a real run needs them: these modules validate the production environment when imported
    const gen = () => (require('../content/topic.generator') as typeof import('../content/topic.generator')).topicPodcastGenerator;
    const readExisting = deps.existing ?? ((t, d, l) => gen().getExistingEpisode(t, d, l));
    const getTopic = deps.getTopic ?? ((id: string) => (require('../supabase/topics.service') as typeof import('../supabase/topics.service')).topicsService.getTopicById(id));
    const generate = deps.generate ?? ((t, l, b, d) => gen().generateRadioEpisode(t, l, b, d));

    for (const lang of langs) {
      const rl = getRadioLanguage(lang)!;
      const ls: LangSummary = { language: lang, made: 0, existing: 0, skipped: 0, gateFailed: 0, failed: 0 };
      summary.languages.push(ls);
      for (const topicId of cfg.topics) {
        const ex = await readExisting(topicId, day, lang).catch(() => null);
        if (ex?.status === 'completed') { ls.existing++; continue; }
        if (ex?.status === 'generating' && now().getTime() - new Date(ex.updatedAt as unknown as string).getTime() < GENERATING_STALE_MS) { ls.existing++; continue; }
        const topic = await getTopic(topicId);
        if (!topic) { ls.skipped++; continue; }
        if (opts.dryRun) { ls.made++; continue; }

        const hold = estimateEpisodeMicro(cfg, rl.radio.tier, topic);
        const r = await budget.reserveEpisode(lang, hold, day);
        if ('reason' in r) {
          if (r.reason === 'language_cap' || r.reason === 'episode_cap' || r.reason === 'language_tripped') { ls.stoppedBecause = r.reason; break; }
          summary.stoppedBecause = r.reason; log(`stopping the run: ${r.reason}`); return summary;
        }
        const res: Reservation = r;
        let outcome: Outcome = 'failed';
        try {
          await generate(topicId, lang, (t, date) => buildRadioEpisode(t, lang, date, res, { ...deps.pipeline, budget, config: cfg }), day);
          outcome = 'ok'; ls.made++;
        } catch (e) {
          if (isBudgetExceeded(e)) { await budget.settle(res, 'skipped'); summary.stoppedBecause = 'llm_daily_cap'; return summary; }
          if (isTtsUnavailable(e)) {
            await budget.settle(res, 'skipped'); ls.stoppedBecause = 'tts_unavailable';
            log(`${lang}: speech unavailable (${(e as Error).message}); language stopped`);
            budget.reportLocal(lang, 'audexa_radio_nonen_tts_unavailable', `Non-English radio language ${lang} cannot be spoken: ${(e as { reason?: string }).reason ?? 'unavailable'}`, { reason: String((e as { reason?: string }).reason ?? 'unavailable') });
            break;
          }
          if (isSkip(e)) { outcome = 'skipped'; ls.skipped++; log(`${lang}/${topicId} skipped: ${(e as Error).message}`); }
          else if (isGateFailure(e)) { outcome = (e as GateFailedError).contentOnly ? 'rejected' : 'gate_fail'; ls.gateFailed++; log(`${lang}/${topicId} rejected by the publish gates: ${(e as Error).message}`); }
          else { outcome = 'failed'; ls.failed++; log(`${lang}/${topicId} failed: ${e instanceof Error ? e.message.slice(0, 160) : 'error'}`); }
          if (isBudgetTripped(e)) {
            await budget.settle(res, outcome);
            if ((e as { scope?: string }).scope === 'global') { summary.stoppedBecause = 'global_cap'; return summary; }
            ls.stoppedBecause = 'language_cap'; break;
          }
        }
        await budget.settle(res, outcome);
        if (lang && (await budget.store.getDay(day).then((d) => d[lang]?.marks.includes('tripped')).catch(() => false))) { ls.stoppedBecause = 'language_tripped'; break; }
      }
    }
    return summary;
  } finally {
    running = false;
    if (!opts.dryRun) await publishDigest(budget).catch(() => {});
  }
}
