import { startHomeBuilder } from './client/main'

const stage = document.getElementById('stage') as HTMLDivElement

startHomeBuilder(stage).catch((error: unknown) => {
  console.error(error)
  const box = document.getElementById('error') as HTMLDivElement
  box.querySelector('p')!.textContent = 'This browser could not start the 3D engine. Try the latest Chrome, Edge or Safari, or turn on hardware acceleration.'
  box.hidden = false
  document.body.classList.remove('loading')
})
