-- Season fixture batches: generated as draft, then confirmed (which sends the season to ARYA).
CREATE TABLE IF NOT EXISTS fixture_batches (
  season       TEXT PRIMARY KEY,
  status       TEXT NOT NULL DEFAULT 'draft',   -- draft | confirmed
  events       INTEGER,
  created_at   TEXT,
  created_by   TEXT,
  confirmed_at TEXT,
  confirmed_by TEXT
);
