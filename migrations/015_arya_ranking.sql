-- ARYA ranking per series. Blank for every series; events omit "ranking" from the ARYA payload while it is blank.
ALTER TABLE series ADD COLUMN "arya_ranking" TEXT;
INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('racing', 'Series', 'ARYA_Ranking', 'series', 'arya_ranking', 24, 0);
