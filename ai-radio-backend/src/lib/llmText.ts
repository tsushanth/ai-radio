/**
 * One text-generation call for the podcast scripts ("topic_script") and Ask the hosts ("ask_script", "ask_review"), with a provider switch.
 *
 *   LLM_PROVIDER = openrouter | anthropic
 *     openrouter  (default once OPENROUTER_API_KEY is set) OpenRouter chat completions, model OPENROUTER_MODEL (default openai/gpt-6-luna),
 *                 then OPENROUTER_FALLBACK_MODEL (default openai/gpt-5.6-luna; empty string = none): the same pair, env names and
 *                 request body (reasoning off) as the radio orchestrator, then OPENROUTER_REFUSAL_FALLBACK_MODEL (default
 *                 anthropic/claude-haiku-5.5, also through OpenRouter). A model refused for the whole account is skipped for an hour.
 *                 A failure NEVER falls through to the direct Anthropic API.
 *     anthropic   the previous behaviour (Claude, model chosen by the caller). Rollback = set LLM_PROVIDER=anthropic.
 *   If LLM_PROVIDER is unset AND there is no OPENROUTER_API_KEY, the provider is anthropic (and a warning says so): a deploy made before
 *   the key is set keeps working exactly as before instead of failing every script. An explicit LLM_PROVIDER=openrouter without a key fails.
 *
 * Every call is recorded in the usage module under the requested model id with that model's price (llmUsage.js PRICES), so the usage
 * tables and the daily budget stay truthful. Prompts and replies are never logged.
 */
import Anthropic from '@anthropic-ai/sdk';
import { instrumentAnthropic, llm, withFeature } from './llm';
import { assertLlmBudget } from './llmBudget';
import { costOf } from './llmUsage';
import { reportLlmError } from './monitoring';

export type LlmProvider = 'openrouter' | 'anthropic';

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_DEFAULT_MODEL = 'openai/gpt-6-luna';
export const OPENROUTER_FALLBACK_MODEL = 'openai/gpt-5.6-luna';
/** Last model, tried after the pair: another provider, so an account-wide refusal of openai/* (below) still gets scripts written.
 *  Claude Haiku 5.5 costs the same as gpt-6-luna. Env OPENROUTER_REFUSAL_FALLBACK_MODEL replaces it; empty string = none. */
export const OPENROUTER_REFUSAL_FALLBACK_MODEL = 'anthropic/claude-haiku-5.5';

/** A refusal of the whole account, not of one request: since 2026-12-25 ~08:41 UTC every openai/* call through this OpenRouter account
 *  answers 403 "The request is prohibited due to a violation of provider Terms Of Service", even "Say OK". Such a model is skipped for an
 *  hour at a time and then tried again, so scripts go back to luna on their own once the account is let back in (VibeBuild #630). */
export const ACCOUNT_REFUSAL = /terms of service|account (?:is )?(?:suspended|disabled|banned)/i;
export const ACCOUNT_REFUSAL_MS = 60 * 60 * 1000;
const refusedUntil = new Map<string, number>();
/** Test hook. */
export function resetAccountRefusals(): void { refusedUntil.clear(); }

let warnedDefault = false;

/** `override` (e.g. ASK_REVIEW_PROVIDER) wins over LLM_PROVIDER when it is a valid value. */
export function readProvider(env: NodeJS.ProcessEnv = process.env, override?: string): LlmProvider {
  for (const raw of [override, env.LLM_PROVIDER]) {
    const v = (raw ?? '').trim().toLowerCase();
    if (v === 'anthropic' || v === 'openrouter') return v;
  }
  if ((env.OPENROUTER_API_KEY ?? '').trim()) return 'openrouter';
  if (!warnedDefault) {
    warnedDefault = true;
    console.warn('[llm] LLM_PROVIDER and OPENROUTER_API_KEY are both unset: using anthropic (set OPENROUTER_API_KEY to move scripts to OpenRouter)');
  }
  return 'anthropic';
}

export class OpenRouterError extends Error {
  constructor(message: string, readonly status?: number, readonly kind: 'http' | 'network' | 'timeout' | 'invalid' | 'empty' | 'config' = 'http') {
    super(message);
    this.name = 'OpenRouterError';
  }
}

