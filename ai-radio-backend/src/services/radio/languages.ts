/**
 * Language table for the non-English radio playlists (docs/RADIO_NONENGLISH.md).
 *
 * One table answers, per radio language: how the script is written (the LanguageSpec the script prompt already uses), which speech
 * engine and price tier speaks it, which language-ID codes count as "this language", which Unicode script its letters must be in, and
 * how fast a sane voice speaks it. The 25 podcast languages in services/languages/registry.ts are reused as they are; the languages
 * that registry does not hold are added here (the five Piper languages es pt de fr it keep their own on-demand path and are NOT added
 * to that registry, because adding them there would switch their existing on-demand episodes to the flag-gated pipeline).
 *
 * Enabling a language is configuration (RADIO_NONEN_LANGS, see config.ts), never code. A language that is not in this table cannot be
 * enabled, whatever the environment says.
 */
import { getLanguageSpec, type LanguageSpec } from '../languages/registry';

/** A LanguageSpec whose code is any radio language (the registry type only knows the 25 podcast codes). */
export type RadioSpec = Omit<LanguageSpec, 'code' | 'wave'> & { code: string; wave: 1 | 2 | 3 };

export type SpeechEngine = 'readaloud' | 'edge';
/** Price tier for the booked cost: cpu = the live tier, studio = the GPU studio voices, edge = free (unofficial endpoint). */
export type SpeechTier = 'cpu' | 'studio' | 'edge';

export interface RadioAttrs {
  /** Engine used first. Edge as the PRIMARY engine is only ever set for languages with no CPU voice (the pilots bn ur fil sw). */
  engine: SpeechEngine;
  tier: SpeechTier;
  /** May Edge TTS stand in when the ReadAloud API is unavailable? Needs RADIO_EDGE_TTS=on as well (default OFF). */
  edgeFallback: boolean;
  /** Edge voice ids [host1 female, host2 male]. Unverified names are re-checked by `radio-playlists.js feeds` before use. */
  edgeVoices?: [string, string];
  /** franc (ISO 639-3) codes that count as this language. */
  idCodes: string[];
  /** Unicode property regex (u flag) the language's letters must belong to. */
  letters: RegExp;
  /** Spoken characters per second (spaces excluded): the whole-episode band a sane voice stays inside. */
  paceBand: [number, number];
  /** Politics, religion and conflict are sensitive in the language's main markets: stricter wording rule and extra blocklist. */
  sensitive: boolean;
  /** Which group the language belongs to, for the docs and the status output. */
  group: 'piper5' | 'podcast' | 'pilot';
}

export interface RadioLanguage { spec: RadioSpec; radio: RadioAttrs }

const LATIN = /\p{Script=Latin}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const ARABIC = /\p{Script=Arabic}/u;
const BENGALI = /\p{Script=Bengali}/u;
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

const DEFAULT_PACE: [number, number] = [8, 24];

