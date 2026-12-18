// Product analytics (PostHog) must never receive a secret that travels in an address. Here that is the id of a shared "Ask the hosts"
// episode (/ask/<id>: whoever holds the id can open it; PostHog does not run there, but a signed-in page opened from it carries it as the
// referrer) and the code or tokens a sign-in provider puts in a query or fragment (/admin#access_token=). posthog-js puts the full
// address on every event ($current_url, $pathname, $referrer, $initial_*), so before_send runs every string of every event through
// scrubPrivateUrls first. Pure functions, no DOM.

const PRIVATE_PATH = /(\/ask\/)[^/?#\s"'<>]+/gi;
const PRIVATE_PARAM = /([?&#])(code|token|token_hash|access_token|refresh_token|id_token|provider_token|provider_refresh_token|state|key|secret|redirect|redirect_to|next|email)=[^&#\s"'<>]*/gi;

/** "https://audexa.app/ask/3f2b...?x=1" -> "https://audexa.app/ask/<private>?x=1". Strings with no private part pass through unchanged. */
export function scrubPrivateUrls(s: string): string {
  return s.replace(PRIVATE_PATH, '$1<private>').replace(PRIVATE_PARAM, '$1$2=<private>').replace(EMAIL, '<email>');
}

// An email address anywhere in a string (an exception message, say) is replaced too.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const MAX_DEPTH = 8;

function scrubValue(v: unknown, depth: number): unknown {
  if (typeof v === 'string') return scrubPrivateUrls(v);
  if (depth > MAX_DEPTH || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, depth + 1));
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = scrubValue(x, depth + 1);
  return o;
}

/** Scrubs every string in an event's property bag (a few levels deep: $set / $set_once carry the first-seen address, $exception_list the stack). */
export function scrubProps<T extends Record<string, unknown> | undefined>(props: T): T {
  return (props ? scrubValue(props, 0) : props) as T;
}
