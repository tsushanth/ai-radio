// The public Spanish, Portuguese and German pages: https://audexa.app/es, /pt and /de.
// One page per language with today's episodes, not one page per episode: the scripts are written by AI from headlines, so thousands of
// episode or transcript pages would be the kind of scaled, thin content search engines act against. Episodes are only playable here.
// Pure functions and text, no React, so they run under plain `node --test`. The text had no native review.
import { PLAY_PACKAGE, SITE } from './share.ts';

export const LANG_PAGES = ['es', 'pt', 'de'] as const;
export type LangPage = (typeof LANG_PAGES)[number];

export const isLangPage = (v: unknown): v is LangPage => (LANG_PAGES as readonly unknown[]).includes(v);

/** BCP 47 tags for `lang` and hreflang. The Portuguese is Brazilian (voices and wording), but it is the only Portuguese page, so hreflang stays "pt". */
export const HTML_LANG: Record<LangPage, string> = { es: 'es', pt: 'pt-BR', de: 'de' };

export const ALTERNATES: Record<string, string> = { en: '/', es: '/es', pt: '/pt', de: '/de', 'x-default': '/' };

export interface LangCopy {
  name: string;
  title: string;
  description: string;
  h1: string;
  intro: string;
  today: string;
  empty: string;
  install: string;
  installNote: string;
  howTitle: string;
  how: string[];
  aiTitle: string;
  ai: string;
  about: string;
  privacy: string;
  minutes: (n: number) => string;
}

export const COPY: Record<LangPage, LangCopy> = {
  es: {
    name: 'Español',
    title: 'Audexa en español: noticias en audio hechas con IA, cada día',
    description: 'Episodios cortos en español sobre noticias, fútbol, economía, tecnología y ciencia. Dos voces de IA, episodios nuevos cada día. Escúchalos aquí sin registrarte.',
    h1: 'Noticias en audio, en español, cada día',
    intro: 'Dos presentadores con voz de IA resumen los titulares del día en episodios de pocos minutos. Pulsa y escucha: no hace falta registrarse.',
    today: 'Episodios más recientes',
    empty: 'Ahora mismo no podemos mostrar los episodios. Vuelve a intentarlo en unos minutos.',
    install: 'Descargar para Android',
    installNote: 'En la app puedes escuchar los episodios uno tras otro, guardar tus temas y activar un recordatorio diario.',
    howTitle: 'Cómo funciona',
    how: ['Cada día se preparan episodios nuevos sobre cada tema.', 'Los guiones se escriben sobre todo a partir de titulares y resúmenes de medios publicados.', 'En la app eliges los temas que te interesan.'],
    aiTitle: 'Hecho con IA',
    ai: 'Los guiones y las voces se generan con inteligencia artificial y nadie los revisa antes de publicarse. Pueden contener errores: si algo es importante para ti, compruébalo en el medio original.',
    about: 'Audexa en inglés',
    privacy: 'Privacidad (en inglés)',
    minutes: (n) => `${n} min`,
  },
  pt: {
    name: 'Português',
    title: 'Audexa em português: notícias em áudio feitas com IA, todo dia',
    description: 'Episódios curtos em português sobre notícias do Brasil, futebol, finanças, tecnologia e ciência. Duas vozes de IA, episódios novos todo dia. Ouça aqui sem cadastro.',
    h1: 'Notícias em áudio, em português, todo dia',
    intro: 'Dois apresentadores com voz de IA resumem as manchetes do dia em episódios de poucos minutos. É só tocar e ouvir, sem cadastro.',
    today: 'Episódios mais recentes',
    empty: 'Não conseguimos mostrar os episódios agora. Tente de novo em alguns minutos.',
    install: 'Baixar para Android',
    installNote: 'No app você ouve os episódios um atrás do outro, salva seus temas e ativa um lembrete diário.',
    howTitle: 'Como funciona',
    how: ['Todo dia são preparados episódios novos sobre cada tema.', 'Os roteiros são escritos principalmente a partir de manchetes e resumos publicados por veículos de imprensa.', 'No app você escolhe os temas que interessam.'],
    aiTitle: 'Feito com IA',
    ai: 'Os roteiros e as vozes são gerados por inteligência artificial e ninguém os revisa antes da publicação. Podem conter erros: se algo for importante para você, confira no veículo original.',
    about: 'Audexa em inglês',
    privacy: 'Privacidade (em inglês)',
    minutes: (n) => `${n} min`,
  },
  de: {
    name: 'Deutsch',
    title: 'Audexa auf Deutsch: Nachrichten zum Hören, täglich mit KI erstellt',
    description: 'Kurze Folgen auf Deutsch zu Nachrichten, Wirtschaft, Technik und Wissenschaft. Zwei KI-Stimmen, jeden Tag neue Folgen. Hier direkt anhören, ohne Anmeldung.',
    h1: 'Nachrichten zum Hören, auf Deutsch, jeden Tag',
    intro: 'Zwei KI-Stimmen fassen die Schlagzeilen des Tages in Folgen von wenigen Minuten zusammen. Einfach antippen und hören, ohne Anmeldung.',
    today: 'Neueste Folgen',
    empty: 'Die Folgen können gerade nicht angezeigt werden. Bitte versuche es in ein paar Minuten noch einmal.',
    install: 'Für Android herunterladen',
    installNote: 'In der App laufen die Folgen nacheinander, du kannst Themen speichern und dich täglich erinnern lassen.',
    howTitle: 'So funktioniert es',
    how: ['Jeden Tag entstehen neue Folgen zu jedem Thema.', 'Die Texte entstehen vor allem aus Schlagzeilen und Kurzfassungen veröffentlichter Medien.', 'In der App wählst du die Themen, die dich interessieren.'],
    aiTitle: 'Mit KI erstellt',
    ai: 'Texte und Stimmen werden von künstlicher Intelligenz erzeugt und vor der Veröffentlichung nicht geprüft. Fehler sind möglich: Wenn dir etwas wichtig ist, prüfe es beim ursprünglichen Medium.',
    about: 'Audexa auf Englisch',
    privacy: 'Datenschutz (auf Englisch)',
    minutes: (n) => `${n} Min.`,
  },
};

