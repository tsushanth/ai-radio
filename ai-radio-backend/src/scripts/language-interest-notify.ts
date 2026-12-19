/**
 * Operator CLI for the "your language is now available" push (see docs/LANGUAGE_INTEREST.md). Nothing here is run by any job.
 *
 *   node dist/scripts/language-interest-notify.js dry-run cs [--cap N]    counts only: nothing is claimed, sent or written
 *   node dist/scripts/language-interest-notify.js send cs [--cap N]       sends, but ONLY while LANGUAGE_INTEREST_PUSH=on; otherwise it runs as a dry run and says so
 *
 * On Fly: fly ssh console -a ai-radio-backend -C "node dist/scripts/language-interest-notify.js dry-run cs".
 * The report has counts only: no user id, no address, no device token.
 */
import { createClient } from '@supabase/supabase-js';
import { runInterestNotify, type NotifyReport } from '../services/languages/interest-notify';

const USAGE = 'usage: language-interest-notify dry-run <lang> [--cap N] | send <lang> [--cap N]';

export function parseArgs(argv: string[]): { language: string; dryRun: boolean; cap?: number } {
  const [cmd, lang, ...rest] = argv;
  if ((cmd !== 'dry-run' && cmd !== 'send') || !lang || lang.startsWith('--')) throw new Error(USAGE);
  const i = rest.indexOf('--cap');
  const cap = i >= 0 ? Number(rest[i + 1]) : undefined;
  if (i >= 0 && (!Number.isInteger(cap) || (cap as number) < 0)) throw new Error('--cap needs a whole number');
  return { language: lang.toLowerCase(), dryRun: cmd === 'dry-run', ...(cap !== undefined ? { cap } : {}) };
}

export function formatReport(r: NotifyReport): string {
  const lines = [
    `${r.language}: ${r.mode}${r.forcedDryRun ? ' (send was asked for but LANGUAGE_INTEREST_PUSH is not on, so nothing was sent)' : ''}`,
    `  flag LANGUAGE_INTEREST_PUSH ${r.flagOn ? 'on' : 'off'}; language ${r.languageEnabled ? 'enabled' : 'NOT enabled'}; paused ${r.paused ?? 'no'}; push provider ${r.pushConfigured ? 'configured' : 'NOT configured'}`,
    `  cap ${r.cap}; rows ${r.rows}; ${r.mode === 'send' ? 'sent' : 'would send'} ${r.sent}; push off ${r.pushOff}; no device ${r.noDevice}; failed ${r.failed}`,
  ];
  if (r.stopped) lines.push(`  stopped: ${r.stopped}`);
  return lines.join('\n');
}

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) { console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY are required'); process.exit(1); }
  const args = parseArgs(process.argv.slice(2));
  const { productionNotifyDeps } = await import('../services/languages/interest-notify.runtime'); // loads the server config: only when run for real
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  console.log(formatReport(await runInterestNotify(productionNotifyDeps(db), args)));
}

if (require.main === module) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
