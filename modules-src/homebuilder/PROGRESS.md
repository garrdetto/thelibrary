# Home Builder: progress record

Resumable log for Claude Code (implementation lead) and Codex (independent reviewer). Keep it short: decisions, phase status, verified commands, review findings, preview steps, next runnable step.

## Where the work lives

- Repository `garrdetto/thelibrary`, default branch `main`, every change by pull request (`modules` workflow must pass).
- Phase 1 branch `claude/homebuilder-phase1` (Phase 0 was `claude/homebuilder-build-mode`), worktree `C:\dev\thelibrary-homebuilder` (the main checkout `C:\dev\thelibrary` has unrelated uncommitted work; leave it alone).
- Module: `modules-src/homebuilder/` (private: `privateModuleIds`, grant `module:homebuilder`). Route on the site: `#module-homebuilder`; page `/modules/homebuilder.html`.
- Engine decision: `modules-src/homebuilder/docs/engine-decision.md`. Long plan: `ARCHITECTURE_PLAN.md`. Built-status doc: `docs/agents/modules/homebuilder.md`.

## Toolchain (verified on the owner's PC)

| Tool | Version | Where |
| --- | --- | --- |
| Emscripten | 7.0.1 | `C:\dev\emsdk` (beside the worktree, found automatically) |
| CMake / Ninja | pip user scripts | found by `scripts/homebuilder-wasm.mjs` |
| Node / pnpm | 22.23.5 / 10.34.10 | |
| Chrome | 159.0.8154.59 | GPU: NVIDIA GeForce RTX 4060 Laptop GPU, driver 610.78 |
| Codex CLI | 0.172.0 | signed in; reviews run with `codex exec --sandbox read-only` |
| Blender | 5.2 | `C:\Program Files\Blender Foundation\Blender 5.2` (Blender MCP not registered yet) |

## Phase status

