import type { ArenaEventRecord } from '../wasm/Arena'
import { readShot, startSolo } from './shared'
import type { ActiveMode, ModeContext } from './types'

const PRACTICE_GRENADES = 4
const PRACTICE_REGEN = 6

export class PracticeMode implements ActiveMode {
  readonly id = 'practice' as const

  constructor(private readonly ctx: ModeContext) {
    ctx.arena.setReserve(null)
    startSolo(ctx, ctx.arena.spawn(0), PRACTICE_GRENADES, PRACTICE_REGEN)
    ctx.setStatus('Free practice · solo')
  }

  update(): void {
    this.ctx.banner.show('Free Practice', 'Roam the arena · G throws a grenade · M opens the modes')
  }

  event(event: ArenaEventRecord): void {
    const shot = readShot(event)
    if (shot && shot.actor >= 0) this.ctx.hud.hit(shot.headshot, shot.killed)
  }

  team(): 0 | 1 | null {
    return null
  }

  dispose(): void {
    this.ctx.banner.hide()
  }
}
