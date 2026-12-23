/**
 * The light of the whole sky on a physically based surface, from the same light box (`LakeLight`) that lights the ground, trees and every
 * other standard material. Babylon would measure it from the environment cube instead, which is a different sky with different numbers.
 */
import { SphericalHarmonics, SphericalPolynomial } from '@babylonjs/core/Maths/sphericalPolynomial'
import type { Vector4 } from '@babylonjs/core/Maths/math.vector'
import type { LakeLight } from '../../rackreel/world/LakeShading'

const AXES = ['x', 'y', 'z'] as const
/** What sunlit pavement and the fronts across the street throw back onto a wall in the shade: warm, and strongest away from the sun. */
const BOUNCE = { x: 0.62, y: 0.5, z: 0.3 }

/** Adds the street's bounced light to the sky's, by how much day there is (0 to 1). */
export function streetBounce(light: LakeLight, day: number): void {
  for (const k of AXES) {
    light.away[k] *= 1 + BOUNCE[k] * day
    light.side[k] *= 1 + BOUNCE[k] * 0.8 * day
    light.sun[k] *= 1 + BOUNCE[k] * 0.3 * day
  }
}

/**
 * A smooth function of direction that equals the box straight up, straight down, toward the sun, away from it and across.
 * Written as the harmonics the shader reads: Babylon's own conversion from a polynomial comes out about a quarter too bright.
 */
export function skyPolynomial(light: LakeLight): SphericalPolynomial {
  const h = new SphericalHarmonics()
  const { x: ax, y: az } = light.axis
  const mean = (a: Vector4, b: Vector4, k: 'x' | 'y' | 'z') => (a[k] + b[k]) / 2
  const lean = (a: Vector4, b: Vector4, k: 'x' | 'y' | 'z') => (a[k] - b[k]) / 2
  for (const k of AXES) {
    const along = mean(light.sun, light.away, k), across = light.side[k]
    const xx = along * ax * ax + across * az * az, yy = mean(light.up, light.down, k), zz = along * az * az + across * ax * ax
    h.l11[k] = lean(light.sun, light.away, k) * ax
    h.l1_1[k] = lean(light.up, light.down, k)
    h.l10[k] = lean(light.sun, light.away, k) * az
    h.l21[k] = 2 * (along - across) * ax * az
    h.l22[k] = (xx - yy) / 2
    h.l20[k] = (zz - (xx + yy) / 2) / 3
    h.l00[k] = (xx + yy) / 2 + h.l20[k]
  }
  h.preScaled = true
  return SphericalPolynomial.FromHarmonics(h)
}
