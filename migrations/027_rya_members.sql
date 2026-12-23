-- What the RYA Portal last accepted for each member and season, and what the State said. Contact details are not copied here, only a hash.
CREATE TABLE rya_members (
  member_id TEXT NOT NULL,
  season TEXT NOT NULL,
  hash TEXT,                    -- of the row last accepted; blank = send again
  status TEXT,                  -- pending, active, returned or lapsed
  arya_no TEXT,
  note TEXT,                    -- why the State sent it back, or why the Portal refused the row
  sent_at TEXT,
  PRIMARY KEY (member_id, season)
);
