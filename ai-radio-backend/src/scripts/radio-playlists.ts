/**
 * Operator CLI for the non-English radio playlists (docs/RADIO_NONENGLISH.md). Nothing here runs by itself.
 *
 *   node dist/scripts/radio-playlists.js status                today's spend, ceiling, per-language episodes / chars / calls / USD / gate outcomes
 *   node dist/scripts/radio-playlists.js run [es pt ...] [--dry-run]    fill today's playlists now (same code as POST /batch/radio-playlists)
 *   node dist/scripts/radio-playlists.js pause "reason"        stop ALL non-English radio generation (stored episodes keep playing)
 *   node dist/scripts/radio-playlists.js resume
 *   node dist/scripts/radio-playlists.js feeds [es pt ...]     step 0: fetch every source feed of the language(s), count fresh items, language-ID them
 *   node dist/scripts/radio-playlists.js edge-voices [bn ...]  step 0: do the Edge voices named in the table exist? (public voice list, no key)
 *
 * On Fly: fly ssh console -a ai-radio-backend -C "node dist/scripts/radio-playlists.js status". Needs SUPABASE_URL and
 * SUPABASE_SERVICE_KEY for status / run / pause / resume. `feeds` and `edge-voices` need nothing.
 */
import { radioBudget } from '../services/radio/budget';
import { fillRadioPlaylists } from '../services/radio/fill';
import { RADIO_EVIDENCE_ORDER, getRadioLanguage } from '../services/radio/languages';
import { PUBLISHER_FEEDS, googleNewsSectionUrl } from '../services/languages/sources';
import { detectLanguage } from '../services/radio/checks';
import Parser from 'rss-parser';

const USAGE = 'usage: radio-playlists status | run [lang ...] [--dry-run] | pause [reason] | resume | feeds [lang ...] | edge-voices [lang ...]';

const fmt = (n: number) => n.toFixed(4);

export async function statusText(): Promise<string> {
  const s = await radioBudget.status();
  const c = s.config;
  const lines = [
    `Day ${s.day} (UTC). Booked USD ${fmt(s.bookedUsd)} (+ ${fmt(s.heldUsd)} held) of ceiling ${c.dailyUsd} (${(s.fraction * 100).toFixed(0)}%). ${s.tripped ? 'CEILING TRIPPED: no new generation until tomorrow.' : ''}`,
    `Switches: RADIO_NONEN ${c.killSwitch ? 'OFF (kill switch)' : 'on'}; operator pause ${s.control.paused ? `ON (${s.control.reason ?? 'no reason'})` : 'off'}; Edge TTS ${c.edgeEnabled ? 'ON' : 'off'}`,
    `Enabled languages (fill order): ${c.langs.length ? c.langs.join(', ') : 'none'}${c.ignored.length ? `   IGNORED (unknown): ${c.ignored.join(', ')}` : ''}`,
    '',
  ];
  for (const [l, r] of Object.entries(s.languages)) {
    lines.push(`${l.padEnd(4)} episodes ${r.episodes} (ok ${r.ok}, rejected by gates ${r.gateFail}, content-rejected ${r.rejected}, failed ${r.failed}, skipped ${r.skipped})  speech ${r.ttsChars} chars USD ${fmt(r.ttsUsd)}  script ${r.llmCalls} calls USD ${fmt(r.llmUsd)}  booked USD ${fmt(r.bookedUsd)}${r.tripped ? '  TRIPPED' : ''}`);
  }
  return lines.join('\n');
}

async function feedCheck(langs: string[]): Promise<string> {
  const parser = new Parser();
  const out: string[] = [];
  for (const code of langs) {
    const rl = getRadioLanguage(code);
    if (!rl) { out.push(`${code}: not a radio language`); continue; }
    const feeds = [...(PUBLISHER_FEEDS[code] ?? []).map((f) => ({ name: f.name, url: f.url })), ...(rl.spec.edition ? [{ name: 'Google News WORLD', url: googleNewsSectionUrl(rl.spec, 'WORLD') }] : [])];
    if (feeds.length === 0) out.push(`${code}: no feed configured (native topics will be skipped)`);
    for (const f of feeds) {
      try {
        const res = await fetch(f.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AudexaBot/1.0)' }, signal: AbortSignal.timeout(15_000), redirect: 'follow' });
        if (!res.ok) { out.push(`${code} ${f.name}: HTTP ${res.status}`); continue; }
        const feed = await parser.parseString(await res.text());
        const cutoff = Date.now() - 72 * 3600_000;
        const fresh = (feed.items ?? []).filter((i) => !i.isoDate || new Date(i.isoDate).getTime() >= cutoff);
        let agree = 0; let judged = 0;
        for (const i of fresh) { const top = detectLanguage(`${i.title ?? ''}. ${(i.contentSnippet ?? '').slice(0, 200)}`); if (top) { judged++; if (rl.radio.idCodes.includes(top)) agree++; } }
        out.push(`${code} ${f.name}: ${fresh.length} fresh items, language ID agrees on ${agree}/${judged}${fresh.length >= 3 && agree >= 3 ? '' : '   <-- FAILS the source gate'}`);
      } catch (e) { out.push(`${code} ${f.name}: ${e instanceof Error ? e.message.slice(0, 80) : 'error'}`); }
    }
  }
  return out.join('\n');
}

async function edgeVoices(langs: string[]): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { MsEdgeTTS } = require('msedge-tts') as typeof import('msedge-tts');
  const all = await new MsEdgeTTS().getVoices();
  const names = new Set(all.map((v) => v.ShortName));
  const out: string[] = [];
  for (const code of langs) {
    const rl = getRadioLanguage(code);
    const v = rl?.radio.edgeVoices;
    if (!v) { out.push(`${code}: no Edge voices in the table`); continue; }
    out.push(`${code}: ${v.map((n) => `${n} ${names.has(n) ? 'exists' : 'MISSING'}`).join(', ')}`);
  }
  return out.join('\n');
}

export async function runCommand(argv: string[]): Promise<string> {
  const [cmd, ...rest] = argv;
  const langs = rest.filter((a) => !a.startsWith('--')).map((a) => a.toLowerCase());
  switch (cmd) {
    case 'status': return statusText();
    case 'run': {
      const s = await fillRadioPlaylists({ languages: langs, dryRun: rest.includes('--dry-run') });
      if (s.stoppedBecause === 'no_matching_languages') throw new Error(`none of ${langs.join(', ')} is enabled in RADIO_NONEN_LANGS (nothing was run)`);
      return JSON.stringify(s, null, 2);
    }
    case 'pause': await radioBudget.operatorPause(true, rest.join(' ').trim() || 'operator pause'); return 'All non-English radio generation is paused. Stored episodes keep playing. Run "resume" to end it.';
    case 'resume': await radioBudget.operatorPause(false, null); return 'Non-English radio generation resumed (languages and budget unchanged).';
    case 'feeds': return feedCheck(langs.length ? langs : [...RADIO_EVIDENCE_ORDER]);
    case 'edge-voices': return edgeVoices(langs.length ? langs : ['bn', 'ur', 'fil', 'sw', 'ar', 'vi']);
    default: throw new Error(USAGE);
  }
}

async function main() {
  const needsDb = ['status', 'run', 'pause', 'resume'].includes(process.argv[2] ?? '');
  if (needsDb && (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY)) { console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY are required'); process.exit(1); }
  console.log(await runCommand(process.argv.slice(2)));
  process.exit(0);
}

if (require.main === module) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
