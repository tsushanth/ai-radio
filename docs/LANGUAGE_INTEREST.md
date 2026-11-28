# Language interest ("tell me when it is available")

Status: code and migration only. Migration 022 is NOT applied, the push job is OFF, nothing is deployed.

## What it is

The Android app lists podcast languages that have none yet ("coming soon"). When someone picks one, the app calls `POST /api/language-interest`.
We store one row per identity per language: the language, who (see "Who the row belongs to"), whether they tapped "Tell me when it is available"
(`notify`), and the bookkeeping of the "now available" push. The owner reads demand from the view `language_interest_by_language`. Files:

| What | Where |
|---|---|
| Table, upsert and claim functions, owner view | `ai-radio-backend/supabase/migrations/022_language_interest.sql` (rollback in `supabase/rollbacks/`, assertions in `supabase/tests/`) |
| Endpoint, validation, limits | `src/lib/languageInterest.ts`, `src/routes/language-interest.ts` |
| Push job (OFF), copy, CLI | `src/services/languages/interest-notify.ts` (+ `.runtime.ts`), `src/config/i18n/language-interest-push.ts`, `src/scripts/language-interest-notify.ts` |
| Account deletion | `src/services/user/account-deletion.ts` (`language_interest` by `user_id`) |

## Endpoint contract

`POST /api/language-interest`, JSON body, no cookies.

```
Request   { "language": "ko", "notify": false }                       plain pick (signed out: add "install_id")
          { "language": "ko", "notify": true }  + Authorization: Bearer <Supabase access token>      opt-in, signed in
          { "language": "ko", "notify": true, "install_id": "<random per-install uuid>" }            opt-in, signed out
          language   required. Code or tag: cs, ko, fil, zh-TW (stored as zh), tl (stored as fil). Only languages in INTEREST_LANGUAGES
                     (every additional podcast language in services/languages/registry.ts, plus ko and fil). en es fr de pt it are refused.
          notify     optional boolean, default false. true only for the explicit "Tell me when it is available" tap.
          install_id optional uuid.
          No other field is accepted (400).

200       { "ok": true, "notify": <value now stored>, "linked": <row is filed under the signed-in user>, "stored": <a row was written> }
400       { "ok": false, "error": "invalid_request" | "invalid_language" | "unknown_language" | "invalid_notify" | "invalid_install_id" | "identity_required" }
401       { "ok": false, "error": "unauthorized" }        an opt-in whose token does not verify AND no install_id
429       { "ok": false, "error": "rate_limited" }        Retry-After header
503       { "ok": false, "error": "disabled" | "storage_unavailable" }   kill switch, or migration 022 not applied / database down
```

### Who the row belongs to (owner rule: the account is linked only to an explicit opt-in)

| Request | Row |
|---|---|
| `notify:true`, valid token | `user_id` only (the install id, if sent, is ignored). `linked:true` |
| `notify:true`, no or invalid token, `install_id` | `install_id` only. `linked:false` |
| `notify:true`, invalid token, no install id | 401 (the app retries). No token and no install id: 400 |
| `notify:false`, `install_id` | `install_id` only, **even when a token is attached** (the token is not even verified). `linked:false` |
| `notify:false`, token, no install id | nothing to file it under: nothing is written, answer 200 `stored:false`. (The anonymous `language_change` analytics event already counts the pick.) To have such picks counted here, the app can send `install_id` with every plain pick; it is the same random id, not tied to the account. |
| `notify:false`, neither | 400 `identity_required` |

The database enforces both rules: exactly one of `user_id` / `install_id` per row, and `user_id` only on a row with `notify = true`.

Rules: `notify` only goes false -> true. A later request with `notify:false` (or none) never lowers it, and nothing switches it off. Repeating a request is
safe (one row per identity and language, `updated_at` moves). A person who picked anonymously and later opted in while signed in has two rows (one per identity);
the view counts users and installs separately.

Limits: 60 requests an hour per address (`LANGUAGE_INTEREST_IP_REQUESTS_PER_HOUR`), 30 an hour per user or install
(`LANGUAGE_INTEREST_PER_SUBJECT_PER_HOUR`), 600 a minute overall (`LANGUAGE_INTEREST_GLOBAL_PER_MINUTE`), in memory per machine.
Kill switch: `LANGUAGE_INTEREST=off` (answers 503 `disabled`). On by default.

## Reading demand (owner, read only)

