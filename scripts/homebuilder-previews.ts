#!/usr/bin/env node
/**
 * Home Builder's preview pictures: every card of the library, rendered by the real engine in Chrome and packed into sheets in
 * public/modules/homebuilder/previews/ with their places in modules-src/homebuilder/shared/previews.json. Commit both.
 *
 *   pnpm homebuilder:page                                      (serves the page; keep it running)
 *   pnpm homebuilder:previews [--only=door:,item:sofa] [--workers=3] [--quality=high]
 *   pnpm homebuilder:previews --check                          every card has a picture
 *
 * --only draws just the cards whose ids start with one of the prefixes; the rest come from the last run's pictures in
 * .homebuilder-build/previews/. Needs a GPU, like the smoke test.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import type { Page } from 'playwright'
import sharp from 'sharp'
import { catalog } from '../modules-src/homebuilder/client/editor/catalog'
import { deckDefaults, deckPresetSettings, deckPresets, deckRecord } from '../modules-src/homebuilder/client/editor/deck'
import { finishIndexOf } from '../modules-src/homebuilder/client/editor/finishes'
import type { FinishKey } from '../modules-src/homebuilder/client/editor/finishes'
import { sections } from '../modules-src/homebuilder/client/editor/library'
import type { Entry } from '../modules-src/homebuilder/client/editor/library'
import { defaultPath, pathPresets, presetSettings } from '../modules-src/homebuilder/client/editor/path'
import { fenceRecord, fenceSettings, placedRecord } from '../modules-src/homebuilder/client/editor/placed'
import { defaultOpening, defaultWall } from '../modules-src/homebuilder/client/editor/plan'
import { defaultPool } from '../modules-src/homebuilder/client/editor/pool'
import { ObjectKind, WallView, emptyRecord } from '../modules-src/homebuilder/client/wasm/Protocol'
import type { ObjectRecord } from '../modules-src/homebuilder/client/wasm/Protocol'

const root = resolve(import.meta.dirname, '..')
const rawDir = join(root, '.homebuilder-build/previews')
const outDir = join(root, 'public/modules/homebuilder/previews')
const jsonPath = join(root, 'modules-src/homebuilder/shared/previews.json')
const WIDTH = 208
const HEIGHT = 156
const COLUMNS = 10
const ROWS = 9
/** The view is drawn this much larger than a card, then cut to size. */
const VIEW = { width: 832, height: 624 }
const FOV = 0.75
const SETTLE_FRAMES = 14

