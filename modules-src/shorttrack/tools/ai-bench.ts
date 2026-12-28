/**
 * Headless AI race bench (next vehicle model): runs all-AI races and prints how fast and how clean they are.
 *
 *   npx tsx modules-src/shorttrack/tools/ai-bench.ts [track,track...] [easy|medium|hard] [laps] [seeds]
 *
 * Per track and level it reports the pace lap (time from the rolling start to the green, the field's mean speed, car
 * contacts), then the green-flag race: mean and best lap, the spread of the cars' mean laps, car-to-car contacts, wall
 * hits and resets per 100 laps, and "brake checks": a car slowing at more than 3 m/s² on a straight, away from any
 * braking zone, with another car within 12 m behind it in its lane. It also reports the share of race time spent on the
 * brake (`brakePct`), how often a car came to a near stop on the track per 100 laps (`stops100`) and for how long (`stopS`).
 */
import { ICONIC_FIELD } from '../iconic-schemes.js'
import { TRACKS } from '../next/sim/config'
import type { Difficulty, TrackId } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { aiConsts, sgnDs } from '../next/sim/ai'
import { beginRace, buildGrid, createWorld, hardBand, simCarFactory, tick } from '../next/sim/race'
import type { SimCar } from '../next/sim/car'
import { assignRaceLines, baselineLaps, lapTimeOf, telemetryLines } from '../next/sim/telemetry'

const FIELD = ICONIC_FIELD.map((f: { number: string }) => String(f.number ?? '').replace(/\D/g, '').slice(0, 3))
/** Record-board stand-ins (s): the classic Time Attack baselines, Thrill Park from its own medium race. */
const BASE: Partial<Record<TrackId, number>> = { prison: 11.666, bullring: 13.708, dells: 12.812, dellswide: 13.4, parkoval: 15.4, dirt: 15.138 }

export type Bench = { track: TrackId; diff: Difficulty; paceS: number; paceV: number; paceHits: number; mean: number; best: number; spread: number; laps: number; hits100: number; walls100: number; resets100: number; checks100: number; stuck: number; brake: number; stopped100: number; stopS: number }

