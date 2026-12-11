-- LyricLord Generator System Rules: one row of writing rules per user, applied to every LyricLord request.
-- src/server/lyric-rules.ts also creates this table on first use.
CREATE TABLE IF NOT EXISTS lyric_rules (
  user_id TEXT PRIMARY KEY,
  rules TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
