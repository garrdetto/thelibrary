# Home Builder: architecture plan

A custom C++20 engine compiled to WebAssembly, rendering with WebGPU, for a 3D home builder and property walkthrough with a working lawn mower and real mowing stripes. It ships as a learning module of "the library" (module id `homebuilder`, title **Home Builder**).

The goal is the most capable and most realistic home modeler that runs in a browser: modern houses and barndominiums on real, hilly land, with driveways, porches, decks, landscaping and flowers outside, and finished, furnished interiors (HD furniture, carpets, cabinetry, trim, lighting) inside. Sections 1–7 are the engine core and its first seven milestones; sections 8–11 are the full feature scope, the rendering and modeling upgrades it needs, and the expansion milestones 8–14 that deliver it.

Status: Milestone 1 is built (engine check inside the site, private module) and Milestone 2 is half built (2a: PBR, GPU-generated IBL, cascaded shadows, ACES, FXAA, quality tiers, orbit camera, materials lab; 2b next: glTF/KTX2 assets, HDRI skies, SSAO, TAA, debug overlay). What is built is documented in `docs/agents/modules/homebuilder.md`; this file stays the plan.

Quarry Works (`modules-src/quarry/`, added after this plan was first written) is another C++/Emscripten/WebGPU/Jolt module in this repository. Home Builder keeps its own engine, but reuses Quarry's KV data serving (`src/server/quarry-data.ts`, `scripts/quarry-data.mjs`) for the 4K tier in Milestone 3 and can borrow techniques from its deferred PBR renderer in Milestone 2.

---

## 0. Decisions in one screen

