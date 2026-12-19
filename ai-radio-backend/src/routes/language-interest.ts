/**
 * POST /api/language-interest: records that a (signed-in or anonymous) user wants a "coming soon" podcast language.
 * Contract and privacy: lib/languageInterest.ts and docs/LANGUAGE_INTEREST.md. Needs migration 022; without it the route answers 503.
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createInterestHandler, supabaseInterestStore } from '../lib/languageInterest';
import { serviceClient, tokenVerifier } from '../lib/user-auth-runtime';

const router = Router();

/** Per-address cap, in memory only (the address is a counter key and is never stored or logged). */
const ipLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: () => {
    const n = Number(process.env.LANGUAGE_INTEREST_IP_REQUESTS_PER_HOUR);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 60;
  },
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ ok: false, error: 'rate_limited' });
  },
});

const handler = createInterestHandler({
  // Looked up per write so a missing database setting is a 503 answer, not a failed boot.
  store: async (row) => supabaseInterestStore(serviceClient())?.(row) ?? null,
  getVerifier: () => tokenVerifier(),
});

router.post('/', ipLimiter, handler as any);

export default router;
