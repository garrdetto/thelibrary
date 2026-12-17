import { startHomeBuilder } from './client/main'
import { mountPanels } from './client/ui/Panels'

const stage = document.getElementById('stage') as HTMLDivElement
mountPanels()

startHomeBuilder(stage).catch((error: unknown) => {
  console.error(error)
  const box = document.getElementById('error') as HTMLDivElement
  box.querySelector('p')!.textContent = 'This browser could not start the 3D engine. Try the latest Chrome, Edge or Safari, or turn on hardware acceleration.'
  box.hidden = false
  document.body.classList.remove('loading')
})
