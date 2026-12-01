/**
 * Safety deny-list for generated radio scripts: strong profanity and slurs only, per language. A script that contains one of these
 * words (whole word, case ignored, accents and tone marks kept; substring for Japanese, which has no spaces) is rejected and never aired.
 *
 * Why so short: scripts are paraphrased news written by a model, so profanity almost never appears; the list is a backstop against a
 * source headline or a model slip, not a moderation system. It is NOT exhaustive and it is not a substitute for the source allow-list
 * (public broadcasters and wire services, see services/languages/sources.ts) or the neutral-wording rule in the prompt. Extend it in
 * place when a miss is found; entries are written as the words appear in text. Words that are also ordinary words (Indonesian "anjing" =
 * dog, Spanish "zorra" = fox, Italian "troia" = a city, Portuguese "porra") are deliberately NOT listed: a false positive rejects a good episode.
 */

/**
 * Lower-cased text with punctuation removed and every accent / tone mark KEPT. The comparison used for the language-ID gate strips accents,
 * which is wrong here: in Vietnamese, Hindi or Turkish a mark changes the word (stripped, the common Vietnamese "các" would equal a slur).
 */
const normalizeKeep = (t: string): string => t.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();

const RAW: Record<string, string[]> = {
  es: ['puta', 'puto', 'mierda', 'joder', 'coño', 'cabrón', 'pendejo', 'gilipollas', 'hijo de puta', 'maricón', 'verga', 'culero', 'chingada',],
  pt: ['puta', 'merda', 'caralho', 'foder', 'foda-se', 'buceta', 'viado', 'cuzão', 'filho da puta', 'arrombado'],
  de: ['scheiße', 'scheisse', 'arschloch', 'fotze', 'wichser', 'hurensohn', 'schlampe', 'ficken', 'neger', 'spast'],
  fr: ['merde', 'putain', 'connard', 'connasse', 'salope', 'enculé', 'pute', 'nique ta mère', 'pédé', 'nègre'],
  it: ['cazzo', 'merda', 'stronzo', 'puttana', 'vaffanculo', 'minchia', 'frocio'],
  ru: ['хуй', 'пизда', 'блядь', 'сука', 'ебать', 'мудак', 'пидор', 'залупа', 'говно', 'нахуй'],
  id: ['bangsat', 'kontol', 'memek', 'jancok', 'bajingan', 'goblok', 'ngentot', 'pantek'],
  tr: ['siktir', 'orospu', 'piç', 'amk', 'yarrak', 'ibne', 'kahpe', 'pezevenk', 'amına'],
  hi: ['चूतिया', 'मादरचोद', 'भोसड़ी', 'बहनचोद', 'रंडी', 'हरामी', 'गांडू', 'लौड़ा'],
  ja: ['死ね', 'きちがい', 'ちんこ', 'まんこ', 'くたばれ', 'クソ野郎'],
  ar: ['كس', 'كسمك', 'ابن الكلب', 'شرموطة', 'عرص', 'قحبة', 'منيوك'],
  vi: ['địt', 'đụ', 'lồn', 'cặc', 'đéo', 'mẹ kiếp'],
  bn: ['মাগি', 'চোদ', 'খানকি', 'হারামজাদা', 'বাল'],
  ur: ['بھوسڑی', 'چوتیا', 'حرامی', 'رنڈی', 'گانڈ', 'لنڈ'],
  fil: ['putang ina', 'puta', 'gago', 'tangina', 'tarantado', 'ulol', 'pakyu'],
  sw: ['kuma', 'malaya', 'msenge', 'shenzi'],
};

/** Languages written without spaces: match by substring. */
const SPACELESS = new Set(['ja']);

const NORMALIZED: Record<string, string[]> = Object.fromEntries(
  Object.entries(RAW).map(([l, words]) => [l, words.map((w) => (SPACELESS.has(l) ? w : normalizeKeep(w))).filter(Boolean)]),
);

export const denylistedLanguages = (): string[] => Object.keys(RAW);

/** The deny-listed entries found in `text` (at most 5), for the language. Languages without a list return no hits (the check reports it). */
export function denylistHits(text: string, lang: string): string[] {
  const words = NORMALIZED[lang];
  if (!words) return [];
  const hits: string[] = [];
  if (SPACELESS.has(lang)) {
    for (const w of words) if (text.includes(w)) hits.push(w);
  } else {
    const padded = ` ${normalizeKeep(text)} `;
    for (const w of words) if (padded.includes(` ${w} `)) hits.push(w);
  }
  return hits.slice(0, 5);
}
