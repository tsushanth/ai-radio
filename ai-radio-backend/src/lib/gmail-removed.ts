/**
 * Gmail, Google Calendar and the Daily Brief made from them were removed (December 2026). Released apps still call these routes,
 * so they get a fixed, readable answer: never a 5xx (which would look like a crash and raise an alert), and nothing is stored.
 */
import type { Request, Response } from 'express';

export const GMAIL_REMOVED = {
  code: 'GMAIL_REMOVED',
  message: 'Audexa no longer connects to Gmail or Google Calendar, so the Daily Brief has ended. Radio and all topics still work.',
  action: 'NONE',
  retryable: false,
} as const;

/** For a browser that opened a connect link: a short page. API callers get the same text as JSON. */
export function gmailRemoved(req: Request, res: Response): void {
  res.status(410);
  if (req.accepts(['json', 'html']) === 'html') {
    res.type('html').send(`<!doctype html><meta name="viewport" content="width=device-width"><title>Audexa</title><p>${GMAIL_REMOVED.message}</p><p><a href="https://audexa.app">Back to Audexa</a></p>`);
    return;
  }
  res.json({ success: false, error: GMAIL_REMOVED.code, message: GMAIL_REMOVED.message });
}