/** Languages this table adds to the registry. Google News edition '' = no usable edition: native topics then need publisher feeds. */
const EXTRA_SPECS: RadioSpec[] = [
  { code: 'es', name: 'Spanish', nativeName: 'Español', wave: 1, edition: 'hl=es-419&gl=MX&ceid=MX:es-419', dateLocale: 'es-ES', ttsNormalize: null, transliterate: false, sentenceCap: 170, hosts: ['Lucía', 'Mateo'], maxTokens: 3500, preferLargeModel: false, flag: null, dir: 'ltr', uiTag: 'es' },
  { code: 'pt', name: 'Portuguese (Brazil)', nativeName: 'Português', wave: 1, edition: 'hl=pt-BR&gl=BR&ceid=BR:pt-419', dateLocale: 'pt-BR', ttsNormalize: null, transliterate: false, sentenceCap: 170, hosts: ['Camila', 'Rafael'], maxTokens: 3500, preferLargeModel: false, flag: '🇧🇷', dir: 'ltr', uiTag: 'pt' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', wave: 1, edition: 'hl=de&gl=DE&ceid=DE:de', dateLocale: 'de-DE', ttsNormalize: null, transliterate: false, sentenceCap: 170, hosts: ['Lena', 'Jonas'], maxTokens: 4000, preferLargeModel: false, flag: '🇩🇪', dir: 'ltr', uiTag: 'de' },
  { code: 'fr', name: 'French', nativeName: 'Français', wave: 1, edition: 'hl=fr&gl=FR&ceid=FR:fr', dateLocale: 'fr-FR', ttsNormalize: null, transliterate: false, sentenceCap: 170, hosts: ['Chloé', 'Hugo'], maxTokens: 3500, preferLargeModel: false, flag: '🇫🇷', dir: 'ltr', uiTag: 'fr' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', wave: 2, edition: 'hl=it&gl=IT&ceid=IT:it', dateLocale: 'it-IT', ttsNormalize: null, transliterate: false, sentenceCap: 170, hosts: ['Giulia', 'Marco'], maxTokens: 3500, preferLargeModel: false, flag: '🇮🇹', dir: 'ltr', uiTag: 'it' },
  // Pilots (no CPU voice): Edge TTS only, behind RADIO_EDGE_TTS. Wave 3 = after demand shows.
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', wave: 3, edition: 'hl=bn&gl=BD&ceid=BD:bn', dateLocale: 'bn-BD', ttsNormalize: null, transliterate: true, sentenceCap: 140, hosts: ['তানিয়া', 'রাহুল'], maxTokens: 5000, preferLargeModel: true, flag: '🇧🇩', dir: 'ltr' },
  // Google News hl=ur answers mostly in English (checked 2026-11-28): publisher feeds only, so only the general news topics have native stories.
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', wave: 3, edition: '', dateLocale: 'ur-PK', ttsNormalize: null, transliterate: true, sentenceCap: 140, hosts: ['عائشہ', 'علی'], maxTokens: 5000, preferLargeModel: true, flag: '🇵🇰', dir: 'rtl' },
  // Google News hl=fil and hl=sw answer in English (checked 2026-11-28): no edition, native topics without a publisher feed are skipped, never retold.
  { code: 'fil', name: 'Filipino', nativeName: 'Filipino', wave: 3, edition: '', dateLocale: 'fil-PH', ttsNormalize: null, transliterate: false, sentenceCap: 170, hosts: ['Maya', 'Carlo'], maxTokens: 4000, preferLargeModel: true, flag: '🇵🇭', dir: 'ltr' },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', wave: 3, edition: '', dateLocale: 'sw-KE', ttsNormalize: null, transliterate: false, sentenceCap: 170, hosts: ['Amina', 'Juma'], maxTokens: 4000, preferLargeModel: true, flag: '🇰🇪', dir: 'ltr' },
];

const R = (a: Partial<RadioAttrs> & Pick<RadioAttrs, 'idCodes' | 'letters' | 'group'>): RadioAttrs => ({
  engine: 'readaloud', tier: 'cpu', edgeFallback: false, paceBand: DEFAULT_PACE, sensitive: false, ...a,
});

/**
 * Radio attributes per language. Evidence for the ORDER is in RADIO_EVIDENCE_ORDER below.
 *  - es pt de fr it ru id tr hi ja: CPU voices on the ReadAloud live tier, no Edge fallback (they have a CPU voice).
 *  - ar vi: the studio voices that the podcast registry already uses (booked at the studio rate, GPU), Edge allowed as a fallback.
 *  - bn ur fil sw: no CPU voice, Edge TTS is the primary engine (pilot only, flag RADIO_EDGE_TTS must be on).
 */
const ATTRS: Record<string, RadioAttrs> = {
  es: R({ idCodes: ['spa'], letters: LATIN, group: 'piper5' }),
  pt: R({ idCodes: ['por'], letters: LATIN, group: 'piper5' }),
  de: R({ idCodes: ['deu'], letters: LATIN, group: 'piper5' }),
  fr: R({ idCodes: ['fra'], letters: LATIN, group: 'piper5' }),
  it: R({ idCodes: ['ita'], letters: LATIN, group: 'piper5' }),
  ru: R({ idCodes: ['rus'], letters: CYRILLIC, group: 'podcast', sensitive: true }),
  id: R({ idCodes: ['ind', 'zlm'], letters: LATIN, group: 'podcast' }),
  tr: R({ idCodes: ['tur'], letters: LATIN, group: 'podcast', sensitive: true }),
  hi: R({ idCodes: ['hin', 'mar', 'nep', 'mai', 'bho'], letters: DEVANAGARI, group: 'podcast' }),
  // Japanese has no spaces and many characters carry a whole word: fewer characters per second than the default band assumes.
  ja: R({ idCodes: ['jpn'], letters: JAPANESE, group: 'podcast', paceBand: [4.5, 22] }),
  ar: R({ tier: 'studio', edgeFallback: true, edgeVoices: ['ar-SA-ZariyahNeural', 'ar-SA-HamedNeural'], idCodes: ['arb'], letters: ARABIC, group: 'podcast', sensitive: true, paceBand: [7, 24] }),
  vi: R({ tier: 'studio', edgeFallback: true, edgeVoices: ['vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural'], idCodes: ['vie'], letters: LATIN, group: 'podcast' }),
  bn: R({ engine: 'edge', tier: 'edge', edgeVoices: ['bn-BD-NabanitaNeural', 'bn-BD-PradeepNeural'], idCodes: ['ben'], letters: BENGALI, group: 'pilot', sensitive: true }),
  ur: R({ engine: 'edge', tier: 'edge', edgeVoices: ['ur-PK-UzmaNeural', 'ur-PK-AsadNeural'], idCodes: ['urd'], letters: ARABIC, group: 'pilot', sensitive: true }),
  fil: R({ engine: 'edge', tier: 'edge', edgeVoices: ['fil-PH-BlessicaNeural', 'fil-PH-AngeloNeural'], idCodes: ['tgl'], letters: LATIN, group: 'pilot' }),
  sw: R({ engine: 'edge', tier: 'edge', edgeVoices: ['sw-KE-ZuriNeural', 'sw-KE-RafikiNeural'], idCodes: ['swh'], letters: LATIN, group: 'pilot' }),
};

/**
 * The order the owner approved on 2026-11-28 (Audexa's own evidence: language switches in 60 days, on-demand requests, ask_episodes):
 * Spanish, Portuguese, German, French first; then Russian, Indonesian, Turkish, Hindi, Italian, Japanese; Arabic and Vietnamese later;
 * Bengali, Urdu, Filipino, Swahili only as Edge pilots after demand shows. It is the default fill order and the order in which a
 * shared daily budget is spent (earlier languages are served first when the day's ceiling bites).
 */
export const RADIO_EVIDENCE_ORDER: readonly string[] = ['es', 'pt', 'de', 'fr', 'ru', 'id', 'tr', 'hi', 'it', 'ja', 'ar', 'vi', 'bn', 'ur', 'fil', 'sw'];

const EXTRA = new Map(EXTRA_SPECS.map((s) => [s.code, s]));

export function getRadioLanguage(code: string): RadioLanguage | undefined {
  const c = (code ?? '').toLowerCase();
  const radio = ATTRS[c];
  if (!radio) return undefined;
  const reg = getLanguageSpec(c);
  const spec: RadioSpec | undefined = reg ? { ...reg } : EXTRA.get(c);
  return spec ? { spec, radio } : undefined;
}

export const isRadioLanguage = (code: string): boolean => !!getRadioLanguage(code);
export const radioLanguageCodes = (): string[] => RADIO_EVIDENCE_ORDER.filter(isRadioLanguage);

/** The shared script/speech helpers are typed for the registry's code union; every field they read exists on a RadioSpec. */
export const asLanguageSpec = (s: RadioSpec): LanguageSpec => s as unknown as LanguageSpec;

/** Unknown languages fail loudly: there is no "close enough" voice or prompt for a language the table does not hold. */
export function requireRadioLanguage(code: string): RadioLanguage {
  const l = getRadioLanguage(code);
  if (!l) throw new Error(`No radio language "${code}"`);
  return l;
}
