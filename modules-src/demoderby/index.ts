/** Demo Derby entry: boots the shared engine at a full-HD render floor with the tier's post chain, builds the fair arena, runs the garage preview, then the heat (player + AI field) with component damage, sparks, shrapnel, lost parts (bumpers, wheels, hoods, lids, exhausts), fire, steam, tire smoke from rubbing fenders, dragging-exhaust sparks, stall puffs and tire marks, the HUD with its damage diagram, results and the board; lowers the render floor when frames run slow; freed on pagehide. */
import * as THREE from 'three/webgpu'
import type RAPIER from '@dimforge/rapier3d-compat'
import { App, Hud, Input, PhysicsWorld, Scores, applyEnvironment, createLighting, createPost, mountGraphicsSettings, prepareModuleTuning, resolveQuality } from '../../engine'
import { aiLevelById, bodyById, config, damageFor, paintById, type Action } from './config'
import { createArena } from './models/Arena'
import type { ParkScenery } from './models/ParkScenery'
import { createDebris } from './models/Debris'
import { createParticles } from './models/Particles'
import { createTrackMarks } from './models/TrackMarks'
import { createSky } from './models/Sky'
import { createBrain, driveAi, type AiBrain } from './systems/Ai'
import { createChaseCamera, type ChaseCamera } from './systems/Camera'
import { PANELS, type DamageNews } from './systems/Damage'
import { Heat } from './systems/Heat'
import { loadLook, opponentLook, saveLook, type CarLook } from './systems/Look'
import { Vehicle } from './systems/Vehicle'
import { createGarage, type HeatSettings, type ResultRow } from './ui/Garage'

declare global {
  interface Window {
    __tlModule?: { app: App; backend: string; tier: string; steps: () => number }
    __demoderby?: { cars: () => readonly Vehicle[]; park: () => ParkScenery | null; camera: ChaseCamera }
  }
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing #${id}`)
  return element as T
}

function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function ordinal(n: number): string {
  const rem = n % 100
  if (rem >= 11 && rem <= 13) return `${n}th`
  const last = n % 10
  return `${n}${last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th'}`
}

/** Renders the sky dome over a dirt disc into a PMREM environment so paint, chrome and glass reflect the fair's sky. */
function bakeEnvironment(app: App): void {
  try {
    const envScene = new THREE.Scene()
    envScene.add(createSky({ ...config.sky, radius: 90 }))
    const ground = new THREE.Mesh(new THREE.CircleGeometry(85, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(config.arena.groundColor) }))
    ground.position.y = -1.5
    envScene.add(ground)
    const pmrem = new THREE.PMREMGenerator(app.renderer)
    const target = pmrem.fromScene(envScene, 0, 0.1, 100)
    const scene = app.scene as THREE.Scene & { environmentIntensity?: number }
    scene.environment = target.texture
    scene.environmentIntensity = 0.55
    app.own({
      dispose() {
        scene.environment = null
        target.dispose()
        pmrem.dispose()
        ground.geometry.dispose()
        ground.material.dispose()
      },
    })
  } catch (error) {
    console.warn('[demoderby] environment bake failed', error)
  }
}

