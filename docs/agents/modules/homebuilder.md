# Home Builder

Home builder and property walkthrough (`homebuilder`). Its engine is C++20 compiled to WebAssembly with Emscripten and drawn with WebGPU through the `emdawnwebgpu` port. The full design and milestones are in `ARCHITECTURE_PLAN.md` at the repository root; keep this file to what is built.

## Status

Milestone 2a (materials lab): the engine renders a test scene (material spheres in three rows: matte class, glossy paint by roughness, glossy metal by roughness; a clear-class glass sphere; brick wall, drywall pillar, wood crate on a concrete ground) with physically based shading (GGX, height-correlated Smith, Schlick with F90 tied to the gloss rule), split-sum image-based lighting generated on the GPU from the analytic sky (environment cube with mips, irradiance, GGX prefilter, BRDF lookup table), cascaded sun shadows (stable, texel-snapped, 5×5 PCF, normal-offset bias), an analytic sky with sun disk, ACES tone mapping with exposure, and FXAA. An orbit camera follows mouse, touch and keyboard input; sliders set sun height, sun direction and exposure.

Graphics: Low (1 render pixel per CSS pixel, 2 cascades, 1024 shadow map, 40 m shadows), High (device pixels up to 2×, 4 cascades, 2048, 80 m), Ultra (device pixels up to 3840×2160, 4 cascades, 4096, 120 m). `?quality=low|high|ultra` overrides the saved choice. Measured in headless Chrome on the owner's RTX 4060: Ultra at 3840×2160 about 64 fps.

Milestone 2b (next): glTF (fastgltf + meshopt) and KTX2/Basis textures with normal maps, HDRI skies from offline-prefiltered `.ktx2`, SSAO, TAA, Dear ImGui debug overlay with GPU timings.

The module is private: `homebuilder` is in `privateModuleIds` (`src/lib/module-layout.ts`), so only administrators and people granted `module:homebuilder` see it.

## Files

- `modules-src/homebuilder/index.html`, `index.ts` — the page (canvas, status panel, view controls, loading and error cards).
- `modules-src/homebuilder/client/main.ts` — WebGPU check, canvas sizing by quality (`tl-homebuilder-quality` in local storage, a per-browser convenience; `?quality=` overrides), sun and exposure sliders, the frame loop, event handling, `window.__hb` status for checks (`state`, `frames`, `width`, `height`, `cpuMs`, `draws`, `triangles`, `features`, `errors` with every WebGPU validation message).
- `modules-src/homebuilder/client/input/CameraInput.ts` — pointer (drag orbit, right/Shift-drag pan, pinch), wheel and arrow/plus/minus keys → per-frame deltas written to the input block.
- `modules-src/homebuilder/client/wasm/Engine.ts` — loads `wasm/homebuilder.mjs` with the hashed `homebuilder.wasm` URL, wraps the C API; `Protocol.ts` — command encoders and the event decoder (must match `native/src/core/Protocol.h`).
- `modules-src/homebuilder/native/` — the engine: `CMakeLists.txt`, `CMakePresets.json` (`web-release`, `web-debug`; build folder `.homebuilder-build/`, git-ignored), `cmake/Dependencies.cmake` (every `FetchContent` pin: glm 1.0.3, EnTT v3.16.0), `cmake/Shaders.cmake` (embeds `shaders/*.wgsl` as `hb::shaders::k_<name>`), `src/core` (record buffers and the command/event protocol), `src/gpu/Device` (adapter, device, optional features, canvas surface), `src/gpu/Gpu` (buffer, texture, sampler, bind group and pipeline helpers), `src/render/Mesh` (sphere, plane, box; GPU upload), `src/render/Material` (surface classes and `applyGlossRule`), `src/render/SkyIbl` (GPU-generated environment, irradiance, prefilter and BRDF LUT), `src/render/Renderer` (cascades, shadow pass, PBR forward pass, sky, tone map, FXAA, quality tiers), `src/scene/Scene` (EnTT registry with `Transform` and `MeshRenderer`, `OrbitCamera`, `Sun`, the materials test scene), `src/platform/web` (`App`, the exported `hb_*` C API). Shaders in `shaders/`: `common.wgsl` (frame layout, sampling helpers, GGX), `sky_model.wgsl`, `ibl.wgsl`, `brdf_lut.wgsl`, `pbr.wgsl`, `shadow.wgsl`, `post.wgsl` (fullscreen sky, ACES tone map, FXAA); C++ concatenates `common` and `sky_model` in front where needed. WGSL reserves some ordinary words (`target` among them); a bad shader shows up in `window.__hb.errors`.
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
- Commands: `SetQuality` (u32: 0 Low, 1 High, 2 Ultra), `SetExposure` (f32 EV), `SetSun` (f32 azimuth, f32 elevation, radians). Events: `Ready` (feature bits, max 2D texture size), `Error` (code + text), `FrameStats` (frame, width, height, CPU ms, draws, triangles), `DeviceLost` (text).
- Input block: five f32 deltas (orbit x/y, pan x/y, zoom) that the page adds to each frame and the engine applies and clears.
- Gloss rule: `applyGlossRule` turns each material's class into the shader's values: Matte → roughness ≥ 0.85, metallic 0, F0 and F90 0 (no specular at all, not even at grazing angles); Glossy → roughness pulled to 15 % of its gloss (`1 − 0.15 × (1 − r)`); Clear (glass, water) unchanged.

## Testing

- Serve `public/` after a build (or build only this page with a one-off script that keeps `homebuilder` in `learningModulesConfig`'s inputs) and open `/modules/homebuilder.html`.
- The in-app browser pane stops `requestAnimationFrame` while hidden; measure frames in headless Chrome with a GPU (Playwright, `channel: 'chrome'`, `--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist`) and read `window.__hb`.

## Rules

- Visible copy says learning module, never game.
- WebGPU only; browsers without it get the "needs WebGPU" card.
- Gloss rule applies to every material the renderer adds (see `ARCHITECTURE_PLAN.md` section 4.2).
- Large data (4K textures, HDRIs) will follow Quarry Works' KV pattern (`src/server/quarry-data.ts`, `scripts/quarry-data.mjs`) rather than going into git.
