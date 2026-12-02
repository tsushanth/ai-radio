import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NATIVE_PIPER_SPECS, nativePiperSpec, nativeScriptsEnabled, readExtraBatchConfig, extraLanguagesForTopic, prioritizeTopics,
} from './native-piper.ts';

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

test('default is off: no extra languages and the documented caps', () => {
  const c = readExtraBatchConfig(env({}));
  assert.deepEqual(c.languages, []);
  assert.equal(c.killed, false); assert.equal(c.dailyCapUsd, 15); assert.equal(c.maxEpisodes, 150); assert.equal(c.maxFailures, 8);
  for (const v of ['off', 'OFF', '0', 'false', ' ']) assert.deepEqual(readExtraBatchConfig(env({ BATCH_EXTRA_LANGUAGES: v })).languages, [], v);
});

test('es,pt,de is parsed in order, de-duplicated, never includes en or unknown languages', () => {
  assert.deepEqual(readExtraBatchConfig(env({ BATCH_EXTRA_LANGUAGES: 'es, pt,de,es,en,xx,ja' })).languages, ['es', 'pt', 'de']);
});

test('the kill switch empties the list; off values do not kill', () => {
  assert.deepEqual(readExtraBatchConfig(env({ BATCH_EXTRA_LANGUAGES: 'es,pt,de', BATCH_EXTRA_KILL: 'on' })).languages, []);
  assert.equal(readExtraBatchConfig(env({ BATCH_EXTRA_KILL: 'on' })).killed, true);
  assert.equal(readExtraBatchConfig(env({ BATCH_EXTRA_KILL: 'off' })).killed, false);
  assert.equal(readExtraBatchConfig(env({ BATCH_EXTRA_KILL: '0' })).killed, false);
  assert.deepEqual(readExtraBatchConfig(env({ BATCH_EXTRA_LANGUAGES: 'es', BATCH_EXTRA_KILL: '' })).languages, ['es']);
});

test('a language without a Piper voice is dropped from the batch', () => {
  assert.deepEqual(readExtraBatchConfig(env({ BATCH_EXTRA_LANGUAGES: 'es,pt,de', ON_DEMAND_LANGUAGES: 'es' })).languages, ['es']);
});

test('numeric settings: bad values fall back to the defaults', () => {
  const c = readExtraBatchConfig(env({ BATCH_EXTRA_DAILY_CAP_USD: 'abc', BATCH_EXTRA_MAX_EPISODES: '-5', BATCH_EXTRA_MAX_FAILURES: '0' }));
  assert.equal(c.dailyCapUsd, 15); assert.equal(c.maxEpisodes, 150); assert.equal(c.maxFailures, 8);
  const d = readExtraBatchConfig(env({ BATCH_EXTRA_DAILY_CAP_USD: '3.5', BATCH_EXTRA_MAX_EPISODES: '20', BATCH_EXTRA_MAX_FAILURES: '2' }));
  assert.equal(d.dailyCapUsd, 3.5); assert.equal(d.maxEpisodes, 20); assert.equal(d.maxFailures, 2);
});

test('NATIVE_SCRIPTS=off returns no native spec', () => {
  assert.equal(nativeScriptsEnabled(env({})), true);
  assert.equal(nativePiperSpec('pt', env({}))?.code, 'pt');
  assert.equal(nativePiperSpec('pt', env({ NATIVE_SCRIPTS: 'off' })), undefined);
  assert.equal(nativePiperSpec('en', env({})), undefined);
  assert.equal(nativePiperSpec('fr', env({})), undefined);
});

test('Portuguese uses two male hosts (both Piper pt voices are male); es and de keep one of each', () => {
  assert.deepEqual(NATIVE_PIPER_SPECS.pt.hostGenders, ['man', 'man']);
  assert.equal(NATIVE_PIPER_SPECS.es.hostGenders, undefined);
  assert.equal(NATIVE_PIPER_SPECS.de.hostGenders, undefined);
});

test('extraLanguagesForTopic: universal topics get all, listed topics only their languages, English-only none', () => {
  const x = ['es', 'pt', 'de'];
  assert.deepEqual(extraLanguagesForTopic(['all'], x), x);
  assert.deepEqual(extraLanguagesForTopic(undefined, x), x);
  assert.deepEqual(extraLanguagesForTopic(['es'], x), ['es']);
  assert.deepEqual(extraLanguagesForTopic(['es', 'pt', 'en'], x), ['es', 'pt']);
  assert.deepEqual(extraLanguagesForTopic(['ja', 'en'], x), []);
  assert.deepEqual(extraLanguagesForTopic(['en'], x), []);
  assert.deepEqual(extraLanguagesForTopic(['all'], []), []);
});

test('prioritizeTopics: launch topics first in launch order, then by category, stable, input not mutated', () => {
  const input = [
    { id: 'zzz', category: 'sports' }, { id: 'aaa', category: 'news' }, { id: 'tech-news', category: 'technology' },
    { id: 'world-update', category: 'news' }, { id: 'bbb', category: 'technology' }, { id: 'unknown', category: 'odd' },
  ];
  const copy = JSON.stringify(input);
  assert.deepEqual(prioritizeTopics(input).map((t) => t.id), ['world-update', 'tech-news', 'aaa', 'bbb', 'zzz', 'unknown']);
  assert.equal(JSON.stringify(input), copy);
});
