import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { LOOKS } from '../next/render/look'

const root = process.cwd()

type Gltf = { nodes: { name?: string; scale?: number[]; mesh?: number }[]; meshes: { primitives: { indices: number }[] }[]; materials: { name: string }[]; accessors: { count: number }[] }

function gltf(file: string): Gltf {
  const data = readFileSync(join(root, 'public/models/shorttrack', file))
  return JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)).toString())
}

test('the trackside kit has every piece the module places, unscaled at its root', () => {
  const kit = gltf('venue_kit.glb')
  for (const name of ['tower', 'hauler', 'suite', 'garage', 'flagstand', 'post', 'wagon']) {
    const node = kit.nodes.find((n) => n.name === `Prop_${name}`)
    assert.ok(node, name)
    assert.equal(node.scale, undefined, `${name} carries a scale the module would drop`)
  }
  for (const slot of ['tint', 'glass', 'lamp']) assert.ok(kit.materials.some((m) => m.name === slot), slot)
})

test('every spectator pose has its four colour slots in both levels of detail, and stand-ins stay light', () => {
  const fans = gltf('fans_kit.glb')
  for (const pose of ['sit', 'lean', 'cheer', 'stand']) for (const lod of [0, 1]) {
    let triangles = 0
    for (const slot of ['shirt', 'skin', 'legs', 'cap']) {
      const node = fans.nodes.find((n) => n.name === `${slot}_${pose}${lod}`)
      assert.ok(node?.mesh !== undefined, `${slot}_${pose}${lod}`)
      for (const p of fans.meshes[node.mesh].primitives) triangles += fans.accessors[p.indices].count / 3
    }
    assert.ok(triangles <= (lod ? 180 : 800), `${pose}${lod}: ${triangles}`)
  }
})

test('the sky, horizon and surface pictures are there and small enough to load with the page', () => {
  const sizes: Record<string, number> = { 'sky/day.webp': 400, 'sky/day-low.webp': 120, 'sky/night.webp': 300, 'sky/night-low.webp': 100, 'sky/treeline.webp': 500, 'sky/treeline-low.webp': 160, 'surfaces/asphalt.webp': 700, 'surfaces/concrete.webp': 300, 'surfaces/grass.webp': 1000, 'surfaces/dirt.webp': 500 }
  for (const [file, limit] of Object.entries(sizes)) {
    const path = join(root, 'public/modules/shorttrack', file)
    assert.ok(existsSync(path), file)
    assert.ok(statSync(path).size < limit * 1024, `${file} is over ${limit} KB`)
  }
})

test('by day the sun outweighs the sky, so shadows show', () => {
  assert.ok(LOOKS.day.sun > 5 * LOOKS.day.ambient)
})
