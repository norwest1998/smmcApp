-- Which Sheet column each SQLite column came from: used by the importer and to keep Home's JSON field names.
CREATE TABLE sheet_map (
  domain      TEXT NOT NULL,
  sheet       TEXT NOT NULL,
  header      TEXT NOT NULL,
  table_name  TEXT NOT NULL,
  column_name TEXT NOT NULL,
  position    INTEGER NOT NULL,
  is_key      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (domain, sheet, header)
);

-- users/Users
CREATE TABLE users (
  "email" TEXT PRIMARY KEY,
  "role" TEXT,
  "name" TEXT,
  "active" INTEGER,
  "login_type" TEXT,
  "salt" TEXT,
  "pwd_hash" TEXT,
  "must_change" INTEGER,
  "locked_until" TEXT,
  "last_login_at" TEXT,
  "last_active_at" TEXT,
  "last_page" TEXT
);

-- audit/Roles
CREATE TABLE roles (
  "role" TEXT PRIMARY KEY,
  "label" TEXT,
  "rank" INTEGER,
  "active" INTEGER
);

-- audit/RolePerms
CREATE TABLE role_perms (
  _id INTEGER PRIMARY KEY,
  "role" TEXT,
  "domain" TEXT,
  "codes" TEXT,
  UNIQUE (role, domain)
);

-- audit/SheetRules
CREATE TABLE sheet_rules (
  "key" TEXT PRIMARY KEY,
  "deny" INTEGER,
  "read_min" TEXT,
  "write_min" TEXT
);

-- audit/AccessHistory
CREATE TABLE access_history (
  _id INTEGER PRIMARY KEY,
  "version" INTEGER,
  "timestamp" TEXT,
  "user_email" TEXT,
  "summary" TEXT,
  "snapshot" TEXT
);

-- audit/AuditLog
CREATE TABLE audit_log (
  _id INTEGER PRIMARY KEY,
  "hex_code" TEXT,
  "timestamp" TEXT,
  "user_name" TEXT,
  "email" TEXT,
  "session_id" TEXT,
  "action" TEXT,
  "domain" TEXT,
  "sheet" TEXT,
  "detail" TEXT,
  "old_value" TEXT,
  "new_value" TEXT,
  "success" TEXT
);
CREATE INDEX audit_log_timestamp ON audit_log (timestamp);

-- audit/LoginLog
CREATE TABLE login_log (
  "log_id" TEXT PRIMARY KEY,
  "timestamp" TEXT,
  "email" TEXT,
  "role" TEXT,
  "method" TEXT,
  "status" TEXT,
  "reason" TEXT,
  "user_agent" TEXT,
  "session_id" TEXT
);
CREATE INDEX login_log_timestamp ON login_log (timestamp);

-- audit/PageViews
CREATE TABLE page_views (
  "view_id" TEXT PRIMARY KEY,
  "timestamp" TEXT,
  "email" TEXT,
  "role" TEXT,
  "page" TEXT,
  "user_agent" TEXT,
  "session_id" TEXT
);
CREATE INDEX page_views_timestamp ON page_views (timestamp);

INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('users', 'Users', 'Email', 'users', 'email', 1, 1),
  ('users', 'Users', 'Role', 'users', 'role', 2, 0),
  ('users', 'Users', 'Name', 'users', 'name', 3, 0),
  ('users', 'Users', 'Active', 'users', 'active', 4, 0),
  ('users', 'Users', 'LoginType', 'users', 'login_type', 5, 0),
  ('users', 'Users', 'Salt', 'users', 'salt', 6, 0),
  ('users', 'Users', 'PwdHash', 'users', 'pwd_hash', 7, 0),
  ('users', 'Users', 'MustChange', 'users', 'must_change', 8, 0),
  ('users', 'Users', 'LockedUntil', 'users', 'locked_until', 9, 0),
  ('users', 'Users', 'LastLoginAt', 'users', 'last_login_at', 10, 0),
  ('users', 'Users', 'LastActiveAt', 'users', 'last_active_at', 11, 0),
  ('users', 'Users', 'LastPage', 'users', 'last_page', 12, 0),
  ('audit', 'Roles', 'Role', 'roles', 'role', 1, 1),
  ('audit', 'Roles', 'Label', 'roles', 'label', 2, 0),
  ('audit', 'Roles', 'Rank', 'roles', 'rank', 3, 0),
  ('audit', 'Roles', 'Active', 'roles', 'active', 4, 0),
  ('audit', 'RolePerms', 'Role', 'role_perms', 'role', 1, 0),
  ('audit', 'RolePerms', 'Domain', 'role_perms', 'domain', 2, 0),
  ('audit', 'RolePerms', 'Codes', 'role_perms', 'codes', 3, 0),
  ('audit', 'SheetRules', 'Key', 'sheet_rules', 'key', 1, 1),
  ('audit', 'SheetRules', 'Deny', 'sheet_rules', 'deny', 2, 0),
  ('audit', 'SheetRules', 'ReadMin', 'sheet_rules', 'read_min', 3, 0),
  ('audit', 'SheetRules', 'WriteMin', 'sheet_rules', 'write_min', 4, 0),
  ('audit', 'AccessHistory', 'Version', 'access_history', 'version', 1, 0),
  ('audit', 'AccessHistory', 'Timestamp', 'access_history', 'timestamp', 2, 0),
  ('audit', 'AccessHistory', 'User', 'access_history', 'user_email', 3, 0),
  ('audit', 'AccessHistory', 'Summary', 'access_history', 'summary', 4, 0),
  ('audit', 'AccessHistory', 'Snapshot', 'access_history', 'snapshot', 5, 0),
  ('audit', 'AuditLog', 'HexCode', 'audit_log', 'hex_code', 1, 0),
  ('audit', 'AuditLog', 'Timestamp', 'audit_log', 'timestamp', 2, 0),
  ('audit', 'AuditLog', 'User', 'audit_log', 'user_name', 3, 0),
  ('audit', 'AuditLog', 'Email', 'audit_log', 'email', 4, 0),
  ('audit', 'AuditLog', 'SessionID', 'audit_log', 'session_id', 5, 0),
  ('audit', 'AuditLog', 'Action', 'audit_log', 'action', 6, 0),
  ('audit', 'AuditLog', 'Domain', 'audit_log', 'domain', 7, 0),
  ('audit', 'AuditLog', 'Sheet', 'audit_log', 'sheet', 8, 0),
  ('audit', 'AuditLog', 'Detail', 'audit_log', 'detail', 9, 0),
  ('audit', 'AuditLog', 'Old Value', 'audit_log', 'old_value', 10, 0),
  ('audit', 'AuditLog', 'New Value', 'audit_log', 'new_value', 11, 0),
  ('audit', 'AuditLog', 'Success', 'audit_log', 'success', 12, 0),
  ('audit', 'LoginLog', 'LogID', 'login_log', 'log_id', 1, 1),
  ('audit', 'LoginLog', 'Timestamp', 'login_log', 'timestamp', 2, 0),
  ('audit', 'LoginLog', 'Email', 'login_log', 'email', 3, 0),
  ('audit', 'LoginLog', 'Role', 'login_log', 'role', 4, 0),
  ('audit', 'LoginLog', 'Method', 'login_log', 'method', 5, 0),
  ('audit', 'LoginLog', 'Status', 'login_log', 'status', 6, 0),
  ('audit', 'LoginLog', 'Reason', 'login_log', 'reason', 7, 0),
  ('audit', 'LoginLog', 'UserAgent', 'login_log', 'user_agent', 8, 0),
  ('audit', 'LoginLog', 'SessionID', 'login_log', 'session_id', 9, 0),
  ('audit', 'PageViews', 'ViewID', 'page_views', 'view_id', 1, 1),
  ('audit', 'PageViews', 'Timestamp', 'page_views', 'timestamp', 2, 0),
  ('audit', 'PageViews', 'Email', 'page_views', 'email', 3, 0),
  ('audit', 'PageViews', 'Role', 'page_views', 'role', 4, 0),
  ('audit', 'PageViews', 'Page', 'page_views', 'page', 5, 0),
  ('audit', 'PageViews', 'UserAgent', 'page_views', 'user_agent', 6, 0),
  ('audit', 'PageViews', 'SessionID', 'page_views', 'session_id', 7, 0);
