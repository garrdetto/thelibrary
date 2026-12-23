/**
 * Rack & Reel frame cost: loads the page on the real GPU, stands at the dock and in the woods and times frames with each costly pass
 * switched off in turn, so a slow frame can be pinned on what causes it.
 *
 *   node scripts/rackreel-perf.mjs [quality]        (run `node scripts/rackreel-dev.mjs` first)
 */
import { chromium } from 'playwright'

const quality = process.argv[2] ?? 'ultra'
const url = process.env.RACKREEL_URL ?? 'http://127.0.0.1:3310/rackreel/index.html'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--disable-frame-rate-limit', '--disable-gpu-vsync'] })
const page = await browser.newPage({ viewport: { width: Number(process.env.WIDTH ?? 1600), height: Number(process.env.HEIGHT ?? 900) } })
await page.addInitScript((q) => localStorage.setItem('tl-rackreel-graphics', JSON.stringify({ quality: q, shadows: q !== 'low' })), quality)
await page.goto(`${url}?quality=${quality}&res=native`, { waitUntil: 'load' })
await page.waitForFunction(() => document.getElementById('start') && !document.getElementById('start').hidden, null, { timeout: 30000, polling: 200 })
const out = await page.evaluate(async () => {
  const game = window.__rackreel
  const h = game.host()
  const { scene, engine } = h.ctx
  const V = h.player.constructor
  game.playing = true
  const frame = () => new Promise((r) => requestAnimationFrame(r))
  const measure = async () => {
    await frame(); await frame()
    const until = performance.now() + 1500
    const times = []
    let last = performance.now(), cpu = 0
    const before = scene.onBeforeAnimationsObservable.add(() => { cpu -= performance.now() })
    const after = scene.onAfterRenderObservable.add(() => { cpu += performance.now() })
    while (performance.now() < until && times.length < 60) { await frame(); const now = performance.now(); times.push(now - last); last = now }
    scene.onBeforeAnimationsObservable.remove(before)
    scene.onAfterRenderObservable.remove(after)
    times.sort((a, b) => a - b)
    return `${times[times.length >> 1].toFixed(1)} ms (script ${(cpu / times.length).toFixed(1)})`
  }
  const dock = scene.getMeshByName('dock').position
  const trees = game.foliage.colliders.filter((c) => c.r < 0.7 && Math.hypot(c.x - game.cabin.root.x, c.z - game.cabin.root.z) < 140)
  const spot = trees[trees.length >> 1]
  const at = (x, z, tx, tz) => ({ eye: new V(x, Math.max(0, game.terrain.heightAt(x, z)) + 1.8, z), target: new V(tx, Math.max(0, game.terrain.heightAt(tx, tz)) + 2, tz) })
  const end = game.dockEnd
  const shots = { lake: at(2 * dock.x - end.x, 2 * dock.z - end.z, end.x, end.z), woods: at(spot.x + 2, spot.z + 2, spot.x + 14, spot.z + 2) }
  const result = {}
  for (const [name, shot] of Object.entries(shots)) {
    h.setCameraShot(shot)
    h.ctx.camera.position.copyFrom(shot.eye)
    for (let i = 0; i < 4; i++) await frame()
    const active = scene.getActiveMeshes()
    let triangles = 0
    for (let i = 0; i < active.length; i++) { const m = active.data[i]; triangles += (m.getTotalIndices?.() ?? 0) / 3 * Math.max(1, m.thinInstanceCount ?? 1) }
    const r = { active: active.length, meshes: scene.meshes.length, millionTriangles: +(triangles / 1e6).toFixed(2), all: await measure() }
    const grass = scene.meshes.filter((m) => /grass/.test(m.name))
    for (const m of grass) m.isVisible = false
    r.noGrass = await measure()
    for (const m of grass) m.isVisible = true
    const targets = scene.customRenderTargets.splice(0)
    r.noMirror = await measure()
    h.ctx.shadowLayers.setEnabled(false)
    r.noMirrorShadows = await measure()
    const stands = game.foliage.stands.flatMap((s) => s.meshes).filter((m) => m.isEnabled())
    for (const m of stands) m.isVisible = false
    r.noTreesEither = await measure()
    for (const m of stands) m.isVisible = true
    h.ctx.shadowLayers.setEnabled(true)
    scene.customRenderTargets.push(...targets)
    result[name] = r
  }
  return { gpu: engine.isWebGPU ? 'webgpu' : 'webgl2', ...result }
})
console.log(quality, JSON.stringify(out, null, 1))
await browser.close()
