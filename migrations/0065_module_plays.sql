-- Module plays: one row per module, day (UTC, YYYY-MM-DD) and account, counting how many times that account opened the module that day.
-- Written by POST /api/module-plays when a module opens in the hub; read by the admin Control center for its most-played ranking.
-- src/server/module-tuning.ts also creates this table on first use.
CREATE TABLE IF NOT EXISTS module_plays (
  module TEXT NOT NULL,
  day TEXT NOT NULL,
  user_id TEXT NOT NULL,
  plays INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (module, day, user_id)
);
CREATE INDEX IF NOT EXISTS module_plays_day ON module_plays (day);
