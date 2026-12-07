import { Scores } from '../../../../engine/net/Scores'
import { EventType, type ArenaEventRecord } from '../wasm/Arena'
import { clock } from '../ui/Banner'
import { loadBest, personalBest, saveBest } from './bests'
import { readShot, startSolo } from './shared'
import type { ActiveMode, ModeContext } from './types'

const BOARD = 'arena-range'
const RUN_SECONDS = 60
const MAX_UP = 3
const TARGETS = 8

interface Spot { x: number; y: number; z: number }

const SPOTS: Spot[] = []
for (const x of [-26, -18, -10, -4, 4, 10, 18, 26]) for (const z of [-24, -10, 6, 20, 30]) SPOTS.push({ x, y: 0, z })
for (const x of [-8, 0, 8]) SPOTS.push({ x, y: 4, z: 45 })
for (const x of [-30.5, 30.5]) for (const z of [20, 32, 44]) SPOTS.push({ x, y: 4, z })
for (const x of [-10, 10]) SPOTS.push({ x, y: 2, z: 18 }, { x, y: 2, z: -18 })
SPOTS.push({ x: 0, y: 2, z: 3 }, { x: -22, y: 4.4, z: 8 }, { x: 22, y: 4.4, z: 8 })

type Stage = 'countdown' | 'live' | 'over'

export class RangeMode implements ActiveMode {
  readonly id = 'range' as const
  private stage: Stage = 'countdown'
  private countdown = 3
  private left = RUN_SECONDS
  private score = 0
  private kills = 0
  private heads = 0
  private missed = 0
  private streak = 0
  private bestStreak = 0
  private fired = 0
  private hits = 0
  private nextPop = 0
  private lastProgress = 0
  private readonly origins: (Spot | null)[] = Array.from({ length: TARGETS }, () => null)

  constructor(private readonly ctx: ModeContext) {
    ctx.arena.exports.targets_setup(TARGETS)
    loadBest(BOARD)
    this.reset()
  }

  private reset(): void {
    const { ctx } = this
    ctx.arena.exports.targets_setup(TARGETS)
    this.origins.fill(null)
    this.stage = 'countdown'
    this.countdown = 3
    this.left = RUN_SECONDS
    this.score = 0
    this.kills = 0
    this.heads = 0
    this.missed = 0
    this.streak = 0
    this.bestStreak = 0
    this.fired = 0
    this.hits = 0
    this.nextPop = 0
    this.lastProgress = 0
    ctx.arena.setReserve(null)
    startSolo(ctx, ctx.arena.spawn(0), 0, 0)
    ctx.arena.select('battle', true)
  }

  event(event: ArenaEventRecord): void {
    const shot = readShot(event)
    if (shot) {
      this.fired++
      if (shot.actor >= 0) this.ctx.hud.hit(shot.headshot, shot.killed)
      return
    }
    if (event.type === EventType.LocalHit) this.hits++
    else if (event.type === EventType.TargetDropped) this.dropped(event)
    else if (event.type === EventType.TargetMissed && this.stage === 'live') {
      this.missed++
      this.streak = 0
    }
  }

  private dropped(event: ArenaEventRecord): void {
    if (this.stage !== 'live') return
    const [age, life, slide, x, z] = event.f
    const headshot = event.b === 1
    const feet = this.ctx.arena.pose()
    const distance = Math.hypot(x - feet.x, z - feet.z)
    const quick = Math.max(0, 1 - age / Math.max(life, 0.01))
    this.streak++
    this.bestStreak = Math.max(this.bestStreak, this.streak)
    const multiplier = 1 + Math.min(this.streak - 1, 10) * 0.1
    const points = Math.round((100 + (headshot ? 50 : 0) + distance * 2 + quick * 60 + (slide ? 40 : 0)) * multiplier)
    this.score += points
    this.kills++
    if (headshot) this.heads++
    this.ctx.hud.announce(`+${points}${headshot ? ' · head' : ''}${multiplier > 1 ? ` · ×${multiplier.toFixed(1)}` : ''}`)
  }

