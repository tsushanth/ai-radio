/**
 * Configuration of the non-English radio playlists: everything is an environment variable (fly.toml [env]), so turning a language on,
 * changing a cap or stopping all spend is a config change and a restart, never a code change. Defaults are OFF.
 *
 *   RADIO_NONEN_LANGS            ""            enabled radio languages, comma list, in fill (priority) order. Empty = nothing is generated.
 *   RADIO_NONEN                  (unset)       kill switch: unset/empty or on|1|true|yes = running; ANY other value (off, 0, false, a typo) stops generation
 *   RADIO_NONEN_DAILY_USD        2             booked-cost ceiling per UTC day for ALL non-English radio. Can only be LOWERED:
 *                                              values above HARD_CEILING_USD (2, the owner's approval of 2026-11-28) are clamped to it.
 *   RADIO_NONEN_LANG_USD         0.5           default per-language ceiling per UTC day
 *   RADIO_NONEN_LANG_CAPS_USD    ""            per-language overrides, "es=0.6,pt=0.4"
 *   RADIO_NONEN_LANG_EPISODES    12            episodes per language per UTC day (one per launch topic)
 *   RADIO_NONEN_TOPICS           (all 12)      comma list of launch topic ids to fill, in order
 *   RADIO_NONEN_PLAYLIST_MIN     8             a station is listed only with at least this many playable episodes (radio languages)
 *   RADIO_EDGE_TTS               (unset)       on|1|true|yes allows Edge TTS (unofficial, free). OFF by default; pilots bn ur fil sw cannot speak without it
 *   RADIO_NONEN_TTS_USD_CPU      4             booked USD per million characters, ReadAloud live (CPU) tier. Overrides can only RAISE it (floor = list price)
 *   RADIO_NONEN_TTS_USD_STUDIO   10            booked USD per million characters, ReadAloud studio tier
 *   RADIO_NONEN_EST_LLM_USD      0.01          worst-case script cost held back per episode (floor 0.01)
 *   RADIO_NONEN_VOICES           ""            JSON {"es":["aria","kai"]} voice overrides (host 1, host 2) for the ReadAloud API
 *   RADIO_READALOUD_API_KEY      (secret)      the DEDICATED ReadAloud API key of the radio. Not READALOUD_API_KEY (that is the podcast key):
 *                                              separate keys keep the vendor-side spend of the two apart. Missing = fail closed.
 *   RADIO_ALERT_FRACTION         0.8           share of the ceiling at which the warning alert goes out
 */
import { RADIO_EVIDENCE_ORDER, isRadioLanguage } from './languages';
import { LAUNCH_TOPICS } from '../languages/registry';

/** The owner's approval (2026-11-28): at most USD 2 a day booked across all non-English radio. The environment cannot raise it. */
export const HARD_CEILING_USD = 2;
export const USD_MICRO = 1_000_000;
export const toMicro = (usd: number): number => Math.round(usd * USD_MICRO);
export const fromMicro = (micro: number): number => micro / USD_MICRO;

export interface RadioConfig {
  /** Enabled languages, in priority order, deduplicated, only those the language table knows. */
  langs: string[];
  /** Entries of RADIO_NONEN_LANGS that were ignored (unknown code), for the status output. */
  ignored: string[];
  killSwitch: boolean;
  dailyUsd: number;
  langUsd: Record<string, number>;
  defaultLangUsd: number;
  langEpisodes: number;
  topics: string[];
  playlistMin: number;
  edgeEnabled: boolean;
  ttsUsdPerMChars: { cpu: number; studio: number; edge: number };
  estLlmUsd: number;
  voices: Record<string, [string, string]>;
  alertFraction: number;
}

/** List prices the booking can never go below: an override only RAISES a price (a 0 would book a full episode at nothing and hold nothing). */
export const LIST_PRICE = { ttsUsdPerMCharsCpu: 4, ttsUsdPerMCharsStudio: 10, estLlmUsd: 0.01 } as const;

/** Values of an on/off switch that mean ON. */
const ON = new Set(['on', '1', 'true', 'yes']);
const isOn = (v: string | undefined): boolean => ON.has((v ?? '').trim().toLowerCase());

const num = (v: string | undefined, dflt: number): number => {
  const n = Number((v ?? '').trim());
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : dflt;
};

const list = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

