import type { ArenaEngine, ArenaEventRecord } from '../wasm/Arena'
import type { Hud } from '../ui/Hud'
import type { Banner } from '../ui/Banner'
import type { Results } from '../ui/Results'

export type PlayModeId = 'open' | 'duel' | 'squads' | 'range' | 'horde' | 'practice'

export interface ModeRequest {
  mode: PlayModeId
  code?: string | null
}

export interface ModeContext {
  arena: ArenaEngine
  hud: Hud
  banner: Banner
  results: Results
  playerName: string
  setStatus(text: string): void
  openMenu(): void
  restart(): void
}

export interface ActiveMode {
  readonly id: PlayModeId
  update(dt: number): void
  event(event: ArenaEventRecord): void
  team(): 0 | 1 | null
  hostCode?(): Promise<string | null>
  dispose(): void
}
