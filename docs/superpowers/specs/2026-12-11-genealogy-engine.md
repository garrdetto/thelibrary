# Genealogy Engine: build spec

Status: approved plan, ready to build. Owner-facing plan doc: https://claude.ai/artifact/MJFARNyyJniCkEAZqDVK4f

This spec is written so a Claude Code session can build the whole module end to end without asking the owner anything. Follow the repo's `CLAUDE.md` workflow (branch, checks, pull request, merge) for every phase.

## Kickoff prompt

Paste this into Claude Code in the `garrdetto/thelibrary` repo:

> Build the genealogy engine described in `docs/superpowers/specs/2026-12-11-genealogy-engine.md`. Work through phases 1 to 6 in order, one pull request per phase, following CLAUDE.md (branch `claude/genealogy-<phase>`, run the modules checks, fix every failure, squash-merge when `modules` passes, confirm the deploy). Use subagents for the four workstreams where their files don't overlap. Treat the "Privacy rules" section as hard requirements with tests. Don't stop to ask me anything; when something is ambiguous, choose the option that keeps living people more private and note it in the PR.

## Privacy rules (hard requirements)

These are not optional and each one has a test in `scripts/genealogy/privacy.test.ts`.

1. The engine researches deceased people only. A person is **living** when there is no death event and their birth year is unknown or within the last 100 years (`currentYear - birthYear < 100`). `src/lib/genealogy/living.ts` exports `isLiving(person, events, currentYear)` and is the only place this is decided.
2. No research job (`gen_jobs`) is ever created for a living person. The job enqueuer calls `isLiving` and refuses.
3. Living people appear only as placeholders: given name, middle name, surname(s), sex, relationship edge, and the source that named them. Any place, date, occupation, organization, photo URL or other detail extracted about a living person is discarded before saving.
4. `known_for` is generated only for deceased people and must be null while `living = 1` (enforced in code and by a D1 trigger).
5. The engine never fetches or stores images. Every card shows `public/images/genealogy/no-photo.svg` (one silhouette, 96 x 96 CSS px). Admins may upload a photo manually (KV `genealogy-photo/<personId>`, served through an admin-checked endpoint).
6. No people-search, address, phone, email, household-directory, social-media or reverse-lookup sources, and no general web search. Only the connectors listed under "Sources".
7. Places are stored at city, county, state and country level only. No street addresses.
8. Location-radius filters apply only to historic events of deceased people. The Relatives Finder has no distance filter.
9. GEDCOM export leaves living placeholders out unless the admin ticks "include living placeholders".
10. Respect each source's terms: WikiTree's privacy levels as returned (never try to unlock private profiles), loc.gov rate limits, and no automated access to Find a Grave or FamilySearch.

## Access and feature flag

- New `library_settings` key `genealogy.enabled` (value `"1"` = on; missing or anything else = off). Owner-only toggle in the admin console (`src/components/admin/`), saved through the existing settings path.
- Flag off: `/genealogy` and every `/api/genealogy/*` path return a plain 404 identical to an unknown route. No nav link, no admin-console mention except the toggle itself (owner only).
- Flag on: page and API require `isAdmin`. Non-admins get the same 404.
- Tests: flag off returns 404 for admin and non-admin; flag on returns 404 for non-admin and 200 for admin.

## File map

| Layer | Path |
| --- | --- |
| Route | `src/routes/genealogy.tsx` |
| UI | `src/components/genealogy/` (`GenealogyApp.tsx`, `TreeChart/`, `PersonCard.tsx`, `PersonSearch.tsx`, `tabs/Explorer.tsx`, `tabs/Related.tsx`, `tabs/Relatives.tsx`, `tabs/MigrationMap.tsx`, `tabs/Timeline.tsx`, `SourceDrawer.tsx`, `ReviewQueue.tsx`) plus `CLAUDE.md` importing `docs/agents/genealogy.md` |
| Pure logic | `src/lib/genealogy/` (`types.ts`, `living.ts`, `phonetics.ts`, `score.ts`, `kinship.ts`, `layout.ts`, `gedcom.ts`, `history-context.json`) |
| API | `src/server/routes/genealogy.ts`, registered in `src/server/api.ts` |
| Server internals | `src/server/genealogy/` (`store.ts`, `jobs.ts`, `extract.ts`, `summaries.ts`, `research-do.ts`, `limiter.ts`, `sources/wikitree.ts`, `sources/locgov.ts`, `sources/wikidata.ts`, `sources/geonames.ts`) |
| Migration | `migrations/0059_genealogy.sql` (use the next free number if 0059 is taken) |
| Durable Object | class `GenealogyResearch`, binding `GENEALOGY_RESEARCH`, wrangler migration tag `genealogy-research-v1` (`new_sqlite_classes`), exported from `src/server.ts` |
| Tests | `scripts/genealogy/*.test.ts`, appended to `test:4` via `tsx --test` |
| Docs | `docs/agents/genealogy.md` (new), a row in the AGENTS.md "Where things are" table, the new tables and KV keys in `docs/agents/data.md` |

