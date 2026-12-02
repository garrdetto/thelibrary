import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { buildDellsRaceway, dellsApron, dellsWallGaps, dellsWallPaint, gapRuns } from '../../../modules-src/shorttrack/dells-raceway.js'
import { DELLS_LAYOUT, quarterOf, trackPos } from '../../../modules-src/shorttrack/shared/DellsScenery'
import type { Bends, DellsLayout, ItemKind, LandStroke } from '../../../modules-src/shorttrack/shared/DellsScenery'
import type { Track } from '../../../modules-src/shorttrack/next/sim/track'

export type BuilderTool = 'move' | 'turn' | 'raise' | 'lower' | 'flatten' | ItemKind
export type Spot = { q: number; lat: number; y: number }
type Pt = (s: number) => number[]

export type StageProps = {
  track: Track
  layout: DellsLayout
  selected: string | null
  tool: BuilderTool
  brush: { size: number; strength: number }
  onSelect: (id: string | null) => void
  onMoveItem: (id: string, place: { q: number; lat: number; yaw: number }) => void
  onStrokes: (strokes: LandStroke[]) => void
  onPlace: (kind: ItemKind, spot: Spot) => void
  onSpot: (spot: Spot) => void
}

const SCULPT = new Set<BuilderTool>(['raise', 'lower', 'flatten'])
const isAdd = (t: BuilderTool) => t !== 'move' && t !== 'turn' && !SCULPT.has(t)

