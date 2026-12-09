-- Quarry Works: companies (shared stockpile, plant and bank), processing-plant ledgers and tunnel fixtures.
-- The QuarryWorld Durable Object also creates these if they are missing.
CREATE TABLE IF NOT EXISTS quarry_companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  tag TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  earned REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS quarry_company_members (
  key TEXT PRIMARY KEY,
  company_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  contributed REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS quarry_company_members_company ON quarry_company_members (company_id);
CREATE TABLE IF NOT EXISTS quarry_ledgers (
  owner TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
-- Tunnel fixtures (ground-support arches and mine lamps) as their `U` state lines, one per spot.
CREATE TABLE IF NOT EXISTS quarry_fixtures (
  key TEXT PRIMARY KEY,
  line TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
