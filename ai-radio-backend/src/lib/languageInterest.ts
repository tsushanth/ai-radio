/**
 * Language interest: POST /api/language-interest.
 *
 * The Android app lists languages that have no podcasts yet ("coming soon"). When someone picks one, the app tells us, so we can see which
 * languages are wanted and tell the people who asked when one is switched on (in the app first; the push job is separate and OFF:
 * services/languages/interest-notify.ts).
 *
 * Request  { language: "cs", notify?: boolean, install_id?: "<random per-install uuid>" }   + optional "Authorization: Bearer <Supabase access token>"
 * Response 200 { ok: true, notify: boolean, linked: boolean, stored: boolean }
 *            notify  the value now stored. It only ever goes false -> true, and only when the request says notify: true (the "Tell me when it is
 *                    available" tap). A later request without the tap leaves a stored true as it is; nothing here switches it off.
 *            linked  true when the row is filed under the signed-in user, false when it is filed under the install id (or nothing was stored).
 *            stored  false only for a plain pick that came with a token and no install id (nothing to file it under: see below).
 *          4xx / 5xx { ok: false, error: "<code>" }
 *
 * Who the row belongs to (owner rule: the account is linked ONLY for an explicit opt-in):
 *   notify: true   a valid session token wins: the row carries the user's auth id and NO install id. No valid token: the install id. Neither: 401 / 400.
 *   notify: false  the token is ignored even when attached (the app attaches it by route): the row is filed under the install id only. With no
 *                  install id there is nothing to file it under, so nothing is stored and the answer is 200 with stored:false (the anonymous
 *                  `language_change` analytics event already counts the pick). With neither token nor install id: 400.
 * An account is never joined to the anonymous analytics id, and nothing else is stored: no email, no IP address, no device token.
 *
 * Pure module apart from the injected store and verifier: no environment access at import time.
 */
import type { Request, Response } from 'express';
import { optionalUser, type TokenVerifier } from './user-auth';
import { WindowCounter } from './analytics';
import { NEW_LANGUAGES } from '../services/languages/registry';
import { contentLanguage } from '../services/languages/localized';

/**
 * Languages somebody may ask for: every additional podcast language the server knows (they can be switched off today) plus the two the app
 * lists as "coming soon" that the server has no spec for yet (ko, fil). Languages that always work (en es fr de pt it) are not on the list.
 */
export const INTEREST_LANGUAGES: readonly string[] = [...NEW_LANGUAGES.map((l) => l.code as string), 'ko', 'fil'];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG_RE = /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8}){0,3}$/;

export type InterestCheck =
  | { ok: true; language: string; notify: boolean; installId: string | null }
  | { ok: false; status: number; error: string };

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validates the request body. Pure. "pt-BR"-style tags and old codes are mapped to the code the tables use (zh-TW -> zh, tl -> fil, nb -> no). */
export function validateInterestBody(body: unknown): InterestCheck {
  if (!isPlainObject(body)) return { ok: false, status: 400, error: 'invalid_request' };
  for (const k of Object.keys(body)) {
    if (k !== 'language' && k !== 'notify' && k !== 'install_id') return { ok: false, status: 400, error: 'invalid_request' };
  }
  if (typeof body.language !== 'string' || !TAG_RE.test(body.language)) return { ok: false, status: 400, error: 'invalid_language' };
  const language = contentLanguage(body.language);
  if (!INTEREST_LANGUAGES.includes(language)) return { ok: false, status: 400, error: 'unknown_language' };
  if (body.notify !== undefined && typeof body.notify !== 'boolean') return { ok: false, status: 400, error: 'invalid_notify' };
  let installId: string | null = null;
  if (body.install_id !== undefined && body.install_id !== null) {
    if (typeof body.install_id !== 'string' || !UUID_RE.test(body.install_id)) return { ok: false, status: 400, error: 'invalid_install_id' };
    installId = body.install_id.toLowerCase();
  }
  return { ok: true, language, notify: body.notify === true, installId };
}

// ---------------------------------------------------------------------------------------------------------------------
// Configuration and limits
// ---------------------------------------------------------------------------------------------------------------------

export interface InterestConfig {
  enabled: boolean;
  perSubjectPerHour: number;
  globalPerMinute: number;
}

const intFrom = (v: string | undefined, dflt: number): number => {
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt;
};

/** Kill switch: ON unless LANGUAGE_INTEREST is exactly "off" / "false" / "0" (case-insensitive). */
export function readInterestConfig(e: NodeJS.ProcessEnv = process.env): InterestConfig {
  const off = ['off', 'false', '0'].includes(String(e.LANGUAGE_INTEREST ?? '').trim().toLowerCase());
  return {
    enabled: !off,
    perSubjectPerHour: intFrom(e.LANGUAGE_INTEREST_PER_SUBJECT_PER_HOUR, 30),
    globalPerMinute: intFrom(e.LANGUAGE_INTEREST_GLOBAL_PER_MINUTE, 600),
  };
}

