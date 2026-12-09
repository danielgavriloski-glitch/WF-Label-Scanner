-- Additive, and only new committed events are queued.
CREATE TABLE IF NOT EXISTS goods_push_subscriptions (
 endpoint TEXT PRIMARY KEY,
 session_digest TEXT NOT NULL REFERENCES sessions(digest) ON DELETE CASCADE,
 p256dh TEXT NOT NULL,
 auth TEXT NOT NULL,
 UNIQUE(session_digest,endpoint)
);
CREATE TABLE IF NOT EXISTS goods_push_deliveries (
 event_seq INTEGER NOT NULL,
 endpoint TEXT NOT NULL REFERENCES goods_push_subscriptions(endpoint) ON DELETE CASCADE,
 kind TEXT NOT NULL,
 created_ms INTEGER NOT NULL,
 due_ms INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,
 lease TEXT,
 PRIMARY KEY(event_seq,endpoint)
);
CREATE INDEX IF NOT EXISTS goods_push_due ON goods_push_deliveries(due_ms,event_seq);
CREATE INDEX IF NOT EXISTS goods_push_deliveries_endpoint ON goods_push_deliveries(endpoint);

CREATE TRIGGER IF NOT EXISTS goods_push_capture AFTER INSERT ON events
WHEN NEW.kind IN ('pickup_created','pickup_imported','pickup_edited','pickup_status','pickup_deleted')
BEGIN
 INSERT OR IGNORE INTO goods_push_deliveries (event_seq,endpoint,kind,created_ms,due_ms)
 SELECT NEW.seq, s.endpoint,
  CASE
   WHEN NEW.kind IN ('pickup_created','pickup_imported') THEN 'created'
   WHEN NEW.kind='pickup_deleted' THEN 'deleted'
   WHEN NEW.kind='pickup_status' AND json_valid(NEW.detail)
    AND json_extract(NEW.detail,'$.new')='Подигната' THEN 'picked'
   ELSE 'edited'
  END,
  unixepoch('now')*1000,unixepoch('now')*1000
 FROM goods_push_subscriptions s
 JOIN sessions a ON a.digest=s.session_digest AND a.expires>unixepoch('now')*1000
 WHERE a.user_id='wfag-owner' OR EXISTS (
   SELECT 1 FROM members m WHERE m.user_id=a.user_id AND m.role='colleague'
 );
END;
