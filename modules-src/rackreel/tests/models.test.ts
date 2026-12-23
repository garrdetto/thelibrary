import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { BOTTOMS, HATS, TOPS, VESTS, outfitOf } from '../people/Wardrobe'
import { ITEMS } from '../shared/Economy'
import { LAKE_CLOTHES } from '../shared/LakeClothes'
import { STEERING } from '../systems/Steering'

const DIR = 'public/modules/rackreel/'
const files = readdirSync(`${DIR}models`)
const surfaces = [.../SURFACES = \{([\s\S]*?)\n\} as const/.exec(readFileSync('modules-src/rackreel/world/SurfaceMaterials.ts', 'utf8'))![1].matchAll(/^ {2}'?([\w-]+)'?:/gm)].map((m) => m[1])

interface Part { name: string; pivot: number[]; material?: string; parent?: string; vertices: number; alias?: string }
function partsOf(name: string): Part[] {
  const file = gunzipSync(readFileSync(`${DIR}models/${name}.rrm`))
  assert.equal(file.toString('latin1', 0, 4), 'RRM1', name)
  return (JSON.parse(file.toString('utf8', 8, 8 + file.readUInt32LE(4))) as { parts: Part[] }).parts
}
const MODELS = files.filter((f) => f.endsWith('.rrm')).map((f) => f.slice(0, -4))

test('every model part is made of something the module knows, and hangs from a part that exists', () => {
  assert.ok(surfaces.length > 10)
  for (const name of MODELS) {
    const parts = partsOf(name), names = new Set(parts.map((p) => p.name))
    for (const p of parts) {
      const tag = p.material ?? ''
      if (tag.startsWith('surf:')) assert.ok(surfaces.includes(tag.slice(5)), `${name}/${p.name}: ${tag}`)
      if (tag.startsWith('tex:')) assert.ok(files.includes(`${tag.slice(4)}.webp`), `${name}/${p.name}: ${tag}`)
      if (p.parent) assert.ok(names.has(p.parent), `${name}/${p.name} hangs from ${p.parent}`)
    }
  }
})

test('vehicles have the joints that turn, and their wheels steer about the point the hands hold', () => {
  const joints = { utv: ['steering', 'wheelFL', 'wheelFR', 'wheelBL', 'wheelBR'], quad: ['steering', 'wheelFL', 'wheelFR', 'wheelBL', 'wheelBR'], boat: ['steering', 'motor', 'prop', 'seat0', 'seat1', 'seat2', 'seat3'], bowboat: ['steering', 'motor', 'prop', 'leds'] }
  for (const [name, wanted] of Object.entries(joints)) {
    const parts = new Map(partsOf(name).map((p) => [p.name, p]))
    for (const j of wanted) assert.ok(parts.has(j), `${name}: ${j}`)
    const at = parts.get('steering')!.pivot, spec = STEERING[name as keyof typeof STEERING]
    assert.ok(Math.hypot(at[0] - spec.at[0], at[1] - spec.at[1], at[2] - spec.at[2]) < 0.03, `${name}: ${at} is not ${spec.at}`)
  }
})

test('every piece of lake clothing can be bought and worn, and nobody is ever left without clothes', () => {
  const people = new Set(readdirSync(`${DIR}people`))
  const known = { ...TOPS, ...VESTS, ...BOTTOMS, ...HATS }
  for (const { id } of LAKE_CLOTHES) assert.ok(id in known, id)
  for (const id of Object.keys(known)) assert.ok(ITEMS.some((i) => i.id === id), `${id} is not in the catalog`)
  for (const garments of [...Object.values(TOPS), ...Object.values(VESTS), ...Object.values(BOTTOMS)]) for (const g of garments) for (const piece of typeof g.piece === 'string' ? [g.piece] : Object.values(g.piece)) assert.ok(people.has(`${piece}.bin`), String(piece))
  for (const top of ['nothing', ...Object.keys(TOPS)]) for (const vest of Object.keys(VESTS)) {
    const layers = outfitOf([top, vest, 'nothing']).garments.map((g) => g.layer)
    assert.ok(layers.some((l) => l === 3 || l === 5), `${top} with ${vest}`)
    assert.ok(layers.some((l) => l === 2 || l === 4))
  }
})
