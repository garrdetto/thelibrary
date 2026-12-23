#!/usr/bin/env node
/**
 * Home Builder smoke test (Phase 0 editor and Phase 1 building tools) on real, hardware-accelerated Chrome (Playwright, channel "chrome").
 *
 *   pnpm homebuilder:page --build-only && node scripts/homebuilder-smoke.mjs [--url http://localhost:4178/modules/homebuilder.html] [--headed]
 *   node scripts/homebuilder-smoke.mjs --url http://localhost:3000/modules/homebuilder.html --account
 *     (with `pnpm dev` running and local migrations applied: also signs in a throwaway local account, checks the
 *     module grant, saves to the local D1, reloads and reopens the project. Local D1 only.)
 *
 * Fixed viewport 1280×720, fixed camera (the engine frames the default lot the same way each start), fixed scene built
 * from the editor's own commands. Writes screenshots, the 4K PNG and report.json to .homebuilder-qa/<timestamp>/.
 * Needs a GPU: without one, WebGPU start-up fails and the script reports that instead of passing.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const root = resolve(import.meta.dirname, '..')
const argValue = (name, fallback) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : fallback
}
const url = argValue('--url', 'http://localhost:4178/modules/homebuilder.html')
const headed = process.argv.includes('--headed')
const withAccount = process.argv.includes('--account')
const outDir = join(root, '.homebuilder-qa', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))
mkdirSync(outDir, { recursive: true })

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${(performance.now() / 1000).toFixed(1).padStart(6)}s ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

function pngSize(path) {
  const bytes = readFileSync(path)
  const signature = bytes.subarray(0, 8).toString('hex')
  if (signature !== '89504e470d0a1a0a') return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.length }
}

const browser = await chromium.launch({
  channel: 'chrome',
  headless: !headed,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-unsafe-webgpu'],
})
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, acceptDownloads: true })
const page = await context.newPage()
// The page asks before replacing unsaved work (New, Open, Import); the smoke always confirms.
page.on('dialog', (dialog) => void dialog.accept().catch(() => {}))
const consoleErrors = []
const missingResources = []
page.on('console', (message) => {
  if (message.type() !== 'error') return
  if (message.text().startsWith('Failed to load resource')) missingResources.push(message.location()?.url ?? message.text())
  else consoleErrors.push(message.text())
})
page.on('pageerror', (error) => consoleErrors.push(String(error)))

const status = () => page.evaluate(() => {
  const { engine, editor, assets, walk, serialize, startCapture, ...rest } = window.__hb ?? {}
  return rest
})
const waitFor = async (predicate, timeout = 20000, label = 'condition') => {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await predicate(await status())) return true
    await page.waitForTimeout(100)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

/** The library is folded away while the view is clicked, so it never covers the spot; these open it, use it and fold it again. */
const foldLibrary = () => page.evaluate(() => document.getElementById('library').classList.add('collapsed'))
const focusCard = async (id) => {
  await page.evaluate((card) => window.__hb.editor.library.reveal(card), id)
  await page.locator(`#cards [data-card="${id}"]`).first().focus()
}
const pickCard = async (id) => {
  await focusCard(id)
  await page.locator(`#cards [data-card="${id}"]`).first().click()
  await foldLibrary()
}
const chooseView = async (selector, value) => {
  await page.evaluate(() => {
    document.getElementById('library').classList.remove('collapsed')
    window.__hb.editor.library.show('view')
  })
  await page.selectOption(selector, value)
  await foldLibrary()
}

