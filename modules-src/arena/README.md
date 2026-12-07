# Vector Arena (`arena`)

A symmetrical military sci-fi arena in an outdoor valley: a first-person shooter that plays solo or online on the shared multiplayer service. The renderer and all the play (movement, weapons, grenades, tracers, targets, raiders, effects) are C++ compiled to WebAssembly; TypeScript handles the page, input, sound, networking and modes.

## Look

Bright daytime with near-realistic HDR rendering: a physically based sky with a baked cloud layer, image-based lighting from a prefiltered sky cube with SH9 diffuse, a warm sun with three-cascade soft shadows, SSAO and light shafts (High and Ultra), bloom, filmic tone mapping and FXAA. The arena is painted steel, concrete deck plating, ribbed light panels and olive cover crates with baked albedo, normal and roughness layers (texture arrays, 512 / 1024 / 2048 px by quality), all under the site's gloss rule (matte surfaces get no specular; painted and metal surfaces 15 % of normal gloss). Rolling hills and a mountain ring surround it. It takes broad cues from early-2000s military sci-fi shooters; no map, model, logo or name from any game is copied.

Graphics: Low (the default; 1 render pixel per CSS pixel, 1024 shadows, no SSAO or shafts), High (device resolution up to 2×, 2048 shadows, SSAO, shafts) and Ultra (4096 shadows, 2048 textures, for 4K screens). `?quality=low|high|ultra` overrides the saved setting. WebGL2 with `EXT_color_buffer_float` is required.

## Folders

- `index.html`, `index.ts`: the page `vite.modules.ts` builds into `public/modules/arena.html`; `index.ts` starts the client and shows an error card if the 3D view can't start. A loading overlay stays up until the models are loaded.
- `engine/` (C++20, freestanding, no standard library or Emscripten): built by `pnpm arena:wasm` (`scripts/arena-wasm.mjs`, clang + wasm-ld, SIMD and bulk memory) into `wasm/arena.wasm`, which is committed with `arena.wasm.json` (source and output hashes). `pnpm test` runs `node scripts/arena-wasm.mjs --check`, which fails when the sources changed without a rebuild. The only imports are WebGL calls (`env`).
  - `base.h/.cpp`: allocator, math, RNG, arrays. `gl.h`: the WebGL import table. `engine.h`: shared types (`HostState`, `Event`, meshes, models, materials, camera).
  - `mesh.cpp`: mesh builder (bevelled boxes, cylinders, tori), uploads, glTF models from the host (node tree, tangents, muzzle point from the barrel tip).
  - `world.cpp`: the map from boxes, mirrored across x = 0 and z = 0 (tiled floor deck, bulwarks, gate arches, two bases with ramps and canopies, catwalks, centre platform with ramps, pylon and rings, cover), materials, the valley terrain (no terrain under the floor) and the collision build. `collision.cpp`: boxes in a grid, ray casts and capsule collide-and-slide.
  - `renderer.cpp`, `shaders.cpp`: passes in order: shadows, depth/normal prepass, SSAO and blur, lit pass, sky, decals, soft particles and ribbons, the first-person weapon, bloom, light shafts, composite, FXAA and the hit-mark overlay.
  - `player.cpp`: movement with acceleration and friction, sub-stepped capsule collisions, ground snap on ramps, coyote time, jump buffer, sprint, aim speed; raw mouse look; spring recoil.
  - `weapons.cpp`: four guns (auto, burst, semi), reload, switching, aim/scope (Battle Rifle 2×, Sniper 5× / 10×), spread, hitscan from the eye, tracer colours, grenades, viewmodel animation (sway, bob, kick, landing dip, reload and switch).
  - `effects.cpp`: particles, tracers, decals, dynamic lights, explosions, impacts, muzzle flashes, hit marks. `actors.cpp`: other players' soldiers (holding the real gun models), pop-up targets, raiders (routes, bats, melting), grenade physics and blasts.
  - `api.cpp`: the exports (`arena_init`, `arena_frame`, input, weapons, soldiers, remote shots and grenades, targets, raiders) and the event list the host reads each frame.
- `wasm/arena.wasm`: the built engine (committed).
- `client/`: TypeScript in the browser.
  - `main.ts`: canvas, engine, input, sound, HUD, menu, modes and the frame loop (engine frame, then events to sound or the current mode, then HUD and tracker).
  - `wasm/Arena.ts`: `ArenaEngine` (load the wasm, configure weapons from `server/arena/weapons.mjs`, `frame()` returns events, readouts, contacts, spawns, tracers). `wasm/Bridge.ts`: WebGL handle tables for the imports. `wasm/Models.ts`: glTF/GLB loader (meshopt, quantization, WebP textures) feeding the engine. `wasm/Input.ts`: keys, mouse buttons, wheel and pointer lock (raw `unadjustedMovement` where available).
  - `audio/Sfx.ts`: synthesized positional sound effects for the engine's sound events.
  - `modes/`, `ui/`, `net/`: modes, HUD, menu, results, tracker, settings, the Socket.IO connection and remote players.
- `tools/build-raider.py`: Blender build of the raider (below).

## Weapons

Stats live in `server/arena/weapons.mjs` and are sent to the engine at start, so the server checks shots with the same numbers.

