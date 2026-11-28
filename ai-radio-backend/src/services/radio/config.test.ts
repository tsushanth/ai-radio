import test from 'node:test';
import assert from 'node:assert/strict';
import { readRadioConfig, langCapUsd, priorityOrder, HARD_CEILING_USD, toMicro, fromMicro } from './config.ts';

test('everything is OFF by default: no language, ceiling at the approved USD 2, Edge off', () => {
  const c = readRadioConfig({});
  assert.deepEqual(c.langs, []);
  assert.equal(c.dailyUsd, 2); assert.equal(c.killSwitch, false); assert.equal(c.edgeEnabled, false);
  assert.equal(c.langEpisodes, 12); assert.equal(c.topics.length, 12); assert.equal(c.playlistMin, 8);
});

test('the daily ceiling can be lowered but never raised above the owner-approved USD 2', () => {
  assert.equal(readRadioConfig({ RADIO_NONEN_DAILY_USD: '1.25' }).dailyUsd, 1.25);
  assert.equal(readRadioConfig({ RADIO_NONEN_DAILY_USD: '50' }).dailyUsd, HARD_CEILING_USD);
  assert.equal(readRadioConfig({ RADIO_NONEN_DAILY_USD: '0' }).dailyUsd, 0);
  assert.equal(readRadioConfig({ RADIO_NONEN_DAILY_USD: 'abc' }).dailyUsd, 2);
  assert.equal(readRadioConfig({ RADIO_NONEN_DAILY_USD: '-1' }).dailyUsd, 2);
});

test('RADIO_NONEN_LANGS: trimmed, lower-cased, deduplicated; unknown codes are ignored and reported, never enabled', () => {
  const c = readRadioConfig({ RADIO_NONEN_LANGS: ' ES, pt ,es,xx,de,,tlh ' });
  assert.deepEqual(c.langs, ['es', 'pt', 'de']);
  assert.deepEqual(c.ignored, ['xx', 'tlh']);
});

test('per-language ceilings: default, override, and never above the global ceiling', () => {
  const c = readRadioConfig({ RADIO_NONEN_LANG_USD: '0.4', RADIO_NONEN_LANG_CAPS_USD: 'es=0.6, pt=9 ,bad,de=x', RADIO_NONEN_DAILY_USD: '1' });
  assert.equal(langCapUsd(c, 'es'), 0.6); assert.equal(langCapUsd(c, 'pt'), 1); assert.equal(langCapUsd(c, 'fr'), 0.4);
});

test('kill switch, Edge flag, topics and voices', () => {
  const c = readRadioConfig({ RADIO_NONEN: 'OFF', RADIO_EDGE_TTS: 'on', RADIO_NONEN_TOPICS: 'world-update,nope,tech-news', RADIO_NONEN_VOICES: '{"es":["aria","kai"],"pt":["BAD VOICE","kai"]}' });
  assert.equal(c.killSwitch, true); assert.equal(c.edgeEnabled, true);
  assert.deepEqual(c.topics, ['world-update', 'tech-news']);
  assert.deepEqual(c.voices, { es: ['aria', 'kai'] });
  assert.equal(readRadioConfig({ RADIO_NONEN_VOICES: '{not json' }).voices && Object.keys(readRadioConfig({ RADIO_NONEN_VOICES: '{not json' }).voices).length, 0);
});

test('priority order follows the approved evidence order, unknown last, stable', () => {
  assert.deepEqual(priorityOrder(['hi', 'fr', 'es', 'sw', 'pt', 'de']), ['es', 'pt', 'de', 'fr', 'hi', 'sw']);
});

test('micro-USD conversions round-trip', () => { assert.equal(toMicro(0.5), 500000); assert.equal(fromMicro(2_000_000), 2); });