| Topic | Decision | Why |
| --- | --- | --- |
| Where it lives | `modules-src/homebuilder/` (C++ in `native/`, TypeScript page and UI in `client/`) | The root `engine/` folder is already the shared TypeScript 3D engine (`engine/index.ts`); every module lives in `modules-src/<id>/` and is built by `vite.modules.ts` with no extra wiring. |
| Graphics API | WebGPU only, through Emscripten's `emdawnwebgpu` port (`webgpu/webgpu_cpp.h`) | bgfx's web target is WebGL; we need compute shaders and storage textures for grass and the lawn map. WebGPU ships in Chrome/Edge, Safari 26 and Firefox 141+ on Windows. No WebGL fallback: an unsupported browser gets a clear "needs WebGPU" card. |
| Toolchain | Emscripten (pinned emsdk), CMake presets, `FetchContent` pinned to exact tags | Same reproducibility rule as the JS engines (pinned, bundled, never from a CDN). |
| How the wasm reaches production | Built on a developer machine (or a manual GitHub Action), **committed** with a hash stamp; `pnpm test` fails if it is stale | Exactly what Vector Arena does (`scripts/arena-wasm.mjs`). Workers Builds installs only Node packages, has no emsdk and must not spend minutes compiling C++. |
| Threads | Single-threaded wasm first; pthreads (Jolt job system, culling) only in Milestone 7 behind cross-origin isolation | `SharedArrayBuffer` needs COOP/COEP on the module page and on the hub that embeds it in an iframe; that is a site-wide change worth making only once profiling proves it pays. |
| Memory | wasm32, `ALLOW_MEMORY_GROWTH`, `MAXIMUM_MEMORY=2GB`, working budget 1.2 GB; texture pixels go straight to the GPU and their CPU copies are freed | Stays far below the 4 GB ceiling and works on mobile Safari, which kills tabs well before that. Memory64 costs speed and is not needed. |
| UI | Builder tools are a TypeScript/HTML overlay in the module page that talks to C++ through a flat C API; Dear ImGui only as the developer overlay (`?debug=1`) | Keeps the site's look, keyboard accessibility, reduced motion and responsive rules. ImGui is fast to build debug panels with, but is not accessible or themeable. |
| Look | PBR + IBL + cascaded shadows + SSAO + ACES, Low/High/Ultra (4K) like Vector Arena | Matches the request **and** the site-wide gloss rule (see 4.2): matte surfaces get no specular; glossy ones get 15 % of normal gloss. |
| Lawn stripes | Matte, view-dependent "lean sheen" from a 2048² lawn-state texture, not a shiny specular highlight | Real mowing stripes come from blade lean and self-shadowing, not shine, and the gloss rule forbids shine on grass. The result is the real-life effect. |
| Meshy | Our own Meshy generations (text/image to 3D, rig, animate) through the existing `scripts/meshy-generate.mjs`; community "free" models are downloaded by hand into a drop folder; CC0 libraries (Poly Haven, ambientCG, Kenney) are the automatic fallback | Meshy's public API generates and lists your own tasks; it has no endpoint to search or download community models. |
| Assets | `.glb` (meshopt) + `.ktx2` (Basis Universal: UASTC for normals/ORM, ETC1S for colour), transcoded in wasm to BC7/ASTC/ETC2 by what the GPU supports. 1K/2K tier committed; 4K tier in KV | Workers static assets cap each file at 25 MiB and the repo is already ~580 MB; 4K texture sets would bloat git. |
| Scope beyond the core | Everything (hills, driveways, porches, decks, flowers, barndominiums, modern styles, kitchens, baths, HD furniture, carpets, trim) is built from **parametric families** in C++: one generator per kind of thing, with every dimension and finish editable, rather than thousands of fixed models | Parametric parts fit any plan exactly, stay small to download, and can be edited after placing. Meshy/CC0 models fill in what is not parametric (sofas, beds, decor, appliances, plants' close-up hero meshes). |
| Realism indoors | Baked GI from an in-browser WebGPU path tracer (light probes + lightmaps for the house shell), refreshed after edits; area lights (LTC) for windows and fixtures; a progressive path-traced **Photo mode** for 4K stills | Rooms lit only by IBL and shadow maps look flat; bounced light is what makes interiors look real. WebGPU has no hardware ray tracing, so we trace in compute against our own BVH. |
| Saves | D1 `homebuilder_projects` rows (metadata + JSON scene) + KV blobs (terrain, lawn state, thumbnails) | Platform rule: D1 for records, KV for binary, nothing persistent in browser storage. |

---

## 1. Repository and web integration audit

### 1.1 What is already here

- **Stack:** TanStack Start + React 19 on a Cloudflare Worker (`src/server.ts`), static files from `public/` through Workers static assets, cache rules in `public/_headers`.
- **Modules:** every learning module is an HTML page built from `modules-src/<id>/index.html` by `vite.modules.ts` into `public/modules/<id>.html` + hashed chunks in `public/modules/chunks/` (git-ignored, rebuilt by `pnpm build`). The hub embeds each in an iframe at `#module-<id>`; the catalog is `src/lib/modules.ts` (`embeddedModules` plus the card list with `id`, `title`, `subject`, `group`, `summary`, `image`, `accent`).
- **Shared TS engine:** `engine/` (three.js / Babylon helpers, `engine/index.ts`). A C++ engine must not take that name.
- **Precedent for C++ → wasm:** Vector Arena (`modules-src/arena/engine/*.cpp`, freestanding clang + wasm-ld, WebGL imports, committed `wasm/arena.wasm` + `arena.wasm.json` stamp, `pnpm arena:wasm`, `--check` in `pnpm test`). We copy its delivery model (committed artifact + stamp + CI check) but use Emscripten, because we need the C++ standard library, Jolt, EnTT, fastgltf and WebGPU bindings.
- **Model pipeline:** `assets-src/models/` → `scripts/assets.mjs` (meshopt, WebP, joined by material) → committed `public/models/`, checked by `pnpm assets:check`.
- **Meshy + Blender:** `scripts/meshy-generate.mjs` (text-to-3D → refine → rig → animate → Blender, resumable task ids, credit cap `--max-credits`, mock server `scripts/meshy-mock.mjs`) and `scripts/blender/meshy-cleanup.py` (ground, centre, scale to metres, smooth normals, decimate, LODs, clip renames). Meshy is admin/owner only (`MESHY_API_KEY`).
- **Closest existing feature:** the Life Sim World Editor (terrain, roads, buildings on Montello, TypeScript/Babylon). Home Builder is a separate, single-lot product; it can later import a Montello lot footprint, but shares no code with it.
- **CI:** `.github/workflows/modules.yml` runs `pnpm assets:check`, `pnpm build`, `pnpm test` (4 shards). Workers Builds deploys `main`.

### 1.2 New folders

```
modules-src/homebuilder/
  index.html                 module page (canvas + overlay root), built by vite.modules.ts
  index.ts                   boots the wasm, WebGPU check, mounts the overlay
  module.json                { id, title, accent, modes }
  README.md, CLAUDE.md       area notes (CLAUDE.md imports docs/agents/modules/homebuilder.md)
  client/                    TypeScript, browser only
    wasm/Engine.ts           loads homebuilder.mjs/.wasm, owns the C API handle
    wasm/Commands.ts         typed command encoder → shared command ring
    wasm/Events.ts           decodes the engine's event ring (selection, hover, errors, stats)
    ui/                      builder overlay: tool bar, catalog, inspector, material picker, mode switch
    input/                   keyboard, mouse, pointer lock, touch, gamepad → engine input block
    catalog/Manifest.ts      reads public/homebuilder/manifest.json (+ KV 4K tier)
    save/Projects.ts         /api/homebuilder-projects client
  native/                    C++20, compiled by Emscripten
    CMakeLists.txt
    CMakePresets.json        web-debug, web-release, native-tests
    cmake/
      Dependencies.cmake     every FetchContent pin in one place
      Shaders.cmake          WGSL embedding (shaders/*.wgsl → generated .inc)
    src/
      core/                  allocators, logging, timing, job stub, file/stream, hashing
      platform/web/          Emscripten main loop, canvas, input block, exports.cpp (the C API)
      gpu/                   device, swap chain, buffers, textures, bind groups, pipeline cache, upload ring
      render/                frame graph, passes (depth, shadows, SSAO, lighting, sky, grass, TAA, tonemap, UI)
      render/trace/          BVH builder, compute path tracer, denoiser, GI bakes, Photo mode (section 9)
      material/              PBR materials, finish library, gloss rule, texture streaming
      asset/                 glTF (fastgltf), KTX2 (Basis transcoder), mesh/texture residency, LRU
      scene/                 EnTT registry, components, transforms, spatial index, picking
      arch/                  plan graph, walls, openings, roofs, floors, stairs, foundations, terrain, grading, paving, postframe/
      family/                parametric families: porches, decks, railings, fences, cabinets, counters, trim, doors, windows, pools (section 8)
      plants/                species descriptions, plant builder, instancing, seasons (section 8.4)
      place/                 placement, snapping, collision checks, lights
      physics/               Jolt world, layers, character, doors, mower vehicle
      anim/                  skeletons, clips, blending (ozz-animation)
      lawn/                  lawn-state map, mower stamping, grass tiles, GPU culling
      io/                    project save/load (JSON + binary chunks), schema versions
      debug/                 Dear ImGui overlay (debug builds and ?debug=1 only)
    shaders/                 WGSL sources
    tests/                   doctest unit tests built natively (plan graph, wall mesher, save round-trip, lawn math)
  wasm/                      COMMITTED build output
    homebuilder.mjs          Emscripten ES-module loader
    homebuilder.wasm
    homebuilder.wasm.json    { source: sha256 of native/ + toolchain pins, wasm: sha256 }
scripts/
  homebuilder-wasm.mjs       pnpm homebuilder:wasm (runs CMake preset web-release, writes the stamp) and --check
  homebuilder/               asset pipeline (the "tools/asset-pipeline" of the brief, kept beside the other pipeline scripts)
    fetch.mjs                sources: meshy (own tasks), drop folder, polyhaven, ambientcg
    condition.mjs            runs Blender + ktx per item, writes bundles + manifest entries
    publish.mjs              uploads the 4K tier to KV, prints the manifest diff
    blender/condition.py     extends scripts/blender/meshy-cleanup.py with ORM packing + collision hull + catalog thumbnail
    sources.json             licence + origin for every item (CC0 / Meshy own / owner-supplied)
assets-src/homebuilder/
  drop/                      owner drops downloaded models here (git-ignored)
  items/<slug>/              conditioned sources kept in git: item.json, source .glb (≤ 2K maps)
public/homebuilder/          COMMITTED output served as static assets
  manifest.json
  items/<slug>/<slug>.glb, lod1.glb, lod2.glb, *.ktx2 (1K/2K), thumb.webp, collision.bin
  materials/<finish>/*.ktx2  siding, brick, shingles, hardwood, tile, carpet, drywall …
  hdri/<name>.ktx2           prefiltered cube + irradiance SH, plus a small equirect preview
docs/agents/modules/homebuilder.md   area rules (loaded by the folder CLAUDE.md)
```

Why `scripts/homebuilder/` instead of a new root `tools/`: every pipeline in this repo lives in `scripts/` and reuses `scripts/blender/`; a second root for tooling would split it.

### 1.3 Build pipeline

```mermaid
flowchart LR
  A[native/*.cpp + shaders/*.wgsl] -->|emcmake cmake --preset web-release| B[CMake + FetchContent deps]
  B --> C[em++ -O3 -flto -msimd128]
  C --> D[wasm/homebuilder.mjs + .wasm]
  D -->|scripts/homebuilder-wasm.mjs writes| E[homebuilder.wasm.json stamp]
  D --> F[committed]
  F -->|vite.modules.ts, ?url import| G[public/modules/chunks/homebuilder-hash.wasm]
  G --> H[Workers static assets, immutable cache]
  E -->|pnpm test: --check| I[CI fails if native/ changed without rebuild]
```

Key Emscripten flags (release):

```
-std=c++20 -O3 -flto -msimd128 -fno-exceptions -fno-rtti
--use-port=emdawnwebgpu
-sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web
-sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=256MB -sMAXIMUM_MEMORY=2GB
-sSTACK_SIZE=2MB -sMALLOC=mimalloc
-sASYNCIFY=0 -sEXPORTED_FUNCTIONS=@exports.txt -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32
-sFILESYSTEM=0 -sTEXTDECODER=2
```

- WebGPU device acquisition is async in the browser: TypeScript requests the adapter/device and hands it to the module (`preinitializedWebGPUDevice`), so we never need Asyncify.
- The main loop is `emscripten_request_animation_frame_loop`, so the frame is driven by the browser.
- No Emscripten virtual file system: all I/O goes through `fetch` in TypeScript, bytes are copied into wasm memory once and the engine owns them.
- Size budget: `homebuilder.wasm` under 6 MB raw (≈2 MB brotli). Workers static assets limit each file to 25 MiB; the stamp script fails the build at 12 MB as an early warning.
- Native preset `native-tests` builds the renderer-free parts (`arch/`, `io/`, `lawn/` math, `place/`) with the host compiler and runs doctest. CI does not have emsdk, so in CI `pnpm test` runs only `homebuilder-wasm.mjs --check`; native tests run locally and in an optional manual workflow `homebuilder-native.yml` (`mymindstorm/setup-emsdk`, same pins) that also rebuilds and diffs the wasm.

### 1.4 How the canvas mounts in the site

1. `src/lib/modules.ts`: add `{ id: 'homebuilder', title: 'Home Builder', src: '/modules/homebuilder.html' }` and a card (`subject: 'Architecture & design'`, `group` as fits). It starts **hidden** in Module order and is granted per person with `module:homebuilder` until Milestone 7 (existing grant system, `src/lib/access.ts`).
2. The hub iframe loads `/modules/homebuilder.html`. Visible copy calls it a learning module; never "game".
3. `index.ts` checks `navigator.gpu`, requests `adapter` (`powerPreference: 'high-performance'`) with optional features `texture-compression-bc`, `texture-compression-astc`, `texture-compression-etc2`, `float32-filterable`, `rg11b10ufloat-renderable`, `timestamp-query`; raises `maxStorageBufferBindingSize` and `maxBufferSize` to the adapter's limits.
4. It instantiates `homebuilder.mjs` with `{ preinitializedWebGPUDevice, canvas, locateFile: () => wasmUrl }`, then mounts the overlay.
5. Canvas size: CSS size × `devicePixelRatio` × quality scale, capped at 3840×2160 on Ultra; `ResizeObserver` → `hb_resize`. Mobile full-screen follows the site's existing module rules (`docs/agents/site-ui.md`).
6. `public/_headers` gains `/modules/homebuilder/*` and `/homebuilder/*` cache rules (daily + stale-while-revalidate, like `/models/*`); hashed chunks are already immutable.
7. Server: `src/server/routes/homebuilder.ts` (projects + 4K asset reads), registered in `src/server/api.ts`; migration `migrations/00NN_homebuilder.sql`.

### 1.5 The TypeScript ↔ C++ boundary

A flat C ABI with no embind (smaller, faster, no generated glue):

```c
uint32_t hb_init(uint32_t width, uint32_t height);       // starts async WebGPU start-up; Ready/Error arrive as events
void     hb_resize(uint32_t w, uint32_t h, float dpr);
void     hb_frame(double timeMs);                         // driven from the rAF loop
uint8_t* hb_command_ring(void);                           // TS writes commands here
uint8_t* hb_event_ring(void);                             // engine writes events here
uint8_t* hb_input_block(void);                            // keys/mouse/touch state, written by TS each frame
uint32_t hb_asset_begin(uint32_t kind, uint32_t bytes);   // returns a request id
uint8_t* hb_asset_buffer(uint32_t requestId);             // TS copies fetched bytes in
void     hb_asset_end(uint32_t requestId, uint32_t ok);
uint32_t hb_project_serialize(void);                      // returns a handle to JSON + chunk table
```

Commands are small tagged records (`PlaceItem`, `SetWallFinish`, `MoveWallNode`, `SetMode`, `Undo`…), so a UI action is one memcpy, and the same records are what the undo stack and save file replay.

---

## 2. Engine tech stack

All fetched by `FetchContent_Declare(... GIT_TAG <exact tag> GIT_SHALLOW TRUE)` in `native/cmake/Dependencies.cmake`, licences recorded in `modules-src/homebuilder/README.md`. Tags below are the targets; Milestone 1 pins the newest tag of each that is at least two weeks old and records it in one table.

| Need | Library | Target pin | Licence | Notes |
| --- | --- | --- | --- | --- |
| Toolchain | Emscripten / emsdk | 4.0.x (one exact version) | MIT | `emdawnwebgpu` port is built in from 4.0.10 on |
| GPU API | Dawn C++ headers via `--use-port=emdawnwebgpu` | follows emsdk | BSD-3 | `wgpu::` C++ API, WGSL shaders |
| Math | glm | 1.0.1 | MIT | `GLM_FORCE_DEPTH_ZERO_TO_ONE`, `GLM_FORCE_INTRINSICS` with wasm SIMD |
| Physics | Jolt Physics | v5.3.x | MIT | `CharacterVirtual`, `VehicleConstraint`-free mower (see 4.4), `JobSystemSingleThreaded` until threads |
| ECS | EnTT | v3.15.x | MIT | registry + groups; no signals across the C API |
| glTF | fastgltf | v0.9.x | MIT | needs simdjson (pulled by fastgltf); `KHR_mesh_quantization`, `EXT_meshopt_compression`, `KHR_texture_basisu` |
| Mesh decode/optimise | meshoptimizer | v0.24+ | MIT | decodes meshopt buffers, builds LOD fallbacks at runtime for procedural meshes |
| KTX2 / Basis | Basis Universal **transcoder only** (`basisu_transcoder.cpp`) + a 200-line KTX2 reader | v1.50+ | Apache-2.0 | Full libktx is the encoder side; on the web we only need to transcode. `ktx` CLI is used offline. |
| CSG | Manifold | v3.x | Apache-2.0 | Robust booleans for foundations, terrain cuts and unusual openings |
| Polygon triangulation | earcut.hpp | v2.2.4 | ISC | Wall faces with rectangular holes, floors, patios |
| Animation | ozz-animation | 0.16.x | MIT | Runtime sampling, blending, two-bone IK for feet on stairs |
| JSON | yyjson | 0.11.x | MIT | Fast save/load; simdjson stays read-only inside fastgltf |
| Lightmap UVs | xatlas | pinned commit (no release tags) | MIT | Second UV set for GI lightmaps on the house shell (section 9.1) |
| Debug UI | Dear ImGui (docking branch) + its WebGPU backend | v1.92.x | MIT | Debug builds and `?debug=1` only |
| Tests | doctest | 2.4.x | MIT | Native preset only |

Deliberately left out: bgfx (WebGL-only on the web), CGAL (GPL), Assimp (huge; glTF is the only runtime format), PhysX (no web build), Emscripten's `GLFW` (TypeScript owns the canvas and input).

---

## 3. Meshy + headless Blender asset pipeline

### 3.1 Sources, in order of preference

1. **Our own Meshy generations** (`fetch.mjs --source meshy`): reuses `scripts/meshy-generate.mjs` for new items (text-to-3D → refine with PBR → optional rig/animate) and lists the account's existing tasks (`GET /openapi/v2/text-to-3d`, `/v1/image-to-3d`) to import past results. Auth: `MESHY_API_KEY` from the environment (owner's PC or the site-changes GitHub action); never shipped to the browser. Rate limits: one request in flight per task type, poll every 5 s with exponential back-off on 429 (respecting `Retry-After`), resumable task ids in `<slug>.meshy.json`, credit cap `--max-credits`, `scripts/meshy-mock.mjs` for tests.
2. **Free community models from meshy.ai**: Meshy's API has no endpoint to search or download other people's models, so the owner downloads them in the browser into `assets-src/homebuilder/drop/` with the licence shown on the page. `fetch.mjs --source drop` watches the folder (`fs.watch` with a debounce), asks for/reads a sidecar `item.yaml` (name, category, real-world size, licence, source URL) and refuses items without a licence line.
3. **CC0 libraries (automatic fallback):** Poly Haven (`api.polyhaven.com`: models, HDRIs, textures; CC0), ambientCG (materials; CC0), Kenney (props; CC0). Used for HDRIs and finish materials from day one, and for any catalog slot Meshy cannot fill.

