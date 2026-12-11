import wasmUrl from '../../wasm/arena.wasm?url'
import { GRENADE, WEAPONS, WEAPON_IDS, type WeaponId } from '../../../../server/arena/weapons.mjs'
import { GlBridge, type ArenaExports } from './Bridge'
import { ModelLoader } from './Models'

export type ArenaQuality = 'low' | 'high' | 'ultra'

export enum EventType {
  Shot = 1,
  LocalHit = 2,
  GrenadeThrow = 3,
  GrenadeBlast = 4,
  PlayerHurt = 5,
  RaiderKilled = 6,
  TargetDropped = 7,
  TargetMissed = 8,
  Sound = 9,
  BlastHit = 10,
}

export interface ArenaEventRecord {
  type: number
  a: number
  b: number
  c: number
  f: Float32Array
}

export interface Contact {
  x: number
  z: number
  team: 0 | 1
  noisy: boolean
}

export interface Readout {
  id: WeaponId
  name: string
  ammo: number
  magazine: number
  reserve: number | null
  reloading: boolean
  reloadProgress: number
  spread: number
  zoom: number
  scoped: 0 | 1 | 2
  grenades: number
}

const MODEL_BASE = '/models/arena/'
const MODELS: [number, string][] = [
  [0, `${MODEL_BASE}weapons/assault-rifle.glb`],
  [1, `${MODEL_BASE}weapons/battle-rifle.glb`],
  [2, `${MODEL_BASE}weapons/pistol.glb`],
  [3, `${MODEL_BASE}weapons/sniper-rifle.glb`],
  [4, `${MODEL_BASE}weapons/frag-grenade.glb`],
  [5, `${MODEL_BASE}raider.glb`],
]
const MODES: Record<string, number> = { auto: 0, burst: 1, semi: 2 }
const EVENT_BYTES = 56
const STATE_CONTACTS = 45
export const ACTIONS = ['idle', 'firing', 'reloading', 'switching', 'throwing'] as const

export enum Key {
  Forward = 1,
  Back = 2,
  Left = 4,
  Right = 8,
  Jump = 16,
  Sprint = 32,
  Fire = 64,
  Aim = 128,
}

export class ArenaEngine {
  readonly exports: ArenaExports
  private readonly bridge: GlBridge
  private readonly loader: ModelLoader
  private stateInts = new Int32Array(0)
  private stateFloats = new Float32Array(0)
  private statePointer = 0
  private scratch = 0
  private width = 1
  private height = 1

  private constructor(readonly canvas: HTMLCanvasElement, readonly gl: WebGL2RenderingContext, instance: WebAssembly.Instance, bridge: GlBridge) {
    this.exports = instance.exports as unknown as ArenaExports
    this.bridge = bridge
    this.loader = new ModelLoader(this.exports, bridge)
  }

