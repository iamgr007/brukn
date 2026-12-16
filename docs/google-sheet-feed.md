# Google Sheet copy of the waitlist

The database (Neon) is the record. The Google Sheet is a convenient copy for reading, sorting and sharing with the team.
Every sign-up pushes all rows the sheet has not confirmed yet, so if Google is down the next sign-up catches up by itself.

The sheet holds personal data. Share it with named people only, never "anyone with the link".

## Set-up (about ten minutes)

1. Create a Google Sheet. Open **Extensions > Apps Script** and replace the editor contents with the script below.
2. In Apps Script open **Project Settings** (gear icon) **> Script properties** and add `WEBHOOK_SECRET` with a long random value (30 or more characters).
3. **Deploy > New deployment**, type **Web app**. Execute as: **Me**. Who has access: **Anyone**. Authorise when asked. Copy the web app URL that ends in `/exec`.
4. On Vercel (Project > Settings > Environment Variables) set `SHEET_WEBHOOK_URL` to that URL and `SHEET_WEBHOOK_SECRET` to the same secret. Redeploy.
5. After any later edit to the script: **Deploy > Manage deployments > edit > Version: New version > Deploy**. The URL stays the same. A deployment keeps running its old version until you do this.

"Anyone" is safe here because the script refuses every request that does not carry the secret.

## Check it by hand

```bash
curl -sS -L "PASTE-THE-EXEC-URL" -H 'content-type: application/json' \
  -d '{"secret":"PASTE-THE-SECRET","rows":[{"id":"0","joined_ist":"2026-12-04 18:00","name":"=1+1","channel":"whatsapp","contact":"+919876543210","utm_content":"120210985123450123"}]}'
# expect {"ok":true,"ids":["0"]}
```

(There is no `-X POST` on purpose: Apps Script answers with a redirect that has to be followed with a GET.)

Now look at the new row. The name cell must show the text `=1+1`, not `2`, the contact must show `+919876543210`, not a number, and utm_content must show all 18 digits of `120210985123450123`.
Delete the test row afterwards.

## The script (`Code.gs`)

```js
// Google Apps Script, created from the waitlist spreadsheet (Extensions > Apps Script).
// Project Settings > Script properties: WEBHOOK_SECRET = the same value as SHEET_WEBHOOK_SECRET on Vercel.
// Optional script property SHEET_ID if the script is not bound to the spreadsheet.

const SHEET_NAME = 'Waitlist';
const COLUMNS = ['id', 'joined_ist', 'name', 'channel', 'contact', 'utm_source', 'utm_medium',
  'utm_campaign', 'utm_content', 'meta_click', 'referrer', 'landing_path'];

function doPost(e) {
  let out;
  try {
    const body = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty('WEBHOOK_SECRET');
    if (!secret || body.secret !== secret) {
      out = { ok: false, error: 'forbidden' };
    } else {
      out = appendRows_(Array.isArray(body.rows) ? body.rows : [], props.getProperty('SHEET_ID'));
    }
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function appendRows_(rows, sheetId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); // throws if another run still holds the lock after 20 s
  try {
    const ss = sheetId ? SpreadsheetApp.openById(sheetId) : SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
    if (sheet.getLastRow() === 0) sheet.appendRow(COLUMNS);
    const last = sheet.getLastRow();
    const seen = {};
    if (last > 1) {
      sheet.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) {
        seen[String(r[0])] = true;
      });
    }
    const ids = [];
    rows.forEach(function (row) {
      const id = String(row.id);
      if (!seen[id]) {
        sheet.appendRow(COLUMNS.map(function (k) {
          return cell_(row[k], k);
        }));
        seen[id] = true;
      }
      ids.push(id); // confirmed: either just written or already in the sheet
    });
    return { ok: true, ids: ids };
  } finally {
    lock.releaseLock();
  }
}

// appendRow guesses types: "=..." becomes a formula, "+91..." a number, an 18-digit Meta ad ID a rounded
// number (1.20211E+17), "2026-12" a date. A leading apostrophe makes Sheets keep the value exactly as text.
// Only the row number and the sign-up time are left for Sheets to read as a number and a date.
function cell_(v, k) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'yes' : '';
  const s = String(v);
  if (k === 'id' || k === 'joined_ist') return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return s === '' ? '' : "'" + s;
}
```

## Removing someone

Delete their row in the database first (see `db/schema.sql`), then delete their line in the sheet. The sheet is never read back into the database.
