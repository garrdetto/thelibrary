import { TRACKS } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { aiLine } from '../next/sim/ai'
import { beginRace, buildGrid, createWorld, tick } from '../next/sim/race'
import { createCar } from '../next/sim/car'
let clock = 1000
const rand = rng(3), w = createWorld(TRACKS[(process.argv[2] ?? 'dellswide') as 'dellswide'], rand, () => clock, 'next')
const grid = buildGrid(rand, [], ['3'], { ai: 1, diff: 'hard' }, null, w.cfg.maxCars)
beginRace(w, grid, { attack: false, laps: 6, mode: 'race', myId: 'x', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: true }) })
const c = [...w.cars.values()].find((q) => q.ai && !q.isPace)!, T = w.track
const bins = 24, sum = new Float64Array(bins), ab = new Float64Array(bins), line = new Float64Array(bins), lat = new Float64Array(bins), cnt = new Float64Array(bins), vv = new Float64Array(bins)
let n = 0
while (w.race.ph !== 'done' && n++ < 120 * 200) {
  clock += 1 / 120
  tick(w, () => null, true)
  w.events.length = 0
  if (w.race.ph === 'green' && c.cross >= 4) {
    const s = ((c.tp.s - T.S_LINE) % T.P + T.P) % T.P, b = Math.floor((s / T.P) * bins), L = aiLine(w, c.tp.s)
    sum[b] += c.tp.lat - L; ab[b] += Math.abs(c.tp.lat - L); line[b] += L; lat[b] += c.tp.lat; cnt[b]++; vv[b] += c.vf
  }
}
console.log('HW', T.HW, 'P', T.P.toFixed(0), 'T1', ((T.T1 - T.S_LINE + T.P) % T.P).toFixed(0), 'T2', ((T.T2 - T.S_LINE + T.P) % T.P).toFixed(0), 'TURN', T.TURN.toFixed(0), 'lap', c.lastLap?.toFixed(3), 'passOff', c.passOff)
for (let b = 0; b < bins; b++) console.log(b, (b * T.P / bins).toFixed(0), 'line', (line[b] / cnt[b]).toFixed(2), 'car', (lat[b] / cnt[b]).toFixed(2), 'err', (sum[b] / cnt[b]).toFixed(2), 'v', (vv[b] / cnt[b]).toFixed(1))
