/**
 * Stations: what the apps may offer under "Radio" for each language, driven by data (language flags), not by an app release.
 *
 *   en                      kind 'live'      the existing Icecast English mount ({RADIO_STREAM_BASE_URL}/stream, status {base}/api/status)
 *   every enabled language  kind 'playlist'  the language's on-demand episodes played back to back (no Icecast mount, no encoder)
 *
 * Rules: a playlist station is listed only while the language is enabled AND at least one playable episode exists (completed, audio
 * present, generated today or yesterday UTC) any
 * error degrades to the English live station only. Nothing here generates anything.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getLanguageSpec, LAUNCH_TOPICS } from './registry';
import { languageControls, type LanguageControls } from './controls';
import { NATIVE_PIPER_SPECS, readExtraBatchConfig } from './native-piper';

export interface Station {
  code: string;
  /** English name of the language. */
  name: string;
  nativeName: string;
  kind: 'live' | 'playlist';
  /** live only: the Icecast mount. */
  streamUrl?: string;
  /** live only: the radio's now-playing JSON. */
  statusUrl?: string;
  /** playlist only: relative API path of the episode list (GET, same host as the config API). */
  playlistUrl?: string;
  enabled: boolean;
  dir: 'ltr' | 'rtl';
}

export interface PlaylistItem {
  episodeId: string;
  topicId: string;
  title: string;
  audioUrl: string;
  durationSeconds: number | null;
  date: string;
}

export interface StationDeps {
  controls?: LanguageControls;
  /** Number of playable episodes (today or yesterday UTC) per language. Throws when the database cannot be read. */
  countPlayable?: (languages: string[]) => Promise<Record<string, number>>;
  /** Playable episodes for one language, the newest one per topic, in the station's order (STATION_ORDER). */
  listPlayable?: (language: string) => Promise<PlaylistItem[]>;
  /** Languages the daily extra batch makes (es, pt, de on Piper); default: BATCH_EXTRA_LANGUAGES. They are stations without a database flag. */
  extraLanguages?: string[];
  radioBase?: string;
  now?: () => Date;
  log?: (m: string) => void;
}

/** Test seam: dependencies merged over the defaults for every call (empty in production). */
export const stationOverrides: Partial<StationDeps> = {};

const dayStr = (d: Date) => d.toISOString().slice(0, 10);
const LAUNCH_IDS = LAUNCH_TOPICS.map((t) => t.id);

/**
 * What a listener of these stations hears, in order. Two problems this fixes: the playlist held only the twelve launch topics, so the
 * shows made FOR the market (Nachrichten Deutschland, Noticias do Brasil, La Liga) were never on its station; and it was ordered by the
 * time an episode was made, so the station opened with whatever was made last ("simulate this", a recap of Reddit threads), not with the news.
 * Topics of the station that are not named here follow in their old order. Spanish opens with the general news, not the Latin America
 * show: the app has one Spanish station for Spain and Latin America. Left out on
 * purpose: musica-urbana, whose only working music feeds are general English Billboard charts and a rock magazine.
 */
export const STATION_ORDER: Readonly<Record<string, readonly string[]>> = {
  es: ['daily-news', 'noticias-latinoamerica', 'futbol-mundial', 'tech-espanol', 'economia-mercados', 'politica-espana', 'liga-espanola', 'entretenimiento-es',
    'science-discoveries', 'health-wellness', 'space-nasa', 'ai-ml', 'markets-finance', 'tech-news', 'world-update', 'gaming', 'eli5', 'simulate-this'],
  pt: ['noticias-brasil', 'daily-news', 'futbol-mundial', 'tech-news', 'markets-finance', 'science-discoveries', 'health-wellness', 'space-nasa', 'ai-ml', 'world-update', 'gaming', 'eli5', 'simulate-this'],
  de: ['nachrichten-deutschland', 'daily-news', 'world-update', 'tech-news', 'markets-finance', 'science-discoveries', 'health-wellness', 'space-nasa', 'ai-ml', 'gaming', 'eli5', 'simulate-this'],
};

const ownOrder = (language: string): readonly string[] => (Object.prototype.hasOwnProperty.call(STATION_ORDER, language) ? STATION_ORDER[language] : []);

/** The topics a station of this language may play: the launch topics plus the ones named in its order. */
export function stationTopicIds(language: string): string[] {
  return [...new Set([...LAUNCH_IDS, ...ownOrder(language)])];
}

/** Puts a playlist in the station's order. Stable: unnamed topics, and languages without an order, keep the order they came in. */
export function orderPlaylist(language: string, items: readonly PlaylistItem[]): PlaylistItem[] {
  const order = ownOrder(language);
  const rank = (i: PlaylistItem) => { const r = order.indexOf(i.topicId); return r < 0 ? order.length : r; };
  return [...items].sort((a, b) => rank(a) - rank(b));
}