- Assault Rifle (1): automatic, 32 rounds. Right-click aims down the sights.
- Battle Rifle (2): 3-round bursts, 36 rounds, 7 a round (14 on the head). Right-click scopes 2× and still fires.
- Sidearm (3): semi-automatic, 12 rounds, 15 a round (×2.5 on the head).
- Sniper Rifle (4): semi-automatic, 4 rounds, 55 a round (×2 on the head), 400 m. Right-click scopes 5×; the wheel toggles 10× while scoped.
- Frag grenades (G): 2.2 s fuse, 7 m radius (full damage inside 1.5 m, 110 at most), bounce off the map. Two per life online, two in Rolling Siege, four with regeneration in Free Practice, none on the Training Range.

Models (Meshy, finished in Blender; records in the `.meshy.json` beside them): `assets-src/models/arena/weapons/assault-rifle.glb`, `battle-rifle.glb`, `pistol.glb`, `sniper-rifle.glb`, `frag-grenade.glb` → `pnpm assets` → `public/models/arena/weapons/`.

Shots are hitscan from the eye along the aim, so rounds always land where the crosshair points. The tracer is drawn from the gun's muzzle toward that point as a short streak moving at 420 m/s. Tracer colours: the menu's Tracers setting picks up to three colours (colour pickers plus neon presets) that shots cycle through, saved per browser in `tl-arena-tracers`; Classic keeps the warm default. Online, each shot carries its colour and other players see it.

## Multiplayer

Matches run on the same Railway service as pool, racing and Thrill Park (`/server`), as the `/arena` Socket.IO namespace: `server/arena.mjs` (`attachArena`), with events, tick rate, health, spawns, weapon and grenade stats shared with this client in `server/arena/protocol.mjs` and `server/arena/weapons.mjs`. The server assigns teams, validates poses, broadcasts every player 20 times a second, rate-limits shots per weapon, checks hits (on the shot's ray, in range, on the target), applies damage and headshots, relays tracer colours, and respawns eliminated players after 3 s. Grenades: the thrower sends `arena:throw` (checked: alive, per-life count, origin near the eye, speed) and later `arena:blast` (checked: once per grenade, in the fuse window, within reach of the throw); the server applies falloff damage to enemies and the thrower and relays `arena:thrown` / `arena:blasted` so others see the grenade fly and explode.

The client connects to `VITE_POOL_SERVER_URL` (the production Railway URL when unset). `?server=<origin>` points it at another server and `?solo=1` keeps it offline. If the server can't be reached, the page says so and solo play continues. Tests: `server/arena/arena.test.mjs` (part of `pnpm test`).

## Modes

The page opens on a mode menu (`client/ui/Menu.ts`) over Free Practice; M, Esc (releasing the mouse) or the Modes button reopens it. It holds mouse sensitivity, Graphics (Low, High, Ultra) and Tracers (`ui/Settings.ts`, saved per browser). `?mode=duel|squads|open|range|horde|practice` or `?room=<code>` skips it. `client/main.ts` runs one `ActiveMode` at a time (`client/modes/`); each gets the engine's events (shots, hits, grenades, damage, target drops, raider kills).

- **1v1 Duel / 2v2 Squads / Open Battle** (`modes/OnlineMode.ts`): rooms per mode (`ARENA_MODES`); quick match or a six-character private code (`ARENA_CODE_PATTERN`). Duels and squads count down 4 s, play to 5 eliminations or the clock (5 and 7 minutes), show the result for 10 s and rematch. The chat's `tl-host` makes a private duel and answers with its code.
- **Training Range** (`modes/RangeMode.ts`): 60 s, up to three engine pop-up targets (21 health) on spots the shooter can see. Each drop scores 100 + 50 for a headshot drop + 2 per metre + up to 60 for speed + 40 for a sliding target, times the streak bonus (+10% per drop in a row, up to ×2). Board `arena-range`.
- **Rolling Siege** (`modes/HordeMode.ts`): 2,000 rounds shared by all four weapons and two grenades. Raiders spawn at least 24 m away at `spawnRate(t)`, at most 56 at once, rolling at `raiderSpeed(t)`, use the ramps to reach a player on a deck, and swing bats for 20. 40 health: two Battle Rifle body bursts or one all-head burst. Board `arena-horde` (time held, ms). Rules in `server/arena/horde.mjs`; `arena.test.mjs` checks that nobody lasts past two minutes, grenades included.
- **Free Practice** (`modes/PracticeMode.ts`): roam with all weapons and regenerating grenades.

The raider is `assets-src/models/arena/raider.glb`: the Meshy rigged man (`assets-src/arena/raider-rig.glb`, record in `raider.meshy.json`) posed seated by `tools/build-raider.py` in Blender, which also builds the wheelchair, the bat and the parts the engine animates (`Prop_Shoulder` swing, `Wheel_L`/`Wheel_R` spin). Rebuild with `blender -b --factory-startup -P modules-src/arena/tools/build-raider.py -- assets-src/arena/raider-rig.glb assets-src/models/arena/raider.glb [preview.png]`, then `pnpm assets`.

1v1 Duel record book: `modes/DuelTally.ts` counts eliminations, deaths, rounds fired and server-confirmed hits while a duel is live, shows K/D and accuracy in the end-of-duel banner, and posts the line once per duel to `/api/arena-stats` (`src/server/routes/arena-stats.ts`, D1 `arena_duel_stats` and `arena_duel_runs`, migration 0044). The board under the frame is `src/components/ArenaDuelBoard.tsx`.
