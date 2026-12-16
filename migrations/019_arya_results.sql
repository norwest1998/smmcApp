-- ARYA results upload outcome per submission: pending / sent / failed / unknown (timeout, check ARYA before resending) / skipped (reason in arya_error).
ALTER TABLE results_submissions ADD COLUMN arya_status TEXT;
ALTER TABLE results_submissions ADD COLUMN arya_error TEXT;
ALTER TABLE results_submissions ADD COLUMN arya_http INTEGER;
ALTER TABLE results_submissions ADD COLUMN arya_sent_at TEXT;
