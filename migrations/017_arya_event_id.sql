-- The ARYA (mySailingResults) event id is kept on the event itself, filled when the event is sent to ARYA.
ALTER TABLE events ADD COLUMN "arya_event_id" TEXT;
UPDATE events SET arya_event_id = (SELECT CAST(a.msr_event_id AS TEXT) FROM arya_events a WHERE a.event_key = trim(events.hex_key) AND a.msr_event_id IS NOT NULL);
INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('calendar', 'Event Data', 'ARYA_Event_ID', 'events', 'arya_event_id', 20, 0);
