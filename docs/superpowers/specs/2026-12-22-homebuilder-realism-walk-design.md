# Home Builder: realism, more choices, and View as human

Approved by the owner on 2026-12-22. The owner asked for a realistic look, many more doors, windows, floors, carpets, porch
surfaces and landscaping, a "View as human" walk-through with doors that open and are shut behind the person, and a reorganized
layout.

## Approaches

1. **Extend the existing C++/WebGPU engine; Blender prepares models (chosen).** Projects, saving, editing and tests keep working.
2. Swap to three.js or Babylon.js. Loses the engine's tested geometry and materials for no gain in looks.
3. Render stills in Blender in the cloud. Good pictures, but nothing to walk through, and a running cost.

## Goals

- Light behaves: rooms are lit by what comes through their windows and bounces, lamps light their room, glass is see-through.
- Every category has more to choose from, found by tab, search, picture and favourites.
- A person can walk the property at eye level: solid walls and furniture, stairs, doors that open on approach and are shut behind.

Non-goals: online multiplayer, a render farm, copying real brands. Graphics still start on Low.

## Document (schema 11, protocol 13)

New kinds share the one object record: `fence` (10), `room` (11, floor, ceiling and wall finish of the room holding a point),
`stairs` (12, one storey up, cutting its opening in the floor above), `bed` (13, planting bed), `structure` (14, pergola, gazebo,
fire pit and so on) and `rug` (15). Doors and windows gain styles and features (shutters, flower box, header). Style numbers are
wire-only; files store names, so new entry doors sit before the garage doors.

## Engine

- `arch::Part.leaf` marks geometry that moves with a door or gate leaf; `arch::Leaf` says how it moves (hinge, slide, fold, roll).
- `scene/Bvh` holds the building's triangles for ray and sphere tests. The light bake and the walker share it.
- `render/IndoorLight` bakes a grid of probes a few milliseconds a frame after each edit: sky and sun through the windows plus
  bounces, stored as first-order spherical harmonics in 3D textures. A room map keeps light and lamps in their own room.
- `walk/` holds the person: skeleton and clips (`person.bin`), blending, foot and hand reach, a capsule walker with step-up and
  edge guard, and the door minder. It has no graphics code, so the native tests run it.

## People

Microsoft Rocketbox avatars (MIT), converted by `scripts/homebuilder/people.py` in Blender. Eight adults.

## Checks

Native tests for every new kind, collision, stairs and door sequence; contract tests between C++ and TypeScript; browser smoke
test; screenshots at Low and Ultra. Nothing is uploaded to the live site or merged without the owner's separate approval.
