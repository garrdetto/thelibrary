import type { Track } from './next/sim/track'

/**
 * The Line panel on the Setup Lab's track test: the track from above with the car's path through its last lap and the
 * lap it is on, coloured by the pedals (green on the throttle, brighter the more it is in; red on the brake, brighter
 * the harder; grey while it rolls on neither), so the driver's line, braking point, roll through the middle and
 * throttle pick-up read at a glance. It is drawn flipped top to bottom (the owner's view of the track).
 */
export const LINE_CSS = `
#rtLine{position:absolute;left:12px;top:var(--rt-top,72px);width:300px;padding:10px 12px;display:none}
#wrap.lab.line #rtLine{display:block}
#wrap.lab.line.ped #rtLine,#wrap.lab.line.drv #rtLine{left:324px}
#wrap.lab.line.ped.drv #rtLine{left:636px}
#rtLine h3{margin:0 0 6px;font:900 12px "Arial Black",Impact,sans-serif;letter-spacing:.5px;color:var(--acc)}
#rtLine canvas{width:100%;display:block;border-radius:6px;background:#0d131c}
#rtLine p{color:var(--dim);margin:6px 0 0;font-weight:600;font-size:11.5px}
#rtLine i{display:inline-block;width:10px;height:10px;border-radius:2px;margin:0 4px 0 10px;vertical-align:-1px}
#rtLine i:first-child{margin-left:0}
@media (max-width:860px){#rtLine,#wrap.lab.line.ped #rtLine,#wrap.lab.line.drv #rtLine,#wrap.lab.line.ped.drv #rtLine{left:12px;top:auto;bottom:12px;width:min(300px,calc(100% - 24px))}}
`

/** A recorded lap: `len` samples of `nf` numbers each, with the car's position and pedals at the given offsets. */
export type LinePath = { data: Float32Array; len: number }
export type LineFields = { nf: number; x: number; z: number; thr: number; brk: number }

const GREEN = [61, 220, 106], RED = [255, 90, 90], GREY = 'rgba(138,148,166,.9)'
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(2)})`

/** The colour of one stretch of the line from the pedals there. */
export function lineColor(thr: number, brk: number): string {
  if (brk > 0.03) return rgba(RED, 0.5 + 0.5 * Math.min(1, brk / 0.6))
  if (thr > 0.05) return rgba(GREEN, 0.3 + 0.7 * Math.min(1, thr))
  return GREY
}

export function mountLineMap(box: HTMLElement, T: Track, F: LineFields): { draw(paths: (LinePath | null)[], car: { x: number; z: number } | null): void } {
  box.innerHTML = `<h3>DRIVER'S LINE</h3><canvas width="560" height="300" aria-label="The track from above with the car's line: green on the throttle, red on the brake, grey while rolling"></canvas><p><i style="background:rgb(${GREEN.join(',')})"></i>Throttle<i style="background:rgb(${RED.join(',')})"></i>Brake<i style="background:#8a94a6"></i>Rolling</p>`
  const cv = box.querySelector('canvas') as HTMLCanvasElement, g = cv.getContext('2d')
  const N = 240, edges: [number, number][][] = [[], []]
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (let i = 0; i < N; i++) {
    const c = T.center((i / N) * T.P)
    ;[T.HW, -T.HW].forEach((lat, k) => {
      const x = c.x + c.nx * lat, z = c.z + c.nz * lat
      edges[k].push([x, z])
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      z0 = Math.min(z0, z)
      z1 = Math.max(z1, z)
    })
  }
  const turned = z1 - z0 > x1 - x0, pad = 14, W = cv.width, H = cv.height
  const long = turned ? z1 - z0 : x1 - x0, short = turned ? x1 - x0 : z1 - z0
  const k = Math.min((W - 2 * pad) / long, (H - 2 * pad) / short), ox = (W - long * k) / 2, oy = (H - short * k) / 2
  const at = (x: number, z: number): [number, number] => (turned ? [ox + (z - z0) * k, H - oy - (x - x0) * k] : [ox + (x - x0) * k, oy + (z - z0) * k])
  const ring = (pts: [number, number][]) => {
    pts.forEach(([x, z], i) => {
      const [px, py] = at(x, z)
      if (i === 0) g?.moveTo(px, py)
      else g?.lineTo(px, py)
    })
    g?.closePath()
  }

  return {
    draw(paths, car) {
      if (!g) return
      g.clearRect(0, 0, W, H)
      g.beginPath()
      ring(edges[0])
      ring(edges[1])
      g.fillStyle = '#1b2431'
      g.fill('evenodd')
      g.strokeStyle = '#46536a'
      g.lineWidth = 1.5
      g.stroke()
      g.lineCap = 'round'
      paths.forEach((p, n) => {
        if (!p || p.len < 2) return
        const live = n === paths.length - 1
        g.globalAlpha = live ? 1 : 0.4
        g.lineWidth = live ? 5 : 4
        const d = p.data
        for (let i = 2; i < p.len; i += 2) {
          const a = (i - 2) * F.nf, b = i * F.nf
          const [ax, ay] = at(d[a + F.x], d[a + F.z]), [bx, by] = at(d[b + F.x], d[b + F.z])
          if (Math.hypot(bx - ax, by - ay) > 40) continue
          g.strokeStyle = lineColor(d[b + F.thr], d[b + F.brk])
          g.beginPath()
          g.moveTo(ax, ay)
          g.lineTo(bx, by)
          g.stroke()
        }
      })
      g.globalAlpha = 1
      if (car) {
        const [cx, cy] = at(car.x, car.z)
        g.fillStyle = '#fff'
        g.beginPath()
        g.arc(cx, cy, 4.5, 0, Math.PI * 2)
        g.fill()
      }
    },
  }
}
