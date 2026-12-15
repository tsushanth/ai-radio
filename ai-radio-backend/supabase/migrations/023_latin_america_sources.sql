-- PROPOSED, NOT APPLIED. Review, then apply by hand. Number 022 is held by PR #125.
-- "Latinoamérica Hoy" (noticias-latinoamerica) read the general front pages of BBC Mundo and El País, so it was mostly about Spain:
-- on 2026-12-14 the episode had no Latin American story at all (Sumba, Spanish politics, a Madrid strike, a Barcelona obituary).
-- This points it at two regional feeds, both up and fresh on 2026-12-15. Same JSON shape as before. Only touches the row while it
-- still has the old El País front page, so running it twice, or after a manual edit, changes nothing.
-- Takes effect within 5 minutes (topics cache); the next daily run uses it. Reverse: rollbacks/023_latin_america_sources_down.sql
BEGIN;
UPDATE public.topics SET sources = '[
  {"url": "https://www.france24.com/es/am%C3%A9rica-latina/rss", "name": "France 24 América Latina", "type": "rss", "maxItems": 12},
  {"url": "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/america/portada", "name": "El País América", "type": "rss", "maxItems": 8}
]'::jsonb
WHERE id = 'noticias-latinoamerica'
  AND sources @> '[{"url": "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada"}]'::jsonb;
COMMIT;
