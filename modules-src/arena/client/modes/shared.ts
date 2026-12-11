import { ARENA_MAX_HEALTH } from '../../../../server/arena/protocol.mjs'
import { EventType, type ArenaEventRecord } from '../wasm/Arena'
import type { ModeContext } from './types'

export interface ShotInfo {
  weapon: number
  actor: number
  part: number
  headshot: boolean
  killed: boolean
  origin: { x: number; y: number; z: number }
  direction: { x: number; y: number; z: number }
  end: { x: number; y: number; z: number }
  color: number
}

export function readShot(event: ArenaEventRecord): ShotInfo | null {
  if (event.type !== EventType.Shot) return null
  const f = event.f
  return {
    weapon: event.a,
    actor: event.b,
    part: event.c & 3,
    headshot: (event.c & 3) === 1,
    killed: (event.c & 4) !== 0,
    origin: { x: f[0], y: f[1], z: f[2] },
    direction: { x: f[3], y: f[4], z: f[5] },
    end: { x: f[6], y: f[7], z: f[8] },
    color: Math.round(f[9]),
  }
}

export function startSolo(ctx: ModeContext, spawn: { x: number; y: number; z: number; yaw: number }, grenades: number, regen: number): void {
  const { arena } = ctx
  arena.exports.effects_clear()
  arena.exports.grenades_clear()
  arena.respawn(spawn, spawn.yaw)
  arena.setGrenades(grenades, regen)
  arena.refill()
  arena.setAlive(true)
  ctx.hud.setHealth(ARENA_MAX_HEALTH)
  ctx.hud.setDead(false)
}
