# What is deployed (Audexa)

## Backend v85, 2026-12-26 ~00:45 UTC: Exa news fallback for four news-premised show topics (#262)
- Fly `ai-radio-backend` v85, image `registry.fly.io/ai-radio-backend:deployment-01MAQW9Z2BPXHM3Q46A2SKJT7P`, `flyctl deploy --remote-only` from a clean detached worktree of origin/main `ca6192e`. The `ai-radio-backend/` tree `b85bad5` equals origin/main. No secret or fly.toml change. Only #262 rides since v84.
- Why: future-shock failed `No content found` on 23-25 Dec (en/es/pt/de); Arctic Shift answers 500 "Technical difficulties" to every request on 25-26 Dec, so the archive-fed show topics can lose their only source.
- Change: future-shock, climate-watch, simulate-this, dead-founders-club take an Exa news search only when the feeds are thin (Reddit first, once a day per topic, inside EXA_DAILY_CAP 80; 3-4/day used before). Cost: at most 4 extra searches a day.
- Verified: with the archive still down, `POST /api/topics/future-shock/generate` (en) completed in 47 s: 205 s episode, 8 stories (Popsci, Scientific American, Euronews, ...). Tests 701/701, tsc clean.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAQG9WBB0P9KWERBTKR0MBCY` (v84).

## Backend v84 + radio v16, 2026-12-25 ~21:05 UTC: luna refused for the account, Claude Haiku 5.5 via OpenRouter serves meanwhile (#260)
- Why: since ~08:41 UTC OpenRouter answers 403 "The request is prohibited due to a violation of provider Terms Of Service" (provider_name null) for every `openai/*` model on our key; `anthropic/*` and `deepseek/*` work on the same key. Radio: no script since 04:3x UTC; 120 "All backends failed" in the 10:30 and 16:30 runs (60 + 2 + 118 lines in hours 10/15/16), station re-aired its 68-segment pool. Backend: no topic episode row since the 07:24 batch (133 completed / 4 failed 03:00-08:41, 0 rows after); next batch would have failed.
- Change: luna stays configured (fly.toml untouched). New last model `OPENROUTER_REFUSAL_FALLBACK_MODEL` (default `anthropic/claude-haiku-5.5`, same list price as gpt-6-luna). An account-refusal 401/403 skips that model for 1 h, then luna is retried, so both services return to luna automatically. Served model + cost logged per call (backend `[llm] served ...`). Backend price table gains Haiku 5.5 / Sonnet 5.5.
- Backend: Fly `ai-radio-backend` v84, image `registry.fly.io/ai-radio-backend:deployment-01MAQG9WBB0P9KWERBTKR0MBCY`, `flyctl deploy --remote-only` from a clean detached worktree of origin/main `2867889`; `ai-radio-backend/` tree `4b6e2d2` = origin/main. No secret change. Verified on the machine: two `generateText` calls: first tried gpt-6-luna (403, skipped 60 min), gpt-5.6-luna (403, skipped), served by `anthropic/claude-haiku-5.5` ($0.000029, 1.3 s); second went straight to Haiku (0.76 s). Tests 698/698, tsc clean.
- Radio: Fly `audexa-radio-fly` v16, image `registry.fly.io/audexa-radio-fly:deployment-01MAQGD6T23HCYERTBW6XTVXS8`. Built as an overlay: `FROM` the v15 image + `COPY` of origin/main `2867889` `audexa-radio/orchestrator` (tree `10e666d`), with origin/main `audexa-radio/fly/fly.toml`. Reason: `fly/seed` is not in git and requirements are unpinned, so a full rebuild would change the live stream's OS/pip layers for a one-file fix. All 23 orchestrator .py files on the machine hash-equal origin/main; liquidsoap/icecast/nginx/supervisor/entrypoint files were already equal to main. Verified: `/stream` 200, scheduler ok, new segments (newest 4 s old); 13 scripts by Haiku in the first minutes, avg $0.000815/call, 6.0 s (luna 12-24/25: 123 calls, avg $0.000638, 7.8 s; Haiku prompts/replies here were longer). Tiers test 25/25.
- Rollback: backend `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAQBS5BNK6EE8Z85Z37P3QDF` (v83); radio `flyctl deploy -a audexa-radio-fly -c audexa-radio/fly/fly.toml --image registry.fly.io/audexa-radio-fly:deployment-01M8C8FSH18S1D4Y9VZ2PES8XH` (v15). Either brings back "all backends failed" while openai/* is refused. Turning off only the fallback: set `OPENROUTER_REFUSAL_FALLBACK_MODEL=""` (fly.toml [env]) and redeploy.

## Backend v83, 2026-12-25: device fields on analytics events, robot-free analytics_events_real (#257)
- Fly `ai-radio-backend` v83, image `registry.fly.io/ai-radio-backend:deployment-01MAQBS5BNK6EE8Z85Z37P3QDF`, `flyctl deploy --remote-only` from a clean detached worktree of origin/main `3c3c467`. The `ai-radio-backend/` tree `c2abd8d` equals origin/main. No secret change. Only #257 rides since v82.
- Change: `POST /api/events` accepts `device_model`, `sdk_int`, `installer`, `is_test_lab`, `robot_suspect`, `prtest` at the top level and per event (event wins); bad types -> null, never 400; other unknown keys still refused. robot_suspect recomputed server-side. Migration `025_analytics_device_fields.sql` applied to lxtuvvsrtpoqgikbpasm before the deploy (six nullable columns; `analytics_events_real` keeps the test_device rule, appends the columns, also drops robot rows; security_invoker on; 2,602 rows in the view before and after).
- Verified on v83: `/health` 200. Two test `POST /api/events` (fresh random install ids, `app_version` `0.0.0-test`, `topic_open` with `topic_id` `robot_tag_selftest`): one with the six keys (OnePlus8Pro / sdk 30 / Play / prtest) stored all columns, robot_suspect true by the server rule, not in the view; one without keys stored nulls and is in the view. Both rows deleted (2 rows). Tests 696 pass, tsc clean.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAJD00Y32DFAM4JC9T79N9SZ` (v82), then optionally `supabase/rollbacks/025_analytics_device_fields_down.sql`.

## Web v33, 2026-12-24: canonical for /about, noindex on sign-in and app pages (#254)
- Fly `audexa-web` v33, image `registry.fly.io/audexa-web:deployment-01MAKGXK4EGTDDJAE4G3YJZZ82`, `flyctl deploy --remote-only --build-arg NEXT_PUBLIC_POSTHOG_KEY=<public phc_ key, PostHog project 619676> --build-arg NEXT_PUBLIC_FAILURE_REPORTER_KEY=<public reporter key>` from a clean detached worktree of origin/main `c21cd91` (`web-app/` tree `4109e75` = origin/main). Build args are the same public values v32 shipped (read from the v32 bundle; both present in the v33 bundle). No secret or `fly.toml` change. Since v32 only #254 changed `web-app/`. claudevin deploy-notes: nothing waiting.
- Change (Search Console audit 2026-12-23): `/about` now has `<link rel="canonical" href="https://audexa.app/about">`; `X-Robots-Tag: noindex` on `/auth`, `/episodes`, `/episodes/*`, `/topics/*`, `/settings`.
- Verified live on audexa.app and www.audexa.app: the header is on those five paths and absent from `/`, `/about`, `/live`, `/es`; canonicals on `/`, `/live`, `/es` unchanged. Tests 179/179, `tsc` clean, `next build` OK.
- Rollback image: v32 `registry.fly.io/audexa-web:deployment-01MAK25T2FBGG660GDXPGVNSXM` (deploy with `--image`).

## Web v32, 2026-12-24 03:41 UTC: Cloudflare Web Analytics beacon on the public pages (#251)
- Fly `audexa-web` v32, image `registry.fly.io/audexa-web:deployment-01MAK25T2FBGG660GDXPGVNSXM`, `flyctl deploy --remote-only --build-arg NEXT_PUBLIC_POSTHOG_KEY=<public phc_ key, PostHog project 619676> --build-arg NEXT_PUBLIC_FAILURE_REPORTER_KEY=<public reporter key>` from a clean detached worktree of origin/main `59db8d2` (`web-app/` tree `c87ce44` = origin/main). Both build args carry the same public values v31 shipped (read from the v31 bundle), so PostHog and the failure reporter stay on. No secret or `fly.toml` change. Since v31 only #251 changed `web-app/`.
- Change: audexa.app is DNS-only on Cloudflare, so Cloudflare cannot inject the RUM beacon. `components/analytics/CloudflareWebAnalytics.tsx` renders `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"<public beacon token, see CF_BEACON_TOKEN>"}'>` server-side, last in the page, on `/`, `/about`, `/auth`, `/live`, `/es`, `/pt`, `/de` only. Gaugemint and PostHog unchanged. The site sends no Content-Security-Policy.
- Verified live: the HTML of `https://audexa.app/`, `https://www.audexa.app/`, `/about`, `/auth`, `/live?lang=en`, `/es`, `/pt`, `/de` has exactly one beacon tag with the token; `/episodes`, `/settings`, `/admin` have none. The new `/episodes` bundle still carries the PostHog and reporter keys. Tests 179/179, `tsc` clean, `next build` OK.
- Note: the beacon follows single-page navigation, so a visitor who moves from a public page into the app client-side keeps reporting page views (path only) for that page load. Gaugemint avoids this with `data-include`; the beacon has no allowlist.
- Rollback image: v31 `registry.fly.io/audexa-web:deployment-01MA553P6KDM23TVRN00GQKT15` (deploy with `--image`).

## Backend v82, 2026-12-23 21:33 UTC: enjoy_skip and enjoy_abandoned are stored (#247)
- Fly `ai-radio-backend` v82, image `registry.fly.io/ai-radio-backend:deployment-01MAJD00Y32DFAM4JC9T79N9SZ`, `flyctl deploy --remote-only` from a clean detached worktree of origin/main `c187f09`. The `ai-radio-backend/` tree `ff49a09` equals origin/main. No secret change. claudevin deploy-notes: nothing waiting. Only #247 rides since v81.
- Change: `/api/events` allowlists `enjoy_skip` (`placement`, `via`) and `enjoy_abandoned` (`placement`, `step`, `how`); `via`/`step`/`how` are lowercase snake_case codes. The six enjoy events of #236 (merged `a2a630a`) were already live since v78 and are in v81/v82.
- Verified on v82: `/health` 200. One test `POST /api/events` (fresh random install id, `app_version` `0.0.0-test`, `test_device: true`, all eight enjoy events) answered 202 `{"accepted":8,"rejected":0}`; the 8 rows (`is_test` true) were read back and deleted through the Supabase management API (`delete ... where install_id=<test id> and app_version='0.0.0-test'`: 8 rows; recount 0). Tests: tsc clean; `npm test` 660 pass plus the two files that hit the node 25 runner error ("Unable to deserialize cloned data") passing alone (12/12, 21/21).
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAJ99268D1Z512EFZAB7J87A` (v81; it rejects only the two new events).

## Backend v81, 2026-12-23 20:26 UTC: Ask drops sentences with unsupported numbers instead of failing the episode (#245)
- Fly `ai-radio-backend` v81, image `registry.fly.io/ai-radio-backend:deployment-01MAJ99268D1Z512EFZAB7J87A`, `flyctl deploy --remote-only` from a clean detached worktree of origin/main `0f83173`. The `ai-radio-backend/` tree `f47432b` equals origin/main. No secret change. claudevin deploy-notes: nothing waiting.
- Why: owner decision 12-23. After the one retry, a script that still states a number no headline supports now loses only those sentences (empty host turns dropped, the same host's neighbouring turns joined). It still fails `could_not_ground` (the code the apps translate) when under 60% of the sentences or under 6 host turns (the script schema minimum) are left, or when the AI-generated disclosure sentence or the whole closing turn would go.
- DB: migration 024 (`ask_episodes.sentences_dropped_ungrounded_numbers`, nullable integer) applied to AIRadio through the Supabase management API before the deploy; additive, v80 ignores it. Log line `ungrounded_sentences dropped=N of=M ... kept|refused (why)`.
- 14-day check: 1 `could_not_ground` row in 14 days (and ever): "Recent AI technology news" 12-23 04:13Z, failed only on the publisher number "25", already grounded since v79. The script of failed rows is not stored, so no exact replay; with one flagged sentence it would have published under this rule too.
- Verified on v81: `/health` 200. A test request ("Latest news about the Artemis moon program", en, install id `TEST-claude-ask-drop-1223`) completed in 35 s with 10 sources, 140 s of audio, `sentences_dropped_ungrounded_numbers = 0` (column write works). Row and `topic-podcasts/ask/<id>.mp3` deleted afterwards (GET `not_found`, file 400). `npm test` 688 pass, tsc clean.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAGNPNFTR4CGM5WT3N64GQ4W` (v80). Keep the column (v80 ignores it); drop it only after rolling back (supabase/rollbacks/024).

## Backend v80, 2026-12-23 05:24 UTC: Ask returns a stable reason code next to the English message (#242)
- Fly `ai-radio-backend` v80, image `registry.fly.io/ai-radio-backend:deployment-01MAGNPNFTR4CGM5WT3N64GQ4W`, `flyctl deploy --remote-only` from a clean detached worktree of origin/main `0489bfd`. The `ai-radio-backend/` tree `177599f` equals origin/main. No secret change.
- Why: Android showed the server's English `message` for refusals and failures in every language. `GET /api/ask/:id` now always sends `reason` as a key of `REJECT_MESSAGES` (null or unknown stored reasons become `failed`), so Android 12.16.9 (73) can show it in the app language. `message` is unchanged for 71/72. Additive only.
- Verified on v80: `/health` 200. A test request ("Explain how photosynthesis works", pt, install id `TEST-claude-ask73-srv-1222`) ended `rejected` with `reason: not_news` and the English message. Also seen: "Naruto backstory" (pt) no longer gets `not_news`; it completed, because Portuguese outlets reported new Naruto manga news on 12-21/22. Test rows and audio are deleted after the Android 73 phone test. `npm test` 680 pass, tsc clean.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAGKFA9WBTFK4KP9EC74N9SF` (v79).

## Backend v79, 2026-12-23 04:46 UTC: Ask searches in the episode language; publisher numbers count as grounded (#240)
- Fly `ai-radio-backend` v79, image `registry.fly.io/ai-radio-backend:deployment-01MAGKFA9WBTFK4KP9EC74N9SF`, `flyctl deploy --remote-only` from a clean detached worktree of origin/main `d1e14fc`. The `ai-radio-backend/` tree `f42d59d` equals origin/main. No secret change.
- Why: English requests for pt/es episodes ended `no_coverage`. The review wrote the search query in the request's language, but the search uses the episode-language Google News edition ("Recent space exploration milestones" pt 12-22 got 0 sources; "Space exploration" es 12-08 got 2). "Recent AI technology news" (en, 12-23 04:13Z, 10 sources) ended `could_not_ground` because the script attributed "WEEK 25 News Now" and `ungroundedNumbers()` knew only numbers from headlines, not from publisher names. A replay of those sources failed 2 of 4 times, both times only on "25". The job now also logs the numbers it flags.
- Verified on v79: `/health` 200. One real `POST /api/ask` ("Recent space exploration milestones", language pt, install id `TEST-claude-ask-lang-1222`) went queued, writing, recording, then completed, with 10 Portuguese sources and 165 s of audio. Afterwards the row and `topic-podcasts/ask/<id>.mp3` were deleted: GET returns `not_found` and the file 400. `npm test` 679 pass, tsc clean.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAFY2FJB0N1Y1ES7P3QXPFTD` (v78).

## Backend v78, 2026-12-22: store the enjoy_* events (#236)
- Fly `ai-radio-backend` v78, image `registry.fly.io/ai-radio-backend:deployment-01MAFY2FJB0N1Y1ES7P3QXPFTD`, `flyctl deploy --remote-only` from a clean worktree of origin/main `a2a630a`; `ai-radio-backend/` tree `dc101f1` = origin/main. No secret change.
- Why: 12-22 rating audit. Android has sent `enjoy_prompt_shown/yes/no/dismissed/feedback_sent/email_opened` since 12.16.2 (66) but the allowlist rejected them, so "Enjoying Audexa?" answers were never measured. Now stored with `placement` (`home`, `topic_detail`) and `has_text` (boolean) only.
- Verified on v78: `/health` 200; one test batch (`test_device: true`, app_version `test-1222`, a fresh random install id) with `enjoy_yes` + `enjoy_feedback_sent` answered `accepted 2, rejected 0`. `tsx --test src/lib/analytics.test.ts` 28 pass.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MAFA0FNBZ9JBR05XMRS1S2Y0` (v77).

## Backend v77, 2026-12-22 16:40 UTC: Reddit API fallback when the archive is down; Google refresh tokens for the Daily Brief (#233)
- Fly `ai-radio-backend` v77, image `registry.fly.io/ai-radio-backend:deployment-01MAFA0FNBZ9JBR05XMRS1S2Y0`, `flyctl deploy --remote-only` from a clean worktree of origin/main `3c49a88`; `ai-radio-backend/` tree `7d82307` = origin/main. No secret change.
- Why (content): harness canary `audexa-api-content` failed ("today's batch is partial: 33"). Arctic Shift answers 500 / "Technical difficulties"; Reddit OAuth was opt-in and unset, so r/tifu and r/climate fell through to the dead .rss feed, lived on the Dec 18 last-good cache, and `tifu-radio` / `climate-watch` failed when it passed 72 h. OAuth is now on whenever `REDDIT_CLIENT_ID/SECRET` are set (`REDDIT_USE_OAUTH=0` turns it off), keeps the score floor, drops usernames.
- Why (Daily Brief): reporter check `ax_daily_brief_token`. Every Google link since Aug 2026 had an empty refresh_token (the app sends only a one-hour token). `POST /linked-accounts` now takes an optional `server_auth_code` (Android 12.16.7 (71)) and trades it for a refresh token; a link without one no longer erases a stored refresh token. Takes effect for users once they link with 12.16.7+.
- Verified on v77: `/health` 200; the canary's three reads 200 (`/api/topics/briefing`, `/api/topics`, `/api/config`); on the machine, aggregation for tifu-radio and climate-watch gave 10 and 9 stories from r/tifu and r/climate through OAuth while the archive returned 500, 0 with usernames. `npm test` 671 pass + new files, tsc clean. Today's two failed English episodes were re-run on the machine (only those two, so no play_count bumps on the rest).
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MADM4RHC90NDTQ29NR0XEFSP` (v76), or `REDDIT_USE_OAUTH=0` for the Reddit change alone.

## Backend v76, 2026-12-22 01:05 UTC: sign-in token required on auth.revoke and podcast.episodes (#228)
- Fly `ai-radio-backend` v76, image `registry.fly.io/ai-radio-backend:deployment-01MADM4RHC90NDTQ29NR0XEFSP`, `flyctl deploy --remote-only` from a clean checkout of origin/main `d3a996f` (run on the Mac mini with a 1 h deploy-only token; the laptop disk was full). `ai-radio-backend/` tree `d5c9d4f` = origin/main. Also carries 022/023 migration files (#205, 956f295): SQL files only, nothing runs them at boot. No secret change (no `USER_AUTH_LEGACY_ANON` set, so the code default applies).
- Why: `ax_open_routes` (open since 11-27) and a real hole: `DELETE /api/auth/revoke/:provider` without a token let anyone who knows an email disconnect that person's Google or Microsoft link. Generation routes, `podcast.job`, `linked-accounts.create` and the notification writes stay open: Play build 69 (12.16.5) guests send no token.
- Verified: without a token `GET /api/podcast/episodes/<x>` 401 and `DELETE /api/auth/revoke/google` 401 (both answered before); `/health` 200. tsc clean, `npm test` 664 pass 0 fail.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01MA53WFMPEA214S7WQSKYJYD2` (v75), or set `USER_AUTH_LEGACY_ANON` to the old list.

## 2026-12-20 Android 12.16.4 (68) submitted to Play production

- Full rollout requested with ERROR_IF_IN_REVIEW. The production track returned completed for build 68. Google review and storefront availability are separate.
- Calendar-only and Gmail link separation from #222, version bump in #223, commit `72767b17f9`, tag `play/12.16.4-68`.
- Bundle SHA-256 `393e548dd6137bcb37b4855dcfa30d6e97fbbb9bd0fc452a040d27a6cf35c1d6`.
- Clean build, 319 tests passed and 7 skipped. Android 14 emulator upgraded from 67. Gmail and Calendar opened Google sign-in separately and both remained disconnected after cancellation. No live account consent tested.

## 2026-12-20 Android 12.16.3 (67) submitted to Play production

- Full rollout requested with ERROR_IF_IN_REVIEW. The production track returned completed for build 67. Google review and storefront availability are separate.
- Calendar connection status fix from #218, version bump in #219, commit `bf20085079`, tag `play/12.16.3-67`.
- Bundle SHA-256 `51237ca275e1f3497342af33c6cba44af10354bcb8f190a6324301b9f6948da1`.
- 319 tests passed, 7 skipped. Signed release reached onboarding on a fresh emulator. Calendar state covered by regression tests. Public availability unconfirmed.

Newest first. Parity rule: whatever runs in production is on `main` (tree compared for the deployed paths).

## Android 12.16.2 (66), 2026-12-19 ~22:00 UTC: "Enjoying Audexa?" question (#216), production 100%
- What: RatingKit-Android `:enjoy` card ("Enjoying Audexa?" Yes / No; No opens an optional "What could be better?" box). Once per install after 3 finished listens on 3 days or 5 in total; offered only at the idle Home / topic-page moment after `RatingKit.askIfPending` (placements `home`, `topic_detail`); never in the same session as the review ask or WhatsNew; the answer never decides whether Play's review card shows. Answers go to kreativekoala.llc/api/feedback (HttpSink); analytics `enjoy_*` events documented in docs/DATA-COLLECTION.md.
- Built on the Mac mini from `e8b18ac` (branch head, `Audexa/` tree identical to main squash `63fcd5a`; tag `play/12.16.2-66`) with `--no-build-cache :app:testDebugUnitTest :app:assembleDebug :app:bundleRelease`: 326 tests, 0 failures. AAB sha256 `7e4613dbe916c340f346e1eedd0925deb2a4d0c42a25fccd1f199d842280650b` (Play reports the same), upload-key signed (cert SHA-256 ED:D1:37:83:...:52:F7). Copy on the mini: ~/builds/audexa/audexa-12.16.2-66.aab.
- Play: production `completed` (100%), committed with changesInReviewBehavior=ERROR_IF_IN_REVIEW (edit 06354288318971404371); read back: production 66 completed. Release note en-US: "Small improvements and a quick way to tell us what to fix." Changelog feed entry pending (kreative-koala-legal #107, `bbfcf90`).
- Phone check (S22): release-signed universal APK from this AAB installed over 63, launched to Home, no crash. Debug build of the same commit with Enjoy prefs made due: card shown on Home, No -> typed text -> Send; a row arrived in app_feedback (12.16.2, 66, answer no, placement home) and was deleted.
- NOT verified: the natural trigger (real finished listens over days), the topic_detail placement on a device, the Yes path on a device.
- Rollback: halt in Play Console; fix forward with 67.

## 2026-12-18 Play store listing: en-US full description (committed)
- Play store listing, en-US full description updated (committed). Prior text of every locale and the exact change: docs/play-listing-history/2026-12-18-before.json and 2026-12-18-change.md. No build or track change.
- committed through the Android Publisher API on 2026-12-18 (edit 00556798913917637136, commit with changesInReviewBehavior=ERROR_IF_IN_REVIEW); en-US read back from Play equal to the new text, every other locale unchanged. Google reviews listing changes before the store shows them.
- Only the main store listing's en-US fullDescription was written (one short-lived edit, nothing else in it). Custom store listings were not touched.

## Android 12.16.1 (65), 2026-12-18 ~20:30 UTC: in-app lifecycle check-in switched on in release builds (#210)
- What: release builds now default `LIFECYCLE_DEFAULT=true` with the public Supabase lifecycle endpoint; the per-app report key is read from the gradle property `audexaLifecycleKey` (or `lifecycleAppKey`) and a release build fails without it. Debug builds stay off and report `-debug` as their version.
- Built on the Mac mini from main `d1d5a91` (`clean :app:testDebugUnitTest :app:bundleRelease`: 323 tests, 0 failures, 7 skipped). AAB sha256 `c0e8dc58e7701cc880263e3f0b4d64eb22c42e7b3b97498a578f43a7b20db6be`.
- Play: production, 100%, edit `01937067657740853884`. Read-back: `production [completed, versionCodes [65], 12.16.1 (65)]`. Tag `play/12.16.1-65`.
- Checked: the universal release APK on an emulator showed the notice with no override (feature on).

## Web v31, 2026-12-18 18:04 UTC: analytics standard, PostHog on signed-in pages switched on (#153)
- What: Gaugemint (script.exclusions variant, `data-include` allowlist `/,/about,/auth,/live,/es,/pt,/de`) on the public pages, including the language pages; PostHog only on `/episodes`, `/settings`, `/topics` with a `phc_` project key at build time. No identify (guest sign-in has no internal id). `before_send` drops the page title, replaces emails, strips Ask ids and tokens.
- Fly `audexa-web` v31, image `registry.fly.io/audexa-web:deployment-01MA553P6KDM23TVRN00GQKT15`, `flyctl deploy --remote-only --build-arg NEXT_PUBLIC_POSTHOG_KEY=<public phc_ key, PostHog project 619676>` from a clean detached worktree of origin/main `cf6d798` (`web-app/` tree `8623dcf8` = origin/main).
- **The key is a build arg, not in fly.toml** (gitleaks flags it). A plain deploy from main ships PostHog OFF.
- Verified live 18:05 UTC (guest session, headless Chrome, `?audexa_ignore=1`): PostHog received 2 `$pageview` (`/episodes`, `/settings`), `app=audexa`, `internal=true`, no `title`. Tests 179/179, `tsc` clean. claudevin deploy-notes: nothing waiting.
- Rollback image: v30 `registry.fly.io/audexa-web:deployment-01MA53MFJP89HZC9M2MGPPCG5N`.

## Backend v75, 2026-12-18 17:42 UTC: episodes whose audio upload fails or hangs are marked failed (#203)
- Fly `ai-radio-backend` v75, image `registry.fly.io/ai-radio-backend:deployment-01MA53WFMPEA214S7WQSKYJYD2`, `flyctl deploy --remote-only` from a clean checkout of origin/main `6ae9854` (#203; also carries #202 Fly HTTP health checks, which was already live as v74). `ai-radio-backend/` tree `76ae8dd60bcc95f94792b5b59a8e4fc20fd38c6d` = origin/main. No secret change. claudevin deploy-notes: nothing waiting.
- Change: 120 s timeout on topic and deep dive storage uploads (a hung upload now throws, and the existing catch marks the row `failed` with the error); the `failed` write is best effort and reports `topic_episode_mark_failed` / `deep_dive_episode_mark_failed` if it throws; a `generating` topic episode older than 30 min is failed on read and regenerated (it used to answer "check back in 30-60 seconds" until the next batch reaper run); a stale deep dive is returned as failed; the stuck-row reaper also fails `deep_dive_episodes` left pending/researching/generating more than 2 h. Upload errors (non-hang) were already caught before this change.
- DB before deploy (AIRadio, read-only): 0 rows in pending/processing/generating/researching across topic_episodes, deep_dive_episodes, ask_episodes, podcast_episodes, podcast_generation_jobs. No rows changed.
- Tests: `npm test` 666/666, `tsc --noEmit` clean.
- Verified live: /health 200; compiled `episode-failure.js` present in the image and run inside the machine: a never-ending upload rejects with `UploadTimeoutError: Upload failed: timed out`, a 31-min-old `generating` row is stale, a fresh one is not; reaper JS has the deep_dive_episodes pass. Not verified: a real failed upload in production (none can be forced without breaking storage).
- Rollback image: v74 `registry.fly.io/ai-radio-backend:deployment-01MA53MFH1NGZTX1WG0MH1KJFY`.

## Backend v74 and web v30, 2026-12-18 17:37 UTC: Fly HTTP health checks (#202)
- What: `[[http_service.checks]]` GET, interval 30s, timeout 5s. Backend `/health` (grace 60s; static JSON in `src/index.ts`, no dependency calls). Web `/` (grace 30s; no health route exists).
- `flyctl deploy --remote-only` for each from a clean detached worktree of origin/main `a726acb` (#202). Backend images: v74 `registry.fly.io/ai-radio-backend:deployment-01MA53MFH1NGZTX1WG0MH1KJFY`; `ai-radio-backend/` code equal to v72/v73 (#190 and its revert #192 net to no change). Web v30 `registry.fly.io/audexa-web:deployment-01MA53MFJP89HZC9M2MGPPCG5N`, `web-app/` tree `ab416524` = origin/main at the time (only `fly.toml` changed since v29). No secret change. claudevin deploy-notes: nothing waiting.
- Verified: `flyctl checks list` passing on the started machine of each app; the auto-stopped machine shows "the machine hasn't started" (expected). `curl` /health and / 200. Backend v75 (entry above) was deployed 5 min later by another session and keeps the check.
- Rollback: web v29 `deployment-01MA0WFV1EWEGDZPMQD0NQMS3A`.

## Backend v73 (secret only), 2026-12-17 04:20 UTC: Google OAuth redirect for web linking
- Owner approved 2026-12-16 ("yes fix the redirect uri"). `GOOGLE_REDIRECT_URI` on ai-radio-backend pointed at the old Cloud Run host (`ai-radio-backend-917362189743.us-central1.run.app/...`), which answers 503, so web Gmail/Calendar linking failed after Google's consent screen. Android links on the device and was not affected.
- Google Cloud project gmail-inbox-cleaner-448722, OAuth client "Audexa web": added Authorized redirect URI `https://ai-radio-backend.fly.dev/api/auth/oauth/google/callback` (the Cloud Run one kept), done by Claude in Cloud Console on the owner's Pixel 9 Pro at the owner's request. Google accepted the new redirect at 04:17 UTC (no `redirect_uri_mismatch` on the auth URL).
- `flyctl secrets set GOOGLE_REDIRECT_URI=https://ai-radio-backend.fly.dev/api/auth/oauth/google/callback` -> release v73 (same image as v72; no code change). Read back in the machine; /health 200; `/api/auth/oauth/google/callback` answers 400 without a code (route present).
- Not verified: a full web link with a real Google account (needs a human consent).
- Rollback: set the old value back (it is in this entry's first line, host only; path `/api/auth/oauth/google/callback`).

## Android 12.16.0 (64) 2026-12-16: PRODUCTION completed 100% (replaces 63): Gmail, Google Calendar and the Daily Brief are back
- Owner decision 2026-12-16 about 19:00 PT: Audexa keeps Gmail, Calendar and the Daily Brief. 64 reverts the app side of #183 (#194). Low-volume app (about 32 active devices): straight to 100%, by hand through the Play edit API from the Mac mini (`~/agent-work/audexa-64/upload64.py`: guarded starting state production [63 completed], internal [63 inProgress 0.99, 62 completed]; dry run first; one edit: bundle upload, internal and production both set to [64 completed], validate, commit). [ra-completed play/12.16.0-64] is written by hand so the release engine does not record this completion again; there is no queue entry for 64.
- Read back after the commit: production = [12.16.0 (64) completed], the only release; internal = [12.16.0 (64) completed]. Play returned the same sha256 as the local file.
- Source: origin/main `97e8b7a` (#194), tag `play/12.16.0-64`. `Audexa/` = tree before #183 (the 62 code) + #186 + #187 + version 64 and release notes. Built on the Mac mini: `clean :app:bundleRelease`, no daemon, no build cache, JDK 17, with PaywallKit-Android `177818d` and RatingKit-Android `c7509a0` (fresh clones) and CrossPromoKit-Android as on the mini's disk, as for 62/63. AAB sha256 `b32a40147f717650b50ceb80cf8572a6938ba67d0c4c229e0d800b148d52b50a` (Mac mini `~/Documents/reports/audexa-64-1216/Audexa-12.16.0-64.aab`), `jarsigner` verified, upload certificate SHA-256 ED:D1:37:…:52:F7 as for 63. BuildConfig: VERSION_CODE 64, VERSION_NAME 12.16.0, DEBUG false, GOOGLE_OAUTH_CLIENT_ID present again, lifecycle OFF (LIFECYCLE_DEFAULT false, empty endpoint and key).
- Release note (en-US): "Gmail and Google Calendar are back: link them in Profile and get your Daily Brief again, a short morning episode made from your inbox and your day."
- Tests: `:app:testDebugUnitTest` 323 tests, 0 failures, 0 errors, 7 skipped (as 62).
- Server: none needed. ai-radio-backend v72 (image from `371b4c2`) still has every Gmail, Calendar and brief route; #190 (removal) was never deployed and is reverted on main (#192). Web: audexa-web v29 (entry below).
- Phone check, Pixel 9 Pro 41111FDAP0005H on the Mac mini, debug build of the same commit under a separate package (`com.kreativekoala.audexa.allowtest`, uninstalled afterwards; the installed release app and other apps not touched): welcome text mentions linking email again; home shows the Daily Brief header ("Daily Brief · Wednesday, Dec 16", "Link your email to generate personalized briefings", Link Account button); Profile has "Linked Accounts · Email Accounts"; the Linked Accounts screen has Gmail (Connect) and Google Calendar rows and the privacy text; Gmail Connect opens Google's "Choose an account" sheet. No account was linked. Not verified: this AAB on a device; a completed link and a generated brief.
- Seen on the phone, old behaviour from 62 and earlier, not changed: a fresh install shows Google Calendar as "Connected" with an Unlink button before anything was linked, because `PreferencesManager.calendarEnabled` defaults to true.
- Rollback: Play cannot lower a completed rollout. A fix goes out as versionCode 65 or above.

## Web v29 2026-12-16: Gmail and Google Calendar linking is back on the web app (#191 reverts the web half of #183)
- Owner decision 2026-12-16 about 19:00 PT: Audexa keeps Gmail, Calendar and the Daily Brief. v28 (entry below, without linking) was live for about 8 minutes.
- Fly `audexa-web` v29, image `registry.fly.io/audexa-web:deployment-01MA0WFV1EWEGDZPMQD0NQMS3A`, `flyctl deploy --remote-only` from `web-app/` of a clean clone at origin/main `cb387fa` (#191; `web-app/` tree `d2fe5d363dbd5fc65bd5c174631d380230adb957`, equal to origin/main and to `web-app/` before #183, i.e. the v27 code). No secret, `fly.toml` or build-arg change.
- Tests: web 163 of 163.
- Verified live: `/settings` 200 and its JS chunk calls `/auth/oauth/google` again. The server (v72, unchanged) answers `GET /api/auth/oauth/google?scope=gmail.modify` and `?scope=calendar` with 302 to `accounts.google.com/o/oauth2/v2/auth` asking for `gmail.modify` and `calendar.readonly`. No OAuth was completed.
- **Problem found, not caused by this deploy and not fixed:** that Google URL sends the user back to `redirect_uri=https://ai-radio-backend-917362189743.us-central1.run.app/api/auth/oauth/google/callback` (Fly secret `GOOGLE_REDIRECT_URI`), and that Cloud Run host answers 503. So linking from the web app most likely fails after the consent screen (not tested, and not known since when). The fix (owner decision, secrets are not overwritten without one) is to set `GOOGLE_REDIRECT_URI=https://ai-radio-backend.fly.dev/api/auth/oauth/google/callback` and make sure that URI is an authorised redirect URI of the OAuth client. The Android app links with Google Sign-In on the phone and does not use this redirect.
- Server: #190 (removal) was merged but never deployed and is reverted by #192; `ai-radio-backend/` on main equals `371b4c2`, the source of the running image.
- Rollback image: v28 `registry.fly.io/audexa-web:deployment-01MA0W1NR7V41H00G3BWYFYBBT` (without linking).

## Web v28 2026-12-16: the web app no longer offers Gmail or Google Calendar linking (web half of #183)
- Fly `audexa-web` v28, image `registry.fly.io/audexa-web:deployment-01MA0W1NR7V41H00G3BWYFYBBT`, `flyctl deploy --remote-only` from `web-app/` of a clean clone at origin/main `94434d1` (`web-app/` tree `24197f036a4f9725502a21c04c1403ee920e8a0b`, equal to origin/main). Since v27 (`e1c0dee`) only #183 changed `web-app/`. No secret, `fly.toml` or build-arg change. Deployed after Audexa 63 reached 100% (entry below).
- Tests: web 161 of 161, `tsc` clean.
- Verified live: `/`, `/settings`, `/episodes`, `/auth`, `/about`, `/es`, `/pt`, `/de`, `/live`, `/sitemap.xml` 200. No page HTML and none of the 20 JS chunks those pages load contains "gmail", "calendar" or a Google link route; the only "daily brief" left is the account-deletion confirmation ("deletes your linked accounts, daily briefs and profile"), which still describes data older versions stored.
- The server half (#182) is not part of this entry.
- Rollback image: v27 `registry.fly.io/audexa-web:deployment-01M9XE6BDGN23F2T79XPCRQS2J`.

## Android 12.15.1 (63) 2026-12-16: PRODUCTION completed 100% (replaces 62 at 20% and 61)
- On the owner's instruction of 2026-12-16 about 18:00 PT ("go to 100 for vox key and all low volume releases. make sure they are on the latest version immediately"), by hand through the Play edit API from the Mac mini (`~/release-approvals/go100_1216.py --commit`): production held 62 `inProgress` 0.2 and 61 completed; it now holds only 63 `completed`, taken from the internal release (name and en-US release note carried over). Outside the release engine's 08:00-17:00 window; the engine's queue entry for 63 (release-approvals #75) now reads `done, on production: completed`. The marker [ra-completed play/12.15.1-63] is written by hand so the engine does not record this completion again; the engine did not stage or raise 63.
- Read back after the commit and again for this entry: production = 63 completed, the only release. Internal still shows 63 inProgress 0.99 beside 62 completed (not changed).
- Source and AAB as in the internal entry below: origin/main `fcfef0f` (#183), AAB sha256 `c40b9caf1877bd7be59973dca6c1c5325d5cba817ad5aa960bf6531675e7e11a`. Tag `play/12.15.1-63` added on `fcfef0f` with this entry (it was missing). Commits on main after it touch `Audexa/` (#186, #187) but are not in 63.
- 62 never had a completed production stage: about 32 active devices (Play installs report of 2026-12-12, the newest in the bulk bucket; that day 61 had 2 devices and versions 35 to 60 the other 30). Fix forward.
- Same day Audexa was added to release-approvals `low_usage_apps` (tsushanth/release-approvals#78): its next staged release goes to 100% on the following hourly tick inside the window, gates still applied.
- Now due, because 63 is at 100% (none done here): deploy the server half (#182, needs a rebase first: its branch still carries the app and web changes of #179 and conflicts with main), deploy the web half of #183 (`audexa-web` v27 was built from `e1c0dee`, before #183), then `docs/GMAIL-REMOVAL.md` steps 3 and 4 and the Play Console items (store listing in every language, Data safety, privacy page).
- Rollback: Play cannot lower a completed rollout. A fix goes out as versionCode 64 or above.

## Android 12.15.1 (63) 2026-12-15: on the INTERNAL track as inProgress 0.99, queued behind 62 (production stays 62 at 20% and 61 completed)
- Gmail, Google Calendar and the Daily Brief made from them are removed from the app (#183; owner approved 2026-12-15, "ok remove"). "Daily Brief" wording became "Daily reminder" in all 30 languages; the "Include topic updates" switch went (it only fed the brief). Google sign-in unchanged. The server half is #182: deploy it only once 63 is at 100%, then follow `docs/GMAIL-REMOVAL.md`. The web half in #183 is merged but NOT deployed (web app deploys are by hand).
- Source: origin/main `fcfef0f` (#183), `Audexa/` built clean on the Mac mini (`clean`, no daemon, no build cache) with PaywallKit-Android `177818d` and RatingKit-Android `c7509a0` as in 62 (PaywallKit main is at `7cc9b87`, which Audexa's code does not use). AAB sha256 `c40b9caf1877bd7be59973dca6c1c5325d5cba817ad5aa960bf6531675e7e11a` (Mac mini `~/Documents/reports/audexa-63-1215/Audexa-12.15.1-63.aab`), `jarsigner` verified, upload certificate SHA-256 ED:D1:37:…:52:F7 as for the other apps. BuildConfig: VERSION_CODE 63, VERSION_NAME 12.15.1, lifecycle OFF (LIFECYCLE_DEFAULT false, empty endpoint), as in 62.
- Play: internal [63 inProgress 0.99, 62 completed]; production [62 inProgress 0.2, 61 completed], unchanged by the upload (read back after the commit). Play returned the same sha256. Queued in release-approvals (#75), no waivers.
- Release note (en-US): "Audexa no longer connects to Gmail or Google Calendar, and the Daily Brief made from them has ended. Your topics, podcasts and the radio work as before, and the daily reminder now simply says what is new on your topics."
- Tests: `:app:testDebugUnitTest` 316 tests, 0 failures, 7 skipped. Phone check on a Galaxy S22 with a debug build of the same change under a separate package (`.allowtest`, removed afterwards): onboarding has no Gmail page, home has no Daily Brief card, Profile shows "Notifications · Daily reminder", the Notifications screen has only the reminder switch and time, the reminder channel was renamed. Not verified: this AAB on a device.
- Rollback: production untouched. A fix goes out as a versionCode above 63.

## Backend v69 2026-12-15: refused and failing requests are recorded per listener, without the id (#178)
- Fly `ai-radio-backend` v69, image `registry.fly.io/ai-radio-backend:deployment-01M9XXN7JWWARY0KWCCKYWZRC6`, `flyctl deploy --remote-only` from a clean checkout of origin/main `371b4c2` (`ai-radio-backend/` tree `333d63fc35b60dc64572f9565be2b9de30914f58`). Nothing else under `ai-radio-backend/` had changed since v68. No secret, `fly.toml` or database change.
- Refusals (4xx) of signed-in listeners' actions go to app-failure-reporter, which mails none of them. `REPORT_USER_REF` is NOT set, so no account id is sent: the privacy text must name it first.
- Tests: 662 of 662, `tsc` clean. No batch or brief was running. Verified: `/health` 200; account deletion and linked accounts without or with a bad token 401, an empty topic suggestion 400, all as before.
- NOT verified live: a refusal of a signed-in listener.
- Rollback image: v68 `registry.fly.io/ai-radio-backend:deployment-01M9XE42TZMZ3J0ZP6ZWJAG79K`.


## Android 12.14.5 (62) 2026-12-15: production inProgress 20% (staged by hand through the Play API on the owner's instruction of 2026-12-15 ("yes to 53 and 57"), after the release-approvals engine's checks were run read-only: all pass, sensitivity waived by that answer; 12.14.4 / 61 stays completed)
- Source: origin/main `afc7071`, tag `play/12.14.5-62`. AAB sha256 `a8f0c403b9d83576b40ca408d51ebee8d615bc62c1dde91ce1ab3e5f2f3e0743`. [ra-staged play/12.14.5-62]
- Every step of the rollout (time at each fraction, gate results, who changed it) is in the release-approvals ledger on the Mac mini; the earlier entry for this versionCode below records the internal upload and its checks.
## Android 12.14.5 (62) 2026-12-15: on the INTERNAL track, queued in the release engine (production stays 12.14.4 (61) at 100%)
- Play: internal 62 `completed`, replacing 60. Read back from a fresh Play edit after the commit (edit then deleted): internal [62 completed], production [61 completed], beta and alpha [56 completed]. Only the internal track was written. Play returned the same AAB sha256.
- Source: origin/main `afc7071` (#175), tag `play/12.14.5-62`, `Audexa/` tree `badff34583029dbd5e5b06fbc92a301673d88066`. Version 62 itself came in with #163. Android only; the backend side of #168 is live since v67.
- AAB sha256 `a8f0c403b9d83576b40ca408d51ebee8d615bc62c1dde91ce1ab3e5f2f3e0743` (`~/Documents/reports/audexa-62-1215/Audexa-12.14.5-62.aab`), `:app:bundleRelease` after `clean`, no daemon, no build cache. `jarsigner -verify` ok, same signing certificate as the 61 AAB. The merged manifest is identical to 61 apart from the version: no permission, component or SDK level changed. R8 off.
- Sibling libraries, built from private copies: PaywallKit-Android `177818d` (as in 61), RatingKit-Android `c7509a0`, CrossPromoKit-Android (no git history; sources as on disk on 2026-12-15).
- Changes since 61: a new install on a Spanish, Portuguese or German phone starts in that language (#171); `reminder_permission`, `reminder_shown` and `reminder_tapped` events, `app_open` sent when a screen opens, and the test-device mark (#168); the Preview Paywalls button is gone from release builds (#159); install lifecycle code (#163), switched off.
- Lifecycle record (#163): OFF. In this build `LIFECYCLE_DEFAULT` is false and the endpoint and key are empty, so it sends, stores and shows nothing, and "Delete my usage data" is hidden. `~/Documents/reports/audexa-lifecycle-rc-1212/audexa-12.14.5-62-lifecycle-on-release.aab` is a different, flag-ON build with the same version number; it was never uploaded, and 62 is now taken on Play, so a flag-ON release takes a higher versionCode.
- Release note (en-US): "New installs on a phone set to Spanish, Portuguese or German now start in that language. The anonymous usage statistics, which you can turn off in Profile, now also count whether the daily reminder was allowed, shown and tapped."
- Tests: `:app:testDebugUnitTest` 323 tests, 0 failures, 7 skipped (the lifecycle switched-on tests, which run only with the build flags).
- Not verified: this AAB on a device (#168 and #171 were checked on a Galaxy S22 with debug builds, the phone language fixed to German in the test copy); the real system language setting on a phone; that robot devices are marked as test after this upload.
- Rollback: production is untouched. On internal, a fix goes out as a new versionCode above 62.

## Backend v68 and web v27 2026-12-15: Spanish, Portuguese and German shows repaired; public pages /es, /pt, /de (#170, #172)
- Backend: Fly `ai-radio-backend` v68, image `registry.fly.io/ai-radio-backend:deployment-01M9XE42TZMZ3J0ZP6ZWJAG79K`. Web: Fly `audexa-web` v27, image `registry.fly.io/audexa-web:deployment-01M9XE6BDGN23F2T79XPCRQS2J`. Both `flyctl deploy --remote-only` from a clean checkout of origin/main `e1c0dee`. No secret, `fly.toml` or database schema change.
- Five of that day's episodes still carried the old sources (made before the deploy) and were made again by hand at 18:10 UTC: futbol-mundial (es, pt), entretenimiento-es, noticias-latinoamerica, noticias-brasil. Read back: the first four now name the new outlets.
- Tests: backend 659 of 659, web 163 of 163, `tsc` clean. Verified live: `/health` 200; each station opens with its own news; `/`, `/es`, `/pt`, `/de`, `/sitemap.xml`, `/live` 200 with text in the HTML; `/fr` 404; one episode per page answers 206 audio/mpeg.
- Android #171 (a Spanish, Portuguese or German phone starts in its own language) and #168 are in 12.14.5 (62), see the entry above. Checked on a Galaxy S22 with a debug build whose phone language was fixed to German in the test copy: Start plays "Nachrichten Deutschland" with sound after 1.0 s; `reminder_permission`, `reminder_shown` and `reminder_tapped` arrive marked as test; no crash.
- Not verified: the real system language setting on a phone; native review of any new text; the sitemap in Search Console.
- Store texts in `docs/store-listing/` are drafts; nothing was published.
- Rollback images: backend v67 `registry.fly.io/ai-radio-backend:deployment-01M9XBSD04TDDEPWVB3P4P0T11`, web v26 `registry.fly.io/audexa-web:deployment-01M8DF9FQ08P71T2SPP0792YWY`.

## Backend v67 2026-12-15: reminder events accepted; audio clean-up keeps each topic's newest 7 (switched off)
- Fly `ai-radio-backend` v67, image `registry.fly.io/ai-radio-backend:deployment-01M9XBSD04TDDEPWVB3P4P0T11`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean checkout at origin/main `4dab893` (PRs #166, #167; #147 and #145 were tidy-ups already on main). No secret or `fly.toml` change.
- `AUDIO_RETENTION_DAILY` is not set, so nothing is deleted. Deleting the old audio waits for the owner.
- Tests: backend 654 of 654, `tsc` clean. Verified live: `/health` 200; `reminder_shown` and `reminder_permission` accepted (test-marked install), a reminder event with an extra property refused; the clean-up's dry run lists 8,737 files (82 GiB) and keeps 424 old ones as the newest of their topic.
- Android #168 (reminder events, test-device mark) is in 12.14.5 (62), see the entry above.
- Not verified: an apply run of the clean-up; a reminder event from a real phone.
- Rollback image: v66 `registry.fly.io/ai-radio-backend:deployment-01M8YG9T1VYCQAVN5HWTWQA3VN`.

## Android 12.14.4 (61) 2026-12-12: production completed 100% on Google Play (12.14.3 (60) replaced)
- Play: production 12.14.4 (61) released at 100% on 2026-12-12, replacing 12.14.3 (60). Read back from a fresh Play edit after the commit (edit then deleted): production 61 `completed`, the only production release, no user fraction. Before the upload production was exactly [60 completed]. Internal, alpha and beta were not read back in this entry. Released directly through the Play API, not through the release-approvals engine queue. Android only; the backend is unchanged. This file has no entry for 12.14.3 (60); the 60 tag is `play/12.14.3-60`.
- Source: origin/main `4b93604`, tag `play/12.14.4-61`, the squash of PR #164, which changes only `versionCode`/`versionName` and adds `fastlane/metadata/android/en-US/changelogs/61.txt`. The merged main tree (`361e0c36fc8d773cfd19ee559cd186b49f49d218`) equals the PR branch tree (`9c96338`). The paywall change is in the shared library, PaywallKit-Android PR #2, merged as `177818d` on `tsushanth/PaywallKit-Android`; the AAB was built against that library state (the library is a sibling checkout, not pinned by this repo).
- AAB sha256 `4b49d316fc5dbeb11117a2b4fa85ea8d211f4c085d736d924953972a04f87625` (`~/Documents/reports/paywallkit-claims-1211/Audexa-12.14.4-61.aab`), checked before upload and equal to the sha256 Play returned for the uploaded bundle.
- What changed for users: the shared paywall no longer shows invented testimonials, the 4.8 rating chip, "Loved by 50,000+ users", countdown timers, "LIMITED TIME OFFER", or a fixed "$0.00". Buttons say "Start Free Trial" when the product has a trial and "Continue" otherwise. Release notes reused from the 60 production release (one language).
- Tests: `:app:testDebugUnitTest` 234 tests, 0 failures (as reported for the build). A string scan of the AAB's dex and resources found none of "50,000", "LIMITED TIME" or "Sarah K" (a spot check, not a proof).
- Not verified: Audexa was NOT separately device-tested; the paywall template code is shared with RiddleVerse 198, which was checked on a Samsung S22 with a fake-product harness (English and Arabic). Also not verified: the paywall with real RevenueCat products and prices on a Play install; installs that hold a cached older remote template.
- Rollback: Play cannot lower a completed rollout; a fix goes out as a new versionCode above 61. The separate capture release (versionCode 62 or above, PR #163) is not part of this entry.

## Android 12.14.2 (59) 2026-12-11: production completed 100% (raised by the release-approvals engine on its normal 48 h ladder)
- Source: origin/main `9c04fd3`, tag `play/12.14.2-59`. AAB sha256 `47f7fdc61ec8bfc0a037b6fac165c40800ac99cf5793306713b4eab140dc6d31`. [ra-completed play/12.14.2-59]
- Every step of the rollout (time at each fraction, gate results, who changed it) is in the release-approvals ledger on the Mac mini; the earlier entry for this versionCode below records the internal upload and its checks.
## 2026-12-11 Android 12.14.2 (59): production completed 100% on Google Play (12.14.1 (58) replaced)
- Play read 2026-12-11 (read-only edit, closed without a commit): production 12.14.2 (59) completed, the only production release; internal 59 inProgress (0.99) beside 58 completed. This supersedes the 2026-12-07 entry below, whose "queued behind 58 (production stays 58 at 50%)" is no longer true. Android only; the backend is unchanged.
- Not done by the release-approvals engine's ladder: its ledger has no promotion record for 59. Its last Audexa promotions were 58: 20% -> 50% on 2026-12-07 (16:09Z) and 50% -> 100% on 2026-12-09 (17:10Z), so 58 was at 100% before 59 went out. The engine's 2026-12-11 queue evaluation for 59 was `needs-owner` (sensitivity: `Audexa/fastlane/metadata/android/en-US/changelogs/59.txt`, a privacy / listing text path), so the move to production on 2026-12-11 was made outside the engine; the ledger does not record who or at what intermediate fraction.
- Same build as the 2026-12-07 entry: `main` `9c04fd3`, tag `play/12.14.2-59`, AAB sha256 `47f7fdc61ec8bfc0a037b6fac165c40800ac99cf5793306713b4eab140dc6d31` (the value recorded on 2026-12-07; not re-hashed against the Play upload on 2026-12-11), 224 unit tests, 0 failures (recorded 2026-12-07).
- Device run on a Samsung SM-S901U (S22) on 2026-12-11: passed. The full logcat has 0 `FATAL EXCEPTION` and 0 `ANR in` lines. Evidence: 29 screenshots plus `logcat-full.txt` in `~/Documents/reports/audexa-59-gate-1211/` on the owner's Mac. The evidence folder does not record which build (release AAB or debug) was installed on the phone.
- 2026-12-07 "Not verified: the app on a device" is now closed by the run above.


## 2026-12-07 Android 12.14.2 (59): on the INTERNAL track, queued behind 58 (production stays 58 at 50%)
- Android only; the backend is unchanged (no `ai-radio-backend` file differs from `play/12.14.1-58`). Changes since 58: #149 (live radio plays at normal speed; the saved speed applies to episodes app-wide) and #148 (mini player skip controls match live radio and the real skip length). Version bump #150.
- Built with `:app:bundleRelease` from `main` `9c04fd3` (`Audexa/` tree equals `origin/main`), tag `play/12.14.2-59`. AAB sha256 `47f7fdc61ec8bfc0a037b6fac165c40800ac99cf5793306713b4eab140dc6d31`, upload-key signature, R8 off, no `READ_MEDIA_*`. `:app:testDebugUnitTest` 224 tests, 0 failures.
- Internal track: 59 inProgress (0.99) beside 58 completed. Production, beta and alpha were not touched (production: 58 inProgress 50%, 56 completed). Queued in the release engine; it stages 59 at 20% once 58 is completed on production, then the normal ladder.
- Not verified: the app on a device.
- Superseded 2026-12-11: 59 is on production at 100% (58 was already at 100% from 2026-12-09); see the 2026-12-11 entry above.

## 2026-12-03 Android 12.14.1 (58): staged to 20% on Google Play production
- Same AAB and tag `play/12.14.1-58` as the internal entry below (`Audexa/` tree of `a268630` equals `origin/main`). AAB sha256 `e9ef2cfe8699cf45164438d91f5d860b3727800abc2f0df9c4dc623383493697`. Staged through the Play edit API after reading that production held only 56 completed; read back: 58 inProgress 0.2, 56 completed.
- Basis: the Pixel 9 Pro (internal tester) took 58 through the Play Store Update button (installer Google Play): cold start, home, Audexa Radio, playing then paused, background and foreground, 0 crash or ANR; RatingKit initialised. `:app:testDebugUnitTest` 222 tests, 0 failures.
- Not verified: the Play review card, a finished episode or 10 minutes of radio leading to an ask, a real `rating_prompt` row, the public privacy policy wording against that event.
- Audexa is on the release-approvals allowlist, so the normal ladder (50%, then 100%) applies. Rollback: halt the rollout; 56 stays completed.


## 2026-12-03 Android 12.14.1 (58): on the INTERNAL track (replaces 57)
- Same as 57 plus #136: a paused topic or station list no longer holds back the review ask. Built with `:app:bundleRelease` from the tree merged as `a268630` (`Audexa/` identical), tag `play/12.14.1-58`, AAB sha256 `e9ef2cfe8699cf45164438d91f5d860b3727800abc2f0df9c4dc623383493697`, upload-key signature, R8 off, no `READ_MEDIA_*`. `:app:testDebugUnitTest` 222 tests, 0 failures. Backend unchanged since v66 (`ai-radio-backend` tree equals the deployed `1792825`). Read back from Play: internal 58 completed; production, beta, alpha 56.
- Not verified yet: the app on a device.


## 2026-12-03 Android 12.14.1 (57): on the INTERNAL track only; backend v66 deployed (#134)
- **Android:** built with `:app:bundleRelease` from `main` `1792825` (`Audexa/` tree equals `origin/main`), tag `play/12.14.1-57`. AAB sha256 `2ee3425c3eb29167265dab4416dbdc8e04d7c6d31fa5eeab4081bfefbc5e807d`, upload-key signature, R8 off, no `READ_MEDIA_*`. Read back from Play: internal 57 completed; production, beta and alpha stay on 56.
- What changed: a finished episode or 10 minutes of radio is recorded in `AudioManager` (also with the screen off); the Play review ask happens about 1.5 s after Home or a topic is on screen with nothing playing. Thresholds unchanged. New first-party event `rating_prompt`. Needs RatingKit-Android `c7509a0`.
- **Backend:** Fly v66, image `registry.fly.io/ai-radio-backend:deployment-01M8YG9T1VYCQAVN5HWTWQA3VN`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean worktree at `origin/main` `1792825`; tree `02258cbf13adc424ccf72ace5588398a614da739` equals `origin/main`. Only the `rating_prompt` allowlist entry changed since v65. `/health` 200; a deliberately invalid `rating_prompt` step was refused by name of the property (nothing stored). Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8VXXC1ZSF0BT4XPKQFWPPQX`.
- Checks: `:app:testDebugUnitTest` 222 tests, 0 failures; backend 651 tests, 0 failures, `tsc` clean.
- Not verified: the app on an emulator or phone; a real `rating_prompt` row; the public privacy policy wording against the new event.


## 2026-12-02 Android 12.14.0 (56): raised from 20% to 100% on Google Play production
- Raised on the owner's go on 2026-12-02 ("just test on my phone and go 100 on all"; the 48 h floors waived by the owner). Play read back after the commit: production 12.14.0 (56) completed, 12.13.3 (55) replaced. Same AAB and tag `play/12.14.0-56` as the entry below.
- Basis: the Pixel 9 Pro (internal tester) took 12.14.0 (56) through the Play Store Update button (installer Google Play); cold start, home, the Audexa Radio screen, play for 8 s then pause, background and foreground: 0 FATAL or ANR. No Play error cluster on the new versionCode (release-approvals evidence, 2026-12-02); Play crash and ANR rates are withheld at our volume, so no rate comparison was possible.


## 2026-12-02 Android 12.14.0 (56): es/pt/de radio stations; backend v65 and migration 021 (#131)

- **Android on Google Play (read back from Play after the commit, about 09:55 PT):** production 12.14.0 (56) `inProgress` at userFraction 0.2, 12.13.3 (55) `completed`; beta, alpha and internal 12.14.0 (56) `completed`. Before: all four tracks held only 55 `completed`, so there was no in-progress release and nothing had to be queued. Uploaded with the Play edit API (one edit: bundle, four tracks, validate, commit), not raised above 20%. Audexa stays manual in the release-approval engine (not on its allowlist), so the next step is the owner's.
- Built from `main` `9dc52af` (#131); tag `play/12.14.0-56`. The `Audexa/` tree `a2f89736d7b41307b62c2b21a9f09cfe59697a06` of the build equals `origin/main`'s. AAB sha256 `57382706b3ed26e17edc70036cd9269416f2a8ac0e1e925c5604d3ff8b391c2b` (Play returned the same hash), 69.6 MB, `jarsigner -verify` ok, versionCode 56, versionName 12.14.0, R8 off, no `READ_MEDIA_*`, `AndroidManifest.xml` and the Gradle files unchanged since the 55 build (`9ccb4d0`). The AAB was a local build output; it is deleted with the build directory.
- Release note (en-US): "Spanish, Portuguese and German listeners now see a radio station in their language on the home screen: today's episodes, played one after another. You can turn stations on or off under Radio languages." Store listing text, graphics and screenshots were not touched (listing hold to 2026-12-19 respected).
- What changed in the app: `GET /api/config/stations` is read at launch (`RemoteStations`, `RemoteStationsRepository`). A listener whose podcast language has a playlist station sees it first on Home, then English (the live stream); the default list is `defaultRadioLanguages` and applies only to a user who never chose radio languages. Profile > Radio languages lists English plus the stations the server offers. Tapping a playlist station fetches `/api/config/stations/:code/playlist`, plays the first item through the normal episode player (source `topic`, language = the station's) and queues the rest; the queue advances by itself. The Home banner of a playlist station shows a new tagline (`radio_playlist_tagline`, 30 locale folders) and no LIVE badge. `AudioManager.play` now sets the current topic id when one is given, so the "Playing" tile follows a queued or station episode. Earlier versions ignore the list and keep English only.
- Checks: `:app:testDebugUnitTest` 215 tests, 0 failures (7 new in `RemoteStationsTest`, one parsing the live server bodies); `:app:lintDebug` 0 fatal, 11 errors (same count as 55); backend `tsc` clean and 650 tests (3 new).
- NOT verified: the app on a device. The Pixel was not attached (`adb devices` empty) and no emulator image could be created in the free disk (the emulator wants 7.3 GB, 4 GB was free). So the Home banner, the tap, the playlist playback and the queue advance are verified by unit tests, compile and the live server answers only, not by seeing them run. Also not verified: the app as Play delivers it, a 55 to 56 update, crash and ANR for 56 (no data yet).
- Rollback: Play cannot halt a completed release or lower a fraction, and nothing was halted. To stop the build, upload a higher versionCode with the older code. A station that misbehaves can be hidden without a release by the server: it is only listed while `/api/config/stations` lists it (disable the language's playlist by unsetting `BATCH_EXTRA_LANGUAGES`; stations vanish once their episodes are older than yesterday).
- Time-gated: Play allows one in-progress release, so no further Audexa release can start until 56 is completed. Earliest raise to 50% is 2026-12-04 (48 h at 20%) after a crash and ANR review; 100% after another 48 h. The first real listener data for stations arrives when the 20% of installs update and open the app.

### Backend v65 and migration 021 (same change)

- Release: Fly v65, image `registry.fly.io/ai-radio-backend:deployment-01M8VXXC1ZSF0BT4XPKQFWPPQX`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached worktree at `origin/main` `9dc52af` (no batch or generation was running; last log line was the hourly sweep); the `ai-radio-backend` tree `81ecbba0414795b1245966087a724c8fca044afd` equals `origin/main`. `/health` 200, `/api/config/stations` lists en, es, pt, de after the deploy. Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8TFYCBQ02N7YD8TWGWN75GV` (v64).
- Migration `021_analytics_platform_server` applied to AIRadio by hand through the Supabase SQL interface on 2 December (before the deploy): the platform CHECK on `analytics_events` now allows `server`. Read back: constraint redefined; a server row insert inside a rolled-back block was accepted. Rollback: `supabase/rollbacks/021_analytics_platform_server_down.sql`.
- Why: the `srv_lang_*` events of v64 were all rejected by the old CHECK (android, web, ios) and the refusal was swallowed: the first batch made 104 episodes and `analytics_events` held 0 server rows. `ANALYTICS_ENABLED` is on (checked in-process on the machine as a true/false, value not printed; app events from Android and web arrive every day). v65 also reports a refused insert (`[ServerEvents] ... not stored`, one line per 10 minutes).
- Verified live: after v65, an event emitted from the running machine's own code (`emitServerEvent`) was stored as `platform = 'server'`, `is_test = true` (row id 1787, event `srv_lang_fallback`, props requested `zz`, reason `verify`). That row is a test row of mine; deleting it was declined by the permission layer, so it is still there. Ignore it, or `delete from public.analytics_events where id = 1787`.
- NOT verified: the real flow of `srv_lang_episode` and `srv_lang_spend` rows from the daily batch: the next batch starts 05:00 UTC on 3 December. Check with query 13c in `docs/analytics-queries.sql` (server rows per day) after about 08:00 UTC.

### Measurement: per-language listening

- `docs/analytics-queries.sql` query 13: per day and language, `unique_listeners`, `episodes_played_30s_plus`, `episodes_started`, `listener_minutes`, from `analytics_events_real` (app events, test devices left out). Query 13b: yesterday's es, pt and de, one row each, zero when nobody listened (what a daily check reads). Query 13c: whether the measurement itself is alive (server rows per day). Baseline from before the stations: 44 installs chose a non-English language in 28 days and 42 of those who changed language did not return (query 11b); non-English listening was 0 to 1 listener a day on any day, English 1 to 8.
- Station plays are source `topic` with the station's language, so they sit inside the same numbers; they cannot be told apart from topic-page plays (adding a `station` listen source needs the backend allowlist first and was left out on purpose).

### Always-on per-language Icecast streams: decided NOT to enable

- Cost, estimated from the code and list prices, not measured (the radio app has no per-language cost line): script model `openai/gpt-6-luna` on OpenRouter at 0.10 USD per million input and 0.50 per million output tokens (read from the OpenRouter model list on 2 December; the fallback `gpt-5.6-luna` is 0.20 and 1.20). About 3k tokens in and 1.8k out per segment is about 0.0012 USD (0.0028 on the fallback). English made about 68 segments per 12 hours (136 a day) in the ready pool; at 150 a day for each of es, pt and de that is 450 segments: about 0.54 USD a day (16 USD a month), at most about 1.24 USD a day (37 USD a month) if every call fell back to the dearer model. Speech: non-English radio uses the `edge_tts` library (Microsoft's free consumer voices, no meter, no contract or service level), English uses Piper; so there is no per-character speech bill, and "paid speech" in the 2 December note was not accurate for the radio app. Sources are cached per topic for 6 hours and Exa is capped at 60 searches a day for all languages, so no new search cost. Compute: the one machine (shared-cpu-2x, 2 GB) shows load 0.15 with one encoder; whether it carries four encoders is unmeasured (its README records 94% CPU steal and a stalled stream at ten encoders); a performance-1x machine would add about 21 USD a month at list price (from memory, not checked) if needed. Total about 0.5 to 1.9 USD a day, 16 to 57 USD a month, which fits inside the 15 USD a day cap together with the batch (0.49 USD on 2 December), so cost is NOT the reason.
- Why not now: (1) nothing would play them. The server lists only playlist stations and 56 plays playlists; the live-radio screen reads one English status URL, so a Spanish live stream would show English now-playing, queue and chat; making it work is client and backend work. (2) It puts three more live encoders and a restart on the machine that carries the English live stream, which is where the listeners are, with no way to test four encoders there without risking it. (3) Demand: at most one non-English listener a day so far. Revisit when the stations have, say, 10 unique listeners a day on one language for a week (query 13). To switch on: `RADIO_LANGUAGES_ACTIVE=en,es,pt,de` and `STREAM_LANGS=en,es,pt,de` in `audexa-radio/fly/fly.toml`, redeploy `audexa-radio-fly`, then list the language as `kind: live` in the stations answer and teach the live screen the language's status URL.


## 2026-12-02 (UTC) backend v64: es/pt/de generated by default in the daily batch (#129)

- Release: Fly v64, image `registry.fly.io/ai-radio-backend:deployment-01M8TFYCBQ02N7YD8TWGWN75GV` (digest `sha256:5d6a1b3fad37a1ef217a8f1046b33ed7d910f8cb3fd74964a800724b1c8e594e`), `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached checkout at `origin/main` `9b84da6` (deployed 2026-12-02 04:27 UTC); the `ai-radio-backend` tree `eb2abaa7eb1ca03f61df1dc5ed61816bdf61f274` equals `origin/main`.
- What changed: after the English batch is saved, a second phase makes es, pt and de on Piper (native scripts, top topics first); es/pt/de playlist stations in `/api/config/stations`; language-change fallback on `GET /topics/:id/episode`; `srv_lang_*` server events; `piper_busy` code with one retry after 60 s. Settings in `fly.toml`: `BATCH_EXTRA_LANGUAGES=es,pt,de`, `BATCH_EXTRA_DAILY_CAP_USD=15`, `BATCH_EXTRA_MAX_EPISODES=150`, `BATCH_EXTRA_MAX_FAILURES=8`. No migration, no secret changed.
- Before: no batch or generation in progress (last log line 04:04 UTC); deployed about 30 minutes before the 05:00 UTC batch.
- Verified: type check, 647 tests (38 new) on the branch tree; live `/health` 200; `/api/config/stations` lists `en` (live) and `pt` (playlist, from a real pt episode made on 2 December), which also shows the new environment is live.
- Not deployed: no always-on per-language Icecast streams (paid speech), no Android release for stations (no shipped client reads the stations).
- Switch off: `flyctl secrets set BATCH_EXTRA_KILL=on -a ai-radio-backend` (restarts the app), or unset `BATCH_EXTRA_LANGUAGES`; `LANG_FALLBACK=off` for the fallback. Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8QVS78KCV9K3ADA0PSNWHHD` (v63).
- First batch with the new phase (2 December, triggered 05:00 UTC by the radio app's loop; the English phase took until 05:26, the extra phase 05:26 to 07:55): 105 extra episodes planned, 104 made, 1 skipped (already existed), 0 failed, no early stop. Made: es 40, pt 32, de 32 (the log line also counts the pt episode made by hand on 1 December as stored). The `[LangSpend]` line read `spent=$0.4935 (model $0.0775 + infra est $0.4160) cap=$15 (3%) episodes=104/150 stored_today=105 failures=0`. The model part is measured from the provider usage (about $0.0007 an episode); the infra part is the fixed estimate of $0.004 an episode, NOT measured: the real Fly Piper cost for the day is not read.
- Verified after the run: `/api/config/stations` lists en (live), es, pt, de (playlist); the pt playlist has 11 episodes and its first audio URL answers 200, `audio/mpeg`, 2.9 MB. NOT verified: playback in an app (no shipped client reads the stations), Piper contention with Calldesk calls during the 2.5 h phase, the `srv_lang_*` rows in `analytics_events` (ANALYTICS_ENABLED state not read).
- Batch length: the extra phase added about 2 h 29 min after the English run, longer than the 65 minutes estimated, because the planned count was 105 and each episode took about 85 s with three in parallel.


## 2026-12-01 Android 12.13.3 (55) on Google Play production raised from 20% to 100%

- Owner decision on 1 December: "Audexa 12.13.3 sits at 20% while 12.13.1 serves about 80%: go 100". Raised with the Play edit API (production track set to status `completed`, no `userFraction`).
- Play production track before (read 1 December): 12.13.3 (55) inProgress at userFraction 0.2, 12.13.1 (53) completed. After, read back in a fresh edit: 12.13.3 (55) completed, and it is the only release on the track (Play allows one completed release, so 12.13.1 (53) no longer appears). Release note unchanged. Beta, alpha and internal held 55 per the 27 November entry (not re-read today).
- Same build as the 20% entry below: `main` `9ccb4d0`, tag `play/12.13.3-55` (its `Audexa/app/build.gradle.kts` reads versionCode 55, versionName 12.13.3). Nothing was uploaded or rebuilt.
- Evidence read before raising: about four days at 20% (since 27 November). Play Reporting API: `crashRateMetricSet` and `anrRateMetricSet` daily queries by versionCode return no rows, `errorCountMetricSet` (hourly, 28 November to 1 December 09:00 UTC) returns no rows and `errorIssues` is empty, so no crash or ANR report exists for any version; at our volume that also means the rates cannot be judged. `flyctl logs -a ai-radio-backend` (the log buffer only, about 100 lines, 05:18 to 15:54 UTC) shows no error, warning or 5xx; the logs do not carry the app version, so nothing can be tied to 55. Backend v63 (above) was deployed the night before and is what both 53 and 55 talk to.
- Release engine on the Mac mini (`release-approvals`, hourly): Audexa is marked manual and is not on its allowlist, so it never writes to this app, and with no `inProgress` release there is nothing left for it to promote.
- NOT verified: crash and ANR rates for 55 (no data), a client-version breakdown of backend errors, the app as Play delivers it, a 53 to 55 update of a Play install.
- Rollback: Play cannot lower the fraction of a completed release. To stop the build, upload a new higher versionCode with the older code, or halt future rollouts; users on 55 keep it until they update.
- Commits on `main` after tag `play/12.13.3-55` that are not in production: #120 (this file, 20% record), #126 (backend durable allowances, deployed as backend v63) and #127 (this file, v63 record). None touches `Audexa/`, so the released Android code equals `main`.

## 2026-12-01 (UTC) backend v63: durable daily allowances, per-kind model budget, kill switch (#126), migration 020

- Release: Fly v63, image `registry.fly.io/ai-radio-backend:deployment-01M8QVS78KCV9K3ADA0PSNWHHD` (digest `sha256:1ba0fc96b5b854a0fedeb44f308a9f965fbd505fd60992c6028b1dcc03415c1f`), `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached checkout at `origin/main` `e127e51`; the `ai-radio-backend` tree `b47a4243c6c3875adce0a383528f9dd8b7f10fe3` equals `origin/main`.
- Database first: migration `020_durable_allowances_and_budget_kinds` applied to AIRadio by the owner in the SQL editor on 2026-12-01 (tables `allowance_day`, `allowance_client`, functions `allowance_take`, `llm_budget_add_kinds`, column `llm_budget_daily.kinds`, `llm_budget_get` now also returns `kinds`). Read back: RLS on, no grants to anon, authenticated or PUBLIC.
- Modes: no flag set, so `ALLOWANCE_STORE_MODE` and `LLM_BUDGET_MODE` stay `report` and `LLM_KILL_SWITCH` is unset. Nothing refuses a request yet; the allowance is booked and logged.
- Changes users can see even in report mode: question text over 500 characters, or a `contextId` over 128, now answers 400; tell-me-more fields must be bounded strings (400 otherwise); per-address limits key on `Fly-Client-IP` (IPv6 per /64) instead of the second-from-last `X-Forwarded-For` entry.
- Before: no ask, deep dive, topic episode, topic request or generation job in progress; scheduled generation log empty for the last day.
- Verified: PR head `86d0608` merged as `e127e51`; 609 tests on the merged tree; live `/health`, `/api/topics?lang=en` and `/api/config` answer 200; clean boot in the Fly log; in production, inside a block that rolls back, `allowance_take` booked one unit then refused the next with `client_limit`, and `llm_budget_add_kinds` and `llm_budget_get` returned the `qa` split (tables empty afterwards).
- NOT verified: a real user request through the new allowance path (no traffic since the deploy); the generate route end to end.
- Rollback, from `ai-radio-backend/`: code `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8DFW3K63Q55YWVA7NVPT9V6` (v62). Database only if needed: `supabase/rollbacks/020_durable_allowances_and_budget_kinds_down.sql`, after both modes are report.


## 2026-11-27 (UTC) backend v62 and v61: request limits counted per client address (#115, #116)

- Release: Fly v62, image `registry.fly.io/ai-radio-backend:deployment-01M8DFW3K63Q55YWVA7NVPT9V6`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached worktree at `origin/main` `0cf7fcf`; tree `090113d62126e8e798bb5f35ce4527cc20db5b4c` equals `origin/main`. v61 (`deployment-01M8DFQM50DQPWM5SZZVW6BNJY`, `0b533c6`) had the first of the two changes.
- Express now reads the client address two entries from the end of `X-Forwarded-For` on Fly (`src/lib/proxy.ts`). Every per-address limit and the daily allowances of v60 use that address.
- Before: no batch, topic episode, deep dive, ask or suggestion row in progress. No secret set or changed, no database change. Web and radio were not deployed.
- Verified: type check and 581 tests; the 139 compiled files in the running image match a build of `0cf7fcf`; live, two different client addresses have separate counts and values sent in `X-Forwarded-For` do not start a new count; the deployed routes, run in a separate process on the machine with generators replaced (no model call), applied the per-client and combined daily allowances; source validation, health, config, topics, voices, ask and station routes as before; radio `/stream` 200.
- Rollback, from `ai-radio-backend/`: to the v60 behaviour `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8DFC6E4WZ0TZV11KY5HYXRN`; to before today's source and allowance changes use the v58 image below.


## 2026-11-27 (UTC) backend v60 and v59, web v26: source fetching, daily on-demand allowances, web session token (#112, #113)

- Backend: Fly v60, image `registry.fly.io/ai-radio-backend:deployment-01M8DFC6E4WZ0TZV11KY5HYXRN`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached worktree at `origin/main` `ddecf93`; tree `c46c2ac20f12a196ab262192b993202e9a106519` equals `origin/main`. v59 (`deployment-01M8DF461GRXEKBAPXWKYH2JTW`, `e18c0e9`) differed only in the source size limit (10 MB).
- Web: Fly v26, image `registry.fly.io/audexa-web:deployment-01M8DF9FQ08P71T2SPP0792YWY`, same kind of worktree at `e18c0e9`, `web-app/`; tree `4d23c6547cf639a2383e36238d846f8b44055293` equals `origin/main`.
- Source addresses (`/api/sources`): public http and https destinations only, 10 s per request, 3 redirects, 25 MB (`src/lib/publicFetch.ts`).
- Daily allowances, per UTC day (`src/lib/dailyAllowance.ts`), per client / all clients: deep dive 15 / 20, question 20 / 60, tell me more 20 / 60, station generation 12 / 30, source summaries 100; combined estimate 200 US cents. Over it: 429 with `Retry-After`; a station serves its latest episode; a summary is the start of the item. A shared limit reports `daily_allowance_reached`. Settings `ALLOWANCE_*` are all unset. Counts are per machine and reset on restart; the model budget in `llmBudget.ts` is unchanged.
- Web sends the session token on connection status, disconnect, topic generation and topic suggestions as well as the routes that already did. The web app has no user sign-in, so visitors have no session token.
- Before: no batch, topic episode, deep dive, ask or suggestion row in progress; no staged secret. No secret set or changed, no database change. `audexa-radio-fly` was not deployed. `USER_AUTH_STRICT` and `USER_AUTH_LEGACY_ANON` unchanged (unset).
- Verified: backend type check, build and 580 tests; web type check, build and 158 tests; the 138 compiled files in the running v60 image match a build of `ddecf93`; live source validation refused non-public addresses (also through a redirect) and accepted public feeds, one of 21 MB; the deployed routes, run in a separate process on the machine with generators replaced, applied the per-client and combined limits; a headless browser on audexa.app (all outside requests answered locally) showed the token sent with a made-up session and not without; health, config, topics, voices, ask and station routes 200; radio `/stream` 200 before and after.
- NOT verified: a limit reached on the live server process itself; a released iOS app; a station generation. A question answer and a tell-me-more text from the model do not parse today (the reply arrives in a code fence; `qa.generator.ts` and `interactions.service.ts` are unchanged here).
- Rollback: backend, from `ai-radio-backend/`: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8DDWE77RG2TVSJAKZGE3KKX` (v58); web, from `web-app/`: `flyctl deploy -a audexa-web --image registry.fly.io/audexa-web:deployment-01M8CPYF438RDVM2HH0E9R03ZD` (v25). Either can be rolled back alone.


## 2026-11-27 (UTC) backend v58 (ai-radio-backend): route access rules (#110)

- Release: Fly v58, image `registry.fly.io/ai-radio-backend:deployment-01M8DDWE77RG2TVSJAKZGE3KKX`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached worktree at `origin/main` `375e138`; tree `3970736e18f8d85479f15a757be2e856dd2d14fd` equals `origin/main`.
- Access rules per route are in `src/lib/user-auth.ts` and checked by `src/routes/route-access.test.ts`. Operator routes use the existing `BATCH_SECRET`.
- Optional settings, all unset: `USER_AUTH_STRICT`, `USER_AUTH_STRICT_NOTIFICATIONS`, `USER_AUTH_LEGACY_ANON`, `OAUTH_REDIRECT_ORIGINS` (extra web origins for the browser sign-in return address), `LINK_ACCOUNT_PROOF` (`off` turns off the provider check on account linking if it ever refuses real users; look for `[AccountProof]` in the logs).
- Before: no batch, topic episode, deep dive, ask or suggestion job in progress; no staged secret. No secret set or changed, no database change. `audexa-radio-fly` and `audexa-web` were not deployed.
- Verified: type check and 565 tests; the 136 compiled files in the running image match a build of `375e138`; requests naming a made-up address answered as in the contract test; health, topics, config, voices and ask routes answer 200; radio `/stream` 200 before and after; audexa.app 200.
- NOT verified: a real released app linking an account or generating a Daily Brief since the deploy. `GET /api/voice/health` answers 503 (that route and its upstream were not changed here).
- Rollback, from `ai-radio-backend/`: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8D9HTS57GB9M0AXK3H5EGVG` (v57).


## 2026-11-27 (UTC) backend v57 (ai-radio-backend): log privacy; daily brief script parsing (#108)

- Release: Fly v57, image `registry.fly.io/ai-radio-backend:deployment-01M8D9HTS57GB9M0AXK3H5EGVG`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached worktree at `origin/main` `470df7c`; tree `54814642e203ef132b87e54e0c089f58ce65e83b` equals `origin/main`.
- Logs: statements print per-process references (`u_...`), counts and lengths instead of addresses, user ids, script text and typed text; every console line and failure report is masked; logged errors keep message, stack and status. `src/lib/log-privacy.test.ts` fails on a new unsafe log statement.
- Daily brief: the script reply arrives inside a code fence and `JSON.parse` refused it, so the fallback script was served. It now goes through `lib/tolerantJson` (cut-off replies still refused). Using the fallback reports `daily_brief_fallback` to the failure reporter.
- Before: no batch, topic episode, deep dive, ask or suggestion row in progress; no staged secret. No secret set or changed, no database change. `audexa-radio-fly` and `audexa-web` were not deployed.
- Verified: type check and 517 tests; two model calls with made-up mail produced full scripts (both replies fenced); the 134 compiled files in the running image match a build of `470df7c`; health, topics and config routes answer 200; a script request for a made-up address answered 401 and its log lines held no address.
- NOT verified: a daily brief for a real linked mailbox since the deploy. Log lines written before v57 are not removed.
- Rollback, from `ai-radio-backend/`: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8D8QBCNFQQN7JTPEXH3F2ZH` (v56). It brings both faults back.


## 2026-11-27 (UTC) backend v56 (ai-radio-backend): accept `first_audio` and `stream_fallback` (#106)

- Release: Fly v56, image `registry.fly.io/ai-radio-backend:deployment-01M8D8QBCNFQQN7JTPEXH3F2ZH`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached worktree at `origin/main` `9dafc82`; tree `c2739c9d208972eface99b0b954c60ebc4ea0a6d` equals `origin/main`.
- Only change from v55: `src/lib/analytics.ts` (two event names and their properties). Before the deploy, the compiled files in the running v55 image matched a build of `9dafc82` except `lib/analytics.js` (132 files, same `package-lock.json`); after it all 132 match.
- Before: no episode, batch, deep dive, ask, suggestion or podcast row in progress; no staged secret. No secret set or changed, no database change. `audexa-radio-fly` (the live stream) and `audexa-web` were not deployed.
- Verified: backend type check and 504 tests; `/health`, `/api/topics?lang=en`, `/api/config`, `/api/config/languages` answer 200; `POST /api/events` with deliberately incomplete events answers 400 naming the missing property for both new names (an unknown name still answers "event name not allowed"), so nothing was stored; in the running image `validateBatch` accepts four complete examples of the two events (no database call); `/stream` 200 before and after.
- NOT verified: a stored row of either event (no released app sends them yet).
- Rollback, from `ai-radio-backend/`: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M8CPWGJR6JZQ3YDHPQYESWXP` (v55). `flyctl releases rollback`, written in older entries, does not exist in flyctl 0.5.10: use the older release's image the same way.


## 2026-11-26 web v25 and backend v55: tap-to-play on the home page, test-device flag (#104)

- Database first: migration `019_analytics_test_flag` applied to `lxtuvvsrtpoqgikbpasm` (adds `analytics_events.is_test`, a partial index and the view `analytics_events_real`; additive). Checked: 1268 rows before and in the view; `anon` and `authenticated` cannot read the view.
- Backend: Fly v55, image `registry.fly.io/ai-radio-backend:deployment-01M8CPWGJR6JZQ3YDHPQYESWXP`, `flyctl deploy --remote-only` from `ai-radio-backend/` of a clean detached worktree at `origin/main` `c83c373`; tree `acccfa4c1fd39bfc684b39cbead5b3830c72f0cf` equals `origin/main`. No episode, ask, batch, suggestion or podcast job in flight.
- Web: Fly v25, image `registry.fly.io/audexa-web:deployment-01M8CPYF438RDVM2HH0E9R03ZD`, same worktree, `web-app/`; tree `f54858e0325eb4a4cb22a7150f2ee11966032751` equals `origin/main`.
- `audexa-radio` was not deployed. No secret set or changed.
- Verified live: a headless browser on audexa.app tapped the item, audio played (about 1.9 s to start, still playing after 34 s), and `home_play_shown`, `home_play_tap`, `home_play_started`, `listen_progress` arrived marked `is_test` and absent from `analytics_events_real`; `test_device: "yes"` answers 400. Backend 503 tests, web 156 tests.
- NOT verified: iOS Safari, a physical phone.
- No Android release sends `test_device` yet, so Android testers are still counted.
- Rollback: web `flyctl deploy -a audexa-web --image registry.fly.io/audexa-web:deployment-01M80NPXX4YAYH7SAHBJRWWDXQ` (roll the web back before the backend); backend `flyctl releases rollback 54 -a ai-radio-backend`; database `ai-radio-backend/supabase/rollbacks/019_analytics_test_flag_down.sql` (after the backend).


## 2026-11-26 radio v15 (audexa-radio-fly): rotate the whole ready pool instead of looping five segments (#102)

- Fault: new segments are made mostly at the four daily orchestrator restarts. Once the play queue drained, reconcile re-queued the newest five each time, so for hours the station looped about 20 minutes of audio (14:00 to 15:40 UTC the same segments came round about every 20 minutes; the log shows the same re-push through 11-25 as well).
- Release: Fly v15, image `registry.fly.io/audexa-radio-fly:deployment-01M8C8FSH18S1D4Y9VZ2PES8XH`, `flyctl deploy . -c fly/fly.toml --dockerfile fly/Dockerfile -a audexa-radio-fly --remote-only --ha=false` from `audexa-radio/` of a clean detached worktree at `origin/main` `0ce8518`; the `audexa-radio/` tree `43f510c` equals `origin/main`. Before: live files matched the previous `main`, 0 listeners, no pending request. No secret was set or changed.
- Verified: live files match `origin/main` (30 md5), health check passing, `/stream` 200 within about 40 s of the restart, `reair_gap_sec` present in `/api/scheduler-health`, and the new selection run read-only on the live ready pool picks the segments queued longest ago. NOT verified live: an actual re-air by the new code (the queue was full of new segments after the restart; covered by `tests/test_reair.py`).
- Deploy cost: the restart's usual 20-segment fill, about $0.02 of script generation.
- Generation volume is unchanged, so repeats remain: the rotation spreads them over the whole pool (about 3 h) instead of 20 minutes.
- Rollback: `flyctl deploy -a audexa-radio-fly --image registry.fly.io/audexa-radio-fly:deployment-01M8A01QDW8QB5BCNAE8ETV7K6` (v14).


## 2026-11-27 Android 12.13.3 (55) on Google Play production, 20% staged (replaces the 20% rollout of 54)

- Owner approved on 27 November. Play read back after commit (11:28 PT): production 12.13.3 (55) inProgress at userFraction 0.2, 12.13.1 (53) completed. Beta, alpha and internal moved to 55 completed (they held 54). Uploaded with the Play edit API. Not raised above 20%.
- Built from `main` `9ccb4d0` (#119, version bump only on top of `6ed2b2c`); tag `play/12.13.3-55`. AAB sha256 `ae625df7d77e803ce51b5eb048f25855b6108c1f23647cddd4e8eb88631f6d82`, upload-key signature (`jarsigner -verify` ok), targetSdk 36, R8 off, no permission added compared with the Play-installed 54.
- Release note (en-US): "Fixed a crash when turning on the on-device voice on Android 14 and newer. Fixed a crash when pressing a headset play button after the app had closed. If live radio is slow to start, a ready episode now plays instead, with a button to go back to live radio."
- Contents: #100 (voice download crash on Android 14+), #101 (media button crash on an idle service), #106 (`first_audio` event; ready episode when live radio is slow).
- Why: 54 was built before #100 and #101; on 25 to 27 November Play showed crash reports for both on 53.
- Checks: `:app:testDebugUnitTest` 208 tests, 0 failures; `:app:lintDebug` 0 fatal, 11 errors (same as before). Release bundle on Android 14 and 11 emulators (debug-signed universal APK, no Play services): cold start, voice download killed mid-way and resumed, media keys, media button with the app dead, normal radio, stalled stream fallback and "Back to live radio"; no crash, and 54 reproduced both crashes. Pixel 9 Pro (API 37) with a side-by-side debuggable build, not the release AAB: the same checks passed.
- NOT verified: the app as Play delivers it, a 54 to 55 update of a Play install, a real headset, `stream_fallback` with reason `error`, sign-in, purchases, other Android versions.
- Open, not blockers: during a fallback the screen still shows the LIVE badge and the live "NOW" item, and the message says "slow" even when the stream returned an error.
- Rollback: halt the rollout; 12.13.1 (53) stays completed. Promotion to 100% needs a 24-48 h crash and ANR review first.

## 2026-11-25 Android 12.13.2 (54) on Google Play production, 20% staged

- Play production track read back after commit: 12.13.2 (54) inProgress at userFraction 0.2, 12.13.1 (53) completed. Beta, alpha and internal moved to 54 completed (they held 53). Uploaded with the Play edit API. Not raised above 20%.
- Built from `main` `1f15027` (#98, version bump only on top of `8a6d6c3`); tag `play/12.13.2-54`. Built in a clean detached worktree of exactly that commit; the `paywallkit`, `ratingkit` and `crosspromokit` library modules come from their local checkouts, as before.
- AAB sha256 `a6fa9d19706508858619754493564223ce5ee40813748847b32cb08776b41239`, signed with the upload key (`jarsigner -verify` ok), manifest 12.13.2 (54), targetSdk 36, Play Billing 8.3.0, no permission added compared with the Play-generated APK of 53.
- Release note (en-US): "The topic list now updates when you change the podcast language, and topics a language does not offer no longer show Generate. Notification settings no longer mention scheduled briefs."
- Contents: #96 (reload topics on a podcast language change; no Generate for a topic the language does not offer; fresh Google token before the Daily Brief; no scheduled-brief wording in notification settings).
- Checks: `:app:testDebugUnitTest` 181 tests, 0 failures; `:app:bundleRelease`. `:app:lintDebug` reports 1 fatal and 11 errors, all in files unchanged since 12.13.1: `SpecifyForegroundServiceType` in `KokoroDownloadWorker.kt` (the merged manifest declares no dataSync foreground service type, so the offline voice download probably crashes on Android 14+ if that path is reachable; not reproduced), `UnsafeOptInUsageError` in `AudioPlaybackService.kt`, `FlowOperatorInvokedInComposition` in `MainActivity.kt`.
- NOT verified: any device run. The Gmail token refresh for the Daily Brief has never run against a real linked account.
- Rollback: halt the rollout; 12.13.1 (53) stays completed. Promotion to 100% needs a 24-48 h crash and ANR review first.

## 2026-11-25 Database: row-level security hardening (Supabase `lxtuvvsrtpoqgikbpasm`)

- Applied to production before this was committed, as migration `018_close_open_policies` (`ai-radio-backend/supabase/migrations/018_close_open_policies.sql`). No deploy, no data change, no secret change.
- Five server-only tables lost every client grant and their over-broad policy; client write grants removed from four server-written tables; five database functions are now callable by the server only.
- Verified with role checks in transactions that were rolled back: client roles refused; public catalogue reads and server access still pass.
- Reverse: `ai-radio-backend/supabase/rollbacks/018_close_open_policies_down.sql` (restore only the single object that is needed).


## 2026-11-25 radio v14 (audexa-radio-fly): no contact details in the public feed; upcoming plays from Liquidsoap (#94)

- Release: Fly v14, image `registry.fly.io/audexa-radio-fly:deployment-01M8A01QDW8QB5BCNAE8ETV7K6`, `flyctl deploy . -c fly/fly.toml --dockerfile fly/Dockerfile -a audexa-radio-fly --remote-only --ha=false` from `audexa-radio/` of a clean worktree at `origin/main` `f84e834`; the `audexa-radio/` tree `66d4342` equals `origin/main`. Before the deploy the live files matched the previous `main` byte for byte, there were 0 listeners and no queued request. No secret was set or changed.
- Data change (18:29 UTC, before the deploy): one listener-request segment whose topic was an email address was published by `/api/status` and `/api/upcoming-plays`. Its two files were moved from `/data/queue/ready/` to `/data/quarantine/pii-2026-11-25/`: segment id `0_1795592289945_listener_request` (`.mp3`, `.json`). Reverse by moving them back. The ready directory would have expired them after 12 h; nothing expires the quarantine copy, so delete it once it is not needed.
- Verified live: speech on air, `now_playing` names the topic, `/api/upcoming-plays` lists only queued segments with times about one segment apart, a request containing an address answers `personal_info` and neither access log keeps the query string, `/api/request-health` answers.
- Old Android builds (versionCode 40 and lower) call `178.156.192.31:8081`, a server deleted on 2026-11-07. Nothing here reaches them; only an app update does.
- Rollback: `flyctl deploy -a audexa-radio-fly --image registry.fly.io/audexa-radio-fly:deployment-01M796529PQV6P0SD6TY73DXCW` (v13).


## 2026-11-25 backend v54 (ai-radio-backend): all launch topics listed, topicOffered flag, token cache, suggestion check (#95)

- Release: Fly v54, image `registry.fly.io/ai-radio-backend:deployment-01M8A0AMW2QE70P3ZTKNNYM2Y3`, `flyctl deploy --remote-only` from a clean worktree at `origin/main` `daf3dea`; the `ai-radio-backend/` tree `c36799a` equals `origin/main`. No episode, ask, batch or suggestion job was in flight. No secret was set or changed.
- Verified live: `/health` 200; `GET /api/topics?lang=ja` and `el` list 12 topics (sports-roundup included); `GET /api/topics/us-politics/episode?lang=el` has `topicOffered: false`; a suggestion containing an address answers 400.
- Rollback: `flyctl releases rollback 53 -a ai-radio-backend`.


## Android: merged, NOT released (next release: 12.13.2, versionCode 54)

- Reload topics on a podcast language change; no Generate for a topic the language does not offer; fresh Google token before the Daily Brief; no scheduled-brief promise in notification settings. Unit tests 181 passed. Not checked on a device: in particular the Gmail token refresh has never run against a real linked account.


## 2026-11-23 Android 12.13.1 (53) on Google Play production, 20% staged

- Play production track read back after commit: 12.13.1 (53) inProgress at userFraction 0.2, 12.13.0 (52) completed. Not raised above 20%.
- Built from `main` `071ff3f` (merge of #92 on top of #89 and #90); tag `play/12.13.1-53`. Tree identical to `origin/main`.
- AAB sha256 `bdbb161eea4b73c0a6189cff492df09e6b78593a0608b42ec0b8fcaaf7154a2c`, signed with the upload key (`jarsigner -verify` ok), manifest versionName 12.13.1. Checks run: `:app:testDebugUnitTest` (179 tests, 0 failures) and `:app:bundleRelease` exit 0.
- Device check (Pixel 9 Pro, side-by-side `.dev` debug build of the same tree, per-app language, system language untouched): zh-TW and zh-HK show Traditional characters (zh-TW 信箱 / 電臺, zh-HK 郵箱 / 電台), zh-CN still Simplified, es and en unaffected; home, profile, settings, discover and the radio player checked; no FATAL or ANR in logcat. The release AAB itself was not installed.
- Contents: Traditional Chinese (zh-TW, zh-HK, script fallback `b+zh+Hant`) for the app and its language picker (#89, #90). Server side already live as backend v53.
- Rollback: halt the rollout in Play Console (Production > Halt rollout).


## 2026-11-24 backend v53 (ai-radio-backend on Fly): Traditional Chinese server text (#89, #90)

- Release: Fly v53 (previous v52, image `registry.fly.io/ai-radio-backend:deployment-01M853983BNSNXZJJGSGCC83AY`), image `registry.fly.io/ai-radio-backend:deployment-01M85HM2DJ09Y0RQBKJV79DE0C`, `flyctl deploy --remote-only` from a clean detached worktree at `origin/main` `5e0af90` (#89 and #90); the `ai-radio-backend/` tree `a62f929` equals `origin/main`. No episode generation was running (last job finished 01:01 UTC, deploy 01:10 UTC; invariant sweep clean). The radio stream runs on Hetzner and was not touched. No secret was set or changed; no new env var.
- Contains: zh-TW / zh-HK category, topic and push-copy tables (Taiwan wording sweep in #90), Traditional entry for `zhongguo-xinwen`, `normalizeLanguage` keeps the Chinese script, `formatEpisodeDate` zh-TW / zh-HK locales, `/api/topics/briefing` accepts zh-TW / zh-HK, own-property language-name maps (`constructor` / `__proto__` safe).
- Verified live: `/health` 200; `GET /api/topics/world-update?lang=zh-TW` gives 世界動態, `lang=zh-HK` 世界動態, `lang=zh` 世界动态 (Simplified unchanged); markets-finance and space-nasa Traditional for zh-TW / zh-HK; `lang=constructor`, `__proto__`, `toString` return the English name with 200 on `/api/topics`, `/api/topics/:id` and `/api/topics/briefing` (never 500); no-lang requests unchanged (35 topics). Briefing is a read-only Supabase read (no LLM); zh-TW / zh-HK return 200 with an empty list, as `fil` does, because no Chinese episodes exist.
- Behaviour to know: `GET /api/topics?lang=zh-TW` and `lang=zh-HK` now return an empty list, the same as `lang=zh`, because they follow the `zh` language gate and `zh` is not switched on (`/api/config/languages` does not list it). Before this deploy they bypassed the gate and returned the full list in Simplified names. The app sends `zh-TW` only when Chinese is the podcast language, which cannot be picked while `zh` is off. The Traditional category and topic list therefore becomes visible when `zh` is enabled with `language-flags.js enable zh`; that was not done here (it starts paid generation).
- Rollback: `flyctl releases rollback 52 -a ai-radio-backend` (or `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M853983BNSNXZJJGSGCC83AY`). v53 is additive; the Android app does not depend on it.


## 2026-11-23 Android 12.13.0 (52) on Google Play production, 20% staged

- Play production track read back after commit: 12.13.0 (52) inProgress at userFraction 0.2, 12.12.0 (51) completed. Not raised above 20%. Deployed after backend v52 (below), as required.
- Built from `main` `926e60a` (merge of #87 on top of #86); tag `play/12.13.0-52`. The built `Audexa/` tree equals `origin/main`.
- AAB sha256 `081de5af541b539258944dfcbb9105fee862bfe6f01a0ee02fc2ad28e37ddfa1`, signed with the upload key (jarsigner verified; manifest versionCode 52, versionName 12.13.0).
- Checks run: `:app:testDebugUnitTest` forced rerun (171 tests, 0 failures, includes the hard-coded-string guard and the new ServerContentLocalizationTest), `:app:bundleRelease` exit 0. Device check (Pixel 9 Pro, debug build with a `.dev` id suffix, fresh data, per-app locale es then fr, podcast language es then fr): radio screen and Home in Spanish/French, Discover section titles from the server (Ciencia, Deportes, Tecnologia; Sport, Style de vie, Technologie), no FATAL or ANR in logcat. Not tested on device: the Daily Brief player-title match and the push language path (no token reaches the server, see #86 notes). Radio "up next" topic names come from the radio server and stay English.
- Known limit: the queued-request chat line is broadcast in the sender's language to all listeners.
- Contents: category names, topic names, dates in titles and Daily Brief push text follow the listener's language; hard-coded radio chat/error strings moved to resources (machine translations, no native review). Changelog: "Category names, topic names, dates and notifications now appear in your language."
- Rollback: halt the rollout in Play Console (Production > Halt rollout), or re-upload 12.12.0 (51) as the current release; backend v52 is additive and compatible with 12.12.0.


## 2026-11-23 backend v52 (ai-radio-backend on Fly): localized server text (#86)

- Release: Fly v52, image `registry.fly.io/ai-radio-backend:deployment-01M853983BNSNXZJJGSGCC83AY`, `flyctl deploy --remote-only` from a clean detached worktree at `origin/main` `f2cf984` (squash merge of #86); `ai-radio-backend/` of the deployed tree is `origin/main`. No episode generation was running (invariant sweep clean, no generation in the previous hour); the radio stream runs on Hetzner and is not touched by this deploy. No secret was set or changed; no new env var.
- Contains: episode-title dates in the listener's language (Intl, English fallback), category names for 33 languages and topic names for the 14 catalog topics in `GET /api/topics?lang=` (same response shape; old clients unchanged), `language` accepted by `/notifications/register` and `/settings`, Daily Brief push text in 33 languages. Review fix before merge: the language is looked up as an own property only (`?lang=__proto__` used to be able to return an object as the topic name).
- Verified live: `/health` healthy; `lang=es` gives Noticias/Tecnologia/Negocios/Ciencia/Estilo de vida/Entretenimiento/Deportes, `lang=fr` French, no `lang` and `lang=__proto__` English with normal topic names; `/topics/daily-news?lang=es` Spanish; `/topics/briefing?lang=fil` 200.
- Rollback: `flyctl deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M7XF6JA9QQEQFVAY8R6Y219T` (v51).


## 2026-11-21 web v24 (audexa-web on Fly, audexa.app): admin card with Gaugemint website visits (#84)

- Release: Fly v24, image `registry.fly.io/audexa-web:deployment-01M80NPXX4YAYH7SAHBJRWWDXQ` (sha256:3c0d7b032921...), `flyctl deploy --remote-only` from `web-app/` of a clean detached worktree at `origin/main` `ce2070a` (squash merge of #84); `web-app/` tree `514d5c91fddfe2764af38392762e8e152db2427c` equals `origin/main`.
- Adds a "Website visits (Gaugemint)" card to /admin: server-side read-only key, new Fly secret `GAUGEMINT_READ_KEY` (copy in Keychain `GAUGEMINT_READ_KEY_audexa.app`), admin-gated route `/api/admin/gaugemint` separate from the overview route, shown even when the radio overview fails. Landing-page visits only (the tag is on the home page). Existing secrets (`ADMIN_EMAILS`, `NEXT_PUBLIC_API_URL`) were not touched.
- Verified live: home 200, `/api/admin/gaugemint` answers 401 without a bearer token. NOT verified: the card rendering for the admin account (needs a login); check once and note it here.
- Tests before merge: 154 pass, 0 fail, `tsc` and `next build` clean.

## 2026-11-20 backend v51 (ai-radio-backend on Fly): 11 more podcast languages (wave 3), stations API

- Release: Fly v51, image `registry.fly.io/ai-radio-backend:deployment-01M7XF6JA9QQEQFVAY8R6Y219T`, deployed from a clean worktree at `origin/main` `fac2389` (merge of #80); `ai-radio-backend/` tree `36da0fc` equals `origin/main`. No episode was generating at deploy time.
- Contains: registry rows for ar ca hr ms no sk sl sr th vi zh (da skipped: no speech voice, no Danish news edition), additive `GET /api/config/languages` keys (`flag`, `dir`, `podcast`, `uiTag`), `GET /api/config/stations` (+ `/stations/:code/playlist`), `generating` state with retry hint, word-boundary speech splitting, `language-flags.js add`, `language-gate.js`. Contract: `docs/LANGUAGES.md`.
- Database: migration `016_language_flags_wave3.sql` was NOT run in SQL (no SQL editor or Supabase MCP sign-in available in the session). The same 11 rows were created through the backend's service role with `language-flags.js add` (OFF, beta, cap 2), then voices corrected with `set` (first run passed the voices wrongly because of a shell word-splitting slip; rows were still OFF and were fixed before enabling; the CLI does not reject a value that looks like an option, a known footgun). Final rows: voices `mira`/`remy`, except `ms` and `sl` `mira`/`mira` (remy does not speak them). Migration 017 (topic names) is NOT applied: apply by hand, machine-written, needs native review.
- Enable gate (`language-gate.js`: a real world-update episode through the production speech route with the backend's key, voices mira/remy, then speaking rate, transcript error rate, transcript length, repetition): PASS ca hr ms no sk sl sr vi (CER 0.001 to 0.135, 12.9 to 15.7 characters a second, no repeated token). ar th zh: the public speech route refuses them (HTTP 400 "language_code is not supported for this voice", the catalog lists studio languages en ca hr ms no sk sl sr vi only), so they stay OFF; not worked around.
- Languages ON (Beta) now: the 14 earlier ones plus ca hr ms no sk sl sr vi (22). OFF: ar th zh.
- Production check after enabling: one world-update episode per new language generated through `POST /api/topics/world-update/generate`, all completed (124 to 163 s), transcripts matched the scripts (CER 0.002 to 0.052). Stations list: en live, ja and the 8 new languages as playlist.
- Rollback: `fly deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M7JYSWY3KVPSPW8N382HYTTK` (v50); one language: `language-flags.js disable <lang>`; all: `language-flags.js pause "reason"`.

## 2026-11-18 Android 12.12.0 (51) on Google Play production, 20% staged

- Play production track read back after commit: 12.12.0 (51) inProgress at userFraction 0.2, 12.11.0 (50) completed. Not raised above 20%.
- Built from `main` `44786b9` (merge of #78 on top of #75 i18n sweep, #77 hard-coded-string guard, #76 model-name neutralisation); tag `play/12.12.0-51`. The built `Audexa/` tree equals `origin/main` (later commits, if any, touch docs only).
- AAB sha256 `78fee152b68a632a69f790c22d251eb214445d3a2a33f63895d9573a45ea10d7`, signed with the upload key.
- Checks run: `:app:testDebugUnitTest` (includes the #77 guard) and `:app:bundleRelease` exit 0 on the built tree. `lintDebug` on the PR #75 tree shows 12 pre-existing errors (10 UnsafeOptInUsageError, FlowOperatorInvokedInComposition, SpecifyForegroundServiceType); lint config has `abortOnError=false` and `checkReleaseBuilds=false`, so they do not block the release; owner approved merging with them. Device check (Pixel 9 Pro, dev/debug variant of the same code built with an `.dev` id suffix, 10 locales, 0 crash/ANR, no raw tokens, Arabic mirrors): WARN for cosmetic English leftovers only ("Guest", cross-promo block, voice tier labels).
- Contents: 46 more UI strings moved into string resources (26 locales, machine translations needing native review); user-visible vendor/model names replaced by neutral wording. Changelog: "More of the app is now translated into your language."
- Rollback: halt the rollout in Play Console (Production > Halt rollout), or re-upload 12.11.0 (50) as the current release with the same API pattern.
## 2026-11-21 Web (audexa.app, Fly `audexa-web`): Gaugemint visit counter on the landing page (#82)
- Release v23, built from `origin/main` at `2ed878c` (squash merge of #82; the `web-app/` tree equals main), deployed with `flyctl deploy --remote-only` from a clean detached worktree. Verified live in a real browser: the signed-out landing page injects `<script data-domain="audexa.app" src="https://guagemint.com/js/script.js">`; the tag is absent from the server HTML by design (next/script afterInteractive) and from `/auth`, `/episodes`, `/settings`, `/about`, `/live` and from `/` when signed in (checked before merge). The audexa.app site is registered in the Gaugemint ops account (hello@guagemint.com).
- The script honours Do Not Track and Global Privacy Control (Gaugemint 5df14a5), consistent with the Settings text.

## 2026-11-17 Web (audexa.app, Fly `audexa-web`): install-referrer tags on Play links (#73)

- Release v22, image `registry.fly.io/audexa-web:deployment-01M7P0BYS83EB98A5Q3S5Z7APH`, built from `origin/main` at `d0dea49` (merge of #73); `web-app/` tree identical to main. Previous release v21 (2026-11-13) matched the last `web-app/` commit before this one (`782d18b`).
- `web-app/src/lib/playLinks.ts`: `referrer=utm_source=audexa_web&utm_medium=web&utm_campaign=<hero|cta|about|settings|llms>`. The `/live` share page keeps its own tagging (`share.ts`). Convention: growth-research/LINK-CONVENTION.md.
- Verified live: `/about` and `llms.txt` carry the tag; the home page and settings links render client-side after sign-in, so they were checked by tests (`npm test` 122 pass), not by fetching HTML.

## 2026-11-16 Android 12.11.0 (50) on Google Play production, 20% staged

- Play production track read back after commit: 12.11.0 (50) inProgress at userFraction 0.2, 12.10.3 (49) completed. Not raised above 20%.
- Built from `main` `4e45acd` (merge of #71 on top of #65 and #66); tag `play/12.11.0-50`. `Audexa/` tree `3ee28cc` of the built branch equals `origin/main`.
- AAB sha256 `b810ea52887b1a39be19499d1d41582ccc156d3f27caa157d9c7eea792c2b29d`, signed with the upload key. Checks run: `:app:testDebugUnitTest`, `:app:lintDebug` and `:app:bundleRelease` all exit 0. Not run: any device check.
- Contents: app language setting with 27 interface languages (machine translations, need native review), and a podcast language picker that lists the languages the backend has switched on (`GET /api/config/languages`, Beta label).
- Backend languages ON (all Beta, see the entry below): cs nl pl ro ru sv uk hu fi tr id el ja hi.
- Rollback: halt the rollout in Play Console (Production > Halt rollout), or re-upload 12.10.3 (49) as the current release with the same API pattern. A server-side language can be removed at any time with `language-flags.js disable <lang>` and disappears from the picker without an app release.

## 2026-11-16 backend v50 (ai-radio-backend on Fly)

- Release: Fly v50, image `registry.fly.io/ai-radio-backend:deployment-01M7JYSWY3KVPSPW8N382HYTTK` (v49 was the first deploy from main `6228bfd`), built from `main` at `267ef32` (clean worktree, `ai-radio-backend/` tree `24bb4b8` equals `origin/main`).
- Contains: real MP3 episode audio with loudness normalisation (#63), additional podcast languages behind flags (#64), `fly.toml` env caps (#67), speech retry backoff (#68).
- Supabase AIRadio migration `015_language_flags` applied 2026-11-16 (tables `language_flags`, `language_usage_daily`, `language_breaker`, four service-role-only functions; verified by SELECT: 14 flag rows, no anon/authenticated grants).
- Secret `READALOUD_API_KEY` set on the app (value only in macOS Keychain item `readaloud-api-key-audexa`).
- Caps in `fly.toml`: `LANG_GLOBAL_DAILY_CAP=30` episodes a day, `LANG_TTS_DAILY_CHARS=120000` characters a day (120000 x 30 days x 4 USD per million = 14.4 USD a month speech; scripts about 3 to 4 USD).
- Languages ON (Beta): all 14: cs nl pl ro ru sv uk hu (wave 1) and fi tr id el ja hi (wave 2, enabled later the same day, each passed the speech-to-text round trip, loudness and silence checks).
- Radio (`audexa-radio-fly`) unchanged: nothing in these PRs touches it.
- Rollback: `fly deploy -a ai-radio-backend --image registry.fly.io/ai-radio-backend:deployment-01M79AQ5NNBHR9S0EA2MNHJA8R` (the previous v48 image: no ffmpeg, no language code, the new tables stay unused); one language: `fly ssh console -a ai-radio-backend -C "node dist/scripts/language-flags.js disable <lang>"`; everything: `... pause "reason"`; encoder only: `AUDIO_TRANSCODE=off`.
- Retention tool `node dist/scripts/audio-retention.js` is dry-run only; nothing is scheduled and nothing was deleted.
