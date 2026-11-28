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

* One ceiling for all non-English radio: `RADIO_NONEN_DAILY_USD` (default and maximum 2; the code clamps anything higher). Per language: `RADIO_NONEN_LANG_USD` (0.5) or `RADIO_NONEN_LANG_CAPS_USD="es=0.6,pt=0.4"`. Successful episodes per language per day: `RADIO_NONEN_LANG_EPISODES` (12); attempts are bounded at twice that, so a topic rejected at 05:30 is retried by the 17:30 run.
* Prices can only be RAISED: `RADIO_NONEN_TTS_USD_CPU` (floor 4), `RADIO_NONEN_TTS_USD_STUDIO` (floor 10), `RADIO_NONEN_EST_LLM_USD` (floor 0.01). A 0 or a lower value is ignored, so the booking and the hold can never be switched off by configuration.
* The budget store is the database. A process without `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` (or with migration 020 missing) generates nothing: there is no in-memory fallback outside the test runner.
* Booked = speech characters at the tier price, counted per HTTP attempt (retries included), plus the script calls at the cost the model call reported. Before an episode a worst-case estimate is held; real spend is booked as it happens; the first spend that passes a ceiling stops the episode in flight and nothing more starts that UTC day. Counters live in the database (`radio_usage_daily`), so the ceiling holds across restarts and machines. If the store is unreadable the radio fails closed (nothing is generated).
* Expected cost: about 3,300 speech characters per episode, so about 0.15 USD per language per day (12 episodes), 6 languages about 0.9 USD. The podcast caps (`LANG_GLOBAL_DAILY_CAP`, `LANG_TTS_DAILY_CHARS`) are NOT used by radio and need not be raised.
* Telemetry per language per day: episodes, ok / rejected by gates / failed / skipped, speech characters, script calls, speech USD, script USD, booked USD, tripped. `GET /api/batch/radio-status` (BATCH_SECRET) or `radio-playlists.js status`. A daily digest goes to the failure reporter (`audexa_radio_nonen_*` metrics).

## Publish gates (nobody listens)

