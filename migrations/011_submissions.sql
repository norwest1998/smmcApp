-- Race result submissions from the capture pages: the JSON is kept here instead of a file upload.
CREATE TABLE results_submissions (
  id           INTEGER PRIMARY KEY,
  event_id     TEXT,
  submitted_by TEXT,
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  payload      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending',   -- pending / processed / error
  error        TEXT,
  processed_at TEXT,
  round_id     INTEGER
);
CREATE INDEX results_submissions_status ON results_submissions (status, submitted_at);
