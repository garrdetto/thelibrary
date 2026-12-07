import { ARENA_MAX_HEALTH, ARENA_MODES, type ArenaMatch, type ArenaModeId } from '../../../../server/arena/protocol.mjs'
import { GRENADE, WEAPON_IDS } from '../../../../server/arena/weapons.mjs'
import { connectArena, serverAddress, type ArenaConnection } from '../net/Connection'
import { RemotePlayers } from '../net/RemotePlayers'
import { EventType, type ArenaEventRecord } from '../wasm/Arena'
import { clock } from '../ui/Banner'
import { DuelTally } from './DuelTally'
import { readShot } from './shared'
import type { ActiveMode, ModeContext } from './types'

const TEAM_NAMES = ['Blue', 'Red'] as const
const DEFAULT_TRACER = 0xffc870

export class OnlineMode implements ActiveMode {
  id: ArenaModeId
  private readonly remotes: RemotePlayers
  private readonly names = new Map<string, string>()
  private readonly grenades = new Map<string, number>()
  private connection: ArenaConnection | null = null
  private match: ArenaMatch | null = null
  private matchClock = 0
  private myTeam: 0 | 1 | null = null
  private code: string | null
  private disposed = false
  private lastPhase = ''
  private goTimer = 0
  private readonly tally = new DuelTally()
  private lastLine = ''

  constructor(private readonly ctx: ModeContext, mode: ArenaModeId, code: string | null) {
    this.id = mode
    this.code = code
    this.remotes = new RemotePlayers(ctx.arena)
    ctx.arena.exports.effects_clear()
    ctx.arena.exports.grenades_clear()
    ctx.arena.setReserve(null)
    this.revive(ctx.arena.spawn(0), ARENA_MAX_HEALTH)
    this.connect()
  }

  private revive(spawn: { x: number; y: number; z: number; yaw: number }, health: number): void {
    const { ctx } = this
    ctx.arena.respawn(spawn, spawn.yaw)
    ctx.arena.setAlive(true)
    ctx.arena.refill()
    ctx.arena.setGrenades(GRENADE.perLife, 0)
    ctx.hud.setHealth(health)
    ctx.hud.setDead(false)
  }

  private nameOf(id: string): string {
    return this.names.get(id) ?? 'a player'
  }

  event(event: ArenaEventRecord): void {
    const { ctx } = this
    const shot = readShot(event)
    if (shot) {
      if (this.match?.phase === 'live') this.tally.shot()
      let hit: string | null = null
      if (shot.actor >= 0 && shot.actor < 1000) {
        const owner = this.remotes.playerOf(shot.actor)
        if (owner && owner.team !== this.myTeam) hit = owner.id
      }
      this.connection?.shoot({ weapon: WEAPON_IDS[shot.weapon] ?? 'battle', origin: shot.origin, direction: shot.direction, end: shot.end, hit, color: shot.color })
      return
    }
    if (event.type === EventType.GrenadeThrow) {
      const f = event.f
      this.connection?.throw({ id: event.a, origin: { x: f[0], y: f[1], z: f[2] }, velocity: { x: f[3], y: f[4], z: f[5] } })
    } else if (event.type === EventType.GrenadeBlast && event.b === 1) {
      const f = event.f
      this.connection?.blast({ id: event.a, position: { x: f[0], y: f[1], z: f[2] } })
    } else if (event.type === EventType.BlastHit) {
      ctx.arena.hurtFlash(0.2)
    }
  }

