# Non-English radio: playlists of shared daily episodes (runbook)

Server side of the plan approved 2026-11-28. A non-English "station" is a playlist of today's episodes (one per launch topic, 12 topics, about 45 minutes), made once a day per language and shared by every listener. There is no live mount, no extra encoder and no per-listener cost. English stays the live Icecast station. Everything is OFF until a language is named in configuration.

Code: `ai-radio-backend/src/services/radio/` (config, languages, budget, checks, engine, edge, pipeline, fill), station list in `services/languages/stations.ts`, routes in `routes/batch.ts`, CLI `src/scripts/radio-playlists.ts`, SQL `supabase/migrations/020_radio_nonenglish_usage.sql` (proposed, not applied).

## Order and engines

Approved order (Audexa's own evidence): **es, pt, de, fr**, then ru, id, tr, hi, it, ja; ar and vi later; bn, ur, fil, sw only as Edge pilots after demand shows. It is the fill order, so when the day's ceiling bites the last languages wait for tomorrow.

| Languages | Speech | Booked price |
|---|---|---|
| es pt de fr it ru id tr hi ja | ReadAloud API, live (CPU) voices `aria` / `kai`; no Edge fallback | 4 USD per million characters |
| ar vi | ReadAloud studio voices `mira` / `remy`; Edge TTS only as a fallback and only with `RADIO_EDGE_TTS=on` | 10 USD per million characters (Edge 0) |
| bn ur fil sw | Edge TTS only (pilot). Cannot speak unless `RADIO_EDGE_TTS=on` | 0 |

The voice ids for es pt de fr it on the ReadAloud API are assumed to be the multilingual live voices; the enable gate decides (below). Override with `RADIO_NONEN_VOICES='{"es":["voiceA","voiceB"]}'`.

## Spend: hard ceiling USD 2 a day, booked

* One ceiling for all non-English radio: `RADIO_NONEN_DAILY_USD` (default and maximum 2; the code clamps anything higher). Per language: `RADIO_NONEN_LANG_USD` (0.5) or `RADIO_NONEN_LANG_CAPS_USD="es=0.6,pt=0.4"`. Episodes per language per day: `RADIO_NONEN_LANG_EPISODES` (12).
* Booked = speech characters at the tier price, counted per HTTP attempt (retries included), plus the script calls at the cost the model call reported. Before an episode a worst-case estimate is held; real spend is booked as it happens; the first spend that passes a ceiling stops the episode in flight and nothing more starts that UTC day. Counters live in the database (`radio_usage_daily`), so the ceiling holds across restarts and machines. If the store is unreadable the radio fails closed (nothing is generated).
* Expected cost: about 3,300 speech characters per episode, so about 0.15 USD per language per day (12 episodes), 6 languages about 0.9 USD. The podcast caps (`LANG_GLOBAL_DAILY_CAP`, `LANG_TTS_DAILY_CHARS`) are NOT used by radio and need not be raised.
* Telemetry per language per day: episodes, ok / rejected by gates / failed / skipped, speech characters, script calls, speech USD, script USD, booked USD, tripped. `GET /api/batch/radio-status` (BATCH_SECRET) or `radio-playlists.js status`. A daily digest goes to the failure reporter (`audexa_radio_nonen_*` metrics).

## Publish gates (nobody listens)

Per episode, before it can be saved as playable: sources (at least 3 fresh stories identified as the language; a native topic with only English sources is skipped, never retold; only gaming, eli5 and simulate-this retell English by design) -> script (length, language ID on at least 90% of turns, letters in the right writing system, no digits or symbols, no URL or handle, no English host names or "Audexa", sentence length, unique sentences, no looping, deny-list; neutral-wording rule for ru tr ar ur bn) -> audio (duration, whole-episode and per-line pace inside the language's band, silence under 4 s and 15%, level, clipping). A failing episode is saved as `failed` and never listed. More than 20% of a language's episodes failing or rejected (after 5) trips that language for the day and sends an alert.
The slower speech-to-text round trip (CER at most 0.30) is the enable gate: `node dist/scripts/language-gate.js <lang>` once per language before it is switched on.

## Enable Spanish first (exact steps; the owner does the secret and the SQL)

1. Merge the PR. Apply `020_radio_nonenglish_usage.sql` by hand in the AIRadio Supabase project (new tables and functions only).
2. Mint the radio's ReadAloud key: sign in to readaloudai.org with the owner account, open Developers (API keys), "Create key", label `audexa-radio-nonenglish`, copy it once. Put it on Fly without echoing it: `read -rs K; flyctl secrets set RADIO_READALOUD_API_KEY="$K" -a ai-radio-backend; unset K`. New secret only; no existing secret changes. It is a different key from `READALOUD_API_KEY` on purpose.
3. Deploy the backend from main (quiet hour; deploys drop in-flight generations). Deploy the radio too if you want the 05:30 / 17:30 UTC trigger in `topic-batch.sh`; otherwise call the route yourself.
4. Dry run: `flyctl ssh console -a ai-radio-backend -C "node dist/scripts/radio-playlists.js feeds es pt de fr"` (every feed returns at least 3 fresh items with language ID agreeing).
5. Gate: `node dist/scripts/language-gate.js es` (needs the model key and the STT key as before). Pass = go on.
6. Configure, in `ai-radio-backend/fly.toml` `[env]` (a config change, no secret): `RADIO_NONEN_LANGS = "es"` (then deploy from main with that one changed line). Keep `RADIO_NONEN_DAILY_USD = "2"`.
7. Fill now: `node dist/scripts/radio-playlists.js run es` (or `POST /api/batch/radio-playlists {"languages":["es"]}`). Check `status`: 12 episodes, about 0.15 USD.
8. The Spanish station appears in `GET /api/config/stations` once 8 episodes are playable (`RADIO_NONEN_PLAYLIST_MIN`). Next languages, one at a time, same steps: `"es,pt"`, `"es,pt,de"`, `"es,pt,de,fr"` ...

Config to enable each language: add its code to `RADIO_NONEN_LANGS` (comma list, any order; the fill order is the approved order). Pilots bn ur fil sw also need `RADIO_EDGE_TTS = "on"` and `edge-voices` to confirm the voice names.

## Watch

`status` after each fill: booked vs ceiling; per language ok / rejected / skipped; a language with many skipped means its sources are thin (fil has no usable feed and will only ever make the three translate topics; ur only the news topics). Alerts (failure-reporter e-mail): `audexa_radio_nonen_budget_80pct`, `audexa_radio_nonen_budget_cap_reached` (ceiling hit: generation has stopped until 00:00 UTC; stored episodes keep playing; raise nothing, look at `status` and the per-language rows first), `audexa_radio_nonen_language_tripped` (gate failures: run `language-gate.js <lang>` and read the failures), `audexa_radio_nonen_fill_error`.

## Rollback

* One language: remove it from `RADIO_NONEN_LANGS` (config change, restart at a quiet hour). Its station disappears once the config is live; stored episodes are not deleted.
* Stop all spend now: `node dist/scripts/radio-playlists.js pause "reason"` (no restart; `resume` ends it), or `RADIO_NONEN=off`, or `RADIO_NONEN_DAILY_USD=0`.
* Code: redeploy the previous backend image (see `docs/DEPLOYED.md`). The tables can stay (`supabase/rollbacks/020_radio_nonenglish_usage_down.sql` removes them; the radio then fails closed).
* Client: server-driven; nothing to roll back in the app while no non-English station exists.

## Known gaps (not closed)

Edge TTS is an unofficial endpoint (can change or block a server IP; never measured from a Fly IP; terms are not a commercial licence). The ReadAloud voice ids for es pt de fr it and CPU real-time factors are not measured. Language ID (franc) is trigram-based and weak on short turns and on very close languages (id / ms, hi / mr / ne: both accepted). The deny-list is short and not exhaustive; "neutral wording" for sensitive languages is a prompt rule, not an automated check. Sampled speech-to-text round trips after enabling are not automated (the enable gate is manual). Topic names for the radio languages come from the existing machine-written tables. A playlist that has not been refreshed shows yesterday's episodes. The client must read `/api/config/stations` (separate release).
