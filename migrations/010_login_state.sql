-- One-time login codes (email sign-in). Only a hash is stored. Rows are deleted on use, expiry or too many tries.
CREATE TABLE login_codes (
  email      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL          -- ms since epoch
);

-- Short-lived counters: password lockout (pw_fail:<email>, 15 min) and one code request a minute (otp_rl:<email>).
CREATE TABLE throttle (
  key        TEXT PRIMARY KEY,
  count      INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);

-- One-time password setup links (requestRegister), stored by hash.
CREATE TABLE setup_links (
  link_hash  TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  next       TEXT,
  expires_at INTEGER NOT NULL
);
