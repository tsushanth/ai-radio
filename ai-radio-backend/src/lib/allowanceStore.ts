/**
 * Durable store for the daily on-demand allowances (dailyAllowance.ts, generateGuard.ts).
 *
 * One call takes one unit, atomically: every limit is checked and the counts are raised in a single transaction (migration 020,
 * function allowance_take), so parallel requests and several Fly machines cannot pass a limit together, and the counts survive a deploy.
 * Counted per UTC day: per client (verified user, install id or address), per address (all clients behind it), per feature
 * (everyone) and a combined estimate in cents. Client and address keys are stored as hashes, never as addresses or ids.
 *
 * MemoryAllowanceStore applies the same rules in this process (tests, local runs, and the cache role: it is never the source of truth
 * in production).
 */
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';

export interface TakeLimits { client: number; address: number; feature: number; cents: number; totalCents: number }
export type RefusalReason = 'client_limit' | 'address_limit' | 'feature_limit' | 'total_limit';
export type StoreDecision = { ok: true } | { ok: false; reason: RefusalReason };

export interface AllowanceStore {
  /** Takes one unit when every limit has room (a refused request uses nothing). `address` null = no separate address count. */
  take(day: string, feature: string, client: string, address: string | null, limits: TakeLimits): Promise<StoreDecision>;
}

/** Stored and compared in place of the raw key. */
export const hashKey = (key: string): string => createHash('sha256').update(`ax-allow:${key}`).digest('hex').slice(0, 32);

export class MemoryAllowanceStore implements AllowanceStore {
  private day = '';
  private cents = 0;
  private features = new Map<string, number>();
  private counts = new Map<string, number>();

  async take(day: string, feature: string, client: string, address: string | null, l: TakeLimits): Promise<StoreDecision> {
    if (day !== this.day) { this.day = day; this.cents = 0; this.features.clear(); this.counts.clear(); }
    const ck = `${feature}|c|${hashKey(client)}`;
    const ak = address ? `${feature}|a|${hashKey(address)}` : '';
    const mine = this.counts.get(ck) ?? 0;
    const theirs = ak ? this.counts.get(ak) ?? 0 : 0;
    const all = this.features.get(feature) ?? 0;
    if (mine >= l.client) return { ok: false, reason: 'client_limit' };
    if (ak && theirs >= l.address) return { ok: false, reason: 'address_limit' };
    if (all >= l.feature) return { ok: false, reason: 'feature_limit' };
    if (this.cents + l.cents > l.totalCents + 1e-9) return { ok: false, reason: 'total_limit' };
    this.counts.set(ck, mine + 1);
    if (ak) this.counts.set(ak, theirs + 1);
    this.features.set(feature, all + 1);
    this.cents += l.cents;
    return { ok: true };
  }
}

interface RpcClient { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> }

const REASONS = new Set<string>(['client_limit', 'address_limit', 'feature_limit', 'total_limit']);

/** Supabase store (service role). Throws when the migration is not applied, the network fails or the answer is malformed. */
export class SupabaseAllowanceStore implements AllowanceStore {
  constructor(private readonly db: RpcClient) {}
  async take(day: string, feature: string, client: string, address: string | null, l: TakeLimits): Promise<StoreDecision> {
    const { data, error } = await this.db.rpc('allowance_take', {
      p_day: day, p_feature: feature, p_client: hashKey(client), p_address: address ? hashKey(address) : null,
      p_client_limit: Math.floor(l.client), p_address_limit: Math.floor(l.address), p_feature_limit: Math.floor(l.feature),
      p_cents: l.cents, p_total_cents: l.totalCents,
    });
    if (error) throw new Error(`allowance_take failed: ${error.message}`);
    const o = (data ?? {}) as { ok?: unknown; reason?: unknown };
    if (o.ok === true) return { ok: true };
    if (o.ok === false && typeof o.reason === 'string' && REASONS.has(o.reason)) return { ok: false, reason: o.reason as RefusalReason };
    throw new Error('allowance_take: malformed answer');
  }
}

/** Supabase when configured (never under the test runner), else in-process only. */
export function defaultAllowanceStore(env: NodeJS.ProcessEnv = process.env): AllowanceStore {
  if (env.NODE_ENV !== 'test' && env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
    return new SupabaseAllowanceStore(createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY) as unknown as RpcClient);
  }
  return new MemoryAllowanceStore();
}
