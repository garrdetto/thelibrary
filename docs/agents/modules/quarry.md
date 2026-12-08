# Quarry Works

Shared open-pit quarry (`quarry`): excavators, haul trucks, dozers, a wheel loader and drill rigs on a dug-and-built voxel pit, a crew of ten, skills and outfits. Its engine is C++20 compiled to WebAssembly with Emscripten, drawn with WebGPU (Dawn) and simulated with Jolt Physics. It is not on `engine/` and not built by `vite.modules.ts`: `modules-src/quarry/` has no `index.ts`, so the module build skips it, and the built page is committed in `public/modules/quarry/`.

## Files

- `modules-src/quarry/engine/` — the engine (`src/`: `main.cpp` loop and commands, `game.cpp` gameplay, `game_net.inl` shared-world sync, `terrain.cpp` voxel terrain, `physics.cpp` Jolt wrapper, `renderer.cpp` deferred PBR, `progression.cpp` skills and XP; `shaders/*.wgsl` embedded at build time by `tools/embed_shaders.py`; `src/lib_quarry.js` the browser helpers).
- `modules-src/quarry/web/` — page sources: `index.html`, `boot.js` (WebGPU start-up, graphics settings, the split-asset loader `Module.qGet`), `ui.js` (HUD, keycaps, minimap, pause menu, appearance editor, outfits), `net.js` (`window.QSite`: account profile and the shared world link). `admin.html` is the standalone outfit editor for running the engine outside the site; on the site, outfits are edited in the admin console.
- `modules-src/quarry/tools/` — `blender_export.py` (Meshy GLB → engine models and BC7/BC5 textures, skin / vest / trim masks in albedo alpha; `blender_export.py skinned` writes the people), `split_assets.py`, `publish.sh`, `shot.js` (Playwright capture: `node tools/shot.js out.png w h "?query" "cmd|ms N|js expr" frames`, `QBASE=` for another server), `meshy_gen.py`, `meshy_anim.py` (rigs the three bodies and fetches library clips from the Meshy API), `strip_clips.py` (cuts a clip GLB down to its armature, action and a token skin for the repository).
- `modules-src/quarry/assets-src/` — source art: Meshy GLBs (`meshy/`) and Poly Haven CC0 ground textures (`polyhaven/`).
- `public/modules/quarry/` — the served page: page scripts, `quarry.js`, `quarry.wasm`, and `data/` (models, textures, terrain and sky) at full quality.
- `src/server/quarry-world.ts` (`QuarryWorld` Durable Object), `src/server/routes/quarry.ts` (`/api/quarry`), `src/lib/quarry-outfits.ts` (outfit schema, defaults, overall level), `src/components/admin/QuarryOutfits.tsx` (admin console → Module settings → Quarry Works → Outfits, `#admin/quarry-outfits`), `migrations/0057_quarry.sql`.

## Building and publishing

Needs Emscripten (emsdk) and the libraries the build file expects under `modules-src/quarry/third_party/` (not committed): JoltPhysics at commit `879106b09be5a88bc68a6316ee5acabd5d28934b`, glm at `6f14f4792a0cde5d0cf2c910506724d61cb95834`, cgltf at `85cd62382dfea638278962690cf515023f33ed00`. Configure with `emcmake cmake -G Ninja -B build -DCMAKE_BUILD_TYPE=Release` and build with `ninja -C build`; the build writes `quarry.js` and `quarry.wasm` next to the page sources. Models and textures are produced by `tools/blender_export.py` into a `data/` folder. Then run `modules-src/quarry/tools/publish.sh <folder with quarry.js, quarry.wasm and data/>`.

