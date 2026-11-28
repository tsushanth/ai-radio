/**
 * Publish gates for the non-English radio: automatic checks an episode must pass before it is saved as playable. Nobody listens.
 * All pure functions (no network, no model, no key): language ID on text, script hygiene, audio sanity (pace, silence, level, clipping).
 *
 *   checkSources   the stories of a native topic: fresh enough (the source reader already drops items older than 72 h), at least
 *                  MIN_NATIVE_STORIES whose text is identified as the language; stories identified as another language are dropped.
 *   checkScript    length, language ID per turn, letters in the language's script, no digits or symbols, no URL / handle / e-mail,
 *                  no English host names or station boilerplate, sentence length, unique-sentence ratio, no looping phrase, deny-list.
 *   checkAudio     duration and pace (whole episode and per line) inside the language's band, silence, loudness, clipping, lines that lost
 *                  their audio.
 *
 * The slower check (speech-to-text round trip, CER <= 0.30) is the ENABLE gate (scripts/language-gate.ts), run once per language before
 * it is switched on and sampled afterwards; it needs a transcription service, so it is not part of the per-episode path.
 *
 * Language ID is franc-min (trigram, MIT, offline). It is unreliable below about 40 letters, so shorter turns are not judged; a script
 * needs at least MIN_JUDGED_TURNS judged turns to pass.
 */
import { evaluateGate, repetitionCheck, normalizeForCompare } from '../languages/gate';
import { findDigitViolations } from '../languages/script';
import { readWavInfo } from '../audio/episode-audio';
import type { AggregatedStory } from '../../types/topics';
import type { AudioSegment } from '../../types/podcast';
import type { ScriptSegment } from '../../types/database';
import { asLanguageSpec, type RadioLanguage } from './languages';
import { denylistHits, denylistedLanguages } from './denylist';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const franc: { all(text: string, o?: { minLength?: number; only?: string[] }): Array<[string, number]> } = require('franc-min');

export interface CheckResult { ok: boolean; failures: string[]; metrics: Record<string, number | string> }
const result = (failures: string[], metrics: Record<string, number | string>): CheckResult => ({ ok: failures.length === 0, failures, metrics });

export const MIN_NATIVE_STORIES = 3;
export const MIN_JUDGED_TURNS = 3;
export const MIN_ID_LETTERS = 40;
export const LANGID_TURN_SHARE = 0.9;
export const SCRIPT_LETTER_SHARE = 0.9;
export const MIN_SCRIPT_CHARS = 1200;
export const UNIQUE_SENTENCE_RATIO = 0.9;

const letters = (t: string): number => (t.match(/\p{L}/gu) ?? []).length;

/** Top language (ISO 639-3) of a text, or null when it is too short to judge. */
export function detectLanguage(text: string): string | null {
  if (letters(text) < MIN_ID_LETTERS) return null;
  const r = franc.all(text, { minLength: 10 });
  const top = r[0]?.[0];
  return top && top !== 'und' ? top : null;
}

export interface SourceCheck extends CheckResult { stories: AggregatedStory[] }

/** Native-topic stories: keep those that are not identified as another language, and require enough that are identified as this one. */
export function checkSources(stories: readonly AggregatedStory[], rl: RadioLanguage): SourceCheck {
  const keep: AggregatedStory[] = []; let agree = 0; let reject = 0;
  for (const s of stories) {
    const top = detectLanguage(`${s.title}. ${s.summary ?? ''}`.trim()) ?? detectLanguage(s.title);
    if (top === null) { keep.push(s); continue; } // too short to judge: not counted as support
    if (rl.radio.idCodes.includes(top)) { keep.push(s); agree++; } else reject++;
  }
  const failures: string[] = [];
  if (agree < MIN_NATIVE_STORIES) failures.push(`only ${agree} stories identified as ${rl.spec.name} (need ${MIN_NATIVE_STORIES}); ${reject} identified as another language`);
  return { ...result(failures, { stories: stories.length, agree, reject }), stories: keep };
}

