import assert from 'node:assert/strict'
import test from 'node:test'
import { land } from '../../foxlake/tests/montello-land'
import { approachHeight, wayOut } from '../data/BridgeApproaches'
import { LOT_SLOPE, lotPlane } from '../data/GradeLots'
import { resample } from '../world/Poly'

/** Change of grade over three metres either side of a point along a road. */
function breaks(p: readonly number[]): { x: number; z: number; by: number }[] {
  const q = resample(p, 1), n = q.length / 2
  const h = Array.from({ length: n }, (_, i) => land.heightAt(q[i * 2], q[i * 2 + 1]))
  const out: { x: number; z: number; by: number }[] = []
  for (let i = 3; i + 3 < n; i++) out.push({ x: q[i * 2], z: q[i * 2 + 1], by: Math.abs(h[i + 3] - 2 * h[i] + h[i - 3]) / 3 })
  return out
}

test('an approach leaves the deck level and meets the road at its own height and slope', () => {
  assert.equal(approachHeight(2, 5, 0.04, 30, 0), 2)
  assert.equal(approachHeight(2, 5, 0.04, 30, 1), 5)
  assert.ok(Math.abs(approachHeight(2, 5, 0.04, 30, 0.001) - 2) < 1e-4)
  assert.ok(Math.abs((5 - approachHeight(2, 5, 0.04, 30, 0.999)) / 0.03 - 0.04) < 1e-3)
})

test('the road has no step or sharp break within 30 m of any bridge you can drive over', () => {
  const roads = land.doc.roads.filter((r) => r.k <= 1)
  let checked = 0
  for (const b of land.doc.bridges) {
    if (b.k > 1) continue
    const p = b.p, last = p.length - 2
    for (const [e, inner] of [[0, 2], [last, last - 2]]) {
      const d = Math.hypot(p[e] - p[inner], p[e + 1] - p[inner + 1]) || 1
      const way = wayOut(roads, [p[e], p[e + 1]], [(p[e] - p[inner]) / d, (p[e + 1] - p[inner + 1]) / d])
      if (way.length < 14 || !land.playable(p[e], p[e + 1])) continue
      const inside = [6, 4, 2].flatMap((m) => [p[e] - ((p[e] - p[inner]) / d) * m, p[e + 1] - ((p[e + 1] - p[inner + 1]) / d) * m])
      for (const v of breaks([...inside, ...way.slice(0, -4).flat()])) {
        checked++
        assert.ok(v.by < 0.08, `the grade breaks by ${v.by.toFixed(3)} at ${v.x.toFixed(0)}, ${v.z.toFixed(0)}`)
      }
    }
  }
  assert.ok(checked > 200, `${checked} points checked`)
})

test('a parking lot is one gentle slope', () => {
  const plane = lotPlane([[0, 0, 1], [10, 0, 3], [0, 10, 1], [10, 10, 3]])
  assert.ok(Math.abs(plane(10, 5) - plane(0, 5)) <= LOT_SLOPE * 10 + 1e-9)
  assert.ok(Math.abs(plane(5, 5) - 2) < 1e-9)
  for (const lot of land.doc.lots) {
    if (!land.playable(lot.p[0], lot.p[1])) continue
    const cx = lot.p.filter((_v, k) => k % 2 === 0).reduce((a, b) => a + b, 0) / (lot.p.length / 2)
    const cz = lot.p.filter((_v, k) => k % 2 === 1).reduce((a, b) => a + b, 0) / (lot.p.length / 2)
    assert.ok(land.slopeAt(cx, cz) < Math.atan(0.12), `${lot.n ?? 'lot'} at ${cx.toFixed(0)}, ${cz.toFixed(0)} slopes ${Math.tan(land.slopeAt(cx, cz)).toFixed(2)}`)
  }
})
