/**
 * Packs the town layout for the C++ HD renderer: every road, curved street, sidewalk, curb cut, driveway, building,
 * lot and landmark straight from shared/WorldLayout.ts (and the downtown grid), so the renderer draws exactly the
 * town the rules and physics use. The format is a flat float32 array read by native/src/world/WorldPack.cpp; keep
 * the two in step (PACK_VERSION there is kPackVersion).
 */
import { BODY_SHOP } from '../shared/BodyShop';
import {
  BUILDINGS, CIVIC, CIVIC_BLOCK, CURB_CUTS, CURVES, DOWNTOWN, drivewayRect, GAS_STATION, GRID_AREA, makeLots, ROADS,
  ROAD_W, SIDEWALKS, SPAWN, TOWN_HALF, TOWN_SQUARE_RECT, WORLD_HALF, type Building, type RectXZ,
} from '../shared/WorldLayout';

export const PACK_MAGIC = 0x31575046;
export const PACK_VERSION = 1;

/** Building kinds in the order of BuildingKind in native/src/world/WorldPack.h. */
export const KIND_ORDER = ['gas', 'dealer', 'diner', 'cafe', 'grocery', 'hardware', 'bank', 'clothing', 'bar', 'office', 'apartments', 'fire', 'police', 'retail', 'hotel', 'cinema', 'townhall', 'library'] as const;

/** Main St and Commerce St carry the double yellow line and white edge lines (as in src/world/Roads.ts). */
const MAJOR_ROADS = new Set([0, 5]);

/** A kind the renderer doesn't know yet (a new shop type) is drawn as a plain retail front. */
export function kindIndex(kind: string) {
  const i = KIND_ORDER.indexOf(kind as (typeof KIND_ORDER)[number]);
  return i >= 0 ? i : KIND_ORDER.indexOf('retail');
}

function seedOf(id: string) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h & 0xffffff;
}

function rgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [0.8, 0.8, 0.8];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rect(out: number[], r: RectXZ | { cx: number; cz: number; sx: number; sz: number }) {
  out.push(r.cx, r.cz, r.sx, r.sz);
}

function box(x: number, z: number, w: number, d: number): RectXZ {
  return { cx: x, cz: z, sx: w, sz: d };
}

export function buildWorldPack(): Float32Array {
  const out: number[] = [];
  out.push(0, 0); // magic and version are written as raw bits below
  out.push(WORLD_HALF, TOWN_HALF.x, TOWN_HALF.z, ROAD_W);

  out.push(ROADS.length);
  ROADS.forEach((r, i) => { rect(out, r); out.push(MAJOR_ROADS.has(i) ? 1 : 0); });

  out.push(CURVES.length);
  for (const c of CURVES) {
    out.push(c.width, c.pts.length);
    for (const p of c.pts) out.push(p.x, p.z);
  }

  const lots = makeLots();
  for (const list of [SIDEWALKS, CURB_CUTS, lots.map(drivewayRect)]) {
    out.push(list.length);
    for (const r of list) rect(out, r);
  }

  const buildings: Building[] = [
    ...BUILDINGS,
    ...CIVIC,
    { id: BODY_SHOP.id, name: BODY_SHOP.name, kind: 'fire', x: BODY_SHOP.x, z: BODY_SHOP.z, w: BODY_SHOP.w, d: BODY_SHOP.d, h: BODY_SHOP.h, facing: '+z', color: '#c7c9cc' },
  ];
  out.push(buildings.length);
  for (const b of buildings) {
    out.push(b.x, b.z, b.w, b.d, b.h, b.facing === '+z' ? 1 : -1, ...rgb(b.color), kindIndex(b.kind), b.lite ? 1 : 0, seedOf(b.id));
  }

  out.push(lots.length);
  for (const l of lots) {
    out.push(l.x, l.z, l.w, l.d, l.front === '+z' ? 1 : -1, seedOf(l.id), l.bend === 'willow' ? 1 : l.bend === 'lake' ? 2 : 0, l.setback ?? 0);
  }

  const g = GAS_STATION;
  rect(out, box(g.canopy.x, g.canopy.z, g.canopy.w, g.canopy.d));
  rect(out, box(g.store.x, g.store.z, g.store.w, g.store.d));
  out.push(g.pumps.length);
  for (const p of g.pumps) out.push(p.x, p.z);

  rect(out, box((DOWNTOWN.x0 + DOWNTOWN.x1) / 2, (DOWNTOWN.z0 + DOWNTOWN.z1) / 2, DOWNTOWN.x1 - DOWNTOWN.x0, DOWNTOWN.z1 - DOWNTOWN.z0));
  rect(out, box((GRID_AREA.x0 + GRID_AREA.x1) / 2, (GRID_AREA.z0 + GRID_AREA.z1) / 2, GRID_AREA.x1 - GRID_AREA.x0, GRID_AREA.z1 - GRID_AREA.z0));
  rect(out, CIVIC_BLOCK);
  rect(out, TOWN_SQUARE_RECT);
  out.push(SPAWN.x, SPAWN.z);
  out.push(0); // end marker, written as raw bits below

  const pack = new Float32Array(out);
  const bits = new Uint32Array(pack.buffer);
  bits[0] = PACK_MAGIC;
  bits[1] = PACK_VERSION;
  bits[pack.length - 1] = PACK_MAGIC;
  return pack;
}