export interface PageEpisode {
  id: string;
  topicId: string;
  title: string;
  audioUrl: string;
  minutes: number | null;
}

/** Most a page shows. The server already puts the news first. */
export const MAX_EPISODES = 12;

/** The playable episodes of a playlist answer ({ data: { items } }). Anything malformed is dropped; a bad answer gives an empty list. */
export function episodesFrom(body: unknown): PageEpisode[] {
  const items = (body as { data?: { items?: unknown } } | null)?.data?.items;
  if (!Array.isArray(items)) return [];
  const out: PageEpisode[] = [];
  for (const raw of items) {
    const i = raw as Record<string, unknown> | null;
    if (!i || typeof i.episodeId !== 'string' || typeof i.topicId !== 'string' || typeof i.title !== 'string' || !i.title.trim()) continue;
    if (typeof i.audioUrl !== 'string' || !i.audioUrl.startsWith('https://')) continue;
    const s = typeof i.durationSeconds === 'number' && i.durationSeconds > 0 ? i.durationSeconds : null;
    out.push({ id: i.episodeId, topicId: i.topicId, title: i.title.trim(), audioUrl: i.audioUrl, minutes: s === null ? null : Math.max(1, Math.round(s / 60)) });
    if (out.length === MAX_EPISODES) break;
  }
  return out;
}

/** Play link that shows the listing in the page's language and says which page sent the install. */
export function langPlayUrl(lang: LangPage): string {
  const referrer = `utm_source=audexa_web&utm_medium=web&utm_campaign=lang_${lang}`;
  return `https://play.google.com/store/apps/details?id=${PLAY_PACKAGE}&hl=${HTML_LANG[lang]}&referrer=${encodeURIComponent(referrer)}`;
}

/** Every page a search engine should know. Signed-in, share and admin pages are left out. */
export function sitemapEntries(): Array<{ url: string; alternates?: { languages: Record<string, string> } }> {
  const languages = Object.fromEntries(Object.entries(ALTERNATES).map(([k, path]) => [k, `${SITE}${path}`]));
  return [
    ...[...new Set(Object.values(ALTERNATES))].map((path) => ({ url: `${SITE}${path}`, alternates: { languages } })),
    { url: `${SITE}/live` },
    { url: `${SITE}/about` },
  ];
}
