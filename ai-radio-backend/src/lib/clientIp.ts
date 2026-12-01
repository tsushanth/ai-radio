/**
 * The address of the person making a request, for per-address limits.
 *
 * On Fly the proxy sets `Fly-Client-IP` (the real caller; the proxy overwrites anything the caller sent). `req.ip` with `trust proxy` reads
 * X-Forwarded-For, which a caller can extend and whose shape depends on how many proxies sit in front, so on Fly (FLY_APP_NAME is set) the
 * Fly header is used; elsewhere (tests, local, other hosts) req.ip. IPv6 callers are counted per /64 (one household or one rented prefix is
 * one caller); an IPv4-mapped IPv6 address is the plain IPv4 address.
 */
import { createHash } from 'node:crypto';
import type { Request } from 'express';

const V4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** "2001:db8:1:2:3:4:5:6" -> "2001:db8:1:2::/64"; IPv4 and unknown values come back as they are (lower case, trimmed). */
export function normalizeIp(raw: unknown): string {
  let ip = String(raw ?? '').trim().toLowerCase();
  if (!ip) return 'unknown';
  if (ip.startsWith('::ffff:') && V4.test(ip.slice(7))) return ip.slice(7);
  if (V4.test(ip)) return ip;
  if (!ip.includes(':')) return ip.slice(0, 64);
  ip = ip.replace(/%.*$/, '');
  let head = ip;
  let tail = '';
  if (ip.includes('::')) { const [h, t] = ip.split('::'); head = h; tail = t ?? ''; }
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return ip.slice(0, 64);
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** The address to limit on. `env` is injectable for tests. */
export function clientIp(req: Pick<Request, 'headers' | 'ip'> | { headers?: Record<string, unknown>; ip?: string }, env: Record<string, string | undefined> = process.env): string {
  if (env.FLY_APP_NAME) {
    const fly = (req as { headers?: Record<string, unknown> })?.headers?.['fly-client-ip'];
    if (typeof fly === 'string' && fly.trim()) return normalizeIp(fly);
  }
  return normalizeIp((req as { ip?: string })?.ip);
}

/** Short stable label for logs (never the address itself). */
export const ipLabel = (ip: string): string => createHash('sha256').update(`ax-ip:${ip}`).digest('hex').slice(0, 8);

/** express-rate-limit key: the same address rules as the daily allowances (Fly-Client-IP on Fly). */
export const rateLimitKey = (req: Pick<Request, 'headers' | 'ip'>): string => clientIp(req);
