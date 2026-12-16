-- notes/Topics
CREATE TABLE topics (
  "topic_id" TEXT PRIMARY KEY,
  "topic" TEXT,
  "created_at" TEXT,
  "note_count" INTEGER
);

-- notes/Notes
CREATE TABLE notes (
  "note_id" TEXT PRIMARY KEY,
  "date" TEXT,
  "topic" TEXT,
  "subtopic" TEXT,
  "note" TEXT,
  "attachments" TEXT,
  "copy_in" TEXT,
  "created_at" TEXT,
  "last_updated" TEXT,
  "status" TEXT,
  "type" TEXT,
  "publish_date" TEXT,
  "publish_days" TEXT,
  "links" TEXT
);

-- notes/Actions
CREATE TABLE actions (
  "action_id" TEXT PRIMARY KEY,
  "note_id" TEXT,
  "action" TEXT,
  "by_member_email" TEXT,
  "by_date" TEXT,
  "by_member" TEXT,
  "status" TEXT,
  "created_at" TEXT,
  "comment" TEXT
);
CREATE INDEX actions_note_id ON actions (note_id);

-- documents/Documents
CREATE TABLE documents (
  "row_id" TEXT PRIMARY KEY,
  "title" TEXT,
  "category" TEXT,
  "keywords" TEXT,
  "drive_file_id" TEXT,
  "drive_link" TEXT,
  "version" TEXT,
  "status" TEXT,
  "owner" TEXT,
  "last_modified_by" TEXT,
  "last_modified_date" TEXT,
  "reviewed_by" TEXT,
  "review_date" TEXT,
  "signed_off_by" TEXT,
  "sign_off_date" TEXT,
  "visibility" TEXT,
  "drive_status" TEXT
);

-- documents/DocumentVersions
CREATE TABLE document_versions (
  "row_id" TEXT PRIMARY KEY,
  "doc_id" TEXT,
  "version" TEXT,
  "drive_file_id" TEXT,
  "drive_link" TEXT,
  "changed_by" TEXT,
  "changed_date" TEXT,
  "notes" TEXT
);
CREATE INDEX document_versions_doc_id ON document_versions (doc_id);

-- elections/Election
CREATE TABLE elections (
  "election_id" TEXT PRIMARY KEY,
  "nom_close_at" TEXT,
  "vote_close_at" TEXT,
  "phase" TEXT,
  "term_start" TEXT,
  "term_end" TEXT,
  "vote_sent_at" TEXT,
  "reminder_sent_at" TEXT,
  "frozen_at" TEXT
);

-- elections/Positions
CREATE TABLE positions (
  "position" TEXT PRIMARY KEY,
  "seats" INTEGER,
  "sort_order" INTEGER,
  "committee_role" TEXT
);

-- elections/Candidates
CREATE TABLE candidates (
  _id INTEGER PRIMARY KEY,
  "nom_id" TEXT,
  "position" TEXT,
  "nominee" TEXT,
  "email" TEXT,
  "type" TEXT,
  "override" TEXT
);

-- elections/Nominations
CREATE TABLE nominations (
  _id INTEGER PRIMARY KEY,
  "timestamp" TEXT,
  "nominator_email" TEXT,
  "position" TEXT,
  "nominee" TEXT,
  "nominator" TEXT,
  "nomination_id" TEXT,
  "status" TEXT,
  "nominee_email" TEXT
);

-- elections/Seconders
CREATE TABLE seconders (
  _id INTEGER PRIMARY KEY,
  "timestamp" TEXT,
  "nomination_details_being_actioned" TEXT,
  "seconder_name" TEXT,
  "online_signature_acceptance" TEXT,
  "nomination_id" TEXT,
  "seconder_email" TEXT
);

-- elections/Acceptances
CREATE TABLE acceptances (
  _id INTEGER PRIMARY KEY,
  "timestamp" TEXT,
  "nomination_id" TEXT,
  "online_signature_acceptance" TEXT,
  "nomination_details" TEXT
);

