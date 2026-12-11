import type { Env } from '../env.js'

/** Same statements as migrations/0059_genealogy.sql, run on first use so preview databases work before the migration is applied. */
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
  "CREATE TRIGGER IF NOT EXISTS gen_living_no_known_for BEFORE UPDATE OF known_for ON gen_persons WHEN NEW.living = 1 AND NEW.known_for IS NOT NULL BEGIN SELECT RAISE(ABORT, 'living person'); END",
  "CREATE TRIGGER IF NOT EXISTS gen_living_no_known_for_insert BEFORE INSERT ON gen_persons WHEN NEW.living = 1 AND NEW.known_for IS NOT NULL BEGIN SELECT RAISE(ABORT, 'living person'); END",
  "CREATE TRIGGER IF NOT EXISTS gen_living_no_known_for_flip BEFORE UPDATE OF living ON gen_persons WHEN NEW.living = 1 AND NEW.known_for IS NOT NULL BEGIN SELECT RAISE(ABORT, 'living person'); END",
  "CREATE TRIGGER IF NOT EXISTS gen_living_no_events BEFORE INSERT ON gen_events WHEN (SELECT living FROM gen_persons WHERE id = NEW.person_id) = 1 AND NEW.source_id IS NOT NULL AND (SELECT provider FROM gen_sources WHERE id = NEW.source_id) <> 'user' BEGIN SELECT RAISE(ABORT, 'living person'); END",
]

const ready = new WeakMap<object, Promise<void>>()

export function ensureGenealogyTables(env: Pick<Env, 'DB'>) {
  let pending = ready.get(env.DB)
  if (!pending) {
    pending = env.DB.batch(GENEALOGY_SCHEMA.map(sql => env.DB.prepare(sql))).then(() => undefined).catch(error => { ready.delete(env.DB); throw error })
    ready.set(env.DB, pending)
  }
  return pending
}
