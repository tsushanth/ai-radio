import test from 'node:test';
import assert from 'node:assert/strict';
import { withUploadTimeout, UploadTimeoutError, saveFailedEpisode, isStaleGenerating, STALE_GENERATING_MS } from './episode-failure.ts';

test('a hung upload becomes an UploadTimeoutError (so the generator marks the episode failed)', async () => {
  const never = new Promise<{ error: null }>(() => {});
  await assert.rejects(withUploadTimeout(never, 20), (e: unknown) => e instanceof UploadTimeoutError && /Upload failed: timed out/.test((e as Error).message));
});

test('an upload that answers in time passes its result through', async () => {
  assert.deepEqual(await withUploadTimeout(Promise.resolve({ error: { message: 'Payload too large' } }), 1000), { error: { message: 'Payload too large' } });
});

test('a failing failed-write is reported, not thrown (the original error must still propagate)', async () => {
  const reports: Array<{ flow: string; ctx?: Record<string, string> }> = [];
  const ok = await saveFailedEpisode(async () => { throw new Error('db down'); }, 'topic_episode', 'ep-1', (flow, _e, ctx) => { reports.push({ flow, ctx }); });
  assert.equal(ok, false);
  assert.deepEqual(reports, [{ flow: 'topic_episode_mark_failed', ctx: { episode_id: 'ep-1' } }]);
  assert.equal(await saveFailedEpisode(async () => {}, 'topic_episode', 'ep-2', () => { throw new Error('should not report'); }), true);
});

test('only in-flight rows older than the limit are stale', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const old = new Date(now.getTime() - STALE_GENERATING_MS - 1000);
  const fresh = new Date(now.getTime() - 60_000);
  assert.equal(isStaleGenerating('generating', old, now), true);
  assert.equal(isStaleGenerating('researching', old.toISOString(), now), true);
  assert.equal(isStaleGenerating('generating', fresh, now), false);
  assert.equal(isStaleGenerating('completed', old, now), false);
  assert.equal(isStaleGenerating('failed', old, now), false);
  assert.equal(isStaleGenerating('generating', undefined, now), false);
});
