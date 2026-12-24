import type { Metadata } from 'next';
import { SITE } from '@/lib/share';

// /about is a client page and cannot export metadata; its canonical (it is in the sitemap) lives here.
export const metadata: Metadata = { metadataBase: new URL(SITE), alternates: { canonical: '/about' } };

export default function AboutLayout({ children }: { children: React.ReactNode }) {
  return children;
}