Full-quality assets (owner's rule: nothing is cut down). Files over 20 MiB (the 4K terrain textures, the sky) are split byte-exact into `<name>.p0`, `.p1`… because Workers static assets allow 25 MiB per file and git 100 MB. `data/parts.json` lists each split file's size, part count and SHA-256; `Module.qGet` in `boot.js` fetches the parts in parallel, stitches them and checks the size and hash. Every engine fetch goes through it (`qjs_fetch`, `qjs_load_qtx`).

`data/` (about 1 GiB) is too large for the Workers static-asset upload, so it is served from KV instead:
- `public/.assetsignore` leaves `modules/quarry/data/` out of the upload.
- `src/server/quarry-data.ts` answers `/modules/quarry/data/*` from `FILES` KV. Each value is keyed `quarry-data/<sha256>` and looked up in the committed `src/server/quarry-data-manifest.json` (path → sha, size).
- Responses carry an `ETag` and a one-day cache, with the Cache API in front of KV.
- `scripts/quarry-data.mjs`:
  - `--upload` sends the changed files to KV and rewrites the manifest. It needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Run it before committing new data.
  - `--check` (run by `pnpm test`) fails when the manifest and `data/` disagree.
  - `--local` seeds the local KV so `pnpm preview` serves the module.

## People and animation

- The three bodies (`worker` for players, `worker_orange` and `worker_orange_f` for the crew) are rigged by Meshy (24-joint biped) and drawn with GPU linear-blend skinning: `<body>.qmesh` version 2 adds four joints and weights per vertex, the renderer takes each person's bone palette (`Renderer::bones`, `vsSkin` / `vsShadowSkin` in `mesh.wgsl`) plus last frame's palette for motion vectors.
- Clips are motion capture from Meshy's animation library, one set per body (`<body>.qanim`: skeleton, inverse bind matrices, 30 Hz local rotations and translations): `idle`, `idle_b`, `look_around`, `chat`, `drink`, `wave`, `walking`, `running`, `pick_swing`, `shovel_toss`, `gather`, `inspect`, `sit`. Library ids are listed in `tools/meshy_anim.py`; the source clips live in `assets-src/meshy/<body>__<clip>.glb`.
- `engine/src/anim.cpp`: walk and run share one gait phase and blend by speed; each plays at the rate that matches its captured ground speed (measured from the planted foot: walk 1.46 m/s, run 4.7 m/s), so feet don't slide. Actions crossfade in and out (0.3 s); clips whose end pose differs from the start restart through a crossfade.
- What plays comes from what the person is doing (`animatePeople` in `game.cpp`): hand digging alternates pickaxe strikes and shovel tosses, shovelling spillage, inspecting, waiting crews chat and drink, the spotter waves, anyone standing still shifts weight and looks around now and then, and every machine operator (player, crew, other players) sits in the cab (`g_seat` per machine kind). Hair rides the head joint; the shovel and pickaxe ride the right hand (`g_toolGrip`, derived from the rig's bind pose). Remote players animate from their position stream and dig flag, so nothing extra goes over the network.

## Rules

- Visible copy says learning module, never game. Title "Quarry Works".
- Appearance editor (`editlook`): the page pauses the simulation, so `game::editorTick` keeps the player's idle animation running (an un-animated person has no bone palette and isn't drawn). The camera is fixed when the editor opens (`g_editCamYaw`) and `spin` turns only the worker.
- Controls (no pointer lock): click the ground to walk there (`goto nx ny aspect` from `ui.js`, cursor ray from the last camera); right-click opens the action menu (`ctx` → `ui.context` with options for that spot: walk, dig, operate a machine, dispatch) and a choice sends `act <id> x y z`, which walks the worker there first (`g_goal`). Arrow keys orbit the camera (Left swings the view right, Up tilts it down); WASD walks and drives. Hand digging always works the cell right in front of the worker: F or "Dig here" lays a plot whose first cell is at that spot, and the worker steps to stand behind whichever cell is next (`plotFind`) and faces it.
- Graphics: Low preset by default (render scale 0.5, 1024 shadows, 2K textures); the Graphics tab raises it (saved per browser in `quarry.gfx`), `?quality=low|medium|high|ultra` overrides.
- Gloss rule: the G-buffer's `material.b` is the gloss share. Terrain, people and hair write 0 (no specular at all); metal texels and painted bodies (machines, kiosk, site office, fuel tank, drawn with `tint.a = 2`) write 0.15, read in `lighting.wgsl` as roughness pulled 85 % of the way to fully rough.
- Slopes are friendly: below 24° machines get 85 % of the grade's drag cancelled and can't tip past ground slope + 12°; both fade out by 32° (`assistSlope` in `physics.cpp`).
- XP curve `floor(60(L-1) + 7(L-1)^2.47)` (same formula in `progression.cpp` and `ui.js`): level 10 ≈ 30 min, 30 ≈ 7 h, 50 ≈ 20 h, 99 ≈ 100 h.
- Overall level = average of the twelve skill levels × the multiplier (1.3 by default, admin-set). Outfit schemes: every vest and trim has a required overall level; a vest can be locked to one trim (`lockTrim`), a trim can be limited to some vests (`onlyWith`). Everyone starts in Safety Yellow with Silver reflective trim.

## Accounts and storage

- `/api/quarry` GET `?action=profile` (default): `{ signedIn, name, progress, look, outfit, outfits }`; `?action=outfits`: the schemes; `?action=status`: players online. POST (same origin, signed in, Zod): `save` (progress text `q2 …`, look `{s,h,c}`, outfit `{vest,trim}`), `outfits` and `reset-outfits` (administrators only). D1 `quarry_profiles` (one row per user) and `quarry_settings` (key `outfits`).
- Guests play in the shared world but keep nothing; the page tells them to sign in. Graphics settings and the guest key (`tl-quarry-guest`) are the only browser storage.

## Shared world

- One world for everyone: `QUARRY_WORLD` → `QuarryWorld` named `quarry` (migration tag `quarry-world-v1`). `/api/quarry` with a WebSocket upgrade checks the origin and passes `{key, name, member}` (`member:<id>` or `guest:<token>`) in `x-quarry-identity`.
- Every client simulates everything, but only one simulation of each machine counts (`simLocal` in `game_net.inl`): whoever drives it; for an empty machine, its owner while online; for the crew's machines, free machines and machines whose owner is offline, the host. The server picks the host (earliest joined) and a new one when the host leaves. The host runs the crew. Others follow the authority's body states (`setVehicleBodyState`, dead reckoning, snap beyond 6 m), so remote machines still collide.
- Text lines at 10 Hz (`qc_net_state` / `qc_net_apply`): `P` player, `L` look and outfit, `M` machine body and joints, `N` crew (host only), `E claim|release i`; the server adds `A` roster, `O` owners, `H` host, `X` left, `T` restore. The server drops malformed lines, `N` lines from non-hosts and `M` lines for a machine owned by another online player.
- Terrain: edits after the site is built are recorded as 8×8×8-voxel bricks (1 KB: int8 SDF + material) and sent every 200 ms, deflate-raw compressed: clients upload them base64 in a JSON text frame (`{t:'b'}`; proxies have been seen to drop browser binary frames), the server relays them as binary (it accepts binary uploads too, as ArrayBuffer or Blob). The server rate-limits (1,500 bricks/s per client), relays them and keeps the latest copy of each; a joining client gets every saved brick, applied after its site layout is built. Same-brick edits from two players at once: last write wins.
- Machines: the fleet starts free in the equipment lot. Taking one out at the dispatch station or climbing into a free one claims it (`claim`; the first claim wins and a loser is put out of the cab). Returning it with R at the dispatch station frees it. An owner offline for an hour gets their machine driven back to its stall by the host and freed (`release`, accepted from the host only when the owner has been away an hour).
- Saved in D1 every 4 s while active and when a player leaves: `quarry_bricks` (BLOB per brick), `quarry_machines` (owner and last pose line per machine; crew machines' poses are not kept), `quarry_accounts` (name and last seen, for the hour rule). Memory only caches them.
