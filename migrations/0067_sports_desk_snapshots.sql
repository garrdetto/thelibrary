-- Kalshi Pro Analyzer: last traded price of every market the page reads, at most every five minutes per series, kept three days.
-- The analyzer's trending feed compares the price now with the price about an hour ago. src/server/routes/sports-desk.ts also creates this table on first use.
CREATE TABLE IF NOT EXISTS sports_desk_snapshots (
  ticker TEXT NOT NULL,
  series TEXT NOT NULL,
  at INTEGER NOT NULL,
  last REAL,
  PRIMARY KEY (ticker, at)
);
CREATE INDEX IF NOT EXISTS sports_desk_snapshots_series ON sports_desk_snapshots (series, at);
