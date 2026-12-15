-- Home Builder saved projects: one row per project, owned by an account. scene_json is the editable project document
-- (modules-src/homebuilder/shared/project.ts), capped at 1 MB. src/server/routes/homebuilder.ts also creates this table on first use.
CREATE TABLE IF NOT EXISTS homebuilder_projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  schema INTEGER NOT NULL,
  object_count INTEGER NOT NULL,
  scene_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS homebuilder_projects_user ON homebuilder_projects (user_id, updated_at);
