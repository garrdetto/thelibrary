import { CAPTURE_HEIGHT, CAPTURE_WIDTH, captureFileName, download, encodePng, packRows } from './capture/Capture'
import { AssetLoader, DEFAULT_SKY, skyChoices } from './assets/AssetLoader'
import type { SkyKey } from './assets/AssetLoader'
import { BuildEditor } from './editor/BuildEditor'
import { CameraInput } from './input/CameraInput'
import {
  accountState,
  clearRecovery,
  deleteProject,
  exportText,
  importText,
  listProjects,
  openProject,
  readRecovery,
  SaveError,
  saveProject,
  writeRecovery,
} from './save/ProjectStore'
import type { AccountState } from './save/ProjectStore'
import { WalkMode } from './walk/WalkMode'
import { Engine, canvasPixels } from './wasm/Engine'
import type { Quality, RoomLabel } from './wasm/Engine'
import { ErrorCode, FeatureBits } from './wasm/Protocol'
import type { EngineEvent, PickHit } from './wasm/Protocol'
import { MAX_PROJECT_BYTES, PROJECT_ENVELOPE_BYTES, parseProjectFile } from '../shared/project'
import type { ProjectDocument } from '../shared/project'

type CaptureStatus = { state: 'idle' | 'rendering' | 'encoding' | 'done' | 'failed'; width: number; height: number; bytes: number; verified: boolean; ms: number; message: string }

type HomeBuilderHooks = { engine?: Engine; editor?: BuildEditor; walk?: WalkMode; assets?: AssetLoader; serialize?: () => string; startCapture?: () => void }

type HomeBuilderStatus = {
  state: 'loading' | 'ready' | 'failed' | 'lost'
  frames: number
  width: number
  height: number
  cpuMs: number
  draws: number
  triangles: number
  features: string[]
  maxTextureDimension2D: number
  errors: string[]
  error?: string
  revision: number
  objectCount: number
  selected: number
  canUndo: boolean
  canRedo: boolean
  projectId: string | null
  saved: boolean
  account: AccountState
  capture: CaptureStatus
  lastPick: PickHit | null
  restarts: number
  level: number
  view: string
  tool: string
  rooms: RoomLabel[]
}

declare global {
  interface Window {
    __hb?: HomeBuilderStatus & HomeBuilderHooks
  }
}

const QUALITY_KEY = 'tl-homebuilder-quality'
const SKY_KEY = 'tl-homebuilder-sky'
const RECOVERY_DELAY_MS = 1200

function readQuality(): Quality {
  const forced = new URLSearchParams(location.search).get('quality')
  if (forced === 'low' || forced === 'high' || forced === 'ultra') return forced
  try {
    const stored = localStorage.getItem(QUALITY_KEY)
    if (stored === 'low' || stored === 'high' || stored === 'ultra') return stored
  } catch {}
  // Repo rule: 3D modules start on their lowest setting; the Graphics menu raises it per browser.
  return 'low'
}

function readSky(): SkyKey {
  const valid = (value: string | null): value is SkyKey => skyChoices.some((choice) => choice.key === value)
  const forced = new URLSearchParams(location.search).get('sky')
  if (valid(forced)) return forced
  try {
    const stored = localStorage.getItem(SKY_KEY)
    if (valid(stored)) return stored
  } catch {}
  return DEFAULT_SKY
}

