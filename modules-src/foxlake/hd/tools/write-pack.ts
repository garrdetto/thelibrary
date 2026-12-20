/**
 * Writes Montello as Life Sim plays it (no World Editor edits) to a pack file for the native tools and tests:
 *   tsx modules-src/foxlake/hd/tools/write-pack.ts <out.flm>
 * Run from the repository root (it reads public/modules/tello/).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { isGzip, parseGrids, type MapDoc } from '../../../tello/data/MapData'
import { foxLakeLand } from '../../lake/Land'
import { findMainStreet } from '../../lake/Spawn'
import { buildMontelloPack, serializePack } from '../MontelloPack'

const out = process.argv[2]
if (!out) throw new Error('usage: write-pack.ts <out.flm>')
const dir = 'public/modules/tello/'
const doc = JSON.parse(readFileSync(`${dir}montello.json`, 'utf8')) as MapDoc
const packed = new Uint8Array(readFileSync(`${dir}montello.bin`))
const land = foxLakeLand(doc, parseGrids(isGzip(packed) ? new Uint8Array(gunzipSync(packed)) : packed))
const start = findMainStreet(land)
// Map heading (0 = north, clockwise) to the renderer's yaw (0 = toward -z, the map's north; positive turns left).
const pack = buildMontelloPack(land, { spawn: { x: start.x, z: -start.z, yaw: -start.heading } })
const bytes = serializePack(pack)
writeFileSync(out, bytes)
console.log(`${out}: ${(bytes.length / 1048576).toFixed(1)} MB, grid ${pack.header[2]} x ${pack.header[3]}, ${pack.header[7]} roads, ${pack.header[9]} buildings, ${pack.header[11]} trees`)
