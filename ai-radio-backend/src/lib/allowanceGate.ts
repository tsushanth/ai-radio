/**
 * Admission for the on-demand features that cost a model call: one place that decides, from the in-process counter and the durable store
 * (allowanceStore.ts), whether this request may spend.
 *
 *   ALLOWANCE_STORE_MODE  off | report | enforce   (default report; 0/false/no read as off; any other unknown value reads as enforce)
 *
 *   off      the in-process counter decides (the behaviour before the durable store existed); the store is not called.
 *   report   the in-process counter decides. A request it admits is also booked in the durable store; if the store would have refused it
 *            (or could not be asked) that is logged and counted, nothing is refused. Read the counts for a day before enforcing.
 *   enforce  the durable store decides, per client, per address, per feature and for the combined estimate. When the store cannot be asked
 *            the paid action is refused (503, retryable) instead of admitted: these calls cost money, and the free parts of the app do
 *            not pass through this gate.
 */
import type { Request } from 'express';
import { reportFailure } from './failureReporter';
import { clientIp } from './clientIp';
import { callerDailyLimit, globalDailyLimit } from './generateGuard';
import { Feature, clientKey, dailyAllowance, limitsFor } from './dailyAllowance';
import { defaultAllowanceStore, type AllowanceStore, type RefusalReason, type TakeLimits } from './allowanceStore';

export type AllowanceMode = 'off' | 'report' | 'enforce';
export type GateFeature = Feature | 'generate';

export function allowanceMode(env: Record<string, string | undefined> = process.env): AllowanceMode {
  const v = (env.ALLOWANCE_STORE_MODE ?? '').trim().toLowerCase();
  if (v === '') return 'report';
  if (v === 'off' || v === '0' || v === 'false' || v === 'no') return 'off';
  if (v === 'report') return 'report';
  return 'enforce'; // a typo never switches protection off
}

export interface Admission { allowed: boolean; reason?: RefusalReason | 'store_unavailable'; status?: 429 | 503 }

export interface MemoryDecision { allowed: boolean; reason?: string }

export interface GateDeps {
  store?: AllowanceStore | (() => AllowanceStore);
  env?: () => Record<string, string | undefined>;
  now?: () => Date;
  log?: (msg: string) => void;
  report?: (flow: string, err: unknown, context?: Record<string, string>) => void;
}

const GENERATE_TOTAL_CENTS = 1e9; // generation has no cents estimate: the model budget (llmBudget.ts) is its dollar limit

export function limitsOf(feature: GateFeature, env: Record<string, string | undefined>): TakeLimits {
  if (feature !== 'generate') return limitsFor(feature, env);
  const client = callerDailyLimit(env as NodeJS.ProcessEnv);
  return { client, address: client * 4, feature: globalDailyLimit(env as NodeJS.ProcessEnv), cents: 0, totalCents: GENERATE_TOTAL_CENTS };
}

const isRefusal = (d: { ok: boolean }): d is { ok: false; reason: RefusalReason } => d.ok === false;
const isFailed = (d: object): d is { failed: true } => 'failed' in d;

export class AllowanceGate {
  private resolved: AllowanceStore | null = null;
  private readonly counts = { admitted: 0, wouldRefuse: {} as Record<string, number>, storeFailures: 0, refused: {} as Record<string, number> };
  private reportedDay = '';

  constructor(private readonly deps: GateDeps = {}) {}

  private env() { return this.deps.env ? this.deps.env() : process.env; }
  private now() { return this.deps.now ? this.deps.now() : new Date(); }
  private log(m: string) { (this.deps.log ?? ((x: string) => console.warn(`[Allowance] ${x}`)))(m); }
  private store(): AllowanceStore {
    if (this.resolved) return this.resolved;
    const s = this.deps.store;
    this.resolved = typeof s === 'function' ? s() : s ?? defaultAllowanceStore(this.env() as NodeJS.ProcessEnv);
    return this.resolved;
  }

  /** Test hook: replaces the store and clears the counts. */
  useStore(store: AllowanceStore): void { this.resolved = store; this.counts.admitted = 0; this.counts.storeFailures = 0; this.counts.wouldRefuse = {}; this.counts.refused = {}; this.reportedDay = ''; }

