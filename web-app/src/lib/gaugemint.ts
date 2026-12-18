// Website visit counting for audexa.app: Gaugemint, our own cookieless counter (https://guagemint.com; the spelling is deliberate).
// Which pages: only the public ones, by an allowlist on the tag (`data-include`). The tag survives single-page navigation, so without the
// allowlist it would go on reporting /episodes, /topics/<id> and the like after a visitor moved from the home page into the app. Pages
// outside the list send nothing at all. Same pattern as vibebuild.cc (web/src/lib/analytics.ts).
//
// Not counted on purpose: the signed-in app (/episodes, /topics, /settings: PostHog, see lib/posthog.ts), the shared "Ask the hosts"
// links (/ask/<id>: the id in the address is the only thing protecting that episode), /admin and the API.
//
// Internal traffic: open any page once with `?audexa_ignore=1` and this browser is excluded from then on (`?audexa_ignore=0` turns it
// back on); the parameter is removed from the address bar once applied. The flag is localStorage `plausible_ignore=true`, the key the
// Gaugemint script itself checks. No cookie, no IP list.

export const GAUGEMINT_DOMAIN = 'audexa.app';
/** The variant of the script that understands `data-include`. */
export const GAUGEMINT_SCRIPT_URL = 'https://guagemint.com/js/script.exclusions.js';
/** The public pages that are counted (Gaugemint pattern syntax: `*` is one path segment). Everything else is not. */
export const COUNTED_PATHS = ['/', '/about', '/auth', '/live', '/es', '/pt', '/de'] as const;

export const IGNORE_KEY = 'plausible_ignore';
export const IGNORE_PARAM = 'audexa_ignore';

type KV = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

function segments(path: string): string[] {
  return path.split(/[?#]/)[0].split('/').filter(Boolean);
}

/** Gaugemint allowlist pattern match: `*` is exactly one path segment, a trailing slash does not matter. */
export function matchesPattern(path: string, pattern: string): boolean {
  const p = segments(path);
  const q = segments(pattern);
  return p.length === q.length && q.every((seg, i) => seg === '*' || seg === p[i]);
}

/** True for a page the Gaugemint tag counts. PostHog never loads there. */
export function isPublicPath(pathname: string | null | undefined): boolean {
  if (typeof pathname !== 'string') return false;
  return COUNTED_PATHS.some((pattern) => matchesPattern(pathname, pattern));
}

/** The attributes of the tag: the domain and the pages that are counted. */
export function gaugemintAttributes(): Record<string, string> {
  return { 'data-domain': GAUGEMINT_DOMAIN, 'data-include': COUNTED_PATHS.join(',') };
}

export function isIgnored(store: KV | null | undefined): boolean {
  try { return store?.getItem(IGNORE_KEY) === 'true'; } catch { return false; }
}

/** Applies `?audexa_ignore=1` (set the flag) or `?audexa_ignore=0` (clear it) from a query string. Returns what it did. */
export function applyIgnoreParam(search: string, store: KV | null | undefined): 'set' | 'cleared' | null {
  try {
    const v = new URLSearchParams(search).get(IGNORE_PARAM);
    if (v === null || !store) return null;
    if (/^(1|true|on|yes)$/i.test(v.trim())) { store.setItem(IGNORE_KEY, 'true'); return 'set'; }
    if (/^(0|false|off|no)$/i.test(v.trim())) { store.removeItem?.(IGNORE_KEY); return 'cleared'; }
    return null;
  } catch {
    return null;
  }
}

/** The address with the ignore parameter removed (path, other parameters and fragment kept). */
export function withoutIgnoreParam(pathname: string, search: string, hash: string): string {
  const params = new URLSearchParams(search);
  params.delete(IGNORE_PARAM);
  const q = params.toString();
  return `${pathname}${q ? `?${q}` : ''}${hash}`;
}

/** Browser entry point: applies the parameter, removes it from the address bar, and says whether this browser is excluded. Never throws. */
export function applyIgnoreFromUrl(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const done = applyIgnoreParam(window.location.search, window.localStorage);
    if (done) window.history.replaceState(window.history.state, '', withoutIgnoreParam(window.location.pathname, window.location.search, window.location.hash));
    return isIgnored(window.localStorage);
  } catch {
    return false;
  }
}
