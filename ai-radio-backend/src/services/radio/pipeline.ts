/**
 * One non-English radio episode: sources -> script -> publish gates -> speech -> audio gates, with the budget booked as it happens.
 *
 * Order matters for spend (same discipline as services/languages/pipeline.ts):
 *   1. the speech engine is resolved (key / Edge flag) and the daily LLM budget checked BEFORE any model call;
 *   2. sources are read and checked BEFORE any model call: a native topic that has too few local-language stories is SKIPPED, never
 *      retold from English news (only the "translate" topics gaming / eli5 / simulate-this retell English sources by design);
 *   3. the script is written and checked BEFORE any speech request: language ID, writing system, digits, URLs, host names, sentence
 *      length, repetition, deny-list. A script that fails is rejected and nothing is spoken;
 *   4. speech is bought (characters booked per attempt; the ceiling stops the episode mid-way);
 *   5. the audio is checked (pace, silence, level, clipping) BEFORE the episode is saved as playable.
 * A failing gate throws GateFailedError: the episode is saved as 'failed' (never aired) and counted for the language's circuit breaker.
 */
import { generateText as realGenerateText, type TextRequest, type TextResult } from '../../lib/llmText';
import { assertLlmBudget } from '../../lib/llmBudget';
import { fetchLanguageStories, type LanguageStories, type SourceDeps } from '../languages/sources';
import { generateNewLanguageScript, type ScriptDeps } from '../languages/script';
import { synthesizeScript } from '../languages/tts';
import { launchTopic } from '../languages/registry';
import type { AudioSegment } from '../../types/podcast';
import type { PodcastScript } from '../../types/database';
import type { AggregatedStory, TopicDefinition } from '../../types/topics';
import { radioBudget, type RadioBudget, type Reservation } from './budget';
import { readRadioConfig, toMicro, type RadioConfig } from './config';
import { asLanguageSpec, requireRadioLanguage } from './languages';
import { makeEngine, ttsMicroFor, type EngineDeps } from './engine';
import { checkAudio, checkScript, checkSources, isContentFailure } from './checks';

export class RadioSkipError extends Error {
  readonly code = 'radio_skip';
  constructor(readonly reason: 'not_native' | 'few_native_sources' | 'no_sources', message: string) { super(message); this.name = 'RadioSkipError'; }
}
export class GateFailedError extends Error {
  readonly code = 'radio_gate_failed';
  /** True when every failure is about the content (deny-list, host name): such an episode is 'rejected', not counted toward the breaker. */
  readonly contentOnly: boolean;
  constructor(readonly gate: 'sources' | 'script' | 'audio', readonly failures: string[]) {
    super(`gate ${gate}: ${failures.join('; ')}`.slice(0, 300)); this.name = 'GateFailedError';
    this.contentOnly = failures.length > 0 && failures.every(isContentFailure);
  }
}
export const isSkip = (e: unknown): e is RadioSkipError => e instanceof RadioSkipError || (e as { code?: string } | null)?.code === 'radio_skip';
export const isGateFailure = (e: unknown): e is GateFailedError => e instanceof GateFailedError || (e as { code?: string } | null)?.code === 'radio_gate_failed';

const SENSITIVE_RULE = 'SENSITIVE SUBJECTS: for politics, religion, conflicts and public figures say only who said or did what, naming the outlet. No opinion, no judgement of any religion, party, community or person, no speculation, no insulting language.';

export interface RadioParts {
  stories: AggregatedStory[];
  script: PodcastScript;
  audioSegments: AudioSegment[];
  ttsChars: number;
  engine: string;
  sourceLanguage: LanguageStories['sourceLanguage'];
  metrics: { script: Record<string, number | string>; audio: Record<string, number | string> };
}

export interface RadioPipelineDeps {
  budget?: RadioBudget;
  config?: RadioConfig;
  sources?: SourceDeps;
  fetchStories?: typeof fetchLanguageStories;
  generate?: (req: TextRequest) => Promise<TextResult>;
  script?: ScriptDeps;
  engine?: EngineDeps;
  assertLlm?: () => Promise<void>;
  log?: (m: string) => void;
}

