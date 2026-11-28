import test from 'node:test';
import assert from 'node:assert/strict';
import { EdgeSpeechClient, xmlEscape } from './edge.ts';

const ok = async () => ({ code: 0, stdout: Buffer.alloc(100, 1), stderr: '' });

test('Edge: the text is XML-escaped before it goes into SSML', () => { assert.equal(xmlEscape(`a & b < c > "d" 'e'`), 'a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;'); });

test('Edge: MP3 from the transport is decoded to 24 kHz mono PCM by ffmpeg; characters are counted per attempt', async () => {
  const counted: number[] = []; const args: string[][] = [];
  const c = new EdgeSpeechClient({ transport: async () => Buffer.from('mp3'), ffmpeg: async (a) => { args.push(a); return ok(); }, onChars: async (n) => { counted.push(n); } });
  const r = await c.synthesize({ text: 'hello', voice: 'sw-KE-ZuriNeural', language: 'sw' });
  assert.equal(r.format, 'pcm'); assert.equal(r.audio.length, 100); assert.deepEqual(counted, [5]);
  assert.ok(args[0].includes('s16le') && args[0].includes('24000') && args[0].includes('1'));
});

test('Edge: retries twice (counting the characters again), then fails with a plain error', async () => {
  let calls = 0; const counted: number[] = [];
  const c = new EdgeSpeechClient({ transport: async () => { calls++; throw new Error('blocked'); }, ffmpeg: ok, onChars: async (n) => { counted.push(n); }, sleep: async () => {} });
  await assert.rejects(() => c.synthesize({ text: 'abc', voice: 'v', language: 'bn' }), /Edge TTS failed: blocked/);
  assert.equal(calls, 3); assert.deepEqual(counted, [3, 3, 3]);
});

test('Edge: a decode failure or empty audio is an error, an empty text is refused', async () => {
  const c = new EdgeSpeechClient({ transport: async () => Buffer.from('x'), ffmpeg: async () => ({ code: 1, stdout: Buffer.alloc(0), stderr: 'bad' }), sleep: async () => {}, retries: 0 });
  await assert.rejects(() => c.synthesize({ text: 'abc', voice: 'v', language: 'bn' }), /decode failed/);
  await assert.rejects(() => c.synthesize({ text: '  ', voice: 'v', language: 'bn' }), /empty/);
  const e = new EdgeSpeechClient({ transport: async () => Buffer.alloc(0), ffmpeg: ok, sleep: async () => {}, retries: 0 });
  await assert.rejects(() => e.synthesize({ text: 'abc', voice: 'v', language: 'bn' }), /empty audio/);
});

test('Edge: a budget error thrown by the character hook is not retried and not swallowed', async () => {
  let calls = 0;
  const c = new EdgeSpeechClient({ transport: async () => { calls++; return Buffer.from('m'); }, ffmpeg: ok, onChars: async () => { throw Object.assign(new Error('tripped'), { code: 'radio_budget_tripped' }); } });
  await assert.rejects(() => c.synthesize({ text: 'abc', voice: 'v', language: 'bn' }), /tripped/);
  assert.equal(calls, 0);
});
