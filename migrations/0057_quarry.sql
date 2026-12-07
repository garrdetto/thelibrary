-- Quarry learning module: per-account profile, admin outfit schemes, and the shared world's saved state
CREATE TABLE IF NOT EXISTS quarry_profiles (user_id TEXT PRIMARY KEY, progress TEXT, look TEXT, outfit TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS quarry_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS quarry_bricks (idx INTEGER PRIMARY KEY, data BLOB NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS quarry_machines (idx INTEGER PRIMARY KEY, owner TEXT, pose TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS quarry_accounts (key TEXT PRIMARY KEY, name TEXT NOT NULL, last_seen INTEGER NOT NULL);
