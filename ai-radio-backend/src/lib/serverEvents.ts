/**
 * Server-side events for the extra-language work (es, pt, de): one row per generated or failed episode, per language fallback served, and
 * one daily spend line. They go into the same `analytics_events` table as the app events so one query can set them beside first plays and
 * language changes, but under their own marker: platform 'server', a fixed install id, and `is_test = true` so every existing summary
 * (the `analytics_events_real` view and the is_test filters) leaves them out. Read them with `where platform = 'server'`.
 *
 * Same rules as the app events: nothing personal (no user id, address or text), only codes, languages, topic ids, counts and dollars;
 * off unless ANALYTICS_ENABLED is on; never throws and never delays a request (fire and forget).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { analyticsEnabled } from './analytics';

export const SERVER_INSTALL_ID = '00000000-0000-4000-8000-0000000a0d1e';
export const SERVER_EVENT_NAMES = ['srv_lang_episode', 'srv_lang_fallback', 'srv_lang_spend'] as const;
export type ServerEventName = (typeof SERVER_EVENT_NAMES)[number];

type Props = Record<string, string | number | boolean | null>;
export type EventSink = (row: Record<string, unknown>) => Promise<unknown>;

let db: SupabaseClient | null | undefined;
function client(): SupabaseClient | null {
  if (db === undefined) db = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY) : null;
  return db;
}

/** Test seam: replaces the database insert. */
export const serverEventSink: { override?: EventSink } = {};

export function buildServerEventRow(name: ServerEventName, props: Props, now: Date = new Date()): Record<string, unknown> {
  const clean: Props = {};
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    clean[k] = typeof v === 'string' ? v.slice(0, 64) : v;
  }
  return { install_id: SERVER_INSTALL_ID, platform: 'server', app_version: 'backend', name, props: clean, day: now.toISOString().slice(0, 10), is_test: true };
}

/** supabase-js does not throw on a rejected insert, it returns { error }: turn that into a throw so it is noticed (migration 021 once was missing). */
async function insertRow(r: Record<string, unknown>): Promise<void> {
  const { error } = await client()!.from('analytics_events').insert(r);
  if (error) throw new Error(`insert refused: ${String((error as { code?: string }).code ?? 'unknown')}`);
}

let lastWarnAt = 0;
function warnFailure(name: string, e: unknown): void {
  const now = Date.now();
  if (now - lastWarnAt < 10 * 60_000) return; // at most one line per 10 minutes, never one per event
  lastWarnAt = now;
  console.warn(`[ServerEvents] ${name} not stored: ${e instanceof Error ? e.message : 'unknown'}`);
}

export function emitServerEvent(name: ServerEventName, props: Props): void {
  try {
    if (!analyticsEnabled() && !serverEventSink.override) return;
    const row = buildServerEventRow(name, props);
    const sink: EventSink | null = serverEventSink.override ?? (client() ? insertRow : null);
    if (!sink) return;
    void sink(row).catch((e) => warnFailure(name, e));
  } catch { /* an event never breaks the work it describes */ }
}