let db: SupabaseClient | null | undefined;
function client(): SupabaseClient | null {
  if (db === undefined) db = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY) : null;
  return db;
}

async function queryPlayable(languages: string[], now: Date): Promise<Array<Record<string, unknown>>> {
  const c = client();
  if (!c) throw new Error('database not configured');
  const since = dayStr(new Date(now.getTime() - 86_400_000));
  const { data, error } = await c.from('topic_episodes')
    .select('id, topic_id, language, title, audio_url, duration_seconds, date, generated_at')
    .eq('status', 'completed').not('audio_url', 'is', null).in('language', languages).in('topic_id', [...new Set(languages.flatMap(stationTopicIds))]).gte('date', since)
    .order('date', { ascending: false }).order('generated_at', { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<Record<string, unknown>>;
}

const defaultCount = async (languages: string[], now = new Date()): Promise<Record<string, number>> => {
  const out: Record<string, number> = {};
  for (const r of await queryPlayable(languages, now)) { const l = String(r.language); out[l] = (out[l] ?? 0) + 1; }
  return out;
};

const defaultList = async (language: string, now = new Date()): Promise<PlaylistItem[]> => {
  const seen = new Set<string>();
  const items: PlaylistItem[] = [];
  for (const r of await queryPlayable([language], now)) {
    const topicId = String(r.topic_id);
    if (seen.has(topicId)) continue; // newest per topic
    seen.add(topicId);
    items.push({ episodeId: String(r.id), topicId, title: String(r.title ?? ''), audioUrl: String(r.audio_url), durationSeconds: typeof r.duration_seconds === 'number' ? r.duration_seconds : null, date: String(r.date) });
  }
  return orderPlaylist(language, items);
};

export function englishStation(radioBase: string): Station {
  const base = radioBase.replace(/\/+$/, '');
  return { code: 'en', name: 'English', nativeName: 'English', kind: 'live', streamUrl: `${base}/stream`, statusUrl: `${base}/api/status`, enabled: true, dir: 'ltr' };
}

/** The native Piper languages the daily batch is configured to make (kill switch off): they are playlist stations too. */
function extraSpecs(deps: StationDeps) {
  const cfg = readExtraBatchConfig();
  const codes = deps.extraLanguages ?? cfg.languages;
  return codes.map((c) => NATIVE_PIPER_SPECS[c]).filter((s): s is NonNullable<typeof s> => !!s);
}

export async function buildStations(given: StationDeps = {}): Promise<Station[]> {
  const deps = { ...stationOverrides, ...given };
  const radioBase = deps.radioBase ?? process.env.RADIO_STREAM_BASE_URL ?? 'https://radio.audexa.app';
  const en = englishStation(radioBase);
  try {
    const controls = deps.controls ?? languageControls;
    const enabled: Array<{ code: string; name: string; nativeName: string; dir: 'ltr' | 'rtl' }> = [];
    // the database flags only matter for the registry languages: an unreadable flag store must not hide the es/pt/de playlists
    try { enabled.push(...(await controls.publicList())); } catch (e) { if (extraSpecs(deps).length === 0) throw e; }
    for (const spec of extraSpecs(deps)) if (!enabled.some((l) => l.code === spec.code)) enabled.push({ code: spec.code, name: spec.name, nativeName: spec.nativeName, dir: spec.dir });
    if (enabled.length === 0) return [en];
    const counts = await (deps.countPlayable ?? ((l: string[]) => defaultCount(l, deps.now?.())))(enabled.map((l) => l.code));
    const stations: Station[] = [en];
    for (const l of enabled) {
      if ((counts[l.code] ?? 0) <= 0) continue; // never a station without audio
      stations.push({ code: l.code, name: l.name, nativeName: l.nativeName, kind: 'playlist', playlistUrl: `/api/config/stations/${l.code}/playlist`, enabled: true, dir: l.dir });
    }
    return stations;
  } catch (e) {
    (deps.log ?? ((m: string) => console.warn(m)))(`[stations] degraded to English only: ${e instanceof Error ? e.message : 'error'}`);
    return [en];
  }
}

/** The playlist of one language: null when the language is not an enabled, non-hidden station language. Throws when unreadable. */
export async function buildPlaylist(code: string, given: StationDeps = {}): Promise<PlaylistItem[] | null> {
  const deps = { ...stationOverrides, ...given };
  const list = deps.listPlayable ?? ((l: string) => defaultList(l, deps.now?.()));
  const native = extraSpecs(deps).find((s) => s.code === code);
  if (native) return list(native.code);
  const spec = getLanguageSpec(code);
  if (!spec) return null;
  const controls = deps.controls ?? languageControls;
  if (!(await controls.isEnabled(spec.code))) return null;
  return list(spec.code);
}
