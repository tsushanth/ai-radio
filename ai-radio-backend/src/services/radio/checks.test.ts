import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSources, checkScript, checkAudio, detectLanguage, pcmStats, isContentFailure, AUDIO_LIMITS } from './checks.ts';
import { getRadioLanguage, RADIO_EVIDENCE_ORDER } from './languages.ts';
import { denylistHits } from './denylist.ts';
import { PARAGRAPH, ENGLISH, makeScript } from './samples.fixture.ts';
import { pcmToWav } from '../tts/piper.client.ts';

const rl = (c: string) => getRadioLanguage(c)!;

test('language ID recognises the same news paragraph in every radio language, and rejects English', () => {
  for (const c of RADIO_EVIDENCE_ORDER) {
    const top = detectLanguage(PARAGRAPH[c]);
    assert.ok(top && rl(c).radio.idCodes.includes(top), `${c}: detected ${top}`);
    assert.equal(detectLanguage(ENGLISH), 'eng');
  }
});

test('a text too short to judge is not judged', () => { assert.equal(detectLanguage('Hola amigos'), null); });

test('the same paragraph is NOT accepted as another language', () => {
  const top = detectLanguage(PARAGRAPH.es)!;
  assert.ok(!rl('pt').radio.idCodes.includes(top));
  assert.ok(!rl('de').radio.idCodes.includes(detectLanguage(PARAGRAPH.fr)!));
});

test('a good script passes every script gate in each radio language', () => {
  for (const c of RADIO_EVIDENCE_ORDER) {
    const r = checkScript(makeScript(c, 14), rl(c));
    assert.ok(r.ok, `${c}: ${r.failures.join(' | ')}`);
  }
});

test('script gate: English text, wrong writing system, digits, URLs, host names, short and looping scripts are rejected', () => {
  const es = rl('es');
  assert.ok(!checkScript(makeScript('es', 10, ENGLISH), es).ok, 'English script for a Spanish station');
  const eng = checkScript(makeScript('es', 10, ENGLISH), es); assert.match(eng.failures.join(), /identified as Spanish/);
  assert.match(checkScript(makeScript('ru', 10), rl('es')).failures.join(), /writing system/);
  const base = makeScript('es', 10);
  const withDigit = [...base]; withDigit[2] = { ...withDigit[2], text: `${withDigit[2].text} Fueron 25 personas.` };
  assert.match(checkScript(withDigit, es).failures.join(), /digits or symbols/);
  const withUrl = [...base]; withUrl[1] = { ...withUrl[1], text: `${withUrl[1].text} Más en www.ejemplo.com` };
  assert.match(checkScript(withUrl, es).failures.join(), /URL/);
  const withHost = [...base]; withHost[3] = { ...withHost[3], text: `${withHost[3].text} Soy Alex, y vuelvo en Audexa Radio.` };
  assert.match(checkScript(withHost, es).failures.join(), /English host name/);
  assert.match(checkScript(makeScript('es', 2), es).failures.join(), /too short/);
  assert.match(checkScript(makeScript('es', 80), es, 4).failures.join(), /too long/);
});

test('host-name rule: a bare "Jordan" (the country) or "Alex" in a news script is fine; addressing a host by an English name or the station name is not', () => {
  const es = rl('es');
  const base = makeScript('es', 14);
  const jordan = [...base]; jordan[2] = { ...jordan[2], text: `${jordan[2].text} Y en Jordan, el rey Jordan visitó a Alex Ferguson.` };
  assert.ok(checkScript(jordan, es).ok, checkScript(jordan, es).failures.join());
  const addressed = [...base]; addressed[2] = { ...addressed[2], text: `Alex, ${addressed[2].text}` };
  assert.match(checkScript(addressed, es).failures.join(), /English host name/);
  const addressed2 = [...base]; addressed2[5] = { ...addressed2[5], text: `${addressed2[5].text} Gracias. Jordan: vuelvo ya.` };
  assert.match(checkScript(addressed2, es).failures.join(), /English host name/);
});

test('deny-list: ordinary words that are also slurs elsewhere are not listed (anjing = dog, zorra = fox, troia = a city)', () => {
  assert.deepEqual(denylistHits('Anjing itu berlari', 'id'), []); assert.deepEqual(denylistHits('La zorra corre', 'es'), []); assert.deepEqual(denylistHits('Gli scavi di Troia', 'it'), []);
});

test('script gate: a looping script and repeated sentences are rejected', () => {
  const loop = Array.from({ length: 12 }, (_, i) => ({ speaker: (i % 2 ? 'host2' : 'host1') as 'host1' | 'host2', text: PARAGRAPH.es, type: 'news' as const }));
  const r = checkScript(loop, rl('es'));
  assert.ok(!r.ok); assert.match(r.failures.join(), /unique|loops/);
});

test('script gate: deny-listed words are rejected without echoing them', () => {
  const s = makeScript('es', 10); s[4] = { ...s[4], text: `${s[4].text} Qué mierda de decisión.` };
  const r = checkScript(s, rl('es'));
  assert.match(r.failures.join(), /deny-listed words: 1 hit/);
  assert.ok(!r.failures.join().includes('mierda'));
});

test('deny-list: whole words only (no Scunthorpe), case ignored, accents kept (Vietnamese "các" is not a slur), Japanese by substring', () => {
  assert.deepEqual(denylistHits('El computador compuesto', 'es'), []);
  assert.deepEqual(denylistHits('Eres un CABRÓN', 'es'), ['cabrón']);
  assert.deepEqual(denylistHits('Các chuyên gia đụng chạm', 'vi'), []);
  assert.deepEqual(denylistHits('Đồ cặc', 'vi'), ['cặc']);
  assert.deepEqual(denylistHits('これは死ねという言葉', 'ja'), ['死ね']);
  assert.deepEqual(denylistHits('anything', 'xx'), []);
});