  static async create(canvas: HTMLCanvasElement, quality: ArenaQuality): Promise<ArenaEngine> {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false })
    if (!gl) throw new Error('WebGL2 is not available')
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float is not available')
    gl.getExtension('OES_texture_float_linear')
    const bridge = new GlBridge(gl)
    const imports = { env: bridge.imports() }
    const response = fetch(wasmUrl)
    let instance: WebAssembly.Instance
    try {
      instance = (await WebAssembly.instantiateStreaming(response, imports)).instance
    } catch {
      const bytes = await (await fetch(wasmUrl)).arrayBuffer()
      instance = (await WebAssembly.instantiate(bytes, imports)).instance
    }
    const exports = instance.exports as unknown as ArenaExports
    bridge.attach(exports.memory)
    exports.__wasm_call_ctors()
    const engine = new ArenaEngine(canvas, gl, instance, bridge)
    engine.configureWeapons()
    engine.measure(quality)
    exports.arena_init(quality === 'ultra' ? 2 : quality === 'high' ? 1 : 0, engine.width, engine.height)
    if (bridge.errors.length) throw new Error(bridge.errors.join('\n'))
    engine.statePointer = exports.state_ptr()
    engine.scratch = exports.arena_alloc(256)
    engine.refreshViews()
    return engine
  }

  get errors(): readonly string[] {
    return this.bridge.errors
  }

  loadModels(): Promise<void> {
    return MODELS.reduce<Promise<void>>((chain, [slot, url]) => chain.then(() => this.loader.load(slot, url)).catch(error => console.error(error)), Promise.resolve())
  }

  private configureWeapons(): void {
    const exports = this.exports
    const pointer = exports.arena_alloc(64)
    WEAPON_IDS.forEach((id, index) => {
      const spec = WEAPONS[id]
      const values = [spec.damage, spec.headMultiplier, spec.roundInterval, spec.burstDelay, spec.spread, spec.moveSpread, spec.reload, spec.range, spec.zoom, spec.zoom2, spec.zoomSpread, spec.recoil.pitch, spec.recoil.yaw, spec.recoil.recover]
      new Float32Array(exports.memory.buffer, pointer, values.length).set(values)
      exports.weapon_spec(index, MODES[spec.mode] ?? 0, spec.burst, spec.magazine, pointer)
    })
    exports.arena_free(pointer)
    exports.grenade_spec(GRENADE.fuse, GRENADE.radius, GRENADE.innerRadius, GRENADE.damage, GRENADE.speed, GRENADE.lift)
  }

  private quality: ArenaQuality = 'low'

  private measure(quality: ArenaQuality): void {
    this.quality = quality
    const ratio = quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.max(16, Math.round(this.canvas.clientWidth * ratio))
    const height = Math.max(16, Math.round(this.canvas.clientHeight * ratio))
    this.canvas.width = width
    this.canvas.height = height
    this.width = width
    this.height = height
  }

  resize(): void {
    const before = `${this.width}x${this.height}`
    this.measure(this.quality)
    if (`${this.width}x${this.height}` !== before) this.exports.arena_resize(this.width, this.height)
  }

  private refreshViews(): void {
    const buffer = this.exports.memory.buffer
    if (this.stateInts.buffer !== buffer) {
      this.stateInts = new Int32Array(buffer, this.statePointer, this.exports.state_size() >> 2)
      this.stateFloats = new Float32Array(buffer, this.statePointer, this.exports.state_size() >> 2)
    }
  }

  frame(time: number, dt: number): ArenaEventRecord[] {
    this.exports.events_clear()
    this.exports.arena_frame(time, dt)
    this.refreshViews()
    const count = this.exports.events_count()
    if (!count) return []
    const pointer = this.exports.events_ptr()
    const buffer = this.exports.memory.buffer
    const list: ArenaEventRecord[] = []
    for (let i = 0; i < count; i++) {
      const base = pointer + i * EVENT_BYTES
      const ints = new Int32Array(buffer, base, 4)
      list.push({ type: ints[0], a: ints[1], b: ints[2], c: ints[3], f: new Float32Array(buffer.slice(base + 16, base + 56)) })
    }
    return list
  }

  private int(index: number): number {
    this.refreshViews()
    return this.stateInts[index]
  }

  private float(index: number): number {
    this.refreshViews()
    return this.stateFloats[index]
  }

  pose(): { x: number; y: number; z: number; yaw: number; pitch: number } {
    return { x: this.float(0), y: this.float(1), z: this.float(2), yaw: this.float(3), pitch: this.float(4) }
  }

  eye(): { x: number; y: number; z: number } {
    return { x: this.float(5), y: this.float(6), z: this.float(7) }
  }

  get alive(): boolean {
    return this.int(8) !== 0
  }

  get weapon(): WeaponId {
    return WEAPON_IDS[this.int(12)] ?? 'battle'
  }

  get action(): (typeof ACTIONS)[number] {
    return ACTIONS[this.int(22)] ?? 'idle'
  }

  readout(): Readout {
    const id = this.weapon
    const reserve = this.int(15)
    return {
      id,
      name: WEAPONS[id].name,
      ammo: this.int(13),
      magazine: this.int(14),
      reserve: reserve < 0 ? null : reserve,
      reloading: this.int(16) !== 0,
      reloadProgress: this.float(17),
      spread: this.float(18),
      zoom: this.float(19),
      scoped: this.int(20) as 0 | 1 | 2,
      grenades: this.int(21),
    }
  }

  contacts(): Contact[] {
    const count = this.int(44)
    const list: Contact[] = []
    for (let i = 0; i < count; i++) {
      const base = STATE_CONTACTS + i * 4
      list.push({ x: this.float(base), z: this.float(base + 1), team: this.float(base + 2) > 0.5 ? 1 : 0, noisy: this.float(base + 3) > 0.5 })
    }
    return list
  }

  spawn(team: 0 | 1): { x: number; y: number; z: number; yaw: number } {
    this.exports.arena_spawn(team, this.scratch)
    const values = new Float32Array(this.exports.memory.buffer, this.scratch, 4)
    return { x: values[0], y: values[1], z: values[2], yaw: values[3] }
  }

  respawn(position: { x: number; y: number; z: number }, yaw: number): void {
    this.exports.player_respawn(position.x, position.y, position.z, yaw)
  }

  setAlive(alive: boolean): void {
    this.exports.player_alive(alive ? 1 : 0)
    this.exports.weapons_enable(alive ? 1 : 0)
  }

  setWeaponsEnabled(enabled: boolean): void {
    this.exports.weapons_enable(enabled ? 1 : 0)
  }

  setReserve(rounds: number | null): void {
    this.exports.weapons_reserve(rounds === null ? -1 : Math.max(0, Math.round(rounds)))
  }

  refill(): void {
    this.exports.weapons_refill()
  }

  select(id: WeaponId, instant = false): void {
    const index = WEAPON_IDS.indexOf(id)
    if (index < 0) return
    if (instant) this.exports.weapons_force(index)
    else this.exports.input_select(index)
  }

  totalAmmo(): number {
    return this.exports.weapons_total()
  }

  setGrenades(count: number, regenSeconds = 0): void {
    this.exports.weapons_grenades(count, regenSeconds)
  }

  setTracers(colors: readonly number[]): void {
    const list = colors.slice(0, 3)
    this.exports.set_tracers(list.length, list[0] ?? 0, list[1] ?? 0, list[2] ?? 0)
  }

  hurtFlash(amount: number): void {
    this.exports.player_hurt_flash(amount)
  }

  lineOfSight(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): boolean {
    return this.exports.line_of_sight(a.x, a.y, a.z, b.x, b.y, b.z) !== 0
  }
}
