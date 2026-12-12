'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import type { StorageLike } from '@/lib/analytics';
import { capturePageview, isInternalBrowser, startPostHog, usageStatsOff, type PostHogLike } from '@/lib/posthog';

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST;

function safeStore(): StorageLike | null {
  try { return window.localStorage; } catch { return null; }
}

/**
 * PostHog for signed-in screens only (see lib/posthog.ts). Rendered by the (dashboard) layout, which shows nothing until someone is signed
 * in, and never by the public pages, shared Ask links or admin. With no NEXT_PUBLIC_POSTHOG_KEY it does nothing at all.
 */
export function PostHogTracker() {
  const pathname = usePathname();
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!KEY) return;
    let alive = true;
    const store = safeStore();
    void startPostHog({
      key: KEY,
      host: HOST,
      pathname,
      nav: window.navigator as unknown as { doNotTrack?: string | null; globalPrivacyControl?: boolean },
      win: window as unknown as { doNotTrack?: string | null },
      store,
      internal: isInternalBrowser(store, navigator.webdriver === true),
      gate: () => ({ path: window.location.pathname, statsOff: usageStatsOff(safeStore()) }),
      load: () => import('posthog-js').then((m) => m.default as unknown as PostHogLike),
    }).then((ok) => { if (alive) setRunning(ok); });
    return () => { alive = false; };
  }, [pathname]);

  useEffect(() => {
    if (running) capturePageview(window.location.href);
  }, [running, pathname]);

  return null;
}