function parseCaps(v: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (v ?? '').split(',')) {
    const [k, val] = part.split('=').map((s) => s.trim());
    const n = Number(val);
    if (k && Number.isFinite(n) && n >= 0) out[k.toLowerCase()] = n;
  }
  return out;
}

function parseVoices(v: string | undefined): Record<string, [string, string]> {
  if (!v || !v.trim()) return {};
  try {
    const o = JSON.parse(v) as Record<string, unknown>;
    const out: Record<string, [string, string]> = {};
    for (const [k, val] of Object.entries(o)) {
      if (Array.isArray(val) && val.length === 2 && val.every((x) => typeof x === 'string' && /^[a-z0-9:_-]{1,40}$/.test(x))) out[k.toLowerCase()] = [val[0], val[1]];
    }
    return out;
  } catch { return {}; }
}

export function readRadioConfig(env: NodeJS.ProcessEnv = process.env): RadioConfig {
  const requested = list(env.RADIO_NONEN_LANGS);
  const langs: string[] = []; const ignored: string[] = [];
  for (const c of requested) {
    if (!isRadioLanguage(c)) { ignored.push(c); continue; }
    if (!langs.includes(c)) langs.push(c);
  }
  const launch = LAUNCH_TOPICS.map((t) => t.id);
  const topics = list(env.RADIO_NONEN_TOPICS).filter((t) => launch.includes(t));
  return {
    langs,
    ignored,
    // Fail closed: any value other than empty / unset or an explicit ON value (off, 0, false, no, a typo...) stops generation.
    killSwitch: (env.RADIO_NONEN ?? '').trim() !== '' && !isOn(env.RADIO_NONEN),
    dailyUsd: Math.min(HARD_CEILING_USD, num(env.RADIO_NONEN_DAILY_USD, HARD_CEILING_USD)),
    langUsd: parseCaps(env.RADIO_NONEN_LANG_CAPS_USD),
    defaultLangUsd: num(env.RADIO_NONEN_LANG_USD, 0.5),
    langEpisodes: Math.floor(num(env.RADIO_NONEN_LANG_EPISODES, 12)),
    topics: topics.length ? topics : launch,
    playlistMin: Math.floor(num(env.RADIO_NONEN_PLAYLIST_MIN, 8)),
    edgeEnabled: isOn(env.RADIO_EDGE_TTS),
    ttsUsdPerMChars: {
      cpu: Math.max(LIST_PRICE.ttsUsdPerMCharsCpu, num(env.RADIO_NONEN_TTS_USD_CPU, LIST_PRICE.ttsUsdPerMCharsCpu)),
      studio: Math.max(LIST_PRICE.ttsUsdPerMCharsStudio, num(env.RADIO_NONEN_TTS_USD_STUDIO, LIST_PRICE.ttsUsdPerMCharsStudio)),
      edge: 0,
    },
    estLlmUsd: Math.max(LIST_PRICE.estLlmUsd, num(env.RADIO_NONEN_EST_LLM_USD, LIST_PRICE.estLlmUsd)),
    voices: parseVoices(env.RADIO_NONEN_VOICES),
    alertFraction: Math.min(1, Math.max(0.1, num(env.RADIO_ALERT_FRACTION, 0.8))),
  };
}

/** Per-language ceiling in USD: the override, else the default, never above the global ceiling. */
export function langCapUsd(cfg: RadioConfig, lang: string): number {
  return Math.min(cfg.dailyUsd, cfg.langUsd[lang] ?? cfg.defaultLangUsd);
}

/** Order the enabled languages by the approved evidence order (the env order wins when it lists a language the order does not know). */
export function priorityOrder(langs: string[]): string[] {
  const rank = (l: string) => { const i = RADIO_EVIDENCE_ORDER.indexOf(l); return i < 0 ? 999 : i; };
  return [...langs].sort((a, b) => rank(a) - rank(b));
}

/**
 * Languages the stations code lists as radio playlists (with the playlist minimum). The kill switch stops GENERATION only: episodes
 * that already exist keep playing, exactly like the podcast languages' pause.
 */
export const radioEnabledLanguages = (env: NodeJS.ProcessEnv = process.env): string[] => readRadioConfig(env).langs;

export const READALOUD_RADIO_KEY_ENV = 'RADIO_READALOUD_API_KEY';
