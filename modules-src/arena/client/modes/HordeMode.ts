import { ARENA_MAX_HEALTH } from '../../../../server/arena/protocol.mjs'
import { HORDE, raiderSpeed, spawnRate } from '../../../../server/arena/horde.mjs'
import { WEAPONS, WEAPON_IDS } from '../../../../server/arena/weapons.mjs'
import { Scores } from '../../../../engine/net/Scores'
import { EventType, type ArenaEventRecord } from '../wasm/Arena'
import { clock } from '../ui/Banner'
import { loadBest, personalBest, saveBest } from './bests'
import { readShot, startSolo } from './shared'
import type { ActiveMode, ModeContext } from './types'

const BOARD = 'arena-horde'
const SPAWNS: { x: number; z: number }[] = []
for (const sz of [1, -1]) {
  for (const x of [-30, -22, 22, 30]) SPAWNS.push({ x, z: sz * 57 })
  for (const sx of [1, -1]) {
    SPAWNS.push({ x: sx * 33.5, z: sz * 40 })
    SPAWNS.push({ x: sx * 33.5, z: sz * 20 })
    SPAWNS.push({ x: sx * 26, z: sz * 31 })
  }
}
for (const sx of [1, -1]) SPAWNS.push({ x: sx * 33.5, z: 0 })

const MAGAZINES = WEAPON_IDS.reduce((sum, id) => sum + WEAPONS[id].magazine, 0)

type Stage = 'countdown' | 'live' | 'over'

export class HordeMode implements ActiveMode {
  readonly id = 'horde' as const
  private stage: Stage = 'countdown'
  private countdown = 3
  private elapsed = 0
  private spawnCredit = 0
  private health = ARENA_MAX_HEALTH
  private kills = 0
  private headshots = 0
  private fired = 0
  private hits = 0
  private lastProgress = 0

  constructor(private readonly ctx: ModeContext) {
    ctx.arena.exports.raider_tuning(HORDE.raiderHealth, HORDE.batDamage, HORDE.reach, HORDE.windup, HORDE.swing, HORDE.recover)
    loadBest(BOARD)
    this.reset()
  }

  private reset(): void {
    const { ctx } = this
    ctx.arena.exports.raiders_clear()
    this.stage = 'countdown'
    this.countdown = 3
    this.elapsed = 0
    this.spawnCredit = 0
    this.health = ARENA_MAX_HEALTH
    this.kills = 0
    this.headshots = 0
    this.fired = 0
    this.hits = 0
    this.lastProgress = 0
    ctx.arena.setReserve(HORDE.ammo - MAGAZINES)
    const start = ctx.arena.spawn(0)
    startSolo(ctx, { x: 0, y: start.y, z: -42, yaw: 0 }, HORDE.grenades, 0)
    ctx.arena.select('battle', true)
  }

  event(event: ArenaEventRecord): void {
    const shot = readShot(event)
    if (shot) {
      this.fired++
      if (shot.actor >= 0) this.ctx.hud.hit(shot.headshot, shot.killed)
      return
    }
    switch (event.type) {
      case EventType.LocalHit:
        this.hits++
        break
      case EventType.RaiderKilled:
        this.kills++
        if (event.a === 1) this.headshots++
        break
      case EventType.PlayerHurt:
      case EventType.BlastHit:
        this.hurt(event.a)
        break
    }
  }

  private hurt(damage: number): void {
    if (this.stage !== 'live') return
    this.health = Math.max(0, this.health - damage)
    this.ctx.hud.setHealth(this.health)
    this.ctx.arena.hurtFlash(0.35)
    if (this.health <= 0) this.finish()
  }

  private finish(): void {
    const { ctx } = this
    this.stage = 'over'
    ctx.arena.setAlive(false)
    const ms = Math.round(this.elapsed * 1000)
    const previous = personalBest(BOARD)
    const best = saveBest(BOARD, ms)
    void Scores.submit(BOARD, ms)
    ctx.banner.message('')
    const used = HORDE.ammo - ctx.arena.totalAmmo()
    ctx.results.show({
      title: 'Rolling Siege',
      headline: `You held out ${clock(ms, true)}`,
      lines: [
        { label: 'Raiders melted', value: String(this.kills) },
        { label: 'Head shots that melted', value: String(this.headshots) },
        { label: 'Rounds used', value: `${used.toLocaleString()} of ${HORDE.ammo.toLocaleString()}` },
        { label: 'Accuracy', value: this.fired ? `${Math.round((this.hits / this.fired) * 100)}%` : '–' },
        { label: 'Your best', value: clock(best, true) },
      ],
      note: previous !== null && ms > previous ? 'New personal best!' : ms >= HORDE.breakSeconds * 1000 ? 'Past two minutes. That should not be possible.' : 'Nobody lasts past two minutes. Get as close as you can.',
      again: 'Roll again',
    }, () => this.reset(), () => ctx.openMenu())
  }

  private spawnOne(): void {
    const feet = this.ctx.arena.pose()
    const far = SPAWNS.filter(point => Math.hypot(point.x - feet.x, point.z - feet.z) >= HORDE.minSpawnDistance)
    const list = far.length ? far : SPAWNS
    const base = list[Math.floor(Math.random() * list.length)]
    this.ctx.arena.exports.raider_spawn(base.x + (Math.random() - 0.5) * 3, 0.1, base.z + (Math.random() - 0.5) * 3, 0.9 + Math.random() * 0.2)
  }

  update(dt: number): void {
    const { ctx } = this
    const exports = ctx.arena.exports
    if (this.stage === 'countdown') {
      exports.raiders_configure(raiderSpeed(0), 0, 0)
      if (ctx.results.open) return
      this.countdown -= dt
      ctx.banner.show('Rolling Siege', 'Two body bursts or one head burst melts a raider')
      ctx.banner.message(this.countdown > 0 ? `Raiders roll in ${Math.ceil(this.countdown)}` : '')
      if (this.countdown <= 0) this.stage = 'live'
      return
    }
    if (this.stage === 'live') {
      this.elapsed += dt
      this.spawnCredit += spawnRate(this.elapsed) * dt
      while (this.spawnCredit >= 1 && exports.raiders_alive() < HORDE.maxAlive) {
        this.spawnCredit -= 1
        this.spawnOne()
      }
      this.spawnCredit = Math.min(this.spawnCredit, 4)
      if (this.elapsed - this.lastProgress >= 5) {
        this.lastProgress = this.elapsed
        Scores.progress(BOARD, Math.round(this.elapsed * 1000))
      }
      ctx.banner.show('Rolling Siege', `${clock(this.elapsed * 1000, true)} · ${this.kills} melted · ${exports.raiders_alive()} rolling`)
      ctx.banner.message(ctx.arena.totalAmmo() <= 0 ? 'Out of rounds' : '')
    }
    exports.raiders_configure(raiderSpeed(this.elapsed), this.stage === 'live' ? 1 : 0, this.stage === 'live' ? 1 : 0)
  }

  team(): 0 | 1 | null {
    return 0
  }

  dispose(): void {
    this.ctx.arena.exports.raiders_clear()
    this.ctx.arena.exports.raiders_configure(0, 0, 0)
    this.ctx.arena.setReserve(null)
    this.ctx.banner.hide()
  }
}
