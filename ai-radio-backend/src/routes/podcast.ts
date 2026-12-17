/**
 * Podcast Routes
 * Handles podcast generation and episode management
 */

import express, { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { requireUser } from '../lib/user-auth';
import { tokenVerifier } from '../lib/user-auth-runtime';
import { requireOperatorSecret } from '../lib/shared-secret';
import { GMAIL_REMOVED, gmailRemoved } from '../lib/gmail-removed';

const router = express.Router();

// Caller checks (lib/user-auth.ts). Shipped clients still call these without a token, so the first four have a legacy window.
const authBodyUser = (key: string) =>
  requireUser(() => tokenVerifier(), { key, target: (req) => (req.body as { user_id?: unknown } | undefined)?.user_id });
// Operator only: "Authorization: Bearer <BATCH_SECRET>".
const operatorOnly = requireOperatorSecret();

// ================================================
// ROUTES
// ================================================

/**
 * POST /podcast/generate-async, then GET /podcast/job/:jobId
 * The Daily Brief was removed with Gmail. Released apps show the error text of a failed job, so every job answers with it.
 */
router.post('/generate-async', authBodyUser('podcast.generate-async'), (_req: Request, res: Response) => {
  res.status(202).json({ success: true, jobId: `job_${randomUUID()}`, status: 'processing', message: GMAIL_REMOVED.message });
});

router.get('/job/:jobId', requireUser(() => tokenVerifier(), { key: 'podcast.job', target: null }), (req: Request, res: Response) => {
  const now = new Date().toISOString();
  res.json({
    success: true,
    jobId: req.params.jobId,
    status: 'failed',
    progress: 5,
    message: GMAIL_REMOVED.message,
    createdAt: now,
    updatedAt: now,
    error: GMAIL_REMOVED,
  });
});

/**
 * POST /podcast/script
 * Removed with Gmail. Released apps read "no script" as "use generate-async", which then shows the reason.
 */
router.post('/script', authBodyUser('podcast.script'), (_req: Request, res: Response) => {
  res.json({ success: false, error: GMAIL_REMOVED, noContent: true });
});

/** Operator routes of the removed generator. */
router.all(['/generate', '/estimate', '/validate', '/scheduled/:userId', '/stats'], operatorOnly, gmailRemoved);

/**
 * GET /podcast/episodes/:userId
 * Get episodes for user
 */
router.get('/episodes/:userId', requireUser(() => tokenVerifier(), { key: 'podcast.episodes', target: (req) => req.params.userId }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.params.userId;
    const limit = parseInt(req.query.limit as string) || 10;
    const offset = parseInt(req.query.offset as string) || 0;

    // TODO: Fetch from database
    // const episodes = await supabase
    //   .from('podcast_episodes')
    //   .select('*')
    //   .eq('user_id', userId)
    //   .order('created_at', { ascending: false })
    //   .range(offset, offset + limit - 1);

    res.json({
      success: true,
      episodes: [],
      pagination: {
        limit,
        offset,
        total: 0,
      },
    });
  } catch (error) {
    console.error('Episode retrieval failed:', error);
    res.status(500).json({
      error: 'Failed to retrieve episodes',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * GET /podcast/episode/:episodeId
 * Get specific episode
 */
router.get('/episode/:episodeId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const episodeId = req.params.episodeId;

    // TODO: Fetch from database
    // const { data: episode } = await supabase
    //   .from('podcast_episodes')
    //   .select('*')
    //   .eq('id', episodeId)
    //   .single();

    res.json({
      success: true,
      episode: null,
    });
  } catch (error) {
    console.error('Episode retrieval failed:', error);
    res.status(500).json({
      error: 'Failed to retrieve episode',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * DELETE /podcast/episode/:episodeId
 * Delete episode
 */
router.delete('/episode/:episodeId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const episodeId = req.params.episodeId;

    // TODO: Delete from database and storage
    // const { data: episode } = await supabase
    //   .from('podcast_episodes')
    //   .select('audio_url')
    //   .eq('id', episodeId)
    //   .single();

    // if (episode?.audio_url) {
    //   await storageService.deleteFile(episode.audio_url);
    // }

    // await supabase
    //   .from('podcast_episodes')
    //   .delete()
    //   .eq('id', episodeId);

    res.json({
      success: true,
      message: 'Episode deleted',
    });
  } catch (error) {
    console.error('Episode deletion failed:', error);
    res.status(500).json({
      error: 'Failed to delete episode',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

export default router;
