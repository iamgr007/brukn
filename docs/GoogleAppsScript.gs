// Deploy this as a web app from the target spreadsheet's Apps Script editor.
// Script properties: WEBHOOK_SECRET = the same value as SHEET_WEBHOOK_SECRET on Vercel.

const SPREADSHEET_ID = '1TfmIz4z7Wun1LLmcwo6O5ppX3k1BwbOQTcBEh978tsY';
const SHEET_GID = 2118524690;
const COLUMNS = ['id', 'joined_ist', 'name', 'phone', 'email', 'utm_source', 'utm_medium',
  'utm_campaign', 'utm_content', 'meta_click', 'referrer', 'landing_path'];
const LEGACY_COLUMNS = ['id', 'joined_ist', 'name', 'channel', 'contact', 'utm_source', 'utm_medium',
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
      out = appendRows_(Array.isArray(body.rows) ? body.rows : []);
    }
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function appendRows_(rows) {
  if (rows.length > 50) throw new Error('too many rows');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const sheet = ss.getSheets().find(function (candidate) {
      return candidate.getSheetId() === SHEET_GID;
    });
    if (!sheet) throw new Error('target sheet tab not found');

    const last = sheet.getLastRow();
    if (last === 0) {
      sheet.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
    } else {
      const headers = sheet.getRange(1, 1, 1, COLUMNS.length).getValues()[0];
      if (COLUMNS.every(function (column, index) { return headers[index] === column; })) {
        // Current schema.
      } else if (LEGACY_COLUMNS.every(function (column, index) { return headers[index] === column; })) {
        migrateLegacyRows_(sheet, last);
      } else {
        throw new Error('target sheet headers do not match the waitlist columns');
      }
    }

    const syncedLast = sheet.getLastRow();
    const seen = new Set();
    if (syncedLast > 1) {
      sheet.getRange(2, 1, syncedLast - 1, 1).getValues().forEach(function (row) {
        seen.add(String(row[0]));
      });
    }

    const ids = [];
    rows.forEach(function (row) {
      if (!row || !/^\d{1,18}$/.test(String(row.id))) throw new Error('invalid row id');
      const id = String(row.id);
      if (!seen.has(id)) {
        sheet.appendRow(COLUMNS.map(function (column) {
          return cell_(row[column], column);
        }));
        seen.add(id);
      }
      ids.push(id);
    });
    return { ok: true, ids: ids };
  } finally {
    lock.releaseLock();
  }
}

function migrateLegacyRows_(sheet, last) {
  const rows = last > 1 ? sheet.getRange(2, 1, last - 1, LEGACY_COLUMNS.length).getValues() : [];
  const migrated = rows.map(function (row) {
    const channel = String(row[3]);
    if (channel !== 'whatsapp' && channel !== 'email') throw new Error('legacy row has an unknown channel');
    const contact = row[4];
    const next = [
      row[0], row[1], row[2],
      channel === 'whatsapp' ? contact : '',
      channel === 'email' ? contact : '',
      row[5], row[6], row[7], row[8], row[9], row[10], row[11],
    ];
    return next.map(function (value, index) {
      return cell_(value, COLUMNS[index]);
    });
  });
  sheet.getRange(1, 1, migrated.length + 1, COLUMNS.length).setValues([COLUMNS].concat(migrated));
}

function cell_(value, column) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'yes' : '';
  const text = String(value);
  if (column === 'id') return "'" + text;
  if (column === 'joined_ist') return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return text === '' ? '' : "'" + text;
}
