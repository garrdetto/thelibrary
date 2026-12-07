# Home Builder

Home builder and property walkthrough (`homebuilder`). Its engine is C++20 compiled to WebAssembly with Emscripten and drawn with WebGPU through the `emdawnwebgpu` port. The full design and milestones are in `ARCHITECTURE_PLAN.md` at the repository root; keep this file to what is built.

## Status

Milestone 1 (engine check): the page loads the wasm engine, which opens WebGPU, attaches to the canvas and draws a spinning triangle through EnTT and glm, with commands from the page (background colour, spin) and events back (ready, errors, device lost, per-frame stats). Graphics Low / High / Ultra set the render resolution (Ultra renders at device pixels up to 3840×2160).

The module is private: `homebuilder` is in `privateModuleIds` (`src/lib/module-layout.ts`), so only administrators and people granted `module:homebuilder` see it.

## Files

- `modules-src/homebuilder/index.html`, `index.ts` — the page (canvas, status panel, view controls, loading and error cards).
- `modules-src/homebuilder/client/main.ts` — WebGPU check, canvas sizing by quality (`tl-homebuilder-quality` in local storage, a per-browser convenience), the frame loop, event handling, `window.__hb` status for checks (`state`, `frames`, `width`, `height`, `cpuMs`, `features`).
- `modules-src/homebuilder/client/wasm/Engine.ts` — loads `wasm/homebuilder.mjs` with the hashed `homebuilder.wasm` URL, wraps the C API; `Protocol.ts` — command encoders and the event decoder (must match `native/src/core/Protocol.h`).
- `modules-src/homebuilder/native/` — the engine: `CMakeLists.txt`, `CMakePresets.json` (`web-release`, `web-debug`; build folder `.homebuilder-build/`, git-ignored), `cmake/Dependencies.cmake` (every `FetchContent` pin: glm 1.0.3, EnTT v3.16.0), `cmake/Shaders.cmake` (embeds `shaders/*.wgsl` as `hb::shaders::k_<name>`), `src/core` (record buffers and the command/event protocol), `src/gpu/Device` (adapter, device, optional features, canvas surface), `src/render/TriangleRenderer`, `src/scene/Scene` (EnTT registry), `src/platform/web` (`App`, the exported `hb_*` C API).
- `modules-src/homebuilder/wasm/` — committed build output: `homebuilder.mjs`, `homebuilder.wasm`, `homebuilder.wasm.json` (stamp: Emscripten version, source hash, output hashes, size), `homebuilder.d.mts` (types for the loader). `.gitattributes` keeps the loader byte-exact.
- `scripts/homebuilder-wasm.mjs` — `pnpm homebuilder:wasm` builds and stamps; `--debug` builds with assertions (refused by the check); `--check` (in `pnpm test`, shard 2) fails when `native/` changed without a rebuild, an output was altered, or the wasm passes 12 MB.

## Building

- Emscripten is pinned to **7.0.1** (`EMSCRIPTEN_VERSION` in the script, folded into the source hash). Install emsdk, `emsdk install 7.0.1`, `emsdk activate 7.0.1`, and set `EMSDK` (or keep emsdk in a folder named `emsdk` beside the repository).
- CMake (3.24+) and Ninja from PATH, `CMAKE` / `NINJA`, or `pip install --user cmake ninja`.
- `pnpm homebuilder:wasm`, then commit `modules-src/homebuilder/wasm/`. CI and Workers Builds never compile C++; they bundle the committed output through `vite.modules.ts`.
- Changing a pin, a flag or the Emscripten version changes the source hash, so the wasm must be rebuilt and committed in the same change.

## C API and protocol

- `hb_init(width, height)` starts the asynchronous WebGPU start-up (1 when started); `hb_resize`, `hb_frame(timeMs)` (the page drives it from `requestAnimationFrame`), `hb_shutdown`, `hb_command_ring`, `hb_event_ring`, `hb_input_block` (256 bytes, unused yet).
- Command and event buffers: 16-byte header (`used`, `capacity`, `dropped`, reserved) then records of `u16 type, u16 size, payload` padded to 4 bytes, little-endian. The page appends commands and the engine applies them at the start of `hb_frame`; the engine appends events and the page reads and clears them after each frame.
- Commands: `SetBackground` (3 × f32), `SetSpin` (u32). Events: `Ready` (feature bits, max 2D texture size), `Error` (code + text), `FrameStats` (frame, width, height, CPU ms), `DeviceLost` (text).

## Testing

- Serve `public/` after a build (or build only this page with a one-off script that keeps `homebuilder` in `learningModulesConfig`'s inputs) and open `/modules/homebuilder.html`.
- The in-app browser pane stops `requestAnimationFrame` while hidden; measure frames in headless Chrome with a GPU (Playwright, `channel: 'chrome'`, `--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist`) and read `window.__hb`.

## Rules

- Visible copy says learning module, never game.
- WebGPU only; browsers without it get the "needs WebGPU" card.
- Gloss rule applies to every material the renderer adds (see `ARCHITECTURE_PLAN.md` section 4.2).
- Large data (4K textures, HDRIs) will follow Quarry Works' KV pattern (`src/server/quarry-data.ts`, `scripts/quarry-data.mjs`) rather than going into git.
