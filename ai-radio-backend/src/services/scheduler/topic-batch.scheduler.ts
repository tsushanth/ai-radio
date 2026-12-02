/**
 * Topic Batch Scheduler
 * Pre-generates daily episodes for all active topics
 * Triggered by Cloud Scheduler or manual API call
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from '../../config/environment';
import { topicsService } from '../supabase/topics.service';
import { isGeneratableTopic, languagesForTopic } from './batch-languages';
import { topicPodcastGenerator } from '../content/topic.generator';
import type { TopicDefinition } from '../../types/topics';
import { reportFailure } from '../../lib/failureReporter';
import { llmBudget, isBudgetRefusal } from '../../lib/llmBudget';
import { summarizeBatch, runStatusFor, reportBatchHealth } from './batch-health';
import { reapStuckRows } from './stuck-reaper';
import { extraLanguagesForTopic, prioritizeTopics, readExtraBatchConfig, type ExtraBatchConfig } from '../languages/native-piper';
import { countExtraEpisodesToday, langSpend, spendSummaryLine } from '../../lib/langSpend';
import { emitServerEvent } from '../../lib/serverEvents';
import { classifyReason } from './batch-health';
import { PiperBusyError } from '../tts/piper.client';

interface TopicResult {
  topicId: string;
  topicName: string;
  success: boolean;
  isNew: boolean;
  skipped: boolean;
  durationSeconds?: number;
  error?: string;
}

interface ExtraResult {
  topicId: string;
  language: string;
  success: boolean;
  isNew: boolean;
  skipped: boolean;
  code?: string;
}

/** Alert when more than this share of the extra-language episodes of a run failed (with at least 10 attempted). */
const FAILED_SHARE_ALERT_EXTRA = 0.3;

interface BatchResult {
  batchId: string;
  status: 'completed' | 'failed';
  startedAt: Date;
  completedAt: Date;
  totalTopics: number;
  successful: number;
  failed: number;
  skipped: number;
  results: TopicResult[];
  triggerSource: string;
}

export class TopicBatchScheduler {
  private supabase: SupabaseClient | null = null;
  private readonly CONCURRENCY = 3;
  private readonly MAX_RETRIES = 2;
  private readonly TABLE = 'batch_generation_runs';

