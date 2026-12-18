/**
 * Keeps an episode from sitting in 'generating' / 'researching' forever when its audio upload fails or hangs:
 * - withUploadTimeout: a storage upload that never answers becomes an error, so the generator's catch marks the row 'failed'.
 * - saveFailedEpisode: the 'failed' write itself is best effort; if it throws, the original error still propagates and the
 *   failure is reported (the stuck-row reaper then cleans the row up later).
 * - isStaleGenerating: a 'generating' row whose run died (deploy, machine stop) is treated as failed on read, so the next request retries.
 */
import { reportFailure, type FailureReporter } from '../../lib/failureReporter';

export const UPLOAD_TIMEOUT_MS = 120_000;
export const STALE_GENERATING_MS = 30 * 60_000;

export class UploadTimeoutError extends Error {
  constructor(ms: number) {
    super(`Upload failed: timed out after ${Math.round(ms / 1000)}s`);
    this.name = 'UploadTimeoutError';
  }
}

export async function withUploadTimeout<T>(work: PromiseLike<T>, ms: number = UPLOAD_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new UploadTimeoutError(ms)), ms); });
  try {
    return await Promise.race([Promise.resolve(work), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function saveFailedEpisode(
  save: () => Promise<void>,
  flow: string,
  episodeId: string,
  report: FailureReporter = reportFailure,
): Promise<boolean> {
  try {
    await save();
    return true;
  } catch (e) {
    console.error(`[${flow}] could not mark episode ${episodeId} failed:`, e instanceof Error ? e.message : e);
    report(`${flow}_mark_failed`, e, { episode_id: episodeId });
    return false;
  }
}

export function isStaleGenerating(status: string, updatedAt: Date | string | undefined, now: Date = new Date(), staleMs: number = STALE_GENERATING_MS): boolean {
  if (status !== 'generating' && status !== 'researching' && status !== 'pending') return false;
  if (!updatedAt) return false;
  const t = updatedAt instanceof Date ? updatedAt.getTime() : Date.parse(updatedAt);
  return Number.isFinite(t) && now.getTime() - t > staleMs;
}
