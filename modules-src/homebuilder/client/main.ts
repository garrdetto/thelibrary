import { CameraInput } from './input/CameraInput'
import { Engine, canvasPixels } from './wasm/Engine'
import type { Quality } from './wasm/Engine'
import { ErrorCode, FeatureBits } from './wasm/Protocol'
import type { EngineEvent } from './wasm/Protocol'

type HomeBuilderStatus = {
  state: 'loading' | 'ready' | 'failed' | 'lost'
  frames: number
  width: number
  height: number
  cpuMs: number
  draws: number
  triangles: number
  features: string[]
  errors: string[]
  error?: string
}

declare global {
  interface Window {
    __hb?: HomeBuilderStatus & { engine?: Engine }
  }
}

const QUALITY_KEY = 'tl-homebuilder-quality'

function readQuality(): Quality {
  const forced = new URLSearchParams(location.search).get('quality')
  if (forced === 'low' || forced === 'high' || forced === 'ultra') return forced
  try {
    const stored = localStorage.getItem(QUALITY_KEY)
    if (stored === 'low' || stored === 'high' || stored === 'ultra') return stored
  } catch {}
  return 'high'
}

function saveQuality(quality: Quality) {
  try {
    localStorage.setItem(QUALITY_KEY, quality)
  } catch {}
}

function featureNames(bits: number): string[] {
  return Object.entries(FeatureBits).filter(([, bit]) => bits & bit).map(([name]) => name)
}

function showError(title: string, message: string) {
  const box = document.getElementById('error') as HTMLDivElement
  box.querySelector('h2')!.textContent = title
  box.querySelector('p')!.textContent = message
  box.hidden = false
  document.body.classList.remove('loading')
}

function slider(id: string): HTMLInputElement {
  return document.getElementById(id) as HTMLInputElement
}

export async function startHomeBuilder(stage: HTMLDivElement) {
  const status: HomeBuilderStatus = { state: 'loading', frames: 0, width: 0, height: 0, cpuMs: 0, draws: 0, triangles: 0, features: [], errors: [] }
  window.__hb = status
  const fail = (title: string, message: string) => {
    status.state = 'failed'
    status.error = message
    showError(title, message)
  }

  if (!(navigator as Navigator & { gpu?: unknown }).gpu) {
    fail('This module needs WebGPU', 'Open it in a current version of Chrome, Edge or Safari (or Firefox on Windows) with hardware acceleration on.')
    return
  }

  const canvas = stage.querySelector('canvas#view') as HTMLCanvasElement
  const statusLine = document.getElementById('engine-status') as HTMLParagraphElement
  const qualitySelect = document.getElementById('quality') as HTMLSelectElement
  const sunHeight = slider('sun-height')
  const sunTurn = slider('sun-turn')
  const exposure = slider('exposure')

  let quality = readQuality()
  qualitySelect.value = quality

  const engine = await Engine.load()
  window.__hb.engine = engine
  let size = canvasPixels(canvas, quality)
  canvas.width = size.width
  canvas.height = size.height
  if (!engine.start(size.width, size.height)) {
    fail('The 3D engine did not start', 'Reload the page to try again.')
    return
  }
  engine.setQuality(quality)

  const resize = () => {
    const next = canvasPixels(canvas, quality)
    if (next.width === size.width && next.height === size.height) return
    size = next
    canvas.width = size.width
    canvas.height = size.height
    engine.resize(size.width, size.height)
  }
  new ResizeObserver(resize).observe(canvas)

  qualitySelect.addEventListener('change', () => {
    quality = qualitySelect.value as Quality
    saveQuality(quality)
    engine.setQuality(quality)
    resize()
  })

  const sendSun = () => engine.setSun(Number(sunTurn.value), Number(sunHeight.value))
  sunHeight.addEventListener('input', sendSun)
  sunTurn.addEventListener('input', sendSun)
  sendSun()
  const sendExposure = () => engine.setExposure(Number(exposure.value))
  exposure.addEventListener('input', sendExposure)
  sendExposure()

  const cameraInput = new CameraInput(canvas)

  let lastStatusUpdate = 0
  const handle = (event: EngineEvent, now: number) => {
    if (event.type === 'ready') {
      status.state = 'ready'
      status.features = featureNames(event.features)
      document.body.classList.remove('loading')
    } else if (event.type === 'frame') {
      status.frames = event.frame + 1
      status.width = event.width
      status.height = event.height
      status.cpuMs = event.cpuMs
      status.draws = event.draws
      status.triangles = event.triangles
      if (now - lastStatusUpdate > 500) {
        lastStatusUpdate = now
        statusLine.textContent = `WebGPU · ${event.width}×${event.height} · ${event.draws} draws · ${event.cpuMs.toFixed(2)} ms CPU`
      }
    } else if (event.type === 'error') {
      status.errors.push(`${event.code}: ${event.message}`)
      console.warn(`[homebuilder] error ${event.code}: ${event.message}`)
      if (event.code === ErrorCode.NoAdapter || event.code === ErrorCode.NoDevice || event.code === ErrorCode.Surface) {
        fail('WebGPU could not start', 'Your browser has WebGPU but could not open the graphics card. Turn on hardware acceleration or try another browser.')
      }
    } else if (event.type === 'lost') {
      status.state = 'lost'
      showError('The graphics device was reset', 'Reload the page to continue.')
    }
  }

  for (const event of engine.events()) handle(event, performance.now())

  const tick = (now: number) => {
    if (status.state === 'failed' || status.state === 'lost') return
    engine.input(cameraInput.take())
    for (const event of engine.frame(now)) handle(event, now)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