export function bench(track: TrackId, diff: Difficulty, laps: number, seed: number, nAi = 19, mode: 'old' | 'lines' | 'board' = (process.env.BENCH_MODE as 'old') || 'lines'): Bench {
  let clock = 1000
  const rand = rng(seed), w = createWorld(TRACKS[track], rand, () => clock, 'next'), base = BASE[track] ?? null
  const board = base ? Array.from({ length: 20 }, (_x, i) => Math.round((base - 0.15 + i * 0.016) * 1000)) : []
  const grid = buildGrid(rand, [], FIELD, { ai: nAi, diff }, base, w.cfg.maxCars, diff === 'hard' ? hardBand(board) : null)
  beginRace(w, grid, { attack: false, laps, mode: 'race', myId: 'none', host: true, make: simCarFactory(() => true) })
  if (mode !== 'old' && !w.track.dirt) {
    const lines = telemetryLines(w, [], baselineLaps(TRACKS[track], track, diff))
    const t = lapTimeOf(lines)
    assignRaceLines(w, lines, rand, { diff, baseScale: mode === 'board' && base && t ? t / base : undefined })
  }
  const T = w.track, cars = [...w.cars.values()].filter((c) => !c.isPace)
  const k = aiConsts(w), lapsBy = new Map<string, number[]>(), cross = new Map<string, number>(), prevV = new Map<string, number[]>()
  cars.forEach((c) => cross.set(c.id, c.cross))
  let brakeN = 0, greenN = 0, stops = 0, stopS = 0
  const stopped = new Set<string>()
  let n = 0, paceT = 0, paceVs = 0, paceN = 0, paceHits = 0, hits = 0, walls = 0, resets = 0, checks = 0, greenAt = -1
  const lastHit = new Map<string, number>(), checkCD = new Map<string, number>()
  const straight = (s: number) => {
    const x = ((s % T.P) + T.P) % T.P
    return (x >= 10 && x < T.T1 - 35) || (x >= T.T1 + T.TURN + 10 && x < T.T2 - 35)
  }
  while (w.race.ph !== 'done' && n < 120 * 60 * (laps + 4)) {
    clock += 1 / 120
    tick(w, () => null, true)
    n++
    const green = w.race.ph === 'green'
    if (green && greenAt < 0) greenAt = n
    for (const e of w.events) {
      if (e.t === 'impact') {
        const key = e.id + e.k, t = clock
        if ((lastHit.get(key) ?? -9) < t - 0.5) {
          lastHit.set(key, t)
          if (e.k === 'car') {
            if (w.race.ph === 'pace') paceHits += 0.5
            else if (green) hits += 0.5
          } else if (green) walls++
        }
      } else if (e.t === 'reset' && green) resets++
    }
    w.events.length = 0
    if (w.race.ph === 'pace') {
      paceT += 1 / 120
      for (const c of cars) if (c.vis) { paceVs += Math.hypot(c.vx, c.vz); paceN++ }
    }
    for (const c of cars) {
      if (green && c.vis && !c.fin) {
        greenN++
        if (c.brk > 0.05 && c.vf > 1 && !(c.recoverT > 0)) brakeN++
        const slowNow = Math.hypot(c.vx, c.vz) < 4
        if (slowNow) {
          stopS += 1 / 120
          if (!stopped.has(c.id)) { stopped.add(c.id); stops++ }
        } else if (Math.hypot(c.vx, c.vz) > 8) stopped.delete(c.id)
      }
      if (c.cross !== cross.get(c.id)) {
        if (c.cross > 3 && c.lastLap != null && green) {
          const l = lapsBy.get(c.id) ?? []
          l.push(c.lastLap)
          lapsBy.set(c.id, l)
        }
        cross.set(c.id, c.cross)
      }
      const hist = prevV.get(c.id) ?? []
      hist.push(c.vf)
      if (hist.length > 30) hist.shift()
      prevV.set(c.id, hist)
      if (!green || hist.length < 30 || !straight(c.tp.s)) continue
      const decel = (hist[0] - hist[hist.length - 1]) / 0.25
      if (decel < 3) continue
      if ((checkCD.get(c.id) ?? 0) > clock) continue
      for (const o of cars) {
        if (o === c || !o.vis) continue
        const ds = sgnDs(w, c.tp.s, o.tp.s)
        if (ds > 0 && ds < 12 && Math.abs(o.tp.lat - c.tp.lat) < k.AI_GAP) {
          checks++
          checkCD.set(c.id, clock + 1)
          break
        }
      }
    }
  }
  const all = [...lapsBy.values()].flat(), mean = all.reduce((a, b) => a + b, 0) / Math.max(1, all.length)
  const per = [...lapsBy.values()].map((l) => l.reduce((a, b) => a + b, 0) / l.length).sort((a, b) => a - b)
  const L = Math.max(1, all.length) / 100
  return {
    track, diff, paceS: +paceT.toFixed(1), paceV: +(paceVs / Math.max(1, paceN)).toFixed(1), paceHits,
    mean: +mean.toFixed(3), best: +Math.min(...all).toFixed(3), spread: +((per[per.length - 1] ?? 0) - (per[0] ?? 0)).toFixed(3), laps: all.length,
    hits100: +(hits / L).toFixed(1), walls100: +(walls / L).toFixed(1), resets100: +(resets / L).toFixed(1), checks100: +(checks / L).toFixed(1),
    stuck: cars.filter((c: SimCar) => !c.fin).length,
    brake: +((100 * brakeN) / Math.max(1, greenN)).toFixed(2), stopped100: +(stops / L).toFixed(1), stopS: +stopS.toFixed(1),
  }
}

if (process.argv[1] && process.argv[1].includes('ai-bench')) {
  const [tracks = 'prison,bullring,dells,dellswide,parkoval', diff = 'hard', laps = '15', seeds = '2'] = process.argv.slice(2)
  for (const t of tracks.split(',') as TrackId[]) {
    const rows = Array.from({ length: +seeds }, (_x, i) => bench(t, diff as Difficulty, +laps, 20261219 + i * 7))
    const avg = (f: (b: Bench) => number) => +(rows.reduce((a, b) => a + f(b), 0) / rows.length).toFixed(2)
    console.log(JSON.stringify({ track: t, diff, paceS: avg((b) => b.paceS), paceV: avg((b) => b.paceV), paceHits: avg((b) => b.paceHits), mean: avg((b) => b.mean), best: avg((b) => b.best), spread: avg((b) => b.spread), hits100: avg((b) => b.hits100), walls100: avg((b) => b.walls100), resets100: avg((b) => b.resets100), checks100: avg((b) => b.checks100), unfinished: avg((b) => b.stuck), brakePct: avg((b) => b.brake), stops100: avg((b) => b.stopped100), stopS: avg((b) => b.stopS) }))
  }
}