  private pop(): void {
    const exports = this.ctx.arena.exports
    let slot = -1
    for (let i = 0; i < TARGETS; i++) if (exports.target_state(i) === 0) { slot = i; break }
    if (slot < 0) return
    const eye = this.ctx.arena.eye()
    const used = this.origins.filter((origin, index): origin is Spot => origin !== null && exports.target_state(index) !== 0)
    const progress = 1 - this.left / RUN_SECONDS
    const options = SPOTS.filter(spot => {
      const distance = Math.hypot(spot.x - eye.x, spot.z - eye.z)
      return distance > 14 && distance < 105 && !used.some(other => Math.hypot(other.x - spot.x, other.y - spot.y, other.z - spot.z) < 4)
    })
    for (let attempt = 0; attempt < 12 && options.length; attempt++) {
      const spot = options.splice(Math.floor(Math.random() * options.length), 1)[0]
      if (!this.ctx.arena.lineOfSight(eye, { x: spot.x, y: spot.y + 1.3, z: spot.z })) continue
      const life = 3.2 - progress * 1.4
      const slide = spot.y === 0 && Math.random() < 0.25 + progress * 0.35 ? 1.5 + Math.random() * 1.5 : 0
      const feet = this.ctx.arena.pose()
      const yaw = Math.atan2(feet.x - spot.x, feet.z - spot.z)
      exports.target_raise(slot, spot.x, spot.y, spot.z, yaw, life, slide)
      this.origins[slot] = spot
      return
    }
  }

  private finish(): void {
    const { ctx } = this
    this.stage = 'over'
    ctx.arena.setWeaponsEnabled(false)
    const previous = personalBest(BOARD)
    const best = saveBest(BOARD, this.score)
    if (this.score > 0) void Scores.submit(BOARD, this.score)
    ctx.banner.message('')
    ctx.results.show({
      title: 'Training Range',
      headline: `${this.score.toLocaleString()} points`,
      lines: [
        { label: 'Targets dropped', value: String(this.kills) },
        { label: 'Headshot drops', value: String(this.heads) },
        { label: 'Targets missed', value: String(this.missed) },
        { label: 'Best streak', value: String(this.bestStreak) },
        { label: 'Accuracy', value: this.fired ? `${Math.round((this.hits / this.fired) * 100)}%` : '–' },
        { label: 'Your best', value: best.toLocaleString() },
      ],
      note: previous !== null && this.score > previous ? 'New personal best! The leaderboard is under the arena.' : 'Scores go to the leaderboard under the arena.',
      again: 'Run it again',
    }, () => this.reset(), () => ctx.openMenu())
  }

  update(dt: number): void {
    const { ctx } = this
    if (this.stage === 'countdown') {
      if (ctx.results.open) return
      this.countdown -= dt
      ctx.banner.show('Training Range', `${RUN_SECONDS} seconds · drop the pop-up targets`)
      ctx.banner.message(this.countdown > 0 ? `Range goes hot in ${Math.ceil(this.countdown)}` : '')
      if (this.countdown <= 0) this.stage = 'live'
      return
    }
    if (this.stage !== 'live') return
    this.left -= dt
    this.nextPop -= dt
    let up = 0
    for (let i = 0; i < TARGETS; i++) {
      const state = ctx.arena.exports.target_state(i)
      if (state === 1 || state === 2) up++
    }
    const progress = 1 - this.left / RUN_SECONDS
    if (this.nextPop <= 0 && up < MAX_UP) {
      this.pop()
      this.nextPop = 0.9 - progress * 0.45
    }
    if (RUN_SECONDS - this.left - this.lastProgress >= 10) {
      this.lastProgress = RUN_SECONDS - this.left
      if (this.score > 0) Scores.progress(BOARD, this.score)
    }
    ctx.banner.show('Training Range', `${this.score.toLocaleString()} points · ${clock(this.left * 1000)} left${this.streak > 1 ? ` · streak ${this.streak}` : ''}`)
    if (this.left <= 0) this.finish()
  }

  team(): 0 | 1 | null {
    return 0
  }

  dispose(): void {
    this.ctx.arena.exports.targets_clear()
    this.ctx.banner.hide()
  }
}