| Phase | Status | Gate evidence |
| --- | --- | --- |
| Earlier milestones (M1 engine check, M2a PBR/IBL/cascades) | merged (#588, #589) | see `docs/agents/modules/homebuilder.md` |
| 0. Integration | gate passed; Codex: no blocking findings at 02bff6d3, follow-up nits fixed | account smoke 38/38 `.homebuilder-qa/2026-12-15T06-53-59/report.json` (hardware Chrome, RTX 4060; includes the site hub iframe), static 24/24; 20 doctest cases / 150 assertions; 8 TS contract tests |
| 1. Building editor | built; walls with mitred and T joins, hosted doors and windows, rooms from closed loops, four storeys, gable/hip/shed/flat roofs, Full / Cut away / Low / Hidden; furniture and decor (35 CC0 models: floor, wall and ceiling items, stacking, wall items follow and go with their wall). Gate checks added to the smoke (an L-shaped room drawn and resized by pointer, an opening and a chair kept through every wall view, a chair picked through a low wall). Still open: stairs between storeys, wall split/join, plan dimensions | 50 doctest cases / 18,399 assertions; 15 TS contract tests; static smoke 61/61 `.homebuilder-qa/2026-12-16T16-37-12` (hardware Chrome, RTX 4060, 0 validation errors, p50 8.0 ms at 1280×720 High with a furnished two-storey house) |
| 2. Lot and additions | slice 1 built: grading (raise, lower, flatten, smooth, level, slope; contours; walkout cut inside ground-floor rooms) and lawn mowing patterns and length. Next slices: decks with stairs and railings, curved driveway and paths, pool, plants, exterior catalog, door clearance | 54 doctest cases; 17 TS tests; smoke 73/73 `.homebuilder-qa` (hardware Chrome, RTX 4060, 0 validation errors) |
| 3. Realism and navigation | not started | |
| 4. Release | not started | |

## Decisions

- 2026-12-14: Resume the existing engine on `main` rather than start over; the brief's phases are layered on the M1/M2a renderer. Build Mode is the primary product, so the remaining M2b render work (glTF/KTX2, HDRI, SSAO, TAA) moves after the Phase 1 editor.
- 2026-12-14: Project document lives in C++ (`native/src/doc/`), serialised to JSON with yyjson. The page never edits geometry directly; it sends commands.
- 2026-12-14: Persistence follows the site's rules: account saves in D1 (`homebuilder_projects` from numbered migration `0064_homebuilder_projects.sql`, with a create-on-first-use fallback in the route; Codex 0a flagged first-use-only as a rule break), portable export/import file, and a local crash-recovery draft that is only a convenience copy.
- 2026-12-14: CPU picking against the document's derived shapes, not a GPU ID buffer (deterministic, testable, follows wall-visibility rules later).
- 2026-12-14: Single-threaded wasm; no COOP/COEP.
- 2026-12-15: Document cap 5,000 objects / 1,900,000 bytes of compact JSON so every valid document fits one D1 value (2 MB); worst case measured at 341 bytes per object. Revisit with compression if Phase 2 landscaping needs more.
- 2026-12-15: Exact undo: edits that create or delete keep the object order on both sides, every edit keeps `nextId` on both sides. Undo of an add frees its id again (safe: the new edit clears redo).
- 2026-12-15: Recovery drafts are keyed by an opaque per-account tag (SHA-256 of a domain string and the user id, from `/api/homebuilder-projects`); signed-out drafts are kept apart.
- 2026-12-15: Graphics default is Low (repo rule); the Graphics menu raises it per browser.
- 2026-12-15: Fixed a site bug that kept granted non-admins from opening any private module in the hub: the client re-hid the modules the server had unhidden.
- 2026-12-16: Phase 1 data model: one object record for every kind; walls are centrelines on a storey, openings live in a host wall by offset, roofs are parametric over a rectangle. Rooms and floors are derived, never stored, so they cannot disagree with the walls. Names are kept on blocks only (keeps the worst-case document, roofs, at 1.1 MB).
- 2026-12-16: Architecture geometry is rebuilt on the CPU from the whole document whenever a wall, opening or roof changes (milliseconds for a house); each part is a dynamic mesh slot the renderer re-uploads only when its bytes change. Wall views choose among three prebuilt heights per wall, so switching views or orbiting in cutaway costs nothing.
- 2026-12-16: Wall sides take the inside finish when a room lies on that side, so walls need no stored orientation.
- 2026-12-16: Drawing tools preview with an open engine transaction: one click is one undo step, Escape cancels, and saving or switching tools cancels a preview first.
- 2026-12-16: Furniture is an `item` object kind (schema 3, protocol 4: the record's last u32 is the catalog model). Free items stand on a level (x, z, height above the floor, yaw); wall items are hosted like openings (offset, height, side ±1) and move, refit and delete with their wall. The catalog is data: `scripts/homebuilder/asset-sources.json` lists Poly Haven CC0 models, `scripts/homebuilder/models.mjs` bakes them into one mesh file each plus per-part AVIF textures at 1K/2K, and generates `native/src/doc/Catalog.inc` from the same manifest so the engine and page agree model for model (a TS test checks it). Documents store the model key, not its index, so the catalog can be reordered.
- 2026-12-16: Model parts draw with their own UVs and a derivative tangent frame (no stored tangents), with no back-face culling (thin shells, leaves), alpha cut-out in the depth, shadow and colour passes, and the gloss rule applied to the texture roughness. Sizes are free within 0.5×–2× of the catalog size per axis. Pickable as the catalog box; hidden and unpickable on floors above the active one and, in cut-down views, when above the cut.
- 2026-12-16: The lot's ground is a height grid in the document (0.5 m, at most 129 × 129 samples, whole millimetres in JSON, absent while flat) rather than sculpted mesh: it saves small (the worst case still fits one D1 value with 5,000 objects), undoes exactly, and picking, grass and rendering all read the same numbers. The grid eases to level over 16 m past the lot so the edge never shows a cliff. Ground-floor rooms cut the ground away inside their outline in the shader (a dig map), so grading never has to know about walls.
- 2026-12-16: Lawn mowing is a document setting (pattern, length, stripe width, direction), drawn by leaning the grass blades and shifting the lawn texture's sheen per stripe, so the stripes change with the view like a real mown lawn.

## Verified commands

| Date | Command | Result |
| --- | --- | --- |
| 2026-12-16 | photoreal pass: `pnpm homebuilder:wasm`, `homebuilder:test`, `tsc -p modules-src/homebuilder`, `tsx --test scripts/homebuilder-tests.ts`, `node scripts/homebuilder-assets.mjs --check`, `pnpm assets:check` | wasm 462 KB current; 30 engine cases / 7300 assertions; TS 11/11; 74 asset files in step; 200 outputs up to date |
| 2026-12-16 | `node scripts/homebuilder-smoke.mjs` (photoreal) | 39/39, 682 ms to ready; the visible scene loaded 8 of 11 sets at 2048 (High) |
| 2026-12-16 | `node scripts/homebuilder-assets.mjs --upload` | 74 of 74 values in both FILES namespaces |
| 2026-12-16 | `pnpm build` (Windows) | stops at `railsetup: version.txt differs from the original` (CRLF checkout of an LF file, `core.autocrlf=true`); untouched by this branch, CI on Linux is the gate |
| 2026-12-14 | `node scripts/homebuilder-wasm.mjs --check` on `main` 8dbeca87 | passes (126 KB) |
| 2026-12-14 | `pnpm homebuilder:wasm` on `main` 8dbeca87 | byte-identical `.wasm`/`.mjs` to the committed build (reproducible) |
| 2026-12-15 | `pnpm homebuilder:test` | 15 cases, 93 assertions pass (Emscripten build, run in Node) |
| 2026-12-15 | `tsc -p modules-src/homebuilder/tsconfig.json` and `tsx --test scripts/homebuilder-tests.ts` | pass; 6/6 (protocol enum parity, finish order, 40-byte record, truncated events, project file, PNG row packing) |
| 2026-12-15 | `pnpm homebuilder:wasm` then `--check` | release wasm 300 KB, check passes |
| 2026-12-15 | `node scripts/homebuilder-smoke.mjs --url http://localhost:3000/modules/homebuilder.html --account` | 28/28: WebGPU ready ~1 s; pick, snapped drag, exact undo/redo, Escape cancel, inspector edit; recovery draft; New; export→import exact; 3840×2160 PNG verified by decode (~300 ms), viewport unchanged; device loss → restart keeps the project; p50 6.90 ms / p95 7.10 ms at 1280×720 High; 403 without grant, save to local D1, reopen exact, signed-out read hidden; zero validation errors |
| 2026-12-15 | after P0 fixes: `pnpm homebuilder:test`; `tsx --test scripts/homebuilder-tests.ts`; wasm `--check` | 18 cases / 129 assertions (exact undo with order and nextId, name cleaning, worst-case 5,000-object document = 1,705,260 bytes); 8/8 (limit parity, worst-case compact export round trip); wasm 312 KB current |
| 2026-12-15 | `node scripts/homebuilder-smoke.mjs --url http://localhost:3000/modules/homebuilder.html --account` after P0 fixes | 32/32: adds the hub iframe (`/#module-homebuilder`, WebGPU ready, 0 errors), signed-out draft not offered to the account, slow save does not attach to the newly opened document, account draft not offered after signing out. Static run on :4178: 22/22 |
| 2026-12-15 | after second review round | doctest 19 / 141; TS 8/8; account smoke 35/35 (adds 409 for another account's page, 404 for a missing project, late Open ignored); static 22/22 |
| 2026-12-16 | `pnpm homebuilder:test`; `pnpm homebuilder:wasm` then `--check`; `tsc -p modules-src/homebuilder/tsconfig.json`; `tsx --test scripts/homebuilder-tests.ts` | 30 cases / 7,300 assertions (wall/opening/roof JSON, schema 1 load, host checks, refit, cascade delete with exact undo, rooms with T-walls and dangling walls, mitred bounds, opening cut and pick, finite meshes, gable ridge, ear clipping, worst case per kind); wasm 410 KB current; TS 11/11 |
| 2026-12-16 | `pnpm homebuilder:page --build-only`, then `node scripts/homebuilder-smoke.mjs` | 38/38 on :4178 |
| 2026-12-16 | `wrangler d1 migrations apply thelibrary-db --remote` (owner asked) | 0057–0064 were pending but their tables existed from first-use fallbacks, so `apply` would stop at 0063; ran the idempotent statements and recorded the ledger rows; `migrations list --remote` now reports nothing to apply |
| 2026-12-16 | furniture: `node scripts/homebuilder-assets.mjs --build --only=<35 models>` then `--check` | 301 files in step; 64 MB of models (2 tiers) |
| 2026-12-16 | furniture: `node scripts/homebuilder-assets.mjs --upload` | 209 new values (every model mesh and part texture at 1K and 2K) uploaded; the finish and sky values were already there |
| 2026-12-16 | furniture after review fixes: `pnpm homebuilder:test`; `pnpm homebuilder:wasm` then `--check`; `tsc`; `tsx --test scripts/homebuilder-tests.ts`; smoke | 40 cases / 13,285 assertions; wasm 491 KB current; TS 15/15; smoke 61/61 (adds undo/Escape while placing, a stray click, a wall too narrow for the item, toolbar Undo while placing, the ceiling under an upper room); after the second review 43 cases / 13,314 assertions, wasm 493 KB (place by pointer and keyboard, stack on a table, hang on a wall face, follow a shortened wall, cascade delete and exact undo, ceiling pendant, floor hiding, on-demand meshes at 2K, exact reload) |
| 2026-12-15 | `pnpm test:2` (Windows) | homebuilder steps pass; the shard fails on two steps this branch does not touch: `arena-wasm --check` (hashes raw bytes; `core.autocrlf=true` rewrites line endings) and `quarry-data --check` ("manifest missing" though the file exists). CI on Linux is the gate for those |

## Review log

| Date | Scope | Base → head | Reviewer | Result |
| --- | --- | --- | --- | --- |
| 2026-12-16 | Furniture and decor | f22899ef → bffee06f | Codex (`codex exec --sandbox read-only`) | 8 blocking, 2 non-blocking, all fixed: mesh counts checked in 64 bits against budgets and the exact length (parser moved to `doc::parseModelMesh`, doctested with wrapping counts, short files, bad indices and NaN); wall items shrink with a shorter or lower wall and go (in the same undo step) with one too small; the catalog mount is enforced (wall models only on walls, others never); size ranges are catalog-relative and rounded inward; Undo/Redo and Escape (from anywhere) stop placing; a click where the item cannot go places nothing; ceilings come from the engine (`hb_ceiling`: the slab underside of the room above, else the room's lowest wall); the Zod item shape is free xor hosted; keyboard placement avoids other furniture; normals use the cofactor matrix for uneven scales |
| 2026-12-16 | Furniture review fixes | bffee06f → 7b84a6c9 | Codex | 4 blocking, 3 non-blocking, all fixed: a preview the engine refuses (a wall too narrow) is dropped, never committed (`Engine.rejections`, `quietly`); hosted objects refit from their state at the start of the open edit, so a wall dragged in and back out restores them, and removal marks the edit structural first so undo, redo and cancel keep the order exactly; keyboard ceiling items take the ceiling of the spot actually chosen, and the search reports when no spot is free; toolbar Undo/Redo stay enabled while placing; each room caches its lowest bounding wall (`Room::lowestWall`), so the ceiling query is cheap and sees short walls merged into a longer outline edge |
| 2026-12-16 | Furniture review fixes, round 2 | 7b84a6c9 → deb0540e | Codex | earlier findings resolved; 4 new blocking and 3 non-blocking in the refit rework, all fixed: refits start from each hosted object's last deliberate state (`refitBase_`, set by create and update in the open edit, or its state when the edit began), so moves, rehanging and items made in the same edit survive; explicit deletes (and wall cascades) drop that state, so nothing deleted on purpose comes back; objects waiting off a too-small wall (`refitRemoved_`) count toward the object limit; a wall bounds a room when it shares a stretch of an outline edge; click refusals are reported (only hover is quiet) with item-specific engine text; Add Block reports when no spot is free |
| 2026-12-16 | Furniture review fixes, round 3 | deb0540e → 4184bd21 | Codex | earlier findings resolved; 1 blocking, 1 non-blocking, both fixed: ids of objects waiting off a too-small wall are reserved by `allocateId` (new objects and the cursor skip them; wrapped-id test covers cancel, commit, undo, redo and reload); room ceilings use the same T-snapped wall segments as the room graph (`roomSegments`), so an angled partition ending on a thick wall counts |
| 2026-12-16 | Furniture review fixes, round 4 | 4184bd21 → 0aaa7aeb | Codex | no blocking issues; one test gap (cursor landing on a reserved id) closed with a wrapped-id test |
| 2026-12-15 | Third fixes | 726eb6a6 → 02bff6d3 | Codex (read-only) | **No blocking findings; Phase 0 meets its gate.** Non-blocking, fixed next commit: account change handled even for a stale Open; cursor left on a free id after each add so sparse wrapped ids reload exactly; no drag when the ground pick misses (above the horizon) |
| 2026-12-15 | Second fixes | 0c4f27b5 → 726eb6a6 | Codex (read-only) | id, late-Open fixes confirmed; 2 blocking, both fixed: (1) after an account switch in another tab the page could still list, open and delete the other account's projects → list/open/delete carry the account key too (409), page turns account actions off; (2) Recover could replace newer unsaved work and the offered draft could be overwritten → draft frozen while offered, Recover confirms over unsaved work. Non-blocking done: late 404 guarded by document generation; a wrapped nextId reloads exactly |
| 2026-12-15 | P0 fixes | 2f3765ad → 0c4f27b5 | Codex (read-only) | first five confirmed fixed; 3 new blocking, all fixed: (1) ids at the top of the range overflowed and an add could overwrite object 1 → `allocateId` wraps within 1..4294967294 skipping used ids, out-of-range ids dropped on load; (2) a page opened under account A could save into account B after a sign-in in another tab → every save carries the opaque account key (409 on mismatch), an update of a missing project is a 404, never a silent insert; (3) a late Open response could replace newer work → open token, generation and revision checked. Non-blocking done: inspector Escape restores before blur, Add block stays on the lot, API doc says 1,900,000 bytes |
| 2026-12-15 | Phase 0 diff | fc44c7b8 → 2f3765ad | Codex (read-only) | changes requested, 5 blocking, all fixed: (1) late save could attach its id to another open project → document generation; (2) recovery draft not scoped to the account → opaque per-account key; (3) a maximum-size export could not be imported or saved → compact export, 5,000-object / 1.9 MB shared limit with parity and worst-case tests; (4) undo changed object order and nextId → order and nextId restored; (5) no yyjson licence notice → `public/modules/homebuilder/THIRD_PARTY_NOTICES.txt` for every library in the wasm, linked from the page. Non-blocking done: Low graphics default, confirm before Open/Import over unsaved work, inspector Escape restores the field, capture callbacks tied to a generation. Kept: first-use table fallback until the remote migration is applied |
| 2026-12-15 | 0a engine decision | 8dbeca87 → fc44c7b8 | Codex (read-only) | direction approved; 1 blocking: D1 table must come from a numbered migration → added 0064, first-use kept as fallback. Non-blocking, all done: flush before queries, never drop commands (flush and retry), device-loss callback lifetime (`owns()`, state guards), re-read heap views after allocating calls, 4K capture spec, C language for yyjson, `pnpm homebuilder:page` |

## Preview

1. `pnpm install`
2. `pnpm homebuilder:page` builds only this module into `public/modules/` and serves `public/` on http://localhost:4178 (see `scripts/homebuilder-page.ts`; no `/api`, so saving reports itself unavailable). For account saves run `pnpm dev`, `npx wrangler d1 migrations apply thelibrary-db --local`, and open http://localhost:3000/modules/homebuilder.html.
3. Open http://localhost:4178/modules/homebuilder.html (add `?quality=ultra` to force a tier).

## Next runnable step

Phase 2 slice 1 (grading and lawn) is in its PR. Next slices of Phase 2: decks with stairs and railings, curved driveway and paths, pool, plants, exterior catalog, free items and blocks following the ground's height, door clearance against the grade. Phase 1 leftovers: stairs between storeys, wall split/join, plan dimensions (2D plan overlay), then room names and per-room floor finishes. The remote D1 migrations are applied.
