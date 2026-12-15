/**
 * Names and descriptions, in Spanish, Portuguese (Brazil) and German, of the shows for everyone ('all') that are not in TOPIC_I18N.
 * The daily batch makes all of them in es, pt and de, but until now a listener saw the English base text, for example an episode
 * called "artificial-intelligence - martes, 15 de diciembre" described as "A radio topic configuration for AI news ... in English."
 *
 * Machine-written, not reviewed by native speakers. Shape as in topic-names.ts: topicId -> language -> [name, description].
 * Used by localizeTopic after the database row and TOPIC_I18N. Other languages keep the English base text, as before.
 */
export const DAILY_SHOW_LANGUAGES = ['es', 'pt', 'de'] as const;

export const DAILY_SHOW_I18N: Record<string, Record<(typeof DAILY_SHOW_LANGUAGES)[number], [name: string, description: string]>> = {
  'a24-studio': {
    es: ['El cine de A24', 'Estrenos y novedades del estudio de cine A24'],
    pt: ['O cinema da A24', 'Estreias e novidades do estúdio de cinema A24'],
    de: ['A24 im Kino', 'Filmstarts und Neues vom Filmstudio A24'],
  },
  'ai-artificial-intelligence': {
    es: ['Inteligencia artificial hoy', 'Noticias y análisis sobre inteligencia artificial'],
    pt: ['Inteligência artificial hoje', 'Notícias e análises sobre inteligência artificial'],
    de: ['Künstliche Intelligenz heute', 'Nachrichten und Einordnung zu künstlicher Intelligenz'],
  },
  'ai-research-frontier': {
    es: ['La frontera de la IA', 'Lo más nuevo de la investigación en inteligencia artificial'],
    pt: ['Fronteira da IA', 'O que há de mais novo na pesquisa em inteligência artificial'],
    de: ['KI-Forschung aktuell', 'Neues aus der Forschung zu künstlicher Intelligenz'],
  },
  'climate-watch': {
    es: ['Clima y medio ambiente', 'Noticias del clima y soluciones para el medio ambiente'],
    pt: ['Clima e meio ambiente', 'Notícias do clima e soluções para o meio ambiente'],
    de: ['Klima und Umwelt', 'Klimanachrichten und Lösungen für die Umwelt'],
  },
  'crypto-blockchain': {
    es: ['Cripto y blockchain', 'Noticias de criptomonedas, DeFi y tecnología blockchain'],
    pt: ['Cripto e blockchain', 'Notícias de criptomoedas, DeFi e tecnologia blockchain'],
    de: ['Krypto und Blockchain', 'Nachrichten zu Kryptowährungen, DeFi und Blockchain-Technik'],
  },
  'crypto-corner': {
    es: ['El rincón cripto', 'El mercado y la cultura de las criptomonedas'],
    pt: ['Cantinho cripto', 'O mercado e a cultura das criptomoedas'],
    de: ['Krypto-Ecke', 'Markt und Kultur rund um Kryptowährungen'],
  },
  'dead-founders-club': {
    es: ['El club de los fundadores muertos', 'Figuras históricas comentan el presente'],
    pt: ['Clube dos fundadores mortos', 'Figuras históricas comentam o presente'],
    de: ['Club der toten Gründer', 'Historische Persönlichkeiten kommentieren die Gegenwart'],
  },
  'european-news': {
    es: ['Europa hoy', 'Política, economía y sociedad en Europa'],
    pt: ['Europa hoje', 'Política, economia e sociedade na Europa'],
    de: ['Europa heute', 'Politik, Wirtschaft und Gesellschaft in Europa'],
  },
  'f1-racing': {
    es: ['Fórmula 1', 'Noticias y carreras de la Fórmula 1'],
    pt: ['Fórmula 1', 'Notícias e corridas da Fórmula 1'],
    de: ['Formel 1', 'Nachrichten und Rennen aus der Formel 1'],
  },
  'future-shock': {
    es: ['El futuro que viene', 'Escenarios del futuro contados con detalle'],
    pt: ['O futuro que vem aí', 'Cenários do futuro contados em detalhe'],
    de: ['Blick in die Zukunft', 'Zukunftsszenarien, anschaulich erzählt'],
  },
  'life-hacks': {
    es: ['Trucos: ¿genial o desastre?', 'Trucos para el día a día, puestos a prueba'],
    pt: ['Truques: genial ou furada?', 'Truques para o dia a dia, postos à prova'],
    de: ['Lifehacks: top oder Flop?', 'Alltagstricks auf dem Prüfstand'],
  },
  'nba-basketball': {
    es: ['Baloncesto NBA', 'Resultados y noticias de la NBA'],
    pt: ['Basquete da NBA', 'Resultados e notícias da NBA'],
    de: ['NBA-Basketball', 'Ergebnisse und Nachrichten aus der NBA'],
  },
  'now-streaming': {
    es: ['Qué ver hoy', 'Comentarios sobre películas y series'],
    pt: ['O que assistir hoje', 'Comentários sobre filmes e séries'],
    de: ['Was heute streamen?', 'Filme und Serien besprochen'],
  },
  'open-source-spotlight': {
    es: ['Código abierto en foco', 'Proyectos de código abierto que llaman la atención'],
    pt: ['Código aberto em foco', 'Projetos de código aberto que chamam a atenção'],
    de: ['Open Source im Fokus', 'Open-Source-Projekte, die auffallen'],
  },
  'plot-twist': {
    es: ['Giro inesperado', 'Pequeños radioteatros con sorpresa'],
    pt: ['Reviravolta', 'Pequenas radionovelas com surpresa'],
    de: ['Überraschende Wendung', 'Kleine Hörspiele mit Überraschung'],
  },
  'tifu-radio': {
    es: ['Metí la pata', 'Historias divertidas de internet sobre días que salieron mal'],
    pt: ['Pisei na bola', 'Histórias engraçadas da internet sobre dias que deram errado'],
    de: ['Voll danebengegangen', 'Lustige Geschichten aus dem Netz über Tage, an denen alles schiefging'],
  },
  'urban-beekeeping-for-beginners': {
    es: ['Apicultura urbana para principiantes', 'Cómo cuidar abejas en la ciudad, de las colmenas a las normas locales'],
    pt: ['Apicultura urbana para iniciantes', 'Como criar abelhas na cidade, das colmeias às regras locais'],
    de: ['Stadtimkerei für Anfänger', 'Bienen in der Stadt halten, vom Bienenstock bis zu den Regeln vor Ort'],
  },
  'would-you-rather': {
    es: ['¿Qué prefieres?', 'Dilemas divertidos para pensar y reír'],
    pt: ['O que você prefere?', 'Dilemas divertidos para pensar e rir'],
    de: ['Was wäre dir lieber?', 'Witzige Zwickmühlen zum Mitdenken'],
  },
};
