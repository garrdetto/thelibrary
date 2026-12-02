import { ICONIC_FIELD } from '../iconic-schemes.js'
import { AI_LEVELS, TRACKS } from '../next/sim/config'
import type { Difficulty, TrackId } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { aiLine } from '../next/sim/ai'
import { aiPractice, adoptPractice } from '../next/sim/aiPractice'
import { beginRace, buildGrid, createWorld, hardBand, tick } from '../next/sim/race'
import { createCar } from '../next/sim/car'

const FIELD = ICONIC_FIELD.map((f: { number: string }) => String(f.number ?? '').replace(/\D/g, '').slice(0, 3))

/** Live Time Attack boards (ms, quickest first) as fetched on 2026-12-02, for probing the Hard band headless. */
export const LIVE_LAPS: Partial<Record<TrackId, number[]>> = {
  dellswide: [13780, 13830, 13964, 13981, 14181, 14414, 14431, 14531, 14782, 15248, 15483, 15634],
  prison: [10883, 10933, 10967, 10983, 11000, 11017, 11033, 11050, 11066, 11083, 11100, 11133, 11150, 11267, 12084],
  dells: [10208, 10257, 10287, 10305, 10618, 10664, 10708, 10712, 10804, 10920, 10938, 10956, 10989, 11021, 11235, 11284, 11297, 11447, 11500, 11504],
  bullring: [11529, 11600, 11722, 11767, 11782, 12007, 12016, 12023, 12028, 12066, 12109, 12139, 12145, 12166, 12171, 12211, 12221, 12233, 12251, 12255],
}

export type Probe = {
  /** Car-to-car impacts per car per green lap. */
  hits: number
  /** Hits in the first lap after the green. */
  startHits: number
  /** Wall impacts per car per green lap. */
  walls: number
  /** Mean |lat − line| (m) of cars running single file under green. */
  offLine: number
  /** Mean |lat − line| (m) on the pace laps. */
  paceOff: number
  /** Leader to last car at the finish (s, by distance / speed). */
  spread: number
  /** Mean gap (m) between consecutive cars under green. */
  gapM: number
  laps: number[]
  bestLap: number
  meanLap: number
  /** Speed (m/s) of the player's car and the quickest AI car one second after the green. */
  launch: { player: number; ai: number }
  resets: number
  band: { fast: number; slow: number } | null
}

