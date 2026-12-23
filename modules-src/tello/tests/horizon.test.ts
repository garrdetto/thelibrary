import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { test } from 'node:test'
import { isGzip, parseGrids, type MapDoc } from '../data/MapData'
import { TelloLand } from '../region'
import { HORIZON_CHUNK, HORIZON_STEP, horizonChunk } from '../world/Horizon'

const doc = JSON.parse(readFileSync('public/modules/tello/montello.json', 'utf8')) as MapDoc
const packed = new Uint8Array(readFileSync('public/modules/tello/montello.bin'))
const land = new TelloLand(doc, parseGrids(isGzip(packed) ? new Uint8Array(gunzipSync(packed)) : packed))
const across = HORIZON_CHUNK * HORIZON_STEP

test('the distant land is the surveyed land: open ground sits just under it, and woods stand over it as crowns', () => {
  const { positions, cut, kept } = horizonChunk(land, 0, 0)
  assert.equal(cut.length, HORIZON_CHUNK * HORIZON_CHUNK * 6)
  assert.equal(kept.length, 0, 'downtown is cut away up close')
  let open = 0, wooded = 0
  for (let k = 0; k < positions.length / 3; k++) {
    const x = land.toMapX(positions[k * 3]), z = land.toMapZ(positions[k * 3 + 2])
    const over = positions[k * 3 + 1] - (land.waterAt(x, z) ?? land.groundAt(x, z))
    assert.ok(over > -1 && over < 14, `${over} at ${x}, ${z}`)
    if (over < 0) open++
    else wooded++
  }
  assert.ok(open > 50 && wooded > 20, `${open} open, ${wooded} wooded`)
})

test('the distant land faces up and squares meet without a gap', () => {
  const a = horizonChunk(land, 0, 0), b = horizonChunk(land, across, 0)
  const side = HORIZON_CHUNK + 1
  for (let j = 0; j < side; j++) for (let c = 0; c < 3; c++) assert.equal(a.positions[(j * side + side - 1) * 3 + c], b.positions[j * side * 3 + c])
  const [p, q, r] = [a.cut[0], a.cut[1], a.cut[2]].map((i) => a.positions.slice(i * 3, i * 3 + 3))
  assert.ok((q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]) !== 0)
})

test('land past the drawn edge of the map is kept at any distance', () => {
  assert.ok(horizonChunk(land, land.x0, land.z0).kept.length > 0)
})
