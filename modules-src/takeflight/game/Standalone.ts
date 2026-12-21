/**
 * The Take Flight page: boots Babylon on WebGPU (WebGL2 fallback) with a reverse depth buffer, builds the sky, terrain, water,
 * Harrow Field and the Wren, and runs the flight. The flight model ticks at a fixed 120 Hz inside `Simulation`; each frame reads
 * the pilot's devices, advances the sim, interpolates the aircraft between ticks, and moves the camera, terrain, lights, cockpit
 * gauges, HUD and overlay. The start screen picks where and how to fly; Escape pauses. `FlightSession` records and scores each
 * flight: stopping after a landing, ending it from the pause screen or a crash opens the debrief, which can play the touchdown
 * replay re-flown by `TouchdownReplay`. Every Babylon resource, observer and DOM listener belongs to one `Scope` torn down on
 * `pagehide`.
 */
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import { Color4 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Scene } from '@babylonjs/core/scene'
import { createEngine } from '../../rackreel/core/EngineBoot'
import { attachResolution } from '../../rackreel/core/Resolution'
import type { Resolution } from '../../rackreel/core/Resolution'
import { Scope } from '../../trucksim/systems/Scope'
import { resolveTier } from '../../trucksim/render/Quality'
import { createAtmosphere } from '../../trucksim/render/world/Atmosphere'
import type { Atmosphere } from '../../trucksim/render/world/Atmosphere'
import { createPipeline } from '../../trucksim/render/world/Pipeline'
import type { WorldPipeline } from '../../trucksim/render/world/Pipeline'
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import type { AircraftSpec } from '../shared/AircraftSpec'
import { HARROW_FIELD, airportById, nearestAirport } from '../shared/Airports'
import type { AirportSpec } from '../shared/Airports'
import { approachFor, createApproachState } from '../shared/Approach'
import type { ApproachState } from '../shared/Approach'
import { CHECKRIDE_SPECS, LICENCE_LABELS, summarizeFlight } from '../shared/Career'
import { FLEET, fleetSpec } from '../shared/Fleet'
import { hangarEntry } from '../shared/Hangar'
import { liveryFor } from '../shared/Liveries'
import type { CheckrideId } from '../shared/Career'
import { RECORD_VERSION } from '../shared/FlightRecord'
import type { RecordHeader } from '../shared/FlightRecord'
import { TERRAIN, terrainHeight } from '../shared/Terrain'
import { NO_ASSISTS } from '../sim/Assists'
import { FOOT, FPM, SEA_LEVEL_PRESSURE } from '../sim/Atmosphere'
import { runwayContact } from '../sim/Scoring'
import type { EndReason } from '../sim/Scoring'
import { Simulation } from '../sim/Simulation'
import type { InterpolatedState } from '../sim/Simulation'
import { placeStart } from '../sim/Starts'
import type { TouchdownEvent } from '../sim/Telemetry'
import { CALM } from '../sim/Wind'
import { HOURS, WINDS } from '../shared/Conditions'
import { InputManager } from '../input/InputManager'
import type { PilotAction } from '../input/InputManager'
import { AircraftVisual } from '../render/AircraftVisual'
import { Cockpit } from '../render/Cockpit'
import { FLIGHT_QUALITY } from '../render/Quality'
import type { QualityTier } from '../render/Quality'
import { TerrainRenderer } from '../render/TerrainRenderer'
import { TextureLibrary } from '../render/TextureLibrary'
import { WeatherView } from '../render/WeatherView'
import { AssetManager } from '../world/AssetManager'
import { CareerPanel } from '../ui/CareerPanel'
import { Debrief } from '../ui/Debrief'
import { DevOverlay } from '../ui/DevOverlay'
import { FlightMap } from '../ui/FlightMap'
import { FlightTips } from '../ui/FlightTips'
import type { TipContext } from '../ui/FlightTips'
import { Hud } from '../ui/Hud'
import type { HudExtras } from '../ui/Hud'
import { Menus, savedLivery } from '../ui/Menus'
import type { FlightOptions, StartKind } from '../ui/Menus'
import { CameraRig, VIEW_ORDER } from './Cameras'
import { CareerStore } from './CareerStore'
import { allPlaces } from '../shared/Towns'
import { World } from './World'
import { FlightSession } from './FlightSession'
import { TouchdownReplay } from './TouchdownReplay'
import { Radio } from './Radio'
import { TrafficView } from '../render/TrafficView'
import { Boards } from '../ui/Boards'
import { Taa } from '../render/Taa'
import type { RadioConditions } from './Radio'
import { AIRLINES } from '../shared/Airlines'

export interface BootProgress {
  (share: number, text: string): void
}

type Phase = 'menu' | 'flying' | 'paused' | 'debrief' | 'replay'

const VIEW_NAMES = { cockpit: 'Cockpit', chase: 'Chase', tower: 'Tower' } as const

