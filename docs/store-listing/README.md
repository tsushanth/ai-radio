# Draft Play listing text: Spanish, Portuguese, German (2026-12-15)

**Drafts. Not published.** Machine-written, no native review. Nothing uploads this folder: fastlane reads `Audexa/fastlane/metadata`.

| Locale | Live today | Draft |
|---|---|---|
| es-419 (Latin America) | No listing | New |
| es-ES, pt-BR, de-DE | Literal translation of the English text. Never says the episodes are made in that language every day | Rewritten around the daily episodes and the local shows |
| pt-PT | Same, and does not say that the audio is Brazilian Portuguese | Rewritten, says so |

Titles are the live ones, because the owner kept them on 2026-12-07 ("keep the winners"). es-419 uses the es-ES title. The privacy paragraph is the live text, unchanged.

All five locales have no screenshots of their own, so visitors see the English ones. New screenshots are not part of this draft.

## Before publishing
1. **Wait for the running test.** The listing harness changed the short description in es-ES, pt-BR, pt-PT and de-DE on 2026-12-12 (`audexa-al-short-20261213`) and reads it after 21 days, about 2027-01-02. Changing these locales or adding es-419 before then spoils that read.
2. **Ship what the text promises.** #170 repairs Fútbol Mundial, Entretenimiento and Latinoamérica Hoy. Do not name those shows in the store before it is live. #171 makes a new install start in the phone's language.
3. Ask a native speaker to read each text, if one is available.
4. Publish through the harness, so the change is recorded and can be reverted.

## Checked against the app and server
More than 30 daily shows per language (es 40, pt 33, de 32 listed on 2026-12-15), no sign-in, back-to-back playback (12.14.0 and later), saved and hidden topics, daily reminder, speed, skip, sleep timer, background play. The text has no ratings, user numbers or prices.
