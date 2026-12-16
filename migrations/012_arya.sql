CREATE TABLE IF NOT EXISTS arya_events (
  event_key         TEXT PRIMARY KEY,      -- smmc event id/key
  external_event_id TEXT NOT NULL UNIQUE,
  msr_event_id      INTEGER,
  status            TEXT,                  -- last status confirmed by mySailingResults
  last_error        TEXT,
  synced_at         TEXT
);
