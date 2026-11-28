/**
 * Which speech engine speaks a radio language, and what each character costs.
 *
 *   primary 'readaloud'  the ReadAloud API with the DEDICATED radio key (RADIO_READALOUD_API_KEY). Missing key = fail closed, unless the
 *                        language allows an Edge fallback and RADIO_EDGE_TTS=on.
 *   primary 'edge'       Edge TTS, pilots only (bn ur fil sw). Needs RADIO_EDGE_TTS=on, else the language cannot speak at all.
 *   fallback             a language with `edgeFallback` (ar vi) switches to Edge for the rest of the episode when the ReadAloud API
 *                        answers 402 / refuses the key / is unavailable, but only while RADIO_EDGE_TTS=on.
 *
 * Booked cost: characters at the price of the tier IN FORCE when they were sent (readaloud cpu / studio list price, Edge 0).
 */
import { ReadAloudClient, TtsUnavailableError, isTtsUnavailable, type SpeechClient, type SpeechRequest, type SpeechResult } from '../languages/tts';
import { EdgeSpeechClient, type EdgeOptions } from './edge';
import { READALOUD_RADIO_KEY_ENV, type RadioConfig } from './config';
import type { RadioLanguage, SpeechEngine, SpeechTier } from './languages';

export interface EngineHooks {
  /** Before every HTTP attempt: characters about to be sent, the engine and tier that will send them. May throw (budget tripped). */
  onChars: (chars: number, engine: SpeechEngine, tier: SpeechTier) => Promise<void>;
  onOutOfCredits: () => Promise<void>;
}

export interface Engine {
  client: SpeechClient;
  /** Voice ids for host 1 and host 2 of the engine the episode STARTS on. */
  voices: [string, string];
  engine: () => SpeechEngine;
  tier: () => SpeechTier;
}

export interface EngineDeps {
  readaloud?: (h: { onChars: (n: number) => Promise<void>; onOutOfCredits: () => Promise<void> }) => SpeechClient & { isConfigured(): boolean };
  edge?: (h: { onChars: (n: number) => Promise<void> }) => SpeechClient;
  edgeOptions?: EdgeOptions;
  env?: NodeJS.ProcessEnv;
}

const DEFAULT_CPU_VOICES: [string, string] = ['aria', 'kai'];
const STUDIO_VOICES: [string, string] = ['mira', 'remy'];

export function readaloudVoices(rl: RadioLanguage, cfg: RadioConfig): [string, string] {
  const o = cfg.voices[rl.spec.code];
  if (o) return o;
  if (rl.radio.tier === 'studio') return rl.spec.code === 'ms' || rl.spec.code === 'sl' ? ['mira', 'mira'] : STUDIO_VOICES;
  return DEFAULT_CPU_VOICES;
}

/** Fails (TtsUnavailableError) BEFORE any model call when the language cannot be spoken with the current configuration. */
export function makeEngine(rl: RadioLanguage, cfg: RadioConfig, hooks: EngineHooks, deps: EngineDeps = {}): Engine {
  const env = deps.env ?? process.env;
  const edgeVoices = rl.radio.edgeVoices;
  let current: SpeechEngine = rl.radio.engine;
  let tier: SpeechTier = rl.radio.tier;

  const readaloud = (deps.readaloud ?? ((h) => new ReadAloudClient({ format: 'pcm', apiKey: () => env[READALOUD_RADIO_KEY_ENV], onChars: h.onChars, onOutOfCredits: h.onOutOfCredits })))({
    onChars: (n) => hooks.onChars(n, 'readaloud', rl.radio.tier),
    onOutOfCredits: hooks.onOutOfCredits,
  });
  const edge = (deps.edge ?? ((h) => new EdgeSpeechClient({ ...deps.edgeOptions, onChars: h.onChars })))({ onChars: (n) => hooks.onChars(n, 'edge', 'edge') });

  const edgeAllowed = cfg.edgeEnabled && !!edgeVoices;
  const raVoices = readaloudVoices(rl, cfg);

  if (rl.radio.engine === 'edge') {
    if (!edgeAllowed) throw new TtsUnavailableError('failed', `${rl.spec.code} is spoken by Edge TTS only and RADIO_EDGE_TTS is not on`);
    return { client: edge, voices: edgeVoices!, engine: () => 'edge', tier: () => 'edge' };
  }

  if (!readaloud.isConfigured()) {
    if (rl.radio.edgeFallback && edgeAllowed) return { client: edge, voices: edgeVoices!, engine: () => 'edge', tier: () => 'edge' };
    throw new TtsUnavailableError('no_key', `${READALOUD_RADIO_KEY_ENV} is not set`);
  }

  if (!(rl.radio.edgeFallback && edgeAllowed)) return { client: readaloud, voices: raVoices, engine: () => 'readaloud', tier: () => rl.radio.tier };

  // ReadAloud first, Edge for the rest of the episode once ReadAloud is unavailable.
  const fallback: SpeechClient = {
    get format() { return current === 'edge' ? edge.format : readaloud.format; },
    async synthesize(req: SpeechRequest): Promise<SpeechResult> {
      if (current === 'edge') return edge.synthesize({ ...req, voice: req.voice === raVoices[0] ? edgeVoices![0] : edgeVoices![1] });
      try { return await readaloud.synthesize(req); } catch (e) {
        if (!isTtsUnavailable(e)) throw e;
        current = 'edge'; tier = 'edge';
        return edge.synthesize({ ...req, voice: req.voice === raVoices[0] ? edgeVoices![0] : edgeVoices![1] });
      }
    },
  };
  return { client: fallback, voices: raVoices, engine: () => current, tier: () => tier };
}

/** Booked micro-USD for `chars` characters at the given tier. */
export function ttsMicroFor(cfg: RadioConfig, tier: SpeechTier, chars: number): number {
  const perM = tier === 'studio' ? cfg.ttsUsdPerMChars.studio : tier === 'cpu' ? cfg.ttsUsdPerMChars.cpu : 0;
  return Math.round(chars * perM); // USD per million characters x characters = micro-USD
}
