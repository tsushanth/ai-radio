/** The whole radio episode with a mocked model, mocked sources and a mocked speech API: no network, no spend, no key. */
import test from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, { NODE_ENV: 'test' });
import { buildRadioEpisode, isGateFailure, isSkip, GateFailedError } from './pipeline.ts';
import { topic, nativeStories, englishStories, scriptOf, setup, tone } from './testkit.fixture.ts';
import { RadioBudget, MemoryRadioStore, isBudgetTripped } from './budget.ts';
import { readRadioConfig, toMicro } from './config.ts';
import { ReadAloudClient, isTtsUnavailable } from '../languages/tts.ts';
import { PARAGRAPH, ENGLISH, makeScript } from './samples.fixture.ts';
import type { TextResult } from '../../lib/llmText.ts';

test('happy path: native sources, a script that passes the gates, speech, audio gates; the spend is booked', async () => {
  const s = setup(); const res = await s.reserve();
  const out = await buildRadioEpisode(topic(), 'es', '2026-11-29', res, s.deps);
  assert.equal(out.engine, 'readaloud'); assert.equal(out.sourceLanguage, 'native'); assert.equal(out.script.segments.length, 10);
  assert.ok(out.audioSegments.length === 10 && out.audioSegments.every((a) => a.duration_seconds > 0));
  assert.equal(out.ttsChars, s.calls.speech.reduce((n, t) => n + t.length, 0));
  const st = await s.budget.status();
  assert.equal(st.languages.es.ttsChars, out.ttsChars); assert.equal(st.languages.es.llmCalls, 1);
  assert.ok(Math.abs(st.languages.es.ttsUsd - out.ttsChars * 4e-6) < 1e-9, 'CPU tier booked at 4 USD per million characters');
  assert.equal(st.languages.es.llmUsd, 0.002);
  assert.ok(out.metrics.audio.charsPerSecond);
});

test('RULE: a native topic written from English sources is SKIPPED, not retold; no model call, no speech', async () => {
  const s = setup({ stories: englishStories, stage: 'english' }); const res = await s.reserve();
  await assert.rejects(() => buildRadioEpisode(topic('world-update'), 'es', '2026-11-29', res, s.deps), (e: unknown) => isSkip(e) && (e as any).reason === 'not_native');
  assert.equal(s.calls.model, 0); assert.equal(s.calls.speech.length, 0);
});

test('RULE: native topic with too few identified native stories is skipped before any model call', async () => {
  const s = setup({ stories: [...englishStories.slice(0, 2), nativeStories[0]] }); const res = await s.reserve();
  await assert.rejects(() => buildRadioEpisode(topic(), 'es', '2026-11-29', res, s.deps), (e: unknown) => isSkip(e) && (e as any).reason === 'few_native_sources');
  assert.equal(s.calls.model, 0);
});

test('the translate topics (gaming, eli5, simulate-this) may retell English sources by design', async () => {
  const s = setup({ stories: englishStories, stage: 'english' }); const res = await s.reserve();
  const out = await buildRadioEpisode(topic('gaming'), 'es', '2026-11-29', res, s.deps);
  assert.equal(out.sourceLanguage, 'english'); assert.equal(s.calls.model, 1);
});

test('GATE: a script in the wrong language is rejected BEFORE any speech is bought', async () => {
  const s = setup({ script: scriptOf('es', ENGLISH) }); const res = await s.reserve();
  await assert.rejects(() => buildRadioEpisode(topic(), 'es', '2026-11-29', res, s.deps), (e: unknown) => isGateFailure(e) && (e as GateFailedError).gate === 'script');
  assert.equal(s.calls.speech.length, 0); assert.equal((await s.budget.status()).languages.es.ttsChars, 0);
});

