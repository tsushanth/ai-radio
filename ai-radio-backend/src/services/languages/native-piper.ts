/**
 * Spanish, Portuguese and German on the Piper voices: native-quality scripts and the settings of the daily extra-language batch.
 *
 * These three are NOT in the 25-language registry (registry.ts): that table is for languages spoken by the ReadAloud API behind database
 * flags. Here the speech stays on the shared Piper app (tts/piper-languages.ts, ~free) and only the script gets the native treatment
 * the additional languages already have: sources in the listener's language (publisher feeds, Google News edition), a prompt that
 * writes as a native radio host (host names, spoken register, no word-for-word translation), then the usual Piper path.
 *
 * Everything that can cost money is configured by environment variables read per call (no code change, no deploy of data):
 *
 *   BATCH_EXTRA_LANGUAGES            languages the daily batch makes besides English. Unset or "off" = none (safe default); fly.toml sets es,pt,de
 *   BATCH_EXTRA_KILL                 any value except unset / 0 / false / off / no stops the extra phase at once (the English batch is untouched)
 *   BATCH_EXTRA_DAILY_CAP_USD        hard daily cap in dollars for ALL extra-language generation (batch and on demand), default 15
 *   BATCH_EXTRA_MAX_EPISODES         hard daily cap in episodes, default 150
 *   BATCH_EXTRA_MAX_FAILURES         the batch stops its extra phase after this many failed episodes in one run, default 8
 *   BATCH_EXTRA_INFRA_USD_PER_EPISODE estimated non-model cost of one episode (Piper compute, storage, egress), default 0.004
 *   NATIVE_SCRIPTS                   "off" returns es/pt/de to the earlier prompt (English sources, generic instruction)
 */
import type { LanguageSpecBase } from './registry';
import { onDemandLanguages } from '../tts/piper-languages';

/** Languages the extra batch may ever produce: the ones with a native spec here AND a Piper voice pair. */
export const NATIVE_PIPER_SPECS: Readonly<Record<string, LanguageSpecBase>> = {
  es: {
    code: 'es', name: 'Spanish', nativeName: 'Español', wave: 1,
    // Latin American Spanish edition: the widest audience; Spain-only topics (politica-espana, liga-espanola) have their own sources.
    edition: 'hl=es-419&gl=US&ceid=US:es-419', dateLocale: 'es-ES',
    // Piper reads digits in its own language (espeak-ng); the prompt still asks for words, the digit guard is not applied.
    ttsNormalize: 'numbers', transliterate: false, sentenceCap: 170, hosts: ['Lucía', 'Carlos'], maxTokens: 4000, preferLargeModel: false,
    flag: '🇪🇸', dir: 'ltr', uiTag: 'es',
  },
  pt: {
    code: 'pt', name: 'Brazilian Portuguese', nativeName: 'Português', wave: 1,
    edition: 'hl=pt-BR&gl=BR&ceid=BR:pt-419', dateLocale: 'pt-BR',
    // Both Portuguese voices in the Piper catalog are male (piper-languages.ts), so the hosts are two men.
    ttsNormalize: 'numbers', transliterate: false, sentenceCap: 170, hosts: ['Rafael', 'Thiago'], hostGenders: ['man', 'man'], maxTokens: 4000, preferLargeModel: false,
    flag: '🇧🇷', dir: 'ltr', uiTag: 'pt',
  },
  de: {
    code: 'de', name: 'German', nativeName: 'Deutsch', wave: 1,
    edition: 'hl=de&gl=DE&ceid=DE:de', dateLocale: 'de-DE',
    ttsNormalize: 'numbers', transliterate: false, sentenceCap: 170, hosts: ['Anna', 'Jonas'], maxTokens: 4000, preferLargeModel: false,
    flag: '🇩🇪', dir: 'ltr', uiTag: 'de',
  },
};

const OFF = new Set(['', '0', 'false', 'off', 'no']);
const isOn = (v: string | undefined): boolean => !OFF.has((v ?? '').trim().toLowerCase());

