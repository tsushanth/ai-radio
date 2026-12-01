/**
 * Dead-man check for the non-English radio. Without it a trigger that never fires (the radio machine redeployed without the new
 * topic-batch.sh, a wrong secret, a backend that was down at 05:30) is invisible: the stations simply vanish two days later.
 *
 * Every 30 minutes, for every enabled radio language: from RADIO_NONEN_DEADMAN_UTC_HOUR (default 9, UTC) a language with NO playable episode
 * today raises `audexa_radio_nonen_no_episodes_today`; from 19:00 UTC a language with fewer playable episodes than the playlist minimum
 * raises `audexa_radio_nonen_playlist_short`. Quiet while the radio is paused or killed on purpose and after the budget ceiling has
 * tripped (that has already alerted, and it is expected). One alert per language per kind per UTC day per process. Counts only.
 */
import { createClient } from '@supabase/supabase-js';
import { failureReporterEnabled, reportFailure } from '../../lib/failureReporter';
import { LAUNCH_TOPICS } from '../languages/registry';
import { radioBudget, type RadioBudget } from './budget';
import { readRadioConfig, type RadioConfig } from './config';

export interface FreshnessDeps {
  /** Distinct launch topics with a playable episode on `day`, per language. Default: the topic_episodes table. */
  count?: (languages: string[], day: string) => Promise<Record<string, number>>;
  config?: RadioConfig;
  budget?: RadioBudget;
  now?: () => Date;
  report?: (flow: string, err: unknown, ctx?: Record<string, string>) => void;
  env?: NodeJS.ProcessEnv;
}

const alerted = new Set<string>();
/** Test hook. */
export const resetDeadman = () => alerted.clear();

async function defaultCount(languages: string[], day: string): Promise<Record<string, number>> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) throw new Error('database not configured');
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const { data, error } = await db.from('topic_episodes').select('topic_id, language')
    .eq('status', 'completed').not('audio_url', 'is', null).eq('date', day).in('language', languages).in('topic_id', LAUNCH_TOPICS.map((t) => t.id)).limit(1000);
  if (error) throw new Error(error.message);
  const seen: Record<string, Set<string>> = {};
  for (const r of (data ?? []) as Array<{ topic_id: string; language: string }>) (seen[r.language] ??= new Set()).add(r.topic_id);
  return Object.fromEntries(Object.entries(seen).map(([l, s]) => [l, s.size]));
}

export async function checkRadioFreshness(deps: FreshnessDeps = {}): Promise<string[]> {
  const cfg = deps.config ?? readRadioConfig(deps.env);
  const budget = deps.budget ?? radioBudget;
  const now = (deps.now ?? (() => new Date()))();
  const report = deps.report ?? reportFailure;
  const fired: string[] = [];
  if (cfg.langs.length === 0 || cfg.killSwitch) return fired;
  const firstHour = Math.min(23, Math.max(0, Number((deps.env ?? process.env).RADIO_NONEN_DEADMAN_UTC_HOUR ?? 9) || 9));
  const hour = now.getUTCHours();
  if (hour < firstHour) return fired;
  const day = now.toISOString().slice(0, 10);
  try {
    if (await budget.pausedReason()) return fired;
    if ((await budget.status()).tripped) return fired;
  } catch { return fired; } // an unreadable store has its own alert
  let counts: Record<string, number>;
  try { counts = await (deps.count ?? defaultCount)(cfg.langs, day); } catch { return fired; }
  const need = Math.min(cfg.playlistMin, cfg.topics.length);
  for (const lang of cfg.langs) {
    const n = counts[lang] ?? 0;
    const kind = n === 0 ? 'audexa_radio_nonen_no_episodes_today' : hour >= 19 && n < need ? 'audexa_radio_nonen_playlist_short' : null;
    if (!kind) continue;
    const key = `${day}|${lang}|${kind}`;
    if (alerted.has(key)) continue;
    alerted.add(key);
    fired.push(`${lang}:${kind}`);
    report(kind, new Error(n === 0 ? `No playable radio episode today for ${lang}: the fill trigger or the pipeline is not running` : `Radio playlist for ${lang} has only ${n} of ${need} episodes at ${hour}:00 UTC`), { language: lang, episodes: String(n), needed: String(need), day });
  }
  return fired;
}

const THIRTY_MIN = 30 * 60 * 1000;

/** Started once from the server entry point; does nothing unless a radio language is enabled and the failure reporter is on. */
export function startRadioDeadman(): void {
  if (!failureReporterEnabled() || readRadioConfig().langs.length === 0) return;
  const run = () => void checkRadioFreshness().catch(() => {});
  setTimeout(run, 5 * 60 * 1000).unref();
  setInterval(run, THIRTY_MIN).unref();
}
