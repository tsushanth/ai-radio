import test from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, { NODE_ENV: 'test' });
import { buildStations, buildPlaylist } from '../languages/stations.ts';
import { LanguageControls } from '../languages/controls.ts';
import { MemoryControlStore } from '../languages/controls.store.ts';

const controls = async (enabled: string[] = []) => {
  const store = new MemoryControlStore(['cs', 'ca', 'ru']);
  const c = new LanguageControls({ store, env: {}, log: () => {} });
  for (const l of enabled) await c.setFlag(l, { enabled: true }, 't');
  return c;
};

test('radio languages become playlist stations only with the minimum number of playable episodes, in the approved evidence order', async () => {
  const st = await buildStations({ controls: await controls(), radioLanguages: ['de', 'es', 'pt', 'fr'], radioPlaylistMin: 8, countPlayable: async () => ({ de: 12, es: 12, pt: 3, fr: 8 }), log: () => {} });
  assert.deepEqual(st.map((s) => s.code), ['en', 'es', 'de', 'fr']);
  assert.equal(st[1].kind, 'playlist'); assert.equal(st[1].playlistUrl, '/api/config/stations/es/playlist'); assert.equal(st[1].name, 'Spanish'); assert.equal(st[1].nativeName, 'Español');
  assert.equal(st[0].kind, 'live');
});

test('podcast languages keep their old rule (one episode is enough); a language in both lists needs the radio minimum', async () => {
  const st = await buildStations({ controls: await controls(['cs', 'ru']), radioLanguages: ['ru'], radioPlaylistMin: 8, countPlayable: async () => ({ cs: 1, ru: 5 }), log: () => {} });
  assert.deepEqual(st.map((s) => s.code), ['en', 'cs']);
});

test('nothing enabled anywhere: English only; unreadable episodes: English only', async () => {
  assert.deepEqual((await buildStations({ controls: await controls(), radioLanguages: [] })).map((s) => s.code), ['en']);
  const st = await buildStations({ controls: await controls(), radioLanguages: ['es'], countPlayable: async () => { throw new Error('db down'); }, log: () => {} });
  assert.deepEqual(st.map((s) => s.code), ['en']);
});

test('a radio language can be a pilot with no podcast flag at all (bn): its direction and names come from the radio table', async () => {
  const st = await buildStations({ controls: await controls(), radioLanguages: ['ur'], radioPlaylistMin: 1, countPlayable: async () => ({ ur: 4 }), log: () => {} });
  assert.equal(st[1].code, 'ur'); assert.equal(st[1].dir, 'rtl');
});

test('playlist: served for a radio language, 404 (null) for a language that is neither radio-enabled nor flag-enabled', async () => {
  const items = [{ episodeId: 'a', topicId: 'world-update', title: 't', audioUrl: 'u', durationSeconds: 200, date: '2026-11-29' }];
  const c = await controls();
  assert.deepEqual(await buildPlaylist('es', { controls: c, radioLanguages: ['es'], listPlayable: async () => items }), items);
  assert.equal(await buildPlaylist('pt', { controls: c, radioLanguages: ['es'], listPlayable: async () => items }), null);
  assert.equal(await buildPlaylist('xx', { controls: c, radioLanguages: ['es'], listPlayable: async () => items }), null);
});
