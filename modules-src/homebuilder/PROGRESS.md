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
| 0. Integration | in progress | — |
| 1. Building editor | not started | |
| 2. Lot and additions | not started | |
| 3. Realism and navigation | not started | |
| 4. Release | not started | |

## Decisions

- 2026-12-14: Resume the existing engine on `main` rather than start over; the brief's phases are layered on the M1/M2a renderer. Build Mode is the primary product, so the remaining M2b render work (glTF/KTX2, HDRI, SSAO, TAA) moves after the Phase 1 editor.
- 2026-12-14: Project document lives in C++ (`native/src/doc/`), serialised to JSON with yyjson. The page never edits geometry directly; it sends commands.
- 2026-12-14: Persistence follows the site's rules: account saves in D1 (`homebuilder_projects`, created on first use like `railsetup_setups`), portable export/import file, and a local crash-recovery draft that is only a convenience copy.
- 2026-12-14: CPU picking against the document's derived shapes, not a GPU ID buffer (deterministic, testable, follows wall-visibility rules later).
- 2026-12-14: Single-threaded wasm; no COOP/COEP.

## Verified commands

| Date | Command | Result |
| --- | --- | --- |
| 2026-12-14 | `node scripts/homebuilder-wasm.mjs --check` on `main` 8dbeca87 | passes (126 KB) |
| 2026-12-14 | `pnpm homebuilder:wasm` on `main` 8dbeca87 | byte-identical `.wasm`/`.mjs` to the committed build (reproducible) |

## Review log

| Date | Scope | Base → head | Reviewer | Result |
| --- | --- | --- | --- | --- |

## Preview

1. `pnpm install`
2. `pnpm homebuilder:page` builds only this module into `public/modules/` and serves `public/` on http://localhost:4178 (see `scripts/homebuilder-page.mjs`).
3. Open http://localhost:4178/modules/homebuilder.html (add `?quality=ultra` to force a tier).

## Next runnable step

Phase 0: document model, picking, inspector, save/reload, 4K capture, device-loss recovery.
