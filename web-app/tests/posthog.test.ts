import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COUNTED_PATHS, GAUGEMINT_SCRIPT_URL, isPublicPath, matchesPattern, gaugemintAttributes, applyIgnoreParam, withoutIgnoreParam, isIgnored, IGNORE_KEY,
} from '../src/lib/gaugemint.ts';
import {
  isSignedInPath, shouldStartPostHog, startPostHog, buildInitOptions, scrubEvent, failureEvent, trackFailure, capturePageview, isInternalBrowser,
  usageStatsOff, _resetPostHogForTests, FAILURE_REASONS, SIGNED_IN_PREFIXES, type PostHogLike,
} from '../src/lib/posthog.ts';
import { scrubPrivateUrls, scrubProps } from '../src/lib/analyticsScrub.ts';
import { posthogPrivacy, POSTHOG_PRIVACY_TEXT } from '../src/lib/posthogPrivacy.ts';
import { OPT_OUT_KEY, TEST_DEVICE_KEY, type StorageLike } from '../src/lib/analytics.ts';

const APP = new URL('../src/app', import.meta.url).pathname;
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

class Mem implements StorageLike {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

function fake() {
  const calls: { fn: string; args: unknown[] }[] = [];
  const ph: PostHogLike = {
    init: (...a) => { calls.push({ fn: 'init', args: a }); },
    register: (...a) => { calls.push({ fn: 'register', args: a }); },
    capture: (...a) => { calls.push({ fn: 'capture', args: a }); },
  };
  let loads = 0;
  return { calls, load: async () => { loads++; return ph; }, loads: () => loads };
}

/** Every page.tsx under src/app as a route path, with its route group ("" when none). Dynamic segments become `*`. */
function routes(dir: string, prefix = '', group = ''): { path: string; group: string }[] {
  const out: { path: string; group: string }[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const m = /^\((.+)\)$/.exec(e.name);
    const next = m ? prefix : `${prefix}/${/^\[.+\]$/.test(e.name) ? '*' : e.name}`;
    const g = m ? m[1] : group;
    if (existsSync(join(dir, e.name, 'page.tsx'))) out.push({ path: next || '/', group: g });
    out.push(...routes(join(dir, e.name), next, g));
  }
  return out;
}

// ---- Gaugemint: the public allowlist ------------------------------------------------------------------------------------------

test('public allowlist: every public page is counted, and the signed-in, share-link and admin routes are not', () => {
  const all = [{ path: '/', group: '' }, ...routes(APP)];
  // /ask/<id>: the id in the address is the only thing protecting that episode, so it is a private-token link, not a public page.
  const NOT_PUBLIC = (r: { path: string; group: string }) => r.group === 'dashboard' || r.path === '/admin' || r.path.startsWith('/ask/');
  // app/[lang] serves only the language landing pages (/es, /pt, /de; anything else is a 404).
  const publicRoutes = all.filter((r) => !NOT_PUBLIC(r)).flatMap((r) => (r.path === '/*' ? ['/es', '/pt', '/de'] : [r.path]));
  assert.deepEqual([...publicRoutes].sort(), ['/', '/about', '/auth', '/de', '/es', '/live', '/pt']);
  for (const p of publicRoutes) assert.ok(COUNTED_PATHS.some((c) => matchesPattern(p, c)), `public page ${p} is missing from COUNTED_PATHS`);
  for (const c of COUNTED_PATHS) assert.ok(publicRoutes.some((p) => matchesPattern(p, c)), `COUNTED_PATHS entry ${c} matches no public page`);
  for (const p of ['/episodes', '/episodes/abc', '/topics/ai-ml', '/settings', '/ask/3f2b8c1e-aaaa-bbbb-cccc-1234567890ab', '/admin', '/api/stream/en']) {
    assert.equal(isPublicPath(p), false, p);
  }
});

test('the tag carries the allowlist, uses the variant that understands it, and sits only on the public pages', () => {
  const attrs = gaugemintAttributes();
  assert.equal(attrs['data-domain'], 'audexa.app');
  assert.equal(attrs['data-include'], '/,/about,/auth,/live,/es,/pt,/de');
  assert.match(GAUGEMINT_SCRIPT_URL, /script\.exclusions\.js$/);
  for (const f of ['app/LandingPage.tsx', 'app/[lang]/page.tsx', 'app/about/page.tsx', 'app/auth/page.tsx', 'app/live/page.tsx']) assert.ok(src(f).includes('<GaugemintTag />'), f);
  for (const f of ['app/layout.tsx', 'app/(dashboard)/layout.tsx', 'app/ask/[id]/page.tsx', 'app/admin/page.tsx', 'app/admin/layout.tsx', 'components/analytics/PostHogTracker.tsx']) {
    assert.ok(!/GaugemintTag|guagemint/i.test(src(f)), `${f} must not load Gaugemint`);
  }
});

test('internal flag: ?audexa_ignore=1 sets it, =0 clears it, and the parameter leaves the address', () => {
  const s = new Mem();
  assert.equal(isIgnored(s), false);
  assert.equal(applyIgnoreParam('?audexa_ignore=1', s), 'set');
  assert.equal(s.getItem(IGNORE_KEY), 'true');
  assert.equal(isIgnored(s), true);
  assert.equal(applyIgnoreParam('?audexa_ignore=0', s), 'cleared');
  assert.equal(isIgnored(s), false);
  assert.equal(applyIgnoreParam('?x=1', s), null);
  assert.equal(withoutIgnoreParam('/live', '?lang=en&audexa_ignore=1', '#a'), '/live?lang=en#a');
});

// ---- PostHog: not without the key, not on public pages ---------------------------------------------------------------------------

test('every route of the signed-in group is in SIGNED_IN_PREFIXES, and none of them is public', () => {
  const top = readdirSync(join(APP, '(dashboard)'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => '/' + e.name);
  for (const d of top) assert.ok((SIGNED_IN_PREFIXES as readonly string[]).includes(d), `${d} is a signed-in route but not in SIGNED_IN_PREFIXES`);
  for (const p of SIGNED_IN_PREFIXES) assert.equal(isPublicPath(p), false, p);
  assert.equal(isSignedInPath('/topics/ai-ml'), true);
  assert.equal(isSignedInPath('/ask/abc'), false);
  assert.equal(isSignedInPath('/admin'), false);
});

test('no key: nothing starts and nothing is loaded', async () => {
  for (const key of [undefined, '', '  ']) {
    const f = fake();
    assert.equal(shouldStartPostHog({ key, pathname: '/episodes' }), false);
    assert.equal(await startPostHog({ key, pathname: '/episodes', internal: false, load: f.load }), false);
    assert.equal(f.loads(), 0);
    assert.equal(f.calls.length, 0);
  }
  _resetPostHogForTests();
});

test('public pages, share links, admin: PostHog does not load even with a key', async () => {
  for (const pathname of ['/', '/about', '/auth', '/live', '/ask/3f2b8c1e-aaaa-bbbb-cccc-1234567890ab', '/admin', '/api/stream/en', null, undefined]) {
    const f = fake();
    assert.equal(await startPostHog({ key: 'phc_testProjectKey0123456789abcdef', pathname, internal: false, load: f.load }), false, String(pathname));
    assert.equal(f.loads(), 0, String(pathname));
  }
  _resetPostHogForTests();
});

test('Do Not Track, Global Privacy Control and the Settings switch keep it off', () => {
  const base = { key: 'phc_testProjectKey0123456789abcdef', pathname: '/episodes' };
  assert.equal(shouldStartPostHog({ ...base, nav: { doNotTrack: '1' } }), false);
  assert.equal(shouldStartPostHog({ ...base, nav: { globalPrivacyControl: true } }), false);
  const off = new Mem(); off.setItem(OPT_OUT_KEY, '1');
  assert.equal(usageStatsOff(off), true);
  assert.equal(shouldStartPostHog({ ...base, store: off }), false);
  assert.equal(shouldStartPostHog({ ...base, store: new Mem() }), true);
});

test('signed-in route with a key: loads and initialises once, with the standard options and super properties', async () => {
  _resetPostHogForTests();
  const f = fake();
  const input = { key: 'phc_testProjectKey0123456789abcdef', pathname: '/topics/ai-ml', internal: true, load: f.load };
  assert.equal(await startPostHog(input), true);
  assert.equal(await startPostHog(input), true);
  assert.equal(f.loads(), 1);
  const cfg = f.calls.find((c) => c.fn === 'init')?.args[1] as Record<string, unknown>;
  assert.equal(cfg.person_profiles, 'identified_only');
  assert.equal(cfg.autocapture, false);
  assert.equal(cfg.capture_pageview, false);
  assert.equal(cfg.disable_session_recording, true);
  assert.equal(cfg.capture_exceptions, true);
  assert.equal(cfg.persistence, 'localStorage');
  assert.equal(cfg.api_host, 'https://us.i.posthog.com');
  assert.deepEqual(f.calls.find((c) => c.fn === 'register')?.args, [{ app: 'audexa', surface: 'app', internal: true }]);
  _resetPostHogForTests();
});

test('an event raised on a public page or after the Settings switch went off is dropped; others are scrubbed', () => {
  let gate = { path: '/episodes' as string | undefined, statsOff: false };
  const opts = buildInitOptions(undefined, () => gate);
  const sent = opts.before_send({ properties: { $current_url: 'https://audexa.app/episodes', $referrer: 'https://audexa.app/ask/3f2b8c1e-aaaa-bbbb-cccc-1234567890ab' } } as never) as { properties: Record<string, string> } | null;
  assert.ok(sent);
  assert.equal(sent.properties.$referrer, 'https://audexa.app/ask/<private>');
  gate = { path: '/live', statsOff: false };
  assert.equal(opts.before_send({ properties: {} } as never), null);
  gate = { path: '/episodes', statsOff: true };
  assert.equal(opts.before_send({ properties: {} } as never), null);
});

test('scrubber: share-link ids, tokens in query and fragment, nested values, untouched strings', () => {
  assert.equal(scrubPrivateUrls('https://audexa.app/episodes'), 'https://audexa.app/episodes');
  assert.equal(scrubPrivateUrls('/live?lang=en&utm_source=x'), '/live?lang=en&utm_source=x');
  assert.equal(scrubPrivateUrls('/ask/abc-123?x=1'), '/ask/<private>?x=1');
  assert.equal(scrubPrivateUrls('/admin#access_token=AAA&refresh_token=BBB'), '/admin#access_token=<private>&refresh_token=<private>');
  assert.deepEqual(scrubProps({ a: [{ b: '/ask/zzz' }] }), { a: [{ b: '/ask/<private>' }] });
  assert.equal(scrubProps(undefined), undefined);
  assert.equal(scrubEvent(null), null);
});

test('failure events: audexa_<feature>_failed with a fixed reason, anything else is "unknown"', async () => {
  assert.deepEqual(failureEvent('topic_generate', 'generate_timeout'), { name: 'audexa_topic_generate_failed', props: { reason: 'generate_timeout' } });
  assert.deepEqual(failureEvent('playback', 'playback_error'), { name: 'audexa_playback_failed', props: { reason: 'playback_error' } });
  assert.deepEqual(failureEvent('playback', 'Error: a message'), { name: 'audexa_playback_failed', props: { reason: 'unknown' } });
  for (const list of Object.values(FAILURE_REASONS)) assert.ok(list.every((r) => /^[a-z_]+$/.test(r)));
  _resetPostHogForTests();
  trackFailure('playback', 'playback_error'); // not running: no-op, no throw
  const f = fake();
  await startPostHog({ key: 'phc_testProjectKey0123456789abcdef', pathname: '/episodes', internal: false, load: f.load });
  trackFailure('topic_generate', 'generate_failed');
  capturePageview('https://audexa.app/episodes');
  assert.deepEqual(f.calls.at(-2), { fn: 'capture', args: ['audexa_topic_generate_failed', { reason: 'generate_failed' }] });
  assert.deepEqual(f.calls.at(-1), { fn: 'capture', args: ['$pageview', { $current_url: 'https://audexa.app/episodes' }] });
  _resetPostHogForTests();
});

test('the failure hooks sit at points the first-party pipeline already records, and no identify exists', () => {
  assert.ok(src('app/(dashboard)/topics/[id]/page.tsx').includes("trackFailure('topic_generate', code)"));
  assert.ok(src('components/player/PlaybackProvider.tsx').includes("trackFailure('playback', 'playback_error')"));
  assert.ok(!/identify\(/.test(src('lib/posthog.ts').replace(/\/\/.*$/gm, '')), 'no identify: the web app has no internal user id');
});

test('internal browser: test-device mark, automation or the ignore flag', () => {
  const s = new Mem();
  assert.equal(isInternalBrowser(s, false), false);
  assert.equal(isInternalBrowser(s, true), true);
  s.setItem(TEST_DEVICE_KEY, '1');
  assert.equal(isInternalBrowser(s, false), true);
  const t = new Mem(); t.setItem(IGNORE_KEY, 'true');
  assert.equal(isInternalBrowser(t, false), true);
});

test('privacy wording only exists when the key is set, and has no em dash', () => {
  assert.equal(posthogPrivacy(undefined), null);
  assert.equal(posthogPrivacy(''), null);
  assert.equal(posthogPrivacy(' '), null);
  assert.equal(posthogPrivacy('phc_testProjectKey0123456789abcdef'), POSTHOG_PRIVACY_TEXT);
  assert.match(POSTHOG_PRIVACY_TEXT, /PostHog/);
  assert.doesNotMatch(POSTHOG_PRIVACY_TEXT, /—|–| -- /);
  assert.ok(src('app/(dashboard)/settings/page.tsx').includes('posthogPrivacy(process.env.NEXT_PUBLIC_POSTHOG_KEY)'));
});

test('only a public project key (phc_) starts PostHog or shows the privacy text', () => {
  for (const bad of ['k', 'phc_short', 'phx_personalKey0123456789abcdef']) {
    assert.equal(shouldStartPostHog({ key: bad, pathname: '/episodes' }), false, bad);
    assert.equal(posthogPrivacy(bad), null, bad);
  }
  assert.equal(shouldStartPostHog({ key: 'phc_testProjectKey0123456789abcdef', pathname: '/episodes' }), true);
});

test('the page title is dropped and emails are replaced anywhere in an event, exception stacks included', () => {
  const cp = scrubEvent({ properties: { title: 'My topic', $exception_list: [{ value: 'no user a.b@example.com', stacktrace: { frames: [{ filename: 'https://audexa.app/ask/abc?code=1' }] } }] } }) as any;
  assert.equal('title' in cp.properties, false);
  assert.equal(cp.properties.$exception_list[0].value, 'no user <email>');
  assert.equal(cp.properties.$exception_list[0].stacktrace.frames[0].filename, 'https://audexa.app/ask/<private>?code=<private>');
});