/** Worst-case micro-USD held for an episode before the real cost is known: all its speech characters at the tier price plus the script. */
export function estimateEpisodeMicro(cfg: RadioConfig, tier: 'cpu' | 'studio' | 'edge', topic: Pick<TopicDefinition, 'targetDurationMinutes'>): number {
  const chars = Math.round((topic.targetDurationMinutes || 4) * 1100);
  return ttsMicroFor(cfg, tier, chars) + toMicro(cfg.estLlmUsd);
}

export async function buildRadioEpisode(topic: TopicDefinition, language: string, date: string, res: Reservation, deps: RadioPipelineDeps = {}): Promise<RadioParts> {
  const cfg = deps.config ?? readRadioConfig();
  const budget = deps.budget ?? radioBudget;
  const log = deps.log ?? ((m: string) => console.log(m));
  const rl = requireRadioLanguage(language);
  const spec = asLanguageSpec(rl.spec);
  let ttsChars = 0;

  // 1. engine and LLM budget before any model call
  const engine = makeEngine(rl, cfg, {
    onChars: async (n, _e, tier) => { await budget.spend(res, { ttsChars: n, ttsMicro: ttsMicroFor(cfg, tier, n) }); ttsChars += n; },
    onOutOfCredits: () => budget.pauseForOutOfCredits(),
  }, deps.engine);
  await (deps.assertLlm ?? assertLlmBudget)();

  // 2. sources: native topics must be written from local-language sources
  log(`  [radio] ${language}: sources for ${topic.id}`);
  const src = await (deps.fetchStories ?? fetchLanguageStories)(topic, spec, deps.sources);
  const lt = launchTopic(topic.id);
  let stories = src.stories;
  if (src.stories.length === 0) throw new RadioSkipError('no_sources', 'no stories found');
  if (lt?.mode === 'native') {
    if (src.sourceLanguage !== 'native') throw new RadioSkipError('not_native', `only English sources for a native topic (${src.via}); not retold`);
    const sc = checkSources(src.stories, rl);
    if (!sc.ok) throw new RadioSkipError('few_native_sources', sc.failures.join('; '));
    stories = sc.stories;
  }

  // 3. script
  const base = deps.generate ?? ((r: TextRequest) => realGenerateText(r));
  const booked = async (r: TextRequest): Promise<TextResult> => {
    const out = await base(r);
    await budget.spend(res, { llmCalls: 1, llmMicro: toMicro(out.costUsd || 0) });
    return out;
  };
  const sensitiveTopic = rl.radio.sensitive ? { ...topic, promptContext: `${topic.promptContext} ${SENSITIVE_RULE}` } : topic;
  const out = await generateNewLanguageScript(
    { topic: sensitiveTopic, spec, stories, sourceLanguage: src.sourceLanguage, date, displayName: topic.localizedNames?.[language] || topic.name },
    { ...deps.script, generate: booked },
  );
  const sg = checkScript(out.segments, rl, topic.targetDurationMinutes || 4);
  if (!sg.ok) throw new GateFailedError('script', sg.failures);

  // 4. speech
  const total = out.segments.reduce((n, s) => n + s.text.length, 0);
  const podcast: PodcastScript = {
    segments: out.segments, total_segments: out.segments.length,
    estimated_duration_seconds: Math.ceil((total / 6.5 / 150) * 60), generated_at: new Date().toISOString(),
  };
  const audioSegments = await synthesizeScript(podcast, { client: engine.client, spec, flag: { voice: engine.voices[0], voiceHost2: engine.voices[1] }, log });

  // 5. audio gates
  const ag = checkAudio(audioSegments, out.segments, rl);
  if (!ag.ok) throw new GateFailedError('audio', ag.failures);

  return { stories, script: podcast, audioSegments, ttsChars, engine: engine.engine(), sourceLanguage: src.sourceLanguage, metrics: { script: sg.metrics, audio: ag.metrics } };
}
