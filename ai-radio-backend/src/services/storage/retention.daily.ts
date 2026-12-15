/**
 * Daily deletion of old topic episode audio. OFF unless AUDIO_RETENTION_DAILY is exactly `on`.
 * The rules (age, the newest of each topic always kept, at most AUDIO_RETENTION_MAX_DELETES per run) are in retention.ts.
 */
import { formatReport, readRetentionConfig, runRetention, type RetentionReport, type RetentionStore } from './retention';

export const dailyRetentionEnabled = (e: NodeJS.ProcessEnv = process.env) => (e.AUDIO_RETENTION_DAILY ?? '').trim().toLowerCase() === 'on';

type Report = (flow: string, err: unknown) => void;

/** One run. Null when switched off. A failure is reported, never thrown. */
export async function runDailyRetention(store: () => RetentionStore, report: Report, e: NodeJS.ProcessEnv = process.env): Promise<RetentionReport | null> {
  if (!dailyRetentionEnabled(e)) return null;
  try {
    const r = await runRetention(store(), { apply: true, config: readRetentionConfig(e) });
    console.log(formatReport(r));
    if (r.applied?.failed) report('audio_retention', new Error(`${r.applied.failed} audio files could not be deleted`));
    return r;
  } catch (err) {
    report('audio_retention', err);
    return null;
  }
}

/** First run 20 minutes after start, then daily. The switch is read at each run. */
export function startDailyRetention(store: () => RetentionStore, report: Report): void {
  const t = setTimeout(() => {
    void runDailyRetention(store, report);
    setInterval(() => void runDailyRetention(store, report), 86_400_000).unref();
  }, 20 * 60 * 1000);
  t.unref();
}
