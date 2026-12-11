import type { Env } from '../env.js'

/** Same statements as migrations/0059_genealogy.sql (with 0062's dropped living-person triggers), run on first use so preview databases work before the migration is applied. */
export const GENEALOGY_SCHEMA: readonly string[] = [
  "CREATE TABLE IF NOT EXISTS gen_trees (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, name TEXT NOT NULL, root_person_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS gen_places (id TEXT PRIMARY KEY, city TEXT, county TEXT, state TEXT, country TEXT, lat REAL, lon REAL, geonames_id INTEGER)",
  "CREATE TABLE IF NOT EXISTS gen_persons (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, sex TEXT CHECK (sex IN ('M','F','U')), birth_year INTEGER, birth_year_est INTEGER NOT NULL DEFAULT 0, death_year INTEGER, living INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('confirmed','candidate')), known_for TEXT, photo_key TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS gen_names (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('birth','married','alias')), given TEXT, middle TEXT, surname TEXT, folded TEXT NOT NULL, dm_codes TEXT NOT NULL, mp_codes TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS gen_sources (id TEXT PRIMARY KEY, provider TEXT NOT NULL CHECK (provider IN ('wikitree','locgov','wikidata','user')), external_id TEXT, url TEXT, title TEXT, citation TEXT, retrieved_at INTEGER NOT NULL, raw_key TEXT)",
  "CREATE TABLE IF NOT EXISTS gen_events (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('birth','death','marriage','residence','census','military','immigration','burial','occupation')), year INTEGER, date_text TEXT, place_id TEXT, detail TEXT, source_id TEXT)",
  "CREATE TABLE IF NOT EXISTS gen_edges (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('parent_of','spouse_of')), confidence REAL NOT NULL, status TEXT NOT NULL CHECK (status IN ('confirmed','candidate','rejected')), created_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS gen_evidence (id TEXT PRIMARY KEY, subject_id TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, source_id TEXT NOT NULL, weight REAL NOT NULL, span_start INTEGER, span_end INTEGER)",
  "CREATE TABLE IF NOT EXISTS gen_match_queue (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, person_a TEXT NOT NULL, person_b TEXT NOT NULL, score REAL NOT NULL, reasons TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','merged','rejected')))",
  "CREATE TABLE IF NOT EXISTS gen_jobs (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, person_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed')), attempts INTEGER NOT NULL DEFAULT 0, next_run_at INTEGER NOT NULL, last_error TEXT)",
  "CREATE INDEX IF NOT EXISTS gen_names_surname ON gen_names(surname)",
  "CREATE INDEX IF NOT EXISTS gen_names_dm ON gen_names(dm_codes)",
  "CREATE INDEX IF NOT EXISTS gen_names_person ON gen_names(person_id)",
  "CREATE INDEX IF NOT EXISTS gen_persons_tree ON gen_persons(tree_id)",
  "CREATE INDEX IF NOT EXISTS gen_edges_from ON gen_edges(tree_id, from_id)",
  "CREATE INDEX IF NOT EXISTS gen_edges_to ON gen_edges(tree_id, to_id)",
  "CREATE INDEX IF NOT EXISTS gen_events_person ON gen_events(person_id, year)",
  "CREATE INDEX IF NOT EXISTS gen_evidence_subject ON gen_evidence(subject_id)",
  "CREATE INDEX IF NOT EXISTS gen_jobs_next ON gen_jobs(status, next_run_at)",
  "DROP TRIGGER IF EXISTS gen_living_no_known_for",
  "DROP TRIGGER IF EXISTS gen_living_no_known_for_insert",
  "DROP TRIGGER IF EXISTS gen_living_no_known_for_flip",
  "DROP TRIGGER IF EXISTS gen_living_no_events",
]

/** Same statements as migrations/0063_genealogy_bridge.sql (except its pc_image_jobs column, which pc-jobs.ts adds): web records, review conflicts. */
export const GENEALOGY_BRIDGE_SCHEMA: readonly string[] = [
  "CREATE TABLE IF NOT EXISTS gen_records (id TEXT PRIMARY KEY, path TEXT NOT NULL, url TEXT NOT NULL, host TEXT NOT NULL, publisher TEXT NOT NULL, source_type TEXT NOT NULL, title TEXT, published_year INTEGER, excerpt TEXT, retrieved_at INTEGER NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS gen_records_url ON gen_records(url)",
  "CREATE TABLE IF NOT EXISTS gen_conflicts (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, person_id TEXT NOT NULL, other_id TEXT, field TEXT NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','resolved','dismissed')), created_at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS gen_conflicts_tree ON gen_conflicts(tree_id, status)",
]

/** gen_jobs gains the `waiting` status (a job parked on the PC). SQLite cannot change a CHECK, so the table is rebuilt with the same columns. */
export const GEN_JOBS_WAITING_REBUILD: readonly string[] = [
  "CREATE TABLE gen_jobs_v2 (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, person_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('queued','running','waiting','done','failed')), attempts INTEGER NOT NULL DEFAULT 0, next_run_at INTEGER NOT NULL, last_error TEXT)",
  "INSERT INTO gen_jobs_v2 (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) SELECT id, tree_id, person_id, kind, status, attempts, next_run_at, last_error FROM gen_jobs",
  "DROP TABLE gen_jobs",
  "ALTER TABLE gen_jobs_v2 RENAME TO gen_jobs",
  "CREATE INDEX IF NOT EXISTS gen_jobs_next ON gen_jobs(status, next_run_at)",
  "CREATE INDEX IF NOT EXISTS gen_jobs_person ON gen_jobs(person_id)",
]

const ready = new WeakMap<object, Promise<void>>()

async function upgrade(env: Pick<Env, 'DB'>) {
  await env.DB.batch([...GENEALOGY_SCHEMA, ...GENEALOGY_BRIDGE_SCHEMA].map(sql => env.DB.prepare(sql)))
  const jobs = await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'gen_jobs'").first<{ sql: string }>()
  if (jobs && !jobs.sql.includes("'waiting'")) await env.DB.batch(GEN_JOBS_WAITING_REBUILD.map(sql => env.DB.prepare(sql)))
}

export function ensureGenealogyTables(env: Pick<Env, 'DB'>) {
  let pending = ready.get(env.DB)
  if (!pending) {
    pending = upgrade(env).catch(error => { ready.delete(env.DB); throw error })
    ready.set(env.DB, pending)
  }
  return pending
}
