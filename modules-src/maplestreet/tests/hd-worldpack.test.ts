import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildWorldPack, kindIndex, KIND_ORDER, PACK_MAGIC, PACK_VERSION } from '../hd/WorldPack';
import { BODY_SHOP } from '../shared/BodyShop';
import { BUILDINGS, CIVIC, CURB_CUTS, CURVES, GAS_STATION, makeLots, ROADS, SIDEWALKS, SPAWN } from '../shared/WorldLayout';

/** Walks the pack exactly as native/src/world/WorldPack.cpp reads it and returns its section counts. */
function readPack(pack: Float32Array) {
  const bits = new Uint32Array(pack.buffer, pack.byteOffset, pack.length);
  let at = 6;
  const take = (n: number) => { const v = Array.from(pack.subarray(at, at + n)); at += n; assert.ok(at <= pack.length, 'pack ends early'); return v; };
  const count = () => { const n = take(1)[0]; assert.ok(Number.isInteger(n) && n >= 0, `count ${n} is a whole number`); return n; };
  const roads = count(); take(roads * 5);
  const curves = count();
  for (let i = 0; i < curves; i++) { const [, n] = take(2); take(n * 2); }
  const sidewalks = count(); take(sidewalks * 4);
  const curbCuts = count(); take(curbCuts * 4);
  const driveways = count(); take(driveways * 4);
  const buildings = count();
  const kinds: number[] = [];
  for (let i = 0; i < buildings; i++) kinds.push(take(12)[9]);
  const lots = count(); take(lots * 8);
  take(8);
  const pumps = count(); take(pumps * 2);
  take(16);
  const spawn = take(2);
  assert.equal(at, pack.length - 1, 'the end marker follows the last section');
  return { magic: bits[0], version: bits[1], end: bits[pack.length - 1], roads, curves, sidewalks, curbCuts, driveways, buildings, kinds, lots, pumps, spawn };
}

test('the HD world pack carries the whole town layout in the format the C++ reader expects', () => {
  const p = readPack(buildWorldPack());
  assert.equal(p.magic, PACK_MAGIC);
  assert.equal(p.version, PACK_VERSION);
  assert.equal(p.end, PACK_MAGIC);
  const lots = makeLots();
  assert.equal(p.roads, ROADS.length);
  assert.equal(p.curves, CURVES.length);
  assert.equal(p.sidewalks, SIDEWALKS.length);
  assert.equal(p.curbCuts, CURB_CUTS.length);
  assert.equal(p.driveways, lots.length);
  assert.equal(p.lots, lots.length);
  assert.equal(p.buildings, BUILDINGS.length + CIVIC.length + 1, 'every building, civic building and the body shop');
  assert.equal(p.pumps, GAS_STATION.pumps.length);
  assert.deepEqual(p.spawn, [Math.fround(SPAWN.x), Math.fround(SPAWN.z)]);
  for (const k of p.kinds) assert.ok(Number.isInteger(k) && k >= 0 && k < KIND_ORDER.length, `building kind ${k} is one the renderer draws`);
  assert.ok(BODY_SHOP.w > 0);
});

test('building kinds the renderer does not know yet are drawn as shop fronts, never as the gas station', () => {
  assert.equal(kindIndex('gas'), 0);
  assert.equal(kindIndex('somethingNew'), KIND_ORDER.indexOf('retail'));
});

test('the C++ test fixture is a world pack of the same format version', () => {
  // Tests run from the repository root (scripts/maplestreet-tests.mjs bundles them into a temporary folder).
  const bytes = readFileSync('modules-src/maplestreet/native/tests/data/town.fpw');
  const pack = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const p = readPack(pack);
  assert.equal(p.magic, PACK_MAGIC);
  assert.equal(p.version, PACK_VERSION);
});
