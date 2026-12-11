# Genealogy

The owner-only family tree research module at `/genealogy`. Build spec: `docs/superpowers/specs/2026-12-11-genealogy-engine.md`. Keep this file current; not AGENTS.md.

## Access and the switch

- `library_settings` key `genealogy.enabled` (`"1"` = on; missing or anything else = off). The owner flips it in the admin console Overview (`src/components/admin/GenealogyFlag.tsx`, `/api/genealogy-flag`, owner-only POST). While it is off only the owner gets an answer from `/api/genealogy-flag`; once on, administrators get `{enabled, owner}` so the Overview links to the page.
- Off, or a viewer who is not an administrator: `/genealogy` (checked in `src/server.ts` before TanStack Start renders, re-rendered as the site's own not-found page) and every `/api/genealogy` and `/api/genealogy/*` path (prefix match in `src/server/api.ts`) answer exactly like an unknown address (`{"error":"Not found."}`, 404). `genealogyViewer` in `src/server/genealogy/flag.ts` is the single check.
- Trees belong to the administrator who made them (`gen_trees.owner_user_id`); another administrator's tree id is a 404.

## Privacy rules (hard requirements, tested in `scripts/genealogy/privacy.test.ts`)

- `isLiving(person, events, currentYear)` in `src/lib/genealogy/living.ts` is the only place living is decided: no death year and no death event, and a birth year unknown or less than 100 years ago. A burial without a death record does not count. The store recomputes `gen_persons.living` with it on every change (`refreshLiving`).
- No research job is created for a living person: `enqueueResearch` / `enqueueFollowUp` in `src/server/genealogy/jobs.ts` check `isLiving` from the stored rows and refuse.
- Living people are placeholders (`toLivingPlaceholder`): names, sex, relationship and the naming source. `addEvent` drops any event about a living person that comes from an automated source (a `death` event from a source flips them to deceased first), and the D1 trigger `gen_living_no_events` rejects it as a backstop. What the admin types in (provider `user`) is kept.
- `known_for` is null while living: `setKnownFor` refuses, `refreshLiving` clears it, and three triggers reject it (insert, update of `known_for`, update of `living`). Snapshots also blank it.
- Places are city, county, state and country only (`cityLevelPlace`, `looksLikeStreetAddress`); the API refuses street addresses, PO boxes and postcodes in place fields.
- No images are fetched; every card uses `public/images/genealogy/no-photo.svg` (96 x 96 CSS px, 192 px asset).

## Code

- Pure, renderer-free logic in `src/lib/genealogy/`: `types.ts`, `living.ts`, `phonetics.ts` (NFKD fold with both umlaut renderings, Daitch–Mokotoff with every branch, Double Metaphone from the `double-metaphone` package, Jaro–Winkler, nicknames).
- Server in `src/server/genealogy/`: `schema.ts` (the migration's statements, run on first use per database), `flag.ts`, `store.ts` (all D1 reads and writes), `jobs.ts` (job queue, backoff 30 s, 2 min, 10 min, 1 h, 6 h, five attempts).
- API `src/server/routes/genealogy.ts`: GET `/api/genealogy/access`, `/api/genealogy/trees`, `/api/genealogy/tree?id=` (the whole `TreeSnapshot`); POST `/api/genealogy/action` with a Zod discriminated union (`create-tree`, `rename-tree`, `delete-tree`, `set-root`, `add-person` with an optional relation, `update-person`, `delete-person`, `add-relationship` (kind is what `personId` is to `otherId`), `set-edge-status`, `delete-edge`, `add-event` with an optional user source, `delete-event`). Every POST checks same origin.
- Page `src/routes/genealogy.tsx`; UI in `src/components/genealogy/` (`GenealogyApp.tsx`, `useTree.ts`, `api.ts`, `PersonPanel.tsx`, `PersonEditor.tsx`, `genealogy.css` with `gn-` classes on the site tokens).
- D1 tables (migration `0059_genealogy.sql`): `gen_trees`, `gen_persons`, `gen_names`, `gen_places`, `gen_events`, `gen_edges` (`parent_of` from parent to child, `spouse_of`), `gen_sources`, `gen_evidence`, `gen_match_queue`, `gen_jobs`. `owner_user_id` is TEXT because `users.id` is.
- Tests: `scripts/genealogy/*.test.ts` run by `tsx --test` in `test:4`; `scripts/genealogy/d1.ts` is an in-memory D1 on `node:sqlite` with signed-in owner, admin and member sessions.
