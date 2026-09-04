-- thesantapicker.com — initial schema
--
-- Apply by pasting into the D1 console (Cloudflare dashboard > Storage & Databases
-- > D1 > santapicker > Console). Migrations are numbered and additive; never edit
-- a file that has already been applied, add the next one instead.

-- An exchange. `organizer_token` is the only credential in the system: whoever
-- holds it manages the event. There are no accounts.
CREATE TABLE IF NOT EXISTS events (
  id               TEXT PRIMARY KEY,
  organizer_token  TEXT NOT NULL UNIQUE,
  group_name       TEXT,
  budget           TEXT,
  currency         TEXT NOT NULL DEFAULT 'USD',
  exchange_date    TEXT,          -- ISO 8601 date, no time component
  reveal_at        INTEGER,       -- epoch seconds; NULL means reveal immediately
  organizer_email  TEXT,          -- optional, only for lost-link recovery
  note             TEXT,
  created_at       INTEGER NOT NULL,
  -- Every event self-destructs. Set to created_at + 90 days and enforced by a
  -- nightly cron; this is a privacy guarantee, not just housekeeping.
  expires_at       INTEGER NOT NULL
);

-- One row per person. The draw result lives here rather than in a separate
-- table: assignments are strictly 1:1 with participants, so a redraw is one
-- UPDATE per row.
--
-- It points at a *position*, never at the receiver's row id or token. Positions
-- are not secret, so a query that accidentally selects this column cannot leak
-- a reveal link and let a gifter open their giftee's page.
CREATE TABLE IF NOT EXISTS participants (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id           TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  position           INTEGER NOT NULL,  -- order added; the index the draw engine uses
  name               TEXT NOT NULL,
  email              TEXT,
  token              TEXT NOT NULL UNIQUE,
  receiver_position  INTEGER,
  wishlist           TEXT,
  opened_at          INTEGER,           -- first time the reveal link was loaded
  revealed_at        INTEGER,           -- first time the match was actually shown
  UNIQUE (event_id, position)
);

-- Pairs that must never be matched, in either direction.
CREATE TABLE IF NOT EXISTS exclusions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id      TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  a_position    INTEGER NOT NULL,
  b_position    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_participants_event ON participants(event_id);
CREATE INDEX IF NOT EXISTS idx_exclusions_event   ON exclusions(event_id);
-- Drives the nightly purge; without it the cron scans every event.
CREATE INDEX IF NOT EXISTS idx_events_expires     ON events(expires_at);
