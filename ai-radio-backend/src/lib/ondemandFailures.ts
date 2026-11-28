/**
 * One structured record per on-demand request that failed or was refused (topic episodes, Ask the hosts, deep dives).
 *
 * Why: until now a refusal (language off, topic not offered, caps, budget) left no trace at all, and a failure inside the background
 * run was only a console line or a 'failed' row that a later retry overwrote. "Why did generation fail" had no single answer.
 *
 * What is stored (table ondemand_generation_failures, migration 020): kind, language, topic id (our own catalogue ids only), stage,
 * cause code, HTTP status, duration, retry count. Never: user text, install id, IP address, user id, error message text.
 *
 * Pure apart from the optional sink: nothing here reads env or imports the database client, so it is unit-testable. The route wiring
 * (lib/ondemandFailureSink.ts) supplies the Supabase insert.
 */

export const ONDEMAND_KINDS = ['topic', 'ask', 'deep_dive'] as const;
export type OndemandKind = (typeof ONDEMAND_KINDS)[number];

/**
 * Where the request stopped:
 *   request  validation, unknown topic         gate     language flag / topic offered / pause
 *   cap      budget, daily allowance, caps     queue    server busy / already running
 *   sources  no content or sources down        script   script model or script parsing
 *   tts      speech                            upload   storage upload
 *   save     database write                    unknown  could not be classified
 */
export const ONDEMAND_STAGES = ['request', 'gate', 'cap', 'queue', 'sources', 'script', 'tts', 'upload', 'save', 'unknown'] as const;
export type OndemandStage = (typeof ONDEMAND_STAGES)[number];

export interface OndemandFailure {
  kind: OndemandKind;
  language?: string | null;
  topicId?: string | null;
  stage: OndemandStage;
  /** Stable snake_case code, at most 40 characters (for example no_content, language_off, topic_not_offered, llm_budget). */
  causeCode: string;
  httpStatus?: number | null;
  durationMs?: number | null;
  /** How many times the same episode had already failed today before this one (0 for the first). */
  retryCount?: number | null;
}

export interface OndemandFailureRow {
  kind: OndemandKind;
  language: string | null;
  topic_id: string | null;
  stage: OndemandStage;
  cause_code: string;
  http_status: number | null;
  duration_ms: number | null;
  retry_count: number;
}

const LANG_RE = /^[a-z]{2,3}$/;
const TOPIC_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CAUSE_RE = /^[a-z0-9_]{1,40}$/;
const MAX_DURATION_MS = 24 * 3600 * 1000;

/** Turns anything into a row the table accepts, or null for an unusable record. Free text can never get through the shape checks. */
export function toRow(f: OndemandFailure): OndemandFailureRow | null {
  if (!(ONDEMAND_KINDS as readonly string[]).includes(f.kind)) return null;
  const stage = (ONDEMAND_STAGES as readonly string[]).includes(f.stage) ? f.stage : 'unknown';
  const cause = typeof f.causeCode === 'string' && CAUSE_RE.test(f.causeCode) ? f.causeCode : 'unknown';
  const http = typeof f.httpStatus === 'number' && Number.isInteger(f.httpStatus) && f.httpStatus >= 100 && f.httpStatus <= 599 ? f.httpStatus : null;
  const dur = typeof f.durationMs === 'number' && Number.isFinite(f.durationMs) ? Math.min(MAX_DURATION_MS, Math.max(0, Math.round(f.durationMs))) : null;
  const retry = typeof f.retryCount === 'number' && Number.isFinite(f.retryCount) ? Math.min(20, Math.max(0, Math.floor(f.retryCount))) : 0;
  return {
    kind: f.kind,
    language: typeof f.language === 'string' && LANG_RE.test(f.language) ? f.language : null,
    topic_id: typeof f.topicId === 'string' && TOPIC_RE.test(f.topicId) ? f.topicId : null,
    stage,
    cause_code: cause,
    http_status: http,
    duration_ms: dur,
    retry_count: retry,
  };
}

export interface Classified { stage: OndemandStage; causeCode: string }

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : typeof e === 'string' ? e : '');

