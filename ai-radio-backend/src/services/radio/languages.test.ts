import test from 'node:test';
import assert from 'node:assert/strict';
import { getRadioLanguage, radioLanguageCodes, RADIO_EVIDENCE_ORDER, requireRadioLanguage, asLanguageSpec } from './languages.ts';
import { NEW_LANGUAGES, getLanguageSpec } from '../languages/registry.ts';
import { PUBLISHER_FEEDS } from '../languages/sources.ts';
import { buildSystemPrompt, numberRule } from '../languages/script.ts';

test('the approved evidence order: es pt de fr first, then ru id tr hi it ja, ar vi later, bn ur fil sw last', () => {
  assert.deepEqual([...RADIO_EVIDENCE_ORDER], ['es', 'pt', 'de', 'fr', 'ru', 'id', 'tr', 'hi', 'it', 'ja', 'ar', 'vi', 'bn', 'ur', 'fil', 'sw']);
  assert.equal(radioLanguageCodes().length, 16);
});

test('every radio language has a complete spec and radio attributes', () => {
  for (const code of RADIO_EVIDENCE_ORDER) {
    const rl = getRadioLanguage(code)!;
    assert.ok(rl, code);
    assert.equal(rl.spec.code, code);
    assert.equal(rl.spec.hosts.length, 2); assert.ok(rl.spec.hosts[0] !== rl.spec.hosts[1]);
    assert.ok(rl.spec.sentenceCap > 0 && rl.spec.maxTokens >= 3500, code);
    assert.ok(rl.radio.idCodes.length > 0, code);
    if (rl.radio.edgeVoices) assert.equal(rl.radio.edgeVoices.length, 2);
    assert.ok(rl.radio.paceBand[0] < rl.radio.paceBand[1]);
    assert.match(rl.spec.dateLocale, /^[a-z]{2,3}(-|$)/);
  }
});

test('the 9 languages the radio had no script setup for (ru id tr ar bn ur vi fil sw) now build a prompt in their own language', () => {
  for (const code of ['ru', 'id', 'tr', 'ar', 'bn', 'ur', 'vi', 'fil', 'sw']) {
    const rl = requireRadioLanguage(code);
    const topic = { id: 'world-update', name: 'World Update', targetDurationMinutes: 4, promptContext: 'x' } as any;
    const p = buildSystemPrompt(topic, asLanguageSpec(rl.spec), 'native', 'World Update');
    assert.ok(p.includes(rl.spec.name) && p.includes(rl.spec.hosts[0]) && p.includes(rl.spec.hosts[1]), code);
    assert.ok(p.includes(numberRule(asLanguageSpec(rl.spec))), `${code} spells numbers as words`);
    assert.ok(!/Alex|Jordan|Audexa/.test(p), `${code} has no English host names or station boilerplate`);
  }
});

test('es pt de fr it are NOT added to the podcast registry (that would switch their existing on-demand episodes to the flag-gated pipeline)', () => {
  for (const c of ['es', 'pt', 'de', 'fr', 'it']) { assert.equal(getLanguageSpec(c), undefined, c); assert.ok(!NEW_LANGUAGES.some((l) => l.code === c)); assert.ok(getRadioLanguage(c)); }
});

test('engines: CPU voices for es pt de fr ru id tr hi it ja; ar vi studio with Edge fallback; bn ur fil sw Edge-only pilots', () => {
  for (const c of ['es', 'pt', 'de', 'fr', 'ru', 'id', 'tr', 'hi', 'it', 'ja']) { const r = getRadioLanguage(c)!.radio; assert.equal(r.engine, 'readaloud'); assert.equal(r.tier, 'cpu'); assert.equal(r.edgeFallback, false, `${c} has a CPU voice: no Edge`); }
  for (const c of ['ar', 'vi']) { const r = getRadioLanguage(c)!.radio; assert.equal(r.engine, 'readaloud'); assert.equal(r.tier, 'studio'); assert.equal(r.edgeFallback, true); assert.equal(r.edgeVoices!.length, 2); }
  for (const c of ['bn', 'ur', 'fil', 'sw']) { const r = getRadioLanguage(c)!.radio; assert.equal(r.engine, 'edge'); assert.equal(r.tier, 'edge'); assert.equal(r.edgeVoices!.length, 2); assert.equal(r.group, 'pilot'); }
});

test('native-topic sources exist: a publisher feed or a Google News edition for every language except where none works (fil: translate topics only)', () => {
  for (const c of RADIO_EVIDENCE_ORDER) {
    const rl = getRadioLanguage(c)!;
    const has = (PUBLISHER_FEEDS[c]?.length ?? 0) > 0 || !!rl.spec.edition;
    if (c === 'fil') assert.equal(has, false); else assert.ok(has, c);
  }
});

test('unknown languages fail loudly', () => { assert.throws(() => requireRadioLanguage('xx')); assert.equal(getRadioLanguage('xx'), undefined); });
