import test from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, { NODE_ENV: 'test' });
import { readCappedText, fetchLanguageStories, MAX_TITLE_CHARS } from '../languages/sources.ts';
import { getRadioLanguage, asLanguageSpec } from './languages.ts';

const stream = (chunks: Uint8Array[], headers: Record<string, string> = {}) => new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(x); c.close(); } }), { headers });

test('feed body: read up to the cap, refuse beyond it (declared or streamed)', async () => {
  assert.equal(await readCappedText(stream([new TextEncoder().encode('<rss/>')]), 100), '<rss/>');
  await assert.rejects(() => readCappedText(stream([new Uint8Array(60), new Uint8Array(60)]), 100), /too large/);
  await assert.rejects(() => readCappedText(stream([new Uint8Array(5)], { 'content-length': '5000' }), 100), /too large/);
});

test('feed titles are capped before they can reach a prompt', async () => {
  const long = 'Noticia '.repeat(200);
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel>${Array.from({ length: 4 }, (_, i) => `<item><title>${long}${i}</title><link>http://x/${i}</link><pubDate>${new Date().toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
  const rl = getRadioLanguage('es')!;
  const r = await fetchLanguageStories({ id: 'world-update', name: 'x', sources: [] } as any, asLanguageSpec(rl.spec), { fetchXml: async () => xml });
  assert.ok(r.stories.length >= 3);
  assert.ok(r.stories.every((s) => s.title.length <= MAX_TITLE_CHARS && (s.source ?? '').length <= 80));
});