Every item gets a row in `scripts/homebuilder/sources.json`: slug, source, URL or task id, licence, author, date. The on-page credits list is generated from it. Items must be original or generic (no brand names, logos or recognisable products), per the site's originality rule.

### 3.2 Conditioning (headless)

```mermaid
flowchart TD
  S[raw .glb/.fbx/.obj from Meshy, drop folder or CC0] --> B1
  subgraph Blender [blender -b --factory-startup -P scripts/homebuilder/blender/condition.py]
    B1[import, drop cameras/lights] --> B2[apply transforms, metres, Z-up to Y-up]
    B2 --> B3[scale to item.json size or height]
    B3 --> B4[origin = bottom-centre of bounding box]
    B4 --> B5[weld, smooth normals, weighted normals]
    B5 --> B6[decimate: LOD0/1/2 at category budgets]
    B6 --> B7[bake/pack: BaseColor, Normal, ORM = AO R + Roughness G + Metallic B]
    B7 --> B8[apply gloss rule to roughness by surface class]
    B8 --> B9[convex hull or box set for collision]
    B9 --> B10[catalog thumbnail render, 512 px, studio HDRI]
  end
  B10 --> K[ktx create: UASTC+zstd for Normal/ORM, ETC1S for BaseColor, mipmaps, 1K/2K/4K]
  K --> G[gltf-transform: meshopt, KHR_texture_basisu, quantize]
  G --> O[public/homebuilder/items/slug/* + manifest entry]
  G --> P[4K tier → publish.mjs → KV FILES hb/asset/sha256]
```

Details:

