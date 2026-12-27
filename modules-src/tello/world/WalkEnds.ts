/**
 * Carries a sidewalk on to the street, driveway or lot it runs into. Its stations are a few metres apart and the ones on
 * the pavement are left out, so without this a walk stops up to a station short, with bare ground between. Renderer-free.
 */
import type { Station } from './Stations'

/** The walk and which of its stations are left out, with one more station wherever it meets pavement (`paved`). */
export function reachPavement(stations: readonly Station[], drop: readonly boolean[], paved: (x: number, z: number) => boolean): { stations: Station[]; drop: boolean[] } {
  const out: Station[] = []
  const left: boolean[] = []
  for (let i = 0; i < stations.length; i++) {
    out.push(stations[i])
    left.push(drop[i])
    if (i + 1 === stations.length || drop[i] === drop[i + 1]) continue
    const [on, off] = drop[i] ? [stations[i + 1], stations[i]] : [stations[i], stations[i + 1]]
    if (paved(on.x, on.z) || !paved(off.x, off.z)) continue
    let near = 0, far = 1
    for (let k = 0; k < 7; k++) {
      const t = (near + far) / 2
      if (paved(on.x + (off.x - on.x) * t, on.z + (off.z - on.z) * t)) far = t
      else near = t
    }
    if (near < 0.03) continue
    const mix = (a: number, b: number) => a + (b - a) * near
    const sx = mix(on.sx, off.sx), sz = mix(on.sz, off.sz), length = Math.hypot(sx, sz) || 1
    out.push({ x: mix(on.x, off.x), z: mix(on.z, off.z), sx: sx / length, sz: sz / length, along: mix(on.along, off.along), miter: 1 })
    left.push(false)
  }
  return { stations: out, drop: left }
}
