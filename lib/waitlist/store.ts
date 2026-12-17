// Where waitlist sign-ups are kept: a Neon Postgres database.
//
// - One row per email address. Submitting again never creates a second place in the queue.
// - "You're number N" is a real count: the people who signed up before you,
//   plus one. Nothing is ever added to it. (Bringing an older list across?
//   Import those rows into this table: see README.)
// - The tables create themselves on first use. db/schema.sql has the same
//   statements for running by hand.
// - Without DATABASE_URL: in local development a temporary in-memory list is
//   used so the form can be tried out. In production the request fails loudly.
//   A sign-up is never reported as saved unless it was.

import "server-only";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { CONSENT_LABEL, CONSENT_NOTICE, CONSENT_VERSION } from "@/lib/waitlist/consent";

export type Signup = {
  name: string;
  phone: string; // +91XXXXXXXXXX
  email: string; // lower-cased
  consentVersion: string;
  eventId: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  metaClick: boolean; // arrived through a Facebook or Instagram link
  referrer: string | null; // host only
  landingPath: string | null;
};

export type SaveResult = {
  /** True when this request created the row; false when the person was already on the list. */
  created: boolean;
  position: number;
  /** The event id stored with the row (the original one when the person was already on the list). */
  eventId: string;
};

export type SheetRow = {
  id: string;
  joined_ist: string;
  name: string;
  phone: string | null;
  email: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  meta_click: boolean;
  referrer: string | null;
  landing_path: string | null;
};

export class WaitlistUnavailableError extends Error {}

type Sql = NeonQueryFunction<false, false>;

let cachedSql: Sql | null = null;
let tablesReady: Promise<void> | null = null;

/** "neon" in real use, "memory" in local development without a database, "none" when misconfigured. */
export function storeMode(): "neon" | "memory" | "none" {
  if (process.env.DATABASE_URL) return "neon";
  return process.env.NODE_ENV === "production" ? "none" : "memory";
}

function db(): Sql {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new WaitlistUnavailableError("DATABASE_URL is not set");
  // A mis-pasted value (Neon's "psql '...'" copy format, or quotes round it) would make the driver
  // throw an error that contains the whole string, password included, and that would reach the logs.
  if (!/^postgres(ql)?:\/\/\S+$/.test(url)) throw new WaitlistUnavailableError("DATABASE_URL is not a postgresql:// connection string");
  return (cachedSql ??= neon(url));
}

/** Creates the tables if they are missing and records the current consent wording. Once per server instance. */
function ensureTables(sql: Sql): Promise<void> {
  tablesReady ??= sql
    .transaction([
      // Two server instances starting at the same moment on an empty database would otherwise race
      // on CREATE ... IF NOT EXISTS, and one request would fail.
      sql`SELECT pg_advisory_xact_lock(7421000)`,
      sql`
        CREATE TABLE IF NOT EXISTS waitlist_signups (
          id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          name            text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
          channel         text        NOT NULL CHECK (channel IN ('whatsapp', 'email')),
          contact         text        NOT NULL CHECK (char_length(contact) BETWEEN 5 AND 254),
          phone           text,
          email           text,
          consent_version text        NOT NULL,
          consent_at      timestamptz NOT NULL DEFAULT now(),
          utm_source      text,
          utm_medium      text,
          utm_campaign    text,
          utm_content     text,
          utm_term        text,
          meta_click      boolean     NOT NULL DEFAULT false,
          referrer        text,
          landing_path    text,
          event_id        text,
          submit_count    integer     NOT NULL DEFAULT 1,
          created_at      timestamptz NOT NULL DEFAULT now(),
          last_seen_at    timestamptz NOT NULL DEFAULT now(),
          sheet_synced_at timestamptz,
          CONSTRAINT waitlist_signups_contact_key UNIQUE (contact)
        )`,
      sql`ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS phone text`,
      sql`ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS email text`,
      sql`UPDATE waitlist_signups SET phone = contact WHERE phone IS NULL AND channel = 'whatsapp'`,
      sql`UPDATE waitlist_signups SET email = contact WHERE email IS NULL AND channel = 'email'`,
      sql`
        CREATE INDEX IF NOT EXISTS waitlist_signups_unsynced_idx
          ON waitlist_signups (id) WHERE sheet_synced_at IS NULL`,
      sql`
        CREATE TABLE IF NOT EXISTS waitlist_rate (
          ip_hash text        NOT NULL,
          bucket  timestamptz NOT NULL,
          hits    integer     NOT NULL DEFAULT 1,
          PRIMARY KEY (ip_hash, bucket)
        )`,
      sql`
        CREATE TABLE IF NOT EXISTS waitlist_consent_text (
          version    text        PRIMARY KEY,
          notice     text        NOT NULL,
          tick_label text        NOT NULL,
          live_from  timestamptz NOT NULL DEFAULT now()
        )`,
      sql`
        INSERT INTO waitlist_consent_text (version, notice, tick_label)
        VALUES (${CONSENT_VERSION}, ${CONSENT_NOTICE}, ${CONSENT_LABEL})
        ON CONFLICT (version) DO NOTHING`,
    ])
    .then(
      () => undefined,
      (err: unknown) => {
        tablesReady = null; // try again on the next request
        throw err;
      },
    );
  return tablesReady;
}

// --- Local development stand-in (never used in production) -----------------------------
const dev = {
  rows: [] as { email: string; eventId: string }[],
  hits: new Map<string, number>(),
  warned: false,
};

function warnDev() {
  if (dev.warned) return;
  dev.warned = true;
  console.warn("[waitlist] DATABASE_URL is not set: using a temporary in-memory list (local development only).");
}