- **Scale and origin:** `item.json` gives the real size (`height: 0.76` for a table, `size: 2.1` for a sofa's longest side). Origin at the bottom-centre so placement is "snap the origin to the surface point". Wall-mounted items (`mount: "wall"`) put the origin at the back-centre instead.
- **Triangle budgets per category (LOD0/1/2):** small decor 3k/1k/300, furniture 15k/5k/1.5k, appliances 20k/7k/2k, trees 25k/8k/1k (+ billboard impostor), characters 30k skinned (single LOD + bone-count cap 64), mower 25k.
- **Retopology:** Meshy's triangle soup is decimated with the Collapse modifier after a weld; characters keep Meshy's rig from `meshy-generate.mjs --rig` and are decimated before the armature modifier as `meshy-cleanup.py` already does.
- **ORM packing and gloss rule:** roughness is clamped by surface class from `item.json` (`matte` → roughness ≥ 0.85 and specular off; `glossy` → gloss scaled to 15 %, i.e. roughness = 1 − 0.15 × (1 − r)), so even the source assets follow the site's rule.
- **KTX2:** `ktx create --encode uastc --uastc-quality 2 --zstd 18` for normal and ORM, `--encode basis-lz` (ETC1S) for base colour, `--generate-mipmap`, sRGB flagged only for colour. Normal maps are stored as two channels (RG) and Z is rebuilt in the shader.
- **Outputs:** `<slug>.glb`, `<slug>-lod1.glb`, `<slug>-lod2.glb`, `*.ktx2` at 1K and 2K in git; 4K tier to KV under a content hash; `thumb.webp`; `collision.bin` (hull vertices); manifest entry.
- **Idempotent:** a cache keyed by the source hash + `PIPELINE_VERSION` + Blender and ktx versions; `--check` mode for CI mirrors `pnpm assets:check`.

### 3.3 `manifest.json`

```json
{
  "version": 1,
  "items": [
    {
      "slug": "sofa-modern-01",
      "name": "Modern sofa",
      "category": "furniture/living",
      "mount": "floor",
      "size": [2.1, 0.86, 0.92],
      "lods": [
        { "glb": "items/sofa-modern-01/sofa-modern-01.glb", "tris": 14800 },
        { "glb": "items/sofa-modern-01/lod1.glb", "tris": 4900 },
        { "glb": "items/sofa-modern-01/lod2.glb", "tris": 1500 }
      ],
      "textures": { "2k": "items/sofa-modern-01/", "4k": "kv:hb/asset/3f9c…" },
      "collision": "items/sofa-modern-01/collision.bin",
      "thumb": "items/sofa-modern-01/thumb.webp",
      "surfaces": ["top"],
      "licence": "Meshy (own generation)",
      "source": "meshy:task/018f…"
    }
  ],
  "materials": [ { "slug": "brick-red-running", "class": "matte", "tileMeters": 1.2, "maps": "materials/brick-red-running/" } ],
  "hdri": [ { "slug": "clear-noon", "cube": "hdri/clear-noon.ktx2", "sh": [/* 9×3 floats */], "sunDir": [0.3, 0.86, 0.4], "sunLux": 100000 } ]
}
```

The overlay's catalog is built from this file at load, so a newly conditioned item appears without code changes.

---

## 4. Core systems blueprint

### 4.1 Frame and data flow

```mermaid
flowchart LR
  subgraph TS [TypeScript page]
    UI[overlay UI] -->|commands| CR[(command ring)]
    IN[input] --> IB[(input block)]
    NET[fetch: glb, ktx2, project] --> AB[(asset buffers)]
    ER[(event ring)] --> UI
  end
  subgraph CPP [C++ wasm, one frame]
    CR --> CMD[apply commands + undo stack]
    CMD --> ARCH[arch: rebuild dirty plan pieces]
    ARCH --> SCN[EnTT scene]
    IB --> CTRL[camera / character / mower control]
    CTRL --> PHY[Jolt step, fixed 60 Hz substeps]
    PHY --> SCN
    AB --> ASSET[decode glb, transcode ktx2, upload]
    ASSET --> SCN
    SCN --> LAWN[lawn: stamp mower deck]
    SCN --> CULL[frustum + distance culling, LOD pick]
    LAWN --> RG[render graph]
    CULL --> RG
    RG --> GPU[WebGPU queue submit]
    SCN --> EV[events: selection, stats, errors] --> ER
  end
```

### 4.2 PBR renderer

Render graph, Ultra at 3840×2160 (High: device pixels up to 2×; Low: 1× CSS pixels, fewer cascades, no SSAO):

| Pass | Output | Notes |
| --- | --- | --- |
| Lawn stamp (compute) | lawn-state texture | Only when the mower moved |
| Grass cull (compute) | per-tile visible blade lists + indirect args | See section 5 |
| Shadow cascades | 4 × 2048² (Ultra 4096²) depth array | Stable cascades (texel-snapped), PCF 5×5 / PCSS-lite on Ultra; local spot shadows in a 4096² atlas, point lights as 6 atlas tiles, max 8 shadowed lights |
| Depth + normal prepass | depth32, RG16F octahedral normal, RG16F motion | Opaque + grass |
| SSAO | R8 half-res | GTAO-style, 8 directions, bilateral upsample |
| Light clustering (compute) | 16×9×24 clusters | Up to 256 point/spot lights |
| Forward+ lighting | RGBA16F HDR | Cook-Torrance (GGX, Smith height-correlated, Schlick), split-sum IBL (prefiltered cube + BRDF LUT + 9-coef SH irradiance), multi-scatter energy compensation |
| Sky | HDR | HDRI cube or analytic sky (Hosek-Wilkie) matched to the sun |
| Transparent | HDR | Window glass, sorted back to front |
| TAA | HDR | Jittered projection, YCoCg neighbourhood clamp, motion vectors; FXAA on Low |
| Bloom (light) + exposure | HDR | Physical camera exposure (EV100) |
| ACES tone map | swap chain (`bgra8unorm` or `rgba16float` + `display-p3` when available) | ACES fitted curve (Hill), output sRGB |
| UI / debug | swap chain | ImGui only in debug |

**Gloss rule in the material system.** Every material has a `surfaceClass`:

- `matte` (roads, concrete, ground, grass, dirt, brick, stone, wood, roofing, carpet, cloth, drywall, skin, hair): specular F0 forced to 0, no specular IBL, roughness ≥ 0.85. Wood floors count as `matte` unless the owner picks "varnished".
- `glossy` (tile, marble, varnish, metal, appliance paint): `gloss' = 0.15 × gloss`, i.e. `roughness' = 1 − 0.15 × (1 − roughness)`.
- `clear` (water, window glass): full physically based reflection.

Enforced once in `material/GlossRule.cpp` and again in the pipeline (3.2), so neither assets nor code can bypass it.

**Material and finish system:** a finish is `{ maps (BaseColor, Normal, ORM), tileMeters, tint, surfaceClass }`. Procedural architecture uses triplanar or wall-UV mapping in metres, so swapping brick for siding changes a bind group index only (bindless-style material table in a storage buffer, texture arrays grouped by resolution). Paint colours are a tint over a neutral drywall set.

**Texture streaming:** all textures start at their 256 px mip (embedded in the 1K file); visible materials request 2K, then 4K on Ultra, by screen coverage. GPU texture budget 1.5 GB on Ultra, 600 MB on High, 300 MB on Low, LRU eviction by last-visible frame.

### 4.3 Procedural architecture

```mermaid
flowchart TD
  PLAN[Plan graph: nodes 2D + wall edges thickness, height, level] --> WALL[Wall mesher]
  OPEN[Openings: door/window intervals along an edge, sill, head, frame item] --> WALL
  WALL --> JOIN[corner mitres + T-joins from node valence]
  JOIN --> FACE[per wall face: polygon with rectangular holes → earcut]
  FACE --> TRIM[reveals, sills, frames as instanced items]
  PLAN --> ROOM[room detection: planar faces of the graph]
  ROOM --> FLOOR[floors + ceilings per level]
  ROOM --> ROOF[roof generator]
  ROOF --> RTYPES[gable, hip, shed, gambrel, Dutch per footprint rectangle; straight skeleton for irregular footprints]
  PLAN --> FOUND[foundation: slab / crawl / basement → Manifold boolean against terrain]
  TERR[terrain heightfield 0.25 m + sculpt brushes] --> FOUND
  TERR --> PAVE[driveways, patios, paths: spline → ribbon mesh conformed to terrain]
  PLAN --> STAIRS[stairs: run, rise ≤ 0.19 m, tread ≥ 0.25 m, landings, rails]
  WALL --> MESH[chunked GPU meshes + Jolt static shapes]
  FLOOR --> MESH
  ROOF --> MESH
  FOUND --> MESH
  PAVE --> MESH
  STAIRS --> MESH
```

- **Walls without general CSG:** openings are rectangles in each wall's own plane, so each face is a 2D polygon with holes triangulated by earcut. That is exact, fast (sub-millisecond per wall) and never produces broken booleans. Manifold is used only where shapes are genuinely 3D (foundation into sloped terrain, a round window, a basement cut).
- **Incremental rebuild:** every plan element has a dirty flag; moving a wall node rebuilds only the walls on that node, their rooms and the roofs over them.
- **Units:** metres in C++; the overlay shows feet-and-inches or metres.
- **Roofs:** per-room footprint decomposed into rectangles; each gets a parametric roof (pitch per side, overhang, fascia). Irregular footprints use our own straight-skeleton implementation (weighted, for per-side pitch). Shingles/metal finishes come from the material system.
- **Terrain:** 0.25 m heightfield over the lot (default 60 × 40 m, max 128 × 128 m), sculpt brushes (raise, lower, smooth, flatten-to-pad); rendered in 32 m chunks with skirt LOD; also a Jolt `HeightFieldShape`.
- **Placement:** raycast from the cursor → hit surface (floor, wall, counter top marked `surfaces` in the manifest) → snap origin to grid (configurable 5 cm–1 m) or to the surface; rotation in 15° steps (free with Alt); oriented-box test against Jolt broadphase for overlap; red ghost when blocked. Wall items snap flush to the wall face at a set height. Lights are items with a light component (point/spot, colour temperature, lumens, shadow on/off).
- **Undo/redo:** every command records its inverse; the stack is saved in the project for session restore only.

### 4.4 Cameras, character and mower

- **Architect Mode:** orbit/pan/zoom around a target, top-down orthographic plan view (with level cut-away: walls above the current level fade, upper levels hidden), and free-fly (WASD + mouse).
- **Walkthrough Mode:** one key toggles; the character spawns at the camera's ground point (or the front door).
- **Character:** Jolt `CharacterVirtual`, capsule radius 0.28 m, height 1.78 m; walk 1.4 m/s, sprint 3.6 m/s; max slope 45°; stairs via `ExtendedUpdate` (step-up 0.22 m, stick-to-floor 0.3 m); door openings validated at plan time (≥ 0.8 m wide, ≥ 2.0 m high) so the capsule always fits; first-person (eye at 1.65 m) and third-person (spring-arm camera with collision) views.
- **Doors:** each door is a Jolt dynamic body on a hinge constraint with a motor; "use" toggles the motor target; the character pushes it physically. Sliding and garage doors use slider constraints.
- **Animation:** Meshy-rigged character → ozz skeleton + clips (idle, walk, run, push, ride, open door); blend by speed; two-bone foot IK on stairs and slopes; skinning on the GPU (bone matrices in a storage buffer).
- **Mower:** push mower is a kinematic body attached in front of the character with handle IK; riding mower is a Jolt rigid body with four raycast wheels (simple suspension springs, steering, top speed 2.5 m/s). Its deck is a component `{ width 0.53 m (push) / 1.07 m (riding), cutHeight, active }` that the lawn system reads.

### 4.5 Save/load format

A project is one record plus blobs:

- **D1** `homebuilder_projects (id TEXT PK, user_id, name, created_at, updated_at, schema INTEGER, scene_json TEXT, thumb_key TEXT, blob_keys TEXT)`; one row per project, `scene_json` capped at 1 MB; `user_id` never returned in responses.
- **KV** blobs keyed `hb/project/<id>/<chunk>`: `terrain.f16` (heights), `lawn.rgba16f` (zstd-compressed lawn-state map), `thumb.webp`.
- **`scene_json`** (Zod-validated on the server, yyjson in C++):

```json
{
  "schema": 1,
  "units": "m",
  "lot": { "size": [60, 40], "terrain": "chunk:terrain" },
  "plan": {
    "levels": [{ "id": "L0", "elevation": 0, "height": 2.7 }],
    "nodes": [{ "id": "n1", "p": [0, 0], "level": "L0" }],
    "walls": [{ "id": "w1", "a": "n1", "b": "n2", "thickness": 0.15, "height": 2.7, "finish": { "in": "drywall-white", "out": "siding-lap-grey" } }],
    "openings": [{ "id": "o1", "wall": "w1", "at": 1.2, "width": 0.9, "sill": 0, "head": 2.05, "item": "door-panel-01" }],
    "roofs": [{ "id": "r1", "rooms": ["room1"], "type": "gable", "pitch": 0.5, "overhang": 0.4, "finish": "shingle-charcoal" }],
    "paving": [], "stairs": []
  },
  "items": [{ "id": "i1", "slug": "sofa-modern-01", "pos": [3, 0, 2], "yaw": 90, "level": "L0" }],
  "lights": [{ "id": "l1", "type": "spot", "pos": [2, 2.6, 2], "dir": [0, -1, 0], "lumens": 800, "kelvin": 3000, "shadow": true }],
  "lawn": { "map": "chunk:lawn", "area": [[-30, -20], [30, 20]], "baseHeight": 0.09 },
  "environment": { "hdri": "clear-noon", "timeOfDay": 13.5 }
}
```

- Schema migrations live in `io/Migrate.cpp` (C++) and are mirrored in the Zod schema; old saves always load.
- Routes: `GET/POST/DELETE /api/homebuilder-projects`, same-origin check on non-GET, sign-in required to save (guest edits stay in memory with a "sign in to save" notice).

---

## 5. Deep dive: GPU grass and lawn striping

### 5.1 Lawn-state texture

One `rgba16float` storage texture covering the lawn rectangle, 2048 × 2048 texels (a 60 × 40 m lot → 2.9 cm × 2.0 cm per texel; bigger lots keep 2048² and coarsen, or use 4096² on Ultra).

| Channel | Meaning | Range |
| --- | --- | --- |
| R | cut height `h` (metres) | 0.02 … 0.12 (uncut lawns default to `baseHeight`) |
| G | bend vector x (world X) | −1 … 1 |
| B | bend vector z (world Z) | −1 … 1 |
| A | lean strength `s` (how combed the blades are) | 0 … 1 |

World ↔ texel: `uv = (p.xz − areaMin) / (areaMax − areaMin)`.

Mask (not grass: house footprint, driveways, beds) is a separate `r8unorm` texture baked from the plan whenever it changes.

### 5.2 Mower stamping (compute, once per frame while moving)

The deck sweeps an oriented rectangle from the previous to the current position. The compute shader dispatches over the swept rectangle's texel bounds:

```wgsl
struct Deck { p0: vec2f, p1: vec2f, halfWidth: f32, cutHeight: f32, dir: vec2f, dt: f32 }

@compute @workgroup_size(8, 8)
fn stamp(@builtin(global_invocation_id) id: vec3u) {
  let texel = deck.originTexel + id.xy;
  let p = areaMin + (vec2f(texel) + 0.5) * texelSize;
  let seg = deck.p1 - deck.p0;
  let t = clamp(dot(p - deck.p0, seg) / max(dot(seg, seg), 1e-6), 0.0, 1.0);
  let d = length(p - (deck.p0 + seg * t));
  let edge = 1.0 - smoothstep(deck.halfWidth - 0.03, deck.halfWidth, d);
  if (edge <= 0.0) { return; }
  var s = textureLoad(lawnIn, texel, 0);
  s.r = mix(s.r, min(s.r, deck.cutHeight), edge);
  let combed = normalize(mix(s.gb * s.a, deck.dir, edge * 0.85) + vec2f(1e-5, 0.0));
  s.g = combed.x; s.b = combed.y;
  s.a = mix(s.a, 1.0, edge * 0.9);
  textureStore(lawnOut, texel, s);
}
```

- `deck.dir` is the mower's forward direction on the ground. Driving north combs blades north; the next pass driving south combs them south. That alternation is the whole stripe.
- Ping-pong two textures (or read-write storage where `readonly-and-readwrite-storage-textures` is available).
- **Recovery:** a slow relaxation pass every few seconds: `a -= 0.002 × dt_minutes`, `h += growth × dt` (off by default; a "time passes" slider in the UI turns days into seconds).
- Wheels flatten too: each wheel stamps a narrow rectangle with `a = max(a, 0.6)` along its direction, so tyre tracks show on uncut grass.

### 5.3 Blades: tiles, culling, drawing

- The lawn is split into 4 × 4 m tiles. Each tile has a fixed blade pattern generated from a hash of its coordinates (blue-noise positions, 600 blades/m² in the near band).
- **Cull compute pass** (per tile, then per blade): frustum test on the tile's AABB; distance band picks density (100 % within 12 m, 35 % to 30 m, 10 % to 50 m, none past 50 m, where the lawn is drawn as a shaded ground plane reading the same state texture so stripes continue to the horizon); masked texels and blades with `h` below 1 cm are dropped. Survivors are appended to a visible-instance buffer; one `drawIndirect` per LOD (7-vertex blade near, 3-vertex far).
- Budget: about 600 k visible blades on Ultra, 250 k High, 80 k Low, measured with `timestamp-query`.

**Vertex shader (per blade):**

```
inputs: base position b (world), per-blade random r ∈ [0,1)^3, vertex param v ∈ [0,1] up the blade, side ±1
L       = lawn-state at uv(b)             → h, bend = (G,B), s = A
height  = h × (0.85 + 0.3 r.x)
facing  = rotate2D(r.y × 2π)              (blade's own facing, in the ground plane)
lean    = s × bend + (1 − s) × facing × 0.15
lean   += wind(b, time) × 0.08 × (1 − 0.6 s)      (combed grass sways less)
θ       = clamp(length(lean), 0, 1) × 1.05 rad    (≈ 60° max lean)
leanDir = normalize(lean)
```

The bent blade is a quadratic Bezier (cheaper than an exact arc and indistinguishable at blade scale):

```
P0 = b
P1 = b + up × height
P2 = b + up × height × cos θ + leanDir × height × sin θ
pos(v) = (1−v)² P0 + 2(1−v)v P1 + v² P2   (P1 pulled down by 0.3 × θ to keep length)
width(v) = w0 × (1 − v^1.5), offset along facing-perpendicular × side
T = normalize(dPos/dv)  (blade tangent, passed to the fragment shader)
```

### 5.4 Why stripes appear, and the shading math

Looking along the mowing direction, light stripes are where blades lean **away** from you (you see their long, sunlit sides); dark stripes are where they lean **toward** you (you see their shaded bases and the soil gaps between them). The sun angle changes how strong that is. It is a matte, view-dependent effect, not shine, so it fits the gloss rule (grass: no specular highlight).

Fragment shading per blade (and, with the same formulas, on the far-field ground plane using the texel's bend vector):

```
V   = normalize(camera − p)          L = sun direction        N = blade normal (from facing, T)
vL  = normalize(V.xz)                 bend2 = s × bend (2D)
lean_view = dot(bend2, −vL)           ∈ [−s, s]   (+1: leaning away from the viewer)

1) Visible-side fraction (geometric):
   vis = 0.5 + 0.5 × lean_view × (1 − |V.y|)^0.5          (grazing views show more contrast)

2) Self-shadowing between blades (clump occlusion):
   occl = mix(1.0, 0.55, saturate(−lean_view)) × mix(1.0, 0.8, 1 − v)   (bases darker)

3) Diffuse (wrapped Lambert for thin leaves) + transmission:
   diff  = saturate((dot(N, L) + 0.35) / 1.35)
   trans = saturate(dot(−V, L)) ^ 4 × 0.25 × (1 − v × 0.5)

4) Anisotropic sheen (Kajiya-Kay diffuse term, NO specular lobe):
   TL = dot(T, L), TV = dot(T, V)
   sheen = sqrt(1 − TL²) × sqrt(1 − TV²) + TL × TV         (≈ cos of angle between light & view cones around the blade)
   sheen = saturate(sheen) ^ 2 × 0.35 × s                   (only combed grass has a common orientation)

color = albedo(r) × lightColor × (diff × occl + trans) × (0.7 + 0.6 × vis) + albedo × lightColor × sheen × occl
      + albedo × ambientSH(N) × AO × occl
specular F0 = 0 (gloss rule); no GGX term on grass.
```

- `albedo(r)` varies hue a little per blade and darkens toward the root; cut tips (blade length below the original height) get a slightly lighter, yellower tip band.
- The stripe contrast comes from `vis` and `occl` (geometry) and is amplified by `sheen`, which depends on the angle between blade tangent and sun, so stripes look strongest with the sun low or behind the viewer, as in real lawns.
- **Far field** (beyond 30–50 m): the ground plane uses `T = normalize(up × cos θ + bend × sin θ)` from the texel and the same formulas with `v = 0.7`, and a fade band blends blades into it, so there is no visible line where blades stop.
- Shadows: blades receive cascaded shadows; they cast only into a cheap screen-space contact-shadow term (casting into cascades at this density is too expensive).

### 5.5 Testing the lawn

- Native unit tests for the stamp math (CPU copy of the WGSL function): a north pass then a south pass produce opposite bend vectors; a pass at 4 cm leaves 4 cm; edges blend over 3 cm.
- A headless browser shot script (Playwright + Chrome WebGPU, like `scripts/module-gate.mjs`) mows a scripted serpentine path and compares the luminance of alternating stripes: must differ by 12–30 % at a 35° view, and by under 5 % straight down (stripes are a view effect).

---

## 6. Phased roadmap

Each milestone ends with a pull request that passes `modules` (assets check, build, tests), is merged and deployed, and is visible only to people granted `module:homebuilder` until Milestone 7.

### Milestone 1: WebGPU triangle inside the library

- `modules-src/homebuilder/` page, `module.json`, catalog entry (hidden), folder `CLAUDE.md` + `docs/agents/modules/homebuilder.md`.
- `native/` with CMake presets, `Dependencies.cmake` (glm, EnTT only for now), emdawnwebgpu device handed from TypeScript, swap chain, one WGSL pipeline drawing a triangle, resize, `requestAnimationFrame` loop, `hb_*` C API with command/event rings.
- `scripts/homebuilder-wasm.mjs` + `pnpm homebuilder:wasm` + `--check` added to `pnpm test`; committed `wasm/` with stamp; `_headers` rules.
- "Needs WebGPU" card for unsupported browsers.
- **Done when:** the deployed page shows the triangle in the hub iframe on Chrome/Edge and Safari 26, resizes cleanly at 4K, and CI fails if `native/` changes without a rebuild.

### Milestone 2: PBR renderer and the look

- GPU layer (buffers, textures, pipeline cache, upload ring), render graph, depth prepass, clustered forward PBR, IBL (prefiltered HDRI cubes made offline into `.ktx2`), cascaded shadows, SSAO, TAA/FXAA, ACES, exposure, Low/High/Ultra.
- fastgltf + meshopt decode + Basis transcode (KTX2 reader) and the material table with the gloss rule.
- Test scene: material spheres and a few CC0 props on a ground plane; `?debug=1` ImGui with GPU timings.
- **Done when:** Ultra holds 60 fps at 3840×2160 on the owner's PC with the test scene, a headless screenshot matches a reference within tolerance, and matte materials show no highlight.

### Milestone 3: Meshy + Blender asset pipeline and catalog

- `scripts/homebuilder/` (fetch, condition, publish), `blender/condition.py`, ktx CLI step, `sources.json`, `manifest.json`, KV 4K tier + read route, texture streaming and LRU budgets in the engine.
- First catalog: ~40 items (furniture, appliances, decor, trees, the push and riding mowers, one character) from Meshy generations, CC0 sources and owner drops; ~25 finish materials; 4 HDRIs.
- Overlay catalog browser with thumbnails; placing an item drops it at the cursor (no snapping yet).
- **Done when:** dropping a new model into `assets-src/homebuilder/drop/` with an `item.yaml` and running one command makes it appear in the catalog after deploy, at the right size, standing on the floor, under its triangle budget.

### Milestone 4: procedural house builder

- Plan graph, walls with openings (earcut), corners/T-joins, rooms, floors/ceilings, levels, stairs, roofs (rectangle types + straight skeleton), foundations (Manifold), terrain sculpting, driveways/patios, finishes per face, incremental rebuild, undo/redo.
- Placement system: surface snapping, grid, rotation, overlap checks, wall-mounted items, lights with shadows.
- Save/load: migration, `/api/homebuilder-projects`, Zod schema, KV blobs, thumbnails.
- **Done when:** a two-storey house with a hip roof, ten windows, three doors, a staircase, a furnished kitchen and lit rooms can be built in the UI, saved, reloaded on another device identically, and native tests cover wall meshing, room detection and save round-trips.

### Milestone 5: Walkthrough mode and the character

- Jolt world from the procedural meshes and item hulls; `CharacterVirtual`, stairs, slopes, first/third-person cameras, hinged and sliding doors, ozz animation with foot IK, Meshy-rigged character.
- Architect ↔ Walkthrough toggle that keeps the camera context; touch controls for mobile.
- **Done when:** the character can walk from the driveway through the front door, up the stairs and into every room of the Milestone 4 house without getting stuck, at 60 fps on High.

### Milestone 6: grass, mower and stripes

- Lawn-state texture, mask bake, stamp compute, relaxation/growth, tile culling compute + indirect draws, blade vertex/fragment shaders, far-field ground shading, wind.
- Push mower (character pushes, handle IK, sound) and riding mower (sit, steer, drive); deck height setting; tyre tracks.
- Lawn state saved in the project.
- **Done when:** mowing a serpentine pattern produces clear alternating stripes that change with view angle and sun as described in 5.4, the stripe test (5.5) passes, and Ultra holds 60 fps with ~600 k visible blades.

### Milestone 7: polish and release

- Profiling pass; optional pthreads build (COOP/COEP `credentialless` on the hub and module page) if it measurably helps Jolt and culling; dynamic resolution; time-of-day sun; photo mode (4K screenshot with the site's canvas re-encode); accessibility pass on the overlay (keyboard-only building, reduced motion disables camera easing); onboarding card; credits list from `sources.json`; module thumbnail; `docs/ENGINE-MAP.md` entry.
- Unhide in Module order.
- **Done when:** `pnpm gate` loads the module with no console errors, the overlay passes keyboard and screen-reader checks, and the module is visible to everyone.

---

## 7. Risks and how the plan handles them

| Risk | Mitigation |
| --- | --- |
| WebGPU not available (older Safari, some Linux/Android) | Clear message; everything else on the site keeps working. Re-evaluate a WebGL2 path only if many visitors are blocked. |
| emdawnwebgpu API churn between Emscripten versions | One pinned emsdk; upgrades are their own pull request with the stamp rebuilt. |
| Wasm size creep | 6 MB target, 12 MB hard fail in the stamp script; `-flto`, no exceptions/RTTI, ImGui excluded from release. |
| Memory on mobile | 2 GB max, 1.2 GB budget, Low tier caps textures at 1K and blades at 80 k; CPU copies freed after upload. |
| 4K texture sets bloating git | 1K/2K committed, 4K in KV by content hash. |
| Meshy has no community download API | Owner drop folder + CC0 libraries, with licences tracked per item. |
| Robust booleans | Walls never need them (2D holes); Manifold only for true 3D cases. |
| Grass cost at 4K | Distance bands, tile culling, far-field plane, `timestamp-query` budgets per tier. |
| CI can't compile C++ | Committed wasm + stamp check (Vector Arena's proven model); optional manual emsdk workflow. |
| Scope far larger than the core | Expansion milestones 8–14 each ship on their own; nothing in them blocks the core release at Milestone 7. |
| HD everything exceeding memory | Per-room residency (only rooms in or next to the view keep 4K maps and LOD0), virtual-texture-style mip streaming, hard GPU budgets per tier, and parametric parts that need no textures of their own beyond shared finishes. |
| Path tracer speed in compute | Bakes run progressively in idle frames and can be stopped; Photo mode is offline-quality by design (seconds to a minute per 4K still). |

---

## 8. Full feature scope

Every feature below is a **parametric family**: a C++ generator in `native/src/arch/` or `native/src/family/` that turns a small, editable parameter set (saved in the project JSON) into meshes, collision, finishes and snap points. The overlay shows each family's parameters in the inspector; changing one rebuilds only that piece. Families that need sculpted detail (a sofa, a bed, a lamp) are catalog models from the asset pipeline instead, with parametric options where it makes sense (sizes, fabrics, leg finishes).

### 8.1 Land: hills, slopes and grading

- **Lot size:** up to 256 × 256 m (about 16 acres) at 0.25 m resolution (1 M height samples, 2 MB as f16), with a coarser 1 m ring out to 1 km for the horizon so hills continue past the property line.
- **Start from real land (optional):** type an address or drop a pin; the server reads USGS 3DEP elevation for that spot (the same source the Montello bake uses, `modules-src/tello/tools/bake_map.py`) and fills the heightfield. Or start flat, or from presets (gentle slope, hilltop, valley, walkout lot, lakefront).
- **Sculpt brushes:** raise, lower, smooth, flatten to a height, ramp between two points, noise/roughen, terrace. Radius, strength, falloff.
- **Grading tools that think like a builder:**
  - *Building pad:* flatten under a footprint with a set margin and a set cut/fill slope (default 3:1) blending to the existing land.
  - *Max-slope solver:* any slope steeper than the soil's angle (configurable, default 2:1) is flagged red and can be fixed with one click by adding a **retaining wall** (block, poured concrete, timber, boulder) or a terraced bed.
  - *Walkout basement:* if the land falls away under a footprint, the basement wall on the low side becomes a walkout with its own doors and windows automatically.
  - *Inclines and ramps:* driveway/walk grade checks (warn over 12 %, block over 20 %), accessible ramps (1:12 with landings and rails), exterior steps that fit the grade (rise and run solved from the height difference).
  - *Drainage view:* arrows show where water runs; swales and dry creek beds can be drawn; downspouts connect to them.
  - *Cut/fill report:* cubic yards moved, for the cost estimate (8.10).
- **Ground materials painted on the land:** lawn (feeds the grass system), meadow/tall grass, mulch, river rock, gravel, dirt, sand, forest floor, snow layer; blended by a splat map (4 layers per 32 m chunk, height-based blending so rocks poke through soil).

### 8.2 Driveways, walks and hardscape

- Spline-drawn **driveways** (single, double, circular, side-load turnaround, with parking pads and a garage apron that meets the slab exactly), **walks and paths** (straight, curved, stepping stones), **patios** of any outline.
- Materials: broom-finish and stamped concrete, exposed aggregate, asphalt, gravel with edging, brick and paver patterns (running bond, herringbone 45/90, basket weave, ashlar), flagstone, permeable pavers. Paver patterns are generated as real geometry near the camera (bevelled stones, sand joints) and as a texture farther away.
- Edging, curbs, borders, expansion joints placed automatically on concrete every 3 m.
- Everything conforms to the terrain and is graded to drain (2 % cross slope by default).

### 8.3 Porches, decks and outdoor structures

- **Porches:** front, wraparound, side, back; covered (shed, gable or hip porch roof tied into the main roof) or open; screened porches with screen panels and a screen door; porch floor in concrete, wood or composite; steps that fit the grade.
- **Posts and columns:** square, tapered Craftsman, round Tuscan, steel, cedar 6×6/8×8 timber with knee braces; stone or brick bases.
- **Railings:** wood balusters, cable rail, glass panels, horizontal metal, black steel; code checks (guard required above 30 in / 0.76 m, max 4 in / 10 cm gaps).
- **Decks:** multi-level, any outline, board direction and pattern (straight, diagonal, picture-frame border), joists and beams visible from below, stairs and landings, built-in benches and planters.
- **Pergolas, gazebos, carports, sheds, detached garages, shop buildings.**
- **Outdoor living:** outdoor kitchen (counters, grill, fridge, sink), fire pit, fireplace, hot tub, in-ground pool (shape drawn freely, depth profile, coping, decking, water rendering per the gloss rule's water exception), pond.
- **Fences and gates:** privacy, picket, split rail, horse fence, black aluminium, chain link, farm gate; they follow the terrain (stepped or racked).
- **Lighting outside:** path lights, wall sconces, soffit lights, string lights, landscape up-lights, post lanterns.

### 8.4 Landscaping, plants and flowers

- **Plant system** (`native/src/plants/`): each species is a parametric description (stem/branch rules, leaf and petal shapes, sizes, colours by season, bloom months), built at load into instanced meshes with 3 LODs and a billboard impostor; close-ups use Meshy/CC0 hero meshes where they look better.
- **Species library (launch target 80+):** flowers (tulip, daffodil, hydrangea, rose, coneflower, black-eyed Susan, peony, lavender, daylily, hosta, salvia, petunia, marigold, zinnia, sunflower, mums …), ornamental grasses, shrubs (boxwood, arborvitae, juniper, spirea, lilac), hedges (trimmed box shapes from a spline), trees (maple, oak, birch, pine, spruce, red bud, dogwood, fruit trees, palm) with wind sway by branch level.
- **Tools:** planting brush (density, species mix, random scale/rotation), single-plant placement, garden bed tool (outline → edging + mulch + soil mound + mixed planting by height: tall at the back, short at the front), tree rings, planters and window boxes that snap to porch rails and windows.
- **Seasons and time:** month slider changes bloom state, leaf colour and lawn colour; a "grow" slider shows plants at planting and after 1, 5, 10 years.
- **Rendering:** two-sided leaves with transmission (light through petals and leaves), wind from one shared wind field (the same one the grass uses), matte per the gloss rule (no specular on leaves or petals).

### 8.5 Barndominiums and post-frame buildings

- **Structural system** (`native/src/arch/postframe/`): post-frame (wood posts on a grid, girts, purlins, trusses) or steel frame (rigid frames, purlins, girts). Bay spacing, eave height (10–20 ft / 3–6 m), clear span, truss type, roof pitch (single slope, gable 1:12–6:12), overhangs and gable extensions, all parametric; the frame is real geometry that shows in unfinished spaces and in the "show structure" view.
- **Envelope:** exposed-fastener or standing-seam metal panels (wall and roof, with the panel rib profile as geometry near the camera), wainscot (stone, brick, metal in a contrast colour), board-and-batten, mixed cladding per wall; trims (eave, rake, corner, base) in matching or contrast colours; colour charts as finishes. Metal panels are `glossy` under the gloss rule (15 % of normal gloss).
- **Openings:** roll-up and sectional overhead doors, sliding barn doors on track, man doors, large windows, gable-end glass walls.
- **Barndominium layouts:** shop bays + living quarters under one roof, lean-tos (enclosed or open) on any side, wrap porches with timber or steel posts, mezzanine/loft with railing over the great room, high ceilings with exposed trusses, interior walls stopping at the ceiling or running to the roof.
- **Templates:** 30×40, 40×60 with shop, 50×80 with lean-to, two-storey with loft, all fully editable after starting.

### 8.6 Modern houses and other styles

- **Roofs:** flat with parapets and scuppers, low-slope shed, butterfly, gable, hip, Dutch gable, gambrel, mansard, clerestory shed pairs, dormers (shed, gable, eyebrow), cricket, skylights, solar panels.
- **Modern elements:** floor-to-ceiling glazing and window walls, corner windows with no post, multi-slide and pocket doors, cantilevered volumes and overhangs, flat-roof canopies, mixed cladding (board-and-batten, fibre cement panels, horizontal wood, stucco, stone veneer, brick, metal), black window frames, horizontal slat fences and screens, linear fireplaces.
- **Style presets** that set defaults (roof pitch, trims, cladding, window grids, colours): modern farmhouse, contemporary, mid-century, Craftsman, ranch, colonial, Cape Cod, A-frame, cabin, barndominium, Mediterranean. They change defaults only; every piece stays editable.
- **Garages:** attached/detached, 1–4 bays, carriage-style or modern doors, bonus room above.

### 8.7 Interiors: finishes, trim and built-ins

- **Walls:** paint by named colour (with sheen choice that maps onto the gloss rule: flat/eggshell are `matte`; semi-gloss trim paint is `glossy` at 15 %), wallpaper, shiplap, board-and-batten, wainscot, stone or brick feature walls, tile walls.
- **Floors:** hardwood and LVP generated as real planks (plank width, length mix, stagger, pattern: straight, herringbone, chevron, parquet), each plank picking a different region of a large wood atlas so no two repeat; tile with real grout lines (size, layout: grid, offset, 1/3 offset, herringbone, hex, penny; grout colour and width); polished concrete; stone.
- **Carpet:** wall-to-wall and area rugs (see 9.4 for rendering): pile type (cut, loop, Berber, shag, frieze), pile height, colour, pattern; rugs sized to the room and snapped under furniture groups.
- **Ceilings:** flat, tray, coffered, vaulted, cathedral, exposed beams (box or solid), tongue-and-groove wood, beadboard.
- **Trim package:** baseboard, shoe, door and window casing, crown, chair rail, window stools and aprons; profiles from a library (modern square, Craftsman, colonial ogee); applied automatically to every wall and opening, with mitres solved at corners.
- **Doors:** panel styles (flat slab, shaker, 2/5/6-panel, glass, barn, pocket, bifold, French), hardware finishes, swing direction.
- **Stairs:** straight, L, U, winder, spiral, floating treads with stringer or wall mount, open risers; railings to match (8.3).
- **Fireplaces:** linear gas, traditional masonry, stone surround to ceiling, mantel styles, wood stove.

### 8.8 Kitchens, bathrooms and laundry

- **Cabinet system** (`native/src/family/cabinets/`): base, wall, tall, corner, island, peninsula; widths in 3 in / 7.5 cm steps; door styles (shaker, slab, raised panel, glass), finishes, hardware; filler strips and end panels solved automatically; toe kick, crown and light rail.
- **Countertops** generated from the cabinet run with overhangs, waterfall ends, cut-outs for sinks and cooktops, edge profiles; quartz, granite, marble, butcher block, concrete (glossy stones at 15 % gloss).
- **Backsplash** tile to the wall cabinets or to the ceiling; open shelving; range hoods (wall, island, custom plaster).
- **Appliances** (catalog models with parametric widths): range, cooktop, wall ovens, fridge (French door, side-by-side, panel-ready), dishwasher, microwave drawer, wine fridge, washer/dryer. Generic, no brand marks.
- **Bathrooms:** vanities (single/double, floating), mirrors, toilets, tubs (alcove, freestanding, drop-in), showers with curbless pans, glass enclosures, tile niches and benches, fixtures in chosen finish.
- **Smart layout helpers:** the work-triangle check, clearance checks (36–42 in / 0.9–1.07 m walkways), toilet and shower clearances.

### 8.9 Furniture, decor and lighting (HD)

- **Catalog target at full scope:** 600+ items across living, dining, bedroom, office, kids, outdoor, decor (art, mirrors, books, vases, plants in pots, throws, pillows), window treatments and lighting.
- **HD tier:** hero furniture gets LOD0 up to 60 k triangles and 4K BaseColor/Normal/ORM, loaded only when the item is close and in a resident room (9.6).
- **Configurable items:** sectional sofas from modules (arm, armless, corner, chaise, ottoman), bed sizes (twin → California king) with bedding variations, dining tables with chair count, shelving with book fill, rugs by size, curtains by window size.
- **Fabrics and materials:** one fabric library (linen, velvet, boucle, leather, wool, cotton) applies to any upholstered item; wood finishes; metals.
- **Window treatments:** curtains (pleat style, length, open amount; cloth draped by a precomputed simulation per width and fullness), roman shades, roller shades, blinds (tilt angle lets real light through in the path tracer).
- **Lighting fixtures:** recessed cans, pendants, chandeliers, sconces, ceiling fans with lights, under-cabinet strips, floor and table lamps, LED cove strips; each with real lumens, colour temperature and an IES profile where it matters; lamps can be switched on/off in Walkthrough.
- **Smart placement:** furniture groups (sofa + coffee table + rug + chairs as one group), "arrange room" suggestions by room type and size, wall-hugging for beds and dressers, centre-on-wall for art, auto-height for wall items (art at 57 in / 1.45 m centre).

### 8.10 Design and planning tools

- **Measurements:** live dimensions on walls and openings, tape-measure tool, room areas, total heated square footage per level, ceiling heights.
- **Views:** 2D floor plans per level (exportable as SVG/PDF), elevations (front, rear, sides), sections, site plan with property lines and setbacks, 3D dollhouse cut-away, walkthrough.
- **Sun and shadow study:** real sun position from the lot's latitude, date and time; shadow animation across a day.
- **Material take-off and rough cost estimate:** concrete yards, framing linear feet, siding and roofing squares, drywall sheets, flooring area by type, paint gallons, cut/fill, with editable unit prices; exported as CSV.
- **Versions and options:** save design options (Option A/B), compare side by side, revert.
- **Presentation:** Photo mode (9.3), guided camera tours rendered in the browser, shareable read-only link for a project.

---

## 9. Rendering beyond the baseline

The Milestone 2 renderer (section 4.2) is the realtime core. These additions make interiors and close-ups look real.

### 9.1 Global illumination

- **In-browser path tracer** (`native/src/render/trace/`): a compute-shader path tracer over a two-level BVH (per-mesh BLAS built in C++ with SAH, TLAS over instances, both in storage buffers), with the same materials as the raster renderer (including the gloss rule), next-event estimation for the sun, sky and area lights, Russian roulette, and an edge-aware denoiser (à-trous with albedo/normal guides).
- **What it bakes:**
  - *Irradiance probe grid* (every 0.5 m inside rooms, 2 m outside, L2 spherical harmonics + visibility for leak prevention) that lights furniture, characters and anything movable.
  - *Lightmaps* (second UV set generated by xatlas for the house shell: walls, floors, ceilings, built-ins) for sharp contact bounce and colour bleed.
  - *Reflection probes* per room (parallax-corrected boxes) for glossy floors, counters and glass.
- **When it bakes:** progressively during idle frames after an edit, room by room starting where the camera is; the realtime view uses the last result and blends in the new one. A small "lighting updating" indicator shows progress. Bakes are saved in the project's KV blobs so reloads are instant.
- **Library additions:** xatlas (MIT) for lightmap UVs.

### 9.2 Lights and shadows

- **Area lights** with linearly transformed cosines (LTC) for windows (sky light pouring in), LED strips, and large fixtures; **IES profiles** on spots and cans.
- **Contact shadows** (screen-space) for small objects on counters and floors; **ray-traced soft sun shadows** in Photo mode.
- **Volumetric light** (froxel fog, low density) for sunbeams through windows and a soft haze outdoors.
- **Screen-space reflections** combined with reflection probes for the `glossy` and `clear` classes; matte surfaces get none.

### 9.3 Photo mode

- Switches the view to the path tracer at full resolution (up to 3840×2160, or 7680×4320 tiled for print), 256–2048 samples, depth of field, physical camera (focal length, aperture, shutter, ISO, white balance), two-point perspective correction for architecture shots.
- Saves through the site's canvas re-encode as PNG/WebP, and optionally to the project.

### 9.4 Materials that need special shading

- **Carpet:** a height-field fibre layer (parallax occlusion near the camera, shell layers within 2 m for the pile silhouette on rug edges), per-fibre colour variation, and pile direction that you can see when walked on (footprints relax over time, like the lawn map but per room at lower resolution). Matte: no specular lobe; brightness varies with view angle the same way mown grass does (section 5.4), which is the real effect on cut pile.
- **Fabric:** matte diffuse with a woven micro-normal; velvet and chenille get a soft view-angle brightening at their edges with no highlight (flagged for the owner to review against the gloss rule).
- **Wood:** per-plank variation from a 16K virtual wood atlas, matte unless "varnished" (then 15 % gloss).
- **Stone, tile, quartz:** clear-coat layer for polished stone at 15 % gloss; grout as real geometry near the camera.
- **Glass:** thin-surface transmission with Fresnel reflection for windows (full reflection, clear-class exception), rough glass for frosted panels, refraction only in Photo mode.
- **Water:** pools and ponds with screen-space refraction, caustics in Photo mode, normal-mapped waves (water exception).
- **Skin and hair** of the walkthrough character: matte per the gloss rule.

### 9.5 Detail where the camera is

- **Geometry detail on demand:** bricks, siding laps, metal panel ribs, shingles, pavers and grout are real geometry within a few metres of the camera (generated per wall chunk and cached), parallax-mapped textures farther away, flat textures beyond.
- **Decals:** wear, dirt at the base of walls, water stains on concrete, tyre marks on the driveway (optional "lived-in" slider; off by default).

### 9.6 Memory at full scope

| Pool | Ultra | High | Low |
| --- | --- | --- | --- |
| GPU textures | 2.0 GB | 900 MB | 350 MB |
| GPU meshes | 600 MB | 350 MB | 150 MB |
| Probes, lightmaps, lawn, BVH | 400 MB | 250 MB | 120 MB |
| wasm heap | ≤ 1.2 GB | ≤ 900 MB | ≤ 600 MB |

- **Room residency:** the plan graph knows which room the camera is in and which rooms are visible through doors and windows; only those keep LOD0 and 4K maps; others drop to LOD1/1K.
- **Shared finishes:** parametric architecture uses a shared finish library instead of unique textures, so a whole house adds almost no texture memory.

---

## 10. Modeling tools and editor UX

- **Draw modes:** draw walls by clicking points (with angle snapping, length typed as you go: `12'6"` or `3.81 m`), draw rooms as rectangles or polygons, trace a footprint over an imported floor plan image or site plan.
- **Selection and editing:** click, box and lasso select; move, rotate, scale with gizmos; align and distribute; copy/paste with offset; arrays (posts, fence sections, cabinets); mirror; group/ungroup; lock; hide/isolate; per-level visibility.
- **Snapping:** grid, endpoints, midpoints, wall faces and centrelines, other items' edges, alignment guides with live distances, perpendicular/parallel.
- **Smart constraints:** windows keep their distance from corners when a wall moves, roofs follow footprints, stairs re-solve when the floor height changes, cabinets reflow when a run's length changes.
- **Custom shapes:** a small solid-modeling tool (extrude a 2D outline, boolean add/subtract with Manifold, bevel) for built-ins and one-off pieces, plus import of the owner's own `.glb` through the asset pipeline.
- **History:** unlimited undo/redo in the session, named checkpoints saved with the project.
- **Input:** mouse + keyboard (shortcuts for every tool, listed in a help panel), touch (two-finger orbit/pan/zoom, long-press for context), and gamepad in Walkthrough.
- **Accessibility:** every tool is reachable by keyboard; inspector fields are real inputs with labels; reduced motion turns off camera easing and plant sway.

---

## 11. Expansion roadmap (Milestones 8–14)

The core release (Milestone 7) ships first. Each expansion milestone is its own pull request series, merged and deployed when done, with tests for its parametric generators (native doctest: mesh validity, no holes, expected areas/volumes, save round-trip).

### Milestone 8: land, driveways and hardscape
Large lots, real elevation import, grading tools (pads, max-slope solver, retaining walls, walkouts, ramps, steps), drainage view, ground splat painting, driveways/walks/patios with paver patterns as geometry, edging and joints.
**Done when:** a sloped 2-acre lot can be graded for a walkout house with a curved driveway under 12 % grade, retaining walls where needed and a paver patio, all saved and reloaded identically.

### Milestone 9: porches, decks, outdoor living and fences
Porch and deck families, posts, railings with code checks, pergolas, sheds and detached garages, outdoor kitchen, fire pit, pool and hot tub, fences and gates, exterior lighting.
**Done when:** a wraparound porch with tied-in roof, a two-level deck with stairs to the patio, a pool and a stepped fence on a slope all build without gaps or floating pieces (automated geometry checks).

### Milestone 10: landscaping and flowers
Plant system, 80+ species, planting brush, garden beds, hedges, trees with wind, seasons and growth sliders.
**Done when:** a front bed with 200 mixed flowers and shrubs and 30 trees on the lot renders at 60 fps on High, and the month slider shows bloom and leaf changes.

### Milestone 11: barndominiums, modern houses and styles
Post-frame and steel-frame systems, metal envelope with panel profiles, overhead and barn doors, lean-tos, mezzanines, exposed trusses; modern roof types, parapets, window walls, cantilevers; style presets and templates.
**Done when:** each template (30×40, 40×60 shop, 50×80 lean-to, modern flat-roof two-storey, modern farmhouse) builds from one click and every parameter can be changed afterwards.

### Milestone 12: interiors, kitchens and baths
Wall finishes, plank and tile floors as geometry, carpet rendering, ceiling types, trim package with mitres, door styles, stair types, fireplaces, cabinet system, countertops, backsplash, appliances, bathroom families, clearance helpers.
**Done when:** a full kitchen (L with island, waterfall counter, tiled backsplash, hood) and a primary bath (double vanity, curbless shower, freestanding tub) can be built in under 15 minutes by keyboard and mouse, with trim and filler strips solved automatically.

### Milestone 13: HD furniture, decor and lighting
Catalog growth to 600+ items through the asset pipeline (Meshy batch runs with a credit report per batch, CC0 sources, owner drops), HD tier and room residency, configurable items, fabric library, window treatments, lighting fixtures with IES, furniture groups and "arrange room".
**Done when:** a fully furnished 2,500 ft² house stays inside the High memory budget and every room's close-up shows 4K detail within 2 seconds of entering it.

### Milestone 14: realism and presentation
Path tracer, GI bakes (probes, lightmaps, reflection probes), area lights, contact shadows, volumetrics, SSR, Photo mode, geometry detail on demand, decals, design tools (plans, elevations, sun study, take-off and cost estimate, design options, tours, read-only share links).
**Done when:** a Photo mode still of a furnished living room at 4K, 1024 samples, finishes in under a minute on the owner's PC; the realtime view with baked GI is visibly closer to it than the Milestone 7 view (side-by-side comparison committed with the PR); plan and elevation exports open correctly in a PDF viewer.