export class Standalone {
  readonly scene: Scene
  spec: AircraftSpec
  readonly sim: Simulation
  private readonly scope = new Scope('takeflight')
  private readonly engine: AbstractEngine
  private tier: QualityTier
  private readonly assets: AssetManager
  private readonly cameras: CameraRig
  private readonly input: InputManager
  private readonly hud: Hud
  private readonly tips: FlightTips
  private readonly map: FlightMap
  private readonly mapAircraft = { x: 0, z: 0, heading: 0 }
  private lastApproach: ApproachState | null = null
  private tipContext: TipContext | null = null
  private readonly menus: Menus
  private readonly dev: DevOverlay
  private readonly session: FlightSession
  private readonly replay: TouchdownReplay
  private readonly debrief: Debrief
  private readonly career = new CareerStore()
  private readonly careerPanel: CareerPanel
  private instrumentsOnly = false
  private failureAnnounced = false
  private radio!: Radio
  private readonly radioConditions: RadioConditions = { hours: 12, wind: { direction: 0, speed: 0, gust: 0, turbulence: 0 }, weather: null as unknown as RadioConditions['weather'], temperatureOffset: 0, pressure: SEA_LEVEL_PRESSURE }
  private submittedSeconds = 0
  private atmosphere!: Atmosphere
  private pipeline: WorldPipeline | null = null
  private terrain!: TerrainRenderer
  private world!: World
  private traffic!: TrafficView
  private boards!: Boards
  private taa!: Taa
  private readonly approachState = createApproachState()
  private readonly ilsNeedles = { name: '', localizer: 0, glideslope: 0 }
  private readonly extras: HudExtras = { view: '', lights: false, parkingBrake: false, glidepath: null, ils: null }
  private weather!: WeatherView
  private towerAirport: AirportSpec = HARROW_FIELD
  private library: TextureLibrary | null = null
  private waterClock = 0
  private debugLook: [number, number, number, number, number, number] | null = null
  private visual!: AircraftVisual
  private cockpit!: Cockpit
  private resolution!: Resolution
  private phase: Phase = 'menu'
  private options: FlightOptions | null = null
  private readonly state: InterpolatedState = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }
  private lightsOn = false
  private parkingBrake = false
  private minimalHud = false
  private simMs = 0
  private endTimer = 0
  private menuOrbit = 0
  private readonly wind = { x: 0, y: 0, z: 0 }
  private readonly eyeWorld = new Vector3()

  private constructor(engine: AbstractEngine, private readonly backend: 'webgpu' | 'webgl2', private readonly canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.engine = engine
    engine.useReverseDepthBuffer = true
    this.scene = new Scene(engine)
    this.scene.useRightHandedSystem = true
    this.scene.clearColor = new Color4(0.6, 0.72, 0.86, 1)
    this.scene.skipPointerMovePicking = true
    this.scene.autoClear = true
    this.spec = FLEET[0]
    this.tier = resolveTier(location.search, backend)
    this.sim = new Simulation({ aircraft: this.spec, ground: TERRAIN, wind: CALM, seed: 1, temperatureOffset: 0, seaLevelPressure: SEA_LEVEL_PRESSURE, assists: { ...NO_ASSISTS } })
    this.assets = new AssetManager(this.scene)
    this.scope.track(this.assets)
    this.cameras = new CameraRig(this.scene)
    this.input = this.scope.track(new InputManager(canvas))
    this.hud = this.scope.track(new Hud(ui))
    this.hud.setVisible(false)
    this.tips = this.scope.track(new FlightTips(this.hud.root, () => this.input.bindings))
    this.map = this.scope.track(new FlightMap(this.hud.root, ui))
    this.radio = new Radio(this.hud.radio)
    this.dev = this.scope.track(new DevOverlay(ui, this.scene, engine, {
      simMs: () => this.simMs,
      assets: () => this.assets.stats,
      terrain: () => this.terrain.stats,
      backend,
      tier: this.tier,
    }))
    this.boards = this.scope.track(new Boards(ui, () => {
      this.boards.hide()
      this.menus.showStart()
    }))
    this.careerPanel = this.scope.track(new CareerPanel(ui, {
      checkride: (id) => this.startCheckride(id),
      cargo: (job, aircraft) => {
        this.careerPanel.hide()
        this.startFlight({ ...this.menus.options, aircraft, airport: job.from, start: 'stand', checkride: null, job, route: null })
      },
      route: (route, aircraft) => {
        this.careerPanel.hide()
        this.startFlight({ ...this.menus.options, aircraft, airport: route.from, start: 'stand', checkride: null, job: null, route })
      },
      join: (id) => {
        void this.career.joinAirline(id).then((error) => this.careerPanel.showAirlines(this.career.profile, error))
      },
      leave: () => {
        void this.career.leaveAirline().then((error) => this.careerPanel.showAirlines(this.career.profile, error))
      },
      back: () => {
        this.careerPanel.hide()
        this.menus.showStart()
      },
    }))
    this.scope.defer(this.career.onChange(() => this.careerPanel.render(this.career.profile, this.career.mode, this.career.username)))
    this.careerPanel.render(this.career.profile, this.career.mode, this.career.username)
    this.menus = this.scope.track(new Menus(ui, this.input, {
      fly: (options) => this.startFlight(options),
      resume: () => this.resume(),
      restart: () => this.options && this.startFlight(this.options),
      end: () => this.endFlight('pilot'),
      quit: () => this.toMenu(),
      quality: (tier) => this.setTier(tier),
      checkrides: () => {
        this.menus.hide()
        this.careerPanel.showCheckrides(this.career.profile)
      },
      cargo: () => {
        this.menus.hide()
        this.careerPanel.showCargo(this.career.profile)
      },
      airlines: () => {
        this.menus.hide()
        this.careerPanel.showAirlines(this.career.profile)
      },
      boards: () => {
        this.menus.hide()
        this.boards.show()
      },
    }, this.tier, `${this.spec.maker} ${this.spec.name}`, this.careerPanel.summary, Object.fromEntries(FLEET.map((spec) => [spec.id, `${spec.maker} ${spec.name}`]))))
    this.session = new FlightSession(this.sim)
    this.scope.defer(() => this.session.dispose())
    this.replay = new TouchdownReplay(TERRAIN)
    this.scope.defer(() => this.replay.stop())
    this.debrief = this.scope.track(new Debrief(ui, {
      replay: () => this.startReplay(),
      continueFlight: () => this.continueFlight(),
      again: () => this.options && this.startFlight(this.options),
      change: () => this.toMenu(),
    }, {
      speed: () => (this.replay.speed = this.replay.speed < 1 ? 1 : 0.5),
      camera: () => this.cameras.mode = this.cameras.mode === 'chase' ? 'tower' : 'chase',
      back: () => this.stopReplay(),
    }))
  }

  static async boot(canvas: HTMLCanvasElement, ui: HTMLElement, report: BootProgress): Promise<Standalone> {
    report(0.05, 'Starting the graphics engine…')
    const boot = await createEngine(canvas)
    const host = new Standalone(boot.engine, boot.backend, canvas, ui)
    await host.build(report)
    boot.watchFirstFrame()
    return host
  }

  /** Console and smoke-test hooks (`window.__takeflight`). */
  get debug(): { sim: Simulation; session: FlightSession; fly(options?: Partial<FlightOptions>): void; view(mode: 'cockpit' | 'chase' | 'tower'): void; look(from: [number, number, number] | null, to?: [number, number, number]): void; end(): void; replay(): void; phase: Phase; counts(): Record<string, number> } {
    return {
      sim: this.sim,
      session: this.session,
      fly: (options) => this.startFlight({ ...this.menus.options, ...options }),
      view: (mode) => this.setView(mode),
      look: (from, to) => {
        this.debugLook = from && to ? [from[0], terrainHeight(from[0], from[2]) + from[1], from[2], to[0], terrainHeight(to[0], to[2]) + to[1], to[2]] : null
        if (this.debugLook) this.terrain.update(from![0], from![1], from![2], Infinity)
      },
      end: () => this.endFlight('pilot'),
      replay: () => this.startReplay(),
      phase: this.phase,
      counts: () => {
        const s = this.scene
        const groups: Record<string, number> = {}
        for (const mesh of s.meshes) {
          const group = 'mesh:' + mesh.name.replace(/#\d+$/, '').replace(/[-_]?\d.*$/, '').split('/').pop()!.slice(0, 40)
          groups[group] = (groups[group] ?? 0) + 1
        }
        return { meshes: s.meshes.length, materials: s.materials.length, textures: s.textures.length, geometries: s.geometries.length, nodes: s.transformNodes.length, heapMb: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576), ...groups }
      },
    }
  }

  private async build(report: BootProgress): Promise<void> {
    const scene = this.scene
    const quality = FLIGHT_QUALITY[this.tier]
    report(0.15, 'Lighting the sky…')
    this.atmosphere = createAtmosphere(scene, { tier: this.tier, camera: this.cameras.camera, hours: HOURS.noon, fogRange: quality.viewDistance * 0.85 })
    this.scope.track(this.atmosphere)
    this.cameras.camera.maxZ = quality.viewDistance * 1.25
    try {
      this.pipeline = createPipeline(scene, this.cameras.camera, this.tier)
      this.scope.track(this.pipeline)
    } catch (error) {
      console.warn('Take Flight: post-processing unavailable', error)
    }
    this.taa = this.scope.track(new Taa(scene, this.cameras.camera))
    this.taa.setEnabled(quality.taa)
    report(0.22, 'Mixing the paint…')
    this.library = await TextureLibrary.load(scene, this.tier)
    if (this.library) this.scope.defer(() => this.library?.dispose())
    report(0.3, 'Raising the hills…')
    this.weather = new WeatherView(scene, this.atmosphere, this.tier, this.backend === 'webgpu')
    this.scope.defer(() => this.weather.dispose())
    this.world = new World(scene, this.library)
    this.scope.defer(() => this.world.dispose())
    this.terrain = this.scope.track(new TerrainRenderer(scene, quality, this.world.root, this.library))
    this.terrain.useKit(this.world.kit)
    this.traffic = this.scope.track(new TrafficView(scene, this.assets, this.world.root))
    this.traffic.range = quality.trafficRange
    report(0.45, 'Painting the runway…')
    this.world.updateAirports(0, 0)
    report(0.6, 'Rolling the Wren out of the hangar…')
    this.visual = await AircraftVisual.load(scene, this.assets, this.spec.model)
    for (const mesh of this.visual.detailMeshes) this.atmosphere.addCaster(mesh)
    this.cockpit = new Cockpit(scene, this.assets, this.visual.root, this.sim.aircraft)
    this.scope.defer(() => {
      this.cockpit.dispose()
      this.visual.dispose()
    })
    this.resolution = attachResolution(this.engine, this.canvas)
    this.resolution.setCap(FLIGHT_QUALITY[this.tier].renderLines)
    const onResize = () => {
      this.engine.resize()
      this.resolution.refit()
    }
    addEventListener('resize', onResize)
    this.scope.defer(() => removeEventListener('resize', onResize))
    const offAction = this.input.onAction((action) => this.onAction(action))
    this.scope.defer(offAction)
    this.placeAt(HARROW_FIELD, 'stand')
    this.sim.paused = true
    report(0.75, 'Loading the countryside…')
    this.showAround(HARROW_FIELD)
    report(0.85, 'Laying out the towns…')
    allPlaces()
    report(0.9, 'Opening your logbook…')
    await this.career.load()
    report(0.95, 'Ready')
    if (new URLSearchParams(location.search).get('perf') === '1') this.dev.setVisible(true)
    const observer = scene.onBeforeRenderObservable.add(() => this.frame())
    this.scope.defer(() => scene.onBeforeRenderObservable.remove(observer))
    this.engine.runRenderLoop(() => scene.render())
    this.scope.defer(() => this.engine.stopRenderLoop())
    this.menus.showStart()
  }

  private setTier(tier: QualityTier): void {
    if (tier === this.tier) return
    this.tier = tier
    const quality = FLIGHT_QUALITY[tier]
    this.atmosphere.setQuality(tier)
    this.atmosphere.setFogRange(quality.viewDistance * 0.85)
    this.pipeline?.setTier(tier)
    this.taa.setEnabled(quality.taa)
    this.resolution.setCap(quality.renderLines)
    this.traffic.range = quality.trafficRange
    this.terrain.setQuality(quality)
    this.library?.setTier(tier)
    this.weather.setQuality(tier)
    this.cameras.camera.maxZ = quality.viewDistance * 1.25
    for (const mesh of this.visual.detailMeshes) this.atmosphere.addCaster(mesh)
  }

  /** Rebases the world on the aircraft, loads the airports around it and builds the terrain under the camera at once (loading screens and new flights). */
  private showAround(airport: AirportSpec): void {
    const a = this.sim.aircraft
    this.world.follow(a.px, a.pz, true)
    this.cameras.originX = this.world.originX
    this.cameras.originZ = this.world.originZ
    this.world.updateAirports(a.px, a.pz)
    this.world.updateTowns(a.px, a.pz, this.atmosphere.night, true)
    this.towerAirport = airport
    this.cameras.setTower(...airport.tower)
    this.sim.interpolate(1, this.state)
    this.toScene(this.state)
    const mode = this.cameras.mode
    this.cameras.mode = 'chase'
    this.cameras.update(this.state, a, 0.4, 0.15, 0, 0)
    this.cameras.mode = mode
    const eye = this.cameras.camera.position
    this.terrain.update(eye.x + this.world.originX, eye.y, eye.z + this.world.originZ, Infinity)
  }

  /** World to scene coordinates (minus the floating origin), in place. */
  private toScene(state: InterpolatedState): void {
    state.x -= this.world.originX
    state.z -= this.world.originZ
  }

  private placeAt(airport: AirportSpec, start: StartKind): void {
    const placed = placeStart(this.sim.aircraft, this.sim.pilot, airport, TERRAIN, start)
    this.parkingBrake = placed.parkingBrake
    this.input.setThrottle(placed.throttle)
    this.sim.settle()
  }

  /** Swaps in another aircraft type between flights: model, cockpit and flight model. */
  private async useAircraft(spec: AircraftSpec): Promise<void> {
    if (spec === this.spec) return
    for (const mesh of this.visual.detailMeshes) this.atmosphere.removeCaster(mesh)
    this.cockpit.dispose()
    this.visual.dispose()
    this.spec = spec
    this.sim.setAircraft(spec)
    this.visual = await AircraftVisual.load(this.scene, this.assets, spec.model)
    for (const mesh of this.visual.detailMeshes) this.atmosphere.addCaster(mesh)
    this.cockpit = new Cockpit(this.scene, this.assets, this.visual.root, this.sim.aircraft)
  }

  private startCheckride(id: CheckrideId): void {
    const setup = CHECKRIDE_SPECS[id].setup
    this.careerPanel.hide()
    this.startFlight({ ...this.menus.options, aircraft: setup.aircraft ?? 'halden-wren', airport: setup.airport, start: setup.start, wind: setup.wind, weather: setup.weather, time: setup.time, assists: { autoTrim: false, stallProtection: false, landingGuidance: false }, checkride: id })
  }

  private startFlight(options: FlightOptions): void {
    const spec = fleetSpec(options.aircraft) ?? FLEET[0]
    if (!options.checkride) {
      const entry = hangarEntry(spec.id)
      if (entry && !this.career.profile.licences.includes(entry.requires)) {
        this.menus.notice(`The ${spec.name} needs the ${LICENCE_LABELS[entry.requires]}. Earn it with a checkride first.`)
        this.menus.showStart()
        return
      }
    }
    this.menus.notice('')
    if (spec !== this.spec) {
      void this.useAircraft(spec).then(() => this.startFlight(options), (error) => {
        console.error(error)
        this.menus.notice('That aircraft could not be loaded.')
        this.menus.showStart()
      })
      return
    }
    this.options = { ...options, assists: { ...options.assists } }
    this.visual.applyLivery(liveryFor(spec.family, savedLivery(spec.family)))
    this.careerPanel.hide()
    this.submittedSeconds = 0
    this.failureAnnounced = false
    const ride = options.checkride ? CHECKRIDE_SPECS[options.checkride] : null
    const airport = airportById(options.airport) ?? HARROW_FIELD
    if (ride?.setup.instrumentsOnly) this.minimalHud = true
    this.hud.setMinimal(this.minimalHud)
    this.instrumentsOnly = this.minimalHud && !options.assists.landingGuidance
    this.setTier(options.tier)
    this.replay.stop()
    this.debrief.hide()
    if (this.phase === 'flying' || this.phase === 'paused') this.session.abandon()
    const header: RecordHeader = { version: RECORD_VERSION, aircraft: this.spec.id, airport: airport.id, start: options.start, wind: { ...WINDS[options.wind] }, seed: (Date.now() & 0x7fffffff) | 1, temperatureOffset: 0, seaLevelPressure: SEA_LEVEL_PRESSURE, assists: { ...this.options.assists }, weather: options.weather, failure: ride?.setup.failure ?? null, payload: options.job ? options.job.kg : options.route ? options.route.passengers * 90 : null, job: options.job ? options.job.id : null, route: options.route ? options.route.id : null, flight: this.flightId(), windKind: options.wind, time: options.time, checkride: options.checkride ?? null }
    this.sim.reset({ wind: header.wind, seed: header.seed, temperatureOffset: header.temperatureOffset, seaLevelPressure: header.seaLevelPressure, assists: this.options.assists, weather: header.weather, failure: header.failure, payload: header.payload })
    this.placeAt(airport, options.start)
    this.showAround(airport)
    this.session.begin(header)
    this.weather.start(HOURS[options.time], airport.elevation)
    const callsign = options.route ? `${AIRLINES[options.route.airline].name.split(' ')[0]} ${options.route.flight.split(' ')[1]}` : this.spec.name
    this.radio.begin(airport, options.route?.to ?? options.job?.to ?? null, options.start, callsign, this.conditions())
    this.lightsOn = options.time === 'night' || options.time === 'evening'
    this.sim.paused = false
    this.phase = 'flying'
    this.endTimer = 0
    this.input.enabled = true
    this.menus.hide()
    this.hud.setVisible(true)
    this.tips.reset()
    this.map.setOpen(false)
    this.map.setDestination(options.route?.to ?? options.job?.to ?? null)
    this.setView(options.start === 'stand' ? 'cockpit' : 'chase')
    if (options.job) this.hud.toast(`Cargo: ${options.job.kg.toLocaleString('en-US')} kg of ${options.job.goods} to ${airportById(options.job.to)?.name ?? options.job.to}. Release the parking brake (P) and go.`, 8)
    else if (options.route) this.hud.toast(`${options.route.flight} to ${airportById(options.route.to)?.name ?? options.route.to}: ${options.route.passengers} passengers, block ${options.route.block} min. Release the parking brake (P) and go.`, 8)
    else if (ride) this.hud.toast(`${ride.title}: ${ride.brief}`, 8)
    else this.hud.toast(options.start === 'stand' ? `Parking brake set: P releases it. Taxi to runway ${airport.runways[0].ends[0]} via A.` : options.start.startsWith('final') ? 'On a 3-mile final: follow the PAPI, two white and two red.' : `Cleared for take-off: full throttle, rotate at ${this.sim.aircraft.spec.vSpeeds.vr} kt.`, 5)
    this.canvas.focus()
  }

  private resume(): void {
    if (this.phase !== 'paused') return
    this.phase = 'flying'
    this.sim.paused = false
    this.input.enabled = true
    this.menus.hide()
    this.canvas.focus()
  }

  /** Ends the flight and opens its debrief. */
  private flightId(): string {
    const bytes = new Uint8Array(10)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => (b % 36).toString(36)).join('')
  }

  private conditions(): RadioConditions {
    const c = this.radioConditions
    c.hours = this.weather.hours
    c.wind = this.sim.env.wind.spec
    c.weather = this.sim.weather
    c.temperatureOffset = this.sim.env.temperatureOffset
    c.pressure = this.sim.env.seaLevelPressure
    return c
  }

  private endFlight(reason: EndReason): void {
    if (this.phase !== 'flying' && this.phase !== 'paused') return
    this.radio.end()
    this.phase = 'debrief'
    this.sim.paused = true
    this.input.enabled = false
    this.menus.hide()
    this.hud.setVisible(false)
    this.map.setOpen(false)
    const { score, record } = this.session.finish(reason, this.sim.aircraft.crashed, this.spec, this.instrumentsOnly)
    const options = this.options
    const checkride = options?.checkride ?? null
    this.debrief.show(score, this.session.recorder.telemetryLog(), { canContinue: reason !== 'crash' && !this.sim.aircraft.crashed && checkride === null, aircraft: `${this.spec.maker} ${this.spec.name}`, airport: (airportById(score.landing?.airport ?? options?.airport ?? '') ?? HARROW_FIELD).name, checkride: checkride ? CHECKRIDE_SPECS[checkride].title : null })
    if (options) {
      const summary = summarizeFlight(score, { aircraft: this.spec.id, airport: options.airport, start: options.start, wind: options.wind, weather: options.weather, time: options.time, seconds: Math.max(0, score.seconds - this.submittedSeconds), resumed: this.submittedSeconds > 0, assists: options.assists, instrumentsOnly: this.instrumentsOnly, engineFailure: this.sim.aircraft.failedEngine >= 0, checkride, job: options.job && this.submittedSeconds === 0 ? options.job.id : null, route: options.route && this.submittedSeconds === 0 ? options.route.id : null })
      this.submittedSeconds = score.seconds
      void this.career.record(summary, record.then((result) => (result ? result.bytes : null))).then((outcome) => {
        if (this.session.score === score) this.debrief.setCareer(CareerPanel.outcome(outcome, this.career.mode))
      })
    }
    void record.then((result) => {
      if (this.session.score === score) this.debrief.setRecord(result ? result.bytes : null, result ? result.raw : 0)
    })
  }

  private continueFlight(): void {
    if (this.phase !== 'debrief') return
    this.debrief.hide()
    this.session.resume()
    this.phase = 'flying'
    this.sim.paused = false
    this.input.enabled = true
    this.hud.setVisible(true)
    this.canvas.focus()
  }

  private startReplay(): void {
    const score = this.session.score
    const header = this.session.header
    if (this.phase !== 'debrief' || !score?.landing || !header) return
    this.replay.start(header, this.session.recorder.inputLog(), this.session.snapshots, score.landing.tick)
    const touchdown = this.session.recorder.touchdowns.find((t) => t.tick === score.landing?.tick)
    if (touchdown) {
      const airport = nearestAirport(touchdown.x, touchdown.z)
      const end = runwayContact(airport, touchdown.x, touchdown.z, touchdown.track)?.end
      const dx = end ? end.dx : 1
      const dz = end ? end.dz : 0
      const side = 45
      this.cameras.setTower(touchdown.x - dx * 70 - dz * side, airport.elevation + 3, touchdown.z - dz * 70 + dx * side)
    }
    this.phase = 'replay'
    this.cameras.mode = 'tower'
    void this.cockpit.setActive(false)
    this.debrief.showReplay()
  }

  private stopReplay(): void {
    if (this.phase !== 'replay') return
    this.replay.stop()
    this.cameras.setTower(...this.towerAirport.tower)
    this.cameras.mode = 'chase'
    this.phase = 'debrief'
    this.debrief.reveal()
  }

  private touchdownToast(event: TouchdownEvent): void {
    const contact = runwayContact(nearestAirport(event.x, event.z), event.x, event.z, event.track)
    const sink = Math.round(event.sinkRate / FPM)
    let where = ''
    if (contact) {
      const feet = Math.round(Math.abs(contact.cross) / FOOT)
      where = feet < 3 ? ' · on the centreline' : ` · ${feet} ft ${contact.cross > 0 ? 'right' : 'left'} of centreline`
    }
    this.hud.toast(`Touchdown ${sink} fpm · ${event.g.toFixed(2)} G${where}`, 4)
  }

  private toMenu(): void {
    if (this.phase === 'flying' || this.phase === 'paused') this.session.abandon()
    this.replay.stop()
    this.debrief.hide()
    this.phase = 'menu'
    this.sim.paused = true
    this.hud.setVisible(false)
    this.setView('chase')
    const airport = airportById(this.menus.options.airport) ?? HARROW_FIELD
    this.placeAt(airport, 'stand')
    this.showAround(airport)
    this.menus.showStart()
  }

  private setView(mode: 'cockpit' | 'chase' | 'tower'): void {
    this.cameras.mode = mode
    this.input.lookYaw = 0
    this.input.lookPitch = 0
    void this.cockpit.setActive(mode === 'cockpit')
  }

  private onAction(action: PilotAction): void {
    const pilot = this.sim.pilot
    if (action === 'pause') {
      if (this.phase === 'replay') {
        this.stopReplay()
        return
      }
      if (this.phase === 'flying' && this.map.open) {
        this.map.setOpen(false)
        return
      }
      if (this.phase === 'flying') {
        this.phase = 'paused'
        this.sim.paused = true
        this.input.enabled = false
        this.menus.showPause()
      } else if (this.phase === 'paused') this.resume()
      return
    }
    if (action === 'devOverlay') {
      this.dev.toggle()
      return
    }
    if (this.phase !== 'flying') return
    const detents = this.spec.controls.flapDetents
    if (action === 'flapsDown') pilot.flaps = Math.min(detents.length - 1, pilot.flaps + 1)
    else if (action === 'flapsUp') pilot.flaps = Math.max(0, pilot.flaps - 1)
    else if (action === 'gear') {
      if (this.spec.controls.retractable) pilot.gear = pilot.gear >= 0.5 ? 0 : 1
      else this.hud.toast(`The ${this.spec.name} has fixed gear`)
    } else if (action === 'parkingBrake') {
      this.parkingBrake = !this.parkingBrake
      pilot.parkingBrake = this.parkingBrake ? 1 : 0
      this.hud.toast(this.parkingBrake ? 'Parking brake set' : 'Parking brake released')
    } else if (action === 'atis') {
      this.radio.atis(this.sim.aircraft.px, this.sim.aircraft.pz, this.conditions())
    } else if (action === 'view') {
      const next = VIEW_ORDER[(VIEW_ORDER.indexOf(this.cameras.mode) + 1) % VIEW_ORDER.length]
      this.setView(next)
    } else if (action === 'lights') this.lightsOn = !this.lightsOn
    else if (action === 'map') {
      this.map.toggle()
      this.canvas.focus()
    } else if (action === 'tips') this.hud.toast(this.tips.toggle() ? 'Flight tips on (T turns them off)' : 'Flight tips off (T turns them back on)')
    else if (action === 'hud') {
      if (this.options?.checkride && CHECKRIDE_SPECS[this.options.checkride].setup.instrumentsOnly) {
        this.hud.toast('Instrument checkride: the HUD stays on the essentials')
        return
      }
      this.minimalHud = !this.minimalHud
      this.hud.setMinimal(this.minimalHud)
      if (!this.minimalHud) this.instrumentsOnly = false
    }
  }

  private approach(): ApproachState | null {
    const a = this.sim.aircraft
    return approachFor(a.px, a.py, a.pz, a.heading, 1.3, this.approachState)
  }

  /** The HUD's state: view, lights, brakes, ILS needles on ILS runways (an instrument, always shown), the glidepath bar with landing guidance. */
  private hudExtras(): HudExtras {
    const extras = this.extras
    extras.view = VIEW_NAMES[this.cameras.mode]
    extras.lights = this.lightsOn
    extras.parkingBrake = this.parkingBrake
    const approach = this.approach()
    this.lastApproach = approach
    extras.glidepath = approach && this.options?.assists.landingGuidance && approach.distance < 12000 ? approach.glideslope : null
    if (approach && approach.ils) {
      this.ilsNeedles.name = approach.end.name
      this.ilsNeedles.localizer = approach.localizer
      this.ilsNeedles.glideslope = approach.glideslope
      extras.ils = this.ilsNeedles
    } else extras.ils = null
    return extras
  }

  private frame(): void {
    const dt = Math.min(0.1, this.engine.getDeltaTime() / 1000)
    const frameMs = this.engine.getDeltaTime()
    const sim = this.sim
    this.input.update(dt, sim.pilot, this.spec.controls.flapDetents.length)
    sim.pilot.parkingBrake = this.parkingBrake ? 1 : 0
    const t0 = performance.now()
    let share = sim.advance(dt)
    this.simMs = performance.now() - t0
    let shown = sim
    const replaySim = this.phase === 'replay' ? this.replay.sim : null
    if (replaySim) {
      share = this.replay.update(dt)
      shown = replaySim
      this.debrief.updateReplay(this.replay.progress, this.replay.clock, this.replay.speed)
    }
    shown.interpolate(share, this.state)
    const aircraft = shown.aircraft
    if (this.world.follow(this.state.x, this.state.z)) {
      this.cameras.originX = this.world.originX
      this.cameras.originZ = this.world.originZ
    }
    if (this.phase !== 'replay') {
      const near = nearestAirport(this.state.x, this.state.z)
      if (near !== this.towerAirport) {
        this.towerAirport = near
        this.cameras.setTower(...near.tower)
      }
    }
    this.toScene(this.state)
    const camera = this.cameras.camera
    let lookYaw = this.input.lookYaw
    let lookPitch = this.input.lookPitch
    if (this.phase === 'menu') {
      this.menuOrbit += dt * 0.08
      lookYaw = this.menuOrbit
      lookPitch = 0.12
    }
    const zoom = this.input.wheel
    this.input.wheel = 0
    this.cameras.update(this.state, aircraft, lookYaw, lookPitch, zoom, dt)
    const look = this.debugLook
    if (look) {
      if (this.world.follow(look[0], look[2], true)) {
        this.cameras.originX = this.world.originX
        this.cameras.originZ = this.world.originZ
      }
      const ox = this.world.originX
      const oz = this.world.originZ
      this.cameras.lookFrom(look[0] - ox, look[1], look[2] - oz, look[3] - ox, look[4], look[5] - oz)
    }
    const pixels = this.cameras.pixelsFor(this.state, this.spec.wing.span, this.engine.getRenderHeight())
    this.visual.update(this.state, aircraft, pixels, this.lightsOn, dt)
    const eyeX = camera.position.x + this.world.originX
    const eyeZ = camera.position.z + this.world.originZ
    this.world.updateAirports(eyeX, eyeZ)
    this.world.updateTowns(eyeX, eyeZ, this.atmosphere.night)
    this.traffic.update(eyeX, eyeZ, this.weather.hours * 3600, sim.env.wind.spec.direction, sim.env.wind.spec.speed, dt)
    this.terrain.update(eyeX, camera.position.y, eyeZ)
    this.atmosphere.update(camera.position)
    this.weather.update(dt, shown, camera.position, this.world.originX, this.world.originZ, this.phase === 'flying')
    const shadows = this.atmosphere.shadows
    if (shadows instanceof CascadedShadowGenerator) shadows.shadowMaxZ = Math.min(FLIGHT_QUALITY[this.tier].viewDistance, 260 + Math.max(0, aircraft.agl) * 2.5)
    sim.env.wind.sample(10, this.wind)
    this.eyeWorld.set(eyeX, camera.position.y, eyeZ)
    const airports = this.world.loadedAirports
    for (let i = 0; i < airports.length; i++) airports[i].update(this.eyeWorld, this.wind.x, this.wind.z, this.atmosphere.night)
    this.waterClock += dt
    this.terrain.animateWater(this.waterClock, Math.min(1, sim.env.wind.spec.speed / 14))
    this.cockpit.update(sim.applied, FLIGHT_QUALITY[this.tier].gaugeHz, dt)
    if (this.phase === 'flying' || this.phase === 'paused') {
      this.hud.update(aircraft, sim.applied, this.hudExtras(), dt)
      const m = this.mapAircraft
      m.x = aircraft.px
      m.z = aircraft.pz
      m.heading = aircraft.heading
      this.map.update(m, this.traffic.poses, this.traffic.count, dt)
      if (this.phase === 'flying') {
        const context = this.tipContext ?? (this.tipContext = { aircraft, input: sim.applied, approach: null, parkingBrake: false })
        context.aircraft = aircraft
        context.input = sim.applied
        context.approach = this.lastApproach
        context.parkingBrake = this.parkingBrake
        this.tips.update(context, dt)
      }
    }
    this.dev.update(frameMs, dt)
    this.resolution.update(performance.now(), this.engine.getFps())
    if (this.phase === 'flying') {
      this.radio.update(aircraft, this.parkingBrake, this.conditions(), this.traffic.poses, this.traffic.count)
      if (aircraft.failedEngine >= 0 && !this.failureAnnounced) {
        this.failureAnnounced = true
        this.hud.toast(`Engine ${aircraft.failedEngine + 1} failed: rudder toward the live engine, keep the speed, fly the circuit and land`, 7)
      }
      this.session.pump()
      const touchdown = this.session.takeTouchdown()
      if (touchdown && !aircraft.crashed) this.touchdownToast(touchdown)
      if (aircraft.crashed) {
        this.endTimer += dt
        if (this.endTimer > 2) this.endFlight('crash')
      } else if (this.session.stoppedAfterLanding(aircraft, dt)) this.endFlight('stopped')
    }
  }

  dispose(): void {
    this.scope.dispose()
    this.scene.dispose()
    this.engine.dispose()
  }
}

