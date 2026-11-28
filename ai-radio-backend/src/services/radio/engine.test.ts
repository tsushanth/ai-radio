import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, ttsMicroFor, readaloudVoices } from './engine.ts';
import { readRadioConfig } from './config.ts';
import { getRadioLanguage } from './languages.ts';
import { ReadAloudClient, TtsUnavailableError, isTtsUnavailable } from '../languages/tts.ts';

const rl = (c: string) => getRadioLanguage(c)!;
const hooks = () => { const sent: Array<[number, string, string]> = []; return { sent, h: { onChars: async (n: number, e: string, t: string) => { sent.push([n, e, t]); }, onOutOfCredits: async () => {} } }; };
const pcm = () => Buffer.alloc(48000, 3);
const fakeFetch = (status = 200) => (async () => (status === 200 ? new Response(pcm(), { status }) : new Response('x', { status }))) as unknown as typeof fetch;

test('the radio uses ITS OWN key (RADIO_READALOUD_API_KEY), never the podcast key: without it the language cannot be spoken', () => {
  const cfg = readRadioConfig({});
  assert.throws(() => makeEngine(rl('es'), cfg, hooks().h, { env: { READALOUD_API_KEY: 'podcast-key' } }), (e: unknown) => isTtsUnavailable(e) && (e as TtsUnavailableError).reason === 'no_key');
  const e = makeEngine(rl('es'), cfg, hooks().h, { env: { RADIO_READALOUD_API_KEY: 'radio-key' } });
  assert.equal(e.engine(), 'readaloud'); assert.equal(e.tier(), 'cpu'); assert.deepEqual(e.voices, ['aria', 'kai']);
});

test('the key is sent to the speech API as a Bearer token and never anywhere else', async () => {
  const seen: Array<{ url: string; auth: string; body: any }> = [];
  const f = (async (url: string, init: RequestInit) => { seen.push({ url, auth: String((init.headers as any).Authorization), body: JSON.parse(String(init.body)) }); return new Response(pcm()); }) as unknown as typeof fetch;
  const { sent, h } = hooks();
  const e = makeEngine(rl('es'), readRadioConfig({}), h, { env: { RADIO_READALOUD_API_KEY: 'radio-key' }, readaloud: (x) => new ReadAloudClient({ format: 'pcm', apiKey: () => 'radio-key', fetchImpl: f, sleep: async () => {}, ...x }) });
  await e.client.synthesize({ text: 'hola mundo', voice: 'aria', language: 'es' });
  assert.equal(seen[0].auth, 'Bearer radio-key'); assert.equal(seen[0].body.language_code, 'es'); assert.equal(seen[0].body.format, 'pcm_24000');
  assert.deepEqual(sent, [[10, 'readaloud', 'cpu']]);
});

test('pilots (bn ur fil sw) cannot speak unless RADIO_EDGE_TTS is on; with it, Edge is the primary engine at no cost', async () => {
  for (const c of ['bn', 'ur', 'fil', 'sw']) assert.throws(() => makeEngine(rl(c), readRadioConfig({}), hooks().h, { env: { RADIO_READALOUD_API_KEY: 'k' } }), isTtsUnavailable, c);
  const { sent, h } = hooks();
  const e = makeEngine(rl('bn'), readRadioConfig({ RADIO_EDGE_TTS: 'on' }), h, { env: {}, edge: (x) => ({ format: 'pcm', synthesize: async (r) => { await x.onChars(r.text.length); return { audio: pcm(), format: 'pcm' }; } }) });
  assert.equal(e.engine(), 'edge'); assert.equal(e.voices[0], 'bn-BD-NabanitaNeural');
  await e.client.synthesize({ text: 'abc', voice: e.voices[0], language: 'bn' });
  assert.deepEqual(sent, [[3, 'edge', 'edge']]); assert.equal(ttsMicroFor(readRadioConfig({}), 'edge', 3), 0);
});

test('languages with a CPU voice never fall back to Edge, even with the flag on', () => {
  assert.throws(() => makeEngine(rl('es'), readRadioConfig({ RADIO_EDGE_TTS: 'on' }), hooks().h, { env: {} }), isTtsUnavailable);
});

test('ar / vi: no key + flag off = fail closed; no key + flag on = Edge; ReadAloud failing mid-episode switches to Edge for the rest', async () => {
  assert.throws(() => makeEngine(rl('ar'), readRadioConfig({}), hooks().h, { env: {} }), isTtsUnavailable);
  assert.equal(makeEngine(rl('ar'), readRadioConfig({ RADIO_EDGE_TTS: 'on' }), hooks().h, { env: {}, edge: () => ({ format: 'pcm', synthesize: async () => ({ audio: pcm(), format: 'pcm' }) }) }).engine(), 'edge');

  const { sent, h } = hooks();
  let edgeCalls: string[] = [];
  const e = makeEngine(rl('vi'), readRadioConfig({ RADIO_EDGE_TTS: 'on' }), h, {
    env: {},
    readaloud: (x) => new ReadAloudClient({ format: 'pcm', apiKey: () => 'k', fetchImpl: fakeFetch(402), sleep: async () => {}, ...x }),
    edge: (x) => ({ format: 'pcm', synthesize: async (r) => { edgeCalls.push(r.voice); await x.onChars(r.text.length); return { audio: pcm(), format: 'pcm' }; } }),
  });
  assert.equal(e.engine(), 'readaloud'); assert.equal(e.tier(), 'studio'); assert.deepEqual(e.voices, ['mira', 'remy']);
  await e.client.synthesize({ text: 'xin chao', voice: 'mira', language: 'vi' });   // 402 -> Edge, host 1 voice mapped
  await e.client.synthesize({ text: 'xin chao', voice: 'remy', language: 'vi' });   // host 2 voice mapped
  assert.deepEqual(edgeCalls, ['vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural']);
  assert.equal(e.engine(), 'edge'); assert.equal(e.tier(), 'edge');
  assert.deepEqual(sent.map((s) => s[1]), ['readaloud', 'edge', 'edge'], 'the attempt on ReadAloud was counted at the studio tier, the rest at Edge (free)');
});

test('booked price per character: CPU tier 4 USD per million, studio 10, Edge 0, overridable', () => {
  const c = readRadioConfig({});
  assert.equal(ttsMicroFor(c, 'cpu', 1_000_000), 4_000_000); assert.equal(ttsMicroFor(c, 'studio', 1000), 10_000);
  assert.equal(ttsMicroFor(readRadioConfig({ RADIO_NONEN_TTS_USD_CPU: '5' }), 'cpu', 1000), 5000);
  assert.deepEqual(readaloudVoices(rl('es'), readRadioConfig({ RADIO_NONEN_VOICES: '{"es":["x1","y2"]}' })), ['x1', 'y2']);
});
