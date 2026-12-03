CREATE TABLE members (user_id TEXT PRIMARY KEY, email TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('colleague','accountant')));
CREATE TABLE invitations (digest TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('colleague','accountant')), expires INTEGER NOT NULL, claimed_by TEXT);
CREATE TABLE pickups (
 id TEXT PRIMARY KEY, location TEXT NOT NULL, description TEXT NOT NULL, contact TEXT NOT NULL, notes TEXT NOT NULL,
 status TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, subject TEXT NOT NULL, actor TEXT NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE hours (day TEXT PRIMARY KEY, payload TEXT NOT NULL, revision INTEGER NOT NULL);
CREATE TABLE sync_state (name TEXT PRIMARY KEY, revision INTEGER NOT NULL);
CREATE TABLE report_decisions (month TEXT PRIMARY KEY, decision TEXT NOT NULL, changed_at TEXT NOT NULL, remind_at TEXT);
