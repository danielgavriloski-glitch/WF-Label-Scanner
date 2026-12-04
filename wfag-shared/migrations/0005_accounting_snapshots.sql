-- Additive only: existing hours, goods, credentials and sent reports stay intact.
CREATE TABLE hours_metadata (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), payload TEXT NOT NULL,
 revision INTEGER NOT NULL, synced_at TEXT NOT NULL
);
CREATE TABLE hours_sync_batches (
 revision INTEGER PRIMARY KEY, parts INTEGER NOT NULL, total_rows INTEGER NOT NULL,
 metadata TEXT, created_at INTEGER NOT NULL, commit_token TEXT
);
CREATE TABLE hours_sync_parts (
 revision INTEGER NOT NULL, part INTEGER NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(revision,part)
);
CREATE TABLE hours_sync_rows (
 revision INTEGER NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL,
 PRIMARY KEY(revision,day)
);
