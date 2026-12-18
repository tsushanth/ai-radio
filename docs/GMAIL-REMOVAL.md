# Gmail and Google Calendar removal

**CANCELLED 2026-12-16 (owner): Audexa keeps Gmail, Calendar and the Daily Brief** (as ReadAloud does). Owner, about 19:00 PT:
"if the server hasnt been deployed.. lets keep it for audexa as well". State when cancelled: the server removal (#182, then #190) was
never deployed (ai-radio-backend stayed on v72) and #190 is reverted on main (#192); no Google token was revoked; the Play listing and
Data safety were not changed; the web half of #183 was live for minutes as audexa-web v28 and is reverted (#191, v29); Android 63 (at
100%) has no Gmail, and 12.16.0 (64) brings it back. Do not run anything below. The plan is kept as history.

Linking, reading and the Daily Brief made from them are gone from the Android app, the web app and the server. Nothing below has been
run. Counts are from 2026-12-15 (`linked_accounts`, project `lxtuvvsrtpoqgikbpasm`).

## Order

1. Release the Android version without linking, and deploy the web app.
2. Deploy the server (`ai-radio-backend`). Older apps then get the text in `src/lib/gmail-removed.ts`. From here nothing new is stored.
3. Revoke and delete the stored tokens (below).
4. Google Cloud project `gmail-inbox-cleaner-448722`: **no scope can be removed from the consent screen yet.** `gmail.modify` is still
   needed by TidyMail and by the Gmail Inbox Cleaner browser extension, and TidyMail's server asks for `calendar.readonly`. What changes
   is the verification answer: Audexa and ReadAloud no longer use Gmail, so they leave the list of apps and the demo video.

Server before app also works: older apps show the message. Do not do step 3 before step 2, or released apps write new rows.

## Stored tokens

59 rows, all `provider = 'google'`. 24 have a refresh token (3 of them our own test accounts); these can still be revoked. The other 35
(13 of them Play robots) hold only an access token, which stopped working one hour after it was issued: there is nothing to revoke, so
they are only deleted. `oauth_tokens` is empty.

**A revoke is per person and Google Cloud project, not per app.** TidyMail uses the same project, so revoking the token of someone who
also uses TidyMail disconnects TidyMail. Put those addresses in a file and pass it as `--keep-grant`; their rows are deleted without a
revoke. Get the list by comparing `linked_accounts.user_email` / `oauth_email` with TidyMail's accounts. Delete the file afterwards.

```sql
-- before and after: expect 59 | 24, then 0 | 0 (the counts may have moved until step 2)
select count(*), count(refresh_token) from public.linked_accounts where provider = 'google';
```

```bash
fly ssh console -a ai-radio-backend -C "node dist/scripts/revoke-google-links.js"                                  # dry run, counts only
fly ssh console -a ai-radio-backend -C "node dist/scripts/revoke-google-links.js --keep-grant=/tmp/keep.txt --apply"
```

A row that Google could not answer for stays; run the command again.

**Backup.** Deleting the rows cannot be undone, and there is no reason to: the app cannot use them. Do not export the table, a copy would
hold working tokens in plain text. Supabase's own backups keep the rows until they expire, so the tokens are only fully gone when they are
revoked (the 24) or already dead (the 35) and the last backup from before the deletion has expired.

Briefing audio made from mail stays in the private storage bucket `podcasts` (120 files: 100 from our own tests, 12 from Play robots,
8 from 5 people) until the account is deleted. Deleting it now is a separate decision.

## By hand in Play Console (Audexa)

- Store listing, every language: the texts in `Audexa/fastlane/metadata/android` and `docs/store-listing` no longer mention Gmail, email
  or Calendar. Upload them with the release. Check the screenshots for the "link your email" button and the Daily Brief card.
- Data safety: remove "Emails" and "Calendar events" (collected, processed by the AI service). Keep name and email address (sign-in).
- kreativekoala.llc/privacy is not in this repository: remove its Gmail and Calendar text once the release is at 100%, and say how
  long the tokens and briefing audio of earlier versions are kept.