function saveSky(sky: SkyKey) {
  try {
    localStorage.setItem(SKY_KEY, sky)
  } catch {}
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

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export async function startHomeBuilder(stage: HTMLDivElement) {
  const status: HomeBuilderStatus = {
    state: 'loading', frames: 0, width: 0, height: 0, cpuMs: 0, draws: 0, triangles: 0, features: [], maxTextureDimension2D: 0, errors: [],
    revision: 0, objectCount: 0, selected: 0, canUndo: false, canRedo: false, projectId: null, saved: true,
    account: { reachable: false, signedIn: false, allowed: false, accountKey: '' },
    capture: { state: 'idle', width: 0, height: 0, bytes: 0, verified: false, ms: 0, message: '' }, lastPick: null, restarts: 0,
    level: 0, view: 'Cutaway', tool: 'select', rooms: [],
  }
  const hooks: HomeBuilderStatus & HomeBuilderHooks = status
  window.__hb = hooks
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
  const statusLine = byId<HTMLParagraphElement>('engine-status')
  const saveStatus = byId<HTMLSpanElement>('save-status')
  const announcer = byId<HTMLParagraphElement>('announcer')
  const nameInput = byId<HTMLInputElement>('project-name')
  const qualitySelect = byId<HTMLSelectElement>('quality')
  const labSelect = byId<HTMLSelectElement>('lab')
  const skySelect = byId<HTMLSelectElement>('sky')
  const sunHeight = byId<HTMLInputElement>('sun-height')
  const sunTurn = byId<HTMLInputElement>('sun-turn')
  const exposure = byId<HTMLInputElement>('exposure')
  const captureButton = byId<HTMLButtonElement>('btn-capture')

  const announce = (text: string) => {
    announcer.textContent = ''
    requestAnimationFrame(() => (announcer.textContent = text))
  }
  const setSaveStatus = (text: string, tone: '' | 'good' | 'bad' = '') => {
    saveStatus.textContent = text
    saveStatus.className = tone
  }

  let quality = readQuality()
  qualitySelect.value = quality

  const engine = await Engine.load()
  hooks.engine = engine
  let size = canvasPixels(canvas, quality)
  canvas.width = size.width
  canvas.height = size.height
  if (!engine.start(size.width, size.height)) {
    fail('The 3D engine did not start', 'Reload the page to try again.')
    return
  }
  engine.setQuality(quality)

  const assets = new AssetLoader(engine, quality)
  hooks.assets = assets
  for (const choice of skyChoices) skySelect.add(new Option(choice.label, choice.key))
  skySelect.value = readSky()
  assets.setSky(skySelect.value as SkyKey)

  const editor = new BuildEditor(engine, canvas, {
    announce,
    leaveView: () => {
      byId('library').querySelector<HTMLButtonElement>('[role=tab][aria-selected=true]')?.focus()
      announce('Left the 3D view.')
    },
  })
  hooks.editor = editor
  const walk = new WalkMode(engine, {
    announce,
    prepare: () => {
      editor.settle()
      editor.select(0)
    },
    changed: () => {},
  })
  hooks.walk = walk

  let savedRevision = 0
  let recoveryTimer = 0
  let savingNow = false
  // Bumped whenever the whole document is replaced (open, import, recover, new) so a save that finishes later
  // cannot attach its project id or saved state to a different document.
  let documentGeneration = 0
  // Whose recovery draft this page reads and writes; unknown until the account check answers, and nothing is
  // offered or written before then.
  let recoveryOwner: string | null = null

  // True while the recovery banner offers a draft: until the user recovers or discards it, nothing may
  // overwrite or clear that draft.
  let recoveryPending = false

  const writeDraft = () => {
    if (status.saved || status.state === 'failed' || recoveryOwner === null || recoveryPending) return
    try {
      writeRecovery(recoveryOwner, { savedAt: Date.now(), projectId: status.projectId, document: currentDocument() })
    } catch {}
  }

  const currentDocument = (): ProjectDocument => {
    editor.settle()
    const parsed = parseProjectFile(engine.serialize())
    if (!parsed.ok) throw new Error(parsed.message)
    return parsed.document
  }
  hooks.serialize = () => engine.serialize()

  const markSaved = () => {
    savedRevision = status.revision
    status.saved = true
    if (recoveryOwner !== null && !recoveryPending) clearRecovery(recoveryOwner)
  }

  const scheduleRecovery = () => {
    window.clearTimeout(recoveryTimer)
    // The draft waits for an edit in progress to end rather than cutting it short.
    recoveryTimer = window.setTimeout(() => (editor.editing ? scheduleRecovery() : writeDraft()), RECOVERY_DELAY_MS)
  }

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
    assets.setQuality(quality)
    resize()
  })
  skySelect.addEventListener('change', () => {
    const sky = skySelect.value as SkyKey
    saveSky(sky)
    assets.setSky(sky)
  })
  labSelect.addEventListener('change', () => engine.showLab(labSelect.value === 'on'))

  const sendSun = () => engine.setSun(Number(sunTurn.value), Number(sunHeight.value))
  sunHeight.addEventListener('input', sendSun)
  sunTurn.addEventListener('input', sendSun)
  sendSun()
  let skyExposureEv = 0
  assets.onSkyChange = (active, elevation, exposureEv) => {
    sunHeight.disabled = active
    sunHeight.title = active ? 'The photographed sky sets the sun height. Choose “Simple” sky to change it.' : ''
    if (active && elevation !== null) sunHeight.value = String(Math.round(elevation * 2) / 2)
    skyExposureEv = exposureEv
    sendSun()
    sendExposure()
  }
  const sendExposure = () => engine.setExposure(Number(exposure.value) + skyExposureEv)
  exposure.addEventListener('input', sendExposure)
  sendExposure()

  const cameraInput = new CameraInput(canvas)

  const applyName = (name: string) => {
    nameInput.value = name
  }

  const loadDocument = (document: ProjectDocument, projectId: string | null, savedState: boolean) => {
    editor.settle()
    const result = engine.load(JSON.stringify(document))
    if (!result.ok) {
      setSaveStatus(result.message || 'That project could not be opened.', 'bad')
      return false
    }
    documentGeneration++
    status.projectId = projectId
    applyName(document.name)
    if (savedState) markSaved()
    else status.saved = false
    if (result.message) announce(result.message)
    return true
  }

  nameInput.addEventListener('change', () => {
    const name = nameInput.value.trim().slice(0, 80) || 'Untitled project'
    nameInput.value = name
    engine.setName(name)
  })

  const exportProject = () => {
    try {
      const document = currentDocument()
      download(new Blob([exportText(document)], { type: 'application/json' }), `${(document.name || 'home-builder').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.homebuilder.json`)
      setSaveStatus('Exported to a file', 'good')
    } catch (error) {
      setSaveStatus(error instanceof Error ? error.message : 'Export failed.', 'bad')
    }
  }

  const save = async () => {
    if (savingNow) return
    if (!status.account.reachable) {
      setSaveStatus('Account saving is not available here. Use Export.', 'bad')
      return
    }
    if (!status.account.signedIn) {
      setSaveStatus('Sign in on the library to save to your account. Export works without signing in.', 'bad')
      return
    }
    if (!status.account.allowed) {
      setSaveStatus('Home Builder saving is not open to your account yet. Use Export.', 'bad')
      return
    }
    savingNow = true
    setSaveStatus('Saving…')
    const generation = documentGeneration
    try {
      const revision = status.revision
      const document = currentDocument()
      const result = await saveProject(status.projectId, status.account.accountKey, document)
      if (generation !== documentGeneration) {
        // Another document was opened while this one was saving; the save went to its own project.
        setSaveStatus(`Saved “${document.name}” (the project you had open before)`, 'good')
        return
      }
      status.projectId = result.id
      if (status.revision === revision) markSaved()
      setSaveStatus(status.saved ? `Saved ${new Date(result.updatedAt).toLocaleTimeString()}` : 'Saved — newer changes not saved yet', 'good')
    } catch (error) {
      if (accountChanged(error)) {
        // Fall through to show the server's message.
      } else if (error instanceof SaveError && error.status === 404 && status.projectId && generation === documentGeneration) {
        status.projectId = null
        setSaveStatus('That project is no longer in your account. Save again to keep this as a new project.', 'bad')
        return
      }
      setSaveStatus(error instanceof Error ? error.message : 'Save failed.', 'bad')
    } finally {
      savingNow = false
    }
  }

  /**
   * A 409 means the session now belongs to another account (signed in elsewhere in this browser). Stop every
   * account action and recovery writes on this page until it reloads under the new account.
   */
  const accountChanged = (error: unknown) => {
    if (!(error instanceof SaveError) || error.status !== 409) return false
    status.account = { ...status.account, allowed: false }
    recoveryOwner = null
    return true
  }

  const dialog = byId<HTMLDialogElement>('projects-dialog')
  let openToken = 0
  dialog.addEventListener('close', () => { openToken++ })
  const projectList = byId<HTMLUListElement>('project-list')
  const projectsEmpty = byId<HTMLParagraphElement>('projects-empty')
  const renderProjects = async () => {
    projectList.replaceChildren()
    projectsEmpty.textContent = 'Loading…'
    projectsEmpty.hidden = false
    try {
      const projects = await listProjects(status.account.accountKey)
      projectsEmpty.textContent = projects.length ? '' : 'No saved projects yet.'
      projectsEmpty.hidden = projects.length > 0
      for (const project of projects) {
        const item = document.createElement('li')
        const open = document.createElement('button')
        open.type = 'button'
        open.className = 'open'
        open.textContent = project.name
        const meta = document.createElement('span')
        meta.className = 'meta'
        meta.textContent = `${project.objectCount} objects · saved ${new Date(project.updatedAt).toLocaleString()}`
        open.append(meta)
        open.addEventListener('click', async () => {
          if (!status.saved && !confirm(`Open “${project.name}”? Unsaved changes to this project will be lost.`)) return
          // Apply the response only if nothing changed while it loaded: the dialog still open for this request,
          // the same document, no new edits.
          const token = ++openToken
          const generation = documentGeneration
          const revision = status.revision
          projectsEmpty.hidden = false
          projectsEmpty.textContent = `Opening “${project.name}”…`
          try {
            const loaded = await openProject(project.id, status.account.accountKey)
            if (token !== openToken || generation !== documentGeneration || revision !== status.revision || !dialog.open) return
            const parsed = parseProjectFile(JSON.stringify(loaded.document))
            if (!parsed.ok) throw new Error(parsed.message)
            if (loadDocument(parsed.document, loaded.id, true)) {
              setSaveStatus(`Opened “${parsed.document.name}”`, 'good')
              dialog.close()
            }
          } catch (error) {
            // An account change matters even if this request is stale.
            accountChanged(error)
            if (token !== openToken) return
            projectsEmpty.hidden = false
            projectsEmpty.textContent = error instanceof Error ? error.message : 'That project could not be opened.'
          }
        })
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.textContent = 'Delete'
        remove.setAttribute('aria-label', `Delete ${project.name}`)
        remove.addEventListener('click', async () => {
          if (!confirm(`Delete “${project.name}” from your account? This cannot be undone.`)) return
          try {
            await deleteProject(project.id, status.account.accountKey)
          } catch (error) {
            accountChanged(error)
            projectsEmpty.hidden = false
            projectsEmpty.textContent = error instanceof Error ? error.message : 'That project could not be deleted.'
            return
          }
          if (status.projectId === project.id) status.projectId = null
          void renderProjects()
        })
        item.append(open, remove)
        projectList.append(item)
      }
    } catch (error) {
      accountChanged(error)
      projectsEmpty.textContent = error instanceof Error ? error.message : 'Your projects could not be listed.'
    }
  }

  byId<HTMLButtonElement>('btn-save').addEventListener('click', () => void save())
  byId<HTMLButtonElement>('btn-export').addEventListener('click', exportProject)
  byId<HTMLButtonElement>('btn-lost-export').addEventListener('click', exportProject)
  byId<HTMLButtonElement>('btn-open').addEventListener('click', () => {
    if (!status.account.reachable || !status.account.signedIn || !status.account.allowed) {
      setSaveStatus(status.account.signedIn ? 'Home Builder saving is not open to your account yet.' : 'Sign in on the library to open saved projects. Import opens a file.', 'bad')
      return
    }
    dialog.showModal()
    void renderProjects()
  })
  byId<HTMLButtonElement>('btn-new').addEventListener('click', () => {
    if (!status.saved && !confirm('Start a new project? Unsaved changes to this one will be lost.')) return
    editor.settle()
    engine.newDocument(30, 24)
    documentGeneration++
    status.projectId = null
    applyName('Untitled project')
    markSaved()
    setSaveStatus('New project — not saved yet')
  })
  const importFile = byId<HTMLInputElement>('import-file')
  byId<HTMLButtonElement>('btn-import').addEventListener('click', () => importFile.click())
  importFile.addEventListener('change', async () => {
    const file = importFile.files?.[0]
    importFile.value = ''
    if (!file) return
    if (file.size > MAX_PROJECT_BYTES + PROJECT_ENVELOPE_BYTES) {
      setSaveStatus('That file is too large to be a Home Builder project.', 'bad')
      return
    }
    const parsed = importText(await file.text())
    if (!parsed.ok) {
      setSaveStatus(parsed.message, 'bad')
      return
    }
    if (!status.saved && !confirm(`Import “${parsed.document.name}”? Unsaved changes to this project will be lost.`)) return
    if (loadDocument(parsed.document, null, false)) setSaveStatus(`Imported “${parsed.document.name}” — not saved to your account yet`, 'good')
  })
  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      void save()
    }
  })
  window.addEventListener('pagehide', writeDraft)

  const offerRecovery = (owner: string) => {
    const recovery = readRecovery(owner)
    if (!recovery) return
    const banner = byId<HTMLElement>('recovery')
    byId<HTMLSpanElement>('recovery-text').textContent = `Unsaved work on “${recovery.document.name}” from ${new Date(recovery.savedAt).toLocaleString()} was found.`
    banner.hidden = false
    recoveryPending = true
    const settle = () => {
      recoveryPending = false
      banner.hidden = true
      if (!status.saved) scheduleRecovery()
    }
    byId<HTMLButtonElement>('btn-recover').addEventListener('click', () => {
      if (!status.saved && !confirm(`Recover “${recovery.document.name}”? It replaces the unsaved changes you have open now.`)) return
      if (loadDocument(recovery.document, recovery.projectId, false)) setSaveStatus('Recovered — not saved yet')
      settle()
    })
    byId<HTMLButtonElement>('btn-discard').addEventListener('click', () => {
      clearRecovery(owner)
      settle()
    })
  }

  void accountState().then((account) => {
    status.account = account
    recoveryOwner = account.accountKey
    offerRecovery(account.accountKey)
    if (!status.saved) scheduleRecovery()
    if (!account.reachable) setSaveStatus('Account saving unavailable here — use Export')
    else if (!account.signedIn) setSaveStatus('Sign in to save · Export works now')
  })

  let captureStarted = 0
  const startCapture = () => {
    if (status.capture.state === 'rendering' || status.capture.state === 'encoding') return
    if (status.maxTextureDimension2D && status.maxTextureDimension2D < CAPTURE_WIDTH) {
      status.capture = { ...status.capture, state: 'failed', message: 'This graphics card cannot render a 3840 × 2160 image.' }
      setSaveStatus(status.capture.message, 'bad')
      return
    }
    captureStarted = performance.now()
    status.capture = { state: 'rendering', width: 0, height: 0, bytes: 0, verified: false, ms: 0, message: '' }
    captureButton.disabled = true
    setSaveStatus('Rendering 3840 × 2160…')
    engine.requestCapture(CAPTURE_WIDTH, CAPTURE_HEIGHT)
  }
  captureButton.addEventListener('click', startCapture)
  byId<HTMLButtonElement>('walk-capture').addEventListener('click', startCapture)
  hooks.startCapture = startCapture

  const finishCapture = async (event: Extract<EngineEvent, { type: 'capture' }>) => {
    if (!event.ok) {
      status.capture = { ...status.capture, state: 'failed', message: event.message }
      captureButton.disabled = false
      setSaveStatus(event.message || 'The capture failed.', 'bad')
      return
    }
    status.capture.state = 'encoding'
    setSaveStatus('Encoding PNG…')
    try {
      const raw = engine.copyPixels(event.pixels, event.bytesPerRow * event.height)
      engine.releaseCapture()
      const pixels = packRows(raw, event.width, event.height, event.bytesPerRow, event.bgra)
      const image = await encodePng(pixels, event.width, event.height)
      status.capture = { state: 'done', width: image.width, height: image.height, bytes: image.bytes, verified: image.verified, ms: Math.round(performance.now() - captureStarted), message: '' }
      if (!image.verified) throw new Error('The PNG did not come out at 3840 × 2160.')
      download(image.blob, captureFileName(nameInput.value, image.width, image.height))
      setSaveStatus(`Captured ${image.width} × ${image.height} PNG (${(image.bytes / 1048576).toFixed(1)} MB)`, 'good')
      announce('4K capture downloaded.')
    } catch (error) {
      engine.releaseCapture()
      status.capture = { ...status.capture, state: 'failed', message: error instanceof Error ? error.message : 'The capture failed.' }
      setSaveStatus(status.capture.message, 'bad')
    } finally {
      captureButton.disabled = false
    }
  }

  const lostCard = byId<HTMLDivElement>('lost')
  byId<HTMLButtonElement>('btn-restart').addEventListener('click', () => {
    if (!engine.restart()) return
    status.restarts++
    status.state = 'loading'
    lostCard.hidden = true
    engine.setQuality(quality)
    sendSun()
    sendExposure()
    requestAnimationFrame(tick)
  })

  let lastStatusUpdate = 0
  const handle = (event: EngineEvent) => {
    const now = performance.now()
    if (event.type === 'ready') {
      status.state = 'ready'
      status.features = featureNames(event.features)
      status.maxTextureDimension2D = event.maxTextureDimension2D
      document.body.classList.remove('loading')
      assets.attach()
    } else if (event.type === 'frame') {
      status.frames = event.frame + 1
      status.width = event.width
      status.height = event.height
      status.cpuMs = event.cpuMs
      status.draws = event.draws
      status.triangles = event.triangles
      if (now - lastStatusUpdate > 500) {
        lastStatusUpdate = now
        statusLine.textContent = `WebGPU · ${event.width}×${event.height} · ${status.objectCount} objects · ${event.draws} draws · ${event.cpuMs.toFixed(2)} ms CPU`
      }
    } else if (event.type === 'doc') {
      status.revision = event.revision
      status.objectCount = event.objectCount
      status.selected = event.selected
      status.canUndo = event.canUndo
      status.canRedo = event.canRedo
      editor.onDocChanged(event)
      if (!event.inTransaction && event.revision !== savedRevision) {
        status.saved = false
        if (!savingNow) setSaveStatus('Unsaved changes')
        scheduleRecovery()
      }
    } else if (event.type === 'object') {
      editor.onObject(event.object)
    } else if (event.type === 'created') {
      editor.onCreated(event.tag, event.id)
    } else if (event.type === 'rejected') {
      setSaveStatus(event.message, 'bad')
    } else if (event.type === 'capture') {
      void finishCapture(event)
    } else if (event.type === 'error') {
      status.errors.push(`${event.code}: ${event.message}`)
      console.warn(`[homebuilder] error ${event.code}: ${event.message}`)
      if (event.code === ErrorCode.NoAdapter || event.code === ErrorCode.NoDevice || event.code === ErrorCode.Surface) {
        fail('WebGPU could not start', 'Your browser has WebGPU but could not open the graphics card. Turn on hardware acceleration or try another browser.')
      }
    } else if (event.type === 'lost') {
      status.state = 'lost'
      walk.stop()
      editor.settle()
      lostCard.hidden = false
      byId<HTMLButtonElement>('btn-restart').focus()
      if (status.capture.state === 'rendering') {
        status.capture = { ...status.capture, state: 'failed', message: event.message }
        captureButton.disabled = false
      }
    }
  }
  engine.onEvent(handle)
  engine.dispatch()

  function tick(now: number) {
    if (status.state === 'failed' || status.state === 'lost') return
    status.lastPick = editor.lastPick
    if (walk.active) walk.update(now)
    else engine.input(cameraInput.take())
    engine.frame(now)
    if (!walk.active) editor.updateOverlay()
    status.level = editor.level
    status.view = editor.view
    status.tool = editor.placer.active ? 'place' : editor.tools.tool
    status.rooms = editor.rooms
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
