import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFailure, recordOndemandFailure, setOndemandFailureSink, toRow, ONDEMAND_STAGES } from './ondemandFailures';

test('toRow keeps only well-formed values: free text, ids and addresses cannot get into a row', () => {
  const r = toRow({
    kind: 'topic', language: 'ja', topicId: 'anime-manga', stage: 'gate', causeCode: 'topic_not_offered', httpStatus: 400, durationMs: 12.6, retryCount: 1,
  });
  assert.deepEqual(r, { kind: 'topic', language: 'ja', topic_id: 'anime-manga', stage: 'gate', cause_code: 'topic_not_offered', http_status: 400, duration_ms: 13, retry_count: 1 });
  const dirty = toRow({
    kind: 'ask', language: 'My own words', topicId: 'a b@c.d', stage: 'whatever' as any, causeCode: 'Has Spaces And Text', httpStatus: 99999, durationMs: -5, retryCount: 99,
  });
  assert.deepEqual(dirty, { kind: 'ask', language: null, topic_id: null, stage: 'unknown', cause_code: 'unknown', http_status: null, duration_ms: 0, retry_count: 20 });
  assert.equal(toRow({ kind: 'other' as any, stage: 'gate', causeCode: 'x' }), null);
});

test('classifyFailure maps the known failures to a stage and a stable cause, and never reads message details', () => {
  const cases: Array<[unknown, string, string]> = [
    [Object.assign(new Error('x'), { code: 'language_denied', denial: { reason: 'topic_not_offered', status: 'unavailable' } }), 'gate', 'topic_not_offered'],
    [Object.assign(new Error('x'), { code: 'language_denied', denial: { reason: 'tts_breaker', status: 'paused' } }), 'gate', 'language_paused'],
    [Object.assign(new Error('x'), { code: 'llm_daily_cap' }), 'cap', 'llm_budget'],
    [new Error('No content found for this topic. Please try again later.'), 'sources', 'no_content'],
    [new Error('All 3 content sources are temporarily unavailable. Please try again later.'), 'sources', 'sources_down'],
    [Object.assign(new Error('x'), { code: 'language_paused' }), 'tts', 'tts_breaker'],
    [Object.assign(new Error('x'), { code: 'tts_unavailable', reason: 'out_of_credits' }), 'tts', 'tts_out_of_credits'],
    [new Error('Failed to parse script JSON'), 'script', 'script_parse'],
    [new Error("Expected ',' or '}' after property value in JSON at position 1662"), 'script', 'script_parse'],
    [new Error('Failed to synthesize any segments: all segments failed'), 'tts', 'tts_failed'],
    [new Error('Too many speech pieces failed: 2/17'), 'tts', 'tts_failed'],
    [new Error('Upload failed: Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON'), 'upload', 'upload_failed'],
    [new Error('Failed to save episode: TypeError: fetch failed'), 'save', 'save_failed'],
    [new Error('The operation timed out'), 'unknown', 'timeout'],
    [new Error('something nobody has seen before'), 'unknown', 'unknown'],
    ['not an error', 'unknown', 'unknown'],
    [null, 'unknown', 'unknown'],
  ];
  for (const [err, stage, cause] of cases) {
    const c = classifyFailure(err);
    assert.deepEqual([c.stage, c.causeCode], [stage, cause], String(err));
    assert.ok((ONDEMAND_STAGES as readonly string[]).includes(c.stage));
  }
});

test('recordOndemandFailure writes one log line and one row, and never throws (a broken sink included)', async () => {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => { lines.push(a.join(' ')); };
  const rows: unknown[] = [];
  try {
    setOndemandFailureSink((r) => { rows.push(r); });
    recordOndemandFailure({ kind: 'deep_dive', language: 'en', stage: 'queue', causeCode: 'busy', httpStatus: 429, durationMs: 5 });
    setOndemandFailureSink(() => Promise.reject(new Error('db down')));
    recordOndemandFailure({ kind: 'topic', stage: 'unknown', causeCode: 'unknown' });
    setOndemandFailureSink(() => { throw new Error('sync boom'); });
    recordOndemandFailure({ kind: 'topic', stage: 'unknown', causeCode: 'unknown' });
    recordOndemandFailure({ kind: 'nope' as any, stage: 'gate', causeCode: 'x' }); // invalid: ignored
    await new Promise((r) => setImmediate(r));
  } finally {
    console.log = orig;
    setOndemandFailureSink(null);
  }
  assert.equal(rows.length, 1);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^\[ondemand_failure\] kind=deep_dive lang=en topic=- stage=queue cause=busy http=429 ms=5 retry=0$/);
});
