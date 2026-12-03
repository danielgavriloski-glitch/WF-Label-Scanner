CREATE TABLE report_deliveries (
 id TEXT PRIMARY KEY, recipient TEXT NOT NULL, report_month TEXT NOT NULL, date_from TEXT NOT NULL, date_to TEXT NOT NULL,
 delivered_at TEXT NOT NULL, rows_json TEXT NOT NULL
);
CREATE INDEX report_deliveries_recipient ON report_deliveries(recipient,delivered_at);
