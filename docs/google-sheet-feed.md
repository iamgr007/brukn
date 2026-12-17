# Google Sheet copy of the waitlist

The database (Neon) is the record. The Google Sheet is a convenient copy for reading, sorting and sharing with the team.
Every sign-up pushes all rows the sheet has not confirmed yet, so if Google is down the next sign-up catches up by itself.

The sheet holds personal data. Share it with named people only, never "anyone with the link".

## Set-up (about ten minutes)

1. Open the [BRUKN waitlist spreadsheet](https://docs.google.com/spreadsheets/d/1TfmIz4z7Wun1LLmcwo6O5ppX3k1BwbOQTcBEh978tsY/edit?gid=2118524690#gid=2118524690). Open **Extensions > Apps Script** and replace the editor contents with [`GoogleAppsScript.gs`](./GoogleAppsScript.gs). The script is pinned to this spreadsheet and tab ID.
2. In Apps Script open **Project Settings** (gear icon) **> Script properties** and add `WEBHOOK_SECRET` with a long random value (30 or more characters).
3. **Deploy > New deployment**, type **Web app**. Execute as: **Me**. Who has access: **Anyone**. Authorise when asked. Copy the web app URL that ends in `/exec`.
4. On Vercel (Project > Settings > Environment Variables) set `SHEET_WEBHOOK_URL` to that URL and `SHEET_WEBHOOK_SECRET` to the same secret. Redeploy.
5. After any later edit to the script: **Deploy > Manage deployments > edit > Version: New version > Deploy**. The URL stays the same. A deployment keeps running its old version until you do this.

"Anyone" is safe here because the script refuses every request that does not carry the secret.

## Check it by hand

```bash
curl -sS -L "PASTE-THE-EXEC-URL" -H 'content-type: application/json' \
  -d '{"secret":"PASTE-THE-SECRET","rows":[{"id":"0","joined_ist":"2026-12-04 18:00","name":"=1+1","phone":"+919876543210","email":"person@example.com","utm_content":"120210985123450123"}]}'
# expect {"ok":true,"ids":["0"]}
```

(There is no `-X POST` on purpose: Apps Script answers with a redirect that has to be followed with a GET.)

Now look at the new row. The name cell must show the text `=1+1`, not `2`, the phone must show `+919876543210`, not a number, and utm_content must show all 18 digits of `120210985123450123`.
Delete the test row afterwards.

If the tab is empty, the script creates the expected header row. If it has the previous `channel`/`contact` headers, the script migrates those rows into the phone/email columns before syncing. Any other header is rejected rather than overwritten. The site sends at most 50 unsynced rows per request and retries unconfirmed rows after a later sign-up.

## Removing someone

Delete their row in the database first (see `db/schema.sql`), then delete their line in the sheet. The sheet is never read back into the database.
