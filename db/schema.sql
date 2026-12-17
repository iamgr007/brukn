-- BRUKN waitlist: database tables (Neon Postgres).
--
-- You do not normally need to run this: the site creates these tables by itself on the
-- first sign-up. It is here so the structure is written down, and for setting up a
-- database by hand (Neon console > SQL Editor). Safe to run more than once.

-- New sign-ups require both a phone number and a lower-case email. "contact" and
-- "channel" are retained for existing rows; new rows use email as the unique contact key.
CREATE TABLE IF NOT EXISTS waitlist_signups (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  channel         text        NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  contact         text        NOT NULL CHECK (char_length(contact) BETWEEN 5 AND 254),
  phone           text,
  email           text,
  consent_version text        NOT NULL,              -- which wording they agreed to (see waitlist_consent_text)
  consent_at      timestamptz NOT NULL DEFAULT now(),
  utm_source      text,                               -- campaign tags from the link they arrived on
  utm_medium      text,
  utm_campaign    text,
  utm_content     text,
  utm_term        text,
  meta_click      boolean     NOT NULL DEFAULT false, -- arrived through a Facebook or Instagram link
  referrer        text,                               -- the site that sent them (host only)
  landing_path    text,
  event_id        text,                               -- shared with Meta so a sign-up is counted once
  submit_count    integer     NOT NULL DEFAULT 1,     -- how many times this person pressed "Join"
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  sheet_synced_at timestamptz,                        -- set once the Google Sheet has the row
  CONSTRAINT waitlist_signups_contact_key UNIQUE (contact)
);

-- Forward migration for tables created before phone and email were collected together.
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS email text;
UPDATE waitlist_signups SET phone = contact WHERE phone IS NULL AND channel = 'whatsapp';
UPDATE waitlist_signups SET email = contact WHERE email IS NULL AND channel = 'email';

CREATE INDEX IF NOT EXISTS waitlist_signups_unsynced_idx
  ON waitlist_signups (id) WHERE sheet_synced_at IS NULL;

-- Sign-up rate limit: scrambled (salted, one-way) network addresses, kept for one day.
CREATE TABLE IF NOT EXISTS waitlist_rate (
  ip_hash text        NOT NULL,
  bucket  timestamptz NOT NULL,
  hits    integer     NOT NULL DEFAULT 1,
  PRIMARY KEY (ip_hash, bucket)
);

-- The exact words people agreed to, one row per wording. The site adds a row by itself
-- whenever the wording in lib/waitlist/consent.ts changes. This is the proof of consent.
CREATE TABLE IF NOT EXISTS waitlist_consent_text (
  version    text        PRIMARY KEY,
  notice     text        NOT NULL,
  tick_label text        NOT NULL,
  live_from  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------------
-- Handy queries (copy into the Neon SQL Editor)
-- ---------------------------------------------------------------------------------

-- Everyone in order, with the number they were shown:
--   SELECT row_number() OVER (ORDER BY id) AS position, name, phone, email, created_at
--   FROM waitlist_signups ORDER BY id;

-- Sign-ups by source and campaign:
--   SELECT coalesce(utm_source, '(none)') AS source, coalesce(utm_campaign, '(none)') AS campaign, count(*)
--   FROM waitlist_signups GROUP BY 1, 2 ORDER BY 3 DESC;

-- Someone asks to be removed (then delete their row in the Google Sheet too):
--   DELETE FROM waitlist_signups WHERE email = 'person@example.com';

-- Before launch: delete your own test rows so that "You're number N" is true:
--   DELETE FROM waitlist_signups WHERE email LIKE '%@example.com';

-- Bringing an older list across (keeps their order; edit the SELECT to match the old table):
--   INSERT INTO waitlist_signups (name, channel, contact, phone, email, consent_version, created_at)
--   SELECT name, 'email', email, phone, email, 'imported', joined_at
--   FROM old_waitlist WHERE email IS NOT NULL ORDER BY joined_at
--   ON CONFLICT (contact) DO NOTHING;
