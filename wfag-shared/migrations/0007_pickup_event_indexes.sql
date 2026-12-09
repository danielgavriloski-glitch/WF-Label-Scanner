-- Additive: existing goods, approvals, credentials and events remain untouched.
CREATE INDEX IF NOT EXISTS idx_pickup_events_subject ON events(subject, kind, seq DESC);