Keep provider calls and D1 imports out of client modules. Validate every request body with Zod. Server relative imports use `.js` extensions.

## Schema (`0059_genealogy.sql`)

```sql
CREATE TABLE gen_trees (id TEXT PRIMARY KEY, owner_user_id INTEGER NOT NULL, name TEXT NOT NULL, root_person_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE gen_places (id TEXT PRIMARY KEY, city TEXT, county TEXT, state TEXT, country TEXT, lat REAL, lon REAL, geonames_id INTEGER);
CREATE TABLE gen_persons (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, sex TEXT CHECK (sex IN ('M','F','U')), birth_year INTEGER, birth_year_est INTEGER NOT NULL DEFAULT 0, death_year INTEGER, living INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('confirmed','candidate')), known_for TEXT, photo_key TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE gen_names (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('birth','married','alias')), given TEXT, middle TEXT, surname TEXT, folded TEXT NOT NULL, dm_codes TEXT NOT NULL, mp_codes TEXT NOT NULL);
CREATE TABLE gen_sources (id TEXT PRIMARY KEY, provider TEXT NOT NULL CHECK (provider IN ('wikitree','locgov','wikidata','user')), external_id TEXT, url TEXT, title TEXT, citation TEXT, retrieved_at INTEGER NOT NULL, raw_key TEXT);
CREATE TABLE gen_events (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('birth','death','marriage','residence','census','military','immigration','burial','occupation')), year INTEGER, date_text TEXT, place_id TEXT, detail TEXT, source_id TEXT);
CREATE TABLE gen_edges (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('parent_of','spouse_of')), confidence REAL NOT NULL, status TEXT NOT NULL CHECK (status IN ('confirmed','candidate','rejected')), created_at INTEGER NOT NULL);
CREATE TABLE gen_evidence (id TEXT PRIMARY KEY, subject_id TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, source_id TEXT NOT NULL, weight REAL NOT NULL, span_start INTEGER, span_end INTEGER);
CREATE TABLE gen_match_queue (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, person_a TEXT NOT NULL, person_b TEXT NOT NULL, score REAL NOT NULL, reasons TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','merged','rejected')));
CREATE TABLE gen_jobs (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, person_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed')), attempts INTEGER NOT NULL DEFAULT 0, next_run_at INTEGER NOT NULL, last_error TEXT);
CREATE INDEX gen_names_surname ON gen_names(surname);
CREATE INDEX gen_names_dm ON gen_names(dm_codes);
CREATE INDEX gen_edges_from ON gen_edges(tree_id, from_id);
CREATE INDEX gen_edges_to ON gen_edges(tree_id, to_id);
CREATE INDEX gen_events_person ON gen_events(person_id, year);
CREATE INDEX gen_jobs_next ON gen_jobs(status, next_run_at);
CREATE TRIGGER gen_living_no_known_for BEFORE UPDATE OF known_for ON gen_persons WHEN NEW.living = 1 AND NEW.known_for IS NOT NULL BEGIN SELECT RAISE(ABORT, 'living person'); END;
CREATE TRIGGER gen_living_no_events BEFORE INSERT ON gen_events WHEN (SELECT living FROM gen_persons WHERE id = NEW.person_id) = 1 AND NEW.source_id IS NOT NULL AND (SELECT provider FROM gen_sources WHERE id = NEW.source_id) <> 'user' BEGIN SELECT RAISE(ABORT, 'living person'); END;
```

