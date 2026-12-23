/**
 * Rack & Reel people check: stands a line-up of people in the lake country and photographs each one's body, face and hands.
 *
 *   node scripts/rackreel-people.mjs <outDir> <people.json | -> [views] [quality]
 *
 * The JSON is a list of `{ look, wear, pose?, turn? }` (`PersonLook` fields, catalog ids, `AvatarPose` fields). Views: body, back, side,
 * face, profile, hands, feet. Run `node scripts/rackreel-dev.mjs` first.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const outDir = resolve(process.argv[2] ?? 'captures')
const people = JSON.parse(readFileSync(process.argv[3] === '-' ? 0 : process.argv[3], 'utf8'))
const views = (process.argv[4] || 'body,face').split(',')
const quality = process.argv[5] || 'high'
mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] })
const page = await browser.newPage({ viewport: { width: 520, height: 760 } })
const errors = new Set()
page.on('pageerror', (e) => errors.add(String(e)))
page.on('console', (m) => { if (m.type() === 'error' || /could not be dressed/.test(m.text())) errors.add(m.text().slice(0, 900)) })
await page.addInitScript((q) => localStorage.setItem('tl-rackreel-graphics', JSON.stringify({ quality: q, shadows: true })), quality)
await page.goto(`http://127.0.0.1:3310/rackreel/index.html?quality=${quality}&res=native${process.env.GL ? '&webgl=1' : ''}`)
await page.waitForFunction(() => document.getElementById('start') && !document.getElementById('start').hidden, null, { timeout: 40000, polling: 200 })
await page.addStyleTag({ content: 'body > *:not(#scene):not(canvas){visibility:hidden!important}' })
await page.evaluate(async (people) => {
  const [{ Avatar }, { instantiateSkinned }, look] = await Promise.all([import('/rackreel/game/Avatar.ts'), import('/rackreel/core/SkinnedModel.ts'), import('/rackreel/shared/PersonLook.ts')])
  const g = window.__rackreel, h = g.host(), V = h.player.constructor
  g.playing = true
  g.wildlife.maintain = () => {}
  for (const a of [...g.wildlife.animals]) g.wildlife.remove(a)
  const c = g.cabin, yaw = c.heading + 0.5 + 2.6
  const spot = (f, s) => { const x = c.root.x + Math.sin(c.heading) * f + Math.cos(c.heading) * s, z = c.root.z + Math.cos(c.heading) * f - Math.sin(c.heading) * s; return new V(x, g.terrain.heightAt(x, z), z) }
  h.teleport(spot(-12, 0), 0)
  const cast = people.map((p, i) => {
    const avatar = new Avatar(instantiateSkinned(g.hunter, h.ctx.scene, (m) => h.ctx.registerDynamic(m)))
    avatar.rig.skin.clothSize = 2048
    const at = spot(15 + (i % 3) * 2.2, -9 - i * 1.6)
    avatar.root.position.copyFrom(at)
    avatar.root.rotation.y = yaw
    avatar.setOutfit(p.wear)
    avatar.setAppearance({ ...g.progress.profile.appearance, person: look.normalizePerson({ ...look.DEFAULT_PERSON, whiskers: 'none', ...p.look }) }, g.headPaint)
    const pose = { stance: 'stand', hands: 'free', speed: 0, crouch: false, castPower: 0, aimPitch: 0, climbPhase: 0, ...p.pose }
    return { avatar, at, pose, turn: p.turn ?? 0 }
  })
  h.ctx.scene.onBeforeRenderObservable.add(() => { for (const p of cast) p.avatar.update(1 / 60, p.pose) })
  const online = g.online.collectCasters.bind(g.online)
  g.online.collectCasters = (out, focus, reach) => { online(out, focus, reach); for (const p of cast) for (const m of p.avatar.meshes) if (m.metadata?.castsShadow !== false) out.push(m) }
  window.__cast = { cast, yaw, V, h }
  for (let i = 0; i < 400 && cast.some((p) => p.avatar.meshes.length < 3); i++) await new Promise(requestAnimationFrame)
}, people)
for (let i = 0; i < people.length; i++) for (const view of views) {
  await page.evaluate(async ([i, view]) => {
    const { cast, yaw, V, h } = window.__cast
    const { avatar, at, turn } = cast[i]
    h.teleport(new V(at.x - Math.sin(yaw) * 9, at.y, at.z - Math.cos(yaw) * 9), 0)
    const node = (n) => avatar.joint(n).getAbsolutePosition()
    const head = node('head')
    const [a, d, target, fov] = {
      body: [0.35, 3.3, new V(at.x, at.y + 0.95, at.z), 0.66], back: [Math.PI + 0.4, 3.3, new V(at.x, at.y + 0.95, at.z), 0.66], side: [1.45, 3.3, new V(at.x, at.y + 0.95, at.z), 0.66],
      face: [0.3, 1.1, new V(head.x, head.y + 0.065, head.z), 0.36], profile: [1.4, 1.1, new V(head.x, head.y + 0.065, head.z), 0.36],
      hands: [0.8, 0.9, node('handL').clone(), 0.42], feet: [0.6, 1.2, new V(at.x, at.y + 0.18, at.z), 0.5],
    }[view]
    const eye = new V(target.x + Math.sin(yaw + a + turn) * d, target.y + (view === 'feet' ? 0.5 : 0.12), target.z + Math.cos(yaw + a + turn) * d)
    h.setCameraShot({ eye, target })
    for (let k = 0; k < 26; k++) { h.ctx.camera.fov = fov; h.ctx.camera.position.copyFrom(eye); await new Promise(requestAnimationFrame) }
  }, [i, view])
  await page.screenshot({ path: join(outDir, `${i}-${view}.jpg`), type: 'jpeg', quality: 90 })
}
console.log(await page.evaluate(() => { const g = window.__rackreel; return g.host().ctx.engine.isWebGPU ? 'webgpu' : 'webgl2' }), [...errors].slice(0, 6).join('\n') || 'no errors')
await browser.close()
