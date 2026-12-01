/**
 * Story sources for the additional languages. No Exa, no Reddit, no per-language curation beyond a short feed table:
 *
 *   native topics     publisher RSS (general news topics only) then Google News section feeds for the language's edition
 *                     (https://news.google.com/rss/headlines/section/topic/<SECTION>?hl=..&gl=..&ceid=..), in the local language.
 *   translate topics  (gaming, eli5, simulate-this) and native topics that came back with too few stories: the topic's normal English
 *                     sources (headline preview mode: no Exa, no Reddit replies), retold in the target language by the script prompt.
 *
 * Licensing note: Google News RSS terms are not a commercial licence. Same practice as the English path today (Ask, suggested topics):
 * headlines and outlet names only, paraphrased on air, no quotes (the prompt guardrails enforce that).
 */
import Parser from 'rss-parser';
import { contentAggregator, MIN_STORIES } from '../content/aggregator.service';
import type { AggregatedStory, TopicContent, TopicDefinition } from '../../types/topics';
import { launchTopic, type LanguageSpec } from './registry';

export interface PublisherFeed { name: string; url: string }

/**
 * Publisher feeds checked live on 2026-11-15 (up and fresh). Public broadcasters and wire services preferred. Meduza is deliberately
 * not used for ru. Dead or blocked then: Kathimerini, NDTV Hindi, Telex, Polskie Radio, Agerpres, NHK (stale since August), DW Polish.
 */
export const PUBLISHER_FEEDS: Record<string, PublisherFeed[]> = {
  cs: [{ name: 'CT24', url: 'https://ct24.ceskatelevize.cz/rss/hlavni-zpravy' }, { name: 'iROZHLAS', url: 'https://www.irozhlas.cz/rss/irozhlas' }],
  el: [{ name: 'ERT News', url: 'https://www.ertnews.gr/feed/' }],
  fi: [{ name: 'Yle', url: 'https://feeds.yle.fi/uutiset/v1/majorHeadlines/YLE_UUTISET.rss' }],
  hi: [{ name: 'BBC Hindi', url: 'https://feeds.bbci.co.uk/hindi/rss.xml' }],
  hu: [{ name: 'HVG', url: 'https://hvg.hu/rss' }],
  id: [{ name: 'Antara', url: 'https://www.antaranews.com/rss/terkini.xml' }, { name: 'BBC Indonesia', url: 'https://feeds.bbci.co.uk/indonesia/rss.xml' }],
  nl: [{ name: 'NOS', url: 'https://feeds.nos.nl/nosnieuwsalgemeen' }, { name: 'NU.nl', url: 'https://www.nu.nl/rss/Algemeen' }],
  pl: [{ name: 'TVN24', url: 'https://tvn24.pl/najnowsze.xml' }],
  ro: [{ name: 'Digi24', url: 'https://www.digi24.ro/rss' }],
  ru: [{ name: 'BBC Russian', url: 'https://feeds.bbci.co.uk/russian/rss.xml' }, { name: 'DW Russian', url: 'https://rss.dw.com/rdf/rss-ru-all' }],
  sv: [{ name: 'SVT', url: 'https://www.svt.se/nyheter/rss.xml' }, { name: 'Sveriges Radio', url: 'https://api.sr.se/api/rss/program/83?format=145' }],
  tr: [{ name: 'BBC Turkce', url: 'https://feeds.bbci.co.uk/turkce/rss.xml' }, { name: 'TRT Haber', url: 'https://www.trthaber.com/manset_articles.rss' }],
  // Wave 3 (checked live 2026-11-20). ca, ms, sk, th: Google News only (no publisher feed that was up and fresh and clean).
  ar: [{ name: 'BBC Arabic', url: 'https://feeds.bbci.co.uk/arabic/rss.xml' }],
  hr: [{ name: 'Index.hr', url: 'https://www.index.hr/rss' }, { name: 'N1 Hrvatska', url: 'https://n1info.hr/feed/' }, { name: 'Jutarnji list', url: 'https://www.jutarnji.hr/feed' }],
  no: [{ name: 'NRK', url: 'https://www.nrk.no/toppsaker.rss' }],
  sl: [{ name: 'RTV Slovenija', url: 'https://img.rtvslo.si/feeds/00.xml' }],
  sr: [{ name: 'BBC na srpskom', url: 'https://feeds.bbci.co.uk/serbian/lat/rss.xml' }],
  vi: [{ name: 'VnExpress', url: 'https://vnexpress.net/rss/tin-moi-nhat.rss' }, { name: 'BBC Vietnamese', url: 'https://feeds.bbci.co.uk/vietnamese/rss.xml' }],
  // Radio languages that are not podcast-registry languages (services/radio): checked live 2026-11-28 by `radio-playlists.js feeds`.
  es: [{ name: 'BBC Mundo', url: 'https://feeds.bbci.co.uk/mundo/rss.xml' }, { name: 'DW Español', url: 'https://rss.dw.com/rdf/rss-sp-all' }],
  pt: [{ name: 'BBC Brasil', url: 'https://feeds.bbci.co.uk/portuguese/rss.xml' }, { name: 'DW Brasil', url: 'https://rss.dw.com/rdf/rss-br-all' }],
  de: [{ name: 'Tagesschau', url: 'https://www.tagesschau.de/index~rss2.xml' }, { name: 'DW Deutsch', url: 'https://rss.dw.com/rdf/rss-de-all' }],
  fr: [{ name: 'France 24', url: 'https://www.france24.com/fr/rss' }, { name: 'RFI', url: 'https://www.rfi.fr/fr/rss' }],
  it: [{ name: 'ANSA', url: 'https://www.ansa.it/sito/ansait_rss.xml' }],
  bn: [{ name: 'BBC Bangla', url: 'https://feeds.bbci.co.uk/bengali/rss.xml' }],
  ur: [{ name: 'BBC Urdu', url: 'https://feeds.bbci.co.uk/urdu/rss.xml' }],
  sw: [{ name: 'BBC Swahili', url: 'https://feeds.bbci.co.uk/swahili/rss.xml' }],
  uk: [{ name: 'Ukrainska Pravda', url: 'https://www.pravda.com.ua/rss/' }, { name: 'BBC Ukrainian', url: 'https://feeds.bbci.co.uk/ukrainian/rss.xml' }, { name: 'Ukrinform', url: 'https://www.ukrinform.ua/rss/block-lastnews' }],
};

