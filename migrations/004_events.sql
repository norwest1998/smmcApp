-- calendar/Event Data
CREATE TABLE events (
  "hex_key" TEXT PRIMARY KEY,
  "month" TEXT,
  "date" TEXT,
  "start" TEXT,
  "finish" TEXT,
  "emblem" TEXT,
  "class" TEXT,
  "regatta_type" TEXT,
  "event_type" TEXT,
  "regional_conflicts" TEXT,
  "season" TEXT,
  "round_no" TEXT,
  "calendar_synced" TEXT,
  "event" TEXT,
  "results" TEXT,
  "rescheduled_date" TEXT,
  "conf_reg_id" TEXT,
  "event_name" TEXT,
  "series_id" TEXT
);
CREATE INDEX events_date ON events (date);
CREATE INDEX events_series_id ON events (series_id);

-- calendar/Regional Events
CREATE TABLE regional_events (
  _id INTEGER PRIMARY KEY,
  "date" TEXT,
  "name" TEXT,
  "class" TEXT,
  "state" TEXT,
  "url" TEXT
);
CREATE INDEX regional_events_date ON regional_events (date);

INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('calendar', 'Event Data', 'HexKey', 'events', 'hex_key', 1, 1),
  ('calendar', 'Event Data', 'Month', 'events', 'month', 2, 0),
  ('calendar', 'Event Data', 'Date', 'events', 'date', 3, 0),
  ('calendar', 'Event Data', 'Start', 'events', 'start', 4, 0),
  ('calendar', 'Event Data', 'Finish', 'events', 'finish', 5, 0),
  ('calendar', 'Event Data', 'Emblem', 'events', 'emblem', 6, 0),
  ('calendar', 'Event Data', 'Class', 'events', 'class', 7, 0),
  ('calendar', 'Event Data', 'Regatta Type', 'events', 'regatta_type', 8, 0),
  ('calendar', 'Event Data', 'Event Type', 'events', 'event_type', 9, 0),
  ('calendar', 'Event Data', 'Regional Conflicts', 'events', 'regional_conflicts', 10, 0),
  ('calendar', 'Event Data', 'Season', 'events', 'season', 11, 0),
  ('calendar', 'Event Data', 'Round no', 'events', 'round_no', 12, 0),
  ('calendar', 'Event Data', 'Calendar Synced', 'events', 'calendar_synced', 13, 0),
  ('calendar', 'Event Data', 'Event', 'events', 'event', 14, 0),
  ('calendar', 'Event Data', 'Results', 'events', 'results', 15, 0),
  ('calendar', 'Event Data', 'Rescheduled Date', 'events', 'rescheduled_date', 16, 0),
  ('calendar', 'Event Data', 'confRegID', 'events', 'conf_reg_id', 17, 0),
  ('calendar', 'Event Data', 'EventName', 'events', 'event_name', 18, 0),
  ('calendar', 'Event Data', 'SeriesID', 'events', 'series_id', 19, 0),
  ('calendar', 'Regional Events', 'Date', 'regional_events', 'date', 1, 0),
  ('calendar', 'Regional Events', 'Name', 'regional_events', 'name', 2, 0),
  ('calendar', 'Regional Events', 'Class', 'regional_events', 'class', 3, 0),
  ('calendar', 'Regional Events', 'State', 'regional_events', 'state', 4, 0),
  ('calendar', 'Regional Events', 'URL', 'regional_events', 'url', 5, 0);
