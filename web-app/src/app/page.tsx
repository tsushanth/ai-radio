import type { Metadata } from 'next';
import { ALTERNATES } from '@/lib/lang-pages';
import { SITE } from '@/lib/share';
import LandingPage from './LandingPage';

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: 'Audexa: AI podcasts and radio on the topics you choose',
  description: 'Two AI hosts cover the topics you pick in short daily episodes. Play the live radio in your browser, or get the app.',
  alternates: { canonical: '/', languages: ALTERNATES },
};

export default function Page() {
  return <LandingPage />;
}
