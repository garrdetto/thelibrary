import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ANIMAL_STYLES, AnimalMotion, LEGS, footStep } from '../systems/AnimalGait'
import type { AnimalControls, AnimalJoint } from '../systems/AnimalGait'

const load = (name: string): { joints: AnimalJoint[]; tips: Record<string, [number, number, number]> } => {
  const file = readFileSync(`public/modules/rackreel/models/${name}.rrs`)
  const head = JSON.parse(file.subarray(8, 8 + file.readUInt32LE(4)).toString('utf8')) as { joints: AnimalJoint[]; meta: { tips: Record<string, [number, number, number]> } }
  return { joints: head.joints, tips: head.meta.tips }
}
const still: AnimalControls = { speed: 0, turn: 0, feeding: false, alert: false, fleeing: false, mounted: false, down: -1, side: 1, look: 0, stamp: 0, ground: null }

for (const name of ['deer', 'bear'] as const) {
  const { joints, tips } = load(name)
  const make = () => new AnimalMotion(joints, tips, ANIMAL_STYLES[name], 0)

  test(`${name}: standing still it stands as modelled, every foot on the ground`, () => {
    const m = make()
    for (let i = 0; i < 200; i++) m.update(1 / 60, { ...still, alert: true })
    for (const leg of LEGS) {
      const j = joints.findIndex((q) => q.name === (leg[0] === 'F' ? 'hoof' : 'toe') + leg)
      let up = 0, forward = 0
      for (let p = j; p >= 0; p = joints[p].parent) { up += joints[p].rest[1]; forward += joints[p].rest[2] }
      const [u, f] = m.foot(leg)
      assert.ok(Math.hypot(u - up, f - forward) < 0.012, `${leg} ${u - up} ${f - forward}`)
    }
  })

  test(`${name}: planted feet hold their place on the ground at every pace`, () => {
    for (const speed of name === 'deer' ? [0.8, 1.25, 4, 9, 13] : [0.8, 1.25, 3, 8]) {
      const m = make()
      const dt = 1 / 240
      for (let i = 0; i < 1200; i++) m.update(dt, { ...still, speed })
      let slid = 0, planted = 0, before = LEGS.map((l) => m.foot(l))
      for (let i = 0; i < 480; i++) {
        m.update(dt, { ...still, speed })
        LEGS.forEach((l, k) => {
          const now = m.foot(l)
          const low = Math.min(now[0], before[k][0]) < joints[0].rest[1] * 0.0 + 0.105 + (name === 'bear' ? -0.045 : 0)
          if (low && Math.abs(now[0] - before[k][0]) < 0.0006) { slid += Math.abs(now[1] - before[k][1] + speed * dt); planted += speed * dt }
          before[k] = now
        })
      }
      assert.ok(planted > 0, `${speed}: feet touch the ground`)
      assert.ok(slid / planted < 0.12, `${speed} m/s: slid ${(slid / planted * 100).toFixed(1)}%`)
    }
  })

  test(`${name}: no foot goes under the ground and no joint bends past its limits`, () => {
    for (const pose of [{ speed: 1.2 }, { speed: 5 }, { speed: name === 'deer' ? 14 : 8, fleeing: true }, { feeding: true }, { alert: true, stamp: 0.8 }]) {
      const m = make()
      for (let i = 0; i < 900; i++) {
        m.update(1 / 60, { ...still, ...pose })
        for (const leg of LEGS) assert.ok(m.foot(leg)[0] > -0.02, `${JSON.stringify(pose)} ${leg} ${m.foot(leg)[0]}`)
        for (const v of m.turns) assert.ok(Number.isFinite(v) && Math.abs(v) < 2.4, `${JSON.stringify(pose)} ${v}`)
      }
    }
  })
}

test('a foot leaves and meets the ground at the ground\'s own speed', () => {
  const s = { forward: 0, up: 0, tip: 0, swing: 0 }
  const at = (p: number) => footStep(p, 0.6, 0.7, 0.1, { ...s }).forward
  const e = 1e-4
  assert.ok(Math.abs((at(0.6 + e) - at(0.6)) - (at(0.6 - e) - at(0.6 - 2 * e))) < 1e-6)
  assert.ok(Math.abs((at(1 - e) - at(1 - 2 * e)) - (at(e) - at(0))) < 1e-6)
})