  private connect(): void {
    const { ctx } = this
    const address = serverAddress(location.search)
    const spec = ARENA_MODES[this.id]
    if (!address) {
      ctx.setStatus('Solo · add a server to play online')
      ctx.banner.show(spec.name, 'Offline')
      ctx.banner.message('Multiplayer is off on this page (?solo=1)')
      return
    }
    const exports = ctx.arena.exports
    this.connection = connectArena(address, { name: ctx.playerName, mode: this.id, code: this.code }, {
      status: text => ctx.setStatus(text),
      welcome: welcome => {
        this.myTeam = welcome.team
        this.code = welcome.room.code
        this.id = welcome.room.mode
        this.revive(welcome.spawn, ARENA_MAX_HEALTH)
        ctx.setStatus(`${ARENA_MODES[welcome.room.mode].name} · ${TEAM_NAMES[welcome.team]} team${welcome.room.code ? ` · Code ${welcome.room.code}` : ''}`)
      },
      match: match => {
        if (this.lastPhase === 'countdown' && match.phase === 'live') this.goTimer = 1
        this.trackDuel(match)
        this.lastPhase = match.phase
        this.match = match
        this.matchClock = match.remainingMs
      },
      full: () => {
        ctx.banner.message('That match is full. Pick another mode or code.')
      },
      offline: () => {
        ctx.banner.message('Multiplayer is offline right now · try the training range or Rolling Siege')
      },
      players: list => {
        for (const other of list) this.names.set(other.id, other.name)
        this.remotes.sync(list)
      },
      self: self => {
        this.names.set(self.id, 'you')
        ctx.hud.setHealth(self.health)
      },
      left: id => this.remotes.remove(id),
      shot: shot => {
        const index = Math.max(0, WEAPON_IDS.indexOf(shot.weapon))
        exports.remote_shot(index, shot.origin.x, shot.origin.y, shot.origin.z, shot.end.x, shot.end.y, shot.end.z, shot.color ?? DEFAULT_TRACER, shot.hit ? 1 : 0)
      },
      thrown: thrown => {
        const id = exports.grenade_remote(thrown.origin.x, thrown.origin.y, thrown.origin.z, thrown.velocity.x, thrown.velocity.y, thrown.velocity.z, thrown.fuse)
        if (id > 0) this.grenades.set(`${thrown.thrower}:${thrown.id}`, id)
      },
      blasted: blasted => {
        const key = `${blasted.thrower}:${blasted.id}`
        const local = this.grenades.get(key)
        this.grenades.delete(key)
        const { x, y, z } = blasted.position
        if (local === undefined || !exports.grenade_detonate(local, x, y, z)) exports.fx_explosion(x, y, z)
      },
      damage: damage => {
        const self = this.connection?.selfId()
        if (damage.target === self) {
          ctx.hud.setHealth(damage.health)
          if (damage.attacker !== self) ctx.arena.hurtFlash(Math.min(0.5, damage.amount / 60))
        } else if (damage.attacker === self) {
          this.tally.hit()
          exports.marks_upgrade(damage.health <= 0 ? 1 : 0, damage.headshot ? 1 : 0)
          ctx.hud.hit(damage.headshot, damage.health <= 0)
        }
      },
      death: death => {
        const self = this.connection?.selfId()
        if (death.by === self && death.id !== self) this.tally.kill()
        if (death.id === self) {
          this.tally.death()
          ctx.arena.setAlive(false)
          ctx.hud.setDead(true, death.by === self ? 'your own grenade' : this.nameOf(death.by))
        } else {
          this.remotes.setAlive(death.id, false)
        }
        const by = death.by === self ? 'You' : this.nameOf(death.by)
        const who = death.id === self ? (death.by === self ? 'yourself' : 'you') : this.nameOf(death.id)
        ctx.hud.announce(`${by} eliminated ${who}`)
      },
      respawn: respawn => {
        if (respawn.id === this.connection?.selfId()) {
          this.revive(respawn, respawn.health)
        } else {
          this.remotes.teleport(respawn.id, respawn)
          this.remotes.setAlive(respawn.id, true)
        }
      },
    })
  }

  private trackDuel(match: ArenaMatch): void {
    if (this.id !== 'duel') return
    if (match.phase === 'live' && this.lastPhase !== 'live') this.tally.start()
    if (match.phase !== 'live' && this.tally.active) {
      this.lastLine = this.tally.summary()
      this.tally.finish(match.winner !== null && match.winner === this.myTeam)
    }
  }

  private describe(): void {
    const { banner } = this.ctx
    const spec = ARENA_MODES[this.id]
    const match = this.match
    const code = this.code ? ` · Code ${this.code}` : ''
    if (!match) {
      banner.show(spec.name, `Connecting${code}`)
      banner.countdown('')
      return
    }
    if (match.phase === 'countdown') {
      const seconds = Math.ceil(this.matchClock / 1000)
      banner.countdown(seconds > 3 ? 'Starting in…' : String(Math.max(1, seconds)))
    } else {
      banner.countdown(match.phase === 'live' && this.goTimer > 0 ? 'Go!' : '')
    }
    if (!spec.scoreLimit) {
      banner.show(spec.name, `${match.players} of ${match.capacity} players${code}`)
      banner.message('')
      return
    }
    const [blue, red] = match.scores
    const mine = this.myTeam
    const score = `Blue ${blue} · Red ${red} · first to ${match.scoreLimit}`
    if (match.phase === 'waiting') {
      const need = match.capacity - match.players
      banner.show(spec.name, `${score}${code}`)
      banner.message(this.code
        ? `Practicing while you wait for ${need} more · code ${this.code}`
        : `Finding ${need === 1 ? (this.id === 'duel' ? 'an opponent' : 'one more player') : `${need} more players`}… warm up while you wait`)
    } else if (match.phase === 'countdown') {
      banner.show(spec.name, `${score}${code}`)
      banner.message('')
    } else if (match.phase === 'live') {
      banner.show(spec.name, `${score} · ${clock(this.matchClock)}${code}`)
      banner.message('')
    } else {
      banner.show(spec.name, `${score}${code}`)
      const why = match.reason === 'left' ? ' · the other side left' : match.reason === 'time' ? ' · time' : ''
      const outcome = match.winner === null ? 'Draw' : mine === match.winner ? 'Victory' : 'Defeat'
      const line = this.id === 'duel' && this.lastLine ? ` · ${this.lastLine}` : ''
      banner.message(`${outcome}${why}${line} · next match in ${Math.max(1, Math.ceil(this.matchClock / 1000))}`)
    }
  }

  update(dt: number): void {
    this.matchClock = Math.max(0, this.matchClock - dt * 1000)
    this.goTimer = Math.max(0, this.goTimer - dt)
    this.remotes.update(dt)
    this.describe()
    const { arena } = this.ctx
    this.connection?.send({ ...arena.pose(), action: arena.action, weapon: arena.weapon })
  }

  team(): 0 | 1 | null {
    return this.myTeam
  }

  async hostCode(): Promise<string | null> {
    return this.code
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.tally.finish(false)
    this.connection?.close()
    this.remotes.clear()
    this.grenades.clear()
    this.ctx.arena.exports.grenades_clear()
    this.ctx.banner.hide()
  }
}