const URL_OR_HANDLE = /(https?:\/\/|www\.|\b[\w-]+\.(com|org|net|io|co|app)\b|@\w{2,}|#\w{2,}|\b[\w.+-]+@[\w-]+\.\w{2,}\b)/iu;
// Station boilerplate anywhere; the English host names only when they are ADDRESSED ("Alex, ..." at the start of a sentence or turn): a
// bare "Jordan" is the country, the river or a person in a world-news script.
const ENGLISH_HOSTS = /\b(audexa|ai radio)\b|(^|[.!?…。]\s*)(alex|jordan)\s*[,:]/imu;

/** Failures about the CONTENT of a script (deny-list, host names) rather than the health of the language: the circuit breaker ignores them. */
export const isContentFailure = (f: string): boolean => /^deny-listed words|^contains an English host/.test(f);

// CJK sentence marks end a sentence even without a following space (Japanese text has none)
const sentencesOf = (t: string): string[] => t.split(/(?<=[。！？])|(?<=[.!?…।؟۔])\s+|\n+/u).map((s) => s.trim()).filter((s) => s.length > 0);

export function checkScript(segments: ReadonlyArray<Pick<ScriptSegment, 'text' | 'speaker'>>, rl: RadioLanguage, targetMinutes = 4): CheckResult {
  const failures: string[] = [];
  const full = segments.map((s) => s.text).join('\n');
  const spoken = [...full.replace(/\s+/g, '')].length;
  const maxChars = Math.round(targetMinutes * 1600);
  if (spoken < MIN_SCRIPT_CHARS) failures.push(`script too short (${spoken} < ${MIN_SCRIPT_CHARS} spoken characters)`);
  if (spoken > maxChars) failures.push(`script too long (${spoken} > ${maxChars} spoken characters for ${targetMinutes} minutes)`);

  const digits = findDigitViolations(segments as ScriptSegment[], asLanguageSpec(rl.spec));
  if (digits.length) failures.push(`digits or symbols in ${digits.length} line(s): ${digits.slice(0, 3).map((d) => `line ${d.line}`).join(', ')}`);
  if (URL_OR_HANDLE.test(full)) failures.push('contains a URL, handle, hashtag or e-mail address');
  if (ENGLISH_HOSTS.test(full)) failures.push('contains an English host name or station boilerplate');

  // letters must be in the language's own script
  const allLetters = [...full].filter((c) => /\p{L}/u.test(c));
  const inScript = allLetters.filter((c) => rl.radio.letters.test(c)).length;
  const scriptShare = allLetters.length ? inScript / allLetters.length : 0;
  if (scriptShare < SCRIPT_LETTER_SHARE) failures.push(`only ${(scriptShare * 100).toFixed(0)}% of the letters are in the expected writing system (need ${SCRIPT_LETTER_SHARE * 100}%)`);

  // language ID per turn
  let judged = 0; let agree = 0; const wrong: Record<string, number> = {};
  for (const s of segments) {
    const top = detectLanguage(s.text);
    if (top === null) continue;
    judged++;
    if (rl.radio.idCodes.includes(top)) agree++; else wrong[top] = (wrong[top] ?? 0) + 1;
  }
  const idShare = judged ? agree / judged : 0;
  if (judged < MIN_JUDGED_TURNS) failures.push(`only ${judged} turns long enough for language ID (need ${MIN_JUDGED_TURNS})`);
  else if (idShare < LANGID_TURN_SHARE) failures.push(`only ${(idShare * 100).toFixed(0)}% of turns identified as ${rl.spec.name} (need ${LANGID_TURN_SHARE * 100}%); also seen: ${Object.entries(wrong).map(([k, v]) => `${k}x${v}`).join(', ')}`);

  // sentences: length and repetition
  const sentences = segments.flatMap((s) => sentencesOf(s.text));
  const cap = rl.spec.sentenceCap;
  const tooLong = sentences.filter((s) => [...s].length > Math.round(cap * 1.25)).length;
  if (sentences.length && tooLong / sentences.length > 0.1) failures.push(`${tooLong} of ${sentences.length} sentences are longer than ${Math.round(cap * 1.25)} characters`);
  const uniq = new Set(sentences.map((s) => normalizeForCompare(s)));
  const uniqueRatio = sentences.length ? uniq.size / sentences.length : 1;
  if (sentences.length >= 10 && uniqueRatio < UNIQUE_SENTENCE_RATIO) failures.push(`only ${(uniqueRatio * 100).toFixed(0)}% of sentences are unique (need ${UNIQUE_SENTENCE_RATIO * 100}%)`);
  failures.push(...repetitionCheck(full).reasons.map((r) => `script loops: ${r}`));

  // deny-list
  const hits = denylistHits(full, rl.spec.code);
  if (hits.length) failures.push(`deny-listed words: ${hits.length} hit(s)`); // the words themselves are not echoed into logs
  const listed = denylistedLanguages().includes(rl.spec.code);

  return result(failures, { spokenChars: spoken, sentences: sentences.length, uniqueRatio: Number(uniqueRatio.toFixed(2)), judgedTurns: judged, idShare: Number(idShare.toFixed(2)), scriptShare: Number(scriptShare.toFixed(2)), denylist: listed ? 'applied' : 'none for this language' });
}

// ---------------------------------------------------------------------------------------------------------------------
// Audio

export interface AudioLimits {
  /** silence window and the level below which a window is silent (dBFS RMS) */
  windowMs: number; silenceDb: number;
  maxSilenceRunS: number; maxSilenceShare: number;
  /** level of the non-silent windows (dBFS RMS) */
  minLevelDb: number; maxLevelDb: number;
  /** share of samples at or near full scale */
  maxClipShare: number;
  minSeconds: number; maxSeconds: number;
  /** share of script lines that may have lost their audio */
  maxMissingLines: number;
}
export const AUDIO_LIMITS: AudioLimits = {
  windowMs: 50, silenceDb: -50, maxSilenceRunS: 4, maxSilenceShare: 0.15,
  minLevelDb: -28, maxLevelDb: -14, maxClipShare: 0.001, minSeconds: 60, maxSeconds: 15 * 60, maxMissingLines: 0.1,
};

export interface PcmStats { seconds: number; longestSilenceS: number; silenceShare: number; levelDb: number; clipShare: number }

/** Silence, level and clipping of a 16-bit PCM WAV (or several, treated as one continuous recording). */
export function pcmStats(wavs: Buffer[], L: Pick<AudioLimits, 'windowMs' | 'silenceDb'> = AUDIO_LIMITS): PcmStats {
  let samples = 0; let clipped = 0; let run = 0; let longest = 0; let silentWin = 0; let wins = 0; let loudSumSq = 0; let loudN = 0; let totalSeconds = 0;
  for (const wav of wavs) {
    const info = readWavInfo(wav);
    if (!info || info.bitsPerSample !== 16 || info.channels !== 1) continue;
    const n = Math.floor(info.dataBytes / 2);
    const win = Math.max(1, Math.round((info.sampleRate * L.windowMs) / 1000));
    totalSeconds += n / info.sampleRate;
    for (let start = 0; start < n; start += win) {
      const end = Math.min(n, start + win);
      let sq = 0;
      for (let i = start; i < end; i++) {
        const v = wav.readInt16LE(info.dataOffset + i * 2);
        sq += v * v;
        if (v >= 32700 || v <= -32700) clipped++;
      }
      const rms = Math.sqrt(sq / (end - start)) / 32768;
      const db = rms > 0 ? 20 * Math.log10(rms) : -120;
      wins++;
      if (db < L.silenceDb) { silentWin++; run++; longest = Math.max(longest, run); } else { run = 0; loudSumSq += sq; loudN += end - start; }
      samples += end - start;
    }
  }
  const winS = L.windowMs / 1000;
  const levelDb = loudN > 0 ? 20 * Math.log10(Math.sqrt(loudSumSq / loudN) / 32768) : -120;
  return { seconds: totalSeconds, longestSilenceS: longest * winS, silenceShare: wins ? silentWin / wins : 1, levelDb, clipShare: samples ? clipped / samples : 0 };
}

export function checkAudio(audio: readonly AudioSegment[], script: ReadonlyArray<Pick<ScriptSegment, 'text' | 'speaker'>>, rl: RadioLanguage, L: AudioLimits = AUDIO_LIMITS): CheckResult {
  const failures: string[] = [];
  if (audio.length === 0) return result(['no audio'], {});
  // pair every script line with its audio (a line whose pieces all failed has no audio segment)
  let k = 0; const lines: Array<{ text: string; seconds: number }> = []; let missing = 0;
  for (const seg of script) {
    const a = audio[k];
    if (a && a.speaker === seg.speaker) { k++; lines.push({ text: seg.text, seconds: a.duration_seconds }); } else missing++;
  }
  if (script.length && missing / script.length > L.maxMissingLines) failures.push(`${missing} of ${script.length} script lines have no audio`);

  const seconds = lines.reduce((n, l) => n + l.seconds, 0);
  if (seconds < L.minSeconds) failures.push(`episode is only ${seconds.toFixed(0)} s long (need ${L.minSeconds})`);
  if (seconds > L.maxSeconds) failures.push(`episode is ${seconds.toFixed(0)} s long (limit ${L.maxSeconds})`);

  // pace: reuse the enable gate's rate arithmetic on the language's own band (no transcript: the transcript checks are the enable gate)
  const [lo, hi] = rl.radio.paceBand;
  const scriptText = lines.map((l) => l.text).join('\n');
  const rep = evaluateGate({ script: scriptText, lines, totalSeconds: seconds, transcript: scriptText }, {
    minScriptChars: 0, rateMin: lo, rateMax: hi, lineRateMin: lo * 0.6, lineRateMax: hi * 1.35, lineMinChars: 60,
    maxCer: 1, wordRatioMin: 0, wordRatioMax: 99, maxTokenRun: 99, maxPhraseRepeats: 99, maxTokenShare: 1,
  });
  failures.push(...rep.failures);

  const st = pcmStats(audio.map((a) => a.buffer), L);
  if (st.longestSilenceS > L.maxSilenceRunS) failures.push(`a silence of ${st.longestSilenceS.toFixed(1)} s (limit ${L.maxSilenceRunS})`);
  if (st.silenceShare > L.maxSilenceShare) failures.push(`${(st.silenceShare * 100).toFixed(0)}% of the episode is silent (limit ${L.maxSilenceShare * 100}%)`);
  if (st.levelDb < L.minLevelDb || st.levelDb > L.maxLevelDb) failures.push(`level ${st.levelDb.toFixed(1)} dBFS is outside ${L.minLevelDb} to ${L.maxLevelDb}`);
  if (st.clipShare > L.maxClipShare) failures.push(`clipping: ${(st.clipShare * 100).toFixed(2)}% of samples at full scale`);

  return result(failures, { seconds: Math.round(seconds), charsPerSecond: Number(rep.charsPerSecond.toFixed(1)), longestSilenceS: Number(st.longestSilenceS.toFixed(1)), silenceShare: Number(st.silenceShare.toFixed(2)), levelDb: Number(st.levelDb.toFixed(1)), clipShare: Number(st.clipShare.toFixed(4)), missingLines: missing });
}