Also create the tables on first use (same pattern as GSPro) so preview databases work before the migration is applied. Raw source responses go to KV `genealogy/raw/<sha256>` with a 90-day TTL.

## Sources

| Source | Endpoint | Use | Limits |
| --- | --- | --- | --- |
| WikiTree | `https://api.wikitree.com/api.php` (`getPeople`, `getAncestors`, `getRelatives`, `getDescendants`), with `appId=thelibrary-genealogy` | Public profiles of deceased people and their parents, spouses, children | 200 requests per minute per user; limiter set to 160. Private profiles: accept what is returned, never retry to unlock |
| loc.gov (Chronicling America) | `https://www.loc.gov/collections/chronicling-america/?fo=json` | Historic obituaries, marriage notices, mentions; OCR text for extraction | Follow https://www.loc.gov/apis/json-and-yaml/working-within-limits/ ; limiter at 80% of the published rate; queries over 100,000 results are rejected, so always add `dates` |
| Wikidata | `https://query.wikidata.org/sparql` | Notable deceased ancestors | Descriptive User-Agent, cache results |
| GeoNames | `http://api.geonames.org/searchJSON` with optional `GEONAMES_USERNAME` | City to lat/lon for the map | Cache in `gen_places`; with no username, places stay unmapped |
| User | admin entry form | FamilySearch record IDs, Find a Grave memorial links and facts, family knowledge | No automated access to those sites |

Before shipping each connector, confirm parameter names against the live docs and record a fixture response in `scripts/genealogy/fixtures/` so tests never hit the network.

## Research loop (`GenealogyResearch` Durable Object)

- One instance per tree (`idFromName(treeId)`), driven by `alarm()`. Each alarm drains up to 20 jobs, then reschedules (1 s while jobs are queued, idle otherwise).
- Job kinds: `wikitree-person`, `wikitree-relatives`, `locgov-obituary`, `locgov-marriage`, `locgov-mentions`, `extract`, `summarize`, `geocode`.
- `enqueue(personId)` creates jobs only when `isLiving` is false. New people found through a job (parents, spouses, children, siblings) are saved, classified, and enqueued only if deceased.
- Backoff on failure: 30 s, 2 min, 10 min, 1 h, 6 h; status `failed` after 5 attempts.
- Pivoting the tree in the UI posts `expand` for the new root, which enqueues its unexplored deceased relatives.

loc.gov query templates (deceased only, one per surname variant, always with `dates` and `fo=json&c=50`):

1. Obituary: `q="<Given> <Surname>"` plus `dates=<death_year>/<death_year+1>` and the state facet.
2. Married woman: `q="Mrs. <Husband given> <Surname>"`, same window.
3. Marriage notice: `q="<Surname>" married`, window age 18 to 40.
4. Mentions: `q="<Given> <Surname>"` across the lifespan.

## Name normalization (`phonetics.ts`)

1. NFKD fold, strip marks and punctuation, lowercase. Umlauts produce both renderings (`ö` gives `oe` and `o`; same for `ä`, `ü`; `ß` gives `ss`).
2. Daitch-Mokotoff Soundex (full rule table, all branches) and Double Metaphone codes for every folded variant; stored space-separated in `gen_names`.
3. Candidate when any code is shared; rank by Jaro-Winkler on folded strings.
4. Test: `Stoegbauer`, `Stegbauer`, `Steckbauer` and `Stögbauer` are all mutual candidates; `Steinberg` is not a candidate for `Stoegbauer`.
5. Admin can confirm or reject a variant per surname family; confirmed variants are added to queries.

## Extraction and summaries

- `extract.ts`: OCR text to Gemini `gemini-3-flash-preview` through `src/server/gemini.ts` with a Zod schema: `deceased {given, middle, surname, maidenName, deathDate, age, birthPlace, burialPlace, occupation, military[], organizations[]}`, `parents[]`, `spouses[]`, `children[]`, `siblings[]`, `survivors[] {name, relationship}`. Each field carries `spanStart`/`spanEnd` into the OCR text; fields without spans are dropped.
- Survivors and any other likely-living person keep only `{name, relationship}`; everything else about them is discarded before the store is called (rule 3).
- `summaries.ts`: 2 to 3 lines for deceased people from their `gen_evidence` rows only. The prompt returns sentences with `sourceIds`; the server drops any sentence whose ids aren't in that person's evidence.
- Never expose provider errors or keys; follow the site's platform rules.

