/**
 * Batch Generation Routes
 * Endpoints for triggering batch pre-generation of topic episodes
 * Protected by BATCH_SECRET for Cloud Scheduler access
 */

import { Router, Request, Response } from 'express';
import { env } from '../config/environment';
import { reportFailure } from '../lib/failureReporter';
import { topicBatchScheduler } from '../services/scheduler/topic-batch.scheduler';
import { requireOperatorSecret } from '../lib/shared-secret';
import { fillRadioPlaylists, isFillRunning } from '../services/radio/fill';
import { radioBudget } from '../services/radio/budget';
import { isRadioLanguage } from '../services/radio/languages';
import { readRadioConfig } from '../services/radio/config';

const router = Router();

/**
 * POST /batch/generate-topics
 * Trigger batch generation of all active topic episodes (English)
 * Protected by BATCH_SECRET in Authorization header
 *
 * Called by Cloud Scheduler daily at 5 AM UTC
 * Can also be triggered manually for testing
 */
router.post('/generate-topics', async (req: Request, res: Response) => {
  // Verify batch secret
  const authHeader = req.headers.authorization;
  const expectedToken = env.BATCH_SECRET;

  if (!expectedToken || authHeader !== `Bearer ${expectedToken}`) {
    res.status(401).json({
      success: false,
      error: 'Unauthorized',
    });
    return;
  }

  const triggerSource = (req.body.source as string) || 'api';
  const batchId = `batch-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

  console.log(`[Batch] Triggered topic generation: ${batchId} (source: ${triggerSource})`);

  // Start generation in background -- return immediately
  topicBatchScheduler
    .generateAllTopics(batchId, triggerSource)
    .then(result => {
      console.log(
        `[Batch] ${batchId} finished: ${result.successful}/${result.totalTopics} success`
      );
    })
    .catch(error => {
      console.error(`[Batch] ${batchId} failed:`, error);
      reportFailure('topic_batch_run_error', new Error('Topic batch run threw before finishing'), { source: String(triggerSource).slice(0, 40) });
    });

  res.status(202).json({
    success: true,
    data: {
      batchId,
      message: 'Batch generation started',
      triggerSource,
    },
  });
});

/**
 * POST /batch/radio-playlists   body (optional): { "languages": ["es","pt"], "dryRun": false }
 * Fills today's non-English radio playlists (docs/RADIO_NONENGLISH.md): one episode per launch topic per enabled radio language
 * (RADIO_NONEN_LANGS), inside the hard daily budget. Idempotent: existing episodes are left alone, so a scheduler may call it several
 * times a day. Answers 202 at once and works in the background; 409 while a run is already going. A language that is unknown or not enabled in the
 * configuration is a 400 (the filter is never widened). Protected by BATCH_SECRET.
 */
router.post('/radio-playlists', requireOperatorSecret(), async (req: Request, res: Response) => {
  // A language filter is validated, never silently widened: a typo or a language that is not enabled is a 400, not "run everything".
  const raw = req.body?.languages;
  if (raw !== undefined && (!Array.isArray(raw) || raw.length === 0)) { res.status(400).json({ success: false, error: 'languages_must_be_a_non_empty_list' }); return; }
  const asked = Array.isArray(raw) ? (raw as unknown[]).map((l) => String(l).toLowerCase()) : [];
  const enabled = readRadioConfig().langs;
  const bad = asked.filter((l) => !isRadioLanguage(l) || !enabled.includes(l));
  if (bad.length) { res.status(400).json({ success: false, error: 'unknown_or_disabled_language', languages: bad }); return; }
  const dryRun = req.body?.dryRun === true;
  if (isFillRunning()) { res.status(409).json({ success: false, error: 'already_running' }); return; }
  fillRadioPlaylists({ languages: asked, dryRun })
    .then((s) => console.log(`[Batch] radio-playlists finished: ${JSON.stringify(s)}`))
    .catch((error) => {
      console.error('[Batch] radio-playlists failed:', error);
      reportFailure('audexa_radio_nonen_fill_error', new Error('Non-English radio fill threw before finishing'), {});
    });
  res.status(202).json({ success: true, data: { message: 'Radio playlist fill started', languages: asked, dryRun } });
});

/**
 * GET /batch/radio-status
 * Today's non-English radio spend, ceiling, per-language episodes / speech characters / script calls / booked cost / gate outcomes, and
 * whether the radio is paused or tripped. Protected by BATCH_SECRET.
 */
router.get('/radio-status', requireOperatorSecret(), async (_req: Request, res: Response) => {
  try { res.json({ success: true, data: await radioBudget.status() }); } catch (error) {
    console.error('Error reading radio status:', error);
    res.status(503).json({ success: false, error: 'radio_status_unavailable' });
  }
});

/**
 * GET /batch/status/:batchId
 * Check the status of a batch generation run
 */
router.get('/status/:batchId', async (req: Request, res: Response) => {
  // Verify batch secret
  const authHeader = req.headers.authorization;
  const expectedToken = env.BATCH_SECRET;

  if (!expectedToken || authHeader !== `Bearer ${expectedToken}`) {
    res.status(401).json({
      success: false,
      error: 'Unauthorized',
    });
    return;
  }

  try {
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY);

    const { data, error } = await supabase
      .from('batch_generation_runs')
      .select('*')
      .eq('id', req.params.batchId)
      .single();

    if (error || !data) {
      res.status(404).json({
        success: false,
        error: 'Batch run not found',
      });
      return;
    }

    res.json({
      success: true,
      data,
    });
  } catch (error) {
    console.error('Error fetching batch status:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch batch status',
    });
  }
});

/**
 * GET /batch/recent
 * Get recent batch generation runs
 */
router.get('/recent', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const expectedToken = env.BATCH_SECRET;

  if (!expectedToken || authHeader !== `Bearer ${expectedToken}`) {
    res.status(401).json({
      success: false,
      error: 'Unauthorized',
    });
    return;
  }

  try {
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY);

    const limit = parseInt(req.query.limit as string) || 10;

    const { data, error } = await supabase
      .from('batch_generation_runs')
      .select('*')
      .order('started_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw error;
    }

    res.json({
      success: true,
      data: {
        runs: data || [],
        count: data?.length || 0,
      },
    });
  } catch (error) {
    console.error('Error fetching recent batches:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch recent batches',
    });
  }
});

export default router;
