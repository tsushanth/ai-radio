'use client';

import { useEffect, useState } from 'react';
import Script from 'next/script';
import { GAUGEMINT_SCRIPT_URL, applyIgnoreFromUrl, gaugemintAttributes } from '@/lib/gaugemint';

/**
 * The Gaugemint visit counter (our own cookieless analytics). Rendered only by the public pages (home, about, sign-in, live), never by the
 * root layout, the signed-in app, shared Ask links or admin. `data-include` limits what is counted even after single-page navigation.
 * A browser carrying the internal flag (?audexa_ignore=1) never loads it. It must stay a classic script (it reads document.currentScript
 * for data-domain). See lib/gaugemint.ts.
 */
export function GaugemintTag() {
  const [load, setLoad] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only check, after hydration
    setLoad(!applyIgnoreFromUrl());
  }, []);
  if (!load) return null;
  return <Script id="gaugemint" defer src={GAUGEMINT_SCRIPT_URL} strategy="afterInteractive" {...gaugemintAttributes()} />;
}