## Scoring (`score.ts`)

Same-person score (additive):

| Signal | Points |
| --- | --- |
| Surname phonetic match / exact folded | +2 / +3 |
| Given exact / initial or nickname / conflict | +2 / +1 / -3 |
| Middle initial match / conflict | +1 / -3 |
| Birth year diff 0 / 1-2 / 3-5 / >5 | +2 / +1 / 0 / -4 |
| Same city / county / state | +1.5 / +1 / +0.5 |
| Each shared parent or spouse name | +2 |
| Each extra independent source (max +2) | +0.5 |

Hard rejects: mother <12 or >55 or father <14 or >80 at birth; child born after mother's death or >10 months after father's; parent born same year or after child; marriage before 13; ancestor cycle (DFS on insert); birth years >10 apart in a same-person match.

Soft flags (-1 each): mother 45-55; spouses >25 years apart; lifespan >105; parent and child >500 km apart in the same year with no move event.

Actions: >=8 with >=2 independent sources: auto-merge, confirmed. 4 to 8, or >=8 with one source: candidate plus review queue. <4: drop and log reasons.

Calibrate in phase 2 with about 300 labeled pairs from public WikiTree profiles (`scripts/genealogy/fixtures/pairs.json`); target under 2% false auto-merges.

## Kinship (`kinship.ts`)

