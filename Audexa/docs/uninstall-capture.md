# Install lifecycle record + "is something not working?" question (Android, OFF by default)

Android sends an app no signal when it is uninstalled and gives it no chance to show a screen or make a request at that moment
(`ACTION_PACKAGE_REMOVED`: "The package that is being removed does not receive this Intent."). An uninstall therefore cannot be
captured directly. This feature does the closest things that work. Design and server: `~/Documents/reports/uninstall-capture-1211/`
(`design.md`, `sql/001_app_lifecycle.sql`, `edge-function/lifecycle/`). Same pattern as ReadAloud (ListenAI#202).

1. **Daily heartbeat** (`app/.../lifecycle/`): once per UTC day by WorkManager (network required, battery not low, never while audio is
   active, silent on failure, 6/12/24 h back-off). "Probably uninstalled" is inferred on the server from missing heartbeats.
2. **One question at a real failure point**: the live radio cannot be reached or stops (`radio_unreachable`), an episode fails to play
   (`playback_error`), an episode fails to load (`episode_load_failed`), and the first open after 14+ days away (`return_after_inactivity`).
   One question with 4 answers and an optional note.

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

- an https endpoint and an app key are compiled in (`-PlifecycleBaseUrl`, `-PlifecycleAppKey`; **empty in git**, so the default build cannot send)
- the build flag is on (`-PlifecycleDefault=true`; false in git)
- the Profile "Share anonymous usage statistics" switch is on (the app's existing analytics choice; it is opt-OUT today, default on)
- the person tapped Allow on a one-time notice that names this record (`lifecycle_notice_body`). Declining leaves the stats switch alone,
  sends nothing and does not ask again. Back or a tap outside only closes it for this session.

Turning the Profile switch off stops the work, deletes the on-phone record (id, counters, prompt history, any unsent answer) and
resets the notice, so switching it on again asks again. In the default build `LifecycleReporter.init` returns before touching files,
preferences or WorkManager (pinned by `LifecycleOffByDefaultTest`).

Prompt limits: never while audio plays or buffers (a waiting failure prompt waits 8 s so Retry can be pressed and is dropped when audio
starts), never during splash or paywall, 1 per session, 3 days apart, 14 days snooze after "Not now", "Don't ask again" is permanent,
at most 2 shows per failure trigger and 1 for the return prompt over the life of the install.

## Test build (not for release)

```
./gradlew :app:assembleDebug -PlifecycleDefault=true \
  -PlifecycleBaseUrl=https://shufmkocfnjnlwshqrue.supabase.co/functions/v1/lifecycle -PlifecycleAppKey=<key>
./gradlew :app:testDebugUnitTest --tests '*LifecycleOnPathTest' -PlifecycleDefault=true -PlifecycleBaseUrl=https://example.invalid/f -PlifecycleAppKey=testkey12345
```

The server must have an `audexa` row in `app_lifecycle.apps` first (not done; registration happens when the flag is turned on).

## Before the flag is turned on

1. Register `audexa` (own key) in `app_lifecycle.apps`. Put the endpoint and key into the release build (Gradle properties).
2. Play Data safety form and privacy text below must be live and match.
3. Native read of the 17 new strings in 29 languages (machine-written).
4. Test on the phone: notice, heartbeat row appears, failure prompt, off switch deletes the record.
5. Decide how it is switched on for installed users: this PR has no remote switch (Audexa has no config endpoint), so turning it on
   means shipping a build that has the endpoint, key and flag.

## Play Data safety: additions (draft; flag OFF, nothing sent today)

Add on top of whatever the form already says for first-party analytics (see ai-radio#43 `docs/PLAY-DATA-SAFETY-ANSWERS.md`). Play's field
names change and the form could not be opened from here, so check the placement in Play Console.

| What we send | Play type (best match) | Collected | Shared | Optional | Purposes |
|---|---|---|---|---|---|
| Random install ID, sent daily and with a question answer | Device or other IDs | Yes | No (Supabase is our processor) | Yes: only after Allow, off with the Profile switch | Analytics, App functionality |
| Last screen, number of app opens | App activity: App interactions | Yes | No | Yes | Analytics |
| Last error code (fixed list) | App info and performance: Diagnostics | Yes | No | Yes | Analytics, App functionality |
| App version, phone model, Android version, country and language from phone settings | App info and performance: Diagnostics (model and OS are not their own type) | Yes | No | Yes | Analytics |
| Chosen answer | App activity: Other actions | Yes, only if answered | No | Yes | App functionality, Analytics |
| Optional typed note | App activity: Other user-generated content | Yes, only if typed and sent | No | Yes | App functionality |
| Country | Not Location: it is the phone's region setting | n/a | n/a | n/a | n/a |

Form answers: encrypted in transit **Yes** (https only; cleartext is off in the manifest). Deletion: **do not tick a deletion path for
this record**: the record is not tied to the account, there is no delete-by-install-id path yet, and we can only say records expire
(installs 400 days after the last heartbeat, answers 540 days). Not used for advertising, not sold. Consistency: the in-app notice, the
privacy text and `HeartbeatPayload.KEYS` must list the same fields.

## Privacy text (draft, add to the Audexa section once it exists; publish only with the flag)

The live policy at kreativekoala.llc/privacy has no Audexa section today (ai-radio#43 drafts one), so this is written as an item for it,
next to "Anonymous usage statistics":

> **Daily app record and feedback question (optional, off until you allow it).** If you tap Allow on the notice, and Share anonymous
> usage statistics in Profile is on, the app sends a short record once a day to a database we run on Supabase: a random install ID made
> on your phone (not your name, account, advertising ID or device ID), the app version, your phone model and Android version, the
> country and language from your phone's settings (not your location), the day the app was first installed, how many times you have
> opened it, and the last screen you used and the last error code (fixed names, never content). We use it to see whether the app works,
> which problems affect people (for example radio that does not play) and when an install stops sending its record, which suggests the
> app was removed or is no longer used. We cannot see an uninstall itself or the reason. It contains nothing you listen to, search for
> or type, and we do not share it. After a failure, or when you open the app after two weeks or more, the app may ask one short
> question with answer choices and an optional note; nothing is sent unless you tap Send, and the answer is stored with the same random
> ID, the app version, Android version, language and the last screen and error, for 540 days. Please do not put personal details in the
> note. You can choose Not now or Don't ask again. Turning off Share anonymous usage statistics stops all of this and deletes the ID and
> counters from your phone. Records already on our server are deleted automatically 400 days after the last daily record arrives. We
> cannot yet look up or delete one record on request, because the app does not show you the ID. Our hosting provider's request logs may
> contain your IP address for a short time [NOT VERIFIED: retention; fill in before publishing].

Also change the Retention table: add "Daily app record 400 days, feedback answers 540 days".