-- elections/VoteTokens
CREATE TABLE vote_tokens (
  "token_hash" TEXT PRIMARY KEY,
  "member_email" TEXT,
  "issued_at" TEXT,
  "used_at" TEXT
);

-- elections/VoteKeys
CREATE TABLE vote_keys (
  _id INTEGER PRIMARY KEY,
  "key_hash" TEXT,
  "position" TEXT,
  "nom_id" TEXT,
  "cast_at" TEXT,
  UNIQUE (key_hash, position, nom_id)
);

-- elections/Votes
CREATE TABLE votes (
  _id INTEGER PRIMARY KEY,
  "vote_ref" TEXT,
  "position" TEXT,
  "nom_id" TEXT
);

-- elections/Results
CREATE TABLE election_results (
  _id INTEGER PRIMARY KEY,
  "position" TEXT,
  "nom_id" TEXT,
  "nominee" TEXT,
  "votes" INTEGER,
  "outcome" TEXT
);

-- weather/WZ Current
CREATE TABLE weather_current (
  "date" TEXT PRIMARY KEY,
  "temperature_2m" REAL,
  "apparent_temperature" REAL,
  "relative_humidity_2m" REAL,
  "precipitation" REAL,
  "weather_code" INTEGER,
  "cloud_cover" REAL,
  "wind_speed_10m" REAL,
  "wind_direction_10m" REAL,
  "uv_index" REAL
);

-- weather/WZ Daily Forecast
CREATE TABLE weather_daily_forecast (
  "date" TEXT PRIMARY KEY,
  "weather_code" INTEGER,
  "uv_index_max" REAL,
  "precipitation_sum" REAL,
  "wind_speed_10m_max" REAL,
  "wind_speed_10m_mean" REAL,
  "winddirection_10m_dominant" REAL,
  "temperature_2m_min" REAL,
  "temperature_2m_max" REAL
);

-- weather/WZ Hourly Data
CREATE TABLE weather_hourly_forecast (
  "at" TEXT PRIMARY KEY,
  "wind_direction" REAL,
  "wind_kmh" REAL,
  "temp_c" REAL,
  "feels_like_c" REAL,
  "humidity_pct" REAL,
  "rain_mm" REAL,
  "pressure_hpa" REAL,
  "wet_temp" REAL,
  "uv_index" REAL
);

-- weather/WZ Actual Hourly Data
CREATE TABLE weather_hourly_actual (
  "at" TEXT PRIMARY KEY,
  "wind_direction" REAL,
  "wind_kmh" REAL,
  "temp_c" REAL,
  "feels_like_c" REAL,
  "humidity_pct" REAL,
  "rain_mm" REAL,
  "pressure_hpa" REAL,
  "wet_temp" REAL,
  "uv_index" REAL
);

-- weather/WZ Image Registry
CREATE TABLE weather_images (
  "code" TEXT PRIMARY KEY,
  "image" TEXT,
  "pix" INTEGER,
  "active" INTEGER
);

-- members/Variables: one row per cell, name = column heading
CREATE TABLE variables (
  name     TEXT NOT NULL,
  position INTEGER NOT NULL,
  value    TEXT,
  PRIMARY KEY (name, position)
);

INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('notes', 'Topics', 'TopicID', 'topics', 'topic_id', 1, 1),
  ('notes', 'Topics', 'Topic', 'topics', 'topic', 2, 0),
  ('notes', 'Topics', 'CreatedAt', 'topics', 'created_at', 3, 0),
  ('notes', 'Topics', 'NoteCount', 'topics', 'note_count', 4, 0),
  ('notes', 'Notes', 'NoteID', 'notes', 'note_id', 1, 1),
  ('notes', 'Notes', 'Date', 'notes', 'date', 2, 0),
  ('notes', 'Notes', 'Topic', 'notes', 'topic', 3, 0),
  ('notes', 'Notes', 'SubTopic', 'notes', 'subtopic', 4, 0),
  ('notes', 'Notes', 'Note', 'notes', 'note', 5, 0),
  ('notes', 'Notes', 'Attachments', 'notes', 'attachments', 6, 0),
  ('notes', 'Notes', 'CopyIn', 'notes', 'copy_in', 7, 0),
  ('notes', 'Notes', 'CreatedAt', 'notes', 'created_at', 8, 0),
  ('notes', 'Notes', 'LastUpdated', 'notes', 'last_updated', 9, 0),
  ('notes', 'Notes', 'Status', 'notes', 'status', 10, 0),
  ('notes', 'Notes', 'Type', 'notes', 'type', 11, 0),
  ('notes', 'Notes', 'PublishDate', 'notes', 'publish_date', 12, 0),
  ('notes', 'Notes', 'PublishDays', 'notes', 'publish_days', 13, 0),
  ('notes', 'Notes', 'Links', 'notes', 'links', 14, 0),
  ('notes', 'Actions', 'ActionID', 'actions', 'action_id', 1, 1),
  ('notes', 'Actions', 'NoteID', 'actions', 'note_id', 2, 0),
  ('notes', 'Actions', 'Action', 'actions', 'action', 3, 0),
  ('notes', 'Actions', 'By Member Email', 'actions', 'by_member_email', 4, 0),
  ('notes', 'Actions', 'By Date', 'actions', 'by_date', 5, 0),
  ('notes', 'Actions', 'By Member', 'actions', 'by_member', 6, 0),
  ('notes', 'Actions', 'Status', 'actions', 'status', 7, 0),
  ('notes', 'Actions', 'CreatedAt', 'actions', 'created_at', 8, 0),
  ('notes', 'Actions', 'Comment', 'actions', 'comment', 9, 0),
  ('documents', 'Documents', 'RowID', 'documents', 'row_id', 1, 1),
  ('documents', 'Documents', 'Title', 'documents', 'title', 2, 0),
  ('documents', 'Documents', 'Category', 'documents', 'category', 3, 0),
  ('documents', 'Documents', 'Keywords', 'documents', 'keywords', 4, 0),
  ('documents', 'Documents', 'DriveFileId', 'documents', 'drive_file_id', 5, 0),
  ('documents', 'Documents', 'DriveLink', 'documents', 'drive_link', 6, 0),
  ('documents', 'Documents', 'Version', 'documents', 'version', 7, 0),
  ('documents', 'Documents', 'Status', 'documents', 'status', 8, 0),
  ('documents', 'Documents', 'Owner', 'documents', 'owner', 9, 0),
  ('documents', 'Documents', 'LastModifiedBy', 'documents', 'last_modified_by', 10, 0),
  ('documents', 'Documents', 'LastModifiedDate', 'documents', 'last_modified_date', 11, 0),
  ('documents', 'Documents', 'ReviewedBy', 'documents', 'reviewed_by', 12, 0),
  ('documents', 'Documents', 'ReviewDate', 'documents', 'review_date', 13, 0),
  ('documents', 'Documents', 'SignedOffBy', 'documents', 'signed_off_by', 14, 0),
  ('documents', 'Documents', 'SignOffDate', 'documents', 'sign_off_date', 15, 0),
  ('documents', 'Documents', 'Visibility', 'documents', 'visibility', 16, 0),
  ('documents', 'Documents', 'DriveStatus', 'documents', 'drive_status', 17, 0),
  ('documents', 'DocumentVersions', 'RowID', 'document_versions', 'row_id', 1, 1),
  ('documents', 'DocumentVersions', 'DocID', 'document_versions', 'doc_id', 2, 0),
  ('documents', 'DocumentVersions', 'Version', 'document_versions', 'version', 3, 0),
  ('documents', 'DocumentVersions', 'DriveFileId', 'document_versions', 'drive_file_id', 4, 0),
  ('documents', 'DocumentVersions', 'DriveLink', 'document_versions', 'drive_link', 5, 0),
  ('documents', 'DocumentVersions', 'ChangedBy', 'document_versions', 'changed_by', 6, 0),
  ('documents', 'DocumentVersions', 'ChangedDate', 'document_versions', 'changed_date', 7, 0),
  ('documents', 'DocumentVersions', 'Notes', 'document_versions', 'notes', 8, 0),
  ('elections', 'Election', 'ElectionID', 'elections', 'election_id', 1, 1),
  ('elections', 'Election', 'NomCloseAt', 'elections', 'nom_close_at', 2, 0),
  ('elections', 'Election', 'VoteCloseAt', 'elections', 'vote_close_at', 3, 0),
  ('elections', 'Election', 'Phase', 'elections', 'phase', 4, 0),
  ('elections', 'Election', 'TermStart', 'elections', 'term_start', 5, 0),
  ('elections', 'Election', 'TermEnd', 'elections', 'term_end', 6, 0),
  ('elections', 'Election', 'VoteSentAt', 'elections', 'vote_sent_at', 7, 0),
  ('elections', 'Election', 'ReminderSentAt', 'elections', 'reminder_sent_at', 8, 0),
  ('elections', 'Election', 'FrozenAt', 'elections', 'frozen_at', 9, 0),
  ('elections', 'Positions', 'Position', 'positions', 'position', 1, 1),
  ('elections', 'Positions', 'Seats', 'positions', 'seats', 2, 0),
  ('elections', 'Positions', 'Order', 'positions', 'sort_order', 3, 0),
  ('elections', 'Positions', 'CommitteeRole', 'positions', 'committee_role', 4, 0),
  ('elections', 'Candidates', 'NomID', 'candidates', 'nom_id', 1, 0),
  ('elections', 'Candidates', 'Position', 'candidates', 'position', 2, 0),
  ('elections', 'Candidates', 'Nominee', 'candidates', 'nominee', 3, 0),
  ('elections', 'Candidates', 'Email', 'candidates', 'email', 4, 0),
  ('elections', 'Candidates', 'Type', 'candidates', 'type', 5, 0),
  ('elections', 'Candidates', 'Override', 'candidates', 'override', 6, 0),
  ('elections', 'Nominations', 'Timestamp', 'nominations', 'timestamp', 1, 0),
  ('elections', 'Nominations', 'Nominator Email', 'nominations', 'nominator_email', 2, 0),
  ('elections', 'Nominations', 'Position', 'nominations', 'position', 3, 0),
  ('elections', 'Nominations', 'Nominee', 'nominations', 'nominee', 4, 0),
  ('elections', 'Nominations', 'Nominator', 'nominations', 'nominator', 5, 0),
  ('elections', 'Nominations', 'Nomination ID', 'nominations', 'nomination_id', 6, 0),
  ('elections', 'Nominations', 'Status', 'nominations', 'status', 7, 0),
  ('elections', 'Nominations', 'Nominee Email', 'nominations', 'nominee_email', 8, 0),
  ('elections', 'Seconders', 'Timestamp', 'seconders', 'timestamp', 1, 0),
  ('elections', 'Seconders', 'Nomination Details Being Actioned ', 'seconders', 'nomination_details_being_actioned', 2, 0),
  ('elections', 'Seconders', 'Seconder name', 'seconders', 'seconder_name', 3, 0),
  ('elections', 'Seconders', 'Online signature acceptance', 'seconders', 'online_signature_acceptance', 4, 0),
  ('elections', 'Seconders', 'Nomination ID', 'seconders', 'nomination_id', 5, 0),
  ('elections', 'Seconders', 'Seconder Email', 'seconders', 'seconder_email', 6, 0),
  ('elections', 'Acceptances', 'Timestamp', 'acceptances', 'timestamp', 1, 0),
  ('elections', 'Acceptances', 'Nomination ID', 'acceptances', 'nomination_id', 2, 0),
  ('elections', 'Acceptances', 'Online signature acceptance', 'acceptances', 'online_signature_acceptance', 3, 0),
  ('elections', 'Acceptances', '  Nomination Details Being Actioned  ', 'acceptances', 'nomination_details', 4, 0),
  ('elections', 'VoteTokens', 'TokenHash', 'vote_tokens', 'token_hash', 1, 1),
  ('elections', 'VoteTokens', 'MemberEmail', 'vote_tokens', 'member_email', 2, 0),
  ('elections', 'VoteTokens', 'IssuedAt', 'vote_tokens', 'issued_at', 3, 0),
  ('elections', 'VoteTokens', 'UsedAt', 'vote_tokens', 'used_at', 4, 0),
  ('elections', 'VoteKeys', 'KeyHash', 'vote_keys', 'key_hash', 1, 0),
  ('elections', 'VoteKeys', 'Position', 'vote_keys', 'position', 2, 0),
  ('elections', 'VoteKeys', 'NomID', 'vote_keys', 'nom_id', 3, 0),
  ('elections', 'VoteKeys', 'CastAt', 'vote_keys', 'cast_at', 4, 0),
  ('elections', 'Votes', 'VoteRef', 'votes', 'vote_ref', 1, 0),
  ('elections', 'Votes', 'Position', 'votes', 'position', 2, 0),
  ('elections', 'Votes', 'NomID', 'votes', 'nom_id', 3, 0),
  ('elections', 'Results', 'Position', 'election_results', 'position', 1, 0),
  ('elections', 'Results', 'NomID', 'election_results', 'nom_id', 2, 0),
  ('elections', 'Results', 'Nominee', 'election_results', 'nominee', 3, 0),
  ('elections', 'Results', 'Votes', 'election_results', 'votes', 4, 0),
  ('elections', 'Results', 'Outcome', 'election_results', 'outcome', 5, 0),
  ('weather', 'WZ Current', 'Date', 'weather_current', 'date', 1, 1),
  ('weather', 'WZ Current', 'temperature_2m', 'weather_current', 'temperature_2m', 2, 0),
  ('weather', 'WZ Current', 'apparent_temperature', 'weather_current', 'apparent_temperature', 3, 0),
  ('weather', 'WZ Current', 'relative_humidity_2m', 'weather_current', 'relative_humidity_2m', 4, 0),
  ('weather', 'WZ Current', 'precipitation', 'weather_current', 'precipitation', 5, 0),
  ('weather', 'WZ Current', 'weather_code', 'weather_current', 'weather_code', 6, 0),
  ('weather', 'WZ Current', 'cloud_cover', 'weather_current', 'cloud_cover', 7, 0),
  ('weather', 'WZ Current', 'wind_speed_10m', 'weather_current', 'wind_speed_10m', 8, 0),
  ('weather', 'WZ Current', 'wind_direction_10m', 'weather_current', 'wind_direction_10m', 9, 0),
  ('weather', 'WZ Current', 'uv_index', 'weather_current', 'uv_index', 10, 0),
  ('weather', 'WZ Daily Forecast', 'Date', 'weather_daily_forecast', 'date', 1, 1),
  ('weather', 'WZ Daily Forecast', 'weather_code', 'weather_daily_forecast', 'weather_code', 2, 0),
  ('weather', 'WZ Daily Forecast', 'uv_index_max', 'weather_daily_forecast', 'uv_index_max', 3, 0),
  ('weather', 'WZ Daily Forecast', 'precipitation_sum', 'weather_daily_forecast', 'precipitation_sum', 4, 0),
  ('weather', 'WZ Daily Forecast', 'wind_speed_10m_max', 'weather_daily_forecast', 'wind_speed_10m_max', 5, 0),
  ('weather', 'WZ Daily Forecast', 'wind_speed_10m_mean', 'weather_daily_forecast', 'wind_speed_10m_mean', 6, 0),
  ('weather', 'WZ Daily Forecast', 'winddirection_10m_dominant', 'weather_daily_forecast', 'winddirection_10m_dominant', 7, 0),
  ('weather', 'WZ Daily Forecast', 'temperature_2m_min', 'weather_daily_forecast', 'temperature_2m_min', 8, 0),
  ('weather', 'WZ Daily Forecast', 'temperature_2m_max', 'weather_daily_forecast', 'temperature_2m_max', 9, 0),
  ('weather', 'WZ Hourly Data', 'DATE & TIME', 'weather_hourly_forecast', 'at', 1, 1),
  ('weather', 'WZ Hourly Data', 'WIND(direction)', 'weather_hourly_forecast', 'wind_direction', 2, 0),
  ('weather', 'WZ Hourly Data', 'WIND(km/h)', 'weather_hourly_forecast', 'wind_kmh', 3, 0),
  ('weather', 'WZ Hourly Data', 'TEMP(°C)', 'weather_hourly_forecast', 'temp_c', 4, 0),
  ('weather', 'WZ Hourly Data', 'FEELS LIKE(°C)', 'weather_hourly_forecast', 'feels_like_c', 5, 0),
  ('weather', 'WZ Hourly Data', 'HUMIDITY(%)', 'weather_hourly_forecast', 'humidity_pct', 6, 0),
  ('weather', 'WZ Hourly Data', 'RAIN(mm)', 'weather_hourly_forecast', 'rain_mm', 7, 0),
  ('weather', 'WZ Hourly Data', 'PRESSURE(hPa)', 'weather_hourly_forecast', 'pressure_hpa', 8, 0),
  ('weather', 'WZ Hourly Data', 'Wet Temp', 'weather_hourly_forecast', 'wet_temp', 9, 0),
  ('weather', 'WZ Hourly Data', 'UV Index', 'weather_hourly_forecast', 'uv_index', 10, 0),
  ('weather', 'WZ Actual Hourly Data', 'DATE & TIME', 'weather_hourly_actual', 'at', 1, 1),
  ('weather', 'WZ Actual Hourly Data', 'WIND(direction)', 'weather_hourly_actual', 'wind_direction', 2, 0),
  ('weather', 'WZ Actual Hourly Data', 'WIND(km/h)', 'weather_hourly_actual', 'wind_kmh', 3, 0),
  ('weather', 'WZ Actual Hourly Data', 'TEMP(°C)', 'weather_hourly_actual', 'temp_c', 4, 0),
  ('weather', 'WZ Actual Hourly Data', 'FEELS LIKE(°C)', 'weather_hourly_actual', 'feels_like_c', 5, 0),
  ('weather', 'WZ Actual Hourly Data', 'HUMIDITY(%)', 'weather_hourly_actual', 'humidity_pct', 6, 0),
  ('weather', 'WZ Actual Hourly Data', 'RAIN(mm)', 'weather_hourly_actual', 'rain_mm', 7, 0),
  ('weather', 'WZ Actual Hourly Data', 'PRESSURE(hPa)', 'weather_hourly_actual', 'pressure_hpa', 8, 0),
  ('weather', 'WZ Actual Hourly Data', 'Wet Temp', 'weather_hourly_actual', 'wet_temp', 9, 0),
  ('weather', 'WZ Actual Hourly Data', 'UV Index', 'weather_hourly_actual', 'uv_index', 10, 0),
  ('weather', 'WZ Image Registry', 'Code', 'weather_images', 'code', 1, 1),
  ('weather', 'WZ Image Registry', 'Image', 'weather_images', 'image', 2, 0),
  ('weather', 'WZ Image Registry', 'pix', 'weather_images', 'pix', 3, 0),
  ('weather', 'WZ Image Registry', 'Active', 'weather_images', 'active', 4, 0);