```sql
SELECT * FROM public.language_interest_by_language ORDER BY users + installs DESC;
-- language, users, installs, users_notify, installs_notify, notified, last_pick_day   (last 30 days by last pick; counts only)
-- users = people who opted in while signed in; installs = anonymous installs (plain picks and signed-out opt-ins). Compare installs with installs_notify to see how many only looked.
```

## Telling people: in the app first, push later

Delivery today is IN-APP and needs no server work: the app remembers on the phone which languages the person opted in for and, when the language
appears in `GET /api/config/languages`, shows a "Now available" card. So enabling a language (`node dist/scripts/language-flags.js enable XX`, see
`docs/LANGUAGES.md`) is the whole notice for everyone who still has the app.

The push job below is for a later release that has FCM. It is OFF and has not been run. What the push infrastructure covers today (production read, counts only,
2026-11-28): `user_settings` has 22 rows, all keyed by email address, 0 with a device token, 0 with notifications switched on and a token; `push_notification_log`
has 0 rows. The app has no Firebase Messaging SDK and never calls `registerTokenWithBackend`. So no push can reach anyone, and the Daily Brief reminder is a
local notification, not a server push. Do not assume tokens exist.

Steps for a language `XX` once the app registers tokens (see "Before the first real send"):

1. Apply migration 022 once (owner, by hand, before the backend that has the route is deployed).
2. Have the language's line in `config/i18n/language-interest-push.ts` read by a native speaker (machine-written today).
3. Switch the language on: `node dist/scripts/language-flags.js enable XX`. Check the app lists it.
4. See who would be reached, nothing written or sent (works with the flag off and also before step 3):
   `node dist/scripts/language-interest-notify.js dry-run XX`
   Report: rows (up to the cap), would send, push off, no device. If "would send" is 0 there is nothing to push: stop, the in-app card is the notice.
5. Send (only after the owner says go; a new send needs approval): set `LANGUAGE_INTEREST_PUSH=on` on the Fly app (new variable: confirm with the owner),
   then `node dist/scripts/language-interest-notify.js send XX --cap 50`, read the report, repeat until `rows` is 0, then remove the variable.
   A run refuses unless the flag is on, the language is enabled, new languages are not paused and a push provider is configured. Hard cap per run:
   `LANGUAGE_INTEREST_PUSH_MAX_PER_RUN` (default 100, never above 500). It stops after 5 failed sends in a row.
6. Safe to repeat: sent rows are never taken again; a row that could not be reached is retried only after a day and at most 3 times in all.
   A crash between "claimed" and "sent" leaves the row to be retried after a day (at-most-once per attempt; a crash after the send but before the mark could
   send twice, a day apart at the earliest).

Only signed-in opt-ins (rows with `user_id`) and signed-out opt-ins whose install id was registered for push can be reached; the address is looked up from the
auth id at send time and is never stored in `language_interest`. Rows get `notify_status`: `sent`, `push_off` (the person turned notifications off: honoured,
never pushed), `no_device`, `failed`.

### Before the first real send (not done by this change)

- Android: add Firebase Messaging and `google-services.json`, call `NotificationService.registerTokenWithBackend` (a new SDK, a Data safety and a permission change: an owner decision).
- Backend: `PushNotificationService.sendFcm` uses the legacy `fcm.googleapis.com/fcm/send` key API. Move it to FCM HTTP v1 (service account) and add a
  notification channel for these pushes (it hardcodes `daily_brief`). Until then `pushConfigured` can say true while every send fails; the 5-failure stop limits the damage.
- Privacy and Data safety text: `~/Documents/reports/android-growth-1128/audexa-language-interest-privacy-draft.md` (draft, not live).

## Retention (proposal, not scheduled)

Nothing deletes these rows automatically. Proposed, to be confirmed with the owner and then written into the privacy text:
delete 90 days after `notified_at`; delete plain picks (install id only) 12 months after their last pick; delete `notify` rows 24 months after the last pick if the language never launched.

```sql
DELETE FROM public.language_interest WHERE notified_at < now() - interval '90 days';
DELETE FROM public.language_interest WHERE NOT notify AND notified_at IS NULL AND updated_at < now() - interval '12 months';
DELETE FROM public.language_interest WHERE notify AND notified_at IS NULL AND updated_at < now() - interval '24 months';
```

## Deletion

`DELETE /api/user/:email` removes the signed-in user's rows (`user_id`), and the foreign key to `auth.users ON DELETE CASCADE` backs it up. Rows filed under
an install id cannot be tied to an account and fall under the retention above.
