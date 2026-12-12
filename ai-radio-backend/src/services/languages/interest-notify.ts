/**
 * "Your language is now available" push for the people who tapped "Tell me when it is available" (table language_interest, migration 022).
 *
 * NOT ENABLED and not run by any job: an operator runs it by hand after switching a language on (docs/LANGUAGE_INTEREST.md).
 *   LANGUAGE_INTEREST_PUSH=on                 the only switch that lets a run send. Anything else: every run is a dry run, whatever was asked.
 *   LANGUAGE_INTEREST_PUSH_MAX_PER_RUN        hard cap on rows handled by one run (default 100, never above 500).
 *   dry run                                   writes nothing and sends nothing: counts the rows a live run would take and how many could be reached.
 *
 * A live run refuses unless: the flag is on, the language is switched on in language_flags, new languages are not paused, and a push provider is
 * configured. Email is never used.
 *
 * Idempotent and at-most-once-ish: rows are claimed in the database (attempt recorded, SKIP LOCKED) before anything is sent, a row that was sent
 * (notified_at) is never taken again, a row that could not be reached is retried only after a day and at most 3 times in all, and the run stops
 * after 5 failed sends in a row (a broken push provider must not use up everybody's attempts).
 * Honoured per person: user_settings.notifications_enabled = false is never pushed to.
 *
 * Pure apart from the injected deps, so it is unit-tested without a database or a push provider.
 */
import { getLanguageSpec } from './registry';
import { EXTRA_NATIVE_NAMES, LANGUAGE_AVAILABLE_BODY } from '../../config/i18n/language-interest-push';
import { INTEREST_LANGUAGES } from '../../lib/languageInterest';

export interface InterestRow {
  id: number;
  userId: string | null;
  installId: string | null;
}

export type MarkStatus = 'sent' | 'push_off' | 'no_device' | 'failed';

export interface NotifyStore {
  /** dryRun lists the rows a run would take; otherwise the rows are claimed (attempt recorded). At most `limit`. */
  claim(language: string, limit: number, dryRun: boolean): Promise<InterestRow[]>;
  /** Records the outcome; 'sent' also sets notified_at. */
  mark(id: number, status: MarkStatus): Promise<void>;
}

export interface Recipient {
  pushEnabled: boolean;
  tokens: string[];
}

export interface PushMessage {
  title: string;
  body: string;
  data: Record<string, string>;
}

export interface NotifyDeps {
  store: NotifyStore;
  /** Device tokens and the person's push preference. May throw (counted as a failed send). */
  resolveRecipient(row: InterestRow): Promise<Recipient>;
  send(tokens: string[], message: PushMessage): Promise<{ successCount: number }>;
  /** Is the language switched on in language_flags? */
  isLanguageEnabled(language: string): Promise<boolean>;
  /** Reason new languages are paused right now, or null. */
  pausedReason(): Promise<string | null>;
  /** Is a push provider (FCM key or APNs key) configured? */
  pushConfigured(): boolean;
  env?: Record<string, string | undefined>;
  log?: (m: string) => void;
}

export interface NotifyOptions {
  language: string;
  /** Ask for a dry run. A live run needs this false AND LANGUAGE_INTEREST_PUSH=on. */
  dryRun?: boolean;
  cap?: number;
}

export interface NotifyReport {
  language: string;
  mode: 'dry-run' | 'send';
  /** A live run was asked for but the flag is off, so it ran as a dry run. */
  forcedDryRun: boolean;
  flagOn: boolean;
  languageEnabled: boolean;
  paused: string | null;
  pushConfigured: boolean;
  cap: number;
  /** Rows taken (live) or that would be taken (dry run), at most cap. */
  rows: number;
  /** Outcomes. In a dry run these are what a live run would do; nothing was sent or written. */
  sent: number;
  pushOff: number;
  noDevice: number;
  failed: number;
  /** Why a run did not start or stopped early; null for a clean run. */
  stopped: string | null;
}

export const DEFAULT_CAP = 100;
export const HARD_CAP = 500;
const BATCH = 20;
const MAX_CONSECUTIVE_FAILURES = 5;

