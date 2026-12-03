CREATE TABLE login_keys (digest TEXT PRIMARY KEY, user_id TEXT NOT NULL);
CREATE TABLE sessions (digest TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires);
