import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStations, buildPlaylist } from './stations.ts';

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
