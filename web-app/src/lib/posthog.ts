// PostHog for the SIGNED-IN pages of the web app only (web analytics standard, 2026-12-08). The public pages are counted by Gaugemint
// (lib/gaugemint.ts) and must never load PostHog. What PostHog adds on top of the first-party events (lib/analytics.ts -> POST /api/events,
// ai-radio-backend/src/lib/analytics.ts): return-visit analysis, exceptions and failure reasons. The first-party events stay the source of
// the business counts.
//
// Off unless NEXT_PUBLIC_POSTHOG_KEY was set at build time: with no key nothing is imported, loaded or sent.
// No identify: the web app has no internal user id. "Signing in" here is a guest sign-in whose id IS the email address (guest@audexa.app
// for everybody), and the standard forbids identifying by email. PostHog therefore sees a random anonymous id kept in localStorage
// (person_profiles 'identified_only' means no person profile is created). See the PR for what a real id would need.
//
// Pure where possible (no window access at import time) so node:test can cover it; the browser wiring is components/analytics/PostHogTracker.tsx.

import { OPT_OUT_KEY, readTestDevice, type StorageLike } from './analytics.ts';
import { isIgnored, isPublicPath } from './gaugemint.ts';
import { scrubProps } from './analyticsScrub.ts';
import type { CaptureResult, PostHogConfig } from 'posthog-js';

export const POSTHOG_APP = 'audexa';
export const POSTHOG_SURFACE = 'app';
export const POSTHOG_DEFAULT_HOST = 'https://us.i.posthog.com';

/** Routes of the signed-in app (src/app/(dashboard)). PostHog may run on these and nowhere else; a new (dashboard) route must be added here (a test checks). */
export const SIGNED_IN_PREFIXES = ['/episodes', '/settings', '/topics'] as const;

