# Rack & Reel people: where the work stands

Built: `scripts/rackreel/{makehuman,people,people-pieces,people-textures}.mjs` write `public/modules/rackreel/people/` (body with 146 shape targets, garments, hair, eyes, skins, fabrics, prints). Sources are CC0: MakeHuman and its asset packs, and Poly Haven. Nothing in the page loads these files yet.

Runtime still to write (standalone lake only; Life Sim and other hosts keep `hunter.rrs`):
- `people/PeopleData.ts`: read the gzipped `RRP1` files. `people/Shape.ts`: base plus targets, refit garments, normals, joints from vertex means.
- Rig: map joints by name to `hunter.rrs` order; fingers, jaw, eyes and lids stay outside `skin.order`. Bind rotation is the inverse of arc(bind direction to hunter rest direction) for arms and legs; hands and fingers use the forearm's.
- `Avatar`: re-measure hips, soles and arms after each reshape; seats still assume hips at 0.98 m.
- Cloth plugin: tint x print x fabric weave x fold (fold blue 0.6 = plain). Repeats = piece `span` / fabric size.
- Hide body triangles under garments with each piece's `hides` bits. The body must never be drawn without clothes.
- Hats from `hunter.rrs` are fitted by skull box. Beards and buzz cuts are shells.
- `Appearance` version 4 with new fields derived from old ones, the server schema in `src/server/routes/rackreel.ts`, a longer packed limit, and lake-only catalog items.