async function boot(): Promise<void> {
  const container = byId<HTMLElement>('stage')
  document.title = `${config.meta.title} · the library`
  document.documentElement.style.setProperty('--module-accent', config.meta.accent)
  const tuning = await prepareModuleTuning(config.meta.id, { config })
  if (!tuning.open) return

  const app = await App.create({ container, config: config.engine })
  const quality = resolveQuality(config.engine.quality, app.backend)
  mountGraphicsSettings(quality.tier)
  const tierLook = config.looks[quality.tier]
  app.setPixelRatioCap(quality.settings.pixelRatioCap)
  let renderFloor = quality.settings.minRenderHeight ?? tierLook.minRenderHeight
  app.setRenderHeightFloor(renderFloor)
  app.own(applyEnvironment(app.scene, config.engine.environment))
  const lighting = app.own(createLighting(config.engine.lighting, quality.settings))
  lighting.sun.shadow.bias = -0.0004
  lighting.sun.shadow.normalBias = 0.025
  lighting.sun.shadow.radius = 3
  app.graph.add('world', lighting.root)
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
  const effects = tierLook.post && reducedMotion ? { ...tierLook.post, grain: undefined } : tierLook.post
  app.own(createPost(app, { ...config.engine.post, effects: effects ?? undefined }, { ...quality.settings, post: !!effects }))
  app.graph.add('world', createSky(config.sky))
  bakeEnvironment(app)

  const input = app.own(new Input<Action>(container, config.bindings, config.engine.input))
  const hud = app.own(new Hud(config.engine.hud, config.meta.accent))
  const physics = app.own(await PhysicsWorld.create(config.engine.physics))
  const { rapier, world } = physics
  const events = new rapier.EventQueue(true)
  app.own({ dispose: () => events.free() })

  const arena = app.own(createArena(config.arena, 7, tierLook.dirtTexture))
  app.graph.add('world', arena.root)
  world.createCollider(rapier.ColliderDesc.cuboid(config.arena.groundSize / 2, 0.5, config.arena.groundSize / 2).setTranslation(0, -0.5, 0).setFriction(1))
  for (const barrier of arena.barriers) {
    world.createCollider(rapier.ColliderDesc.cuboid(barrier.half.x, barrier.half.y, barrier.half.z).setTranslation(barrier.position.x, barrier.position.y, barrier.position.z).setFriction(0.4).setRestitution(0.2))
  }
  const dust = app.own(createParticles(config.dust, { opacity: 0.5, rise: 0.7, grow: 2.6, drag: 1.4 }))
  const smoke = app.own(createParticles(config.smoke, { opacity: 0.38, rise: 1.4, grow: 3, drag: 0.8 }))
  const steam = app.own(createParticles(config.steam, { opacity: 0.45, rise: 1.8, grow: 2.8, drag: 1 }))
  const fire = app.own(createParticles(config.fire, { opacity: 0.85, rise: 1.8, grow: 0.35, drag: 1.4, additive: true, brightness: 2.2, endColor: '#c2410c' }))
  const sparks = app.own(createParticles(config.sparks, { opacity: 1, rise: 0, gravity: 9.8, grow: 0.4, drag: 0.6, additive: true, brightness: 5, endColor: '#ff5a14', hard: true }))
  for (const system of [dust, smoke, steam, fire, sparks]) app.graph.add('fx', system.object)
  const halfL = config.arena.length / 2
  const halfW = config.arena.width / 2
  let park: ParkScenery | null = null
  let parkName = ''
  let closing = false
  const loadPark = async (): Promise<void> => {
    try {
      const { createParkScenery } = await import('./models/ParkScenery')
      const scenery = await createParkScenery(quality.tier === 'low' ? 140 : 240)
      if (closing) {
        scenery.dispose()
        return
      }
      arena.fitToLot(scenery.lot.module)
      chase.setStand(config.camera.parkStandPosition)
      app.graph.add('world', scenery.root)
      park = app.own(scenery)
      parkName = scenery.name
      screens.setParkNote(`Tonight's heats run at ${scenery.name}, a Thrill Park built by ${scenery.owner}.`)
    } catch (error) {
      console.warn('[demoderby] park scenery failed', error)
    }
  }
  const debris = app.own(createDebris({ halfL, halfW }, config.debris.count, config.debris.life))
  app.graph.add('props', debris.root)
  const marks = app.own(createTrackMarks(config.arena.length + 2, config.arena.width + 2, tierLook.trackMarks))
  app.graph.add('world', marks.mesh)

  const chase = createChaseCamera(config.camera)
  const garageScreen = byId<HTMLElement>('screen-garage')
  const garageCard = byId<HTMLElement>('garage-form')
  const garageCardClear = (): number => {
    const width = window.innerWidth
    if (garageScreen.hidden || width <= 0) return 0
    return garageCard.getBoundingClientRect().right / width
  }
  const banner = byId<HTMLElement>('banner')
  const healthWrap = byId<HTMLElement>('health')
  const healthBar = byId<HTMLElement>('health-bar')
  const engineBar = byId<HTMLElement>('engine-bar')
  const healthText = byId<HTMLElement>('health-text')
  const engineText = byId<HTMLElement>('engine-text')
  const diagramCells = new Map<string, HTMLElement>()
  for (const cell of Array.from(document.querySelectorAll<HTMLElement>('#damage-diagram [data-part]'))) diagramCells.set(cell.dataset.part ?? '', cell)
  const damageNote = byId<HTMLElement>('damage-note')
  let diagramVersion = -1

  const status = hud.panel('top-left', config.meta.title)
  const showCars = hud.stat(status, 'Still running', '–')
  const showClock = hud.stat(status, 'Heat clock', '0:00')
  const showPoints = hud.stat(status, 'Points', '0')
  const showRate = hud.stat(status, 'Frame rate', '–')
  const hint = hud.panel('bottom-left')
  hint.textContent = config.hud.controlsHint
  hint.style.maxWidth = '340px'
  hint.hidden = true
  status.hidden = true

  let cars: Vehicle[] = []
  let brains = new Map<number, AiBrain>()
  let heat: Heat | null = null
  let preview: Vehicle | null = null
  let nextId = 1
  let heatId = 0
  let scoreSent = false
  let watching = false
  let steps = 0
  let resultsShown = false
  const carColliders = new Set<number>()
  const wheelFilter = (collider: RAPIER.Collider): boolean => !carColliders.has(collider.handle)

  const spawnVehicle = (look: CarLook, isPlayer: boolean, position: THREE.Vector3, yaw: number): Vehicle => {
    const vehicle = new Vehicle(nextId++, look, bodyById(look.body), isPlayer, physics, config.vehicle, position, yaw)
    app.graph.add('props', vehicle.model.root)
    app.graph.add('props', vehicle.model.shadow)
    carColliders.add(vehicle.collider.handle)
    vehicle.sync(1)
    return vehicle
  }
  const removeVehicle = (vehicle: Vehicle): void => {
    carColliders.delete(vehicle.collider.handle)
    vehicle.dispose()
  }

  const clearField = (): void => {
    for (const car of cars) removeVehicle(car)
    cars = []
    brains = new Map()
    heat = null
    debris.clear()
    marks.clear()
    diagramVersion = -1
  }

  const setPreview = (look: CarLook): void => {
    if (preview) removeVehicle(preview)
    preview = spawnVehicle(look, true, new THREE.Vector3(0, 0, 0), Math.PI * 0.15)
  }

  const playerLabel = (car: Vehicle): string => `#${car.look.number} ${bodyById(car.look.body).name.split(' ')[1] ?? ''}`.trim()

  const resultRows = (): ResultRow[] => {
    const list = cars.map((car) => ({ car, place: car.place || 0 }))
    list.sort((a, b) => (a.place || 0.5) - (b.place || 0.5))
    return list.map(({ car }) => ({ place: car.place || 0, label: car.isPlayer ? `${playerLabel(car)} (you)` : playerLabel(car), hits: car.hitsLanded, knockouts: car.knockouts, points: car.points, isPlayer: car.isPlayer }))
  }

  const submitScore = (): void => {
    if (!heat || scoreSent) return
    scoreSent = true
    void Scores.submit(config.meta.id, heat.playerScore(), { key: `heat-${heatId}` })
  }

  const screens = createGarage(loadLook(), {
    onLook(look) {
      saveLook(look)
      setPreview(look)
    },
    onStart(look, settings) {
      saveLook(look)
      startHeat(look, settings)
    },
    onAgain() {
      if (lastSettings && lastLook) startHeat(lastLook, lastSettings)
    },
    onWatch() {
      watching = true
      screens.hideAll()
      chase.setMode('stand')
    },
    onGarage() {
      toGarage()
    },
  })

  let lastLook: CarLook | null = null
  let lastSettings: HeatSettings | null = null

  const toGarage = (): void => {
    submitScore()
    clearField()
    watching = false
    resultsShown = false
    banner.hidden = true
    healthWrap.hidden = true
    status.hidden = true
    hint.hidden = true
    chase.setMode('garage')
    setPreview(lastLook ?? loadLook())
    screens.showGarage()
  }

  const startHeat = (look: CarLook, settings: HeatSettings): void => {
    lastLook = look
    lastSettings = settings
    if (preview) {
      removeVehicle(preview)
      preview = null
    }
    submitScore()
    clearField()
    heatId++
    scoreSent = false
    watching = false
    resultsShown = false
    const level = aiLevelById(settings.level)
    const count = settings.opponents + 1
    const taken = new Set<string>([look.number])
    const looks: CarLook[] = [look]
    for (let i = 1; i < count; i++) {
      const opponent = opponentLook(heatId * 97 + i * 13 + Date.now() % 1000, taken)
      taken.add(opponent.number)
      looks.push(opponent)
    }
    const ring = config.heat.spawnRing
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.PI / count
      const position = new THREE.Vector3(Math.cos(angle) * halfL * ring, 0, Math.sin(angle) * halfW * ring)
      const yaw = Math.atan2(-position.x, -position.z)
      const car = spawnVehicle(looks[i], i === 0, position, yaw)
      cars.push(car)
      if (i > 0) brains.set(car.id, createBrain(level, heatId * 1000 + i * 7919))
    }
    heat = new Heat(cars, damageFor(settings.damage), config.scoring, config.heat.countdownSeconds, config.heat.finishHoldSeconds)
    screens.hideAll()
    chase.setMode('chase')
    chase.snap()
    status.hidden = false
    hint.hidden = false
    healthWrap.hidden = false
    banner.hidden = false
    banner.classList.remove('is-warn')
    banner.textContent = 'Get set'
    hud.toast(`${count} cars on the pad${parkName ? ` at ${parkName}` : ''}. Last one running wins.`)
  }

  const showResults = (): void => {
    if (!heat || resultsShown) return
    resultsShown = true
    const player = heat.player
    const finished = heat.state.phase === 'finished'
    const place = player?.place ?? 0
    const title = finished && place === 1 ? 'Last car standing!' : place > 0 ? `You finished ${ordinal(place)} of ${cars.length}` : 'Results'
    const line = player
      ? player.outReason === 'idle'
        ? 'Called out of the heat for 60 seconds without a hit. Keep moving and keep hitting.'
        : player.outReason === 'wrecked'
          ? `Wrecked after ${formatClock(player.survived)} with ${player.hitsLanded} hits landed.`
          : `${player.hitsLanded} hits landed and ${player.knockouts} knockouts in ${formatClock(player.survived)}.`
      : ''
    screens.showResults(title, line, resultRows(), finished ? 'Heat over' : 'You are out', !finished)
    chase.setMode('stand')
  }

  let shake = 0
  const impactVelocity = new THREE.Vector3()
  const impact = (point: THREE.Vector3, strength: number, struck: Vehicle, involvesPlayer: boolean): void => {
    const v = struck.body.linvel()
    impactVelocity.set(v.x, 0, v.z)
    sparks.burst(point, impactVelocity, Math.round(8 + strength * 40), 0.25, 3 + strength * 6)
    dust.burst(point.clone().setY(0.2), impactVelocity, Math.round(2 + strength * 6), 0.6, 1.2)
    if (strength > 0.15) debris.spray(point, impactVelocity, Math.round(3 + strength * 14), new THREE.Color(paintById(struck.look.paint).hex))
    if (involvesPlayer) shake = Math.min(1, shake + 0.25 + strength * 0.8)
  }
  const newsText = (news: DamageNews): string | null => {
    const corner = ['front left', 'front right', 'rear left', 'rear right']
    switch (news.kind) {
      case 'tire':
        return `Blown tire, ${corner[news.wheel]}`
      case 'wheel-off':
        return `Lost the ${corner[news.wheel]} wheel`
      case 'radiator':
        return 'Radiator holed: the engine will cook under throttle'
      case 'fire':
        return 'Engine fire!'
      case 'bumper':
        return news.state === 2 ? `${news.part === 'frontBumper' ? 'Front' : 'Rear'} bumper torn off` : null
      case 'lid':
        return news.state === 2 ? (news.part === 'hood' ? 'Hood torn off' : 'Trunk lid torn off') : null
      case 'frame':
        return news.level < 25 ? 'Frame folded: the car crabs badly' : 'Frame bent: the car crabs sideways'
      case 'rub':
        return `Fender rubbing the ${corner[news.wheel]} tire`
      case 'gear':
        return news.gear === 'forward' ? 'Forward gear stripped: reverse only!' : 'Reverse gear stripped: forward only!'
      case 'stall':
        return 'Stalled! Cranking it over…'
      case 'restart':
        return 'Engine caught'
      case 'exhaust':
        return news.state === 2 ? 'Exhaust torn off' : 'Exhaust dragging'
      default:
        return null
    }
  }
  const drainDamage = (car: Vehicle): void => {
    const v = car.body.linvel()
    impactVelocity.set(v.x, v.y, v.z)
    for (const part of car.detached.splice(0, car.detached.length)) debris.throwPart(part.object, impactVelocity)
    for (const news of car.news.splice(0, car.news.length)) {
      if (news.kind === 'lamp' || news.kind === 'glass') debris.spray(car.pos.clone().setY(car.spec.belt), impactVelocity, news.kind === 'glass' ? 10 : 5, new THREE.Color('#cfd8de'))
      if (news.kind === 'tire') dust.burst(car.pos, impactVelocity, 12, 0.5, 2.5)
      if (news.kind === 'stall') smoke.burst(car.pos.clone().addScaledVector(car.heading, car.spec.length * 0.36).setY(car.spec.noseTop + 0.2), impactVelocity, 10, 0.4, 0.8)
      if (car.isPlayer) {
        const text = newsText(news)
        if (text) hud.toast(text)
      }
    }
  }
  const integrityColour = (value: number): string => `hsl(${Math.round(Math.max(0, Math.min(100, value)) * 1.15)}deg 72% ${value <= 0 ? 18 : 46}%)`
  const showDiagram = (car: Vehicle): void => {
    const shownVersion = car.damage.version * 2 + (car.stalled ? 1 : 0)
    if (shownVersion === diagramVersion) return
    diagramVersion = shownVersion
    for (const panel of PANELS) {
      const cell = diagramCells.get(panel)
      if (cell) cell.style.background = integrityColour(car.damage.panels[panel])
    }
    car.damage.wheels.forEach((wheel, i) => {
      const cell = diagramCells.get(`wheel${i}`)
      if (!cell) return
      cell.style.background = wheel.off ? '#111' : integrityColour(wheel.flat ? Math.min(wheel.integrity, 15) : wheel.integrity)
      cell.classList.toggle('is-off', wheel.off)
      cell.classList.toggle('is-flat', wheel.flat && !wheel.off)
    })
    const notes: string[] = []
    if (car.stalled) notes.push('stalled')
    if (car.damage.radiator < 50) notes.push('radiator leaking')
    if (car.damage.driveline < 60) notes.push('driveline bent')
    if (!car.gears.forward) notes.push('reverse only')
    if (!car.gears.reverse) notes.push('no reverse')
    if (car.damage.frame < 60) notes.push(car.damage.frame < 25 ? 'frame folded' : 'frame bent')
    const rubbing = car.damage.wheels.filter((wheel) => wheel.rub && !wheel.flat).length
    if (rubbing) notes.push(`fender rubbing${rubbing > 1 ? ` ×${rubbing}` : ''}`)
    if (car.damage.exhaust === 1) notes.push('exhaust dragging')
    const flats = car.damage.wheels.filter((wheel) => wheel.flat && !wheel.off).length
    const lost = car.damage.wheels.filter((wheel) => wheel.off).length
    if (flats) notes.push(`${flats} flat${flats > 1 ? 's' : ''}`)
    if (lost) notes.push(`${lost} wheel${lost > 1 ? 's' : ''} gone`)
    if (Math.abs(car.steerPull) > 0.05) notes.push(`pulls ${car.steerPull > 0 ? 'right' : 'left'}`)
    if (car.damage.fire) notes.push('on fire')
    damageNote.textContent = notes.length ? notes.join(' · ') : 'Straight and sound'
  }

  let slowFor = 0
  const adaptResolution = (dt: number): void => {
    const rate = app.frameRate
    if (!rate) return
    slowFor = rate < 40 ? slowFor + dt : Math.max(0, slowFor - dt * 0.5)
    if (slowFor < 3) return
    slowFor = 0
    if (renderFloor > 720) renderFloor = 720
    else if (renderFloor > 0) renderFloor = 0
    else return
    app.setRenderHeightFloor(renderFloor)
  }

  const playerLookAt = new THREE.Vector3()
  const playerHeading = new THREE.Vector3(0, 0, -1)
  const emitVelocity = new THREE.Vector3()
  const exhaustTip = new THREE.Vector3()
  let dragging = false
  container.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button === 0) dragging = true
  })
  addEventListener('pointerup', () => {
    dragging = false
  })

  app.onFixed((dt) => {
    input.update()
    if (input.pressed('debug')) physics.setDebug(physics.debugEnabled ? null : app.graph.layer('fx'))
    if (input.pressed('camera') && heat) chase.setMode(chase.mode === 'chase' ? 'stand' : 'chase')
    const player = heat?.player ?? preview
    if (heat && player) {
      const running = heat.running
      player.controls.throttle = running ? input.axis('back', 'forward') : 0
      player.controls.steer = running ? input.axis('left', 'right') : 0
      player.controls.brake = running ? input.isDown('brake') : true
      if (input.pressed('reset') && running && player.alive && (player.flippedFor > 0.5 || player.stuck)) player.rightSelf()
      for (const car of cars) {
        if (car.isPlayer) continue
        const brain = brains.get(car.id)
        if (brain && running) driveAi(brain, car, cars, { halfL, halfW }, dt)
        else {
          car.controls.throttle = 0
          car.controls.brake = true
        }
        if (car.alive && car.flippedFor > config.vehicle.flipRecoverSeconds) car.rightSelf()
      }
      if (player.alive && player.flippedFor > config.vehicle.flipRecoverSeconds * 2) player.rightSelf()
    } else if (preview) {
      preview.controls.throttle = 0
      preview.controls.brake = true
    }
    for (const car of cars) car.update(dt, wheelFilter)
    preview?.update(dt, wheelFilter)
    physics.step(dt, events)
    if (heat) {
      heat.resolveContacts(events, world)
      heat.tick(dt)
      for (const event of heat.drainEvents()) {
        if (event.kind === 'knockout' && event.other) hud.toast(`${event.car.isPlayer ? 'You' : playerLabel(event.car)} knocked out ${event.other.isPlayer ? 'you' : playerLabel(event.other)}`)
        else if (event.kind === 'idle-out') hud.toast(`${event.car.isPlayer ? 'You were' : `${playerLabel(event.car)} was`} called out: no hits in 60 seconds`)
        else if (event.kind === 'burned') hud.toast(`${event.car.isPlayer ? 'Your car burned out' : `${playerLabel(event.car)} burned out`}`)
        else if (event.kind === 'hit' && event.car.isPlayer && (event.strength ?? 0) > 0.6) hud.toast(`Big hit on ${event.other ? playerLabel(event.other) : 'a car'}`)
        if ((event.kind === 'hit' || event.kind === 'wall') && event.point) impact(event.point, event.strength ?? 0, event.kind === 'hit' ? event.other ?? event.car : event.car, event.car.isPlayer || !!event.other?.isPlayer)
      }
      for (const car of cars) drainDamage(car)
      if (heat.player && !heat.player.alive) submitScore()
      if (heat.state.phase === 'finished') submitScore()
      if ((heat.player && !heat.player.alive && !watching) || heat.state.phase === 'finished') showResults()
    } else {
      events.clear()
    }
    steps++
  })

  app.onFrame((frameSeconds, alpha) => {
    const dt = Math.min(frameSeconds, 0.1)
    const focus = heat?.player ?? preview
    for (const car of cars) car.sync(alpha)
    preview?.sync(alpha)
    if (dragging && (input.pointer.dx || input.pointer.dy)) chase.orbit(input.pointer.dx, input.pointer.dy)
    if (focus) {
      playerLookAt.copy(focus.pos)
      playerHeading.copy(focus.heading)
      lighting.follow(playerLookAt)
    }
    if (chase.mode === 'garage') chase.garageClear = garageCardClear()
    chase.update(app.camera, playerLookAt, playerHeading, dt)
    if (shake > 0.001 && !reducedMotion) {
      const amount = shake * shake * 0.18
      app.camera.position.x += (Math.random() - 0.5) * amount
      app.camera.position.y += (Math.random() - 0.5) * amount
      app.camera.position.z += (Math.random() - 0.5) * amount
      shake *= Math.exp(-dt * 7)
    }
    arena.update(dt)
    park?.update(dt)
    for (const car of cars) {
      const slip = car.sideSlip
      if (car.alive && slip > config.dust.slipSpeed) {
        for (let i = 2; i < 4; i++) {
          const ground = car.wheelGround(i)
          if (ground) dust.emit(ground, emitVelocity.set(0, 0, 0), 0.5)
        }
      } else if (car.alive && Math.abs(car.controls.throttle) > 0.5 && car.speed < 4) {
        const ground = car.wheelGround(2 + Math.floor(Math.random() * 2))
        if (ground) dust.emit(ground, emitVelocity.copy(car.heading).multiplyScalar(-car.controls.throttle * 2), 0.4)
      }
      for (let i = 0; i < 4; i++) {
        const key = car.id * 4 + i
        const ground = car.speed > 0.4 ? car.wheelGround(i) : null
        if (ground) marks.stroke(key, ground.x, ground.z, car.spec.wheelWidth * (car.damage.wheels[i].flat ? 1.5 : 1), Math.min(1, slip / 5 + (car.damage.wheels[i].off ? 0.8 : 0)))
        else marks.lift(key)
      }
      const nose = car.pos.clone().addScaledVector(car.heading, car.spec.length * 0.36)
      nose.y += 0.55
      const smoking = car.alive ? car.engine < config.damage.smokeBelow : car.outReason === 'wrecked'
      if (smoking && Math.random() < (car.alive ? 0.25 + (1 - car.engine / config.damage.smokeBelow) * 0.5 : 0.7)) smoke.emit(nose, emitVelocity.set(0, 0.4, 0), 0.6)
      if (car.damage.radiator < 50 && Math.random() < 0.5 * (1 - car.damage.radiator / 50) + 0.1) steam.emit(nose, emitVelocity.copy(car.heading).multiplyScalar(0.8), 0.5)
      const rolling = car.speed
      if (rolling > 1.5) {
        for (let i = 0; i < 4; i++) {
          const wheel = car.damage.wheels[i]
          if (!wheel.rub || wheel.off || Math.random() > 0.12 + rolling * 0.03) continue
          const ground = car.wheelGround(i)
          if (ground) steam.emit(ground.setY(0.35), emitVelocity.set(0, 0.6, 0), 0.35)
        }
        const tip = car.model.exhaustTip(exhaustTip)
        if (tip && Math.random() < 0.35 + rolling * 0.04) {
          tip.y = 0.04
          sparks.emit(tip, emitVelocity.copy(car.heading).multiplyScalar(-car.forwardSpeed * 0.4).setY(1.2), 0.35)
        }
      }
      if (car.damage.fire) {
        fire.emit(nose, emitVelocity.set(0, 0.4, 0), 0.6)
        if (Math.random() < 0.4) smoke.emit(nose.setY(nose.y + 0.6), emitVelocity.set(0, 1, 0), 0.5)
      }
    }
    dust.update(dt)
    smoke.update(dt)
    steam.update(dt)
    fire.update(dt)
    sparks.update(dt)
    debris.update(dt)
    marks.update(dt)
    adaptResolution(dt)
    if (heat) {
      const player = heat.player
      showCars(`${heat.state.alive} of ${cars.length}`)
      showClock(formatClock(heat.state.clock))
      showPoints(heat.playerScore().toLocaleString())
      if (!scoreSent && heat.state.phase === 'running') Scores.progress(config.meta.id, heat.playerScore(), { key: `heat-${heatId}` })
      if (player) {
        showDiagram(player)
        healthBar.style.transform = `scaleX(${player.health / 100})`
        engineBar.style.transform = `scaleX(${player.engine / 100})`
        healthText.textContent = String(Math.round(player.health))
        engineText.textContent = String(Math.round(player.engine))
      }
      if (heat.state.phase === 'countdown') {
        banner.hidden = false
        banner.classList.remove('is-warn')
        banner.textContent = heat.state.countdown > 0.6 ? String(Math.ceil(heat.state.countdown)) : 'GO'
      } else if (heat.state.phase === 'running' && player?.alive && player.idle > config.damage.idleOutSeconds - config.damage.idleWarnSeconds) {
        banner.hidden = false
        banner.classList.add('is-warn')
        banner.textContent = `Hit someone: ${Math.ceil(config.damage.idleOutSeconds - player.idle)}`
      } else if (heat.state.phase === 'running' && heat.state.clock < 1.2) {
        banner.textContent = 'GO'
      } else {
        banner.hidden = true
      }
    }
    showRate(app.frameRate ? `${app.frameRate} fps` : '–')
  })

  void fetch(`/api/module-scores?module=${config.meta.id}`, { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((board: { personalBest?: number | null } | null) => {
      if (board?.personalBest) screens.setBestNote(`Your best heat: ${board.personalBest.toLocaleString()} points`)
    })
    .catch(() => undefined)

  setPreview(loadLook())
  chase.setMode('garage')
  screens.showGarage()
  app.start()
  void loadPark()
  window.__tlModule = { app, backend: app.backend, tier: quality.tier, steps: () => steps }
  window.__demoderby = { cars: () => cars, park: () => park, camera: chase }
  addEventListener(
    'pagehide',
    () => {
      closing = true
      screens.dispose()
      clearField()
      if (preview) removeVehicle(preview)
      app.dispose()
    },
    { once: true },
  )
}

boot().catch((error: unknown) => {
  const stage = document.getElementById('stage')
  if (stage) stage.textContent = 'This learning module could not start on this device.'
  console.error(error)
})