  /** Counts since this process started (the durable counts themselves are in the allowance_* tables). */
  stats() { return JSON.parse(JSON.stringify(this.counts)) as typeof this.counts; }

  private async ask(feature: GateFeature, key: string, address: string | null): Promise<{ ok: true } | { ok: false; reason: RefusalReason } | { failed: true }> {
    const env = this.env();
    const timeoutMs = Math.max(100, Number(env.ALLOWANCE_STORE_TIMEOUT_MS) || 2000);
    let timer: NodeJS.Timeout | undefined;
    try {
      const day = this.now().toISOString().slice(0, 10);
      const d = await Promise.race([
        this.store().take(day, feature, key, address && address !== key ? address : null, limitsOf(feature, env)),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('allowance store timed out')), timeoutMs); }),
      ]);
      return d;
    } catch (e) {
      this.counts.storeFailures++;
      const day = this.now().toISOString().slice(0, 10);
      if (this.reportedDay !== day) {
        this.reportedDay = day;
        (this.deps.report ?? reportFailure)('allowance_store_unavailable', e instanceof Error ? e : new Error('allowance store failed'), { feature });
      }
      this.log(`durable allowance store unavailable (${feature})`);
      return { failed: true };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * `key` is who the count belongs to (verified user, install id or address), `address` the client address (lib/clientIp.ts) so one
   * address cannot get around its count by changing the id it sends. `memory` takes one unit from the in-process counter.
   */
  async admit(feature: GateFeature, key: string, address: string | null, memory: () => MemoryDecision): Promise<Admission> {
    const mode = allowanceMode(this.env());
    if (mode === 'off') return this.fromMemory(memory());
    if (mode === 'report') {
      const m = memory();
      if (!m.allowed) return this.fromMemory(m);
      const d = await this.ask(feature, key, address);
      if (isFailed(d)) { this.bump(this.counts.wouldRefuse, `${feature}:store_unavailable`); }
      else if (isRefusal(d)) { this.bump(this.counts.wouldRefuse, `${feature}:${d.reason}`); this.log(`report: would refuse ${feature}: ${d.reason}`); }
      this.counts.admitted++;
      return { allowed: true };
    }
    const d = await this.ask(feature, key, address);
    if (isFailed(d)) { this.bump(this.counts.refused, `${feature}:store_unavailable`); return { allowed: false, reason: 'store_unavailable', status: 503 }; }
    if (isRefusal(d)) { this.bump(this.counts.refused, `${feature}:${d.reason}`); this.log(`refused ${feature}: ${d.reason}`); return { allowed: false, reason: d.reason, status: 429 }; }
    this.counts.admitted++;
    return { allowed: true };
  }

  private fromMemory(m: MemoryDecision): Admission {
    if (m.allowed) { this.counts.admitted++; return { allowed: true }; }
    return { allowed: false, reason: (m.reason as RefusalReason) ?? 'client_limit', status: 429 };
  }

  private bump(o: Record<string, number>, k: string) { o[k] = (o[k] ?? 0) + 1; }
}

export const allowanceGate = new AllowanceGate();

/** The address a request comes from (Fly-Client-IP on Fly), as the gate and the limiters count it. */
export const addressOf = (req: Pick<Request, 'ip'>): string => clientIp(req as never);

/** Admission for one request to a feature that has a daily allowance: who it is (verified user, else address) and where it comes from. */
export function admitRequest(feature: Feature, req: Pick<Request, 'ip'>, verifiedUserId?: string): Promise<Admission> {
  const key = clientKey(req, verifiedUserId);
  return allowanceGate.admit(feature, key, key.startsWith('ip:') ? null : addressOf(req), () => dailyAllowance.take(feature, key));
}

/** 429 for a limit, 503 + Retry-After for a store that could not be asked; same body shape the routes already answer. */
export function refuseAdmission(res: import('express').Response, a: Admission, limitRefusal: (res: import('express').Response) => void): void {
  if (a.status === 503) {
    res.status(503).set('Retry-After', '60').json({ success: false, error: 'This feature is temporarily unavailable. Please try again shortly.' });
    return;
  }
  limitRefusal(res);
}
