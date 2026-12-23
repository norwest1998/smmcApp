-- What the RYA Portal last accepted for each boat, and what it said about it.
CREATE TABLE rya_boats (
  boat_id TEXT PRIMARY KEY,
  hash TEXT,                    -- of the row last accepted; blank = send again
  status TEXT,                  -- registered, owner_not_approved, no_hull_number, no_owner, sent_back, retired or ended
  owner_status TEXT,            -- ours, waiting, refused, other or none
  sail_no TEXT,                 -- the number the Portal shows: personal, then class, then club
  note TEXT,                    -- why the class sent it back, or why the Portal refused the row
  sent_at TEXT
);
