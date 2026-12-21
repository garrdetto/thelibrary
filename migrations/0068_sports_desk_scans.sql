-- Kalshi Pro Analyzer: each administrator's last odds scan (when it ran and the contracts it flagged as underestimated), so the flags survive a reload.
-- src/server/routes/sports-desk.ts also creates this table on first use.
CREATE TABLE IF NOT EXISTS sports_desk_scans (
  user_id TEXT PRIMARY KEY,
  scanned_at INTEGER NOT NULL,
  flags_json TEXT NOT NULL
);