const argument = (name: string, fallback: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ?? fallback
const url = argument('url', 'http://localhost:4178/modules/homebuilder.html')

type Camera = { yaw: number; pitch: number; distance: number; target: [number, number, number] }
type Shot = { id: string; records: ObjectRecord[]; view: number; camera: Camera; roof?: number; sun?: number }

const pictureId = (entry: Entry) => (entry.choice.type === 'paint' ? `finish:${entry.id.split(':')[2]}` : entry.id)
const fileOf = (id: string) => join(rawDir, `${id.replace(/[^a-z0-9-]+/gi, '_')}.png`)
const finish = (key: FinishKey) => finishIndexOf(key)

/** The camera that fits a thing of this size, seen from the front and a little above. */
function framed(size: readonly number[], middle: number, yaw = 0.55, pitch = 0.3, room = 1.12): Camera {
  const radius = Math.hypot(size[0], size[1], size[2]) / 2
  return { yaw, pitch, distance: Math.max(0.35, (radius / Math.sin(FOV / 2)) * room), target: [0, middle, 0] }
}

/** A room whose far walls stand `back` behind the thing and whose near ones are behind the camera, cut away. */
function room(back: number, camera: Camera): ObjectRecord[] {
  const near = Math.max(1.2, camera.distance) + 1.5
  const corners: [number, number][] = [[-back, -back], [near, -back], [near, near], [-back, near]]
  return corners.map((corner, index) => ({ ...defaultWall(0, corner, corners[(index + 1) % 4]), finish3: finish('drywall-white') }))
}

const outdoorCategories = ['Trees', 'Shrubs', 'Flowers', 'Rocks', 'Garden', 'Patio']

function shotOf(entry: Entry): Shot | null {
  const { choice, id } = entry
  if (choice.type === 'opening') {
    const kind = choice.tool === 'window' ? ObjectKind.Window : ObjectKind.Door
    const wall = { ...defaultWall(0, [-4, 0], [4, 0]), finish: finish(choice.tool === 'garage' ? 'brick-red' : 'siding-white') }
    const opening = defaultOpening(kind, 1, 4, choice.style)
    if (choice.tool === 'door') opening.finish = finish(choice.style % 3 === 0 ? 'wood-oak' : choice.style % 3 === 1 ? 'wood-walnut' : 'trim-white')
    if (choice.tool === 'garage' && choice.style % 2) opening.finish = finish('wood-cedar')
    return { id, records: [wall, opening], view: WallView.Full, camera: { ...framed([opening.size[0], opening.size[1], 0.2], opening.position[1] + opening.size[1] / 2, 0.38, 0.06, 0.95) }, sun: 78 }
  }
  if (choice.type === 'roof') return { id, records: [[-4, -3], [4, -3], [4, 3], [-4, 3]].map((corner, index, all) => defaultWall(0, corner as [number, number], all[(index + 1) % 4] as [number, number])), view: WallView.Full, roof: choice.style, camera: framed([8, 6, 6], 2.6, 0.6, 0.32, 0.95) }
  if (choice.type === 'place') {
    const record = placedRecord(choice.kind, choice.style, choice.planting)
    if (choice.kind === ObjectKind.Rug) {
      const camera = framed([record.size[0], 0.1, record.size[2]], 0, 0.5, 0.75, 1)
      return { id, records: [...room(2.6, camera), record], view: WallView.Cutaway, camera }
    }
    if (choice.kind === ObjectKind.Stairs) {
      const camera = framed([record.size[0], 3, record.size[2]], 1.5, 0.75, 0.25, 0.9)
      return { id, records: [...room(3.4, camera), record], view: WallView.Cutaway, camera }
    }
    const tall = choice.kind === ObjectKind.Bed ? 0.8 : record.size[1]
    return { id, records: [record], view: WallView.Full, camera: framed([record.size[0], tall, record.size[2]], tall * 0.45, 0.55, choice.kind === ObjectKind.Bed ? 0.45 : 0.24, 1) }
  }
  if (choice.type === 'item') {
    const model = catalog[choice.index]
    const record: ObjectRecord = { ...emptyRecord(ObjectKind.Item), model: model.index, size: [...model.size] }
    if (outdoorCategories.includes(model.category) && model.mount !== 'wall') return { id, records: [record], view: WallView.Full, camera: framed(model.size, model.size[1] / 2, 0.5, 0.2, model.category === 'Trees' ? 0.8 : 1) }
    if (model.mount === 'wall') {
      const wall = { ...defaultWall(0, [-3, 0], [3, 0]), finish2: finish('drywall-white') }
      return { id, records: [wall, { ...record, host: 1, position: [3, 1.2, 1] }], view: WallView.Full, camera: { ...framed(model.size, 1.2 + model.size[1] / 2, 0.35, 0.05, 1.05) } }
    }
    if (model.mount === 'ceiling') {
      const camera = framed(model.size, 3 - model.size[1] / 2, 0.5, 0.02, 1.05)
      return { id, records: [...room(2.2, camera), { ...record, position: [0, Math.max(0, 3 - model.size[1]), 0] }], view: WallView.Cutaway, camera }
    }
    const camera = framed(model.size, model.size[1] / 2, 0.5, 0.28, 1)
    return { id, records: [...room(Math.max(model.size[0], model.size[2]) * 0.5 + 0.8, camera), record], view: WallView.Cutaway, camera }
  }
  if (choice.type === 'fence') return { id, records: [fenceRecord(fenceSettings(choice.style), [-2.4, 0], [2.4, 0])], view: WallView.Full, camera: { yaw: 0.45, pitch: 0.16, distance: 4.6, target: [0, 0.75, 0] } }
  if (choice.type === 'deck') return { id, records: [deckDefaults({ ...deckRecord(deckPresetSettings(deckPresets[choice.preset])), position: [0, 0.8, 0], size: [3.6, 0, 3] })], view: WallView.Full, camera: { yaw: 0.6, pitch: 0.42, distance: 6.6, target: [0, 0.7, 0.2] } }
  if (choice.type === 'path') return { id, records: [defaultPath(presetSettings(pathPresets[choice.preset]), [0, -7], [0, 7])], view: WallView.Full, camera: { yaw: 0.4, pitch: 0.5, distance: Math.max(3.2, pathPresets[choice.preset].width * 1.9), target: [0, 0, 0] } }
  if (choice.type === 'pool') return { id, records: [defaultPool(choice.shape)], view: WallView.Full, camera: { yaw: 0.5, pitch: 0.6, distance: 11, target: [0, 0, 0] } }
  return null
}

type Hook = {
  engine: { newDocument(w: number, d: number): void; create(record: ObjectRecord): number; autoRoof(level: number, style: number): ObjectRecord[]; flush(): void; setView(mode: number, level: number): void; setCamera(camera: Camera): void; viewProjection(): Float32Array; setSun(turn: number, height: number): void }
  assets: { poll(): void; pending(): number; report(): { failed: string[] } }
  frames: number
  objectCount: number
  state: string
  errors: string[]
}
const hook = () => (window as unknown as { __hb: Hook }).__hb

/** Waits until nothing is loading and the picture has settled (temporal anti-aliasing blends over several frames). */
async function settled(page: Page) {
  await page.waitForFunction((frames) => {
    const hb = (window as unknown as { __hb: Hook; __quiet?: number }).__hb
    const state = window as unknown as { __quiet?: number }
    // Asked every frame rather than at the page's own pace: a model's textures are only wanted once the model is drawn.
    hb.assets.poll()
    if (hb.assets.pending() > 0) state.__quiet = undefined
    else state.__quiet ??= hb.frames
    return state.__quiet !== undefined && hb.frames - state.__quiet >= frames
  }, SETTLE_FRAMES, { timeout: 60_000, polling: 30 })
}

async function openPage(context: Awaited<ReturnType<typeof browserContext>>): Promise<Page> {
  const page = await context.newPage()
  page.on('pageerror', (error) => console.error('page error:', String(error)))
  await page.goto(`${url}?quality=${argument('quality', 'high')}`)
  await page.waitForFunction(() => (window as unknown as { __hb?: Hook }).__hb?.state === 'ready', undefined, { timeout: 60_000 })
  await page.addStyleTag({ content: '.panel,#room-labels,#guides,#tool-status,#measure{display:none!important}' })
  return page
}

async function browserContext() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-unsafe-webgpu'] })
  return browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 })
}

