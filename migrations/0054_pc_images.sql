CREATE TABLE IF NOT EXISTS pc_image_jobs (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL,
  aspect TEXT NOT NULL,
  engine TEXT NOT NULL DEFAULT 'claude',
  count INTEGER NOT NULL,
  status TEXT NOT NULL,
  note TEXT,
  error TEXT,
  images TEXT NOT NULL DEFAULT '[]',
  cost_usd REAL,
  host TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  heartbeat_at INTEGER,
  finished_at INTEGER
);

CREATE INDEX IF NOT EXISTS pc_image_jobs_status_idx ON pc_image_jobs (status, created_at);

CREATE TABLE IF NOT EXISTS pc_bridge_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
