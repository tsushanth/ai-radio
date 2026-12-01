/** Shared fixtures for the radio tests: mocked model, sources and speech API (no network, no spend, no key). */
import assert from 'node:assert/strict';
import { RadioBudget, MemoryRadioStore } from './budget.ts';
import { readRadioConfig } from './config.ts';
import { ReadAloudClient } from '../languages/tts.ts';
import { PARAGRAPH, ENGLISH, makeScript } from './samples.fixture.ts';
import { estimateEpisodeMicro } from './pipeline.ts';
import type { TextResult } from '../../lib/llmText.ts';

export const topic = (id = 'world-update') => ({ id, name: 'World Update', description: 'd', icon: '', color: '', category: 'news', sources: [], promptContext: 'x', targetDurationMinutes: 4, isActive: true, languages: ['all'] }) as any;
export const es = PARAGRAPH.es.split('. ');
export const nativeStories = [{ title: es[0], source: 'BBC Mundo', sourceType: 'rss' }, { title: es[1], source: 'DW', sourceType: 'rss' }, { title: es[2], source: 'DW', sourceType: 'rss' }] as any;
export const englishStories = [{ title: ENGLISH, source: 'X', sourceType: 'rss' }, { title: ENGLISH + ' 2', source: 'Y', sourceType: 'rss' }, { title: ENGLISH + ' 3', source: 'Z', sourceType: 'rss' }] as any;
export const scriptOf = (lang: string, text?: string) => JSON.stringify(makeScript(lang, 10, text ?? PARAGRAPH[lang]));
const LANG_BY_NAME: Record<string, string> = { Spanish: 'es', Portuguese: 'pt', German: 'de', French: 'fr', Russian: 'ru', Italian: 'it' };
export const SR = 24000;
/** PCM of `seconds` at -20 dBFS RMS */
export const tone = (seconds: number) => { const b = Buffer.alloc(Math.round(SR * seconds) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(4634 * Math.sin((2 * Math.PI * 220 * i) / SR)), i * 2); return b; };

export function setup(o: { env?: Record<string, string>; stories?: any; stage?: 'native' | 'english'; script?: string; cps?: number; silent?: boolean; key?: string | undefined; ceiling?: string; llmCapped?: boolean; now?: () => Date } = {}) {
  const env = { RADIO_NONEN_LANGS: 'es,pt,bn', RADIO_NONEN_DAILY_USD: o.ceiling ?? '2', ...o.env };
  const config = readRadioConfig(env);
  const store = new MemoryRadioStore();
  const reports: Array<{ flow: string; ctx: Record<string, string> }> = [];
  const budget = new RadioBudget({ store, config: () => config, now: o.now ?? (() => new Date('2026-11-29T10:00:00Z')), report: (flow, _e, ctx) => { reports.push({ flow, ctx: ctx ?? {} }); }, log: () => {} });
  const calls = { model: 0, stories: 0, speech: [] as string[] };
  const fetchImpl = (async (_u: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)); calls.speech.push(body.text);
    return new Response(o.silent ? Buffer.alloc(SR * 2 * Math.ceil(body.text.length / 14)) : tone(body.text.length / (o.cps ?? 14)), { status: 200 });
  }) as unknown as typeof fetch;
  const deps = {
    budget, config, log: () => {},
    assertLlm: async () => { if (o.llmCapped) throw Object.assign(new Error('cap'), { code: 'llm_daily_cap' }); },
    fetchStories: async (_t: any, spec: any) => { calls.stories++; return { stories: o.stories ?? (PARAGRAPH[spec.code] ?? PARAGRAPH.es).split(/(?<=[.。])\s*/u).filter(Boolean).map((t) => ({ title: t, source: 'BBC', sourceType: 'rss' })), sourceLanguage: o.stage ?? ('native' as const), via: 'google' as const, totalSources: 1, successfulSources: 1 }; },
    generate: async (req: any): Promise<TextResult> => { calls.model++; const code = LANG_BY_NAME[/dialogue in (.+?) \(/.exec(req.system ?? '')?.[1] ?? ''] ?? 'es'; return { text: o.script ?? scriptOf(code), inputTokens: 1, outputTokens: 1, provider: 'openrouter', model: 'm', costUsd: 0.002, truncated: false }; },
    engine: { env: ('key' in o ? (o.key ? { RADIO_READALOUD_API_KEY: o.key } : {}) : { RADIO_READALOUD_API_KEY: 'k' }), readaloud: (h: any) => new ReadAloudClient({ format: 'pcm', apiKey: () => ('key' in o ? o.key : 'k'), fetchImpl, sleep: async () => {}, maxConcurrent: 2, ...h }) },
  };
  const reserve = async (lang = 'es') => { const r = await budget.reserveEpisode(lang, estimateEpisodeMicro(config, 'cpu', topic())); assert.ok(!('reason' in r), JSON.stringify(r)); return r as any; };
  return { deps, budget, store, calls, reserve, reports };
}

