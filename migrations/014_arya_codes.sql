-- ARYA (mySailingResults) reference codes, from the Event API guide.
CREATE TABLE arya_classes (
  class_code TEXT PRIMARY KEY,      -- e.g. SOL
  class_id   INTEGER NOT NULL,      -- mySailingResults class_id
  class_name TEXT NOT NULL
);
INSERT INTO arya_classes (class_code, class_id, class_name) VALUES
  ('IOM', 1, 'International One Metre'), ('10R', 2, 'International Ten Rater'), ('A', 3, 'A Class'),
  ('RM', 4, 'Marblehead'), ('DF65', 8, 'DF65'), ('RCL', 9, 'RC Laser'), ('DF95', 10, 'DF95'), ('SOL', 11, 'Soling');

CREATE TABLE arya_race_types (
  event_type_id INTEGER PRIMARY KEY,  -- mySailingResults event_type_id
  race_type     TEXT NOT NULL
);
INSERT INTO arya_race_types (event_type_id, race_type) VALUES
  (1, 'Club Racing (SCR)'), (5, 'Club Racing (HCP)'), (10, 'Club Sailing (No series score)'),
  (11, 'Club Championship (HCP)'), (12, 'Club Championship (SCR)');

-- Where each club class and series maps to. Blank = not sent to ARYA.
ALTER TABLE classes ADD COLUMN "arya_class_code" TEXT;   -- a class_code from arya_classes
ALTER TABLE series  ADD COLUMN "arya_race_type"  TEXT;   -- an event_type_id from arya_race_types

-- Best-effort fill: class by id or name; series by name (Scratch/Handicap, "Championship" for the championship types).
UPDATE classes SET arya_class_code = (SELECT c.class_code FROM arya_classes c
  WHERE upper(trim(classes.class_id)) = c.class_code OR lower(trim(classes.class_name)) = lower(c.class_name));
UPDATE series SET arya_race_type = CASE
  WHEN lower(series_name) LIKE '%champ%' AND lower(series_name) LIKE '%handicap%' THEN '11'
  WHEN lower(series_name) LIKE '%champ%' THEN '12'
  WHEN lower(series_name) LIKE '%handicap%' OR lower(series_name) LIKE '%hcp%' THEN '5'
  WHEN lower(series_name) LIKE '%scratch%' OR lower(series_name) LIKE '%scr%' THEN '1' END
  WHERE arya_race_type IS NULL;

-- Expose the new columns through the generic data layer.
INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('members', 'Classes', 'ARYA_Class_Code', 'classes', 'arya_class_code', 7, 0),
  ('racing', 'Series', 'ARYA_Race_Type', 'series', 'arya_race_type', 23, 0);