export interface TextRequest {
  /** Low-cardinality usage label: topic_script, ask_script, ask_review. */
  feature: string;
  system?: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  /** Model used when the provider is anthropic. */
  anthropicModel: string;
  /** Anthropic only: send thinking: disabled (Haiku review). */
  disableThinking?: boolean;
  /** Forces a provider for this call (e.g. ASK_REVIEW_PROVIDER); otherwise LLM_PROVIDER decides. */
  provider?: LlmProvider;
  /** OpenRouter only: try the fallback (larger) model first, then the primary. Used for languages with a smaller training share. */
  preferFallbackModel?: boolean;
}

export interface TextResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  provider: LlmProvider;
  model: string;
  costUsd: number;
  /** The model stopped at max_tokens (the reply may be cut off). */
  truncated: boolean;
}

export interface LlmTextDeps {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  /** Test hook: replaces the Anthropic client. */
  anthropic?: Pick<Anthropic, 'messages'>;
  /** Test hook: clock for the account-refusal skip. */
  now?: () => number;
}

let sharedAnthropic: Anthropic | null = null;
function anthropicClient(env: NodeJS.ProcessEnv): Pick<Anthropic, 'messages'> {
  if (!sharedAnthropic) sharedAnthropic = instrumentAnthropic(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }));
  return sharedAnthropic;
}

const numEnv = (v: string | undefined, dflt: number) => {
  const n = Number((v ?? '').trim());
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) && n > 0 ? n : dflt;
};

export function openRouterModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const primary = (env.OPENROUTER_MODEL ?? '').trim() || OPENROUTER_DEFAULT_MODEL;
  const fbRaw = env.OPENROUTER_FALLBACK_MODEL;
  const fallback = fbRaw === undefined ? OPENROUTER_FALLBACK_MODEL : fbRaw.trim();
  return fallback && fallback !== primary ? [primary, fallback] : [primary];
}

/** The model order for one call: the pair (reversed for preferFallbackModel), then the refusal fallback. */
export function openRouterChain(env: NodeJS.ProcessEnv = process.env, preferFallbackModel = false): string[] {
  const pair = preferFallbackModel ? openRouterModels(env).reverse() : openRouterModels(env);
  const rfRaw = env.OPENROUTER_REFUSAL_FALLBACK_MODEL;
  const rf = rfRaw === undefined ? OPENROUTER_REFUSAL_FALLBACK_MODEL : rfRaw.trim();
  return rf && !pair.includes(rf) ? [...pair, rf] : pair;
}

interface OpenRouterBody {
  choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  error?: unknown;
}

