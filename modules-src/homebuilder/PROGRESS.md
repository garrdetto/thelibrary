# Home Builder: progress record

Resumable log for Claude Code (implementation lead) and Codex (independent reviewer). Keep it short: decisions, phase status, verified commands, review findings, preview steps, next runnable step.

## Where the work lives

- Repository `garrdetto/thelibrary`, default branch `main`, every change by pull request (`modules` workflow must pass).
- Feature branch `claude/homebuilder-build-mode`, worktree `C:\dev\thelibrary-homebuilder` (the main checkout `C:\dev\thelibrary` has unrelated uncommitted work; leave it alone).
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
| 0. Integration | gate passed locally; Codex phase review and PR pending | smoke 28/28 `.homebuilder-qa/2026-12-15T05-56-06/report.json` (hardware Chrome, RTX 4060); 15 doctest cases / 93 assertions; 6 TS contract tests |
| 1. Building editor | not started | |
| 2. Lot and additions | not started | |
| 3. Realism and navigation | not started | |
| 4. Release | not started | |

## Decisions

- 2026-12-14: Resume the existing engine on `main` rather than start over; the brief's phases are layered on the M1/M2a renderer. Build Mode is the primary product, so the remaining M2b render work (glTF/KTX2, HDRI, SSAO, TAA) moves after the Phase 1 editor.
- 2026-12-14: Project document lives in C++ (`native/src/doc/`), serialised to JSON with yyjson. The page never edits geometry directly; it sends commands.
- 2026-12-14: Persistence follows the site's rules: account saves in D1 (`homebuilder_projects` from numbered migration `0064_homebuilder_projects.sql`, with a create-on-first-use fallback in the route; Codex 0a flagged first-use-only as a rule break), portable export/import file, and a local crash-recovery draft that is only a convenience copy.
- 2026-12-14: CPU picking against the document's derived shapes, not a GPU ID buffer (deterministic, testable, follows wall-visibility rules later).
- 2026-12-14: Single-threaded wasm; no COOP/COEP.

## Verified commands

| Date | Command | Result |
| --- | --- | --- |
| 2026-12-14 | `node scripts/homebuilder-wasm.mjs --check` on `main` 8dbeca87 | passes (126 KB) |
| 2026-12-14 | `pnpm homebuilder:wasm` on `main` 8dbeca87 | byte-identical `.wasm`/`.mjs` to the committed build (reproducible) |
| 2026-12-15 | `pnpm homebuilder:test` | 15 cases, 93 assertions pass (Emscripten build, run in Node) |
| 2026-12-15 | `tsc -p modules-src/homebuilder/tsconfig.json` and `tsx --test scripts/homebuilder-tests.ts` | pass; 6/6 (protocol enum parity, finish order, 40-byte record, truncated events, project file, PNG row packing) |
| 2026-12-15 | `pnpm homebuilder:wasm` then `--check` | release wasm 300 KB, check passes |
| 2026-12-15 | `node scripts/homebuilder-smoke.mjs --url http://localhost:3000/modules/homebuilder.html --account` | 28/28: WebGPU ready ~1 s; pick, snapped drag, exact undo/redo, Escape cancel, inspector edit; recovery draft; New; export→import exact; 3840×2160 PNG verified by decode (~300 ms), viewport unchanged; device loss → restart keeps the project; p50 6.90 ms / p95 7.10 ms at 1280×720 High; 403 without grant, save to local D1, reopen exact, signed-out read hidden; zero validation errors |
| 2026-12-15 | `pnpm test:2` (Windows) | homebuilder steps pass; the shard fails on two steps this branch does not touch: `arena-wasm --check` (hashes raw bytes; `core.autocrlf=true` rewrites line endings) and `quarry-data --check` ("manifest missing" though the file exists). CI on Linux is the gate for those |

## Review log

| Date | Scope | Base → head | Reviewer | Result |
| --- | --- | --- | --- | --- |
| 2026-12-15 | 0a engine decision | 8dbeca87 → fc44c7b8 | Codex (read-only) | direction approved; 1 blocking: D1 table must come from a numbered migration → added 0064, first-use kept as fallback. Non-blocking, all done: flush before queries, never drop commands (flush and retry), device-loss callback lifetime (`owns()`, state guards), re-read heap views after allocating calls, 4K capture spec, C language for yyjson, `pnpm homebuilder:page` |

## Preview

1. `pnpm install`
2. `pnpm homebuilder:page` builds only this module into `public/modules/` and serves `public/` on http://localhost:4178 (see `scripts/homebuilder-page.ts`; no `/api`, so saving reports itself unavailable). For account saves run `pnpm dev`, `npx wrangler d1 migrations apply thelibrary-db --local`, and open http://localhost:3000/modules/homebuilder.html.
3. Open http://localhost:4178/modules/homebuilder.html (add `?quality=ultra` to force a tier).

## Next runnable step

Phase 0: Codex review of the committed Phase 0 diff, then push and open the PR. Owner action after merge: `wrangler d1 migrations apply thelibrary-db --remote` for 0064 (the first-use fallback covers the gap).

Then Phase 1 (building editor): wall tool with joins, doors and windows hosted in walls, rooms from closed loops, floors/levels, roofs, and wall visibility modes Full / Auto cutaway / Low / Hidden.
