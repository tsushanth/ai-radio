/**
 * Rate Limiter Middleware
 * Rate limiting for API endpoints
 */

import rateLimit from 'express-rate-limit';
import { env } from '../config/environment';
import { isAskStatusPoll } from '../services/ask/askPollPath';
import { rateLimitKey, clientIp } from '../lib/clientIp';

/**
 * General API Rate Limiter
 * Applied to all /api routes
 */
export const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX_REQUESTS,
  message: {
    error: {
      status: 'error',
      message: 'Too many requests from this IP, please try again later.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  // Skip rate limiting for health checks and authenticated internal workers
  // (audexa-radio orchestrator polls /api/topics + /api/topics/:id/episode
  // every 2 min across 10 languages to inject podcast MP3s — hits the
  // public IP limit fast; with BATCH_SECRET bearer it's clearly first-party).
  skip: (req) => {
    if (req.path === '/health' || req.path === '/') return true;
    // "Ask the hosts" status polls (every few seconds while an episode is made) have their own, higher cap in the ask router.
    if (isAskStatusPoll(req.method, req.path)) return true;
    const auth = req.headers.authorization;
    if (auth && env.BATCH_SECRET && auth === `Bearer ${env.BATCH_SECRET}`) {
      return true;
    }
    return false;
  },
});

/**
 * Podcast Generation Rate Limiter
 * More restrictive limits for resource-intensive operations
 */
export const podcastLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.PODCAST_RATE_LIMIT_MAX,
  message: {
    error: {
      status: 'error',
      message: 'Too many podcast generation requests. Please try again later.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Use user ID from auth if available, otherwise IP
  keyGenerator: (req) => {
    return (req as any).user?.id || clientIp(req);
  },
});

/**
 * Authentication Rate Limiter
 * Stricter limits for authentication endpoints
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 requests per window
  message: {
    error: {
      status: 'error',
      message: 'Too many authentication attempts. Please try again later.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
});
