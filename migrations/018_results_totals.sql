-- Round level: series_scores (one row per boat per round).
ALTER TABLE series_scores ADD COLUMN round_position INTEGER;
ALTER TABLE series_scores ADD COLUMN net_points REAL;       -- after discards
ALTER TABLE series_scores ADD COLUMN hcap_start REAL;       -- handicap going into the round (handicap-tracked series only)
ALTER TABLE series_scores ADD COLUMN hcap_adjust REAL;      -- handicap movement this round
ALTER TABLE series_scores ADD COLUMN hcap_end REAL;         -- max(0, starting + adjustments to date)

-- Overall level: series_entries (one row per boat per series and season).
-- series_points = overall net points; starting_handicap / current_handicap are the overall handicap.
ALTER TABLE series_entries ADD COLUMN gross_points REAL;
ALTER TABLE series_entries ADD COLUMN discard_points REAL;
ALTER TABLE series_entries ADD COLUMN overall_position INTEGER;
ALTER TABLE series_entries ADD COLUMN rounds_sailed INTEGER;
ALTER TABLE series_entries ADD COLUMN hcap_movement REAL;   -- current_handicap - starting_handicap

-- Not unique-indexed here: existing data may hold duplicate entries. Check with:
--   SELECT series_id, boat_id, season, COUNT(*) FROM series_entries GROUP BY 1,2,3 HAVING COUNT(*) > 1;
