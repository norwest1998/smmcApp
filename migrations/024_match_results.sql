-- Match racing: the published final places of a series and season (written by publishMatches; one set per series and season).
CREATE TABLE match_results (
  series_id TEXT NOT NULL,
  season TEXT NOT NULL,
  place INTEGER,
  member_id TEXT,
  skipper TEXT,
  rr_played INTEGER,
  rr_wins INTEGER,
  rr_points REAL,
  total_points REAL,
  status TEXT,
  published_at TEXT
);
CREATE INDEX match_results_series ON match_results (series_id, season);
