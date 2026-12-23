/**
 * Rack & Reel look check: loads the page on the real GPU, stands the camera at fixed spots (the lake, the woods, the
 * cabin, each animal, fish, the rides and the hunter up close) and saves a picture and the frame time of each.
 *
 *   node scripts/rackreel-capture.mjs <outDir> [spot,spot] [quality] [extra query]
 *
 * RACKREEL_EVAL runs a line of script in the page before the first picture (window.__rackreel, window.__t).
 *
 * Run `node scripts/rackreel-dev.mjs` first (or set RACKREEL_URL to a built page).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const outDir = resolve(process.argv[2] ?? 'captures')
const only = (process.argv[3] ?? '').split(',').filter(Boolean)
const quality = process.argv[4] || 'ultra'
const extra = process.argv[5] ? `&${process.argv[5]}` : ''
const url = process.env.RACKREEL_URL ?? 'http://127.0.0.1:3310/rackreel/index.html'
mkdirSync(outDir, { recursive: true })

/** Each spot runs in the page with `t` (helpers) and returns `[eye, target]`. */
const SPOTS = {
  lake: (t) => { const d = t.dock(); return [t.off(d.start, -3, 2.3, 1.2, d.yaw), t.off(d.end, 30, 0.5, 6, d.yaw)] },
  shore: (t) => { const d = t.dock(); return [t.off(d.start, 1, 1.5, -7, d.yaw), t.off(d.start, 9, 0, -13, d.yaw)] },
  feet: (t) => t.person(2.2, 0.35),
  dock: (t) => { const d = t.dock(); return [t.off(d.start, 2, 1.9, 0.2, d.yaw), t.off(d.end, 3, 0.6, 0.5, d.yaw)] },
  cabin: (t) => { const c = t.game.cabin; return [t.off(c.root, 13, 2.6, 6, c.heading), t.off(c.root, 0, 2.0, 0, c.heading)] },
  porch: (t) => { const c = t.game.cabin; return [t.off(c.root, 6.4, 1.9, 2.2, c.heading), t.off(c.root, 2, 1.5, -1.4, c.heading)] },
  logs: (t) => { const c = t.game.cabin; return [t.off(c.root, 4.2, 1.7, 1.6, c.heading), t.off(c.root, 2.9, 1.4, 0.6, c.heading)] },
  chimney: (t) => { const c = t.game.cabin; return [t.off(c.root, 9, 7.5, 7, c.heading), t.off(c.root, 0, 5.4, 0, c.heading)] },
  perch: (t) => { const s = t.game.stands.find((x) => x.kind === 'ladder'); return [t.off(s.root, 1.8, 5.3, 2.4, s.heading), t.off(s.root, 0, 4.7, 0, s.heading)] },
  camp: (t) => { const c = t.game.bowfish.camp ?? t.game.bowfish.man.root.position; return [t.off(c, 2.6, 1.7, 2.6), t.off(c, 0, 0.6, 0)] },
  stand: (t) => { const s = t.game.stands.find((x) => x.kind === 'ladder'); return [t.off(s.root, 8, 2.4, 4, s.heading), t.off(s.root, 0, 3, 0, s.heading)] },
  blind: (t) => { const s = t.game.stands.find((x) => x.kind === 'blind') ?? t.game.stands[0]; return [t.off(s.root, -7, 2.4, 4, s.heading), t.off(s.root, 0, 2, 0, s.heading)] },
  woods: (t) => { const p = t.woods(); return [t.up(p, 1.7), t.up(t.off(p, 12, 0, 0, 1), 2.4)] },
  ground: (t) => { const p = t.woods(); return [t.up(p, 1.3), t.up(t.off(p, 2.4, 0, 0, 1), 0)] },
  trunk: (t) => { const c = t.nearTree(); return [t.up({ x: c.x + c.r + 1.5, z: c.z + 0.6 }, 1.6), t.up(c, 1.5)] },
  aerial: (t) => { const d = t.dock(); return [t.off(d.start, -40, 26, 14, d.yaw), t.off(d.end, 60, 0, 0, d.yaw)] },
  buck: (t) => t.animal('whitetail', false, 3.6),
  buckhead: (t) => t.animal('whitetail', false, 1.7, true),
  doe: (t) => t.animal('whitetail', true, 3.4),
  bear: (t) => t.animal('blackbear', false, 3.8),
  doewalk: (t) => t.animal('whitetail', true, 3.4, false, { pace: 1.2, state: 'walk' }),
  doetrot: (t) => t.animal('whitetail', true, 3.4, false, { pace: 4, state: 'walk' }),
  buckrun: (t) => t.animal('whitetail', false, 4, false, { pace: 12, state: 'flee' }),
  doefeed: (t) => t.animal('whitetail', true, 3.4, false, { state: 'graze' }),
  doedown: (t) => t.animal('whitetail', true, 3.4, false, { state: 'down' }),
  buckdown: (t) => t.animal('whitetail', false, 3.4, false, { state: 'down' }),
  beardown: (t) => t.animal('blackbear', false, 3.6, false, { state: 'down' }),
  bearhead: (t) => t.animal('blackbear', false, 1.6, 0.95),
  bearwalk: (t) => t.animal('blackbear', false, 3.8, false, { pace: 1.2, state: 'walk' }),
  bearrun: (t) => t.animal('blackbear', false, 3.8, false, { pace: 8, state: 'flee' }),
  hunter: (t) => t.person(2.9, 1.05),
  face: (t) => t.person(0.75, 1.62),
  shoulder: (t) => t.person(0.62, 1.42, 1.1),
  back: (t) => t.person(-2.6, 1.2),
  side: (t) => t.person(0.9, 1.15, 2.6),
  utv: (t) => { const v = t.game.utvVehicle; return [t.off(v.root.position, 3.2, 1.7, 2.6, v.heading), t.off(v.root.position, 0, 0.7, 0, v.heading)] },
  quad: (t) => { t.game.ensureQuad(true); const v = t.game.vehicles.vehicles.find((x) => x !== t.game.utvVehicle && x.kind === 'ATV') ?? t.game.utvVehicle; return [t.off(v.root.position, 2.4, 1.4, 1.9, v.heading), t.off(v.root.position, 0, 0.6, 0, v.heading)] },
  quadrear: (t) => { t.game.ensureQuad(true); const v = t.game.vehicles.vehicles.find((x) => x !== t.game.utvVehicle && x.kind === 'ATV'); return [t.off(v.root.position, -2.2, 1.5, 1.7, v.heading), t.off(v.root.position, 0, 0.6, 0, v.heading)] },
  quadride: (t) => { t.game.ensureQuad(true); return t.ride(t.game.vehicles.vehicles.find((x) => x !== t.game.utvVehicle && x.kind === 'ATV'), 2.0, 1.2, 1.5) },
  fight: async (t) => {
    const g = t.game, d = t.dock(), at = d.end
    g.pickTool('rod')
    g.host().teleport(new t.V(at.x - Math.sin(d.yaw) * 0.6, at.y, at.z - Math.cos(d.yaw) * 0.6), d.yaw)
    await t.frames(20)
    g.ctx.camera.rotation.set(0.1, d.yaw, 0)
    g.fishing.startCharge(); g.fishing.power = 0.25
    g.fishing.release(g.fishing.bobber.position.clone().copyFromFloats(at.x, at.y + 3, at.z), new t.V(Math.sin(d.yaw), 0, Math.cos(d.yaw)))
    await t.frames(90)
    g.fishing.state = 'bite'
    g.fishing.setHook()
    await t.frames(30)
    const p = g.avatar.root.getAbsolutePosition()
    return [new t.V(p.x + Math.cos(d.yaw) * 2.9 + Math.sin(d.yaw) * 1.2, p.y + 1.9, p.z - Math.sin(d.yaw) * 2.9 + Math.cos(d.yaw) * 1.2), new t.V(p.x + Math.sin(d.yaw) * 1.1, p.y + 1.35, p.z + Math.cos(d.yaw) * 1.1)]
  },
  tour: async (t) => { await t.tour(); return () => t.aboard(1.2, 1.9, -1.9, -0.7, 1.1, -0.55) },
  tourwide: async (t) => { await t.tour(); return () => t.aboard(-11, 5.5, 9, 3, 0, 0) },
  toureye: async (t) => { await t.tour(); return () => t.aboard(4.4, 2.3, 0, 12, 0, 6) },
  tourled: async (t) => { await t.tour(); return () => t.aboard(1.4, 1.25, 3.9, 1.0, 1.0, 2.2) },
  tourbow: async (t) => { await t.tour(); t.game.aimHeld = true; await t.frames(40); return () => t.aboard(5.4, 2.0, 1.1, 4.45, 1.75, -0.45) },
  bowboat: (t) => { const p = t.game.bowfish.launch.boat, y = t.game.bowfish.launch.boatHeading, at = new t.V(p.x, 0, p.z); return [t.off(at, 6.4, 2.6, -4.6, y), t.off(at, 0.6, 0.5, 0, y)] },
  bowdeck: (t) => { const p = t.game.bowfish.launch.boat, y = t.game.bowfish.launch.boatHeading, at = new t.V(p.x, 0, p.z); return [t.off(at, -4.6, 2.9, 1.9, y), t.off(at, 1.2, 0.5, -0.2, y)] },
  utvfront: (t) => { const v = t.game.utvVehicle; return [t.off(v.root.position, 3.6, 1.25, -1.5, v.heading), t.off(v.root.position, 0, 0.75, 0, v.heading)] },
  utvrear: (t) => { const v = t.game.utvVehicle; return [t.off(v.root.position, -3.4, 1.7, 2.2, v.heading), t.off(v.root.position, 0, 0.85, 0, v.heading)] },
  utvcab: (t) => { const v = t.game.utvVehicle; return [t.off(v.root.position, -0.95, 1.75, -0.35, v.heading), t.off(v.root.position, 0.6, 1.05, -0.2, v.heading)] },
  utvwheel: (t) => { const v = t.game.utvVehicle; return [t.off(v.root.position, 1.5, 0.7, 1.7, v.heading), t.off(v.root.position, 0.95, 0.45, 0.6, v.heading)] },
  boatbow: (t) => { const v = t.game.boat; return [t.off(v.root.position, 5.6, 2, 1.6, v.heading), t.off(v.root.position, 1.2, 0.6, 0, v.heading)] },
  boatstern: (t) => { const v = t.game.boat; return [t.off(v.root.position, -5.6, 1.9, 2.4, v.heading), t.off(v.root.position, -1.4, 0.6, 0, v.heading)] },
  cockpit: (t) => { const v = t.game.boat; return [t.off(v.root.position, -1.9, 2.1, 0.5, v.heading), t.off(v.root.position, -0.4, 0.95, 0.45, v.heading)] },
  reel: (t) => { t.game.pickTool('rod'); return t.near(0.62, 1.12, 0.5, 0.12, 1.06, 0.24) },
  reelside: (t) => { t.game.pickTool('rod'); return t.near(0.3, 1.12, -0.35, 0.16, 1.05, 0.2) },
  rifle: (t) => { t.game.pickTool('rifle'); return t.near(0.95, 1.3, 0.35, 0.2, 1.18, 0) },
  butt: (t) => { t.game.pickTool('rifle'); return t.near(0.5, 1.15, 0.5, 0.2, 1.05, 0.1) },
  rodhold: (t) => { t.game.pickTool('rod'); return t.person(2.2, 1.15) },
  carry: (t) => { t.game.pickTool('rifle'); return t.person(2.2, 1.15) },
  aim: (t) => { t.game.pickTool('rifle'); t.game.scopeLock = true; const s = t.person(2.0, 1.35, 1.1); t.game.ctx.camera.rotation.x = 0; return s },
  aimgrip: (t) => { t.game.pickTool('rifle'); t.game.scopeLock = true; return t.person(1.0, 1.4, 1.2) },
  wild: (t) => { const p = t.game.bowfish.wild.root.position, y = t.game.bowfish.wild.root.rotation.y; return [t.off(p, 2.3, 1.9, 0.7, y), t.off(p, 0, 1.25, 0, y)] },
  drive: (t) => t.ride(t.game.utvVehicle, 2.0, 1.3, 1.5),
  deckseat: async (t) => { t.ride(t.game.boat, 2.2, 1.4, 1.7); t.game.toggleAnchor(); await t.frames(20); t.game.switchSeat(); await t.frames(60); const b = t.game.boat.root.position, y = t.game.boat.heading; return [t.off(b, 4.6, 1.9, 2.0, y), t.off(b, 1.9, 1.2, 0, y)] },
  helm: (t) => t.ride(t.game.boat, 2.2, 1.4, 1.7),
  boat: (t) => { const v = t.game.boat; return [t.off(v.root.position, 4.2, 2.1, 3.6, v.heading), t.off(v.root.position, 0, 0.5, 0, v.heading)] },
  fish: (t) => t.fish(['fish-muskie', 'fish-pike', 'fish-walleye', 'fish-smallmouth', 'fish-perch', 'fish-carp']),
  fishbend: (t) => { const s = t.fish(Array(6).fill('fish-smallmouth')); t.fishRigs.forEach((r, i) => { r.root.rotation.z = -Math.PI / 2; t.bendFish(r, i < 3 ? 0 : (i - 2) * 0.12, i < 3 ? 0.13 : 0.03, i * 2) }); return s },
}
const names = only.length ? only.filter((n) => n in SPOTS) : Object.keys(SPOTS)

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] })
const page = await browser.newPage({ viewport: { width: Number(process.env.WIDTH ?? 1600), height: Number(process.env.HEIGHT ?? 900) } })
await page.addInitScript((q) => localStorage.setItem('tl-rackreel-graphics', JSON.stringify({ quality: q, shadows: q !== 'low' })), quality)
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 1500)) })
const began = Date.now()
await page.goto(`${url}?quality=${quality}&res=native${extra}`, { waitUntil: 'load' })
await page.waitForFunction(() => document.getElementById('start') && !document.getElementById('start').hidden, null, { timeout: 30000, polling: 200 }).catch((e) => errors.push(String(e)))
if (errors.length && !(await page.evaluate(() => window.__rackreel?.lighting && !document.getElementById('start').hidden))) {
  console.log('did not start:\n' + [...new Set(errors)].slice(0, 6).join('\n'))
  await browser.close()
  process.exit(1)
}
const loadMs = Date.now() - began
await page.addStyleTag({ content: 'body > *:not(#scene):not(canvas){visibility:hidden!important}' })
await page.evaluate(() => {
  const game = window.__rackreel
  const h = game.host()
  const V = h.player.constructor
  const ground = (x, z) => game.terrain.heightAt(x, z)
  const t = {
    game, V, ground,
    up: (p, y) => new V(p.x, ground(p.x, p.z) + y, p.z),
    off: (p, f, y, s, yaw) => { const x = p.x + Math.sin(yaw) * f + Math.cos(yaw) * s, z = p.z + Math.cos(yaw) * f - Math.sin(yaw) * s; return new V(x, Math.max(ground(x, z), p.y ?? 0, 0) + y, z) },
    dock: () => { const m = h.ctx.scene.getMeshByName('dock'); const end = game.dockEnd; const start = new V(2 * m.position.x - end.x, 0, 2 * m.position.z - end.z); return { start, end, yaw: Math.atan2(end.x - start.x, end.z - start.z) } },
    frames: async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)) },
    tour: async () => {
      if (game.mode === 'bowfish') return
      if (game.bowfish.interactCamp()) { game.mode = 'bowfish'; game.ctx.camera.rotation.set(0.32, game.bowfish.launch.boatHeading, 0) }
      await t.frames(200)
    },
    aboard: (f, y, s, tf, ty, ts) => {
      const m = game.bowfish.boatNode.computeWorldMatrix(true)
      return [V.TransformCoordinates(new V(s, y, f), m), V.TransformCoordinates(new V(ts, ty, tf), m)]
    },
    trees: () => game.foliage.colliders.filter((c) => c.r < 0.6 && Math.hypot(c.x - game.cabin.root.x, c.z - game.cabin.root.z) < 140),
    nearTree: () => t.trees().sort((a, b) => Math.hypot(a.x - game.cabin.root.x, a.z - game.cabin.root.z) - Math.hypot(b.x - game.cabin.root.x, b.z - game.cabin.root.z))[6],
    woods: () => { const c = t.trees()[Math.floor(t.trees().length / 2)]; return { x: c.x + 2.2, z: c.z + 1.4 } },
    stage: () => { const c = game.cabin; return t.off(c.root, 15, 0, -9, c.heading) },
    clear: () => { for (const a of [...game.wildlife.animals]) game.wildlife.remove(a) },
    animal: (species, doe, dist, head, act = {}) => {
      t.clear()
      const at = t.stage(); at.y = ground(at.x, at.z)
      const spec = game.loot.createSpecimen(species)
      if (species === 'whitetail' && !doe) Object.assign(spec, { value: 165, weightLb: 210 })
      const id = { whitetail: 'deer', blackbear: 'bear' }[species]
      const template = [...new Set(Object.values(game.constructor.prototype.__species ?? {}))][0] ?? t.species[species]
      const a = game.wildlife.spawn(template, at, doe, spec)
      a.heading = a.desired = game.cabin.heading + 0.4
      a.state = act.state ?? 'alert'; a.stateTime = 1e6
      t.held = a
      h.teleport(t.off(at, -9, 0, 7, game.cabin.heading), 0)
      game.wildlife.update = (dt) => { for (const b of game.wildlife.animals) { b.stateTime = 100; b.scan = 5; game.wildlife.pose(b, dt, t.pace ?? 0) } }
      t.pace = act.pace ?? 0
      const y = head ? (head === true ? 1.62 : head) * a.scale : 0.95 * a.scale
      const eye = t.off(at, head ? dist * 0.9 + 0.7 : dist * 0.55, 0, head ? dist * 0.6 : dist * 0.95, a.heading)
      const target = head ? t.off(at, 0.85 * a.scale, 0, 0, a.heading) : at.clone()
      return [new V(eye.x, at.y + y + 0.25, eye.z), new V(target.x, at.y + y, target.z)]
    },
    ride: (v, f, y, s) => {
      game.scopeLock = false
      game.enterVehicle(v)
      const p = v.root.position
      const eye = new V(p.x + Math.sin(v.heading) * f + Math.cos(v.heading) * s, p.y + y + 0.35, p.z + Math.cos(v.heading) * f - Math.sin(v.heading) * s)
      const seat = game.avatar.root.getAbsolutePosition()
      return [eye, new V(seat.x, seat.y + 1.15, seat.z)]
    },
    person: (dist, y, round = 0.25) => {
      t.clear()
      const at = t.stage(); at.y = ground(at.x, at.z)
      const yaw = game.cabin.heading + 0.5
      h.teleport(at, yaw)
      const eye = t.off(at, dist, 0, dist * round, yaw)
      return [new V(eye.x, at.y + y + 0.1, eye.z), new V(at.x, at.y + y, at.z)]
    },
    near: (f, y, s, tf, ty, ts) => {
      t.person(2, 1)
      const at = t.stage(), yaw = game.cabin.heading + 0.5
      const g = ground(at.x, at.z), eye = t.off(at, f, 0, s, yaw), target = t.off(at, tf, 0, ts, yaw)
      return [new V(eye.x, g + y, eye.z), new V(target.x, g + ty, target.z)]
    },
    fish: (list) => {
      t.clear()
      const at = t.stage()
      for (const r of t.fishRigs ?? []) r.root.dispose()
      t.fishRigs = list.map((name, i) => {
        const rig = t.instantiate(game.models.get(name), null, h.ctx.scene, (m) => h.ctx.registerDynamic(m))
        rig.root.position.set(at.x, ground(at.x, at.z) + 1.95 - i * 0.29, at.z)
        rig.root.rotation.y = game.cabin.heading + Math.PI / 2
        return rig
      })
      const eye = t.off(at, 1.9, 0, 0.25, game.cabin.heading)
      return [new V(eye.x, ground(at.x, at.z) + 1.3, eye.z), new V(at.x, ground(at.x, at.z) + 1.2, at.z)]
    },
  }
  window.__t = t
})
if (!process.env.RACKREEL_URL) {
  await page.evaluate(async () => {
    const [loot, lib, bend] = await Promise.all([import('/rackreel/systems/LootTableManager.ts'), import('/rackreel/core/ModelLibrary.ts'), import('/rackreel/world/FishBend.ts')])
    window.__t.bendFish = bend.bendFish
    window.__t.species = loot.SPECIES_BY_ID
    window.__t.instantiate = lib.instantiate
  })
}
await page.evaluate(() => { const g = window.__rackreel; g.playing = true; g.wildlife.maintain = () => {} })
if (process.env.RACKREEL_EVAL) await page.evaluate((code) => (0, eval)(code), process.env.RACKREEL_EVAL)
const results = {}
for (const name of names) {
  try {
    results[name] = await page.evaluate(async ({ source }) => {
      const t = window.__t
      const shot = await (0, eval)(`(${source})`)(t)
      const look = typeof shot === 'function' ? shot : () => shot
      let [eye, target] = look()
      const h = t.game.host()
      h.setCameraShot({ eye, target })
      h.ctx.camera.position.copyFrom(eye)
      const frame = () => new Promise((r) => requestAnimationFrame(r))
      for (let i = 0; i < 45; i++) { h.ctx.camera.position.copyFrom(eye); await frame(); [eye, target] = look(); h.setCameraShot({ eye, target }) }
      const times = []
      let last = performance.now()
      for (let i = 0; i < 24; i++) { await frame(); [eye, target] = look(); h.setCameraShot({ eye, target }); const now = performance.now(); times.push(now - last); last = now }
      times.sort((a, b) => a - b)
      return { ms: Math.round(times[12] * 10) / 10, gpu: h.ctx.engine.isWebGPU ? 'webgpu' : 'webgl2', active: h.ctx.scene.getActiveMeshes().length, textures: h.ctx.scene.textures.length }
    }, { source: SPOTS[name].toString() })
    await page.screenshot({ path: join(outDir, `${name}.jpg`), type: 'jpeg', quality: 88 })
  } catch (e) {
    results[name] = { error: String(e).slice(0, 300) }
  }
}
await browser.close()
const report = { loadMs, quality, results, errors: [...new Set(errors)].slice(0, 12) }
writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 1))
console.log(JSON.stringify(report))
