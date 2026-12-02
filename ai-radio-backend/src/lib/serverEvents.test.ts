import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServerEventRow, emitServerEvent, serverEventSink, SERVER_INSTALL_ID } from './serverEvents';

test('a server event row is marked platform server and is_test, so analytics_events_real leaves it out', () => {
  const row = buildServerEventRow('srv_lang_episode', { language: 'es', topic_id: 'ai-ml', outcome: 'ok', ms: 85000, long: 'x'.repeat(200) }, new Date('2026-12-02T05:30:00Z'));
  assert.equal(row.platform, 'server');
  assert.equal(row.is_test, true);
  assert.equal(row.install_id, SERVER_INSTALL_ID);
  assert.equal(row.day, '2026-12-02');
  assert.equal((row.props as Record<string, unknown>).long, 'x'.repeat(64));
});

test('the platform value the row carries is one the database check allows after migration 021', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'migrations', '021_analytics_platform_server.sql'), 'utf8');
  assert.match(sql, /'server'::text/);
});

test('a failing sink never throws into the caller', async () => {
  const seen: string[] = [];
  serverEventSink.override = async (r) => { seen.push(String(r.name)); throw new Error('insert refused: 23514'); };
  try {
    assert.doesNotThrow(() => emitServerEvent('srv_lang_spend', { spent_usd: 0.5 }));
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(seen, ['srv_lang_spend']);
  } finally {
    delete serverEventSink.override;
  }
});
