/**
 * Q&A Routes
 * API endpoints for interactive question and answer
 */

import { Router, Request, Response } from 'express';
import { qaGenerator } from '../services/content/qa.generator';
import { userRef } from '../lib/log-privacy';
import { requireSelfForAddress } from '../lib/user-auth';
import { tokenVerifier } from '../lib/user-auth-runtime';
import { refuseOverLimit } from '../lib/dailyAllowance';
import { admitRequest, refuseAdmission } from '../lib/allowanceGate';

const MAX_QUESTION_CHARS = 500; // the same limit the generator applies after the fact
const router = Router();

// A user id that is an email address needs that account's session.
router.use(requireSelfForAddress(() => tokenVerifier(), (req) => [req.query.userId, req.body?.userId]));

/**
 * POST /api/qa/ask
 * Ask a question about content
 */
router.post('/ask', async (req: Request, res: Response) => {
  try {
    const { question, contextType, contextId, sessionId, includeAudio, userId } = req.body;

    // Validate required fields
    if (!question) {
      return res.status(400).json({
        success: false,
        error: 'Question is required',
      });
    }

    if (!contextType || !contextId) {
      return res.status(400).json({
        success: false,
        error: 'Context type and ID are required',
      });
    }

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'User ID is required',
      });
    }

    // Sizes are checked before the allowance is taken and before anything is sent to a model: a long or non-text question costs the person nothing.
    if (typeof question !== 'string' || question.length > MAX_QUESTION_CHARS || typeof contextId !== 'string' || contextId.length > 128) {
      return res.status(400).json({ success: false, error: `Question must be text of ${MAX_QUESTION_CHARS} characters or less` });
    }

    const admitted = await admitRequest('qa', req, res.locals.authUser?.id);
    if (!admitted.allowed) return refuseAdmission(res, admitted, refuseOverLimit);

    console.log(`[Q&A] Processing question from user ${userRef(userId)}`);

    const result = await qaGenerator.askQuestion({
      question,
      contextType,
      contextId,
      sessionId,
      includeAudio: includeAudio || false,
      userId,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('[Q&A] Failed to process question:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to process question',
    });
  }
});

/**
 * GET /api/qa/history
 * Get user's Q&A session history
 */
router.get('/history', async (req: Request, res: Response) => {
  try {
    const userId = req.query.userId as string;
    const limit = parseInt(req.query.limit as string) || 20;
    const offset = parseInt(req.query.offset as string) || 0;

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'User ID is required',
      });
    }

    const result = await qaGenerator.getHistory(userId, limit, offset);

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('[Q&A] Failed to get history:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get history',
    });
  }
});

/**
 * GET /api/qa/session/:sessionId
 * Get a specific Q&A session
 */
router.get('/session/:sessionId', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const userId = req.query.userId as string;

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'User ID is required',
      });
    }

    const result = await qaGenerator.getSessionDetail(sessionId, userId);

    if (!result) {
      return res.status(404).json({
        success: false,
        error: 'Session not found',
      });
    }

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('[Q&A] Failed to get session:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get session',
    });
  }
});

/**
 * DELETE /api/qa/session/:sessionId
 * Delete a Q&A session
 */
router.delete('/session/:sessionId', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const userId = req.query.userId as string;

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'User ID is required',
      });
    }

    const success = await qaGenerator.deleteSession(sessionId, userId);

    if (!success) {
      return res.status(404).json({
        success: false,
        error: 'Session not found or could not be deleted',
      });
    }

    res.json({
      success: true,
      message: 'Session deleted successfully',
    });
  } catch (error) {
    console.error('[Q&A] Failed to delete session:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to delete session',
    });
  }
});

export default router;
