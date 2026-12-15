-- Reverses 023_latin_america_sources.sql (the exact value read from production on 2026-12-15).
BEGIN;
UPDATE public.topics SET sources = '[
  {"url": "https://feeds.bbci.co.uk/mundo/rss.xml", "name": "BBC Mundo", "type": "rss", "maxItems": 12},
  {"url": "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada", "name": "El Pais", "type": "rss", "maxItems": 10}
]'::jsonb
WHERE id = 'noticias-latinoamerica';
COMMIT;
