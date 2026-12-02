import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { CLEAR_GLASS, CLEAR_SPOILER, clearGroups, clearPixels, cutClear, measureGreenhouse, mirroredGlass, regionAt, spoilerTriangles } from '../shared/carClear'
import { boundsOf } from '../shared/carRepaint'

type V = [number, number, number]

/** A box body with a sloped greenhouse and a spoiler plate on the tail, built from fine grids like a scanned mesh. */
function sampleCar(sideFrom = 0.9, droop = 0) {
  const pos: number[] = [], index: number[] = []
  const quad = (a: V, b: V, c: V, d: V, n = 8) => {
    const base = pos.length / 3
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = i / n, v = j / n
      for (let k = 0; k < 3; k++) pos.push((1 - u) * (1 - v) * a[k] + u * (1 - v) * b[k] + u * v * c[k] + (1 - u) * v * d[k])
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const p = base + j * (n + 1) + i
      index.push(p, p + 1, p + n + 2, p, p + n + 2, p + n + 1)
    }
    return index.length / 3
  }
  const box = (x0: number, x1: number, y0: number, y1: number, z: number) => {
    quad([x0, y1, -z], [x1, y1, -z], [x1, y1, z], [x0, y1, z], 24)
    for (const s of [-1, 1]) quad([x0, y0, s * z], [x1, y0, s * z], [x1, y1, s * z], [x0, y1, s * z], 24)
    quad([x0, y0, -z], [x0, y1, -z], [x0, y1, z], [x0, y0, z])
    quad([x1, y0, -z], [x1, y1, -z], [x1, y1, z], [x1, y0, z])
  }
  box(-2.5, 2.5, 0.2, 0.9, 1)
  const cab: [number, number][] = [[0.9, 0.9], [0.1, 1.3], [-1.0, 1.3], [-2.0, 0.9]]
  for (let k = droop ? 1 : 0; k < 3; k++) quad([cab[k][0], cab[k][1], -0.7], [cab[k + 1][0], cab[k + 1][1], -0.7], [cab[k + 1][0], cab[k + 1][1], 0.7], [cab[k][0], cab[k][1], 0.7], 12)
  if (droop) for (const s of [-1, 1]) quad([cab[0][0], cab[0][1], 0], [cab[1][0], cab[1][1], 0], [cab[1][0], cab[1][1] - droop, s * 0.7], [cab[0][0], cab[0][1], s * 0.7], 12)
  for (const s of [-1, 1]) {
    const k = (0.9 - sideFrom) / 0.8
    quad([sideFrom, 0.9 + 0.4 * k, s * 0.7], [0.1, 1.3, s * 0.7], [-1.0, 1.3, s * 0.7], [-2.0, 0.9, s * 0.7], 12)
  }
  const spoilerFirst = index.length / 3
  quad([-2.45, 0.9, -0.9], [-2.45, 0.9, 0.9], [-2.45, 1.1, 0.9], [-2.45, 1.1, -0.9])
  return { pos: new Float32Array(pos), index: new Uint32Array(index), spoilerFirst }
}

test('the greenhouse is measured from the roof profile', () => {
  const car = sampleCar()
  const g = measureGreenhouse(car.pos, car.index, boundsOf([car.pos]))
  assert.ok(g)
  assert.ok(Math.abs(g.roofFront - 0.1) < 0.2, `roof front ${g.roofFront}`)
  assert.ok(Math.abs(g.roofRear + 1.0) < 0.2, `roof rear ${g.roofRear}`)
  assert.ok(g.cowl > 0.7 && g.cowl < 1.2, `cowl ${g.cowl}`)
  assert.ok(Math.abs(g.deckY - 0.9) < 0.05, `deck ${g.deckY}`)
})

test('windshield, rear window and spoiler are told apart from paint', () => {
  const car = sampleCar()
  const g = measureGreenhouse(car.pos, car.index, boundsOf([car.pos]))!
  const up: V = [0.45, 0.89, 0], back: V = [-0.37, 0.93, 0], flat: V = [0, 1, 0], aft: V = [-1, 0, 0]
  assert.equal(regionAt(g, [0.5, 1.1, 0], up), 1)
  assert.equal(regionAt(g, [-1.5, 1.1, 0.2], back), 3)
  assert.equal(regionAt(g, [-0.4, 1.3, 0], flat), 0)
  assert.equal(regionAt(g, [1.8, 0.9, 0], flat), 0)
  assert.equal(regionAt(g, [-2.3, 0.9, 0], flat), 0)
  assert.equal(regionAt(g, [0.2, 0.6, 1], [0, 0, 1]), 0)
  assert.equal(regionAt(g, [-2.45, 1.05, 0.3], aft), 2)
})

