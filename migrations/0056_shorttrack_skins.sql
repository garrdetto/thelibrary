CREATE TABLE IF NOT EXISTS shorttrack_skins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  layout TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  palette TEXT NOT NULL,
  type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS shorttrack_skins_user_idx ON shorttrack_skins (user_id, created_at);

CREATE TABLE IF NOT EXISTS shorttrack_garages (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE pc_image_jobs ADD COLUMN kind TEXT;
ALTER TABLE pc_image_jobs ADD COLUMN paint TEXT;
