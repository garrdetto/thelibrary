import { prepareModuleTuning } from '../../engine/tuning/client'
import { Game } from './game/Game'
import { REEL_TUNING, SWAY_TUNING } from './systems/SkillCheckManager'
import { ATV_TUNING, BOAT_TUNING } from './systems/VehicleController'
import { DEFAULT_GRAPHICS } from './ui/PauseMenu'

declare global {
  interface Window {
    __rackreel?: Game
  }
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('scene') as HTMLCanvasElement | null
  if (!canvas) throw new Error('Missing #scene')
  const tuning = await prepareModuleTuning('rackreel', { atv: ATV_TUNING, boat: BOAT_TUNING, reel: REEL_TUNING, sway: SWAY_TUNING, graphics: DEFAULT_GRAPHICS })
  if (!tuning.open) {
    document.getElementById('loading')?.remove()
    return
  }
  const game = new Game(canvas)
  window.__rackreel = game
  await game.start()
}

boot().catch((error: unknown) => {
  const status = document.getElementById('load-text')
  if (status) status.textContent = 'This learning module could not start on this device. It needs WebGPU or WebGL2.'
  console.error(error)
})