async function build(page: Page, shot: Shot) {
  return page.evaluate((what) => {
    const hb = (window as unknown as { __hb: Hook; __quiet?: number }).__hb
    ;(window as unknown as { __quiet?: number }).__quiet = undefined
    hb.engine.newDocument(60, 60)
    hb.engine.flush()
    const before = hb.objectCount
    for (const record of what.records) hb.engine.create(record)
    hb.engine.flush()
    if (what.roof !== undefined) for (const roof of hb.engine.autoRoof(0, what.roof)) hb.engine.create(roof)
    hb.engine.setView(what.view, 0)
    hb.engine.setCamera(what.camera)
    hb.engine.setSun(what.sun ?? 50, 38)
    hb.engine.flush()
    return hb.objectCount - before
  }, shot)
}

async function draw(page: Page, shot: Shot) {
  const made = await build(page, shot)
  if (made < shot.records.length) console.warn(`${shot.id}: the engine kept ${made} of ${shot.records.length} objects`)
  // Loading starts a few frames after the engine asks for what the scene needs.
  await page.waitForTimeout(120)
  await settled(page)
  const image = await page.locator('#view').screenshot({ type: 'png' })
  // The camera comes no closer than 1.2 m, so small things are cut out of the middle of the picture.
  const share = Math.min(1, shot.camera.distance / 1.2)
  const width = Math.round(VIEW.width * share)
  const height = Math.round(VIEW.height * share)
  await sharp(image).extract({ left: (VIEW.width - width) >> 1, top: (VIEW.height - height) >> 1, width, height }).resize(WIDTH, HEIGHT, { kernel: 'lanczos3' }).png().toFile(fileOf(shot.id))
}

/** Finishes are drawn many at once: a grid of slabs seen from almost straight above, each cut out of the picture. */
async function drawFinishes(page: Page, keys: FinishKey[]) {
  const pitch = 1.7
  const across = 5
  const down = 4
  for (let from = 0; from < keys.length; from += across * down) {
    const batch = keys.slice(from, from + across * down)
    const spot = (index: number): [number, number] => [((index % across) - (across - 1) / 2) * pitch, (Math.floor(index / across) - (down - 1) / 2) * pitch]
    const records = batch.map((key, index): ObjectRecord => ({ ...emptyRecord(ObjectKind.Block), position: [spot(index)[0], 0, spot(index)[1]], size: [1.6, 0.4, 1.6], finish: finish(key) }))
    await build(page, { id: 'finishes', records, view: WallView.Full, camera: { yaw: 0, pitch: 1.45, distance: 9.4, target: [0, 0.4, 0] } })
    await page.waitForTimeout(150)
    await settled(page)
    const matrix = await page.evaluate(() => Array.from((window as unknown as { __hb: Hook }).__hb.engine.viewProjection()))
    const image = await page.locator('#view').screenshot({ type: 'png' })
    const project = (x: number, z: number) => {
      const [cx, cy, , cw] = [0, 1, 2, 3].map((row) => matrix[row] * x + matrix[4 + row] * 0.4 + matrix[8 + row] * z + matrix[12 + row])
      return [((cx / cw) * 0.5 + 0.5) * VIEW.width, (0.5 - (cy / cw) * 0.5) * VIEW.height]
    }
    await Promise.all(batch.map(async (key, index) => {
      const [x, z] = spot(index)
      const [left, top] = project(x - 0.7, z - 0.52)
      const [right, bottom] = project(x + 0.7, z + 0.52)
      await sharp(image).extract({ left: Math.round(left), top: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) }).resize(WIDTH, HEIGHT, { fit: 'cover', kernel: 'lanczos3' }).png().toFile(fileOf(`finish:${key}`))
    }))
  }
}