let gpuInfo = null
let fatal = null
try {
  const started = Date.now()
  await page.goto(`${url}?quality=high`)
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await waitFor((s) => s.state === 'ready' || s.state === 'failed', 30000, 'engine start')
  await foldLibrary()
  const startup = Date.now() - started
  let s = await status()
  check('WebGPU starts', s.state === 'ready', `${startup} ms to ready; features ${s.features.join(', ') || 'none'}; maxTextureDimension2D ${s.maxTextureDimension2D}`)
  if (s.state !== 'ready') throw new Error(s.error ?? 'engine failed')
  gpuInfo = await page.evaluate(async () => {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    const info = adapter?.info ?? {}
    return { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description, userAgent: navigator.userAgent }
  })
  await waitFor((st) => st.frames > 30, 10000, 'frames')
  check('Empty lot renders with no validation errors', (await status()).errors.length === 0, `${(await status()).errors.length} errors`)
  await page.screenshot({ path: join(outDir, '01-empty-lot.png') })

  await page.evaluate(() => window.__hb.editor.addBlock())
  await waitFor((st) => st.objectCount === 1 && st.selected > 0, 5000, 'block added')
  s = await status()
  const firstId = s.selected
  check('Add block creates and selects object', s.objectCount === 1 && firstId > 0, `id ${firstId}`)
  await page.evaluate(() => window.__hb.editor.select(0))
  await waitFor((st) => st.selected === 0, 3000, 'deselect')

  const canvas = page.locator('canvas#view')
  const box = await canvas.boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.click(cx, cy)
  await waitFor((st) => st.selected === firstId, 3000, 'pick select')
  check('Click picks the block under the cursor', (await status()).selected === firstId)
  await page.waitForTimeout(150)
  await page.screenshot({ path: join(outDir, '02-selected.png') })

  const before = await page.evaluate(() => window.__hb.editor.selection.position.slice())
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  for (let step = 1; step <= 10; step++) await page.mouse.move(cx + step * 15, cy + step * 4)
  await page.mouse.up()
  await page.waitForTimeout(100)
  const after = await page.evaluate(() => window.__hb.editor.selection.position.slice())
  const moved = Math.hypot(after[0] - before[0], after[2] - before[2])
  check('Drag moves the selected block on the ground, snapped to 5 cm', moved > 0.5 && Math.abs(after[0] / 0.05 - Math.round(after[0] / 0.05)) < 1e-3, `moved ${moved.toFixed(2)} m to (${after[0]}, ${after[2]})`)
  s = await status()
  check('Drag is one undo step', s.canUndo)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(100)
  const undone = await page.evaluate(() => window.__hb.editor.selection?.position.slice())
  check('Undo restores the position exactly', undone && undone[0] === before[0] && undone[2] === before[2], JSON.stringify(undone))
  await page.keyboard.press('Control+Shift+z')
  await page.waitForTimeout(100)
  const redone = await page.evaluate(() => window.__hb.editor.selection?.position.slice())
  check('Redo re-applies the move', redone && redone[0] === after[0] && redone[2] === after[2], JSON.stringify(redone))

  await page.mouse.move(cx + 150, cy + 40)
  await page.mouse.down()
  await page.mouse.move(cx + 250, cy + 60, { steps: 5 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(100)
  const cancelled = await page.evaluate(() => window.__hb.editor.selection?.position.slice())
  check('Escape during a drag cancels the move', cancelled && cancelled[0] === after[0] && cancelled[2] === after[2], JSON.stringify(cancelled))

  await page.fill('#inspector-fields [data-label="Width (m)"]', '3.5')
  await page.dispatchEvent('#inspector-fields [data-label="Width (m)"]', 'change')
  await page.selectOption('#inspector-fields [data-label="Finish"]', '1')
  await page.waitForTimeout(100)
  const edited = await page.evaluate(() => window.__hb.editor.selection)
  check('Inspector edits width and finish', edited.size[0] === 3.5 && edited.finish === 1, `size ${edited.size.join('×')}, finish ${edited.finish}`)

  await page.evaluate(() => {
    const editor = window.__hb.editor
    editor.duplicate()
  })
  await waitFor((st) => st.objectCount === 2, 3000, 'duplicate')
  await page.fill('#project-name', 'Phase 0 smoke')
  await page.dispatchEvent('#project-name', 'change')
  await page.waitForTimeout(200)
  await page.screenshot({ path: join(outDir, '03-edited.png') })

  const saved = await page.evaluate(() => window.__hb.serialize())
  writeFileSync(join(outDir, 'project.json'), saved)
  const savedDoc = JSON.parse(saved)
  check('Document serializes with schema, units, stable ids', savedDoc.schema === 11 && savedDoc.units === 'm' && savedDoc.objects.length === 2 && savedDoc.name === 'Phase 0 smoke', `${saved.length} bytes`)

  await page.waitForTimeout(1600)
  await page.reload()
  await waitFor((st) => st.state === 'ready', 30000, 'restart after reload')
  await foldLibrary()
  // The banner waits for the account check, so give it a moment.
  const bannerVisible = await page.waitForSelector('#recovery', { state: 'visible', timeout: 5000 }).then(() => true, () => false)
  check('Crash-recovery draft is offered after reload', bannerVisible)
  // While the banner is up, newer edits must not overwrite the draft it offers; recovering asks first.
  const readDraft = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('tl-homebuilder-recovery:')).map(([, value]) => JSON.parse(value).document))
  const draftBefore = JSON.stringify(await readDraft())
  await page.evaluate(() => window.__hb.editor.addBlock())
  await page.waitForTimeout(1600)
  check('The offered draft is not overwritten by newer edits', JSON.stringify(await readDraft()) === draftBefore)
  let recoverAsked = false
  page.once('dialog', (dialog) => { recoverAsked = dialog.message().startsWith('Recover') })
  if (bannerVisible) await page.click('#btn-recover')
  await page.waitForTimeout(200)
  check('Recovering over unsaved work asks first', recoverAsked)
  const recovered = await page.evaluate(() => window.__hb.serialize())
  check('Recovered document matches the saved one exactly', recovered === saved)

  const exportedPromise = page.waitForEvent('download')
  await page.click('#btn-export')
  const exported = await exportedPromise
  const exportPath = join(outDir, exported.suggestedFilename())
  await exported.saveAs(exportPath)
  await page.click('#btn-new')
  await page.waitForTimeout(100)
  check('New project starts on an empty lot', (await status()).objectCount === 0)
  await page.setInputFiles('#import-file', exportPath)
  await waitFor((st) => st.objectCount === 2, 5000, 'import')
  const imported = await page.evaluate(() => window.__hb.serialize())
  check('Export → import round trip is exact', imported === saved, exported.suggestedFilename())

  for (const [lab, file] of [['off', '04-scene.png']]) {
    await chooseView('#lab', lab)
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(outDir, file) })
  }

  const downloadPromise = page.waitForEvent('download', { timeout: 60000 })
  await page.evaluate(() => window.__hb.startCapture())
  const download = await downloadPromise
  const capturePath = join(outDir, download.suggestedFilename())
  await download.saveAs(capturePath)
  await waitFor((st) => st.capture.state === 'done' || st.capture.state === 'failed', 30000, 'capture')
  const capture = (await status()).capture
  const decoded = pngSize(capturePath)
  check('4K capture writes a genuine 3840×2160 PNG', decoded && decoded.width === 3840 && decoded.height === 2160 && capture.verified,
    decoded ? `${decoded.width}×${decoded.height}, ${(decoded.bytes / 1048576).toFixed(1)} MB, ${capture.ms} ms` : 'not a PNG')
  s = await status()
  check('Viewport size unchanged by capture', s.width === 1280 && s.height === 720, `${s.width}×${s.height}`)

  const countBefore = (await status()).objectCount
  await page.evaluate(() => window.__hb.engine.simulateDeviceLoss())
  await waitFor((st) => st.state === 'lost', 5000, 'device lost')
  check('Device loss shows the recovery card', await page.isVisible('#lost'))
  await page.click('#btn-restart')
  await waitFor((st) => st.state === 'ready' && st.restarts === 1, 15000, 'restart')
  await waitFor((st) => st.frames > 0, 5000, 'frames after restart')
  s = await status()
  check('Restart restores the 3D view with the project intact', s.objectCount === countBefore && (await page.evaluate(() => window.__hb.serialize())) === saved, `${s.objectCount} objects`)
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(outDir, '05-after-restart.png') })

  // Phase 1: a house drawn with the tools, by pointer, on a new project.
  await page.click('#btn-new')
  await waitFor((st) => st.objectCount === 0, 5000, 'new project')
  const screenOf = async (x, y, z) => {
    const matrix = await page.evaluate(() => [...window.__hb.engine.viewProjection()])
    const cx = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]
    const cy = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]
    const cw = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15]
    return { x: box.x + ((cx / cw + 1) / 2) * box.width, y: box.y + ((1 - cy / cw) / 2) * box.height }
  }
  const clickWorld = async (x, y, z) => {
    const at = await screenOf(x, y, z)
    await page.mouse.move(at.x - 20, at.y - 10)
    await page.mouse.move(at.x, at.y, { steps: 4 })
    await page.mouse.click(at.x, at.y)
    await page.waitForTimeout(60)
  }
  const plan = async () => JSON.parse(await page.evaluate(() => window.__hb.serialize())).objects
  await canvas.focus()
  await page.keyboard.press('m')
  check('M picks the room tool', await waitFor((st) => st.tool === 'room', 2000, 'room tool').catch(() => false))
  await clickWorld(-4, 0, -3)
  await clickWorld(4, 0, 3)
  await waitFor((st) => st.objectCount === 4 && st.rooms.length === 1, 5000, 'room walls')
  s = await status()
  check('Room tool draws four walls that close one room', s.rooms.length === 1 && Math.abs(s.rooms[0].area - 48) < 0.01, `${s.objectCount} walls, ${s.rooms[0]?.area.toFixed(2)} m²`)
  await page.keyboard.press('w')
  await clickWorld(0, 0, -3)
  await clickWorld(0, 0, 3)
  await page.keyboard.press('Enter')
  await waitFor((st) => st.objectCount === 5 && st.rooms.length === 2, 5000, 'dividing wall')
  s = await status()
  check('A wall snapped across the room splits it in two', s.rooms.length === 2 && Math.abs(s.rooms[0].area + s.rooms[1].area - 48) < 0.01,
    s.rooms.map((room) => `${room.area.toFixed(2)} m²`).join(' + '))
  await page.keyboard.press('d')
  await clickWorld(-2, 0, -3)
  await waitFor((st) => st.objectCount === 6, 5000, 'door')
  await page.keyboard.press('n')
  await clickWorld(2, 0, 3)
  await waitFor((st) => st.objectCount === 7, 5000, 'window')
  let objects = await plan()
  const door = objects.find((object) => object.kind === 'door')
  const windowObject = objects.find((object) => object.kind === 'window')
  const hostOf = (opening) => objects.find((object) => object.id === opening?.host)
  check('Door and window tools put openings in the walls clicked', door && windowObject && hostOf(door)?.kind === 'wall' && hostOf(windowObject)?.kind === 'wall',
    `door in wall ${door?.host} at ${door?.offset} m, window in wall ${windowObject?.host} at ${windowObject?.offset} m`)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  check('Escape goes back to the select tool', await waitFor((st) => st.tool === 'select', 2000, 'select tool').catch(() => false))
  await page.keyboard.press('Control+z')
  await waitFor((st) => st.objectCount === 6, 3000, 'undo window')
  await page.keyboard.press('Control+Shift+z')
  await waitFor((st) => st.objectCount === 7, 3000, 'redo window')
  check('Each placed opening is one undo step', true)
  await page.waitForTimeout(200)
  check('Room areas are labelled in the view', (await page.locator('#room-labels span:not([hidden])').count()) === 2)
  await page.screenshot({ path: join(outDir, '06-house-cutaway.png') })

  const triangles = {}
  // Frame statistics lag a view change by a frame or two, more under load: wait for a steady reading.
  const steadyTriangles = async () => {
    let last = -1
    for (let tries = 0; tries < 20; tries++) {
      await page.waitForTimeout(150)
      const now = (await status()).triangles
      if (now === last) return now
      last = now
    }
    return last
  }
  for (const view of ['Low', 'Hidden', 'Full']) {
    await page.selectOption('#wall-view', view)
    triangles[view] = await steadyTriangles()
    await page.screenshot({ path: join(outDir, `07-house-${view.toLowerCase()}.png`) })
  }
  await pickCard('roof:0')
  await waitFor((st) => st.objectCount === 8, 5000, 'roof')
  triangles.Roof = await steadyTriangles()
  await page.screenshot({ path: join(outDir, '08-house-roof.png') })
  objects = await plan()
  const roof = objects.find((object) => object.kind === 'roof')
  check('Add roof covers the walls with a gable roof', roof && roof.style === 'gable' && Math.abs(roof.length - 8.2) < 1e-3 && Math.abs(roof.span - 6.2) < 1e-3,
    `${roof?.length} × ${roof?.span} m at ${roof?.position?.join(', ')}`)
  check('Wall views draw less for lower walls, and the roof adds geometry',
    triangles.Hidden < triangles.Low && triangles.Low < triangles.Full && triangles.Roof > triangles.Full, JSON.stringify(triangles))

  // Drag the front-right corner 1 m along x: both walls that meet there follow.
  const wallsAt = (list, x, z) => list.filter((object) => object.kind === 'wall' && [object.a, object.b].some((end) => Math.hypot(end[0] - x, end[1] - z) < 1e-3))
  let grabbed = null
  for (const [x, y, z] of [[3.8, 1.5, -3], [3.8, 1.5, 3], [4, 1.5, -2.8], [4, 1.5, 2.8]]) {
    const at = await screenOf(x, y, z)
    const ndc = [((at.x - box.x) / box.width) * 2 - 1, 1 - ((at.y - box.y) / box.height) * 2]
    const hit = await page.evaluate(([nx, ny]) => window.__hb.engine.pick(nx, ny), ndc)
    const corner = [4, z < 0 ? -3 : 3]
    if (hit.kind === 2 && wallsAt(objects, ...corner).some((wall) => wall.id === hit.id)) {
      grabbed = { at, ndc, corner }
      break
    }
  }
  if (grabbed) {
    const ground = await page.evaluate(([nx, ny]) => window.__hb.engine.pickPlane(nx, ny, 0).point, grabbed.ndc)
    const target = await screenOf(ground[0] + 1, 0, ground[2])
    await page.mouse.move(grabbed.at.x, grabbed.at.y)
    await page.mouse.down()
    await page.mouse.move(target.x, target.y, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(150)
    const moved = await plan()
    const newCorner = [grabbed.corner[0] + 1, grabbed.corner[1]]
    check('Dragging a wall end moves the corner and both walls that meet there',
      wallsAt(moved, ...newCorner).length === 2 && wallsAt(moved, ...grabbed.corner).length === 0, `corner now at ${newCorner.join(', ')}`)
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(150)
    check('Undo puts the corner back', wallsAt(await plan(), ...grabbed.corner).length === 2)
  } else {
    check('Dragging a wall end moves the corner and both walls that meet there', false, 'no wall end under the cursor from this camera')
  }
  await canvas.focus()
  await page.keyboard.press('PageUp')
  await page.selectOption('#wall-view', 'Cutaway')
  await page.keyboard.press('m')
  await clickWorld(-4, 3, -3)
  await clickWorld(2, 3, 3)
  await waitFor((st) => st.rooms.some((room) => room.level === 1), 5000, 'upper room')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  s = await status()
  const upper = s.rooms.filter((room) => room.level === 1)
  check('A room drawn on floor 1 stands on the storey below', s.level === 1 && upper.length === 1 && Math.abs(upper[0].area - 36) < 0.01 &&
    (await plan()).filter((object) => object.kind === 'wall' && object.level === 1).length === 4, `${upper[0]?.area.toFixed(2)} m² on floor ${s.level}`)
  check('Only the active floor is labelled', (await page.locator('#room-labels span:not([hidden])').count()) === 1)
  await page.screenshot({ path: join(outDir, '09-upper-floor-cutaway.png') })
  await page.selectOption('#wall-view', 'Full')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(outDir, '10-two-storeys-full.png') })
  await chooseView('#sky', 'partly-cloudy')
  const photo = await page.waitForFunction(() => {
    const report = window.__hb.assets.report()
    const skyReady = document.querySelector('#sun-height').disabled
    return skyReady && report.loading === 0 && report.sets.length > 0 ? report : null
  }, null, { timeout: 60000, polling: 250 }).then((handle) => handle.jsonValue()).catch(() => null)
  check('The photographed sky and the visible finishes load, and only those (sun height follows the photo)', !!photo && photo.failed.length === 0 && photo.sets.length > 0 &&
    photo.sets.length < 11 && photo.sets.every((set) => set.endsWith('@2048')) && photo.sets.some((set) => set.startsWith('lawn@')),
  photo ? photo.sets.join(', ') : 'timed out')
  await page.screenshot({ path: join(outDir, '11-photoreal.png') })
  const house = await page.evaluate(() => window.__hb.serialize())
  const reloaded = await page.evaluate((text) => {
    const result = window.__hb.engine.load(text)
    return { ok: result.ok, text: window.__hb.serialize() }
  }, house)
  check('The house reloads exactly', reloaded.ok && reloaded.text === house, `${house.length} bytes`)
  writeFileSync(join(outDir, 'house.json'), house)

  // View as human: from the left room through the door in the dividing wall, with the door opening ahead and shutting behind.
  await page.click('#btn-walk')
  const human = () => page.evaluate(() => window.__hb.walk.state)
  const walkUntil = async (predicate, timeout) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      const now = await human()
      if (now && predicate(now)) return now
      await page.waitForTimeout(50)
    }
    return null
  }
  check('View as human brings someone into the scene', (await walkUntil((h) => h.ready, 20000)) !== null, await page.locator('#walk-person option:checked').textContent())
  await page.evaluate(() => window.__hb.engine.walkPlace(-2.4, 0, 0.1, Math.PI / 2))
  await page.waitForTimeout(300)
  await page.keyboard.down('KeyW')
  const opened = await walkUntil((h) => h.doorsOpen > 0, 6000)
  const inside = await walkUntil((h) => h.position[0] > 1.2, 8000)
  await page.keyboard.up('KeyW')
  check('The door opens for someone walking up to it, and they walk through', opened !== null && inside !== null, JSON.stringify(inside?.position.map((v) => Number(v.toFixed(2)))))
  check('The door is shut again behind them', (await walkUntil((h) => h.doorsOpen === 0, 5000)) !== null)
  await page.waitForTimeout(900)
  await page.screenshot({ path: join(outDir, '12-human-indoors.png') })
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(3000)
  await page.keyboard.up('KeyW')
  const wall = await human()
  check('Walls stop them', wall.position[0] > 3 && wall.position[0] < 3.75 && wall.speed < 0.3, `x ${wall.position[0].toFixed(2)}`)
  await page.keyboard.press('v')
  check('V looks through their eyes', (await page.getAttribute('#walk-eyes', 'aria-pressed')) === 'true')
  await page.keyboard.press('v')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  check('Escape goes back to building with the project unchanged', (await page.isVisible('#library')) && (await page.evaluate(() => window.__hb.serialize())) === house)

  // Phase 1: furniture and decor from the catalog, on the house drawn above.
  const items = async () => (await plan()).filter((object) => object.kind === 'item')
  await canvas.focus()
  await page.keyboard.press('PageDown')
  await page.selectOption('#wall-view', 'Cutaway')
  await canvas.focus()
  await page.keyboard.press('f')
  check('F opens the furniture in the library', await page.evaluate(() => window.__hb.editor.library.section?.id === 'living') && await page.isVisible('[data-card="item:sofa-carved"]'))
  await page.fill('#library-search', 'chair')
  const chairs = await page.locator('#cards [data-card]').count()
  check('Searching the library filters the cards', chairs >= 3 && chairs < 16, `${chairs} chairs`)
  await page.fill('#library-search', '')
  await pickCard('item:sofa-carved')
  check('Choosing an item starts placing it', await waitFor((st) => st.tool === 'place', 2000, 'placing').catch(() => false))
  await clickWorld(-2, 0, 1)
  await page.waitForTimeout(150)
  let placed = await items()
  const sofa = placed.find((item) => item.model === 'sofa-carved')
  s = await status()
  check('A click on the floor places the sofa there and selects it', sofa && sofa.level === 0 && Math.hypot(sofa.position[0] + 2, sofa.position[2] - 1) < 0.15 && sofa.position[1] < 0.05 && s.selected === sofa.id && s.tool === 'select',
    sofa ? `${sofa.position.join(', ')}` : 'none placed')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(100)
  const afterUndo = (await items()).length
  await page.keyboard.press('Control+Shift+z')
  await page.waitForTimeout(100)
  check('Placing is one undo step', afterUndo === 0 && (await items()).length === 1)

  const moveToWorld = async (x, y, z) => {
    const at = await screenOf(x, y, z)
    await page.mouse.move(at.x, at.y)
    await page.waitForTimeout(80)
  }
  const settled = await page.evaluate(() => window.__hb.serialize())
  await pickCard('item:armchair-modern')
  await moveToWorld(-2, 0, 2.5)
  const previewing = (await items()).length === 2
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(100)
  s = await status()
  check('Undo while placing stops placing and leaves the document as it was', previewing && s.tool !== 'place' && (await page.evaluate(() => window.__hb.serialize())) === settled,
    `preview ${previewing}, tool ${s.tool}`)
  await pickCard('item:armchair-modern')
  await moveToWorld(-2, 0, 2.5)
  await focusCard('item:armchair-modern')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  s = await status()
  check('Escape stops placing while the catalog keeps the focus', s.tool !== 'place' && (await page.evaluate(() => window.__hb.serialize())) === settled, `tool ${s.tool}`)

  await pickCard('item:coffee-table')
  await clickWorld(-2, 0, -1.2)
  await page.waitForTimeout(150)
  const table = (await items()).find((item) => item.model === 'coffee-table')
  // Look down on the table: from the default camera the middle wall stands in front of it.
  await page.evaluate((at) => window.__hb.engine.setCamera({ yaw: 0.5, pitch: 1.15, distance: 7, target: at }), [table.position[0], 0.4, table.position[2]])
  await page.waitForTimeout(100)
  await pickCard('item:vase')
  await clickWorld(table.position[0], table.size[1], table.position[2])
  await page.waitForTimeout(150)
  const vase = (await items()).find((item) => item.model === 'vase')
  check('A vase placed on the coffee table stands on its top', vase && Math.abs(vase.position[1] - table.size[1]) < 0.03, vase ? `at ${vase.position[1]} m, table ${table.size[1]} m` : 'none placed')

  await page.evaluate(() => window.__hb.engine.setCamera({ yaw: 0.7, pitch: 0.4, distance: 15, target: [0, 1.2, 0] }))
  await page.waitForTimeout(100)
  const findFace = async (walls, height = 1.5) => {
  for (const wall of walls) {
    const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])
    const dx = (wall.b[0] - wall.a[0]) / length
    const dz = (wall.b[1] - wall.a[1]) / length
    for (const side of [1, -1]) {
      for (const along of [0.3, 0.5, 0.7]) {
        const x = wall.a[0] + dx * length * along - dz * side * (wall.thickness / 2 + 0.002)
        const z = wall.a[1] + dz * length * along + dx * side * (wall.thickness / 2 + 0.002)
        const at = await screenOf(x, height, z)
        const ndc = [((at.x - box.x) / box.width) * 2 - 1, 1 - ((at.y - box.y) / box.height) * 2]
        if (Math.abs(ndc[0]) > 0.9 || Math.abs(ndc[1]) > 0.9) continue
        const hit = await page.evaluate(([nx, ny]) => window.__hb.engine.pick(nx, ny), ndc)
        if (hit.id === wall.id && Math.abs(hit.point[1] - height) < 0.05) {
          return { wall, x, z, side }
        }
      }
    }
  }
  return null
  }
  const target = await findFace((await plan()).filter((object) => object.kind === 'wall' && object.level === 0))
  if (target) {
    const beforeStray = await page.evaluate(() => window.__hb.serialize())
    await pickCard('item:picture-landscape')
    await moveToWorld(target.x, 1.5, target.z)
    const hovering = (await items()).some((item) => item.model === 'picture-landscape')
    // The top edge of the view is sky from this camera: nowhere a picture can hang.
    await page.mouse.click(box.x + box.width / 2, box.y + 4)
    await page.waitForTimeout(150)
    s = await status()
    check('Clicking off any wall places no picture, not even where the preview last was', hovering && s.tool === 'place' && (await page.evaluate(() => window.__hb.serialize())) === beforeStray,
      `preview ${hovering}, tool ${s.tool}`)
    // A 20 cm wall stub beside the house: too narrow for the picture, so pointing at it must not keep the last preview.
    const stubId = await page.evaluate(([wallId, x, z, side]) => {
      const wall = window.__hb.editor.plan().walls.find((candidate) => candidate.id === wallId)
      const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])
      const d = [(wall.b[0] - wall.a[0]) / length, (wall.b[1] - wall.a[1]) / length]
      const n = [-d[1] * side, d[0] * side]
      const a = [x + n[0] * 1.2 + d[0] * 1.0, z + n[1] * 1.2 + d[1] * 1.0]
      const id = window.__hb.engine.create({ ...wall, id: 0, a, b: [a[0] + d[0] * 0.2, a[1] + d[1] * 0.2] })
      window.__hb.engine.flush()
      return id
    }, [target.wall.id, target.x, target.z, target.side])
    const stub = (await plan()).find((object) => object.kind === 'wall' && Math.hypot(object.b[0] - object.a[0], object.b[1] - object.a[1]) < 0.25)
    // The near side is cut down to 1 m in this view, so point at the stub lower down.
    const stubFace = stub ? await findFace([stub], 0.6) : null
    if (stubFace) {
      await moveToWorld(target.x, 1.5, target.z)
      await clickWorld(stubFace.x, 0.6, stubFace.z)
      await page.waitForTimeout(150)
      s = await status()
      check('A wall too narrow for the picture places nothing, not even where the preview last was',
        s.tool === 'place' && !(await items()).some((item) => item.model === 'picture-landscape'), `tool ${s.tool}`)
    } else {
      check('A wall too narrow for the picture places nothing, not even where the preview last was', false, `stub ${stubId} not in view`)
    }
    await page.keyboard.press('Escape')
    if (stub) await page.evaluate((id) => { window.__hb.engine.remove(id); window.__hb.engine.flush() }, stub.id)
    const historyBefore = await page.evaluate(() => window.__hb.serialize())
    await pickCard('item:picture-landscape')
    await moveToWorld(target.x, 1.5, target.z)
    const undoEnabled = !(await page.isDisabled('#btn-undo'))
    await page.click('#btn-undo')
    await page.waitForTimeout(100)
    s = await status()
    check('The Undo button stays usable while placing and stops it', undoEnabled && s.tool !== 'place' && (await page.evaluate(() => window.__hb.serialize())) === historyBefore, `enabled ${undoEnabled}, tool ${s.tool}`)
    await pickCard('item:picture-landscape')
    await clickWorld(target.x, 1.5, target.z)
    await page.waitForTimeout(150)
    const picture = (await items()).find((item) => item.model === 'picture-landscape')
    check('A picture clicked onto a wall hangs on that wall, on the face clicked, centred at the cursor', picture && picture.host === target.wall.id && picture.side === target.side &&
      Math.abs(picture.elevation + picture.size[1] / 2 - 1.5) < 0.05, picture ? `wall ${picture.host}, side ${picture.side}, ${picture.elevation} m up` : 'none placed')
    const beforeMove = await page.evaluate(() => window.__hb.serialize())
    await page.evaluate((id) => {
      const editor = window.__hb.editor
      const wall = editor.plan().walls.find((candidate) => candidate.id === id)
      window.__hb.engine.update({ ...wall, a: [wall.a[0] * 0.5, wall.a[1]], b: [wall.b[0] * 0.5, wall.b[1]] })
      window.__hb.engine.flush()
    }, target.wall.id)
    const shortened = (await items()).find((item) => item.model === 'picture-landscape')
    const hostAfter = (await plan()).find((object) => object.id === target.wall.id)
    const hostLength = Math.hypot(hostAfter.b[0] - hostAfter.a[0], hostAfter.b[1] - hostAfter.a[1])
    check('Shortening the wall keeps the picture on it', shortened && shortened.host === target.wall.id && shortened.offset + shortened.size[0] / 2 <= hostLength + 1e-3, `offset ${shortened?.offset}, wall ${hostLength.toFixed(2)} m`)
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(100)
    check('Undo puts the wall and the picture back exactly', (await page.evaluate(() => window.__hb.serialize())) === beforeMove)
    await page.evaluate((id) => {
      window.__hb.editor.select(id)
    }, target.wall.id)
    await page.waitForTimeout(100)
    await page.evaluate(() => window.__hb.editor.deleteSelection())
    await page.waitForTimeout(100)
    check('Deleting the wall takes what hangs on it', !(await items()).some((item) => item.model === 'picture-landscape'))
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(100)
    check('Undo brings the wall back with the picture', (await page.evaluate(() => window.__hb.serialize())) === beforeMove)
  } else {
    check('A picture clicked onto a wall hangs on that wall, on the face clicked, centred at the cursor', false, 'no wall face under the cursor from this camera')
  }

  await focusCard('item:pendant-globe')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  const pendant = (await items()).find((item) => item.model === 'pendant-globe')
  // Under the room on floor 1 the ceiling is that floor's underside (3 m less the 0.3 m slab); elsewhere the walls' tops.
  const ceilingThere = pendant ? await page.evaluate(([x, z]) => window.__hb.engine.ceiling(0, x, z), [pendant.position[0], pendant.position[2]]) : null
  const expectedTop = ceilingThere ?? 3
  check('Enter on a catalog item places it at once; a pendant hangs from the ceiling', pendant && Math.abs(pendant.position[1] + pendant.size[1] - expectedTop) < 0.01,
    pendant ? `${pendant.position.join(', ')}; ceiling ${expectedTop} m` : 'none placed')
  const underUpper = await page.evaluate(() => {
    const room = window.__hb.engine.rooms().find((candidate) => candidate.level === 1)
    return room ? window.__hb.engine.ceiling(0, room.x, room.z) : null
  })
  check('Under a room on the floor above, the ceiling is the underside of its slab', underUpper !== null && Math.abs(underUpper - 2.7) < 1e-3, `${underUpper}`)

  await canvas.focus()
  await page.keyboard.press('PageUp')
  await pickCard('item:plant-large')
  await clickWorld(-1, 3, 0)
  await page.waitForTimeout(150)
  const plant = (await items()).find((item) => item.model === 'plant-large')
  check('Items placed on floor 1 stand on floor 1', plant && plant.level === 1, plant ? `level ${plant.level}` : 'none placed')
  await canvas.focus()
  await page.keyboard.press('PageDown')
  await page.waitForTimeout(100)
  const plantAt = await screenOf(plant.position[0], 3 + plant.size[1] / 2, plant.position[2])
  const plantNdc = [((plantAt.x - box.x) / box.width) * 2 - 1, 1 - ((plantAt.y - box.y) / box.height) * 2]
  const plantHit = await page.evaluate(([nx, ny]) => window.__hb.engine.pick(nx, ny), plantNdc)
  check('Items on the floor above are hidden and unpickable from the ground floor', plantHit.id !== plant.id, `picked ${plantHit.id}`)

  // Phase 1 gate: an L-shaped room drawn wall by wall on floor 2, resized by dragging a wall, with a window, a picture and a
  // chair; every wall view keeps them; a low wall does not block picking what is behind it.
  await canvas.focus()
  await page.keyboard.press('PageUp')
  await page.keyboard.press('PageUp')
  await page.selectOption('#wall-view', 'Full')
  await page.evaluate(() => window.__hb.engine.setCamera({ yaw: 0.6, pitch: 1.25, distance: 17, target: [-3, 6, -1] }))
  await page.waitForTimeout(100)
  await canvas.focus()
  await page.keyboard.press('w')
  for (const [x, z] of [[-6, -4], [0, -4], [0, -1], [-3, -1], [-3, 2], [-6, 2], [-6, -4]]) await clickWorld(x, 6, z)
  const lDrawn = (await waitFor((st) => st.rooms.some((room) => room.level === 2), 5000, 'L room').catch(() => false)) ? await status() : null
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const lRoom = lDrawn?.rooms.find((room) => room.level === 2)
  check('Gate: an L-shaped room drawn wall by wall closes into one room', lRoom && Math.abs(lRoom.area - 27) < 0.01, lRoom ? `${lRoom.area.toFixed(2)} m²` : 'no room')
  const lWalls = () => plan().then((list) => list.filter((object) => object.kind === 'wall' && object.level === 2))
  let spine = (await lWalls()).find((wall) => wall.a[0] === 0 && wall.b[0] === 0)
  let resized = false
  if (spine) {
    const grab = await screenOf(0, 6 + 2.9, -2.5)
    const grabNdc = [((grab.x - box.x) / box.width) * 2 - 1, 1 - ((grab.y - box.y) / box.height) * 2]
    const grabHit = await page.evaluate(([nx, ny]) => window.__hb.engine.pick(nx, ny), grabNdc)
    if (grabHit.id === spine.id) {
      // Drags follow the cursor on the active floor's plane.
      const ground = await page.evaluate(([nx, ny]) => window.__hb.engine.pickPlane(nx, ny, 6).point, grabNdc)
      const to = await screenOf(ground[0] + 1, 6, ground[2])
      await page.mouse.move(grab.x, grab.y)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(200)
      const grown = (await status()).rooms.find((room) => room.level === 2)
      spine = (await lWalls()).find((wall) => wall.id === spine.id)
      resized = grown && Math.abs(grown.area - 30) < 0.05 && Math.abs(spine.a[0] - 1) < 0.03
      check('Gate: dragging the L room\'s wall resizes the room, its neighbours following', resized, `${grown?.area.toFixed(2)} m², wall at x = ${spine.a[0]}`)
    } else {
      check('Gate: dragging the L room\'s wall resizes the room, its neighbours following', false, `picked ${grabHit.id}, wall ${spine.id}`)
    }
  } else {
    check('Gate: dragging the L room\'s wall resizes the room, its neighbours following', false, 'no wall at x = 0')
  }
  const front = (await lWalls()).find((wall) => wall.a[1] === -4 && wall.b[1] === -4)
  await page.evaluate((host) => {
    const engine = window.__hb.engine
    engine.create({ ...window.__hb.editor.plan().walls.find((wall) => wall.id === host), id: 0, kind: 4, host, position: [2.0, 0.9, 0], size: [1.2, 1.2, 0], finish: 0 })
    engine.flush()
  }, front.id)
  await focusCard('item:armchair-classic')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  const chair = (await items()).find((item) => item.model === 'armchair-classic')
  const lOpening = (await plan()).find((object) => object.kind === 'window' && object.host === front.id)
  check('Gate: an opening and furniture go into the L room', !!chair && chair.level === 2 && !!lOpening, chair ? `chair at ${chair.position.join(', ')}` : 'no chair')
  // Stand the chair just inside the front wall, then look over that wall at it.
  await page.evaluate(([id, wall]) => {
    const engine = window.__hb.engine
    const record = window.__hb.editor.plan().items.find((item) => item.id === id)
    engine.update({ ...record, position: [-1.5, 0, wall + 0.8] })
    engine.flush()
  }, [chair.id, -4])
  const chairNow = (await items()).find((item) => item.id === chair.id)
  const beforeViews = await page.evaluate(() => window.__hb.serialize())
  for (const view of ['Full', 'Cutaway', 'Low', 'Hidden', 'Full']) {
    await page.selectOption('#wall-view', view)
    await page.waitForTimeout(120)
  }
  check('Gate: toggling every wall view keeps the walls, the opening and the furniture exactly', (await page.evaluate(() => window.__hb.serialize())) === beforeViews)
  let behind = null
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, (3 * Math.PI) / 4, (-3 * Math.PI) / 4]) {
    await page.selectOption('#wall-view', 'Full')
    await page.evaluate((y) => window.__hb.engine.setCamera({ yaw: y, pitch: 0.42, distance: 6, target: [-1.5, 6.4, -3.2] }), yaw)
    await page.waitForTimeout(80)
    const at = await screenOf(chairNow.position[0], 6 + chairNow.size[1] * 0.6, chairNow.position[2])
    const ndc = [((at.x - box.x) / box.width) * 2 - 1, 1 - ((at.y - box.y) / box.height) * 2]
    const full = await page.evaluate(([nx, ny]) => window.__hb.engine.pick(nx, ny), ndc)
    if (full.id !== front.id) continue
    await page.selectOption('#wall-view', 'Low')
    await page.waitForTimeout(120)
    const low = await page.evaluate(([nx, ny]) => window.__hb.engine.pick(nx, ny), ndc)
    if (low.id === chair.id) {
      behind = at
      break
    }
  }
  if (behind) {
    await page.mouse.click(behind.x, behind.y)
    await page.waitForTimeout(150)
    s = await status()
    check('Gate: with low walls, a click selects the chair the full wall would hide', s.selected === chair.id, `selected ${s.selected}`)
  } else {
    check('Gate: with low walls, a click selects the chair the full wall would hide', false, 'no camera found where the full wall hides the chair')
  }
  await page.screenshot({ path: join(outDir, '11-gate-l-room-low.png') })
  await canvas.focus()
  await page.keyboard.press('PageDown')
  await page.keyboard.press('PageDown')
  await page.selectOption('#wall-view', 'Cutaway')

  await page.keyboard.press('Escape')
  await page.evaluate(() => window.__hb.editor.select(0))
  await page.evaluate(() => window.__hb.engine.setCamera({ yaw: 0.7, pitch: 0.55, distance: 9, target: [-1.5, 0.6, 0] }))
  const furnishing = await page.waitForFunction(() => {
    const report = window.__hb.assets.report()
    return report.loading === 0 && report.models.length >= 5 ? report : null
  }, null, { timeout: 60000, polling: 250 }).then((handle) => handle.jsonValue()).catch(() => null)
  check('Furniture meshes and their textures load on demand, at the High tier', !!furnishing && furnishing.failed.length === 0 &&
    ['sofa-carved', 'coffee-table', 'vase', 'pendant-globe'].every((key) => furnishing.models.includes(key)) &&
    furnishing.sets.some((set) => set === 'sofa-carved/0@2048'), furnishing ? `${furnishing.models.join(', ')}` : 'timed out')
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(outDir, '12-furnished.png') })
  const furnished = await page.evaluate(() => window.__hb.serialize())
  const furnishedReload = await page.evaluate((text) => {
    const result = window.__hb.engine.load(text)
    return { ok: result.ok, text: window.__hb.serialize() }
  }, furnished)
  check('The furnished house reloads exactly', furnishedReload.ok && furnishedReload.text === furnished, `${(await items()).length} items`)
  writeFileSync(join(outDir, 'furnished.json'), furnished)

  const perf = await page.evaluate(async () => {
    const times = []
    let last = performance.now()
    await new Promise((resolve) => {
      const step = (now) => {
        times.push(now - last)
        last = now
        if (times.length < 240) requestAnimationFrame(step)
        else resolve()
      }
      requestAnimationFrame(step)
    })
    times.sort((a, b) => a - b)
    const at = (q) => times[Math.min(times.length - 1, Math.floor(q * times.length))]
    return { p50: at(0.5), p95: at(0.95), cpuMs: window.__hb.cpuMs, draws: window.__hb.draws, triangles: window.__hb.triangles }
  })
  check('Frame timing recorded', perf.p50 > 0, `p50 ${perf.p50.toFixed(2)} ms, p95 ${perf.p95.toFixed(2)} ms at 1280×720 (High), ${perf.draws} draws, ${perf.triangles} triangles`)
  results.perf = perf

  // Phase 2, first slice: the lot panel, lawn patterns and grading by pointer.
  const lotState = async () => JSON.parse(await page.evaluate(() => window.__hb.serialize())).lot
  const peak = (lot) => Math.max(0, ...(lot.terrain?.heights ?? [0]))
  await page.selectOption('#wall-view', 'Full')
  await page.evaluate(() => window.__hb.editor.select(0))
  await page.evaluate(() => window.__hb.engine.setCamera({ yaw: 0.6, pitch: 0.75, distance: 14, target: [9, 0, 6] }))
  await canvas.focus()
  await page.keyboard.press('l')
  await foldLibrary()
  check('L opens the lot and lawn panel', await page.isVisible('#lot'))
  const lawnBefore = (await lotState()).lawn?.pattern ?? 'stripes'
  const lawnAfter = lawnBefore === 'diamonds' ? 'checker' : 'diamonds'
  await page.selectOption('#lawn-pattern', lawnAfter)
  await page.waitForTimeout(150)
  const mown = (await lotState()).lawn?.pattern
  await canvas.focus()
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(150)
  const unmown = (await lotState()).lawn?.pattern ?? 'stripes'
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(150)
  check('A lawn pattern change saves with the project and undoes as one step', mown === lawnAfter && unmown === lawnBefore &&
    (await lotState()).lawn?.pattern === lawnAfter, `${lawnBefore} → ${mown} → undo ${unmown}`)
  const flatPeak = peak(await lotState())
  await page.click('#lot [data-grade="0"]')
  check('The Raise brush is chosen', await page.evaluate(() => window.__hb.editor.lot.grading))
  // The first of these ground points that no panel covers.
  let spot = null
  for (const [x, z] of [[9, 6], [9, 0], [8, -6], [6, 8], [0, 9], [-9, 6]]) {
    const at = await screenOf(x, 0, z)
    const clear = await page.evaluate(([px, py]) => [0, 40].every((by) => document.elementFromPoint(px + by, py)?.tagName === 'CANVAS'), [at.x, at.y])
    if (clear) {
      spot = at
      break
    }
  }
  if (!spot) throw new Error('No open ground to grade in view')
  await page.mouse.move(spot.x, spot.y)
  await page.mouse.down()
  // Held past the recovery draft's delay (the lawn change above scheduled one): the draft must not cut the stroke short.
  for (let step = 1; step <= 12; step++) {
    await page.mouse.move(spot.x + step * 3, spot.y + (step % 2) * 2)
    await page.waitForTimeout(220)
  }
  await page.mouse.up()
  await page.waitForTimeout(250)
  const raisedLot = await lotState()
  const ndc = [((spot.x - box.x) / box.width) * 2 - 1, 1 - ((spot.y - box.y) / box.height) * 2]
  const groundHit = await page.evaluate(([nx, ny]) => window.__hb.engine.pick(nx, ny), ndc)
  check('A Raise stroke held by pointer builds the ground up where it was drawn, through a recovery autosave', peak(raisedLot) > flatPeak + 20 && groundHit.point[1] > 0.02,
    `peak ${peak(raisedLot)} mm, ground picked at ${groundHit.point[1].toFixed(3)} m`)
  await page.screenshot({ path: join(outDir, '13-graded-lot.png') })
  await canvas.focus()
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(200)
  const undoneLot = await lotState()
  check('The whole stroke undoes as one step', peak(undoneLot) === flatPeak && undoneLot.lawn?.pattern === lawnAfter, `peak ${peak(undoneLot)} mm`)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(200)
  await canvas.focus()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  check('Escape stops grading', !(await page.evaluate(() => window.__hb.editor.lot.grading)) && peak(await lotState()) === peak(raisedLot))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  check('The next Escape closes the lot panel', !(await page.isVisible('#lot')))
  await canvas.focus()
  await page.keyboard.press('l')
  await page.click('#lot [data-grade="1"]')
  await canvas.focus()
  await page.keyboard.press('v')
  await page.waitForTimeout(100)
  check('Choosing the Select tool stops grading', !(await page.evaluate(() => window.__hb.editor.lot.grading)))
  // A lawn edit changes only the setting touched, and never commits a drawing left open.
  const exact = await lotState()
  const precise = JSON.parse(await page.evaluate(() => window.__hb.serialize()))
  precise.lot.lawn = { pattern: 'stripes', length: 0.123, stripe: 1.234, angle: 17.3 }
  await page.evaluate((text) => window.__hb.engine.load(text), JSON.stringify(precise))
  await page.waitForTimeout(150)
  const objectsBefore = (await status()).objectCount
  await page.click('#lot-close')
  await canvas.focus()
  await page.keyboard.press('w')
  const startAt = await screenOf(-12, 0, 9)
  const endAt = await screenOf(-9, 0, 9)
  await page.mouse.click(startAt.x, startAt.y)
  await page.mouse.move(endAt.x, endAt.y, { steps: 4 })
  await page.waitForTimeout(100)
  await page.keyboard.press('l')
  await page.waitForTimeout(100)
  await page.selectOption('#lawn-pattern', 'checker')
  await page.waitForTimeout(150)
  const lawnNow = (await lotState()).lawn
  check('A lawn edit keeps the other settings exact and commits no unfinished wall',
    lawnNow.pattern === 'checker' && lawnNow.length === 0.123 && lawnNow.stripe === 1.234 && lawnNow.angle === 17.3 && (await status()).objectCount === objectsBefore,
    `${JSON.stringify(lawnNow)}, ${(await status()).objectCount - objectsBefore} objects added`)
  // A slider drag that never sends change is still ended, and kept, when the panel closes.
  await page.evaluate(() => {
    const range = document.querySelector('#lawn-length')
    range.value = '0.2'
    range.dispatchEvent(new Event('input'))
  })
  const heldOpen = await page.evaluate(() => window.__hb.editor.lot.busy)
  await page.click('#lot-close')
  const afterClose = await page.evaluate(() => ({ busy: window.__hb.editor.lot.busy, length: JSON.parse(window.__hb.serialize()).lot.lawn.length }))
  check('Closing the panel ends an unfinished lawn slider drag and keeps it', heldOpen && !afterClose.busy && afterClose.length === 0.2, JSON.stringify(afterClose))
  await page.evaluate((text) => window.__hb.engine.load(text), JSON.stringify({ ...precise, lot: exact }))
  await page.waitForTimeout(150)
  // A pause between wall clicks, longer than the recovery autosave's delay, keeps the chain going.
  const beforeChain = await page.evaluate(() => window.__hb.serialize())
  const wallsBefore = (await status()).objectCount
  await canvas.focus()
  await page.keyboard.press('w')
  for (const [index, [x, z]] of [[-12, 10], [-8, 10], [-8, 6]].entries()) {
    const at = await screenOf(x, 0, z)
    await page.mouse.move(at.x, at.y, { steps: 4 })
    await page.mouse.click(at.x, at.y)
    if (index === 1) await page.waitForTimeout(1800)
  }
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  check('A wall chain survives a pause longer than the recovery autosave', (await status()).objectCount - wallsBefore === 2, `${(await status()).objectCount - wallsBefore} walls`)
  await page.keyboard.press('Escape')
  // Opening the catalog in the middle of a wall ends it, so nothing is left half drawn.
  await canvas.focus()
  await page.keyboard.press('w')
  const wallFrom = await screenOf(-12, 0, 10)
  const wallTo = await screenOf(-9, 0, 10)
  await page.mouse.click(wallFrom.x, wallFrom.y)
  await page.mouse.move(wallTo.x, wallTo.y, { steps: 4 })
  await page.waitForTimeout(100)
  await page.keyboard.press('f')
  await page.waitForTimeout(100)
  const afterCatalog = await page.evaluate(() => ({ editing: window.__hb.editor.editing, catalog: window.__hb.editor.library.section?.id === 'living' }))
  check('Opening the furniture mid-wall ends the drawing', afterCatalog.catalog && !afterCatalog.editing, JSON.stringify(afterCatalog))
  await foldLibrary()
  await page.evaluate((text) => window.__hb.engine.load(text), beforeChain)
  await page.waitForTimeout(150)
  // A fast Level drag, let go before the next frame, still grades its whole path.
  await canvas.focus()
  await page.keyboard.press('l')
  await page.evaluate(() => {
    const set = (id, value) => {
      const input = document.getElementById(id)
      input.value = value
      input.dispatchEvent(new Event('input'))
      input.dispatchEvent(new Event('change'))
    }
    set('lot-height', '1')
    set('lot-radius', '0.5')
  })
  await page.click('#lot [data-grade="5"]')
  const fastFrom = await screenOf(4, 0, -9)
  const fastTo = await screenOf(12, 0, -9)
  await page.mouse.move(fastFrom.x, fastFrom.y)
  await page.mouse.down()
  await page.mouse.move(fastTo.x, fastTo.y)
  await page.mouse.up()
  await page.waitForTimeout(150)
  const fastLot = await lotState()
  const heightAt = (lot, x, z) => {
    if (!lot.terrain) return 0
    const cell = Math.max(0.5, Math.ceil(Math.max(lot.width, lot.depth) / 128 * 4 - 1e-4) / 4)
    const column = Math.round((x + lot.width / 2) / cell)
    const row = Math.round((z + lot.depth / 2) / cell)
    return lot.terrain.heights[row * lot.terrain.columns + column]
  }
  const along = [5, 6.5, 8, 9.5, 11].map((x) => heightAt(fastLot, x, -9))
  check('A fast Level drag grades its whole path', along.every((height) => height === 1000), along.join(', ') + ' mm')
  // Let go somewhere past the last move the page heard of: the stroke still reaches it.
  const releaseAt = async (from, moved, to) => {
    const [a, b, c] = [await screenOf(...from), await screenOf(...moved), await screenOf(...to)]
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y)
    await page.evaluate(([x, y]) => {
      document.querySelector('canvas').dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, bubbles: true }))
    }, [c.x, c.y])
    await page.mouse.up()
    await page.waitForTimeout(150)
  }
  await releaseAt([4, 0, -5], [6, 0, -5], [12, 0, -5])
  const levelled = await lotState()
  const released = [5, 8, 11].map((x) => heightAt(levelled, x, -5))
  await page.click('#lot [data-grade="4"]')
  await releaseAt([4, 0, -1], [6, 0, -1], [12, 0, -1])
  const slopeEnd = heightAt(await lotState(), 11.5, -1)
  check('Level and Slope strokes reach where the pointer is let go', released.every((height) => height === 1000) && slopeEnd > 700,
    `level ${released.join(', ')} mm; slope ${slopeEnd} mm near its end`)
  // A click let go where it was pressed grades under the brush only, even though the pad it raises meets the ray sooner.
  const flatLot = JSON.parse(beforeChain)
  delete flatLot.lot.terrain
  await page.evaluate((text) => window.__hb.engine.load(text), JSON.stringify(flatLot))
  await page.waitForTimeout(150)
  await page.evaluate(() => {
    const set = (id, value) => {
      const input = document.getElementById(id)
      input.value = value
      input.dispatchEvent(new Event('input'))
      input.dispatchEvent(new Event('change'))
    }
    set('lot-height', '4')
    set('lot-radius', '2.5')
  })
  await page.click('#lot [data-grade="5"]')
  const still = await screenOf(0, 0, -6)
  await page.mouse.move(still.x, still.y)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(150)
  const padLot = await lotState()
  const padCell = Math.max(0.5, Math.ceil(Math.max(padLot.width, padLot.depth) / 128 * 4 - 1e-4) / 4)
  let farthest = 0
  padLot.terrain?.heights.forEach((height, index) => {
    if (!height) return
    const x = -padLot.width / 2 + (index % padLot.terrain.columns) * padCell
    const z = -padLot.depth / 2 + Math.floor(index / padLot.terrain.columns) * padCell
    farthest = Math.max(farthest, Math.hypot(x, z + 6))
  })
  check('A click released where it was pressed grades only under the brush', padLot.terrain && farthest <= 2.5 + padCell, `graded out to ${farthest.toFixed(2)} m`)
  check('Strength is off for Level, which sets the height outright', await page.isDisabled('#lot-strength'))
  // A move shorter than the dab spacing, let go at once, still grades where it ended.
  await page.evaluate(() => {
    const input = document.getElementById('lot-radius')
    input.value = '0.5'
    input.dispatchEvent(new Event('input'))
  })
  const shortFrom = await screenOf(8, 0, 2)
  const shortTo = await screenOf(8.45, 0, 2)
  await page.mouse.move(shortFrom.x, shortFrom.y)
  await page.mouse.down()
  await page.mouse.move(shortTo.x, shortTo.y)
  await page.mouse.up()
  await page.waitForTimeout(150)
  const shortEnd = heightAt(await lotState(), 8.5, 2)
  check('A short move released at once grades where it ended', shortEnd >= 900, `${shortEnd} mm at its end`)
  // Adding a block puts the brush down, so editing it never joins a grading stroke.
  await canvas.focus()
  await page.keyboard.press('b')
  await page.waitForTimeout(150)
  check('Adding a block stops grading', !(await page.evaluate(() => window.__hb.editor.lot.grading)))
  await page.keyboard.press('Escape')
  await page.click('#lot-close')
  await page.evaluate((text) => window.__hb.engine.load(text), beforeChain)
  await page.waitForTimeout(150)
  const graded = await page.evaluate(() => window.__hb.serialize())
  const gradedReload = await page.evaluate((text) => {
    const result = window.__hb.engine.load(text)
    return { ok: result.ok, text: window.__hb.serialize() }
  }, graded)
  check('The graded, mown lot reloads exactly', gradedReload.ok && gradedReload.text === graded, `${graded.length} bytes`)

  // Decks: one drawn on a wall's ledger with the Deck tool stands free where it was when its wall is deleted; undo puts it back.
  const deckHouse = {
    schema: 5, units: 'm', name: 'Deck check', lot: { width: 30, depth: 24 }, nextId: 5,
    objects: [[[-4, -3], [4, -3]], [[4, -3], [4, 3]], [[4, 3], [-4, 3]], [[-4, 3], [-4, -3]]].map(([a, b], i) => (
      { id: i + 1, kind: 'wall', level: 0, a, b, height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' })),
  }
  await page.evaluate((text) => window.__hb.engine.load(text), JSON.stringify(deckHouse))
  await page.evaluate(() => { window.__hb.engine.setCamera({ yaw: 3.3, pitch: 0.45, distance: 16, target: [0, 0.5, -4] }); window.__hb.engine.flush() })
  await page.selectOption('#wall-view', 'Full')
  await page.waitForTimeout(400)
  await canvas.focus()
  await page.keyboard.press('k')
  check('K picks the deck tool', await waitFor((st) => st.tool === 'deck', 2000, 'deck tool').catch(() => false))
  const deckFrom = await screenOf(0, 0, -3.1)
  const deckTo = await screenOf(2, 0, -6.5)
  await page.mouse.move(deckFrom.x, deckFrom.y, { steps: 4 })
  await page.mouse.down()
  await page.mouse.move(deckTo.x, deckTo.y, { steps: 8 })
  await page.mouse.up()
  await waitFor((st) => st.objectCount === 5, 5000, 'deck')
  const deckBuilt = (await plan()).find((object) => object.kind === 'deck')
  check('The deck tool builds a deck on a ledger on the wall clicked, out from its outside face',
    deckBuilt?.house?.length === 1 && deckBuilt.outline.length === 4 && Math.abs(deckBuilt.depth - 3.4) < 0.05 && Math.abs(deckBuilt.width - 2) < 0.05,
    JSON.stringify(deckBuilt))
  check('A deck at ground-floor height has stairs and no railings', deckBuilt?.stairs && !deckBuilt.house.includes(deckBuilt.stairs.edge) && deckBuilt.railings.length === 0, JSON.stringify(deckBuilt?.stairs))
  await page.keyboard.press('Escape')
  const deckFields = await page.evaluate(() => [...document.querySelectorAll('#inspector [data-label]')].map((element) => element.dataset.label))
  check('The inspector shows the deck\'s height, boards, railings, stairs and lights', ['Deck height (m)', 'Board angle (°)', 'Railings on the open sides', 'Stairs', 'Step lights'].every((label) => deckFields.includes(label)),
    deckFields.join(', '))
  await page.screenshot({ path: join(outDir, '12-deck.png') })
  await page.evaluate(() => { window.__hb.editor.select(1) })
  await page.waitForTimeout(100)
  await page.evaluate(() => window.__hb.editor.deleteSelection())
  await waitFor((st) => st.objectCount === 4, 3000, 'wall deleted')
  const freed = (await plan()).find((object) => object.kind === 'deck')
  const samePlace = (deck) => deck && JSON.stringify([deck.position, deck.yaw, deck.outline]) === JSON.stringify([deckBuilt.position, deckBuilt.yaw, deckBuilt.outline])
  check('Deleting its wall leaves the deck standing free where it was', samePlace(freed), JSON.stringify(freed))
  await page.keyboard.press('Control+z')
  await waitFor((st) => st.objectCount === 5, 3000, 'undo wall delete')
  const back = (await plan()).find((object) => object.kind === 'deck')
  check('Undo puts the wall back with the deck on its ledger', samePlace(back) && JSON.stringify(back.house) === JSON.stringify(deckBuilt.house), JSON.stringify(back))
  const deckDoc = await page.evaluate(() => window.__hb.serialize())
  const deckReload = await page.evaluate((text) => { window.__hb.engine.load(text); return window.__hb.serialize() }, deckDoc)
  check('A document with a deck reloads exactly', deckReload === deckDoc, `${deckDoc.length} bytes`)

  // Pools: drawn by dragging across open ground beside a house, kept clear of it, rendered by day and at dusk.
  const poolHouse = { ...deckHouse, name: 'Pool check', schema: 9 }
  await page.evaluate((text) => window.__hb.engine.load(text), JSON.stringify(poolHouse))
  await page.selectOption('#wall-view', 'Full')
  await page.evaluate(() => { window.__hb.engine.setCamera({ yaw: 0.35, pitch: 0.55, distance: 17, target: [0, 0, 6] }); window.__hb.engine.flush() })
  await page.waitForTimeout(400)
  await canvas.focus()
  await page.keyboard.press('q')
  check('Q picks the pool tool', await waitFor((st) => st.tool === 'pool', 2000, 'pool tool').catch(() => false))
  const poolFrom = await screenOf(-4.5, 0, 5)
  const poolTo = await screenOf(4.5, 0, 9)
  await page.mouse.move(poolFrom.x, poolFrom.y)
  await page.mouse.down()
  await page.mouse.move(poolTo.x, poolTo.y, { steps: 12 })
  await page.mouse.up()
  await waitFor((st) => st.objectCount === 5, 5000, 'pool')
  const poolBuilt = (await plan()).find((object) => object.kind === 'pool')
  check('Dragging with the pool tool builds a 9 × 4 m pool with steps and lights between the corners dragged',
    poolBuilt && Math.abs(poolBuilt.length - 9) < 0.06 && Math.abs(poolBuilt.width - 4) < 0.06 && Math.abs(poolBuilt.position[0]) < 0.06 &&
      Math.abs(poolBuilt.position[1] - 7) < 0.06 && poolBuilt.features.includes('steps') && poolBuilt.features.includes('lights'),
    JSON.stringify(poolBuilt))
  const poolFields = await page.evaluate(() => [...document.querySelectorAll('#inspector [data-label]')].map((element) => element.dataset.label))
  check('The inspector shows the pool\'s shape, depths, features and finishes',
    ['Shape', 'Shallow end (m)', 'Deep end (m)', 'Entry steps', 'Underwater lights', 'Interior', 'Waterline tile', 'Coping'].every((label) => poolFields.includes(label)),
    poolFields.join(', '))
  const poolFrame = await status()
  check('The pool draws without GPU errors', poolFrame.errors.length === 0, JSON.stringify(poolFrame.errors))
  await chooseView('#sky', 'simple')
  await page.evaluate(() => window.__hb.engine.setSun(215, 38))
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(outDir, '14-pool-day.png') })
  // Every shape builds and draws.
  for (const shape of ['rounded', 'oval', 'kidney']) {
    const id = poolBuilt.id
    await page.evaluate(({ id, shape }) => {
      const record = window.__hb.editor.plan().records.find((r) => r.id === id)
      const style = { rectangle: 0, rounded: 1, oval: 2, kidney: 3 }[shape]
      window.__hb.engine.begin('shape')
      window.__hb.engine.update({ ...record, style, a: [style === 1 ? 1.2 : 0, record.a[1]], flags: 7 })
      window.__hb.engine.commit()
      window.__hb.engine.flush()
    }, { id, shape })
    await page.waitForTimeout(500)
    const shaped = (await plan()).find((object) => object.kind === 'pool')
    await page.screenshot({ path: join(outDir, `14-pool-${shape}.png`) })
    check(`The pool turns ${shape} with a ladder, and draws`, shaped?.shape === shape && shaped.features.includes('ladder') && (await status()).errors.length === 0, JSON.stringify(shaped?.shape))
  }
  await page.evaluate(() => window.__hb.engine.setSun(250, -2))
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(outDir, '15-pool-dusk.png') })
  // Dragged into the house, a pool stops at its wall.
  await canvas.focus()
  const intoFrom = await screenOf(-6, 0, 10.5)
  const intoTo = await screenOf(-2, 0, 1)
  await page.mouse.move(intoFrom.x, intoFrom.y)
  await page.mouse.down()
  await page.mouse.move(intoTo.x, intoTo.y, { steps: 12 })
  await page.mouse.up()
  await waitFor((st) => st.objectCount === 6, 5000, 'second pool')
  const pools = (await plan()).filter((object) => object.kind === 'pool')
  const kept = pools.find((object) => object.id !== poolBuilt.id)
  const keptNear = kept ? kept.position[1] - (Math.abs(Math.cos((kept.yaw * Math.PI) / 180)) * kept.width + Math.abs(Math.sin((kept.yaw * Math.PI) / 180)) * kept.length) / 2 - kept.coping : 0
  check('A pool dragged into the house is trimmed so its coping stays outside the wall', kept && keptNear >= 3.09, `${JSON.stringify(kept)}, coping reaches z = ${keptNear.toFixed(3)}`)
  await page.keyboard.press('Escape')
  const poolDoc = await page.evaluate(() => window.__hb.serialize())
  const poolReload = await page.evaluate((text) => { window.__hb.engine.load(text); return window.__hb.serialize() }, poolDoc)
  check('A document with pools reloads exactly', poolReload === poolDoc, `${poolDoc.length} bytes`)
  // The paths below carry on from the deck document, in the view it was left in.
  await page.evaluate((text) => window.__hb.engine.load(text), deckDoc)
  await page.evaluate(() => { window.__hb.engine.setCamera({ yaw: 3.3, pitch: 0.45, distance: 16, target: [0, 0.5, -4] }); window.__hb.engine.flush() })
  await page.waitForTimeout(300)

  // Paths: the Path tool draws a pathJoined, curved run on the ground; the inspector's preset changes the whole run as one step.
  await page.evaluate(() => { window.__hb.engine.setCamera({ yaw: 0, pitch: 1.2, distance: 26, target: [0, 0, 6] }); window.__hb.engine.flush() })
  await page.waitForTimeout(300)
  await canvas.focus()
  await page.keyboard.press('p')
  check('P picks the path tool', await waitFor((st) => st.tool === 'path', 2000, 'path tool').catch(() => false))
  await page.keyboard.press('c')
  const pathsBefore = (await plan()).length
  await clickWorld(-8, 0, 6)
  await clickWorld(-2, 0, 9)
  await clickWorld(4, 0, 6)
  await page.keyboard.press('Enter')
  await waitFor((st) => st.objectCount === pathsBefore + 2, 5000, 'path segments')
  const pathRun = (await plan()).filter((object) => object.kind === 'path')
  const pathJoined = pathRun.length === 2 && Math.hypot(pathRun[0].b[0] - pathRun[1].a[0], pathRun[0].b[1] - pathRun[1].a[1]) < 0.02
  check('The path tool draws pathJoined segments where clicked', pathJoined && Math.abs(pathRun[0].a[0] + 8) < 0.1 && Math.abs(pathRun[1].b[0] - 4) < 0.1, JSON.stringify(pathRun))
  check('With curves on, the segments bend into one smooth curve', pathRun.length === 2 && pathRun[0].bend > 0.3 && pathRun[1].bend > 0.3, JSON.stringify(pathRun.map((path) => path.bend)))
  await page.keyboard.press('Escape')
  await page.evaluate((id) => window.__hb.editor.select(id), pathRun[0].id)
  await waitFor((st) => st.selected === pathRun[0].id, 2000, 'path selected')
  const pathFields = await page.evaluate(() => [...document.querySelectorAll('#inspector [data-label]')].map((element) => element.dataset.label))
  check('The inspector shows the path\'s preset, width, curve, paving and edging', ['Preset', 'Width (m)', 'Curve (m)', 'Paving', 'Edging'].every((label) => pathFields.includes(label)), pathFields.join(', '))
  await page.selectOption('#inspector select[data-label="Preset"]', { label: 'Driveway, asphalt with concrete curbs' })
  await page.waitForTimeout(300)
  const pathDrive = (await plan()).filter((object) => object.kind === 'path')
  check('A preset changes every pathJoined segment', pathDrive.every((path) => path.width === 3.6 && path.finish === 'asphalt' && path.edging === 'curb'), JSON.stringify(pathDrive))
  await page.screenshot({ path: join(outDir, '13-path.png') })
  await page.evaluate(() => window.__hb.editor.undo())
  await page.waitForTimeout(200)
  const pathUndone = (await plan()).filter((object) => object.kind === 'path')
  check('Undo puts the whole run back in one step', pathUndone.every((path) => path.width === 1.2 && path.finish === 'concrete-light'), JSON.stringify(pathUndone.map((path) => path.width)))
  // Undo straight after a segment, without moving the pointer, ends the chain: the next click starts a new path.
  await canvas.focus()
  await page.keyboard.press('p')
  const chainStartCount = (await plan()).length
  await clickWorld(8, 0, 10)
  await clickWorld(12, 0, 10)
  await waitFor((st) => st.objectCount === chainStartCount + 1, 3000, 'one segment')
  await page.evaluate(() => window.__hb.editor.undo())
  await waitFor((st) => st.objectCount === chainStartCount, 3000, 'segment undone')
  await clickWorld(12, 0, 5)
  await page.waitForTimeout(200)
  const chainAfterUndo = await status()
  check('Undo mid-chain ends it, so the next click starts afresh', chainAfterUndo.objectCount === chainStartCount && (await plan()).length === chainStartCount, JSON.stringify(chainAfterUndo.objectCount))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const pathDoc = await page.evaluate(() => window.__hb.serialize())
  const pathReload = await page.evaluate((text) => { window.__hb.engine.load(text); return window.__hb.serialize() }, pathDoc)
  check('A document with paths reloads exactly', pathReload === pathDoc, `${pathDoc.length} bytes`)


  if (withAccount) {
    // One stable local QA account, created on first use with a random password kept in the git-ignored
    // .homebuilder-qa/ folder (new accounts per run trip the site's daily sign-up limit). Its grant is revoked
    // first so the refusal check always runs against an account without access.
    const accountFile = join(root, '.homebuilder-qa', 'qa-account.json')
    const { username, password } = existsSync(accountFile)
      ? JSON.parse(readFileSync(accountFile, 'utf8'))
      : { username: `hbqa_${randomBytes(4).toString('hex')}`, password: randomBytes(12).toString('hex') }
    writeFileSync(accountFile, JSON.stringify({ username, password }))
    const d1 = (sql) => {
      const file = join(outDir, 'account.sql')
      writeFileSync(file, sql)
      execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['wrangler', 'd1', 'execute', 'thelibrary-db', '--local', '--file', file],
        { cwd: root, stdio: 'ignore', shell: process.platform === 'win32', env: { ...process.env, CI: 'true' } })
    }
    d1(`UPDATE users SET pages = '[]' WHERE username = '${username}';\n`)
    const login = await page.evaluate(async ({ username, password }) => {
      const response = await fetch('/api/pool-account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'login', username, password }) })
      return response.status
    }, { username, password })
    check('Local test account signs in', login === 200, `status ${login}`)
    const denied = await page.evaluate(async (document) => {
      const response = await fetch('/api/homebuilder-projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', document }) })
      return response.status
    }, savedDoc)
    check('Saving is refused without the module grant', denied === 403, `status ${denied}`)
    d1(`UPDATE users SET pages = '["module:homebuilder"]' WHERE username = '${username}';\n`)
    await page.reload()
    await waitFor((st) => st.state === 'ready' && st.account.allowed, 30000, 'granted account')
    check('A draft written signed out is not offered to the signed-in account', !(await page.isVisible('#recovery')))

    // The real site: the hub mounts the private module in its iframe once the account holds the grant.
    const hub = await context.newPage()
    const hubErrors = []
    hub.on('pageerror', (error) => hubErrors.push(String(error)))
    await hub.goto(new URL('/#module-homebuilder', url).href)
    const frameHandle = await hub.waitForSelector('iframe[src*="homebuilder"]', { timeout: 30000 }).catch(async (error) => {
      await hub.screenshot({ path: join(outDir, 'hub-failure.png') })
      throw error
    })
    const frame = await frameHandle.contentFrame()
    await frame.waitForFunction(() => window.__hb?.state === 'ready' || window.__hb?.state === 'failed', null, { timeout: 30000 })
    const inHub = await frame.evaluate(() => ({ state: window.__hb.state, errors: window.__hb.errors.length, width: window.__hb.width, height: window.__hb.height }))
    await hub.screenshot({ path: join(outDir, 'hub.png') })
    check('The site hub mounts Home Builder in its iframe and WebGPU starts', inHub.state === 'ready' && inHub.errors === 0 && hubErrors.length === 0,
      `${inHub.state}, ${inHub.width}×${inHub.height}, ${inHub.errors} validation errors, ${hubErrors.length} page errors`)
    await hub.close()
    await page.setInputFiles('#import-file', exportPath)
    await waitFor((st) => st.objectCount === 2, 5000, 'import before save')
    await page.click('#btn-save')
    await waitFor((st) => st.saved && st.projectId, 10000, 'account save')
    const projectId = (await status()).projectId
    check('Save writes the project to the account', Boolean(projectId), `id ${projectId}`)
    const saveText = await page.textContent('#save-status')
    await page.reload()
    await waitFor((st) => st.state === 'ready' && st.account.allowed, 30000, 'reload after save')
    check('No recovery banner after a clean save', !(await page.isVisible('#recovery')), saveText ?? '')
    await page.click('#btn-open')
    await page.waitForSelector('#project-list li button.open', { timeout: 10000 })
    await page.click('#project-list li button.open')
    await waitFor((st) => st.objectCount === 2 && st.projectId === projectId, 10000, 'reopen')
    const reopened = await page.evaluate(() => window.__hb.serialize())
    check('Reload → open from account restores the document exactly', reopened === saved)

    // The server refuses a save from a page opened under another account, and never turns an update of a
    // missing project into a new one.
    const guarded = await page.evaluate(async (document) => {
      const post = (body) => fetch('/api/homebuilder-projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status)
      const key = window.__hb.account.accountKey
      const other = '0'.repeat(32)
      const ids = (await (await fetch(`/api/homebuilder-projects?account=${key}`)).json()).projects.map((p) => p.id)
      return {
        listOther: (await fetch(`/api/homebuilder-projects?account=${other}`)).status,
        openOther: (await fetch(`/api/homebuilder-projects?account=${other}&id=${ids[0]}`)).status,
        deleteOther: await post({ action: 'delete', id: ids[0], accountKey: other }),
        stillThere: (await (await fetch(`/api/homebuilder-projects?account=${key}`)).json()).projects.length === ids.length,
        otherAccount: await post({ action: 'save', accountKey: other, document }),
        missingProject: await post({ action: 'save', id: 'f'.repeat(32), accountKey: key, document }),
      }
    }, savedDoc)
    check('A save from a page opened under another account is refused', guarded.otherAccount === 409, `status ${guarded.otherAccount}`)
    check('List, open and delete from a page opened under another account are refused', guarded.listOther === 409 && guarded.openOther === 409 && guarded.deleteOther === 409 && guarded.stillThere,
      `list ${guarded.listOther}, open ${guarded.openOther}, delete ${guarded.deleteOther}`)
    check('Saving to a project that is not in the account is an error, not a new project', guarded.missingProject === 404, `status ${guarded.missingProject}`)

    // An Open whose response arrives after the dialog was closed and the document edited is ignored.
    let releaseOpen = () => {}
    const heldOpen = new Promise((resolve) => { releaseOpen = resolve })
    await page.route('**/api/homebuilder-projects?id=*', async (route) => {
      const response = await route.fetch()
      await heldOpen
      await route.fulfill({ response }).catch(() => {})
    })
    await page.click('#btn-open')
    await page.waitForSelector('#project-list li button.open', { timeout: 10000 })
    await page.click('#project-list li button.open')
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.__hb.editor.addBlock())
    const beforeLate = await status()
    releaseOpen()
    await page.waitForTimeout(800)
    await page.unroute('**/api/homebuilder-projects?id=*')
    const afterLate = await status()
    check('A late Open response does not replace newer work', afterLate.objectCount === beforeLate.objectCount && afterLate.revision === beforeLate.revision && !afterLate.saved,
      `${beforeLate.objectCount} → ${afterLate.objectCount} objects`)

    // A save that finishes after another document was opened must not hand its id to that document.
    const countBeforeSlow = (await status()).objectCount
    await page.evaluate(() => window.__hb.editor.addBlock())
    await waitFor((st) => st.objectCount === countBeforeSlow + 1 && !st.saved, 5000, 'edit before slow save')
    let releaseSave = () => {}
    const held = new Promise((resolve) => { releaseSave = resolve })
    await page.route('**/api/homebuilder-projects', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const response = await route.fetch()
      await held
      await route.fulfill({ response })
    })
    await page.click('#btn-save')
    await page.click('#btn-new')
    await waitFor((st) => st.objectCount === 0, 5000, 'new during save')
    releaseSave()
    await page.waitForFunction(() => !document.querySelector('#save-status')?.textContent?.startsWith('Saving'), null, { timeout: 10000 })
    await page.unroute('**/api/homebuilder-projects')
    const afterSlow = await status()
    check('A slow save does not attach its project to the newly opened document', afterSlow.projectId === null && afterSlow.objectCount === 0,
      `projectId ${afterSlow.projectId}; ${await page.textContent('#save-status')}`)

    // A draft written under this account is never offered once signed out.
    await page.evaluate(() => window.__hb.editor.addBlock())
    await waitFor((st) => st.objectCount === 1 && !st.saved, 5000, 'edit before sign-out')
    await page.waitForTimeout(1600)
    // Drop the signed-out draft left by the earlier steps so the only draft is this account's.
    await page.evaluate(() => localStorage.removeItem('tl-homebuilder-recovery:anonymous'))
    const draftKeys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('tl-homebuilder-recovery')))
    const other = await page.evaluate(async (id) => {
      await fetch('/api/pool-account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) })
      return (await fetch(`/api/homebuilder-projects?id=${id}`)).json()
    }, projectId)
    await page.reload()
    await waitFor((st) => st.state === 'ready' && st.account.reachable && !st.account.signedIn, 30000, 'reload signed out')
    await page.waitForTimeout(300)
    check('An account draft is not offered after signing out', draftKeys.some((key) => /:[0-9a-f]{32}$/.test(key)) && !(await page.isVisible('#recovery')),
      draftKeys.join(', '))
    check('Signed-out reads cannot see the project', other.signedIn === false && !other.project, JSON.stringify(other).slice(0, 80))
  }

  s = await status()
  check('No WebGPU validation errors during the run', s.errors.length === 0, s.errors.slice(0, 3).join(' | '))
  check('No page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
} catch (error) {
  fatal = String(error?.stack ?? error)
  check('Smoke run completed', false, fatal)
  await page.screenshot({ path: join(outDir, 'failure.png') }).catch(() => {})
} finally {
  const report = { url, when: new Date().toISOString(), gpu: gpuInfo, browser: browser.version(), results, perf: results.perf ?? null, consoleErrors, missingResources, fatal }
  writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  await browser.close()
  const failed = results.filter((result) => !result.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed. Evidence: ${outDir}`)
  process.exitCode = failed ? 1 : 0
}