function requireStore(): "neon" | "memory" {
  const mode = storeMode();
  if (mode === "none") throw new WaitlistUnavailableError("DATABASE_URL is not set");
  if (mode === "memory") warnDev();
  return mode;
}

// --- Rate limit ---------------------------------------------------------------------
/**
 * Counts one submission for this (already hashed) network address in the current hour and returns the total.
 * The same statement deletes every count older than a day, so the privacy page's "kept for one day" holds
 * on every request (the table is a handful of rows, so this costs nothing).
 */
export async function countHit(ipKey: string): Promise<number> {
  if (requireStore() === "memory") {
    const key = `${ipKey}|${new Date().toISOString().slice(0, 13)}`;
    const hits = (dev.hits.get(key) ?? 0) + 1;
    dev.hits.set(key, hits);
    return hits;
  }
  const sql = db();
  await ensureTables(sql);
  const rows = (await sql`
    WITH expired AS (DELETE FROM waitlist_rate WHERE bucket < now() - interval '1 day')
    INSERT INTO waitlist_rate (ip_hash, bucket)
    VALUES (${ipKey}, date_trunc('hour', now()))
    ON CONFLICT (ip_hash, bucket) DO UPDATE SET hits = waitlist_rate.hits + 1
    RETURNING hits`) as { hits: number }[];
  return Number(rows[0]?.hits ?? 1);
}

// --- Consent wording ------------------------------------------------------------------
/**
 * True when this consent wording was shown by the site at some point. Every version is kept in
 * waitlist_consent_text, so someone who opened the page just before a wording change still counts.
 */
export async function consentVersionKnown(version: string): Promise<boolean> {
  if (version === CONSENT_VERSION) return true;
  if (requireStore() === "memory") return false;
  const sql = db();
  await ensureTables(sql);
  const rows = (await sql`SELECT 1 AS known FROM waitlist_consent_text WHERE version = ${version} LIMIT 1`) as unknown[];
  return rows.length > 0;
}

// --- Sign-ups -----------------------------------------------------------------------
export async function saveSignup(s: Signup): Promise<SaveResult> {
  if (requireStore() === "memory") {
    let index = dev.rows.findIndex((r) => r.email === s.email);
    const created = index === -1;
    if (created) {
      dev.rows.push({ email: s.email, eventId: s.eventId });
      index = dev.rows.length - 1;
    }
    return { created, position: index + 1, eventId: dev.rows[index].eventId };
  }

  const sql = db();
  await ensureTables(sql);
  // One round trip, one transaction.
  // - Email is the unique contact key: a second submission updates the existing row.
  // - The position is a count of the rows ahead (ids have gaps, so the id itself is never shown).
  //   The outer SELECT cannot see the row being inserted, so "count + 1" is right for new and
  //   returning people alike.
  // - The advisory lock makes sign-ups queue for an instant, so two people who join at the same
  //   moment cannot both be told the same number. Do not set an isolation level: this relies on
  //   the default (READ COMMITTED), where the second statement sees everything committed before
  //   the lock was granted.
  const results = (await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(7421001)`,
    sql`
      WITH up AS (
        INSERT INTO waitlist_signups (name, channel, contact, phone, email, consent_version,
                                      utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                                      meta_click, referrer, landing_path, event_id)
        VALUES (${s.name}, 'email', ${s.email}, ${s.phone}, ${s.email}, ${s.consentVersion},
                ${s.utmSource}, ${s.utmMedium}, ${s.utmCampaign}, ${s.utmContent}, ${s.utmTerm},
                ${s.metaClick}, ${s.referrer}, ${s.landingPath}, ${s.eventId})
        ON CONFLICT (contact) DO UPDATE
          SET submit_count = waitlist_signups.submit_count + 1, last_seen_at = now()
        RETURNING id, submit_count, event_id
      )
      SELECT (up.submit_count = 1) AS created, up.event_id AS event_id,
             (SELECT count(*) FROM waitlist_signups w WHERE w.id < up.id)::int + 1 AS position
      FROM up`,
  ])) as unknown as [unknown, { created: boolean; event_id: string | null; position: number }[]];
  const row = results[1]?.[0];
  if (!row) throw new Error("waitlist insert returned no row");
  const position = Number(row.position);
  if (!Number.isInteger(position) || position < 1) throw new Error("waitlist position is not a number");
  return { created: row.created === true, position, eventId: row.event_id || s.eventId };
}

// --- Google Sheet feed helpers ---------------------------------------------------------
/** Rows the Google Sheet has not confirmed yet (oldest first). */
export async function unsyncedForSheet(limit = 50): Promise<SheetRow[]> {
  if (storeMode() !== "neon") return [];
  // Ordered by "waitlist_signups.id" on purpose. A bare "ORDER BY id" would mean the text column
  // made by "id::text AS id", and as text 10 sorts before 2: the oldest rows would not go first.
  return (await db()`
    SELECT id::text AS id,
           to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS joined_ist,
           name, phone, email,
           utm_source, utm_medium, utm_campaign, utm_content, meta_click, referrer, landing_path
    FROM waitlist_signups
    WHERE sheet_synced_at IS NULL
    ORDER BY waitlist_signups.id
    LIMIT ${limit}`) as SheetRow[];
}

export async function markSheetSynced(ids: string[]): Promise<void> {
  const clean = ids.filter((x) => /^\d{1,18}$/.test(x));
  if (!clean.length || storeMode() !== "neon") return;
  await db()`
    UPDATE waitlist_signups SET sheet_synced_at = now()
    WHERE id = ANY(string_to_array(${clean.join(",")}, ',')::bigint[])`;
}