const cards = [...new Map(sections.flatMap((section) => section.entries).map((entry) => [pictureId(entry), entry])).entries()]

if (process.argv.includes('--check')) {
  const { cards: places } = JSON.parse(readFileSync(jsonPath, 'utf8')) as { cards: Record<string, number[]> }
  const missing = cards.map(([id]) => id).filter((id) => !places[id])
  if (missing.length) {
    console.error(`${missing.length} library cards have no picture. Run pnpm homebuilder:previews and commit the result.\n${missing.join('\n')}`)
    process.exit(1)
  }
  console.log(`All ${cards.length} library cards have a picture.`)
  process.exit(0)
}

mkdirSync(rawDir, { recursive: true })
const only = argument('only', '').split(',').filter(Boolean)
const wanted = cards.filter(([id]) => (only.length ? only.some((prefix) => id.startsWith(prefix)) : true))
const shots = wanted.map(([, entry]) => shotOf(entry)).filter((shot): shot is Shot => shot !== null)
const swatches = wanted.filter(([id]) => id.startsWith('finish:')).map(([id]) => id.slice(7) as FinishKey)
const started = Date.now()
const context = await browserContext()
const workers = Math.max(1, Math.min(6, Number(argument('workers', '4'))))
let next = 0
await Promise.all(Array.from({ length: shots.length ? Math.min(workers, shots.length) : 0 }, async (_, worker) => {
  const page = await openPage(context)
  if (worker === 0) await drawFinishes(page, swatches)
  for (let shot = shots[next++]; shot; shot = shots[next++]) {
    try {
      await draw(page, shot)
    } catch (error) {
      console.error(`${shot.id}: ${error instanceof Error ? error.message.split('\n')[0] : error}`)
    }
  }
  const report = await page.evaluate(() => {
    const hb = (window as unknown as { __hb: Hook }).__hb
    return { failed: hb.assets.report().failed, errors: hb.errors }
  })
  if (report.failed.length || report.errors.length) console.error(JSON.stringify(report))
}))
if (!shots.length && swatches.length) await drawFinishes(await openPage(context), swatches)
await context.browser()?.close()
console.log(`Drew ${shots.length} cards and ${swatches.length} finishes in ${((Date.now() - started) / 1000).toFixed(0)} s`)

const ready = cards.map(([id]) => id).filter((id) => existsSync(fileOf(id)))
const perSheet = COLUMNS * ROWS
mkdirSync(outDir, { recursive: true })
for (const file of readdirSync(outDir)) if (/^sheet-\d+\.webp$/.test(file)) rmSync(join(outDir, file))
const places: Record<string, number[]> = {}
const sheets = await Promise.all(Array.from({ length: Math.ceil(ready.length / perSheet) }, async (_, sheet) => {
  const ids = ready.slice(sheet * perSheet, (sheet + 1) * perSheet)
  ids.forEach((id, index) => { places[id] = [sheet, index % COLUMNS, Math.floor(index / COLUMNS)] })
  const file = `sheet-${sheet}.webp`
  await sharp({ create: { width: COLUMNS * WIDTH, height: ROWS * HEIGHT, channels: 3, background: '#1d2530' } })
    .composite(ids.map((id, index) => ({ input: fileOf(id), left: (index % COLUMNS) * WIDTH, top: Math.floor(index / COLUMNS) * HEIGHT })))
    .webp({ quality: 78, effort: 5 })
    .toFile(join(outDir, file))
  return { file, columns: COLUMNS, rows: ROWS }
}))
writeFileSync(jsonPath, `{\n  "sheets": [\n${sheets.map((sheet) => `    ${JSON.stringify(sheet)}`).join(',\n')}\n  ],\n  "cards": {\n${ready.map((id) => `    ${JSON.stringify(id)}: ${JSON.stringify(places[id])}`).join(',\n')}\n  }\n}\n`)
console.log(`Packed ${ready.length} of ${cards.length} pictures into ${sheets.length} sheets`)