test('GATE: audio with a looping voice (far too slow) or silence is rejected after speech; nothing is returned to be saved', async () => {
  const s = setup({ cps: 3 }); const res = await s.reserve();
  await assert.rejects(() => buildRadioEpisode(topic(), 'es', '2026-11-29', res, s.deps), (e: unknown) => isGateFailure(e) && (e as GateFailedError).gate === 'audio');
  const q = setup({ silent: true }); const r2 = await q.reserve();
  await assert.rejects(() => buildRadioEpisode(topic(), 'es', '2026-11-29', r2, q.deps), (e: unknown) => isGateFailure(e) && (e as GateFailedError).gate === 'audio');
});

test('BUDGET: when the ceiling is reached mid-speech the episode stops buying speech', async () => {
  const base = setup(); await buildRadioEpisode(topic(), 'es', '2026-11-29', await base.reserve(), base.deps);
  const s = setup({ ceiling: '0.008', env: { RADIO_NONEN_LANG_USD: '0.008' } });
  const res = await s.budget.reserveEpisode('es', toMicro(0.001)) as any;
  await assert.rejects(() => buildRadioEpisode(topic(), 'es', '2026-11-29', res, s.deps), isBudgetTripped);
  const row = (await s.store.getDay('2026-11-29')).es;
  assert.ok(s.calls.speech.length < base.calls.speech.length, 'it stopped early');
  assert.ok(row.ttsMicro + row.llmMicro < toMicro(0.008) + 2 * 170 * 4 + 1, 'overshoot is at most the two pieces in flight');
});

test('no radio key: fails closed BEFORE sources and model; the podcast key is not used', async () => {
  const s = setup({ key: undefined }); const res = await s.reserve();
  await assert.rejects(() => buildRadioEpisode(topic(), 'es', '2026-11-29', res, s.deps), isTtsUnavailable);
  assert.equal(s.calls.stories, 0); assert.equal(s.calls.model, 0);
});

test('a pilot language (bn) without the Edge flag cannot start; the daily LLM budget cap stops before sources', async () => {
  const s = setup(); const res = await s.reserve('bn');
  await assert.rejects(() => buildRadioEpisode(topic(), 'bn', '2026-11-29', res, s.deps), isTtsUnavailable);
  const c = setup({ llmCapped: true }); const r = await c.reserve();
  await assert.rejects(() => buildRadioEpisode(topic(), 'es', '2026-11-29', r, c.deps), (e: unknown) => (e as any).code === 'llm_daily_cap');
  assert.equal(c.calls.stories, 0);
});

test('sensitive languages get the neutral-wording rule in the prompt', async () => {
  let system = '';
  const s = setup({ env: { RADIO_NONEN_LANGS: 'ru' } });
  const res = await s.budget.reserveEpisode('ru', toMicro(0.05)) as any;
  const ruScript = scriptOf('ru');
  const ru = PARAGRAPH.ru.split('. ');
  const deps = { ...s.deps, fetchStories: async () => ({ stories: ru.map((t) => ({ title: t, source: 'BBC', sourceType: 'rss' })) as any, sourceLanguage: 'native' as const, via: 'google' as const, totalSources: 1, successfulSources: 1 }), generate: async (r: any): Promise<TextResult> => { system = r.system; return { text: ruScript, inputTokens: 1, outputTokens: 1, provider: 'openrouter', model: 'm', costUsd: 0, truncated: false }; } };
  await buildRadioEpisode(topic(), 'ru', '2026-11-29', res, deps as any);
  assert.match(system, /SENSITIVE SUBJECTS/); assert.match(system, /Русский/);
});

test('GateFailedError.contentOnly: true only when every failure is about the content', () => {
  assert.equal(new GateFailedError('script', ['deny-listed words: 1 hit(s)']).contentOnly, true);
  assert.equal(new GateFailedError('script', ['deny-listed words: 1 hit(s)', 'script too short (10 < 1200 spoken characters)']).contentOnly, false);
  assert.equal(new GateFailedError('audio', ['a silence of 5.0 s']).contentOnly, false);
});
