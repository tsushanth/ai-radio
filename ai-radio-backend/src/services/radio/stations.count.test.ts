/** The station list counts DISTINCT topics (the playlist keeps one episode per topic), against a fake database over HTTP. */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
Object.assign(process.env, { NODE_ENV: 'test' });

test('4 topics over today AND yesterday are 4 playable episodes, not 8: below the minimum of 8 the station is NOT listed', async () => {
  const topics = ['world-update', 'tech-news', 'science-discoveries', 'gaming'];
  const rows: any[] = [];
  for (const date of ['2026-11-29', '2026-11-28']) for (const t of topics) rows.push({ id: `${t}-${date}-es`, topic_id: t, language: 'es', title: 't', audio_url: 'https://x/y.mp3', duration_seconds: 200, date, generated_at: date });
  const srv = http.createServer((_q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(rows)); });
  await new Promise<void>((r) => srv.listen(0, r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${(srv.address() as any).port}`; process.env.SUPABASE_SERVICE_KEY = 'x';
  try {
    const { buildStations, buildPlaylist } = await import('../languages/stations.ts');
    const controls: any = { publicList: async () => [], isEnabled: async () => false };
    const now = () => new Date('2026-11-29T12:00:00Z');
    const pl = await buildPlaylist('es', { controls, radioLanguages: ['es'], now });
    assert.equal(pl?.length, 4);
    const st = await buildStations({ controls, radioLanguages: ['es'], radioPlaylistMin: 8, now });
    assert.deepEqual(st.map((s) => s.code), ['en'], 'listed only when the playlist really has the minimum');
    const ok = await buildStations({ controls, radioLanguages: ['es'], radioPlaylistMin: 4, now });
    assert.deepEqual(ok.map((s) => s.code), ['en', 'es']);
  } finally { srv.close(); }
});
