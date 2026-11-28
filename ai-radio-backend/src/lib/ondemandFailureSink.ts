/**
 * Production wiring for lib/ondemandFailures.ts: inserts each record into ondemand_generation_failures with the service key.
 * If the table does not exist yet (migration 020 not applied) the insert error is swallowed after one warning; the log line is
 * still written, so nothing breaks and nothing is lost from the logs.
 */
import { createClient } from '@supabase/supabase-js';
import { setOndemandFailureSink, type OndemandFailureRow } from './ondemandFailures';

let warned = false;

export function installOndemandFailureSink(url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY): boolean {
  if (!url || !key) return false;
  const db = createClient(url, key);
  setOndemandFailureSink(async (row: OndemandFailureRow) => {
    const { error } = await db.from('ondemand_generation_failures').insert(row);
    if (error && !warned) {
      warned = true;
      console.warn(`[ondemand_failure] could not store records (is migration 020 applied?): code=${error.code ?? '-'}`);
    }
  });
  return true;
}
