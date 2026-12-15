import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStations, buildPlaylist, orderPlaylist, stationTopicIds, STATION_ORDER } from './stations.ts';
import { TOPICS } from '../../config/topics.ts';
import { LAUNCH_TOPICS } from './registry.ts';

const controls = (list: any[] = [], enabled = false): any => ({ publicList: async () => list, isEnabled: async () => enabled });
const items = [{ episodeId: 'e1', topicId: 'daily-news', title: 't', audioUrl: 'https://x/a.mp3', durationSeconds: 200, date: '2026-12-02' }];

test('es/pt/de are playlist stations when the batch makes them and they have playable audio; no database flag needed', async () => {
  const s = await buildStations({ controls: controls(), extraLanguages: ['es', 'pt', 'de'], countPlayable: async () => ({ pt: 4, es: 2, de: 0 }), radioBase: 'https://r.example' });
  assert.deepEqual(s.map((x) => x.code), ['en', 'es', 'pt']);
  const pt = s.find((x) => x.code === 'pt')!;
  assert.equal(pt.kind, 'playlist'); assert.equal(pt.playlistUrl, '/api/config/stations/pt/playlist'); assert.equal(pt.nativeName, 'Português'); assert.equal(pt.dir, 'ltr');
  assert.equal(s[0].kind, 'live');
});

test('no extra languages configured: English only, the count is not even asked', async () => {
  const s = await buildStations({ controls: controls(), extraLanguages: [], countPlayable: async () => { throw new Error('asked'); } });
  assert.deepEqual(s.map((x) => x.code), ['en']);
});

test('an unreadable flag store does not hide the extra-language stations; a database error degrades to English', async () => {
  const bad: any = { publicList: async () => { throw new Error('flags down'); }, isEnabled: async () => false };
  const s = await buildStations({ controls: bad, extraLanguages: ['pt'], countPlayable: async () => ({ pt: 1 }) });
  assert.deepEqual(s.map((x) => x.code), ['en', 'pt']);
  const logs: string[] = [];
  const d = await buildStations({ controls: controls(), extraLanguages: ['pt'], countPlayable: async () => { throw new Error('db'); }, log: (m) => logs.push(m) });
  assert.deepEqual(d.map((x) => x.code), ['en']); assert.equal(logs.length, 1);
});

test('a registry language and a native one together; no duplicates', async () => {
  const cs = { code: 'cs', name: 'Czech', nativeName: 'Čeština', dir: 'ltr' };
  const s = await buildStations({ controls: controls([cs]), extraLanguages: ['es'], countPlayable: async () => ({ cs: 1, es: 1 }) });
  assert.deepEqual(s.map((x) => x.code), ['en', 'cs', 'es']);
});

test('playlist: a configured native language is served; others (not enabled, not configured) are null', async () => {
  assert.deepEqual(await buildPlaylist('pt', { controls: controls(), extraLanguages: ['pt'], listPlayable: async () => items }), items);
  assert.equal(await buildPlaylist('de', { controls: controls(), extraLanguages: ['pt'], listPlayable: async () => items }), null);
  assert.equal(await buildPlaylist('xx', { controls: controls(), extraLanguages: [], listPlayable: async () => items }), null);
});

const item = (topicId: string) => ({ episodeId: `${topicId}-x`, topicId, title: topicId, audioUrl: 'https://x/a.mp3', durationSeconds: 1, date: '2026-12-15' });

test('a station opens with its own news and ends with the Reddit recap; unknown topics go last in the order they came', () => {
  const made = ['simulate-this', 'unknown-b', 'eli5', 'daily-news', 'unknown-a', 'nachrichten-deutschland', 'world-update'].map(item);
  assert.deepEqual(orderPlaylist('de', made).map((i) => i.topicId), ['nachrichten-deutschland', 'daily-news', 'world-update', 'eli5', 'simulate-this', 'unknown-b', 'unknown-a']);
  assert.equal(orderPlaylist('pt', [item('eli5'), item('noticias-brasil')])[0].topicId, 'noticias-brasil');
  assert.equal(orderPlaylist('es', [item('liga-espanola'), item('daily-news')])[0].topicId, 'daily-news');
  // a language without an order is untouched
  for (const l of ['cs', '__proto__', 'constructor']) assert.deepEqual(orderPlaylist(l, made), made);
});

test('a station may play its local shows; other languages keep the launch topics only', () => {
  assert.ok(stationTopicIds('de').includes('nachrichten-deutschland'));
  assert.ok(stationTopicIds('pt').includes('noticias-brasil') && !stationTopicIds('pt').includes('politica-espana'));
  assert.ok(stationTopicIds('es').includes('liga-espanola'));
  assert.deepEqual(stationTopicIds('cs'), LAUNCH_TOPICS.map((t) => t.id));
});

test('every catalog topic named in a station order is really made in that language', () => {
  for (const [lang, ids] of Object.entries(STATION_ORDER)) {
    assert.equal(new Set(ids).size, ids.length, `${lang} names a topic twice`);
    for (const id of ids) {
      const t = TOPICS.find((x) => x.id === id);
      if (t) assert.ok(t.languages.includes('all') || t.languages.includes(lang), `${id} is not made in ${lang}`);
    }
  }
});