test('source gate: enough native stories pass; English stories are dropped; too few native fail', () => {
  const st = (t: string) => ({ title: t, source: 'X', sourceType: 'rss' as const });
  const es = PARAGRAPH.es.split('. ');
  const good = checkSources([st(`${es[0]}.`), st(`${es[1]}.`), st(`${es[2]}`)], rl('es'));
  assert.ok(good.ok, good.failures.join());
  const mixed = checkSources([st(es[0]), st(es[1]), st(es[2]), st(ENGLISH)], rl('es'));
  assert.ok(mixed.ok); assert.equal(mixed.stories.length, 3, 'the English story is dropped');
  const bad = checkSources([st(ENGLISH), st(ENGLISH + ' Again.'), st(es[0])], rl('es'));
  assert.ok(!bad.ok); assert.match(bad.failures.join(), /only 1 stories identified as Spanish/);
});

// ---- audio ----
const SR = 24000;
const tone = (seconds: number, amp = 4634) => { const b = Buffer.alloc(Math.round(SR * seconds) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(amp * Math.sin((2 * Math.PI * 220 * i) / SR)), i * 2); return b; };
const seg = (seconds: number, speaker: 'host1' | 'host2', pcm = tone(seconds)) => ({ buffer: pcmToWav(pcm, SR), duration_seconds: seconds, speaker, segment_type: 'news' as const });
/** n lines, each `chars` characters long spoken in `cps` characters per second */
function episode(n: number, chars: number, cps: number, pcm?: (s: number) => Buffer) {
  const script = Array.from({ length: n }, (_, i) => ({ speaker: (i % 2 ? 'host2' : 'host1') as 'host1' | 'host2', text: 'a'.repeat(chars), type: 'news' as const }));
  const audio = script.map((s, i) => seg(chars / cps, s.speaker, pcm?.(chars / cps)));
  return { script, audio };
}

test('audio gate: a sane episode passes', () => {
  const { script, audio } = episode(10, 420, 14);
  const r = checkAudio(audio, script, rl('es'));
  assert.ok(r.ok, r.failures.join(' | ')); assert.equal(r.metrics.charsPerSecond, 14);
});

test('audio gate: a voice that is far too slow or far too fast is rejected (looping / dropped text)', () => {
  const slow = episode(10, 420, 3); assert.match(checkAudio(slow.audio, slow.script, rl('es')).failures.join(), /characters per second|longer in audio/);
  const fast = episode(10, 420, 60); assert.ok(!checkAudio(fast.audio, fast.script, rl('es')).ok);
});

test('audio gate: the Japanese band is lower than the default one', () => {
  const e = episode(10, 270, 6); // 6 characters per second
  assert.ok(checkAudio(e.audio, e.script, rl('ja')).ok);
  assert.ok(!checkAudio(e.audio, e.script, rl('es')).ok);
});

test('audio gate: a long silence, a mostly silent episode, a too quiet or clipped one, and an episode that is too short are rejected', () => {
  const withGap = episode(10, 420, 14, (s) => Buffer.concat([tone(s / 2), Buffer.alloc(SR * 5 * 2), tone(s / 2)]));
  // keep the pace valid: durations are overstated by the silence, so give the audio segments their true length
  withGap.audio.forEach((a) => { a.duration_seconds = 30; });
  assert.match(checkAudio(withGap.audio, withGap.script, rl('es')).failures.join(), /silence of/);
  const quiet = episode(10, 420, 14, (s) => tone(s, 40)); assert.match(checkAudio(quiet.audio, quiet.script, rl('es')).failures.join(), /level/);
  const clip = episode(10, 420, 14, (s) => { const b = tone(s, 32767); for (let i = 0; i < b.length / 2; i += 2) b.writeInt16LE(32767, i * 2); return b; });
  assert.match(checkAudio(clip.audio, clip.script, rl('es')).failures.join(), /clipping/);
  const short = episode(3, 100, 14); assert.match(checkAudio(short.audio, short.script, rl('es')).failures.join(), /only \d+ s long/);
  assert.deepEqual(checkAudio([], [], rl('es')).failures, ['no audio']);
});

test('audio gate: lines that lost their audio are reported', () => {
  const e = episode(10, 420, 14); e.audio.splice(3, 3);
  assert.match(checkAudio(e.audio, e.script, rl('es')).failures.join(), /script lines have no audio/);
});

test('pcmStats measures level, silence and clipping of a WAV', () => {
  const st = pcmStats([pcmToWav(Buffer.concat([tone(2), Buffer.alloc(SR * 2 * 3)]), SR)]);
  assert.ok(Math.abs(st.levelDb - -20) < 1, String(st.levelDb)); assert.ok(Math.abs(st.longestSilenceS - 3) < 0.2); assert.ok(st.silenceShare > 0.55 && st.silenceShare < 0.65);
  assert.ok(AUDIO_LIMITS.maxSilenceRunS === 4);
});

test('content failures (deny-list, host name) are told apart from language-health failures', () => {
  assert.ok(isContentFailure('deny-listed words: 1 hit(s)')); assert.ok(isContentFailure('contains an English host name or station boilerplate'));
  assert.ok(!isContentFailure('only 40% of turns identified as Spanish')); assert.ok(!isContentFailure('a silence of 5.0 s'));
});
