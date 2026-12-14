-- Settings replace Apps Script PropertiesService values that are not secrets.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Which gateway actions Express owns. Anything not listed (or enabled = 0) is forwarded to Apps Script.
-- Flipping enabled back to 0 is the rollback for a function.
CREATE TABLE routes (
  action     TEXT PRIMARY KEY,
  enabled    INTEGER NOT NULL DEFAULT 1,
  phase      INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every gateway call: who, what, where it was answered, how long it took.
CREATE TABLE gateway_log (
  id          INTEGER PRIMARY KEY,
  at          TEXT NOT NULL DEFAULT (datetime('now')),
  action      TEXT,
  user_email  TEXT,
  handled_by  TEXT NOT NULL,          -- 'express' | 'apps-script'
  status      INTEGER,
  ms          INTEGER,
  error       TEXT
);
CREATE INDEX gateway_log_at ON gateway_log (at);