Per episode, before it can be saved as playable: sources (at least 3 fresh stories identified as the language; a native topic with only English sources is skipped, never retold; only gaming, eli5 and simulate-this retell English by design) -> script (length, language ID on at least 90% of turns, letters in the right writing system, no digits or symbols, no URL or handle, no English host names or "Audexa", sentence length, unique sentences, no looping, deny-list; neutral-wording rule for ru tr ar ur bn) -> audio (duration, whole-episode and per-line pace inside the language's band, silence under 4 s and 15%, level, clipping). A failing episode is saved as `failed` and never listed. More than 20% of a language's episodes failing or rejected by a language-health gate (wrong language, bad audio, technical failure; after 5) trips that language for the day and sends an alert. Rejections for CONTENT (a deny-listed word, an English host name addressed on air) are counted separately (`rejected` in the status) and do not trip the language. A bare "Jordan" or "Alex" in a news script is fine; only addressing a host by an English name or saying the station name is rejected. The deny-list leaves out words that are also ordinary words (Indonesian "anjing" = dog, Spanish "zorra" = fox, Italian "troia" = a city).
The slower speech-to-text round trip (CER at most 0.30) is the enable gate: `node dist/scripts/language-gate.js <lang>` once per language before it is switched on. **The enable gate books against its own in-memory 0.50 USD budget, OUTSIDE the 2 USD ceiling** (one real episode: about 0.02 USD of speech and one script call, plus the STT service). Run it once per language, not in a loop.

## Enable Spanish first: the safest plan (the owner does the secret and the SQL)

1. Merge the PR. Run `npm run test:radio-sql` once (real Postgres, throwaway).
2. Apply `020_radio_nonenglish_usage.sql` by hand in the AIRadio Supabase project (new tables and functions only). Verify the grants: the verification query at the top of the file returns no rows for anon / authenticated / PUBLIC.
3. Mint the radio's ReadAloud key: sign in to readaloudai.org with the owner account, open Developers (API keys), "Create key", label `audexa-radio-nonenglish`, copy it once. Put it on Fly without echoing it: `read -rs K; flyctl secrets set RADIO_READALOUD_API_KEY="$K" -a ai-radio-backend; unset K`. New secret only; it is a different key from `READALOUD_API_KEY` on purpose. Fund that key with a small balance only (about 3 USD): the speech API has no per-key caps, so the balance is the vendor-side backstop.
4. Deploy the backend from main with `RADIO_NONEN_LANGS = ""` (the default in `fly.toml`), at a quiet hour. Check: `GET /api/config/stations` lists English only; `GET /api/batch/radio-status` answers 401 without the secret and 200 with it (`ceilingUsd` 2, nothing booked).
5. `flyctl ssh console -a ai-radio-backend -C "node dist/scripts/radio-playlists.js feeds es"` (at least 3 fresh items with language ID agreeing, for each feed).
6. Enable gate: `node dist/scripts/language-gate.js es` (needs the model and STT keys as before; it books outside the 2 USD ceiling, see above). Pass = go on. If the ReadAloud voice ids for Spanish are not `aria` / `kai`, set `RADIO_NONEN_VOICES='{"es":["...","..."]}'` first.
7. Day one on a LOWERED ceiling: set `RADIO_NONEN_LANGS = "es"` and `RADIO_NONEN_DAILY_USD = "0.5"` in `fly.toml [env]` and deploy. Dry run: `node dist/scripts/radio-playlists.js run es --dry-run`. Then one real run: `node dist/scripts/radio-playlists.js run es`. Compare `status` (booked USD, speech characters) with the balance change of the radio key at the vendor: they should agree within a few percent, and booked must never be lower than what the vendor charged. Expected: 12 episodes, about 0.15 USD.
8. Check stations with the client build that reads them (#121): the Spanish station is listed once 8 episodes are playable (`RADIO_NONEN_PLAYLIST_MIN`) and its playlist has at least 8 items.
9. Redeploy `audexa-radio` so that `topic-batch.sh` calls the fill at 05:30 and 17:30 UTC. Check the next morning that the dead-man check stays quiet (it alerts after 09:00 UTC if there is no Spanish episode today).
10. Watch two days (`status`, the alerts above). Then raise `RADIO_NONEN_DAILY_USD` to 2 (the maximum), and add pt: `"es,pt"`, one language at a time with steps 5 to 10. Before the third language read "Things this budget does NOT cover" (LLM cap headroom).

Config to enable each language: add its code to `RADIO_NONEN_LANGS` (comma list, any order; the fill order is the approved order). Pilots bn ur fil sw also need `RADIO_EDGE_TTS = "on"` and `edge-voices` to confirm the voice names.

## Watch

`status` after each fill: booked vs ceiling; per language ok / rejected / skipped; a language with many skipped means its sources are thin (fil has no usable feed and will only ever make the three translate topics; ur only the news topics). Alerts (failure-reporter e-mail): `audexa_radio_nonen_budget_80pct`, `audexa_radio_nonen_budget_cap_reached` (ceiling hit: generation has stopped until 00:00 UTC; stored episodes keep playing; raise nothing, look at `status` and the per-language rows first), `audexa_radio_nonen_language_tripped` (gate failures: run `language-gate.js <lang>` and read the failures), `audexa_radio_nonen_fill_error`.

## Rollback

* One language: remove it from `RADIO_NONEN_LANGS` (config change, restart at a quiet hour). Its station disappears once the config is live; stored episodes are not deleted.
* Stop all spend now: `node dist/scripts/radio-playlists.js pause "reason"` (no restart; `resume` ends it), or `RADIO_NONEN=off`, or `RADIO_NONEN_DAILY_USD=0`.
* Code: redeploy the previous backend image (see `docs/DEPLOYED.md`). The tables can stay (`supabase/rollbacks/020_radio_nonenglish_usage_down.sql` removes them; the radio then fails closed).
* Client: server-driven; nothing to roll back in the app while no non-English station exists.

## Alerts (failure-reporter e-mail) and what each means

| Flow | Meaning | First thing to do |
|---|---|---|
| `audexa_radio_nonen_budget_80pct` / `_budget_cap_reached` | 80% of the day's ceiling / ceiling hit: generation stopped until 00:00 UTC | `radio-playlists.js status`; look at the per-language rows before changing anything |
| `audexa_radio_nonen_language_cap_reached` | one language used its own ceiling | normal if the cap is low; raise `RADIO_NONEN_LANG_CAPS_USD` only after checking the cost per episode |
| `audexa_radio_nonen_language_tripped` | more than 20% of a language's episodes failed or were gate-rejected | `language-gate.js <lang>`, read the failures |
| `audexa_radio_nonen_tts_out_of_credits` | the radio ReadAloud key answered 402: the radio is PAUSED, persistently (it survives midnight UTC) | fund the key, then `radio-playlists.js resume` |
| `audexa_radio_nonen_tts_unavailable` | a language cannot be spoken (no key, key refused, Edge flag off) | check the secret / flag named in the `reason` |
| `audexa_radio_nonen_store_unavailable` | the budget store cannot be read or written (migration 020 missing, Supabase down): nothing is generated | apply the migration / check Supabase |
| `audexa_radio_nonen_no_episodes_today` | from 09:00 UTC an enabled language has no playable episode today: the 05:30 trigger or the pipeline is not running (dead-man check, every 30 minutes, `RADIO_NONEN_DEADMAN_UTC_HOUR`) | call the fill route by hand; check that audexa-radio runs the new `topic-batch.sh` |
| `audexa_radio_nonen_playlist_short` | after 19:00 UTC a language has fewer episodes than the playlist minimum | `status`, then a second fill run |
| `audexa_radio_nonen_fill_error` | the fill job threw | backend logs |

The dead-man and the alerts are quiet while the radio is paused or killed on purpose and after the ceiling has tripped (that already alerted).

## Things this budget does NOT cover (read before the third language)

* **The shared LLM cap.** Radio script calls also count against the backend's global LLM budget (`LLM_DAILY_CAP_CALLS` default 600 calls, `LLM_DAILY_CAP_USD` default 3), shared with Ask, on-demand episodes, the English batch and deep dives. A language uses about 15 calls a day (12 episodes plus rewrites and retries), so 16 languages would take about 230 of the 600 and can starve Ask and the English batch. When the cap is hit the radio stops (`llm_daily_cap`) and so do the others. Set the headroom (raise `LLM_DAILY_CAP_CALLS`) before enabling the third language.
* **Other speech spend.** The 2 USD ceiling is radio speech plus radio script cost only. The on-demand podcast languages keep their own caps (`LANG_GLOBAL_DAILY_CAP`, `LANG_TTS_DAILY_CHARS`: about 17 USD a day in the worst case) and are not part of it.
* **Egress and storage.** Not covered by any cap. A 4-minute episode at 128 kbps MP3 is about 3.8 MB; a language's 12-episode playlist is about 46 MB a day; 1,000 listeners each playing a full playlist is about 46 GB a day per language (estimate, never measured). Audio is kept 14 days for non-English (`AUDIO_RETENTION_DAYS_OTHER`), about 650 MB per language. `audio-retention.js` is dry-run only and NOT scheduled: schedule it before going past about 4 languages (proposal: a daily run of `AUDIO_RETENTION_APPLY=yes node dist/scripts/audio-retention.js --apply` after a dry run has been read; not enabled by this change).
* **Fly: one machine assumed.** The fill runs in the background of the process that received the request (answer 202, then work), with an in-process lock. `ai-radio-backend` runs with `min_machines_running = 1` and `auto_stop_machines = "stop"`; a second machine started by load can receive a second trigger and run a second fill at the same time. The budget stays correct (it is in the database and atomic), but both machines can start the same topic and the speech for it is paid twice (still inside the ceiling). Keep one machine running while the radio is on, and do not call the route by hand while a run is going (the route answers 409 only for the same machine).
* **Vendor-side backstop.** The speech API has no per-key caps. Fund the radio key with a small balance (about 3 USD) so that even a bug that bypasses the budget cannot spend more than the balance. When it runs out the API answers 402 and the radio pauses itself (alert above).

## Dependencies and build

`franc-min` (language ID, MIT) and `msedge-tts` (Edge TTS, MIT) were added. The lockfile also moved `ws` from 8.18.3 to 8.23.1 (required by `msedge-tts`; `@supabase/supabase-js` accepts it). `franc-min` pulls in `trim` 0.0.1, which has a known ReDoS advisory on long whitespace runs; it is not reachable here because the library collapses every whitespace run to one space before it trims, and the text it sees is capped (headlines 200 characters, scripts a few thousand). `msedge-tts` has a `preinstall` script (`npx only-allow pnpm`) that downloads an unpinned package during `npm ci`, so the Dockerfile now installs with `npm ci --ignore-scripts` in both stages (no dependency needs an install script; `npm ci --ignore-scripts` and `npm ci --omit=dev --ignore-scripts` were run with npm 10 and the production modules load; the image itself was not built because the Docker daemon is not running on this machine: the first Fly build is the real check).

## SQL tests

`npm run test:radio-sql` (or `RADIO_PG_TEST=1 npx tsx --test src/services/radio/budget.pg.test.ts`) starts a throwaway PostgreSQL in a temp directory (needs `initdb`, `pg_ctl`, `postgres`, `psql`; set `PG_BIN` if they are not on PATH), applies migration 020 and proves: 80 simultaneous reserves admit exactly the ceiling, 60 simultaneous spends add up exactly, a database without the migration fails closed, the pause function works, the SQL and the in-memory store answer identically for the same sequence, anon / authenticated have no access and every function pins `search_path`, and the rollback removes everything. It is skipped without the flag (so `npm test` stays free of a database dependency); run it before applying the migration.

## Known gaps (not closed)

Edge TTS is an unofficial endpoint (can change or block a server IP; never measured from a Fly IP; terms are not a commercial licence). The ReadAloud voice ids for es pt de fr it and CPU real-time factors are not measured. Language ID (franc) is trigram-based and weak on short turns and on very close languages (id / ms, hi / mr / ne: both accepted). The deny-list is short and not exhaustive; "neutral wording" for sensitive languages is a prompt rule, not an automated check. Sampled speech-to-text round trips after enabling are not automated (the enable gate is manual). Topic names for the radio languages come from the existing machine-written tables. A playlist that has not been refreshed shows yesterday's episodes. The client must read `/api/config/stations` (separate release).