export const GOOGLE_NEWS_SECTIONS = ['WORLD', 'NATION', 'BUSINESS', 'TECHNOLOGY', 'SCIENCE', 'HEALTH', 'ENTERTAINMENT', 'SPORTS'] as const;

export function googleNewsSectionUrl(spec: Pick<LanguageSpec, 'edition'>, section: string): string {
  if (!spec.edition) throw new Error('this language has no Google News edition');
  return `https://news.google.com/rss/headlines/section/topic/${section}?${spec.edition}`;
}

const PER_FEED = 10;
const MAX_STORIES = 12;
const MAX_AGE_HOURS = 72;

export interface SourceDeps {
  /** Returns the feed XML. Default: fetch with a 10 s timeout. */
  fetchXml?: (url: string) => Promise<string>;
  /** The topic's English stories (preview mode: no Exa). */
  englishStories?: (topic: TopicDefinition) => Promise<TopicContent>;
  now?: () => number;
}

/** A feed is a few hundred KB at most; anything past this is refused (a hostile or broken feed must not fill memory). */
export const MAX_FEED_BYTES = 2 * 1024 * 1024;
/** Longest headline put into a script prompt (characters): feed text is untrusted input. */
export const MAX_TITLE_CHARS = 200;

/** Reads a response body as text, failing as soon as it passes `maxBytes` (also when no Content-Length is sent). */
export async function readCappedText(res: Pick<Response, 'body' | 'headers' | 'text'>, maxBytes = MAX_FEED_BYTES): Promise<string> {
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('feed too large');
  if (!res.body) { const t = await res.text(); if (Buffer.byteLength(t) > maxBytes) throw new Error('feed too large'); return t; }
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new Error('feed too large'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const defaultFetchXml = async (url: string): Promise<string> => {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AudexaBot/1.0)', Accept: 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(10_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return readCappedText(res);
};

const parser = new Parser();

/** Google News titles end with " - Outlet". */
export function splitGoogleTitle(raw: string): { title: string; source?: string } {
  const i = raw.lastIndexOf(' - ');
  if (i >= 4 && raw.length - i < 60) return { title: raw.slice(0, i).trim(), source: raw.slice(i + 3).trim() };
  return { title: raw.trim() };
}

const stripHtml = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim();

async function readFeed(url: string, sourceName: string, google: boolean, deps: SourceDeps): Promise<AggregatedStory[]> {
  const xml = await (deps.fetchXml ?? defaultFetchXml)(url);
  const feed = await parser.parseString(xml);
  const cutoff = (deps.now?.() ?? Date.now()) - MAX_AGE_HOURS * 3600_000;
  const out: AggregatedStory[] = [];
  for (const item of feed.items ?? []) {
    const raw = (item.title ?? '').trim().slice(0, 2 * MAX_TITLE_CHARS);
    if (!raw) continue;
    const publishedAt = item.isoDate ? new Date(item.isoDate) : undefined;
    if (publishedAt && !Number.isNaN(publishedAt.getTime()) && publishedAt.getTime() < cutoff) continue;
    const t = google ? splitGoogleTitle(raw) : { title: raw, source: undefined };
    const summary = google ? undefined : stripHtml(item.contentSnippet ?? item.content ?? '').slice(0, 300) || undefined;
    out.push({ title: t.title.slice(0, MAX_TITLE_CHARS), source: (t.source ?? sourceName).slice(0, 80), sourceType: 'rss', summary, url: item.link, publishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt : undefined });
    if (out.length >= PER_FEED) break;
  }
  return out;
}

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function dedupeAndRank(stories: AggregatedStory[], prefer: string[] = []): AggregatedStory[] {
  const seen = new Set<string>();
  const unique = stories.filter((s) => { const k = norm(s.title).slice(0, 80); if (!k || seen.has(k)) return false; seen.add(k); return true; });
  if (prefer.length === 0) return unique;
  const hit = (s: AggregatedStory) => { const t = ` ${norm(s.title)} `; return prefer.some((p) => t.includes(` ${p.toLowerCase()} `) || t.includes(p.toLowerCase())); };
  return [...unique.filter(hit), ...unique.filter((s) => !hit(s))];
}

export interface LanguageStories {
  stories: AggregatedStory[];
  /** 'native': local-language headlines. 'english': English stories the script must retell in the target language. */
  sourceLanguage: 'native' | 'english';
  /** Where they came from, for logs and tests. */
  via: 'publisher+google' | 'google' | 'english-translate' | 'english-fallback';
  totalSources: number;
  successfulSources: number;
}

export async function fetchLanguageStories(topic: TopicDefinition, spec: LanguageSpec, deps: SourceDeps = {}): Promise<LanguageStories> {
  const lt = launchTopic(topic.id);
  const english = async (via: LanguageStories['via']): Promise<LanguageStories> => {
    const get = deps.englishStories ?? ((t: TopicDefinition) => contentAggregator.aggregateTopicContent(t, { preview: true }));
    const c = await get(topic);
    return { stories: c.stories, sourceLanguage: 'english', via, totalSources: c.totalSources, successfulSources: c.successfulSources };
  };
  if (!lt || lt.mode === 'translate') return english('english-translate');

  const urls: Array<{ url: string; name: string; google: boolean }> = [];
  if (lt.publisherFirst) for (const f of PUBLISHER_FEEDS[spec.code] ?? []) urls.push({ url: f.url, name: f.name, google: false });
  // A language with an empty edition (hr) has no Google News edition: only its publisher feeds, else the English sources are retold.
  for (const section of spec.edition ? (lt.sections ?? []) : []) urls.push({ url: googleNewsSectionUrl(spec, section), name: 'Google News', google: true });

  if (urls.length === 0) return english('english-fallback');
  const results = await Promise.allSettled(urls.map((u) => readFeed(u.url, u.name, u.google, deps)));
  const stories: AggregatedStory[] = [];
  let ok = 0;
  results.forEach((r) => { if (r.status === 'fulfilled') { ok++; stories.push(...r.value); } });
  const ranked = dedupeAndRank(stories, lt.prefer).slice(0, MAX_STORIES);
  if (ranked.length >= MIN_STORIES) {
    return { stories: ranked, sourceLanguage: 'native', via: lt.publisherFirst && PUBLISHER_FEEDS[spec.code] ? 'publisher+google' : 'google', totalSources: urls.length, successfulSources: ok };
  }
  console.warn(`[languages] ${spec.code}/${topic.id}: only ${ranked.length} local stories, retelling the English sources`);
  return english('english-fallback');
}
