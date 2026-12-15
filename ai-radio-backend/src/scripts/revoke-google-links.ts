/**
 * Removes the Google tokens stored before Gmail linking ended. DRY RUN unless --apply is given. Steps and warnings:
 * docs/GMAIL-REMOVAL.md. Prints counts only, never an address or a token.
 *
 *   node dist/scripts/revoke-google-links.js [--apply] [--keep-grant=file]
 *
 * --keep-grant: a file of email addresses, one per line, whose row is deleted WITHOUT revoking at Google (people who also use
 * TidyMail: a revoke covers the whole Google Cloud project, so it would disconnect TidyMail too).
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

export interface Row { id: string; user_email: string; oauth_email: string | null; refresh_token: string | null }
export type Outcome = 'revoked' | 'already_invalid' | 'no_refresh_token' | 'kept_grant' | 'failed';

const norm = (e: string | null) => (e ?? '').trim().toLowerCase();

/** A row is deleted unless Google could not be asked: then it stays, so a second run can try again. */
export async function processRow(
  row: Row, keep: Set<string>, revoke: (token: string) => Promise<number>, remove: (id: string) => Promise<void>,
): Promise<Outcome> {
  let outcome: Outcome;
  if (keep.has(norm(row.user_email)) || keep.has(norm(row.oauth_email))) outcome = 'kept_grant';
  else if (!row.refresh_token) outcome = 'no_refresh_token'; // only an access token that ran out after an hour
  else {
    const status = await revoke(row.refresh_token).catch(() => 0);
    if (status === 200) outcome = 'revoked';
    else if (status === 400) outcome = 'already_invalid';
    else return 'failed';
  }
  await remove(row.id);
  return outcome;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const keepFile = process.argv.find((a) => a.startsWith('--keep-grant='))?.slice('--keep-grant='.length);
  const keep = new Set((keepFile ? readFileSync(keepFile, 'utf8').split('\n') : []).map(norm).filter(Boolean));
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!);
  const { data, error } = await db.from('linked_accounts').select('id, user_email, oauth_email, refresh_token').eq('provider', 'google').limit(1000);
  if (error) throw new Error(error.message);
  const counts: Partial<Record<Outcome, number>> = {};
  for (const row of data as Row[]) {
    const o = await processRow(
      row, keep,
      async (token) => (apply
        ? (await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10_000) })).status
        : 200),
      async (id) => {
        if (!apply) return;
        const { error: e } = await db.from('linked_accounts').delete().eq('id', id);
        if (e) throw new Error(e.message);
      },
    );
    counts[o] = (counts[o] ?? 0) + 1;
  }
  console.log(`${apply ? 'APPLIED' : 'DRY RUN, nothing changed'}: ${data.length} rows`, counts);
}

if (require.main === module) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