function ribbon(fa: Pt, fb: Pt, s0: number, s1: number, segs: number, rep: number, mode: string) {
  const n = segs + 1, pos = new Float32Array(n * 6), uv = new Float32Array(n * 4), idx: number[] = []
  for (let i = 0; i < n; i++) {
    const s = s0 + ((s1 - s0) * i) / segs, v = (s - s0) / rep
    pos.set(fa(s), i * 6); pos.set(fb(s), i * 6 + 3)
    if (mode === 'along') uv.set([v, 0, v, 1], i * 4); else uv.set([0, v, 1, v], i * 4)
    if (i < segs) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals()
  return g
}

function noiseTexture(base: [number, number, number], spread: number, repeat: number) {
  const c = document.createElement('canvas'); c.width = c.height = 64
  const g = c.getContext('2d')!, img = g.createImageData(64, 64)
  for (let i = 0; i < 64 * 64; i++) { const n = (Math.random() - 0.5) * spread; img.data.set([base[0] + n, base[1] + n, base[2] + n * 0.6, 255], i * 4) }
  g.putImageData(img, 0, 0)
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.colorSpace = THREE.SRGBColorSpace
  return t
}

function disposeTree(o: THREE.Object3D) {
  o.traverse(x => {
    const m = x as THREE.Mesh
    if (m.geometry) m.geometry.dispose()
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : []
    for (const mat of mats) mat.dispose()
  })
}

/** The Track builder's 3D view: the lab track with the Dells scenery built by the module's own code, orbit camera,
 * a move/turn gizmo for placed items, the land brush and click-to-place. */
export default function TrackBuilderStage(props: StageProps) {
  const host = useRef<HTMLDivElement>(null)
  const live = useRef(props)
  live.current = props
  const api = useRef<{ setLayout: (l: DellsLayout) => void; setSelected: (id: string | null) => void; setTool: (t: BuilderTool) => void } | null>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const { track } = live.current
    const b: Bends = { L: track.L, TURN: track.TURN, P: track.P, HW: track.HW }
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio)); renderer.outputColorSpace = THREE.SRGBColorSpace
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0xa9c7e3); scene.fog = new THREE.Fog(0xa9c7e3, 600, 1400)
    const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 3000); camera.position.set(40, 170, 230)
    scene.add(new THREE.HemisphereLight(0xdfeeff, 0x4a5a30, 1.1))
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(120, 200, 80); scene.add(sun)
    const orbit = new OrbitControls(camera, renderer.domElement); orbit.target.set(0, 0, 0); orbit.maxPolarAngle = Math.PI / 2 - 0.03; orbit.minDistance = 8; orbit.maxDistance = 900; orbit.enableDamping = true
    const gizmo = new TransformControls(camera, renderer.domElement); gizmo.showY = false; gizmo.setSize(1.1)
    const gizmoHelper = gizmo.getHelper(); scene.add(gizmoHelper)
    gizmo.addEventListener('dragging-changed', e => { orbit.enabled = !e.value })

    const grassTex = noiseTexture([86, 122, 62], 26, 90)
    const asphalt = noiseTexture([62, 63, 66], 14, 1), TEX = { grass: grassTex, grassNormal: null, asphaltPlain: asphalt, asphalt }
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x1b2a3a, roughness: 0.08, metalness: 0.9 })
    const heightAt = (s: number, lat: number) => track.heightAt(s, lat)
    const pt = (lat: number, yo = 0): Pt => s => { const c = track.center(s); return [c.x + c.nx * lat, heightAt(s, lat) + yo, c.z + c.nz * lat] }
    const ptY = (lat: number, yf: (s: number) => number): Pt => s => { const c = track.center(s); return [c.x + c.nx * lat, yf(s), c.z + c.nz * lat] }
    const wallTop = (s: number) => heightAt(s, track.HW) + 1.25
    const statics = new THREE.Group(); scene.add(statics)
    const groundMat = new THREE.MeshStandardMaterial({ map: noiseTexture([86, 122, 62], 26, 120), roughness: 1, metalness: 0 })
    const base = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), groundMat); base.position.y = -0.06; statics.add(base)
    const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => { const m = new THREE.Mesh(geo, mat); statics.add(m); return m }
    const SEG = 480, DS = THREE.DoubleSide
    addMesh(ribbon(pt(-track.HW), pt(track.HW), 0, track.P, SEG, 10, 'across'), new THREE.MeshStandardMaterial({ color: 0x3b3d40, roughness: 1, metalness: 0, side: DS }))
    dellsApron({ addMesh, ribbon, center: s => track.center(s), heightAt, P: track.P, L: track.L, TURN: track.TURN, HW: track.HW, AP: track.AP, TEX: null })
    const gaps = dellsWallGaps(DELLS_LAYOUT, { L: track.L, TURN: track.TURN, P: track.P, HW: track.HW }), runs: Array<[number, number]> = gapRuns(0, track.P, gaps)
    const wallBack = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 1, side: DS }), walk = new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 1, side: DS })
    for (const [a, z] of runs) addMesh(ribbon(pt(track.HW + 0.15, 0), ptY(track.HW + 0.15, wallTop), a, z, Math.max(2, Math.ceil((z - a) / (track.P / SEG))), 24, 'along'), wallBack)
    dellsWallPaint({ addMesh, ribbon, ptY, wallTop, P: track.P, HW: track.HW, S_LINE: track.S_LINE, gaps })
    for (const [a, z] of runs) addMesh(ribbon(ptY(track.HW + 0.15, wallTop), ptY(track.HW + 3, wallTop), a, z, Math.max(2, Math.ceil((z - a) / (track.P / SEG))), 10, 'across'), walk)
    addMesh(ribbon(pt(track.HW - 0.3, 0.02), pt(track.HW, 0.02), 0, track.P, SEG, 10, 'across'), new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 1, side: DS }))
    const startLine = addMesh(ribbon(pt(-track.HW, 0.03), pt(track.HW, 0.03), -0.3, 0.3, 1, 1, 'across'), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, side: DS }))
    startLine.renderOrder = 1

    let scenery: THREE.Group | null = null, items = new Map<string, THREE.Group>(), layout = live.current.layout, selected: string | null = null
    let buildTimer = 0
    const box = new THREE.BoxHelper(new THREE.Object3D(), 0xffd23f); box.visible = false; scene.add(box)
    const build = (l: DellsLayout) => {
      if (scenery) { scene.remove(scenery); disposeTree(scenery) }
      scenery = new THREE.Group()
      const set = buildDellsRaceway({ scene: scenery, center: s => track.center(s), ribbon, wallTop, P: track.P, L: track.L, TURN: track.TURN, HW: track.HW, AP: track.AP, S_LINE: track.S_LINE, TEX, glassMat, layout: l })
      items = set.items
      scene.add(scenery)
      attach()
    }
    const attach = () => {
      const g = selected ? items.get(selected) : undefined
      const tool = live.current.tool
      if (g && (tool === 'move' || tool === 'turn')) { gizmo.attach(g); gizmo.setMode(tool === 'turn' ? 'rotate' : 'translate'); gizmo.showX = gizmo.showZ = tool === 'move'; gizmo.showY = tool === 'turn' } else gizmo.detach()
      if (g) { box.setFromObject(g); box.visible = true } else box.visible = false
    }
    gizmo.addEventListener('objectChange', () => { if (gizmo.object) box.setFromObject(gizmo.object) })
    gizmo.addEventListener('mouseUp', () => {
      const g = gizmo.object, id = g?.userData.itemId as string | undefined
      if (!g || !id) return
      const p = trackPos(g.position.x, g.position.z, b), c = track.center(p.s)
      const baseYaw = Math.atan2(c.nx, c.nz) + (p.lat < 0 ? Math.PI : 0)
      let yaw = ((g.rotation.y - baseYaw) * 180) / Math.PI
      yaw = ((((yaw + 180) % 360) + 360) % 360) - 180
      live.current.onMoveItem(id, { q: Math.round(quarterOf(p.s, b) * 10000) / 10000, lat: Math.round(p.lat * 10) / 10, yaw: Math.round(yaw) })
    })
    build(layout)

    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2()
    const aim = (e: PointerEvent) => { const r = renderer.domElement.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera) }
    const hitGround = (): THREE.Vector3 | null => {
      const targets: THREE.Object3D[] = [base]
      scenery?.traverse(o => { if ((o as THREE.Mesh).isMesh && !(o as THREE.InstancedMesh).isInstancedMesh) targets.push(o) })
      return ray.intersectObjects(targets, false)[0]?.point ?? null
    }
    const hitItem = (): string | null => {
      const groups = [...items.values()], hits = ray.intersectObjects(groups, true)
      for (const h of hits) { let o: THREE.Object3D | null = h.object; while (o && !o.userData.itemId) o = o.parent; if (o) return o.userData.itemId as string }
      return null
    }
    const spotAt = (p: THREE.Vector3): Spot => { const t = trackPos(p.x, p.z, b); return { q: Math.round(quarterOf(t.s, b) * 10000) / 10000, lat: Math.round(t.lat * 10) / 10, y: p.y } }

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false }))
    ring.renderOrder = 5; ring.visible = false; scene.add(ring)

    let sculpt: { last: THREE.Vector3 | null; level: number; strokes: LandStroke[]; at: number } | null = null
    let down: { x: number; y: number } | null = null
    const dab = (p: THREE.Vector3) => {
      if (!sculpt) return
      const { tool, brush } = live.current, t = trackPos(p.x, p.z, b)
      if (t.lat < track.HW + 3) return
      const q = Math.round(quarterOf(t.s, b) * 10000) / 10000, lat = Math.round(t.lat * 100) / 100
      sculpt.strokes.push(tool === 'flatten'
        ? { q, lat, r: brush.size, h: Math.round(sculpt.level * 100) / 100, mode: 'level', k: Math.min(1, brush.strength / 2) }
        : { q, lat, r: brush.size, h: (tool === 'lower' ? -1 : 1) * brush.strength, mode: 'add', k: 1 })
      sculpt.last = p.clone()
      if (!buildTimer) buildTimer = window.setTimeout(() => { buildTimer = 0; if (sculpt) build({ ...layout, strokes: [...(layout.strokes ?? []), ...sculpt.strokes] }) }, 220)
    }
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || gizmo.dragging || gizmo.axis) return
      aim(e)
      const tool = live.current.tool
      down = { x: e.clientX, y: e.clientY }
      if (SCULPT.has(tool)) {
        const p = hitGround()
        if (!p) return
        orbit.enabled = false
        renderer.domElement.setPointerCapture(e.pointerId)
        sculpt = { last: null, level: p.y, strokes: [], at: performance.now() }
        dab(p)
      }
    }
    const onMove = (e: PointerEvent) => {
      aim(e)
      const tool = live.current.tool
      if (SCULPT.has(tool) || isAdd(tool)) {
        const p = hitGround()
        ring.visible = !!p
        if (p) { const r = SCULPT.has(tool) ? live.current.brush.size : 3; ring.position.set(p.x, p.y + 0.15, p.z); ring.scale.setScalar(r) }
        if (sculpt && p && (!sculpt.last || sculpt.last.distanceTo(p) > live.current.brush.size * 0.35)) dab(p)
      } else ring.visible = false
    }
    const onUp = (e: PointerEvent) => {
      if (sculpt) {
        const done = sculpt.strokes; sculpt = null; orbit.enabled = true
        window.clearTimeout(buildTimer); buildTimer = 0
        if (done.length) live.current.onStrokes(done)
        return
      }
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || e.button !== 0) { down = null; return }
      down = null
      aim(e)
      const tool = live.current.tool
      if (isAdd(tool)) { const p = hitGround(); if (p) live.current.onPlace(tool as ItemKind, spotAt(p)); return }
      const id = hitItem()
      if (id) { live.current.onSelect(id); return }
      const p = hitGround()
      if (p) live.current.onSpot(spotAt(p))
      live.current.onSelect(null)
    }
    const onLeave = () => { ring.visible = false }
    const canvas = renderer.domElement
    canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointermove', onMove); canvas.addEventListener('pointerup', onUp); canvas.addEventListener('pointerleave', onLeave)
    canvas.addEventListener('contextmenu', e => e.preventDefault())

    const applyTool = (t: BuilderTool) => {
      orbit.mouseButtons = SCULPT.has(t) || isAdd(t)
        ? { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }
        : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }
      canvas.style.cursor = SCULPT.has(t) || isAdd(t) ? 'crosshair' : 'grab'
      attach()
    }
    applyTool(live.current.tool)
    api.current = {
      setLayout: l => { if (l === layout) return; layout = l; build(l) },
      setSelected: id => { selected = id; attach() },
      setTool: applyTool,
    }

    const size = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix() }
    const ro = new ResizeObserver(size); ro.observe(el); size()
    let raf = 0
    const frame = () => { raf = requestAnimationFrame(frame); orbit.update(); renderer.render(scene, camera) }
    frame()
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); window.clearTimeout(buildTimer)
      canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointermove', onMove); canvas.removeEventListener('pointerup', onUp); canvas.removeEventListener('pointerleave', onLeave)
      gizmo.detach(); gizmo.dispose(); orbit.dispose()
      if (scenery) disposeTree(scenery)
      disposeTree(statics)
      renderer.dispose(); canvas.remove(); api.current = null
    }
  }, [])

  useEffect(() => { api.current?.setLayout(props.layout) }, [props.layout])
  useEffect(() => { api.current?.setSelected(props.selected) }, [props.selected])
  useEffect(() => { api.current?.setTool(props.tool) }, [props.tool])

  return <div ref={host} className="tb-stage" aria-label="3D view of the Setup Lab test track and its scenery" role="application"/>
}

