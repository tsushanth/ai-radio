import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALTERNATES, COPY, LANG_PAGES, MAX_EPISODES, episodesFrom, isLangPage, langPlayUrl, sitemapEntries } from '../src/lib/lang-pages.ts';

const item = (over: Record<string, unknown> = {}) => ({ episodeId: 'a-2026-12-15-es', topicId: 'a', title: ' A ', audioUrl: 'https://x.example/a.mp3', durationSeconds: 146, date: '2026-12-15', ...over });

test('episodes: server order kept, unplayable or malformed items dropped, capped', () => {
  const got = episodesFrom({ success: true, data: { items: [item({ episodeId: 'b' }), item(), null, item({ audioUrl: 'http://x/a.mp3' }), item({ audioUrl: 'javascript:alert(1)' }), item({ title: '  ' }), item({ episodeId: 'c', durationSeconds: null })] } });
  assert.deepEqual(got.map((e) => e.id), ['b', 'a-2026-12-15-es', 'c']);
  assert.deepEqual([got[0].title, got[0].minutes, got[2].minutes], ['A', 2, null]);
  assert.equal(episodesFrom({ data: { items: Array.from({ length: 40 }, (_, i) => item({ episodeId: String(i) })) } }).length, MAX_EPISODES);
  for (const bad of [null, undefined, 'x', {}, { data: {} }, { data: { items: 'x' } }]) assert.deepEqual(episodesFrom(bad), []);
});

test('only es, pt and de are pages', () => {
  for (const l of LANG_PAGES) assert.ok(isLangPage(l));
  for (const l of ['en', 'fr', 'admin', '__proto__', undefined]) assert.ok(!isLangPage(l));
});

test('each page says it is made with AI and fits a search result', () => {
  for (const l of LANG_PAGES) {
    const c = COPY[l];
    assert.ok(c.title.length <= 70, `${l} title ${c.title.length}`);
    assert.ok(c.description.length >= 100 && c.description.length <= 170, `${l} description ${c.description.length}`);
    assert.match(c.title + c.description, /\b(IA|KI)\b/);
    assert.ok(c.ai.length > 80);
  }
});

test('the install link carries the page it came from', () => {
  const u = new URL(langPlayUrl('pt'));
  assert.equal(u.searchParams.get('id'), 'com.kreativekoala.audexa');
  assert.equal(u.searchParams.get('hl'), 'pt-BR');
  assert.equal(u.searchParams.get('referrer'), 'utm_source=audexa_web&utm_medium=web&utm_campaign=lang_pt');
});

test('sitemap: every language page once, with the same alternates; no private pages; robots.txt points to it', () => {
  const s = sitemapEntries();
  const urls = s.map((e) => e.url);
  assert.equal(new Set(urls).size, urls.length);
  for (const l of LANG_PAGES) {
    assert.ok(urls.includes(`https://audexa.app/${l}`));
    assert.equal(ALTERNATES[l], `/${l}`);
  }
  const withAlternates = s.filter((e) => e.alternates);
  assert.equal(withAlternates.length, LANG_PAGES.length + 1);
  for (const e of withAlternates) assert.deepEqual(e.alternates, withAlternates[0].alternates);
  for (const u of urls) assert.ok(!/admin|auth|episodes|settings|ask/.test(u), u);
  assert.match(readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8'), /^Sitemap: https:\/\/audexa\.app\/sitemap\.xml$/m);
});