test('a windshield with few vertices is still glass down its middle', () => {
  const pos: number[] = [], index: number[] = []
  const quad = (a: V, b: V, c: V, d: V) => {
    const k = pos.length / 3
    pos.push(...a, ...b, ...c, ...d)
    index.push(k, k + 1, k + 2, k, k + 2, k + 3)
  }
  const strip = (pts: [number, number][], z = 0.7) => {
    for (let k = 0; k + 1 < pts.length; k++) for (const [z0, z1] of [[-z, 0], [0, z]]) {
      quad([pts[k][0], pts[k][1], z0], [pts[k + 1][0], pts[k + 1][1], z0], [pts[k + 1][0], pts[k + 1][1], z1], [pts[k][0], pts[k][1], z1])
    }
  }
  const run = (x0: number, x1: number, y: number) => { const out: [number, number][] = []; for (let x = x0; x >= x1 - 1e-6; x -= 0.1) out.push([x, y]); return out }
  strip(run(2.5, 0.9, 0.9), 1); strip([[0.9, 0.9], [0.1, 1.3]]); strip(run(0.1, -1.0, 1.3)); strip([[-1.0, 1.3], [-2.0, 0.9]]); strip(run(-2.0, -2.5, 0.9), 1)
  const top = (x: number) => (x > 0.1 ? 1.3 - (x - 0.1) * 0.5 : x > -1 ? 1.3 : 1.3 + (x + 1) * 0.4)
  for (const s of [-1, 1]) for (let x = 0.8; x > -1.95; x -= 0.1) {
    const xn = x - 0.1
    quad([x, 0.92, s * 0.7], [xn, 0.92, s * 0.7], [xn, top(xn) - 0.02, s * 0.7], [x, top(x) - 0.02, s * 0.7])
  }
  pos.push(0, 0, -1, 0, 0, 1)
  const p = new Float32Array(pos)
  const g = measureGreenhouse(p, new Uint32Array(index), boundsOf([p]))!
  assert.ok(g)
  assert.equal(regionAt(g, [0.5, 1.1, 0], [0.45, 0.89, 0]), 1)
  assert.equal(regionAt(g, [0.5, 1.02, 0.2], [-0.45, -0.89, 0]), 1, 'the inside face of the glass too')
})

test('spoiler triangles are only the plate on the tail', () => {
  const car = sampleCar()
  const found = spoilerTriangles(car.pos, car.index, boundsOf([car.pos]), 0, car.index.length / 3)
  assert.ok(found.length > 0)
  assert.ok(found.every((t) => t >= car.spoilerFirst), 'nothing but the plate')
})

test('clear groups keep body and clear triangles drawable side by side', () => {
  const index = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  const flags = new Uint8Array([1, 2, 3, 2])
  const g = clearGroups(index, flags)
  assert.deepEqual(Array.from(g.index), [3, 4, 5, 9, 10, 11, 6, 7, 8, 0, 1, 2])
  assert.deepEqual(g.body, { start: 0, count: 9 })
  assert.deepEqual(g.clear, { start: 6, count: 6 })
})

test('the clear look is tinted and see-through, and the body is cut out under it', () => {
  const mask = { mask: new Uint8Array([0, CLEAR_GLASS, CLEAR_SPOILER, 0]), triangles: new Uint8Array(0), glass: 1, spoiler: 1 }
  const look = clearPixels(mask, 2, 2)
  assert.equal(look[3], 0)
  assert.ok(look[7] > 0 && look[7] < 255)
  assert.ok(look[11] > 0 && look[11] < look[7])
  const body = new Uint8ClampedArray(16).fill(255)
  cutClear(body, mask)
  assert.deepEqual([body[3], body[7], body[11], body[15]], [255, 0, 0, 255])
})

test('paint where the other side has glass goes back to glass, only inside the region', () => {
  const pos: number[] = [], index: number[] = [], material: number[] = []
  const tri = (z: number, x: number, y: number, m: number) => {
    const b = pos.length / 3
    pos.push(x - 0.1, y - 0.1, z, x + 0.1, y - 0.1, z, x, y + 0.1, z)
    index.push(b, b + 1, b + 2)
    material.push(m)
  }
  tri(0.6, -1.4, 1.05, 2)
  tri(-0.6, -1.4, 1.05, 0)
  tri(0.6, 0.5, 1.05, 2)
  tri(-0.6, 0.5, 1.05, 0)
  tri(0.6, -1.4, 0.6, 0)
  tri(-0.6, -1.4, 0.6, 0)
  const region = { min: [-1.85, 0.98, -1] as [number, number, number], max: [-1.1, 1.2, -0.3] as [number, number, number] }
  assert.deepEqual(mirroredGlass(pos, index, material, 0, 2, 0, material.length, region), [1])
  assert.deepEqual(mirroredGlass(pos, index, material, 0, 2, 0, material.length).sort(), [1, 3])
})

test('the bottom of the windshield stays glass when its sides are not found down to the cowl', () => {
  const car = sampleCar(0.5)
  const g = measureGreenhouse(car.pos, car.index, boundsOf([car.pos]))!
  assert.equal(regionAt(g, [0.75, 0.97, 0], [0.45, 0.89, 0]), 1)
})

test('a windshield that curves down at its sides stays glass into its lower corners', () => {
  const car = sampleCar(0.9, 0.4)
  const g = measureGreenhouse(car.pos, car.index, boundsOf([car.pos]))!
  const corner: V = [0.4, 1.15 - 0.4 * 0.625 * (0.6 / 0.7), 0.6]
  assert.equal(regionAt(g, corner, [0.45, 0.89, 0.2]), 1)
  assert.equal(regionAt(g, [0.4, 0.75, 0.6], [0.45, 0.89, 0.2]), 0)
})
