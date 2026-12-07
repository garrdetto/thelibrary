import { ArenaEngine, EventType } from './wasm/Arena'
import { Input } from './wasm/Input'
import { Sfx } from './audio/Sfx'
import { Hud } from './ui/Hud'
import { Tracker } from './ui/Tracker'
import { Banner } from './ui/Banner'
import { Results } from './ui/Results'
import { Menu, cleanCode, newRoomCode } from './ui/Menu'
import { loadGraphics, loadTracers } from './ui/Settings'
import { OnlineMode } from './modes/OnlineMode'
import { RangeMode } from './modes/RangeMode'
import { HordeMode } from './modes/HordeMode'
import { PracticeMode } from './modes/PracticeMode'
import type { ActiveMode, ModeContext, ModeRequest, PlayModeId } from './modes/types'
import { HubBridge } from '../../../engine/net/HubBridge'
import { Scores } from '../../../engine/net/Scores'
import { ARENA_MAX_HEALTH } from '../../../server/arena/protocol.mjs'

const MODES: readonly PlayModeId[] = ['open', 'duel', 'squads', 'range', 'horde', 'practice']
const MAX_STEP = 0.05

async function libraryName(): Promise<string> {
  const given = new URLSearchParams(location.search).get('name')
  if (given && /^[a-zA-Z0-9_-]{3,20}$/.test(given)) return given
  try {
    const response = await fetch('/api/pool-account', { credentials: 'same-origin' })
    if (!response.ok) return 'Guest'
    const data = (await response.json()) as { username?: string; user?: { username?: string } }
    return data.username ?? data.user?.username ?? 'Guest'
  } catch {
    return 'Guest'
  }
}

function initialRequest(search: string): ModeRequest | null {
  const params = new URLSearchParams(search)
  const code = cleanCode(params.get('room') ?? '')
  const mode = params.get('mode') as PlayModeId | null
  if (code) return { mode: mode === 'squads' ? 'squads' : 'duel', code }
  if (mode && MODES.includes(mode)) return { mode }
  if (params.has('solo')) return { mode: 'practice' }
  return null
}

export async function startArena(stage: HTMLElement): Promise<void> {
  const canvas = document.createElement('canvas')
  canvas.id = 'view'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Vector Arena 3D view')
  stage.prepend(canvas)

  const arena = await ArenaEngine.create(canvas, loadGraphics())
  const loading = arena.loadModels()
  const input = new Input(arena, canvas)
  const sfx = new Sfx()
  arena.setTracers(loadTracers())

  const status = document.getElementById('status')
  const hud = new Hud()
  const banner = new Banner()
  const results = new Results()
  const tracker = new Tracker(document.getElementById('tracker') as HTMLCanvasElement | null)
  hud.setHealth(ARENA_MAX_HEALTH)
  Scores.installGlobal()

  const playerName = await libraryName()
  let current: ActiveMode | null = null
  let lastRequest: ModeRequest = { mode: 'practice' }

  const ctx: ModeContext = {
    arena,
    hud,
    banner,
    results,
    playerName,
    setStatus: text => { if (status) status.textContent = text },
    openMenu: () => menu.show(current !== null),
    restart: () => start(lastRequest),
  }

  const start = (request: ModeRequest) => {
    results.hide()
    current?.dispose()
    arena.exports.marks_clear()
    current = null
    lastRequest = request
    document.body.dataset.mode = request.mode
    ctx.setStatus('')
    switch (request.mode) {
      case 'open':
      case 'duel':
      case 'squads':
        current = new OnlineMode(ctx, request.mode, request.code ?? null)
        break
      case 'range':
        current = new RangeMode(ctx)
        break
      case 'horde':
        current = new HordeMode(ctx)
        break
      default:
        current = new PracticeMode(ctx)
    }
    canvas.focus()
  }

  const relock = () => input.lock()
  const menu = new Menu(request => start(request), scale => arena.exports.set_sensitivity(scale), relock, colors => arena.setTracers(colors))

  const overlays = () => menu.open || results.open
  let wasLocked = false
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas
    const released = wasLocked && !locked
    wasLocked = locked
    if (!released || overlays() || document.body.classList.contains('loading')) return
    menu.show(current !== null)
  })
  canvas.addEventListener('pointerdown', () => sfx.unlock())
  window.addEventListener('keydown', () => sfx.unlock(), { once: true })

  window.addEventListener('keydown', event => {
    if (event.code !== 'KeyM' || event.repeat) return
    const target = event.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
    if (menu.open) return
    menu.show(current !== null)
  })
  document.getElementById('prompt-modes')?.addEventListener('click', () => menu.show(current !== null))

  HubBridge.on('tl-host', () => {
    const online = current instanceof OnlineMode ? current : null
    void (online?.hostCode() ?? Promise.resolve(null)).then(code => {
      if (code) {
        HubBridge.post({ type: 'tl-room', code })
        return
      }
      const fresh = newRoomCode()
      menu.hide()
      start({ mode: online?.id === 'squads' ? 'squads' : 'duel', code: fresh })
      HubBridge.post({ type: 'tl-room', code: fresh })
    })
  })

  const first = initialRequest(location.search)
  if (first) start(first)
  else {
    start({ mode: 'practice' })
    menu.show(false)
  }

  const resize = () => arena.resize()
  new ResizeObserver(resize).observe(canvas)
  window.addEventListener('resize', resize)
  window.addEventListener('pagehide', () => current?.dispose())

  let last = performance.now()
  let reported = 0
  const loop = (now: number) => {
    requestAnimationFrame(loop)
    const dt = Math.min(Math.max(0, (now - last) / 1000), MAX_STEP)
    last = now
    input.setEnabled(!overlays())
    const events = arena.frame(now / 1000, dt)
    for (const event of events) {
      if (event.type === EventType.Sound) sfx.play(event.a, event.b, event.f[0], event.f[1], event.f[2], event.f[3])
      else current?.event(event)
    }
    current?.update(dt)
    const pose = arena.pose()
    const eye = arena.eye()
    sfx.setListener({ x: eye.x, y: eye.y, z: eye.z, yaw: pose.yaw })
    hud.weapon(arena.readout())
    tracker.update(dt, arena.contacts(), pose.x, pose.z, pose.yaw, current?.team() ?? null)
    if (arena.errors.length > reported) {
      for (const error of arena.errors.slice(reported)) console.error(error)
      reported = arena.errors.length
    }
  }

  ;(window as unknown as { __arena?: unknown }).__arena = { arena, get mode() { return current }, start, menu }
  await loading
  document.body.classList.remove('loading')
  requestAnimationFrame(now => {
    last = now
    loop(now)
  })
}