/** In-memory, per machine: a defence in depth next to the per-address limiter in the route, not exact accounting. */
export class InterestLimiter {
  private subject = new WindowCounter(3600_000);
  private global = new WindowCounter(60_000, 4);

  /** null = allowed (and counted), else Retry-After seconds. A null subject is counted against the global limit only. */
  check(subject: string | null, cfg: InterestConfig, nowMs: number): number | null {
    if (!this.global.allows('min', 1, cfg.globalPerMinute, nowMs)) return this.global.retryAfterS('min', nowMs);
    if (subject !== null && !this.subject.allows(subject, 1, cfg.perSubjectPerHour, nowMs)) return this.subject.retryAfterS(subject, nowMs);
    this.global.hit('min', 1, cfg.globalPerMinute, nowMs);
    if (subject !== null) this.subject.hit(subject, 1, cfg.perSubjectPerHour, nowMs);
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------------------------------------------------

export interface InterestWrite {
  language: string;
  /** Supabase auth user id, or null. Exactly one of userId / installId is set. */
  userId: string | null;
  installId: string | null;
  notify: boolean;
}

/** Writes one pick. Resolves to the stored notify value, or null when the write failed. */
export type InterestStore = (row: InterestWrite) => Promise<{ notify: boolean } | null>;

export interface InterestDeps {
  /** null = database not configured. */
  store: InterestStore | null;
  getVerifier: () => TokenVerifier;
  getConfig?: () => InterestConfig;
  now?: () => number;
  limiter?: InterestLimiter;
}

export function createInterestHandler(deps: InterestDeps) {
  const limiter = deps.limiter ?? new InterestLimiter();
  const getConfig = deps.getConfig ?? readInterestConfig;
  const now = deps.now ?? Date.now;

  return async (req: Request, res: Response): Promise<void> => {
    try {
      const cfg = getConfig();
      if (!cfg.enabled) {
        res.status(503).json({ ok: false, error: 'disabled' });
        return;
      }
      const checked = validateInterestBody(req.body);
      if ('error' in checked) {
        res.status(checked.status).json({ ok: false, error: checked.error });
        return;
      }
      const hasAuthHeader = typeof req.headers.authorization === 'string' && req.headers.authorization.trim() !== '';
      let userId: string | null = null;
      if (checked.notify) {
        // Only an explicit opt-in is linked to the account. A token that does not verify (expired, for example) is not an error when there is
        // an install id to fall back on.
        const who = await optionalUser(deps.getVerifier, req.headers.authorization);
        if (who.kind === 'ok') userId = who.user.id;
        else if (!checked.installId) {
          if (who.kind === 'invalid') res.status(401).json({ ok: false, error: 'unauthorized' });
          else res.status(400).json({ ok: false, error: 'identity_required' });
          return;
        }
      } else if (!checked.installId) {
        if (!hasAuthHeader) {
          res.status(400).json({ ok: false, error: 'identity_required' });
          return;
        }
        // A plain pick with only a token: the token's user must not be linked, and there is no install id to use. Counted against the global
        // limit only; the per-address limit in the route already applies.
        if (limiter.check(null, cfg, now()) !== null) {
          res.status(429).json({ ok: false, error: 'rate_limited' });
          return;
        }
        res.status(200).json({ ok: true, notify: false, linked: false, stored: false });
        return;
      }
      const installId = userId ? null : checked.installId;
      const subject = userId ?? installId!;
      const retry = limiter.check(subject, cfg, now());
      if (retry !== null) {
        res.setHeader('Retry-After', String(retry));
        res.status(429).json({ ok: false, error: 'rate_limited' });
        return;
      }
      if (!deps.store) {
        res.status(503).json({ ok: false, error: 'storage_unavailable' });
        return;
      }
      const stored = await deps.store({ language: checked.language, userId, installId, notify: checked.notify });
      if (!stored) {
        // Never log the row: it carries an identifier.
        console.error('language interest write failed');
        res.status(503).json({ ok: false, error: 'storage_unavailable' });
        return;
      }
      res.status(200).json({ ok: true, notify: stored.notify, linked: userId !== null, stored: true });
    } catch {
      res.status(500).json({ ok: false, error: 'internal_error' });
    }
  };
}

/** Supabase-backed store: one RPC (migration 022) so that "notify only goes false -> true" holds under concurrent requests. */
export function supabaseInterestStore(db: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: unknown }> } | null): InterestStore | null {
  if (!db) return null;
  return async (row) => {
    try {
      const { data, error } = await db.rpc('language_interest_upsert', {
        p_language: row.language,
        p_user_id: row.userId,
        p_install_id: row.installId,
        p_notify: row.notify,
      });
      if (error || !data || typeof data.notify !== 'boolean') return null;
      return { notify: data.notify };
    } catch {
      return null;
    }
  };
}