- Edges: `parent_of` (step up = child to parent, step down = parent to child) and `spouse_of`.
- Constrained BFS with states UP and DOWN: UP may go up (u+1) or down (d+1, switch to DOWN); DOWN may only go down; a spouse step (m+1, at most 2) starts a new UP segment. Signature per segment `(u, d)`.
- Labels: (u,0) parent, grandparent, great x(u-2); (0,d) child, grandchild, great x(d-2); (1,1) sibling or half-sibling; (u>=2,1) aunt/uncle, great x(u-2); (1,d>=2) niece/nephew, grand x(d-2); (u>=2,d>=2) cousin with degree `min(u,d)-1` and removed `|u-d|`. Half relationships when the lowest common ancestor is one person rather than a couple. Sex-specific words when sex is known.
- Marriage bridges: in-law (spouse's sibling, sibling's spouse, child's spouse, spouse's parent), step (spouse's child who is not your child), co-parent-in-law; otherwise a readable chain.
- `relationshipsFrom(rootId)`: one BFS, O(N+E), returns the shortest signature per person; under 50 ms for 20,000 people.
- `pathsBetween(a, b, maxGen = 12)`: bidirectional BFS returning all distinct shortest paths with their lowest common ancestors and the weakest edge confidence.
- Fixture family of about 60 people (half-siblings, double first cousins, a cousin marriage, a remarriage with stepchildren, 3rd cousins twice removed) with expected labels for every pair.

## UI

- Route `/genealogy`, tabs in the URL hash (`#explorer`, `#related`, `#relatives`, `#map`, `#timeline`). Use the site CSS tokens; loading, empty and error states everywhere; reduced motion; keyboard control.
- Chart: SVG with viewport culling, pan and zoom by pointer, wheel and pinch. Layout lanes by generation `d - u`; spouses share their partner's lane; center lane order from middle out: root, spouses, siblings by birth year, first cousins grouped under their parents; ancestors above with paternal left and maternal right; descendants below under their parents; Walker-style packing per lane, then overlap resolution; lane gap 320 px.
- Card 220 x 280: no-photo silhouette 96 x 96 at the top, full name with maiden name in parentheses, lifespan or "Living", city, relationship label to the current root, known-for lines (deceased) or "Private" (living), confidence badge and source count. Candidate edges dashed. Zoom levels: full card, half-size silhouette and name, dot with name on hover.
- Click pivots: recompute layout, animate 400 ms (instant with reduced motion), relabel, post `expand`. Hover highlights the path to root. Double click opens the source drawer. Arrow keys move to parent, child, sibling; Enter pivots; Esc closes.
- Export: SVG, PNG at 2x and 4x, GEDCOM 5.5.1 (rule 9).
- Tab 2: two identical `PersonSearch` panels (same fields as the main search bar), Run, list of paths with labels both ways, weakest link and evidence per hop, and a mini swimlane of only the connecting people with the common ancestors highlighted.
- Tab 3: table plus subtree; filters kinship type, surname, paternal or maternal, generation, birth-year range, living or deceased, minimum confidence; a bridge-ancestor column.
- Tab 4: d3-geo (add `d3-geo` and `topojson-client` as dependencies; bundle `world-atlas` and `us-atlas` TopoJSON, never load from a CDN), event dots and birth-to-death arcs coloured by surname, year slider 1850 to present with play, pause and speed, branch toggles.
- Tab 5: decade bands, one lane per branch, event chips linking to sources, loc.gov excerpts (OCR snippet plus link), and background events from the hand-written `history-context.json` filtered by region.
- Search bar: last name required; first name, middle initial, birth year plus or minus range, city and state, and a mile radius that filters historic event places. Searching seeds deceased matches into the tree and queues research for them.

## Phases and acceptance checks

1. Foundation: migration, flag, 404 behaviour, `living.ts`, store, manual add/edit person and relationship forms, no-photo asset, docs. Checks: flag tests, privacy tests 1 to 4 and 7.
2. Resolution core: `phonetics.ts`, `score.ts`, merge queue, `kinship.ts`, calibration set. Checks: phonetics, scoring and kinship suites green; false auto-merge rate under 2% on the calibration set.
3. Tree Explorer: layout, chart, cards, pivot, source drawer, export, review queue UI. Checks: `pnpm gate`-style Playwright smoke of `/genealogy` with a 500-person fixture: no console errors, pivot under 100 ms on desktop, keyboard path works.
4. Research engine: limiter, WikiTree and loc.gov connectors, Durable Object loop, extraction, summaries, geocoding. Checks: fixture-driven run of 5 generations produces no living-person details (privacy tests 2, 3, 5, 6, 10), backoff works, limiter never exceeds its rate in a simulated burst.
5. Tabs 2 to 5. Checks: each tab's empty, loading and error states render; Tab 2 returns the expected labels on the kinship fixture; map slider filters correctly; timeline shows sources.
6. Hardening: rate tuning, docs (`docs/agents/genealogy.md`, `data.md`, AGENTS.md row), final PR, merge, confirm `Workers Builds: thelibrary` succeeds on `main`, then turn nothing on: the flag stays off until the owner switches it.

## Out of scope

People-search or contact data of any kind, automated photo collection, social media, general web search, DNA matching, and write-back to any external site.

## Addendum, 2026-12-11: single-phase rewrite (PC bridge research)

This addendum replaces the earlier search and research sections where they disagree. Current behaviour is documented in `docs/agents/genealogy.md`, "One search builds the tree" and "PC bridge research".

- **Search form.** One form for anyone, living or deceased, by name, life years with ranges, city-level birthplace and up to 10 known relatives. `find-online` answers `{matches, note, bridgeJobId, bridgeOnline}`: WikiTree at once, a PC search job queued (even while the PC is offline), and server web search when the PC cannot research. The page polls the PC job every 3 s for up to 10 minutes, paused while hidden. "Build tree" accepts a WikiTree key or `bridge:<jobId>:<i>`.
- **Display.** A living person shows the birth year only; a possible minor (living and born under 18 years ago, or with no birth year and a parent born under 50 years ago) shows only "Living", is never researched, and is exported as a name only.
- **Research.** Person research runs on the owner's PC through Codex with live web search (worker 1.3.0, Codex 0.172.0 or later), with an hourly budget, a 200-job cap and a pause on usage limits. Answers are checked against a contract, the source policy (no people-search, social or login-walled sites) and the domains Codex actually opened, on the PC and again on the server.
- **Verification.** Verified needs two independent sources or the cross-check; generation gaps and third parents are checked; disagreements go to a conflict queue instead of being merged. Cards show Verified / Candidate / Conflict and the research status.
- **Addresses** are never displayed, stored, exported or logged.
- **Deferred:** DPLA, NARA, Trove, DigitalNZ and Europeana (no API keys yet). The Bing Web Search API is not used (retired in 2025).
- **Decisions taken for privacy** (listed in the pull request): possible minors are never sent out; grandparent and step relationships from research are not placed; a subject match under 0.6 adds nothing; Brave runs only with a model to read its results; the search jobs are tracked by the PC job rather than a separate gen job kind.