  constructor() {
    if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
      this.supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY);
    }
  }

  /**
   * Generate episodes for all active topics
   */
  async generateAllTopics(
    batchId: string,
    triggerSource: string = 'scheduler'
  ): Promise<BatchResult> {
    const startedAt = new Date();
    const topics = await topicsService.getTopics();
    const results: TopicResult[] = [];

    console.log(`[BatchScheduler] Starting batch ${batchId}: ${topics.length} topics`);

    // Daily LLM budget already used up: the batch skips (recorded as a completed run with every topic skipped; as elsewhere, skipped topics count as successful, so the "batch did not run"
    // invariant stays quiet; the cap itself has already sent its own alert). Nothing is generated until the next UTC day.
    if (await llmBudget.refusal('topic_script')) {
      console.warn(`[BatchScheduler] Batch ${batchId} skipped: the daily LLM budget is used up`);
      const completedAt = new Date();
      await this.saveBatchRun({
        id: batchId, status: 'completed', startedAt, completedAt, totalTopics: topics.length, successful: topics.length, failed: 0,
        skipped: topics.length, results: JSON.stringify([{ note: 'llm_daily_cap' }]), triggerSource,
      });
      return { batchId, status: 'completed', startedAt, completedAt, totalTopics: topics.length, successful: topics.length, failed: 0, skipped: topics.length, results: [], triggerSource };
    }

    // Clean up rows that an earlier crash/deploy left 'running' / 'generating' (never throws; capped per pass)
    await reapStuckRows(this.supabase, reportFailure);

    // Save initial batch record
    await this.saveBatchRun({
      id: batchId,
      status: 'running',
      startedAt,
      totalTopics: topics.length,
      triggerSource,
    });

    // Process topics in batches of CONCURRENCY
    for (let i = 0; i < topics.length; i += this.CONCURRENCY) {
      if (await llmBudget.refusal('topic_script')) {
        // the cap was reached during this run: leave the rest for tomorrow instead of failing and retrying each one
        for (const t of topics.slice(i)) results.push({ topicId: t.id, topicName: t.name, success: true, isNew: false, skipped: true });
        console.warn(`[BatchScheduler] Daily LLM budget reached: ${topics.length - i} topics skipped`);
        break;
      }
      const batch = topics.slice(i, i + this.CONCURRENCY);
      console.log(
        `[BatchScheduler] Processing batch ${Math.floor(i / this.CONCURRENCY) + 1}: ${batch.map(t => t.id).join(', ')}`
      );

      const batchResults = await Promise.allSettled(
        batch.map(topic => this.generateForTopic(topic))
      );

      for (let j = 0; j < batchResults.length; j++) {
        const result = batchResults[j];
        if (result.status === 'fulfilled') {
          results.push(result.value);
        } else {
          results.push({
            topicId: batch[j].id,
            topicName: batch[j].name,
            success: false,
            isNew: false,
            skipped: false,
            error: result.reason?.message || 'Unknown error',
          });
        }
      }
    }

    // Retry failed topics
    const failed = results.filter(r => !r.success && !r.skipped);
    if (failed.length > 0) {
      console.log(`[BatchScheduler] Retrying ${failed.length} failed topics...`);
      await this.retryFailed(failed, results, topics);
    }

    const completedAt = new Date();
    const successful = results.filter(r => r.success).length;
    const finalFailed = results.filter(r => !r.success && !r.skipped).length;
    const skipped = results.filter(r => r.skipped).length;

    // 'failed' only when more than half of the attempted topics failed (DB check allows running/completed/failed only)
    const health = summarizeBatch(results);

    const batchResult: BatchResult = {
      batchId,
      status: runStatusFor(health),
      startedAt,
      completedAt,
      totalTopics: topics.length,
      successful,
      failed: finalFailed,
      skipped,
      results,
      triggerSource,
    };

    // Update batch record
    await this.saveBatchRun({
      id: batchId,
      status: batchResult.status,
      startedAt,
      completedAt,
      totalTopics: topics.length,
      successful,
      failed: finalFailed,
      skipped,
      results: JSON.stringify(results),
      triggerSource,
    });

    // Failure signal: one aggregate alert above 20% failed, plus one per failure class (fire-and-forget)
    reportBatchHealth(health, triggerSource, reportFailure);

    const durationMs = completedAt.getTime() - startedAt.getTime();
    console.log(
      `[BatchScheduler] Batch ${batchId} complete in ${(durationMs / 1000).toFixed(1)}s: ` +
      `${successful} success, ${finalFailed} failed, ${skipped} skipped`
    );

    // Extra languages (es, pt, de) run AFTER the English batch is finished and saved, so they can never delay or fail it.
    try {
      await this.generateExtraLanguages(batchId, topics, triggerSource);
    } catch (error) {
      console.error('[LangBatch] extra-language phase threw (English batch unaffected):', error instanceof Error ? error.message : error);
      reportFailure('lang_batch_error', new Error('Extra-language batch phase threw'), { source: String(triggerSource).slice(0, 40) });
    }

    return batchResult;
  }


  /**
   * Second phase: the same topics in the extra languages (BATCH_EXTRA_LANGUAGES, default off; fly.toml sets es,pt,de), top topics first.
   * Hard stops, checked before every group of episodes: the kill switch, the daily dollar cap and episode cap (all extra-language
   * generation counts, taps included), the shared LLM budget, and N failures in this run. Never throws into the English batch.
   */
  private async generateExtraLanguages(batchId: string, topics: TopicDefinition[], triggerSource: string): Promise<void> {
    const cfg = readExtraBatchConfig();
    if (cfg.killed) { console.log('[LangBatch] BATCH_EXTRA_KILL is on: extra languages skipped'); return; }
    if (cfg.languages.length === 0) return;

    const jobs: Array<{ topic: TopicDefinition; language: string }> = [];
    for (const t of prioritizeTopics(topics)) for (const language of extraLanguagesForTopic(t.languages, cfg.languages)) jobs.push({ topic: t, language });
    if (jobs.length === 0) return;

    const startedAt = new Date();
    const rowId = `${batchId}-x`;
    console.log(`[LangBatch] ${batchId}: ${jobs.length} episodes planned in ${cfg.languages.join(',')} (cap $${cfg.dailyCapUsd}/day, ${cfg.maxEpisodes} episodes, stop after ${cfg.maxFailures} failures)`);
    await this.saveBatchRun({ id: rowId, status: 'running', startedAt, totalTopics: jobs.length, triggerSource: 'batch-extra' });

    const results: ExtraResult[] = [];
    let failures = 0;
    let stopped: string | undefined;

    const gate = async (): Promise<string | undefined> => {
      if (failures >= cfg.maxFailures) return 'max_failures';
      const stored = await countExtraEpisodesToday(this.supabase, cfg.languages);
      const g = langSpend.canStart(readExtraBatchConfig(), stored ?? 0);
      if (g.ok === false) return g.reason;
      if (await llmBudget.refusal('topic_script')) return 'llm_budget';
      return undefined;
    };

    const runJobs = async (list: typeof jobs, into: ExtraResult[]): Promise<void> => {
      for (let i = 0; i < list.length && !stopped; i += this.CONCURRENCY) {
        stopped = await gate();
        if (stopped) break;
        const chunk = list.slice(i, i + this.CONCURRENCY);
        const settled = await Promise.all(chunk.map(j => this.generateOneExtra(j.topic, j.language)));
        for (const r of settled) { into.push(r); if (!r.success && !r.skipped) failures++; }
      }
    };

    await runJobs(jobs, results);

    // one retry pass for failures (not when a hard stop fired), after a pause that lets a busy voice server finish its call
    const failedJobs = jobs.filter(j => results.some(r => r.topicId === j.topic.id && r.language === j.language && !r.success && !r.skipped));
    if (!stopped && failedJobs.length > 0) {
      await this.sleep(failedJobs.some(j => results.find(r => r.topicId === j.topic.id && r.language === j.language)?.code === 'piper_busy') ? 60_000 : 10_000);
      const retried: ExtraResult[] = [];
      await runJobs(failedJobs, retried);
      for (const r of retried) {
        const idx = results.findIndex(x => x.topicId === r.topicId && x.language === r.language);
        if (idx !== -1) results[idx] = r;
      }
    }

    const finalFailed = results.filter(r => !r.success && !r.skipped).length;
    const made = results.filter(r => r.success && r.isNew).length;
    const skipped = results.filter(r => r.skipped).length;
    const stored = await countExtraEpisodesToday(this.supabase, cfg.languages);
    const tally = langSpend.snapshot();
    const line = spendSummaryLine(tally, cfg, stored ?? undefined);
    console.log(`${line} planned=${jobs.length} made=${made} skipped=${skipped} failed=${finalFailed}${stopped ? ` STOPPED=${stopped}` : ''}`);

    const spent = tally.llmUsd + tally.infraUsd;
    emitServerEvent('srv_lang_spend', {
      spent_usd: Number(spent.toFixed(4)), cap_usd: cfg.dailyCapUsd, episodes: tally.episodes, failures: tally.failures,
      planned: jobs.length, made, failed: finalFailed, stopped: stopped ?? null,
    });
    if (stopped && stopped !== 'killed') {
      reportFailure('lang_batch_stopped', new Error(`Extra-language batch stopped early: ${stopped}`), { reason: stopped, made: String(made), failed: String(finalFailed), spent_usd: spent.toFixed(3), cap_usd: String(cfg.dailyCapUsd) });
    } else if (cfg.dailyCapUsd > 0 && spent >= cfg.dailyCapUsd * 0.8) {
      reportFailure('lang_batch_spend_80pct', new Error('Extra-language generation passed 80% of its daily cap'), { spent_usd: spent.toFixed(3), cap_usd: String(cfg.dailyCapUsd) });
    }
    const attempted = made + finalFailed;
    if (attempted >= 10 && finalFailed / attempted > FAILED_SHARE_ALERT_EXTRA) {
      reportFailure('lang_batch_failed_share', new Error('Extra-language batch failed share above 30%'), { failed: String(finalFailed), attempted: String(attempted) });
    }

    const status = attempted > 0 && finalFailed / attempted > 0.5 ? 'failed' : 'completed';
    await this.saveBatchRun({
      id: rowId, status, startedAt, completedAt: new Date(), totalTopics: jobs.length, successful: made + skipped, failed: finalFailed, skipped,
      results: JSON.stringify([...results, { summary: { ...tally, spentUsd: Number(spent.toFixed(4)), capUsd: cfg.dailyCapUsd, stopped: stopped ?? null, storedToday: stored } }]),
      triggerSource: 'batch-extra',
    });
  }

  private async generateOneExtra(topic: TopicDefinition, language: string): Promise<ExtraResult> {
    try {
      const r = await topicPodcastGenerator.getOrGenerateEpisode(topic.id, 'batch-scheduler', false, language);
      const isNew = r.isNew;
      // an episode another request is already building (status generating) is not ours to count either way
      const skipped = !isNew;
      return { topicId: topic.id, language, success: true, isNew, skipped };
    } catch (error) {
      if (isBudgetRefusal(error)) return { topicId: topic.id, language, success: true, isNew: false, skipped: true };
      const msg = error instanceof Error ? error.message : 'Unknown error';
      const code = error instanceof PiperBusyError ? 'piper_busy' : classifyReason(msg);
      console.warn(`[LangBatch] failed language=${language} topic=${topic.id} code=${code}`);
      return { topicId: topic.id, language, success: false, isNew: false, skipped: false, code };
    }
  }

  /**
   * Generate a single topic's episode
   */
  private async generateForTopic(topic: TopicDefinition): Promise<TopicResult> {
    try {
      // Determine which languages to generate for this topic
      const languages = languagesForTopic(topic.languages, process.env.TTS_BACKEND);
      if (!isGeneratableTopic(topic.languages, process.env.TTS_BACKEND)) {
        console.log(`[BatchScheduler] Skipped ${topic.name} (no language the current voice can speak)`);
        return { topicId: topic.id, topicName: topic.name, success: true, isNew: false, skipped: true };
      }

      let lastResult: any;
      for (const lang of languages) {
        lastResult = await topicPodcastGenerator.getOrGenerateEpisode(
          topic.id,
          'batch-scheduler',
          false, // Don't force regenerate -- skip if already exists
          lang
        );
      }

      const result = lastResult;
      const isNew = result.isNew;
      const skipped = !isNew && result.episode.status === 'completed';

      if (skipped) {
        console.log(`[BatchScheduler] Skipped ${topic.name} (already generated today)`);
      } else {
        console.log(`[BatchScheduler] Generated ${topic.name} (${result.episode.durationSeconds}s, langs: ${languages.join(',')})`);
      }

      return {
        topicId: topic.id,
        topicName: topic.name,
        success: true,
        isNew,
        skipped,
        durationSeconds: result.episode.durationSeconds,
      };
    } catch (error) {
      if (isBudgetRefusal(error)) {
        return { topicId: topic.id, topicName: topic.name, success: true, isNew: false, skipped: true };
      }
      console.error(`[BatchScheduler] Failed ${topic.name}:`, error);
      return {
        topicId: topic.id,
        topicName: topic.name,
        success: false,
        isNew: false,
        skipped: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Retry failed topics with exponential backoff
   */
  private async retryFailed(
    failed: TopicResult[],
    allResults: TopicResult[],
    topics: TopicDefinition[]
  ): Promise<void> {
    for (let attempt = 1; attempt <= this.MAX_RETRIES; attempt++) {
      const stillFailed = allResults.filter(r => !r.success && !r.skipped);
      if (stillFailed.length === 0) break;

      const backoffMs = attempt * 5000; // 5s, 10s
      console.log(
        `[BatchScheduler] Retry attempt ${attempt}/${this.MAX_RETRIES} ` +
        `for ${stillFailed.length} topics (backoff: ${backoffMs}ms)`
      );
      await this.sleep(backoffMs);

      for (const failedResult of stillFailed) {
        const topic = topics.find(t => t.id === failedResult.topicId);
        if (!topic) continue;

        const retryResult = await this.generateForTopic(topic);

        // Update the result in the array
        const idx = allResults.findIndex(r => r.topicId === failedResult.topicId);
        if (idx !== -1) {
          allResults[idx] = retryResult;
        }
      }
    }
  }

  /**
   * Save batch run record to database
   */
  private async saveBatchRun(record: {
    id: string;
    status: string;
    startedAt: Date;
    completedAt?: Date;
    totalTopics: number;
    successful?: number;
    failed?: number;
    skipped?: number;
    results?: string;
    triggerSource: string;
  }): Promise<void> {
    if (!this.supabase) return;

    try {
      await this.supabase.from(this.TABLE).upsert(
        {
          id: record.id,
          status: record.status,
          started_at: record.startedAt.toISOString(),
          completed_at: record.completedAt?.toISOString(),
          total_topics: record.totalTopics,
          successful: record.successful ?? 0,
          failed: record.failed ?? 0,
          skipped: record.skipped ?? 0,
          results: record.results ? JSON.parse(record.results) : null,
          trigger_source: record.triggerSource,
        },
        { onConflict: 'id' }
      );
    } catch (error) {
      console.error('[BatchScheduler] Failed to save batch run:', error);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Export singleton
export const topicBatchScheduler = new TopicBatchScheduler();
