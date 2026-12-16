-- results/GuestRegistrations
CREATE TABLE guest_registrations (
  "hex_key" TEXT PRIMARY KEY,
  "event_id" TEXT,
  "event_title" TEXT,
  "event_date" TEXT,
  "race_class" TEXT,
  "model" TEXT,
  "hull_colour" TEXT,
  "sail_no" TEXT,
  "competitor_name" TEXT,
  "home_club" TEXT,
  "contact_email" TEXT,
  "registered_at" TEXT,
  "status" TEXT
);
CREATE INDEX guest_registrations_event_id ON guest_registrations (event_id);

-- racing/Matches
CREATE TABLE matches (
  "match_id" TEXT PRIMARY KEY,
  "series_id" TEXT,
  "season" TEXT,
  "stage" TEXT,
  "round" INTEGER,
  "match_no" INTEGER,
  "member_a" TEXT,
  "member_b" TEXT,
  "winner" TEXT,
  "status" TEXT,
  "points_a" REAL,
  "points_b" REAL
);
CREATE INDEX matches_series_id_season ON matches (series_id, season);

-- calendar/CaptureDrafts
CREATE TABLE capture_drafts (
  "hex_key" TEXT PRIMARY KEY,
  "rev" INTEGER,
  "state" TEXT,
  "view" TEXT,
  "locked_by" TEXT,
  "lock_expires" INTEGER,
  "updated" INTEGER,
  "updated_by" TEXT,
  "status" TEXT
);

-- RaceResultsArchive (one flat row per boat per race) split into rounds, races, results, series_scores.
CREATE TABLE rounds (
  id             INTEGER PRIMARY KEY,
  event_id       TEXT NOT NULL UNIQUE,
  series_id      TEXT,
  season         TEXT,
  round_no       INTEGER,
  regatta_name   TEXT,
  regatta_type   TEXT,
  class          TEXT,
  race_date      TEXT,
  processed_date TEXT,
  race_entries   INTEGER,
  fleet_size     INTEGER,
  validated      INTEGER,
  notes          TEXT
);
CREATE INDEX rounds_series_season ON rounds (series_id, season);

CREATE TABLE races (
  id       INTEGER PRIMARY KEY,
  round_id INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
  race_no  INTEGER NOT NULL,
  UNIQUE (round_id, race_no)
);

CREATE TABLE results (
  id             INTEGER PRIMARY KEY,
  race_id        INTEGER NOT NULL REFERENCES races (id) ON DELETE CASCADE,
  boat_id        TEXT,
  sail_no        TEXT,
  member_name    TEXT,
  position       INTEGER,
  status         TEXT,              -- DNS / DNF / DSQ
  points         REAL,
  discard_points REAL,
  UNIQUE (race_id, boat_id)
);

CREATE TABLE series_scores (
  id                 INTEGER PRIMARY KEY,
  round_id           INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
  boat_id            TEXT,
  sail_no            TEXT,
  member_name        TEXT,
  total_points       REAL,
  total_discard      REAL,
  cumulative_points  REAL,
  placing_delta      INTEGER,
  avg_placing        REAL,
  std_dev_placing    REAL,
  consistency_index  REAL,
  best_finish        INTEGER,
  worst_finish       INTEGER,
  discard_dependency REAL,
  percentile_finish  REAL,
  top3_count         INTEGER,
  UNIQUE (round_id, boat_id)
);

INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('results', 'GuestRegistrations', 'HexKey', 'guest_registrations', 'hex_key', 1, 1),
  ('results', 'GuestRegistrations', 'EventID', 'guest_registrations', 'event_id', 2, 0),
  ('results', 'GuestRegistrations', 'EventTitle', 'guest_registrations', 'event_title', 3, 0),
  ('results', 'GuestRegistrations', 'EventDate', 'guest_registrations', 'event_date', 4, 0),
  ('results', 'GuestRegistrations', 'RaceClass', 'guest_registrations', 'race_class', 5, 0),
  ('results', 'GuestRegistrations', 'Model', 'guest_registrations', 'model', 6, 0),
  ('results', 'GuestRegistrations', 'HullColour', 'guest_registrations', 'hull_colour', 7, 0),
  ('results', 'GuestRegistrations', 'SailNo', 'guest_registrations', 'sail_no', 8, 0),
  ('results', 'GuestRegistrations', 'CompetitorName', 'guest_registrations', 'competitor_name', 9, 0),
  ('results', 'GuestRegistrations', 'HomeClub', 'guest_registrations', 'home_club', 10, 0),
  ('results', 'GuestRegistrations', 'ContactEmail', 'guest_registrations', 'contact_email', 11, 0),
  ('results', 'GuestRegistrations', 'RegisteredAt', 'guest_registrations', 'registered_at', 12, 0),
  ('results', 'GuestRegistrations', 'Status', 'guest_registrations', 'status', 13, 0),
  ('racing', 'Matches', 'matchId', 'matches', 'match_id', 1, 1),
  ('racing', 'Matches', 'seriesId', 'matches', 'series_id', 2, 0),
  ('racing', 'Matches', 'season', 'matches', 'season', 3, 0),
  ('racing', 'Matches', 'stage', 'matches', 'stage', 4, 0),
  ('racing', 'Matches', 'round', 'matches', 'round', 5, 0),
  ('racing', 'Matches', 'matchNo', 'matches', 'match_no', 6, 0),
  ('racing', 'Matches', 'memberA', 'matches', 'member_a', 7, 0),
  ('racing', 'Matches', 'memberB', 'matches', 'member_b', 8, 0),
  ('racing', 'Matches', 'winner', 'matches', 'winner', 9, 0),
  ('racing', 'Matches', 'status', 'matches', 'status', 10, 0),
  ('racing', 'Matches', 'pointsA', 'matches', 'points_a', 11, 0),
  ('racing', 'Matches', 'pointsB', 'matches', 'points_b', 12, 0),
  ('calendar', 'CaptureDrafts', 'HexKey', 'capture_drafts', 'hex_key', 1, 1),
  ('calendar', 'CaptureDrafts', 'Rev', 'capture_drafts', 'rev', 2, 0),
  ('calendar', 'CaptureDrafts', 'State', 'capture_drafts', 'state', 3, 0),
  ('calendar', 'CaptureDrafts', 'View', 'capture_drafts', 'view', 4, 0),
  ('calendar', 'CaptureDrafts', 'LockedBy', 'capture_drafts', 'locked_by', 5, 0),
  ('calendar', 'CaptureDrafts', 'LockExpires', 'capture_drafts', 'lock_expires', 6, 0),
  ('calendar', 'CaptureDrafts', 'Updated', 'capture_drafts', 'updated', 7, 0),
  ('calendar', 'CaptureDrafts', 'UpdatedBy', 'capture_drafts', 'updated_by', 8, 0),
  ('calendar', 'CaptureDrafts', 'Status', 'capture_drafts', 'status', 9, 0),
  ('results', 'RaceResultsArchive', 'EventID', 'rounds', 'event_id', 1, 0),
  ('results', 'RaceResultsArchive', 'RegattaName', 'rounds', 'regatta_name', 2, 0),
  ('results', 'RaceResultsArchive', 'RegattaType', 'rounds', 'regatta_type', 3, 0),
  ('results', 'RaceResultsArchive', 'RaceDate', 'rounds', 'race_date', 4, 0),
  ('results', 'RaceResultsArchive', 'ProcessedDate', 'rounds', 'processed_date', 5, 0),
  ('results', 'RaceResultsArchive', 'SeriesRound', 'rounds', 'round_no', 6, 0),
  ('results', 'RaceResultsArchive', 'Class', 'rounds', 'class', 7, 0),
  ('results', 'RaceResultsArchive', 'RaceEntries', 'rounds', 'race_entries', 8, 0),
  ('results', 'RaceResultsArchive', 'FleetSize', 'rounds', 'fleet_size', 9, 0),
  ('results', 'RaceResultsArchive', 'Validated', 'rounds', 'validated', 10, 0),
  ('results', 'RaceResultsArchive', 'Notes', 'rounds', 'notes', 11, 0),
  ('results', 'RaceResultsArchive', 'SeriesID', 'rounds', 'series_id', 12, 0),
  ('results', 'RaceResultsArchive', 'Season', 'rounds', 'season', 13, 0),
  ('results', 'RaceResultsArchive', 'RaceNo', 'races', 'race_no', 14, 0),
  ('results', 'RaceResultsArchive', 'BoatID', 'results', 'boat_id', 15, 0),
  ('results', 'RaceResultsArchive', 'SailNo', 'results', 'sail_no', 16, 0),
  ('results', 'RaceResultsArchive', 'MemberName', 'results', 'member_name', 17, 0),
  ('results', 'RaceResultsArchive', 'RacePos', 'results', 'position', 18, 0),
  ('results', 'RaceResultsArchive', 'RacePoints', 'results', 'points', 19, 0),
  ('results', 'RaceResultsArchive', 'DiscardPoints', 'results', 'discard_points', 20, 0),
  ('results', 'RaceResultsArchive', 'TotalPoints', 'series_scores', 'total_points', 21, 0),
  ('results', 'RaceResultsArchive', 'TotalDiscard', 'series_scores', 'total_discard', 22, 0),
  ('results', 'RaceResultsArchive', 'CumulativePoints', 'series_scores', 'cumulative_points', 23, 0),
  ('results', 'RaceResultsArchive', 'PlacingDeltaPrevRound', 'series_scores', 'placing_delta', 24, 0),
  ('results', 'RaceResultsArchive', 'AvgPlacing', 'series_scores', 'avg_placing', 25, 0),
  ('results', 'RaceResultsArchive', 'Std DevPlacing', 'series_scores', 'std_dev_placing', 26, 0),
  ('results', 'RaceResultsArchive', 'ConsistencyIndex', 'series_scores', 'consistency_index', 27, 0),
  ('results', 'RaceResultsArchive', 'BestFinish', 'series_scores', 'best_finish', 28, 0),
  ('results', 'RaceResultsArchive', 'WorstFinish', 'series_scores', 'worst_finish', 29, 0),
  ('results', 'RaceResultsArchive', 'DiscardDependency', 'series_scores', 'discard_dependency', 30, 0),
  ('results', 'RaceResultsArchive', 'PercentileFinish', 'series_scores', 'percentile_finish', 31, 0),
  ('results', 'RaceResultsArchive', 'Top3PodiumCount', 'series_scores', 'top3_count', 32, 0);
