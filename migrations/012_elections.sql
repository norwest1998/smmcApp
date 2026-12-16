-- Committee elections (port of the "Committee nominations" Apps Script project).
-- One row set per season; the old "archive sheets" step is just a new season value.
-- Prefix elec_ keeps these apart from any election tables the Sheets import already made.

CREATE TABLE IF NOT EXISTS elec_seasons (
  id             TEXT PRIMARY KEY,            -- the year, e.g. 2027
  nom_close_at   TEXT NOT NULL,               -- ISO UTC
  vote_close_at  TEXT NOT NULL,
  phase          TEXT NOT NULL DEFAULT 'NOMINATIONS',   -- DRAFT NOMINATIONS VOTING REVIEW FINAL
  term_start     TEXT,
  term_end       TEXT,
  vote_sent_at   TEXT,
  reminder_sent_at TEXT,
  frozen_at      TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS elec_positions (
  position        TEXT PRIMARY KEY,
  seats           INTEGER NOT NULL DEFAULT 1,
  sort_order      INTEGER NOT NULL DEFAULT 99,
  committee_role  TEXT
);
INSERT OR IGNORE INTO elec_positions (position, seats, sort_order, committee_role) VALUES
  ('President', 1, 1, 'President'), ('Vice President', 1, 2, 'Vice President'),
  ('Club Secretary', 1, 3, 'Secretary'), ('Treasurer', 1, 4, 'Treasurer'), ('Member', 3, 5, 'Member');

CREATE TABLE IF NOT EXISTS elec_nominations (
  season          TEXT NOT NULL REFERENCES elec_seasons(id),
  nom_id          TEXT NOT NULL,              -- NOM-1, NOM-2 ...
  position        TEXT NOT NULL,
  nominee         TEXT NOT NULL,
  nominee_email   TEXT,
  nominator       TEXT NOT NULL,
  nominator_email TEXT,
  status          TEXT NOT NULL DEFAULT '',   -- '' or DECLINED
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (season, nom_id)
);

CREATE TABLE IF NOT EXISTS elec_seconders (
  season TEXT NOT NULL, nom_id TEXT NOT NULL, seconder TEXT NOT NULL, seconder_email TEXT,
  signature TEXT, statement TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (season, nom_id)
);

CREATE TABLE IF NOT EXISTS elec_acceptances (
  season TEXT NOT NULL, nom_id TEXT NOT NULL, signature TEXT, statement TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (season, nom_id)
);

CREATE TABLE IF NOT EXISTS elec_candidates (
  season TEXT NOT NULL, nom_id TEXT NOT NULL, position TEXT NOT NULL, nominee TEXT NOT NULL, email TEXT,
  type TEXT NOT NULL,                         -- CONTESTED UNOPPOSED SKIPPED
  override TEXT NOT NULL DEFAULT '',          -- 'Y' = admin tie-break winner
  PRIMARY KEY (season, nom_id)
);

-- One HMAC key per member per nominee. Only the key is stored, so the ballot stays secret
-- but a second vote for the same nominee is still detected.
CREATE TABLE IF NOT EXISTS elec_votes (
  season TEXT NOT NULL, key_hash TEXT NOT NULL, position TEXT NOT NULL, nom_id TEXT NOT NULL,
  cast_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (season, key_hash)
);

CREATE TABLE IF NOT EXISTS elec_results (
  season TEXT NOT NULL, position TEXT NOT NULL, nom_id TEXT NOT NULL, nominee TEXT NOT NULL,
  votes TEXT NOT NULL DEFAULT '', outcome TEXT NOT NULL,
  PRIMARY KEY (season, nom_id)
);

-- Email wording moved from the EmailTemplates sheet. Paste the real text over these placeholders.
-- Placeholders use #{name} or {$name}.
CREATE TABLE IF NOT EXISTS elec_templates (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, cc TEXT NOT NULL DEFAULT '', body TEXT NOT NULL
);
INSERT OR IGNORE INTO elec_templates (id, subject, body) VALUES
 ('TMNOM001', 'Committee nominations #{electionYear} are open', '<p>Hi #{member},</p><p>Nominations for the #{electionYear} committee close #{closeDate}.</p><p><a href="#{nominationLink}">Open the nominations page</a></p>'),
 ('TMNOM002', 'You have been nominated: #{position}', '<p>Hi #{member},</p><p>#{nominator} has nominated you for #{position}. Please accept or decline before #{closeDate}.</p><p><a href="#{nominationLink}">Respond here</a></p>'),
 ('TMNOM003', 'Nomination #{decision}: #{position}', '<p>Hi #{member},</p><p>#{nominee} has #{decision} the nomination for #{position} (nominated by #{nominator}).</p>'),
 ('TMVOTE001', 'Committee vote #{electionYear} is open', '<p>Hi #{member},</p><p>Voting closes #{closeDate}.</p><p><a href="#{ballotLink}">Vote now</a></p>'),
 ('TMVOTE002', 'Duplicate vote warning', '<p>Hi #{member},</p><p>You have already voted for #{nominee} (#{position}). Only one vote per nominee is allowed.</p>'),
 ('TMVOTE003', 'Reminder: committee vote closes #{closeDate}', '<p>Hi #{member},</p><p>You have not voted yet.</p><p><a href="#{ballotLink}">Vote now</a></p>'),
 ('TMCRA001', 'Committee #{electionYear} appointments', '<p>Hi #{member},</p><p>The #{electionYear} committee:</p>#{appointmentList}'),
 ('TMCRA002', 'Your #{electionYear} committee appointment: #{position}', '<p>Hi #{member},</p><p>You have been #{how} as #{position}. Term: #{termStart} to #{termEnd}.</p>');

-- Gateway routes: Express owns these actions.
INSERT OR REPLACE INTO routes (action, enabled, phase) VALUES
 ('nomCtx',1,12),('nominate',1,12),('accept',1,12),('decline',1,12),('second',1,12),('vote',1,12),
 ('adminCtx',1,12),('startSeason',1,12),('updateDates',1,12),('sendReminder',1,12),
 ('closeNominations',1,12),('closeVoting',1,12),('resolveTie',1,12),('electionStatus',1,12);