/**
 * Maps a thrown error to a stage and a stable cause code. Only the error's class, code and a fixed set of message prefixes are read
 * (all written by this backend or its libraries); the message itself is never stored.
 */
export function classifyFailure(err: unknown): Classified {
  const e = err as { name?: string; code?: unknown; reason?: unknown; denial?: { reason?: string; status?: string } } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  const name = typeof e?.name === 'string' ? e.name : '';
  const m = msgOf(err);

  if (code === 'language_denied') {
    const r = e?.denial?.reason;
    const cause = r === 'language_off' ? 'language_off' : r === 'topic_not_offered' ? 'topic_not_offered' : r === 'controls_unreadable' ? 'controls_unreadable'
      : e?.denial?.status === 'paused' ? 'language_paused' : 'language_unavailable';
    return { stage: 'gate', causeCode: cause };
  }
  if (code === 'llm_daily_cap' || name === 'LlmBudgetExceeded') return { stage: 'cap', causeCode: 'llm_budget' };
  if (code === 'no_sources' || name === 'NoSourcesError' || /^No content found/i.test(m)) return { stage: 'sources', causeCode: 'no_content' };
  if (/content sources are temporarily unavailable/i.test(m)) return { stage: 'sources', causeCode: 'sources_down' };
  if (code === 'language_paused' || name === 'TtsBreakerTripped') return { stage: 'tts', causeCode: 'tts_breaker' };
  if (code === 'tts_unavailable' || name === 'TtsUnavailableError') {
    const r = typeof e?.reason === 'string' ? e.reason : '';
    return { stage: 'tts', causeCode: r === 'no_key' ? 'tts_no_key' : r === 'out_of_credits' ? 'tts_out_of_credits' : 'tts_unavailable' };
  }
  if (name === 'PiperBusyError') return { stage: 'queue', causeCode: 'tts_busy' };
  if (/Failed to parse script|after property value|Unexpected end of JSON|script could not be used/i.test(m)) return { stage: 'script', causeCode: 'script_parse' };
  if (/Failed to synthesize|speech pieces failed|segments failed|Too many speech/i.test(m)) return { stage: 'tts', causeCode: 'tts_failed' };
  if (/^Upload failed/i.test(m)) return { stage: 'upload', causeCode: 'upload_failed' };
  if (/^Failed to save episode/i.test(m)) return { stage: 'save', causeCode: 'save_failed' };
  if (/timed? ?out|ETIMEDOUT|AbortError/i.test(m) || name === 'AbortError' || name === 'TimeoutError') return { stage: 'unknown', causeCode: 'timeout' };
  if (/^Topic not found/i.test(m)) return { stage: 'request', causeCode: 'topic_not_found' };
  return { stage: 'unknown', causeCode: 'unknown' };
}

/** Where rows go. Returns a promise so the sink can be awaited in tests; production never awaits it. */
export type FailureSink = (row: OndemandFailureRow) => Promise<unknown> | void;

let sink: FailureSink | null = null;
/** Production wiring and tests. Pass null to stop storing (the log line is still written). */
export function setOndemandFailureSink(s: FailureSink | null): void { sink = s; }

/**
 * Records one failed or refused request: one log line (so `flyctl logs` can be searched for `ondemand_failure`) and one table row.
 * Fire and forget: never throws and never delays the response.
 */
export function recordOndemandFailure(f: OndemandFailure): void {
  try {
    const row = toRow(f);
    if (!row) return;
    console.log(
      `[ondemand_failure] kind=${row.kind} lang=${row.language ?? '-'} topic=${row.topic_id ?? '-'} stage=${row.stage} cause=${row.cause_code}`
      + ` http=${row.http_status ?? '-'} ms=${row.duration_ms ?? '-'} retry=${row.retry_count}`,
    );
    if (!sink) return;
    const out = sink(row);
    if (out && typeof (out as Promise<unknown>).catch === 'function') (out as Promise<unknown>).catch(() => undefined);
  } catch {
    // recording a failure must never cause one
  }
}