async function callOpenRouter(req: TextRequest, model: string, key: string, deps: LlmTextDeps, env: NodeJS.ProcessEnv): Promise<TextResult> {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const timeoutMs = numEnv(env.OPENROUTER_TIMEOUT_SEC, 90) * 1000;
  const messages = [...(req.system ? [{ role: 'system', content: req.system }] : []), { role: 'user', content: req.user }];
  let res: Response;
  try {
    res = await doFetch(OPENROUTER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Audexa Backend' },
      body: JSON.stringify({ model, messages, temperature: req.temperature ?? 0.7, max_tokens: req.maxTokens, reasoning: { enabled: false } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw new OpenRouterError(timedOut ? `OpenRouter exceeded ${Math.round(timeoutMs / 1000)}s` : `OpenRouter request failed: ${e instanceof Error ? e.name : 'error'}`, undefined, timedOut ? 'timeout' : 'network');
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 160).replace(key, '***'); } catch { /* ignore */ }
    throw new OpenRouterError(`OpenRouter error ${res.status}: ${detail}`, res.status, 'http');
  }
  let data: OpenRouterBody;
  try { data = (await res.json()) as OpenRouterBody; } catch { throw new OpenRouterError('OpenRouter returned malformed JSON', undefined, 'invalid'); }
  if (!data || typeof data !== 'object') throw new OpenRouterError('OpenRouter returned an unexpected shape', undefined, 'invalid');
  if (data.error) throw new OpenRouterError(`OpenRouter error in body: ${JSON.stringify(data.error).slice(0, 160)}`, undefined, 'http');
  const choice = data.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new OpenRouterError('OpenRouter returned empty content', undefined, 'empty');

  const promptTokens = Number(data.usage?.prompt_tokens) || 0;
  const cached = Math.min(promptTokens, Number(data.usage?.prompt_tokens_details?.cached_tokens) || 0);
  const outputTokens = Number(data.usage?.completion_tokens) || 0;
  const usage = { input_tokens: promptTokens - cached, output_tokens: outputTokens, cache_read_input_tokens: cached };
  // The REQUESTED id keys the price (a response id with a date suffix could miss the table and be priced as an unknown model).
  llm.record({ model, usage, feature: req.feature });
  return { text: content, inputTokens: promptTokens, outputTokens, provider: 'openrouter', model, costUsd: costOf(model, usage).usd, truncated: choice?.finish_reason === 'length' };
}

async function viaOpenRouter(req: TextRequest, deps: LlmTextDeps, env: NodeJS.ProcessEnv): Promise<TextResult> {
  const key = (env.OPENROUTER_API_KEY ?? '').trim();
  if (!key) throw new OpenRouterError('LLM_PROVIDER is openrouter but OPENROUTER_API_KEY is not set', undefined, 'config');
  const models = openRouterChain(env, req.preferFallbackModel);
  const now = deps.now ?? Date.now;
  let last: unknown;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    if ((refusedUntil.get(model) ?? 0) > now()) continue;
    try {
      const res = await callOpenRouter(req, model, key, deps, env);
      if (refusedUntil.delete(model)) console.warn(`[llm] OpenRouter ${model} accepted again after an account refusal`);
      // Which model served each call, so cost and quality can be compared while luna is refused (no prompt or reply is logged).
      console.log(`[llm] served feature=${req.feature} model=${model} in=${res.inputTokens} out=${res.outputTokens} cost_usd=${res.costUsd.toFixed(6)}${i > 0 ? ' fallback' : ''}`);
      return res;
    } catch (e) {
      last = e;
      llm.record({ model, feature: req.feature, ok: false });
      const status = e instanceof OpenRouterError ? e.status : undefined;
      const refused = (status === 401 || status === 403) && ACCOUNT_REFUSAL.test((e as Error).message);
      if (refused) {
        refusedUntil.set(model, now() + ACCOUNT_REFUSAL_MS);
        console.warn(`[llm] OpenRouter ${model} refused for the account (provider Terms Of Service); skipped for ${ACCOUNT_REFUSAL_MS / 60000} min`);
      } else if (status === 401 || status === 402 || status === 403) break; // key or credit problem: a second model on the same key cannot help
      const next = models.slice(i + 1).find((m) => (refusedUntil.get(m) ?? 0) <= now());
      if (next) console.warn(`[llm] OpenRouter ${model} failed (${(e as Error).message.slice(0, 100)}); trying ${next}`);
    }
  }
  if (last === undefined) last = new OpenRouterError('every OpenRouter model is refused for the account; retrying hourly', 403, 'http');
  reportLlmError(last); // one alert per failure class (401/402 credit, 429, 5xx); request-level problems are not provider-wide
  throw last;
}

async function viaAnthropic(req: TextRequest, deps: LlmTextDeps, env: NodeJS.ProcessEnv): Promise<TextResult> {
  const client = deps.anthropic ?? anthropicClient(env);
  const response = await client.messages.create({
    model: req.anthropicModel,
    ...(req.system ? { system: req.system } : {}),
    messages: [{ role: 'user', content: req.user }],
    max_tokens: req.maxTokens,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.disableThinking ? { thinking: { type: 'disabled' as const } } : {}),
  });
  const block = response.content.find((b) => b.type === 'text');
  const usage = response.usage;
  return {
    text: block && block.type === 'text' ? block.text : '',
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    provider: 'anthropic',
    model: response.model || req.anthropicModel,
    costUsd: costOf(response.model || req.anthropicModel, usage as never).usd,
    truncated: response.stop_reason === 'max_tokens',
  };
}

/** Throws LlmBudgetExceeded when the daily budget is used up (before any spend). */
export async function generateText(req: TextRequest, deps: LlmTextDeps = {}): Promise<TextResult> {
  const env = deps.env ?? process.env;
  await assertLlmBudget(req.feature);
  const provider = req.provider ?? readProvider(env);
  return withFeature(req.feature, () => (provider === 'anthropic' ? viaAnthropic(req, deps, env) : viaOpenRouter(req, deps, env)));
}
