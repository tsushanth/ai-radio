import type { Metadata } from 'next';
import Link from 'next/link';
import { GaugemintTag } from '@/components/analytics/GaugemintTag';
import { CloudflareWebAnalytics } from '@/components/analytics/CloudflareWebAnalytics';
import { notFound } from 'next/navigation';
import { EpisodeAudio } from '@/components/lang/EpisodeAudio';
import { ALTERNATES, COPY, HTML_LANG, LANG_PAGES, episodesFrom, isLangPage, langPlayUrl, type LangPage, type PageEpisode } from '@/lib/lang-pages';
import { SITE } from '@/lib/share';

// Public page per language: https://audexa.app/es, /pt, /de. No sign-in. Rendered on the server, refreshed at most every 30 minutes.
export const revalidate = 1800;
export const dynamicParams = false;

export function generateStaticParams() {
  return LANG_PAGES.map((lang) => ({ lang }));
}

type Params = Promise<{ lang: string }>;

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://ai-radio-backend.fly.dev/api';

/** Empty when the server is slow or down: the page still renders, with a line saying so, and is tried again at the next refresh. */
async function latest(lang: LangPage): Promise<PageEpisode[]> {
  try {
    const res = await fetch(`${API_URL}/config/stations/${lang}/playlist`, { next: { revalidate }, signal: AbortSignal.timeout(8000) });
    return res.ok ? episodesFrom(await res.json()) : [];
  } catch {
    return [];
  }
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang } = await params;
  if (!isLangPage(lang)) return {};
  const { title, description } = COPY[lang];
  return {
    metadataBase: new URL(SITE),
    title,
    description,
    alternates: { canonical: `/${lang}`, languages: ALTERNATES },
    openGraph: { type: 'website', url: `/${lang}`, siteName: 'Audexa', title, description, images: ['/favicon.png'] },
    twitter: { card: 'summary', title, description, images: ['/favicon.png'] },
  };
}

export default async function LanguagePage({ params }: { params: Params }) {
  const { lang } = await params;
  if (!isLangPage(lang)) notFound();
  const t = COPY[lang];
  const episodes = await latest(lang);

  return (
    <div lang={HTML_LANG[lang]} className="min-h-screen bg-gray-900 text-white">
      {/* Same cookieless visit counter as the home page (see app/LandingPage.tsx); these paths are on its allowlist (lib/gaugemint.ts) */}
      <GaugemintTag />
      <header className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-4 px-4 py-5">
        <Link href={`/${lang}`} className="text-xl font-bold">Audexa</Link>
        <nav className="flex gap-4 text-sm text-gray-300">
          <Link href="/" hrefLang="en" lang="en" className="hover:text-white">English</Link>
          {LANG_PAGES.map((l) => (
            <Link key={l} href={`/${l}`} hrefLang={l} lang={HTML_LANG[l]} aria-current={l === lang ? 'page' : undefined} className={l === lang ? 'font-semibold text-white' : 'hover:text-white'}>
              {COPY[l].name}
            </Link>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-16">
        <h1 className="mt-6 text-4xl font-bold tracking-tight">{t.h1}</h1>
        <p className="mt-4 text-lg text-gray-300">{t.intro}</p>
        <a href={langPlayUrl(lang)} className="mt-6 inline-block rounded-xl bg-orange-500 px-6 py-3 font-semibold text-gray-900 hover:bg-orange-400">{t.install}</a>
        <p className="mt-3 text-sm text-gray-300">{t.installNote}</p>

        <section className="mt-12">
          <h2 className="text-2xl font-semibold">{t.today}</h2>
          {episodes.length === 0 ? (
            <p className="mt-4 text-gray-300">{t.empty}</p>
          ) : (
            <ul className="mt-4 space-y-4">
              {episodes.map((e) => (
                <li key={e.id} className="rounded-2xl bg-gray-800 p-4">
                  <h3 className="font-medium">
                    {e.title}
                    {e.minutes !== null && <span className="ml-2 text-sm font-normal text-gray-300">{t.minutes(e.minutes)}</span>}
                  </h3>
                  <EpisodeAudio src={e.audioUrl} title={e.title} language={lang} topicId={e.topicId} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-12">
          <h2 className="text-2xl font-semibold">{t.howTitle}</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-gray-300">
            {t.how.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </section>

        <section className="mt-12">
          <h2 className="text-2xl font-semibold">{t.aiTitle}</h2>
          <p className="mt-4 text-gray-300">{t.ai}</p>
        </section>
      </main>

      <footer className="mx-auto flex max-w-3xl gap-6 border-t border-white/10 px-4 py-8 text-sm text-gray-300">
        <Link href="/" hrefLang="en" className="hover:text-white">{t.about}</Link>
        <a href="https://kreativekoala.llc/privacy" className="hover:text-white">{t.privacy}</a>
      </footer>
      {/* Cloudflare Web Analytics: public pages only, last in the page (components/analytics/CloudflareWebAnalytics.tsx). */}
      <CloudflareWebAnalytics />
    </div>
  );
}
