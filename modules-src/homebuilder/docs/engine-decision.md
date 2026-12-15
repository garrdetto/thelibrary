# Home Builder: engine decision

Short note for the Phase 0 gate. The full plan is `ARCHITECTURE_PLAN.md`; what is built is `docs/agents/modules/homebuilder.md`.

## Requirement

The owner's brief fixes the production route: a C++20 core compiled to WebAssembly, rendering through WebGPU, inside the existing site (TanStack Start on Cloudflare Workers, modules as iframe pages built by `vite.modules.ts`). This note records why that route fits a browser editor and what we learn from the mature alternatives, not whether to replace it.

## Chosen architecture

| Layer | Choice |
| --- | --- |
| Toolchain | Emscripten 7.0.1 (pinned in `scripts/homebuilder-wasm.mjs` and folded into the source hash), CMake presets, Ninja, `FetchContent` pins in `native/cmake/Dependencies.cmake` |
| GPU binding | Dawn's `emdawnwebgpu` port (`--use-port=emdawnwebgpu` on every compile and the link, set once in `HB_COMMON_FLAGS`), `webgpu/webgpu_cpp.h`, WGSL embedded at build time |
| Threads | single-threaded wasm, no `SharedArrayBuffer`, so no COOP/COEP on the module page or the hub that frames it. Revisit only when a profile shows a CPU-bound frame or rebuild |
| Boundary | flat C ABI (`hb_*`), no embind. Batched command records (TS → C++), event records (C++ → TS), a fixed input block for per-frame deltas, and synchronous query calls (`hb_pick`) for the few answers the UI needs immediately. Bulk data (the project document) goes through `hb_alloc`/`hb_free` buffers and one call each way |
| Source of truth | the editable project document in C++ (`native/src/doc/`): stable numeric IDs, metres, schema version, validation, transactional edits with undo/redo. Render instances and pick data are derived from it; nothing in the renderer is authoritative |
| Delivery | release wasm committed with a hash stamp; CI (`pnpm test` shard 2) fails if `native/` changed without a rebuild. Workers Builds never compiles C++ |
| UI | site-styled HTML/TypeScript controls around the canvas (labelled inputs, visible focus, Escape to cancel), so accessibility does not depend on the engine |

### Coordinate convention

Right-handed, Y up, metres. Plan coordinates are (x, z) on the ground plane; the lot is centred on the origin. Yaw is degrees counter-clockwise seen from above (rotation about +Y). The camera looks along −Z at yaw 0.

## Alternatives studied

| | Three.js `WebGPURenderer` (r186, already pinned in the repo) | Filament (C++, Google) | Our C++ / emdawnwebgpu engine |
| --- | --- | --- | --- |
| Rendering maturity | High: node materials (TSL), shadows, post stack, glTF/KTX2/meshopt loaders, WebGL 2 fallback | High on native; physically based, excellent material model and tooling (`matc`, `cmgen`) | We build what we need; PBR/IBL/cascades already done (Milestone 2a) |
| Web target | First-class | Its web build has targeted WebGL 2; treat WebGPU on the web as unproven for our use until verified | First-class WebGPU, no fallback |
| Geometry/editor core | JS; heavy procedural rebuilds and polygon work compete with the UI thread and GC | C++, but Filament is a renderer only; editor, geometry and document still ours | C++ document, geometry and picking in the same wasm as the renderer: one memory, no marshalling of meshes across JS |
| Determinism and tests | JS tests easy; floating-point behaviour depends on JS engine | n/a | Same C++ runs in tests (Emscripten → Node) and in the page; deterministic generation from the document |
| Size | three.js core + WebGPU build is large but shared with other modules | Filament wasm is several MB before assets | 126 KB today; budget 12 MB enforced by the check |
| Risk | Low | Medium (web WebGPU backend status, custom build) | Higher upfront cost; mitigated by the pinned toolchain, committed artifact, Quarry Works precedent |

What we borrow: three.js's split between scene description and renderer backends, its KTX2/meshopt loading model and its tone-mapping conventions (ACES/AgX, exposure in EV); Filament's material parameterisation (base colour, roughness, metallic, reflectance), its IBL prefiltering approach (already mirrored in `SkyIbl`) and its offline tooling idea (prefiltered environments shipped as KTX2).

## Why this fits a browser editor

1. The heavy work in a home builder is geometry: wall joins, openings, floor/roof polygons, terrain cut/fill, and rebuilding only the objects an edit touches. Keeping that next to the renderer in C++ avoids copying meshes through JS each edit.
2. A document-first core with transactional commands gives undo/redo, previews (begin → update → commit/cancel), save/reload and crash recovery from one mechanism.
3. CPU picking against the derived geometry (not a GPU ID buffer) is deterministic, testable without a GPU, and can apply the same view-state rules (wall cutaway, low walls) the renderer uses, so a clipped wall never blocks a click invisibly.
4. 4K capture renders the same frame graph into an offscreen 3840 × 2160 target with its own attachments, reads it back with `MapAsync`, and lets the page encode the PNG, so the output size never depends on the window.

## Phase 0 proof (what the spike must show)

- WebGPU start-up with feature and limit negotiation reported to the page (`window.__hb.features`, `maxTextureDimension2D`).
- Click to pick an object, edit it through labelled HTML controls, drag it on the ground with commit/cancel, undo/redo.
- Save to the account (D1 table `homebuilder_projects` from numbered migration 0064; the route also creates it on first use so a deploy before the remote migration still works) and reload; export and import a portable project file; local crash-recovery draft.
- Missing WebGPU → explanatory card. Lost device → recovery card that restarts the engine and restores the document.
- A genuine 3840 × 2160 PNG, verified by decoding the file.

## Dependencies

| Library | Pin | Licence | Use |
| --- | --- | --- | --- |
| glm | 1.0.3 | MIT | maths |
| EnTT | v3.16.0 | MIT | derived scene registry |
| yyjson | 0.13.0 | MIT | project document JSON read/write |
| doctest | v2.5.3 | MIT | engine unit tests (built with Emscripten, run in Node; not linked into the page) |

Evaluated for Phase 1 and not yet adopted: Clipper2 (Boost licence, polygon offset/union for room boundaries and roof footprints), earcut.hpp (ISC, hole-aware triangulation for floors and wall faces with openings), Jolt Physics (MIT, character controller; Quarry Works already builds it under Emscripten). Each is adopted only after fixtures prove joins, holes, tolerances and degenerate input in the wasm build.
