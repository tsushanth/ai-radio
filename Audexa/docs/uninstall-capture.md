# Install lifecycle record + "is something not working?" question (Android, OFF by default)

Android sends an app no signal when it is uninstalled and gives it no chance to show a screen or make a request at that moment
(`ACTION_PACKAGE_REMOVED`: "The package that is being removed does not receive this Intent."). An uninstall therefore cannot be
captured directly. This feature does the closest things that work. Design and server: `~/Documents/reports/uninstall-capture-1211/`
(`design.md`, `sql/001_app_lifecycle.sql`, `edge-function/lifecycle/`). Same pattern as ReadAloud (ListenAI#202).

1. **Daily heartbeat** (`app/.../lifecycle/`): once per UTC day by WorkManager (network required, battery not low, never while audio is
   active, silent on failure, 6/12/24 h back-off). "Probably uninstalled" is inferred on the server from missing heartbeats.
2. **One question at a real failure point**: the live radio cannot be reached or stops (`radio_unreachable`), an episode fails to play
   (`playback_error`), an episode fails to load (`episode_load_failed`), and the first open after 14+ days away (`return_after_inactivity`).
   One question with 4 answers and an optional note. Questions also need the same consent as the heartbeat (so in the EEA, UK and Switzerland, Allow first).

## What is sent (and nothing else; a unit test pins the key lists)

Heartbeat, `POST {base}/v1/heartbeat`, header `X-Report-Key`, about 250 bytes:

| Field | Value |
|---|---|
| `app`, `basis` | `audexa`, `stats_switch_notice` |
| `iid` | random UUID made on the phone, kept in `noBackupFilesDir` (Auto Backup does not copy it to a new phone) |
| `ver`, `vc` | app version name and code |
| `os`, `model` | Android API level, phone model |
| `country`, `lang` | the phone's own region and language setting (system locale, not the app-language override). Not a location |
| `installed_day` | day the app was first installed (day precision) |
| `sessions` | number of cold starts counted since the feature was on |
| `last_screen` | one of a fixed list of screen ids (`home`, `live_radio`, `topic`, `profile` ...); route arguments are never sent |
| `last_error` | one of `stream_network`, `stream_other`, `episode_network`, `episode_other`, `episode_load` |

Question, `POST {base}/v1/signal`: only after the person taps Send. Chosen answer id, optional note (max 300 characters, typed by the
person), the same install id, app version, Android level, language, and the last screen and error ids. Plus aggregate counters
(shown / answered / dismissed) with no id. Never sent: what is played, topics, searches, Ask text, account, email, IP stored by us, advertising id.

## Every condition (default OFF)

Owner decision 2026-12-11: consent is a **notice**, not an Allow / No-thanks gate, except in the EEA, UK and Switzerland.

- an https endpoint and an app key are compiled in (`-PlifecycleBaseUrl`, `-PlifecycleAppKey`; **empty in git**, so the default build cannot send)
- the build flag is on (`-PlifecycleDefault=true`; false in git)
- the Profile "Share anonymous usage statistics" switch is on (the app's existing analytics switch; opt-OUT, default on)
- the person has not declined (EEA/UK/CH only, see below), and
- **outside the EEA, UK and Switzerland:** a one-time informational card has been shown at the top of the screen. It tells the person
  what is sent, why, and how to turn it off (Profile, Share anonymous usage statistics). It does not block anything, can sit there
  while audio plays, and is closed with OK. **No tap is needed for the record to start**, but it never starts before the card has been
  on screen (state `SHOWN`), so nothing is sent before the person could read it.
- **inside the EEA, UK or Switzerland, or when the country is unknown (fail closed):** the heartbeat and the questions stay OFF until the
  person taps **Allow** on the card. The card there has Allow / Not now (Not now sends nothing and is not asked again until the Profile
  switch is turned off and on).

Country is judged from three existing signals, no permission and no location: SIM country, network country and the phone's locale
region (`RegionPolicy`). Any one in the list counts: EU 27, IS, LI, NO, GB (+ IM, JE, GG, GI), CH, and the EU overseas regions (GF, GP, MQ,
RE, YT, MF, BL, PM, AX). With no usable signal at all the phone is treated as inside. Ireland is in the list: the AU/NZ/IE/US audience means
Irish phones get the Allow card. A phone with a German SIM and a New Zealand locale also gets it.

**The Profile switch and the app's other analytics.** There is one switch, and it already covered all the anonymous statistics: turning it
off stops them and deletes their id. That behaviour is unchanged, and the lifecycle record simply follows the same switch (off stops the
sends, cancels the work, deletes the on-phone record and resets the notice, so switching it on again shows the notice again). The other
direction does not happen: nothing in the lifecycle code ever turns the app's analytics off or on. "Not now" on the Allow card only
keeps the lifecycle record off and leaves the other analytics as they were. Consequence to know: outside the EEA a person cannot keep the
existing usage statistics and turn off only the daily record; the one switch controls both.

In the default build `LifecycleReporter.init` returns before touching files, preferences or WorkManager (pinned by `LifecycleOffByDefaultTest`).

Prompt limits: never while audio plays or buffers (a waiting failure prompt waits 8 s so Retry can be pressed and is dropped when audio
starts), never during splash or paywall, 1 per session, 3 days apart, 14 days snooze after "Not now", "Don't ask again" is permanent,
at most 2 shows per failure trigger and 1 for the return prompt over the life of the install.

## Test build (not for release)

```
./gradlew :app:assembleDebug -PlifecycleDefault=true \
  -PlifecycleBaseUrl=https://shufmkocfnjnlwshqrue.supabase.co/functions/v1/lifecycle -PlifecycleAppKey=<key>
./gradlew :app:testDebugUnitTest --tests '*lifecycle*' -PlifecycleDefault=true -PlifecycleBaseUrl=https://example.invalid/f -PlifecycleAppKey=testkey12345
```

The server must have an `audexa` row in `app_lifecycle.apps` first (not done; registration happens when the flag is turned on).

## Delete my usage data and reboots (owner decisions 2026-12-11)

Profile, under the usage-statistics switch, only while the record is being kept: shows the install id (selectable, to copy or email us),
asks to confirm, then `POST {base}/v1/delete {"app","iid"}` with `X-Report-Key`. The server deletes the install row and every answer for
that id, answers 200 (also on a repeat, so it is idempotent) and refuses the id afterwards (HTTP 410 `{"ok":false,"deleted":true}` on the
heartbeat and on answers). Only when the server confirms does the app turn the usage-statistics switch off (`Analytics.setEnabled(false)`,
the same path as the Profile switch: it also stops the app's other anonymous statistics, and wipes the local id, counters and waiting
answers). A failure changes nothing and can be retried. A 410 on the heartbeat or an answer does the same, so an id deleted by email also
stops sending. Switching on again later creates a new random id with no link to the old one. Not covered: aggregate counts that carry no
install id. Owner-only path by id: `sql/admin_delete_by_install_id.sql` in the report folder. Strings `lifecycle_delete_*` in English and
the 29 shipped locales (machine-translated, no native read).

`RECEIVE_BOOT_COMPLETED` is allowed: the app already declared it explicitly (unchanged by this PR), so WorkManager's daily check-in is
rescheduled after a reboot. `DataDeletionTest` pins it.

## Before the flag is turned on

1. Register `audexa` (own key) in `app_lifecycle.apps`. Put the endpoint and key into the release build (Gradle properties).
2. Play Data safety form and privacy text below must be live and match.
3. Native read of the 17 new strings in 29 languages (machine-written): notice title/body (Allow card), info body, Allow, the profile subtitle, 2 questions, 8 answers, note hint, "Don't ask again". "Not now" and OK reuse existing strings.
4. Test on the phone: the card (informational and Allow versions, how it sits over the mini-player and bottom bar: its layout has not been looked at), heartbeat row appears, failure prompt, off switch deletes the record.
5. Decide how it is switched on for installed users: this PR has no remote switch (Audexa has no config endpoint), so turning it on
   means shipping a build that has the endpoint, key and flag.

## Play Data safety: additions (draft; flag OFF, nothing sent today)

Add on top of whatever the form already says for first-party analytics (see ai-radio#43 `docs/PLAY-DATA-SAFETY-ANSWERS.md`). Play's field
names change and the form could not be opened from here, so check the placement in Play Console.

| What we send | Play type (best match) | Collected | Shared | Optional | Purposes |
|---|---|---|---|---|---|
| Random install ID, sent daily and with a question answer | Device or other IDs | Yes | No (Supabase is our processor) | Optional: off with the Profile switch; in the EEA, UK and Switzerland also off until the person taps Allow | Analytics, App functionality |
| Last screen, number of app opens | App activity: App interactions | Yes | No | Optional (same) | Analytics |
| Last error code (fixed list) | App info and performance: Diagnostics | Yes | No | Optional (same) | Analytics, App functionality |
| App version, phone model, Android version, country and language from phone settings | App info and performance: Diagnostics (model and OS are not their own type) | Yes | No | Optional (same) | Analytics |
| Chosen answer | App activity: Other actions | Yes, only if answered | No | Optional | App functionality, Analytics |
| Optional typed note | App activity: Other user-generated content | Yes, only if typed and sent | No | Optional | App functionality |
| Country | Not Location: it is the phone's region setting | n/a | n/a | n/a | n/a |

Because the record is on by default outside the EEA, UK and Switzerland, do **not** answer that the data is only collected after the user opts in. Answer that collection is optional because it can be turned off in the app, and keep the in-app card and privacy text as the disclosure.

Form answers: encrypted in transit **Yes** (https only; cleartext is off in the manifest). Deletion: **Yes, in the app** (Profile > Delete my
usage data, next to the usage-statistics switch) **and by email with the install id**; records also expire (installs 400 days after the last
heartbeat, answers 540 days). Aggregate counts with no install id are not deletable and are not personal data. Not used for advertising,
not sold. Consistency: the in-app notice, the privacy text and `HeartbeatPayload.KEYS` must list the same fields.

## Privacy text (draft, add to the Audexa section once it exists; publish only with the flag; counsel should read the legal-basis sentence)

The live policy at kreativekoala.llc/privacy has no Audexa section today (ai-radio#43 drafts one), so this is written as an item for it,
next to "Anonymous usage statistics":

> **Daily app record and feedback question.** Audexa sends a short record once a day to a database we run on Supabase: a random install
> ID made on your phone (not your name, account, advertising ID or device ID), the app version, your phone model and Android version,
> the country and language from your phone's settings (not your location), the day the app was first installed, how many times you have
> opened it, and the last screen you used and the last error code (fixed names, never content). We use it to see whether the app works,
> which problems affect people (for example radio that does not play) and when an install stops sending its record, which suggests the
> app was removed or is no longer used. We cannot see an uninstall itself or the reason. It contains nothing you listen to, search for
> or type, and we do not share it. The app shows a notice about it the first time. In the European Economic Area, the United Kingdom
> and Switzerland (and where we cannot tell where you are) the record is not sent unless you tap Allow on that notice. After a failure,
> or when you open the app after two weeks or more, the app may ask one short question with answer choices and an optional note;
> nothing is sent unless you tap Send, and the answer is stored with the same random ID, the app version, Android version, language and
> the last screen and error, for 540 days. Please do not put personal details in the note. You can choose Not now or Don't ask again.
> To turn the record off, switch off Share anonymous usage statistics in Profile. That also stops the app's other anonymous usage
> statistics, deletes the ID and counters from your phone, and nothing further is sent. Profile also shows your install ID and has
> "Delete my usage data", which deletes the daily record and every answer stored under that ID from our server and switches usage statistics
> off; you can also email us your install ID and we will do the same. Counts that carry no install ID (for example how many installs sent a
> record per app version per day) are not removed. Otherwise records already on our server are deleted automatically 400 days after the last
> daily record arrives. Legal basis (for the EEA, UK and Switzerland): your consent, given with Allow and withdrawn by switching the
> setting off. Elsewhere: our interest in keeping the app working [owner/counsel to confirm wording]. Our hosting provider's request
> logs may contain your IP address for a short time [NOT VERIFIED: retention; fill in before publishing].

Also change the Retention table: add "Daily app record 400 days, feedback answers 540 days".