/** A race the way the live page runs it: the grid with the Hard band, practice handed to the field, the player's car on autopilot to the green, then held on the line. */
export function probeRace(track: TrackId, diff: Difficulty, laps: number, nAi = 11, seed = 7): Probe {
  let clock = 1000
  const rand = rng(seed), w = createWorld(TRACKS[track], rand, () => clock, 'next')
  const board = LIVE_LAPS[track] ?? []
  const base = board.length >= 3 ? board.slice(0, 20).reduce((a, b) => a + b, 0) / Math.min(20, board.length) / 1000 : null
  const band = diff === 'hard' ? hardBand(board) : null
  const grid = buildGrid(rand, [{ id: 'host', number: '7' }], FIELD, { ai: nAi, diff }, base, w.cfg.maxCars, band)
  beginRace(w, grid, { attack: false, laps, mode: 'race', myId: 'host', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: true }) })
  const target = band ? band.fast : base ? base * AI_LEVELS[diff].pace : null
  const p = aiPractice(TRACKS[track], 'next', diff, target, { stockCar: true })
  while (!p.done) p.run(1000)
  adoptPractice(w, p.result(), band ? band.fast : 0)
  const host = w.cars.get('host')!
  const T = w.track
  let hits = 0, startHits = 0, walls = 0, off = 0, offN = 0, poff = 0, poffN = 0, gap = 0, gapN = 0, resets = 0, n = 0
  let launch = { player: 0, ai: 0 }, greenAt = -1
  const lapsOut: number[] = []
  const cross = new Map<string, number>()
  w.cars.forEach((c) => cross.set(c.id, c.cross))
  const leaderLap = () => Math.max(...[...w.cars.values()].filter((c) => !c.isPace).map((c) => c.cross))
  while (w.race.ph !== 'done' && n < 120 * 60 * 12) {
    clock += 1 / 120
    tick(w, (c) => (c === host ? { thr: false, brk: false, steer: 0 } : null), true)
    n++
    if (w.race.ph === 'green' && greenAt < 0) greenAt = n
    if (greenAt === n) {
      launch = { player: host.vf, ai: Math.max(...[...w.cars.values()].filter((c) => c.ai && !c.isPace).map((c) => c.vf)) }
    }
    const green = w.race.ph === 'green'
    for (const e of w.events) {
      if (e.t === 'impact' && green) {
        if (e.k === 'wall') walls++
        else {
          hits++
          if (leaderLap() <= 3) startHits++
        }
      }
      if (e.t === 'reset') resets++
    }
    w.events.length = 0
    const cars = [...w.cars.values()].filter((c) => c.vis && !c.isPace && c !== host)
    if (n % 12 === 0) {
      for (const c of cars) {
        const alone = !cars.some((o) => o !== c && Math.abs(((o.tp.s - c.tp.s + T.P * 1.5) % T.P) - T.P / 2) < 9)
        const d = Math.abs(c.tp.lat - aiLine(w, c.tp.s))
        if (green && alone && !c.fin) { off += d; offN++ }
        if (w.race.ph === 'pace' && w.race.formP != null && c.fileLane < 0.5 + Math.min(...cars.map((o) => o.fileLane))) { poff += d; poffN++ }
      }
      if (green) {
        const ord = cars.filter((c) => !c.fin).map((c) => (c.cross - 2) * T.P + c.sp).sort((a, b) => b - a)
        for (let i = 1; i < ord.length; i++) { gap += ord[i - 1] - ord[i]; gapN++ }
      }
    }
    w.cars.forEach((c) => {
      if (c.cross !== cross.get(c.id)) {
        if (c.cross > 3 && c.lastLap != null && c !== host) lapsOut.push(c.lastLap)
        cross.set(c.id, c.cross)
      }
    })
    if (host.vis && w.race.ph !== 'pace') host.vis = false
  }
  const cars = [...w.cars.values()].filter((c) => !c.isPace && c !== host)
  const ord = cars.map((c) => (c.cross - 2) * T.P + c.sp).sort((a, b) => b - a)
  const lapsRun = Math.max(1, laps - 1) * cars.length
  return {
    hits: hits / lapsRun, startHits, walls: walls / lapsRun, offLine: off / Math.max(1, offN), paceOff: poff / Math.max(1, poffN),
    spread: (ord[0] - ord[ord.length - 1]) / 30, gapM: gap / Math.max(1, gapN), laps: lapsOut, bestLap: Math.min(...lapsOut),
    meanLap: lapsOut.reduce((a, b) => a + b, 0) / Math.max(1, lapsOut.length), launch, resets, band,
  }
}

if (process.argv[1]?.includes("raceProbe")) {
  const tracks = (process.argv[2] ?? 'dellswide').split(',') as TrackId[], diffs = (process.argv[3] ?? 'hard').split(',') as Difficulty[], laps = +(process.argv[4] ?? 8)
  for (const t of tracks) for (const d of diffs) {
    const r = probeRace(t, d, laps)
    console.log(t, d, JSON.stringify({ ...r, laps: undefined, hits: +r.hits.toFixed(3), walls: +r.walls.toFixed(3), offLine: +r.offLine.toFixed(2), paceOff: +r.paceOff.toFixed(2), spread: +r.spread.toFixed(2), gapM: +r.gapM.toFixed(1), bestLap: +r.bestLap.toFixed(3), meanLap: +r.meanLap.toFixed(3), launch: { player: +r.launch.player.toFixed(1), ai: +r.launch.ai.toFixed(1) } }))
  }
}