function firstSegment(pathname: string): string {
  return '/' + (pathname.split(/[?#]/)[0].split('/').filter(Boolean)[0] ?? '');
}

/** True for a signed-in app route that is not on the public allowlist. */
export function isSignedInPath(pathname: string | null | undefined): boolean {
  if (typeof pathname !== 'string' || isPublicPath(pathname)) return false;
  return (SIGNED_IN_PREFIXES as readonly string[]).includes(firstSegment(pathname));
}

export interface PrivacyNav { doNotTrack?: string | null; msDoNotTrack?: string | null; globalPrivacyControl?: boolean }
export interface PrivacyWin { doNotTrack?: string | null }

/** Do Not Track or Global Privacy Control: the same signals the first-party events honour. */
export function privacySignalSent(nav?: PrivacyNav, win?: PrivacyWin): boolean {
  if (nav?.globalPrivacyControl === true) return true;
  return [nav?.doNotTrack, nav?.msDoNotTrack, win?.doNotTrack].some((v) => v === '1' || v === 'yes');
}

/** The visitor turned off "Share anonymous usage statistics" in Settings: PostHog follows the same switch. */
export function usageStatsOff(store: Pick<StorageLike, 'getItem'> | null | undefined): boolean {
  try { return store?.getItem(OPT_OUT_KEY) === '1'; } catch { return false; }
}

/** Only a PostHog PROJECT key (public, write-only, "phc_...") may ship in the browser bundle; a personal "phx_" key or any other value keeps it off. */
export function isProjectKey(key: string | undefined | null): boolean {
  return typeof key === 'string' && /^phc_[A-Za-z0-9]{20,80}$/.test(key.trim());
}

/** Whether PostHog may start on this page: a key, a signed-in route, not a public one, no privacy signal, statistics not switched off. */
export function shouldStartPostHog(input: {
  key: string | undefined;
  pathname: string | null | undefined;
  nav?: PrivacyNav;
  win?: PrivacyWin;
  store?: Pick<StorageLike, 'getItem'> | null;
}): boolean {
  if (!isProjectKey(input.key)) return false;
  if (!isSignedInPath(input.pathname)) return false;
  if (privacySignalSent(input.nav, input.win)) return false;
  return !usageStatsOff(input.store);
}

/** An internal browser: marked as a test device (?test_device=1, or automation) or carrying the Gaugemint ignore flag (?audexa_ignore=1). */
export function isInternalBrowser(store: StorageLike | null, webdriver: boolean): boolean {
  return readTestDevice('', store, webdriver) || isIgnored(store);
}

// --- what goes to PostHog ---------------------------------------------------------------------------------------------

interface CapturedEvent { properties?: Record<string, unknown>; $set?: Record<string, unknown>; $set_once?: Record<string, unknown> }

/** before_send step: removes secrets in addresses from every string of the event. */
export function scrubEvent<T extends CapturedEvent | null>(cp: T): T {
  if (!cp) return cp;
  // posthog-js puts document.title on $pageview; never send it.
  if (cp.properties && 'title' in cp.properties) delete cp.properties.title;
  cp.properties = scrubProps(cp.properties);
  cp.$set = scrubProps(cp.$set);
  cp.$set_once = scrubProps(cp.$set_once);
  return cp;
}

/**
 * The init options. No person profiles, no autocapture, no automatic pageview, no recording, exceptions on.
 * `gate` is read when each event is sent: PostHog survives single-page navigation, so an event raised after the person moved to a public
 * page (an exception, say) or after they switched usage statistics off is dropped, not sent.
 */
export function buildInitOptions(host: string | undefined, gate: () => { path: string | undefined; statsOff: boolean }) {
  return {
    api_host: host || POSTHOG_DEFAULT_HOST,
    person_profiles: 'identified_only' as const,
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_performance: false,
    disable_session_recording: true,
    capture_exceptions: true,
    respect_dnt: true,
    // The random id lives in localStorage, not in a cookie (the public pages set none).
    persistence: 'localStorage' as const,
    before_send: (cp: CaptureResult | null) => {
      const g = gate();
      return !g.statsOff && isSignedInPath(g.path) ? scrubEvent(cp) : null;
    },
  } satisfies Partial<PostHogConfig>;
}

// --- failures: only points the first-party pipeline already records -----------------------------------------------------

/** Closed reason lists. Never free text, never an error message, never user content. */
export const FAILURE_REASONS = {
  // first-party twin: topic_generate_failed (code)
  topic_generate: ['generate_failed', 'generate_timeout', 'unknown'],
  // first-party twin: error_shown with code playback_error
  playback: ['playback_error', 'unknown'],
} as const;
export type FailureFeature = keyof typeof FAILURE_REASONS;

/** `audexa_<feature>_failed` with a reason from the closed list (anything else becomes "unknown"). */
export function failureEvent(feature: FailureFeature, reason: string): { name: string; props: { reason: string } } {
  const list = FAILURE_REASONS[feature] as readonly string[];
  return { name: `${POSTHOG_APP}_${feature}_failed`, props: { reason: list.includes(reason) ? reason : 'unknown' } };
}

// --- the client (browser) -----------------------------------------------------------------------------------------------

export interface PostHogLike {
  init(key: string, config: Record<string, unknown>): unknown;
  register(props: Record<string, unknown>): void;
  capture(event: string, props?: Record<string, unknown>): unknown;
}

let client: PostHogLike | null = null;
let starting: Promise<boolean> | null = null;

/** Test hook. */
export function _resetPostHogForTests() { client = null; starting = null; }

/**
 * Starts PostHog once, if it is allowed on this page. `load` is the dynamic import, so nothing is downloaded unless every condition holds.
 * Returns whether PostHog is running. Never throws.
 */
export function startPostHog(input: {
  key: string | undefined;
  host?: string;
  pathname: string | null | undefined;
  nav?: PrivacyNav;
  win?: PrivacyWin;
  store?: StorageLike | null;
  internal: boolean;
  gate?: () => { path: string | undefined; statsOff: boolean };
  load: () => Promise<PostHogLike>;
}): Promise<boolean> {
  if (client) return Promise.resolve(true);
  if (!shouldStartPostHog(input)) return Promise.resolve(false);
  if (starting) return starting;
  starting = (async () => {
    try {
      const ph = await input.load();
      ph.init(input.key as string, buildInitOptions(input.host, input.gate ?? (() => ({ path: undefined, statsOff: false }))));
      // Super properties, set once: every later event carries them (standard: app + surface; internal marks our own browsers).
      ph.register({ app: POSTHOG_APP, surface: POSTHOG_SURFACE, internal: input.internal });
      client = ph;
      return true;
    } catch {
      return false;
    } finally {
      starting = null;
    }
  })();
  return starting;
}

/** A manual page view for the current route. The address is scrubbed again in before_send. */
export function capturePageview(href: string): void {
  try { client?.capture('$pageview', { $current_url: href }); } catch { /* ignore */ }
}

/** Call at the existing failure points. A no-op when PostHog is not running. */
export function trackFailure(feature: FailureFeature, reason: string): void {
  try {
    if (!client) return;
    const e = failureEvent(feature, reason);
    client.capture(e.name, e.props);
  } catch { /* ignore */ }
}
