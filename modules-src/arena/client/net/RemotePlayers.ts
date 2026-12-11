import type { ArenaPlayer } from '../../../../server/arena/protocol.mjs'
import { WEAPON_IDS } from '../../../../server/arena/weapons.mjs'
import { ACTIONS, type ArenaEngine } from '../wasm/Arena'

interface Remote {
  soldier: number
  team: 0 | 1
  x: number
  y: number
  z: number
  targetX: number
  targetY: number
  targetZ: number
  yaw: number
  targetYaw: number
  pitch: number
  action: number
  weapon: number
  alive: boolean
}

export class RemotePlayers {
  private readonly remotes = new Map<string, Remote>()
  private readonly bySoldier = new Map<number, string>()

  constructor(private readonly engine: ArenaEngine) {}

  sync(list: ArenaPlayer[]): void {
    const seen = new Set<string>()
    for (const player of list) {
      seen.add(player.id)
      let remote = this.remotes.get(player.id)
      if (!remote || remote.team !== player.team) {
        if (remote) this.remove(player.id)
        const soldier = this.engine.exports.soldier_create(player.team)
        if (soldier < 0) continue
        remote = { soldier, team: player.team, x: player.x, y: player.y, z: player.z, targetX: player.x, targetY: player.y, targetZ: player.z, yaw: player.yaw, targetYaw: player.yaw, pitch: 0, action: 0, weapon: 1, alive: true }
        this.remotes.set(player.id, remote)
        this.bySoldier.set(soldier, player.id)
        this.engine.exports.soldier_teleport(soldier, player.x, player.y, player.z)
      }
      remote.targetX = player.x
      remote.targetY = player.y
      remote.targetZ = player.z
      remote.targetYaw = player.yaw
      remote.pitch = player.pitch ?? 0
      remote.action = Math.max(0, ACTIONS.indexOf(player.action))
      remote.weapon = Math.max(0, WEAPON_IDS.indexOf(player.weapon))
      this.setAlive(player.id, player.alive)
    }
    for (const id of [...this.remotes.keys()]) if (!seen.has(id)) this.remove(id)
  }

  setAlive(id: string, alive: boolean): void {
    const remote = this.remotes.get(id)
    if (!remote || remote.alive === alive) return
    remote.alive = alive
    this.engine.exports.soldier_alive(remote.soldier, alive ? 1 : 0)
  }

  teleport(id: string, position: { x: number; y: number; z: number }): void {
    const remote = this.remotes.get(id)
    if (!remote) return
    remote.x = remote.targetX = position.x
    remote.y = remote.targetY = position.y
    remote.z = remote.targetZ = position.z
    this.engine.exports.soldier_teleport(remote.soldier, position.x, position.y, position.z)
  }

  remove(id: string): void {
    const remote = this.remotes.get(id)
    if (!remote) return
    this.engine.exports.soldier_remove(remote.soldier)
    this.bySoldier.delete(remote.soldier)
    this.remotes.delete(id)
  }

  clear(): void {
    for (const id of [...this.remotes.keys()]) this.remove(id)
    this.engine.exports.soldiers_clear()
  }

  playerOf(soldier: number): { id: string; team: 0 | 1 } | null {
    const id = this.bySoldier.get(soldier)
    const remote = id ? this.remotes.get(id) : undefined
    return id && remote ? { id, team: remote.team } : null
  }

  update(dt: number): void {
    const blend = Math.min(1, dt * 12)
    for (const remote of this.remotes.values()) {
      remote.x += (remote.targetX - remote.x) * blend
      remote.y += (remote.targetY - remote.y) * blend
      remote.z += (remote.targetZ - remote.z) * blend
      const turn = Math.atan2(Math.sin(remote.targetYaw - remote.yaw), Math.cos(remote.targetYaw - remote.yaw))
      remote.yaw += turn * blend
      this.engine.exports.soldier_pose(remote.soldier, remote.x, remote.y, remote.z, remote.yaw, remote.pitch, remote.action, remote.weapon)
    }
  }
}
