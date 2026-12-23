import assert from 'node:assert/strict'
import test from 'node:test'
import { LakeLight } from '../../rackreel/world/LakeShading'
import { skyPolynomial } from '../surfaces/SkyLight'

/** What Babylon's shader makes of the harmonics it is handed (`harmonicsFunctions`). */
function shaded(light: LakeLight, x: number, y: number, z: number): number[] {
  const h = skyPolynomial(light).preScaledHarmonics
  return (['x', 'y', 'z'] as const).map((k) => h.l00[k] + h.l1_1[k] * y + h.l10[k] * z + h.l11[k] * x + h.l2_2[k] * y * x + h.l2_1[k] * y * z + h.l20[k] * (3 * z * z - 1) + h.l21[k] * z * x + h.l22[k] * (x * x - y * y))
}

test('walls and ground get the same sky: the harmonics match the light box on every axis', () => {
  const light = new LakeLight()
  for (const [night, glow] of [[0, 0], [0, 1], [1, 0]]) {
    light.set(night, glow, 0.6, -0.8)
    const { axis: { x: ax, y: az } } = light
    for (const [face, n] of [['up', [0, 1, 0]], ['down', [0, -1, 0]], ['sun', [ax, 0, az]], ['away', [-ax, 0, -az]], ['side', [-az, 0, ax]], ['side', [az, 0, -ax]]] as const) {
      const got = shaded(light, n[0], n[1], n[2])
      const want = [light[face].x, light[face].y, light[face].z]
      got.forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 1e-4, `${face} ${got} for ${want}`))
    }
  }
})
