-- Upload status of each event's results on ARYA (works for rounds imported from the old Sheets too, which have no submission).
CREATE TABLE arya_results (
  event_id     TEXT PRIMARY KEY,      -- lower(trim(rounds.event_id))
  arya_status  TEXT,                  -- sent / failed / unknown / skipped / pending
  arya_error   TEXT,
  arya_http    INTEGER,
  arya_sent_at TEXT
);
INSERT INTO arya_results (event_id, arya_status, arya_error, arya_http, arya_sent_at)
  SELECT lower(trim(event_id)), arya_status, arya_error, arya_http, arya_sent_at FROM results_submissions
  WHERE arya_status IS NOT NULL AND trim(coalesce(event_id, '')) <> '' AND id IN (SELECT max(id) FROM results_submissions GROUP BY lower(trim(event_id)));
