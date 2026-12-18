/**
 * AI Radio Backend - Main Entry Point
 * Updated: 2025-01-21 - Service key refresh
 */

import './lib/log-privacy-install'; // first: masks addresses and tokens in every later console line
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/environment';
import { flushLlmUsage } from './lib/llm';
import { dailyBriefScheduler } from './services/scheduler/daily-brief.scheduler';
import { reportCrash, reportFailure } from './lib/failureReporter';
import { personalFailures } from './lib/personalFailures';
import { reportServerErrors } from './lib/monitoring';
import { topicSuggestScheduler } from './services/scheduler/topic-suggest.scheduler';
import { startInvariantSweep } from './services/monitoring/invariant-sweep';
import { createClient } from '@supabase/supabase-js';
import { startAnalyticsRetention } from './routes/events';
import { startDailyRetention } from './services/storage/retention.daily';
import { SupabaseRetentionStore } from './services/storage/retention.supabase';
import { trustedProxyHops } from './lib/proxy';

// Import middleware
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { apiLimiter } from './middleware/rateLimiter';

// Import routes
import routes from './routes';

// Initialize Express app
const app = express();

// The client address comes from X-Forwarded-For; the request limits are counted per client address (see lib/proxy.ts)
app.set('trust proxy', trustedProxyHops());

// Security middleware
app.use(helmet());
app.use(cors({
  origin: env.CORS_ORIGIN,
  credentials: true,
}));

// Body parsing middleware
app.use(reportServerErrors);
// Per listener: refused and failing actions, and the success after them.
app.use(personalFailures);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rate limiting
app.use('/api', apiLimiter);

// Mount API routes
app.use('/api', routes);

// Health check (outside rate limiting)
app.get('/', (req, res) => {
  res.json({
    name: 'AI Radio Backend',
    version: '1.0.0',
    status: 'running',
    environment: env.NODE_ENV,
  });
});

app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
  });
});

// 404 handler
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

// Start server
const PORT = env.PORT;
const HOST = env.HOST;

app.listen(PORT, HOST, () => {
  console.log(`🚀 AI Radio Backend running on ${HOST}:${PORT}`);
  console.log(`📡 Environment: ${env.NODE_ENV}`);
  console.log(`📋 API available at: http://${HOST}:${PORT}/api`);

  // Dead-man checks run even when the in-process scheduler is disabled (that is exactly when they matter)
  startInvariantSweep();

  // Deletes analytics rows older than 180 days, daily (does nothing unless ANALYTICS_ENABLED is on)
  startAnalyticsRetention();

  // Deletes old episode audio, daily (does nothing unless AUDIO_RETENTION_DAILY=on)
  startDailyRetention(() => new SupabaseRetentionStore(createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)), reportFailure);

  // Turns pending 'Suggest a topic' requests into topics (does nothing unless TOPIC_SUGGEST_PROCESSING=on)
  topicSuggestScheduler.start();

  // Start the daily brief scheduler
  if (env.ENABLE_SCHEDULER) {
    dailyBriefScheduler.start();
    console.log(`⏰ Daily brief scheduler started`);
  }
});

// On SIGTERM/SIGINT send pending Claude usage rows (capped at 2.5 s), then re-raise the signal with the default handler so the
// process ends exactly as it did before this handler existed.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void flushLlmUsage(2500).finally(() => process.kill(process.pid, signal));
  });
}

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  void reportCrash('uncaughtException', error).finally(() => process.exit(1));
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  reportFailure('unhandled_rejection', new Error('Unhandled promise rejection'));
});

export default app;