const on = (v: string | undefined) => ['on', 'true', '1'].includes((v ?? '').trim().toLowerCase());

export const interestPushFlagOn = (env: Record<string, string | undefined> = process.env): boolean => on(env.LANGUAGE_INTEREST_PUSH);

export function interestPushCap(requested: number | undefined, env: Record<string, string | undefined> = process.env): number {
  const fromEnv = Number(env.LANGUAGE_INTEREST_PUSH_MAX_PER_RUN);
  const base = requested !== undefined ? requested : Number.isFinite(fromEnv) && env.LANGUAGE_INTEREST_PUSH_MAX_PER_RUN?.trim() ? fromEnv : DEFAULT_CAP;
  return Math.max(0, Math.min(HARD_CAP, Math.floor(Number.isFinite(base) ? base : DEFAULT_CAP)));
}

/** The message for one language: written in that language, title "Audexa: <native name>". English text when the language has no line. */
export function interestPushMessage(language: string): PushMessage {
  const native = getLanguageSpec(language)?.nativeName ?? EXTRA_NATIVE_NAMES[language];
  return {
    title: native ? `Audexa: ${native}` : 'Audexa',
    body: LANGUAGE_AVAILABLE_BODY[language] ?? LANGUAGE_AVAILABLE_BODY.en,
    data: { type: 'language_available', language },
  };
}

export async function runInterestNotify(deps: NotifyDeps, opts: NotifyOptions): Promise<NotifyReport> {
  const env = deps.env ?? process.env;
  const log = deps.log ?? (() => {});
  const language = opts.language.trim().toLowerCase();
  if (!INTEREST_LANGUAGES.includes(language)) throw new Error(`unknown language "${opts.language}"`);

  const flagOn = interestPushFlagOn(env);
  const wantsLive = opts.dryRun === false;
  const live = wantsLive && flagOn;
  const cap = interestPushCap(opts.cap, env);
  const [languageEnabled, paused] = [await deps.isLanguageEnabled(language), await deps.pausedReason()];
  const pushConfigured = deps.pushConfigured();
  const report: NotifyReport = {
    language, mode: live ? 'send' : 'dry-run', forcedDryRun: wantsLive && !flagOn, flagOn, languageEnabled, paused, pushConfigured, cap,
    rows: 0, sent: 0, pushOff: 0, noDevice: 0, failed: 0, stopped: null,
  };

  if (live) {
    if (!languageEnabled) return { ...report, stopped: 'language_not_enabled' };
    if (paused) return { ...report, stopped: `paused:${paused}` };
    if (!pushConfigured) return { ...report, stopped: 'push_not_configured' };
  }
  if (cap === 0) return { ...report, stopped: 'cap_is_zero' };

  const message = interestPushMessage(language);
  let consecutiveFailures = 0;
  // A dry run reads once (nothing is claimed, so a second read would return the same rows); a live run claims batch by batch.
  while (report.rows < cap) {
    const want = Math.min(live ? BATCH : cap, cap - report.rows);
    const rows = await deps.store.claim(language, want, !live);
    if (rows.length === 0) break;
    for (const row of rows) {
      report.rows++;
      let outcome: MarkStatus;
      try {
        const r = await deps.resolveRecipient(row);
        if (!r.pushEnabled) outcome = 'push_off';
        else if (r.tokens.length === 0) outcome = 'no_device';
        else if (!live) outcome = 'sent'; // would be sent
        else outcome = (await deps.send(r.tokens, message)).successCount > 0 ? 'sent' : 'failed';
      } catch {
        outcome = 'failed';
      }
      if (outcome === 'sent') report.sent++;
      else if (outcome === 'push_off') report.pushOff++;
      else if (outcome === 'no_device') report.noDevice++;
      else report.failed++;
      if (live) await deps.store.mark(row.id, outcome);
      consecutiveFailures = outcome === 'failed' ? consecutiveFailures + 1 : 0;
      if (live && consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        report.stopped = 'consecutive_failures';
        log(`[language-interest] ${language}: stopped after ${MAX_CONSECUTIVE_FAILURES} failed sends in a row`);
        return report;
      }
    }
    if (!live) break;
    if (rows.length < want) break;
  }
  return report;
}