export function nativeScriptsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NATIVE_SCRIPTS ?? '').trim().toLowerCase() !== 'off';
}

/** The native spec for a language, or undefined for every other language (English, fr, it, the 25 registry languages). */
export function nativePiperSpec(language: string, env: NodeJS.ProcessEnv = process.env): LanguageSpecBase | undefined {
  if (!nativeScriptsEnabled(env)) return undefined;
  const spec = NATIVE_PIPER_SPECS[(language ?? '').toLowerCase()];
  return spec && onDemandLanguages(env).includes(spec.code) ? spec : undefined;
}

export interface ExtraBatchConfig {
  /** Languages to make besides English, after the kill switch and the Piper voice check. Empty when off. */
  languages: string[];
  killed: boolean;
  dailyCapUsd: number;
  maxEpisodes: number;
  maxFailures: number;
  infraUsdPerEpisode: number;
}

const numEnv = (v: string | undefined, dflt: number, min = 0): number => {
  const n = Number((v ?? '').trim());
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) && n >= min ? n : dflt;
};

export function readExtraBatchConfig(env: NodeJS.ProcessEnv = process.env): ExtraBatchConfig {
  const raw = (env.BATCH_EXTRA_LANGUAGES ?? '').trim().toLowerCase();
  const wanted = OFF.has(raw) ? [] : raw.split(',').map((s) => s.trim()).filter(Boolean);
  const killed = isOn(env.BATCH_EXTRA_KILL);
  const speakable = new Set(onDemandLanguages(env));
  // order of the env list is kept (it is also the order languages are made in for each topic)
  const languages = killed ? [] : [...new Set(wanted)].filter((l) => l !== 'en' && l in NATIVE_PIPER_SPECS && speakable.has(l));
  return {
    languages,
    killed,
    dailyCapUsd: numEnv(env.BATCH_EXTRA_DAILY_CAP_USD, 15),
    maxEpisodes: Math.floor(numEnv(env.BATCH_EXTRA_MAX_EPISODES, 150)),
    maxFailures: Math.max(1, Math.floor(numEnv(env.BATCH_EXTRA_MAX_FAILURES, 8, 1))),
    infraUsdPerEpisode: numEnv(env.BATCH_EXTRA_INFRA_USD_PER_EPISODE, 0.004),
  };
}

/**
 * Which extra languages one topic gets. A universal topic ('all') gets every configured language. A topic that lists languages gets only
 * the configured ones it lists (noticias-latinoamerica ['es'] is made in Spanish, futbol-mundial ['es','pt'] in both, anime-manga ['ja','en']
 * in none). A topic that lists only English gets none.
 */
export function extraLanguagesForTopic(topicLanguages: readonly string[] | undefined, extra: readonly string[]): string[] {
  if (!topicLanguages || topicLanguages.length === 0) return [...extra];
  if (topicLanguages.includes('all')) return [...extra];
  return extra.filter((l) => topicLanguages.includes(l));
}

const CATEGORY_PRIORITY = ['news', 'technology', 'science', 'business', 'lifestyle', 'entertainment', 'sports'];
/** The twelve launch topics first (they are the ones the app offers in every language), then by category, then by id: a stable order. */
const LAUNCH_ORDER = ['world-update', 'daily-news', 'tech-news', 'science-discoveries', 'space-nasa', 'health-wellness', 'markets-finance', 'sports-roundup', 'gaming', 'ai-ml', 'eli5', 'simulate-this'];

/** Top topics first, so a cap or a failure stop cuts the least important episodes. */
export function prioritizeTopics<T extends { id: string; category?: string }>(topics: readonly T[]): T[] {
  const rank = (t: T) => {
    const l = LAUNCH_ORDER.indexOf(t.id);
    if (l >= 0) return [0, l, 0] as const;
    const c = CATEGORY_PRIORITY.indexOf(t.category ?? '');
    return [1, c < 0 ? CATEGORY_PRIORITY.length : c, 0] as const;
  };
  return [...topics].sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || a.id.localeCompare(b.id);
  });
}
