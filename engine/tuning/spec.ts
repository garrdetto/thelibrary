/**
 * Module tuning (admin console → Module settings → Control center, stored by `/api/module-tuning`): the field catalog for every module the
 * administrator can tune, and the pure helpers that check saved values and write them into a module's config at boot. Renderer-free and
 * DOM-free so the Worker route, the admin page and the modules all share it. Every field's default is the module as built, so an empty
 * profile changes nothing. Access fields apply to every module (the hub reads them too); engine and per-module fields apply to the shared
 * engine modules in `TUNED_MODULES`; Rack & Reel, Quarry Works and Short Track Showdown have their own fields without the engine ones.
 */

export type TuningValue = number | boolean | string
export type TuningValues = Record<string, TuningValue>
export const QUALITY_TIERS = ['low', 'medium', 'high', 'ultra'] as const
export type TuningTier = (typeof QUALITY_TIERS)[number]

export type TuningGroup = 'access' | 'graphics' | 'display' | 'physics' | 'difficulty' | 'rules' | 'scoring' | 'pacing' | 'camera' | 'effects' | 'controls'

export const TUNING_GROUPS: readonly { id: TuningGroup; label: string; blurb: string }[] = [
  { id: 'access', label: 'Access', blurb: 'Who can open the module, and what everyone else sees while it is closed.' },
  { id: 'graphics', label: 'Graphics', blurb: 'The graphics tier players start on, the tiers they may pick, and caps on the heavy rendering features.' },
  { id: 'display', label: 'Display', blurb: 'Brightness, field of view, fog and lighting strength.' },
  { id: 'physics', label: 'Physics', blurb: 'How the world moves: power, grip, gravity, air and ball flight.' },
  { id: 'difficulty', label: 'Difficulty', blurb: 'How hard the module is: computer opponents, damage and the swing or throw timing.' },
  { id: 'rules', label: 'Rules', blurb: 'Match setup limits, penalties and the defaults the setup screen starts with.' },
  { id: 'scoring', label: 'Scoring', blurb: 'Points awarded. Changes here make new results hard to compare with old records.' },
  { id: 'pacing', label: 'Pacing', blurb: 'Countdowns, pauses between turns and how long announcements stay up.' },
  { id: 'camera', label: 'Camera', blurb: 'Where the camera sits and how far it can zoom.' },
  { id: 'effects', label: 'Effects', blurb: 'How many particles and pieces of debris are drawn.' },
  { id: 'controls', label: 'Controls', blurb: 'Gamepad and input feel.' },
]

interface FieldBase {
  key: string
  label: string
  group: TuningGroup
  help: string
  /** Changing it moves the goalposts for saved records. */
  records?: boolean
}

export interface NumberField extends FieldBase {
  kind: 'number'
  min: number
  max: number
  step: number
  default: number
  unit: string
  /** `scale` multiplies each target's built value by the setting; `set` writes the setting itself. */
  op: 'set' | 'scale'
  targets: readonly string[]
  integer?: boolean
}

export interface ChoiceOption {
  value: string
  label: string
  /** What the targets receive; leave out to leave them as built. */
  set?: number | string | boolean
}

export interface ChoiceField extends FieldBase {
  kind: 'choice'
  default: string
  options: readonly ChoiceOption[]
  /** `min` only ever lowers a target to the option's value. */
  op?: 'set' | 'min'
  targets: readonly string[]
}

export interface ToggleField extends FieldBase {
  kind: 'toggle'
  default: boolean
  /** When the setting equals `when`, every target is set to `set`. */
  when?: boolean
  set?: number | string | boolean
  targets: readonly string[]
}

export interface TextField extends FieldBase {
  kind: 'text'
  default: string
  maxLength: number
}

export type TuningField = NumberField | ChoiceField | ToggleField | TextField

export interface ModuleTuningSpec {
  id: string
  engine: boolean
  note: string | null
  fields: readonly TuningField[]
}

const tierOptions: readonly ChoiceOption[] = QUALITY_TIERS.map(tier => ({ value: tier, label: tier[0].toUpperCase() + tier.slice(1), set: tier }))
const allTiers = (key: string) => QUALITY_TIERS.map(tier => `config.engine.quality.tiers.${tier}.${key}`)

export const CLOSED_MESSAGE = 'This module is closed for maintenance. Check back soon.'

export const ACCESS_FIELDS: readonly TuningField[] = [
  { key: 'access.enabled', kind: 'toggle', group: 'access', label: 'Open to players', default: true, targets: [], help: 'Turn off to close the module. Administrators can still open it to test; everyone else sees the closed message.' },
  { key: 'access.adminOnly', kind: 'toggle', group: 'access', label: 'Administrators only', default: false, targets: [], help: 'Keeps the module open for administrators and shows everyone else the closed message, for testing a new setup before it goes live.' },
  { key: 'access.message', kind: 'text', group: 'access', label: 'Closed message', default: CLOSED_MESSAGE, maxLength: 160, help: 'What players see while the module is closed or limited to administrators.' },
]

export const ENGINE_FIELDS: readonly TuningField[] = [
  { key: 'graphics.default', kind: 'choice', group: 'graphics', label: 'Starting tier', default: 'low', options: tierOptions, targets: ['config.engine.quality.requested'], help: 'The tier for anyone who has not picked one yet. The library starts every 3D module on Low unless you raise it here.' },
  { key: 'graphics.min', kind: 'choice', group: 'graphics', label: 'Lowest tier offered', default: 'low', options: tierOptions, targets: [], help: 'Players cannot pick a tier below this one.' },
  { key: 'graphics.max', kind: 'choice', group: 'graphics', label: 'Highest tier offered', default: 'ultra', options: tierOptions, targets: [], help: 'Players cannot pick a tier above this one. A saved choice outside the range is moved into it.' },
  { key: 'graphics.locked', kind: 'toggle', group: 'graphics', label: 'Lock the tier', default: false, targets: [], help: 'Everyone runs the starting tier and the Graphics menu only shows it.' },
  { key: 'graphics.shadows', kind: 'toggle', group: 'graphics', label: 'Shadows', default: true, when: false, set: false, targets: allTiers('shadows'), help: 'Turn off to drop shadows on every tier, the biggest saving on slow devices.' },
  { key: 'graphics.post', kind: 'toggle', group: 'graphics', label: 'Post effects', default: true, when: false, set: false, targets: [...allTiers('post'), 'config.engine.post.enabled'], help: 'Turn off to skip bloom, ambient occlusion, anti-aliasing passes and the other post effects on every tier.' },
  { key: 'graphics.shadowCap', kind: 'choice', group: 'graphics', label: 'Shadow detail cap', default: 'tier', op: 'min', targets: allTiers('shadowMapSize'), options: [
    { value: 'tier', label: 'As each tier sets it' }, { value: '2048', label: '2048 px at most', set: 2048 }, { value: '1024', label: '1024 px at most', set: 1024 }, { value: '512', label: '512 px at most', set: 512 },
  ], help: 'Caps the shadow map size on every tier. Smaller maps are faster and softer.' },
  { key: 'graphics.resolution', kind: 'number', group: 'graphics', label: 'Resolution scale', default: 1, min: 0.5, max: 1.5, step: 0.05, unit: '×', op: 'scale', targets: [...allTiers('pixelRatioCap'), 'config.engine.renderer.maxPixelRatio'], help: 'Scales the pixel-ratio cap of every tier. Below 1 renders fewer pixels; above 1 sharpens high-DPI screens. The engine never goes past its own 3× limit.' },
  { key: 'display.exposure', kind: 'number', group: 'display', label: 'Brightness (exposure)', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['config.engine.renderer.toneMappingExposure'], help: 'Scales the tone-mapping exposure.' },
  { key: 'display.fov', kind: 'number', group: 'display', label: 'Field of view', default: 1, min: 0.7, max: 1.4, step: 0.02, unit: '×', op: 'scale', targets: ['config.engine.camera.fov'], help: 'Scales the camera’s field of view. Wider shows more but makes things look smaller.' },
  { key: 'display.fog', kind: 'number', group: 'display', label: 'Fog distance', default: 1, min: 0.4, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['config.engine.environment.fogNear', 'config.engine.environment.fogFar'], help: 'Scales where the fog starts and ends. Higher pushes the fog back.' },
  { key: 'display.sun', kind: 'number', group: 'display', label: 'Sunlight', default: 1, min: 0, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['config.engine.lighting.sunIntensity'], help: 'Scales the sun’s strength.' },
  { key: 'display.sky', kind: 'number', group: 'display', label: 'Sky light', default: 1, min: 0, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['config.engine.lighting.hemisphereIntensity'], help: 'Scales the soft light from the sky and ground that fills shadows.' },
  { key: 'controls.deadzone', kind: 'number', group: 'controls', label: 'Gamepad dead zone', default: 0.2, min: 0, max: 0.6, step: 0.01, unit: '', op: 'set', targets: ['config.engine.input.padDeadzone'], help: 'How far a stick moves before it counts. Raise it for worn controllers that drift.' },
]

const aiLevels = (key: string) => [0, 1, 2].map(index => `config.ai.${index}.${key}`)
const particleCounts = ['dust', 'smoke', 'sparks', 'fire', 'steam', 'debris'].map(kind => `config.${kind}.count`)
const fullClubs = [0, 1, 2, 3, 4, 5, 6, 7].map(index => `tuning.clubs.${index}.clubSpeed`)

const DEMODERBY: readonly TuningField[] = [
  { key: 'physics.power', kind: 'number', group: 'physics', label: 'Engine power', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['config.vehicle.engineForce', 'config.vehicle.reverseForce'], records: true, help: 'Scales the pull of every car, forward and in reverse.' },
  { key: 'physics.topSpeed', kind: 'number', group: 'physics', label: 'Top speed', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['config.vehicle.topSpeed', 'config.vehicle.reverseTopSpeed'], records: true, help: 'Scales the fastest a car can go, forward and in reverse.' },
  { key: 'physics.grip', kind: 'number', group: 'physics', label: 'Tyre grip', default: 1, min: 0.4, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['config.vehicle.frictionSlip'], help: 'Scales how much grip the tyres have before they slide.' },
  { key: 'physics.brakes', kind: 'number', group: 'physics', label: 'Brakes', default: 1, min: 0.3, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['config.vehicle.brakeForce'], help: 'Scales braking force.' },
  { key: 'physics.steer', kind: 'number', group: 'physics', label: 'Steering lock', default: 1, min: 0.5, max: 1.5, step: 0.05, unit: '×', op: 'scale', targets: ['config.vehicle.maxSteer'], help: 'Scales how far the front wheels turn.' },
  { key: 'physics.suspension', kind: 'number', group: 'physics', label: 'Suspension stiffness', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['config.vehicle.suspensionStiffness'], help: 'Scales the springs. Softer rolls and pitches more.' },
  { key: 'physics.bounce', kind: 'number', group: 'physics', label: 'Body bounce', default: 1, min: 0, max: 4, step: 0.1, unit: '×', op: 'scale', targets: ['config.vehicle.bodyRestitution'], help: 'Scales how much cars bounce off each other and the walls.' },
  { key: 'physics.gravity', kind: 'number', group: 'physics', label: 'Gravity', default: 1, min: 0.3, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['config.engine.physics.gravity.1'], records: true, help: 'Scales gravity. Low gravity sends cars airborne on big hits.' },
  { key: 'difficulty.damage', kind: 'number', group: 'difficulty', label: 'Hit damage', default: 1, min: 0.2, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['config.damage.maxHitDamage'], records: true, help: 'Scales the health a full-strength hit takes, on top of the damage level chosen in the garage.' },
  { key: 'difficulty.parts', kind: 'number', group: 'difficulty', label: 'Part failures', default: 1, min: 0.2, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['config.damage.component.panelShare', 'config.damage.component.wheelShare', 'config.damage.component.radiatorShare', 'config.damage.component.drivelineShare', 'config.damage.component.glassShare', 'config.damage.component.frameShare'], records: true, help: 'Scales how fast panels, wheels, the radiator, driveline, glass and frame give way.' },
  { key: 'difficulty.hitThreshold', kind: 'number', group: 'difficulty', label: 'Hit threshold', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['config.damage.hitThreshold'], records: true, help: 'Scales how hard a touch must be to count as a hit. Higher ignores more bumps.' },
  { key: 'difficulty.aiAggression', kind: 'number', group: 'difficulty', label: 'Rival aggression', default: 1, min: 0.3, max: 1.4, step: 0.05, unit: '×', op: 'scale', targets: aiLevels('aggression'), records: true, help: 'Scales how hard every rival level hunts the weakest car and you.' },
  { key: 'difficulty.aiAim', kind: 'number', group: 'difficulty', label: 'Rival aim', default: 1, min: 0.3, max: 1.4, step: 0.05, unit: '×', op: 'scale', targets: aiLevels('aim'), records: true, help: 'Scales how well rivals line up flank and rear hits.' },
  { key: 'difficulty.aiThrottle', kind: 'number', group: 'difficulty', label: 'Rival throttle', default: 1, min: 0.5, max: 1.2, step: 0.05, unit: '×', op: 'scale', targets: aiLevels('throttle'), records: true, help: 'Scales how much throttle rivals use.' },
  { key: 'rules.idleOut', kind: 'number', group: 'rules', label: 'No-contact limit', default: 60, min: 15, max: 240, step: 5, unit: 's', op: 'set', integer: true, targets: ['config.damage.idleOutSeconds'], help: 'A car that hits nobody for this long is called out of the heat.' },
  { key: 'rules.minOpponents', kind: 'number', group: 'rules', label: 'Fewest rivals', default: 3, min: 1, max: 9, step: 1, unit: 'cars', op: 'set', integer: true, targets: ['config.heat.minOpponents'], help: 'The lowest rival count the garage slider allows.' },
  { key: 'rules.maxOpponents', kind: 'number', group: 'rules', label: 'Most rivals', default: 9, min: 1, max: 9, step: 1, unit: 'cars', op: 'set', integer: true, targets: ['config.heat.maxOpponents'], help: 'The highest rival count the garage slider allows.' },
  { key: 'rules.defaultOpponents', kind: 'number', group: 'rules', label: 'Rivals to start with', default: 6, min: 1, max: 9, step: 1, unit: 'cars', op: 'set', integer: true, targets: ['config.heat.defaultOpponents'], help: 'Where the garage slider starts; kept inside the fewest and most.' },
  { key: 'rules.defaultLevel', kind: 'choice', group: 'rules', label: 'Rival level to start with', default: 'local', targets: ['config.heat.defaultLevel'], options: [
    { value: 'rookie', label: 'Rookie', set: 'rookie' }, { value: 'local', label: 'Local', set: 'local' }, { value: 'veteran', label: 'Veteran', set: 'veteran' },
  ], help: 'The rival level the garage starts on.' },
  { key: 'rules.defaultDamage', kind: 'choice', group: 'rules', label: 'Damage level to start with', default: 'realistic', targets: ['config.heat.defaultDamage'], options: [
    { value: 'light', label: 'Light', set: 'light' }, { value: 'realistic', label: 'Realistic', set: 'realistic' }, { value: 'brutal', label: 'Brutal', set: 'brutal' },
  ], help: 'The damage level the garage starts on.' },
  { key: 'scoring.hit', kind: 'number', group: 'scoring', label: 'Points per hit', default: 100, min: 0, max: 1000, step: 5, unit: 'pts', op: 'set', integer: true, targets: ['config.scoring.hitPoints'], records: true, help: 'Points for landing a hit.' },
  { key: 'scoring.knockout', kind: 'number', group: 'scoring', label: 'Points per knockout', default: 250, min: 0, max: 5000, step: 10, unit: 'pts', op: 'set', integer: true, targets: ['config.scoring.knockoutPoints'], records: true, help: 'Points for knocking a car out.' },
  { key: 'scoring.win', kind: 'number', group: 'scoring', label: 'Points for the win', default: 1000, min: 0, max: 10000, step: 50, unit: 'pts', op: 'set', integer: true, targets: ['config.scoring.winPoints'], records: true, help: 'Points for being the last car running.' },
  { key: 'scoring.survival', kind: 'number', group: 'scoring', label: 'Points per second survived', default: 2, min: 0, max: 50, step: 1, unit: 'pts', op: 'set', targets: ['config.scoring.survivalPerSecond'], records: true, help: 'Points for every second still running.' },
  { key: 'pacing.countdown', kind: 'number', group: 'pacing', label: 'Countdown', default: 3, min: 1, max: 10, step: 1, unit: 's', op: 'set', targets: ['config.heat.countdownSeconds'], help: 'Seconds counted down before a heat starts.' },
  { key: 'camera.distance', kind: 'number', group: 'camera', label: 'Chase distance', default: 1, min: 0.6, max: 1.8, step: 0.05, unit: '×', op: 'scale', targets: ['config.camera.chaseDistance'], help: 'Scales how far behind the car the chase camera sits.' },
  { key: 'camera.height', kind: 'number', group: 'camera', label: 'Chase height', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['config.camera.chaseHeight'], help: 'Scales how high the chase camera sits.' },
  { key: 'effects.particles', kind: 'number', group: 'effects', label: 'Particles and debris', default: 1, min: 0, max: 2, step: 0.05, unit: '×', op: 'scale', integer: true, targets: particleCounts, help: 'Scales how many dust, smoke, spark, fire and steam particles and debris pieces can be on screen. Lower is faster.' },
  { key: 'effects.debrisLife', kind: 'number', group: 'effects', label: 'Debris stays for', default: 30, min: 2, max: 120, step: 1, unit: 's', op: 'set', targets: ['config.debris.life'], help: 'How long knocked-off parts lie on the dirt.' },
]

const FAIRWAY: readonly TuningField[] = [
  { key: 'physics.gravity', kind: 'number', group: 'physics', label: 'Gravity', default: 1, min: 0.6, max: 1.5, step: 0.02, unit: '×', op: 'scale', targets: ['tuning.air.gravity'], records: true, help: 'Scales gravity on the ball. Lower carries further and hangs longer.' },
  { key: 'physics.air', kind: 'number', group: 'physics', label: 'Air density', default: 1, min: 0.3, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.air.density'], records: true, help: 'Scales drag and lift together. Thin air flies straighter and further.' },
  { key: 'physics.distance', kind: 'number', group: 'physics', label: 'Club distance', default: 1, min: 0.7, max: 1.3, step: 0.01, unit: '×', op: 'scale', targets: fullClubs, records: true, help: 'Scales the club-head speed of every club except the putter.' },
  { key: 'physics.greens', kind: 'number', group: 'physics', label: 'Green friction', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.contact.green.rollingFriction'], records: true, help: 'Scales rolling friction on the greens. Lower is faster, slicker greens.' },
  { key: 'physics.fairways', kind: 'number', group: 'physics', label: 'Fairway friction', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.contact.fairway.rollingFriction', 'tuning.contact.tee.rollingFriction'], records: true, help: 'Scales rolling friction on fairways and tees. Lower lets drives run out further.' },
  { key: 'physics.rough', kind: 'number', group: 'physics', label: 'Rough friction', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.contact.rough.rollingFriction'], records: true, help: 'Scales how quickly the rough stops a ball.' },
  { key: 'physics.bunkers', kind: 'number', group: 'physics', label: 'Bunker friction', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.contact.bunker.rollingFriction'], records: true, help: 'Scales how quickly sand stops a ball.' },
  { key: 'difficulty.cup', kind: 'number', group: 'difficulty', label: 'Cup size', default: 1, min: 0.6, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.cup.radius'], records: true, help: 'Scales the hole. Bigger is friendlier for beginners.' },
  { key: 'difficulty.capture', kind: 'number', group: 'difficulty', label: 'Cup capture speed', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.cup.captureSpeed', 'tuning.cup.dunkSpeed'], records: true, help: 'Scales how fast a ball can roll over the cup and still drop.' },
  { key: 'difficulty.meterSpeed', kind: 'number', group: 'difficulty', label: 'Swing meter speed', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.meter.powerRate'], records: true, help: 'Scales how fast the power meter fills. Faster is harder to stop on the mark.' },
  { key: 'difficulty.window', kind: 'number', group: 'difficulty', label: 'Sweet spot size', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.meter.window', 'tuning.meter.perfectZone', 'tuning.meter.rhythmWindow'], records: true, help: 'Scales the accuracy and rhythm windows. Bigger forgives more.' },
  { key: 'difficulty.miss', kind: 'number', group: 'difficulty', label: 'Miss penalty', default: 1, min: 0, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.meter.maxPushRadians', 'tuning.meter.maxYawRadians', 'tuning.meter.maxRhythmLoss'], records: true, help: 'Scales how far a mistimed swing pushes, pulls and loses distance. 0 makes every swing straight.' },
  { key: 'difficulty.wind', kind: 'number', group: 'difficulty', label: 'Strongest wind', default: 7.5, min: 0, max: 15, step: 0.5, unit: 'm/s', op: 'set', targets: ['tuning.wind.speedRange.1'], records: true, help: 'The strongest wind a hole can roll. 0 turns wind off.' },
  { key: 'rules.maxStrokes', kind: 'number', group: 'rules', label: 'Pick up after', default: 10, min: 3, max: 15, step: 1, unit: 'strokes', op: 'set', integer: true, targets: ['tuning.match.maxStrokesPerHole'], records: true, help: 'A player who reaches this many strokes picks up and takes that score.' },
  { key: 'rules.onlineHoles', kind: 'number', group: 'rules', label: 'Holes in an online match', default: 3, min: 1, max: 9, step: 1, unit: 'holes', op: 'set', integer: true, targets: ['tuning.match.onlineHoleCount'], help: 'How many holes an online room draws.' },
  { key: 'rules.maxPlayers', kind: 'number', group: 'rules', label: 'Players per room', default: 4, min: 1, max: 4, step: 1, unit: 'players', op: 'set', integer: true, targets: ['tuning.match.maxPlayers'], help: 'How many golfers can share a round.' },
  { key: 'rules.water', kind: 'number', group: 'rules', label: 'Water penalty', default: 1, min: 0, max: 2, step: 1, unit: 'strokes', op: 'set', integer: true, targets: ['tuning.match.waterPenalty'], records: true, help: 'Strokes added for a ball in the water.' },
  { key: 'rules.outOfBounds', kind: 'number', group: 'rules', label: 'Out-of-bounds penalty', default: 1, min: 0, max: 2, step: 1, unit: 'strokes', op: 'set', integer: true, targets: ['tuning.match.outOfBoundsPenalty'], records: true, help: 'Strokes added for a ball out of bounds.' },
  { key: 'pacing.pauses', kind: 'number', group: 'pacing', label: 'Pauses between shots', default: 1, min: 0.3, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.timing.restSeconds', 'tuning.timing.nextTurnSeconds', 'tuning.timing.holeOutSeconds', 'tuning.timing.celebrationSeconds', 'tuning.timing.scorecardSeconds'], help: 'Scales the waits after a shot, between turns, after holing out and on the scorecard.' },
  { key: 'pacing.flyover', kind: 'number', group: 'pacing', label: 'Hole flyover', default: 4.5, min: 0, max: 10, step: 0.5, unit: 's', op: 'set', targets: ['tuning.camera.previewSeconds'], help: 'How long the camera shows each new hole from above. 0 skips it.' },
  { key: 'camera.distance', kind: 'number', group: 'camera', label: 'Follow distance', default: 1, min: 0.6, max: 1.8, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.camera.followDistance'], help: 'Scales how far behind the golfer the camera sits.' },
  { key: 'camera.height', kind: 'number', group: 'camera', label: 'Follow height', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['tuning.camera.followHeight'], help: 'Scales how high the follow camera sits.' },
]

const DARTS: readonly TuningField[] = [
  { key: 'difficulty.pub', kind: 'number', group: 'difficulty', label: 'Pub computer spread', default: 0.45, min: 0.01, max: 1, step: 0.01, unit: '', op: 'set', targets: ['cpu.pub'], help: 'How far the Pub computer’s darts scatter. Lower is more accurate.' },
  { key: 'difficulty.league', kind: 'number', group: 'difficulty', label: 'League computer spread', default: 0.25, min: 0.01, max: 1, step: 0.01, unit: '', op: 'set', targets: ['cpu.league'], help: 'How far the League computer’s darts scatter.' },
  { key: 'difficulty.county', kind: 'number', group: 'difficulty', label: 'County computer spread', default: 0.12, min: 0.01, max: 1, step: 0.01, unit: '', op: 'set', targets: ['cpu.county'], help: 'How far the County computer’s darts scatter.' },
  { key: 'difficulty.pro', kind: 'number', group: 'difficulty', label: 'Pro computer spread', default: 0.04, min: 0.005, max: 1, step: 0.005, unit: '', op: 'set', targets: ['cpu.pro'], help: 'How far the Pro computer’s darts scatter.' },
  { key: 'pacing.cpuThink', kind: 'number', group: 'pacing', label: 'Computer thinking time', default: 650, min: 100, max: 3000, step: 50, unit: 'ms', op: 'set', integer: true, targets: ['config.timing.cpuThinkMs'], help: 'How long the computer waits before each throw.' },
  { key: 'pacing.turnPause', kind: 'number', group: 'pacing', label: 'Pause between turns', default: 1600, min: 300, max: 5000, step: 50, unit: 'ms', op: 'set', integer: true, targets: ['config.timing.turnPauseMs'], help: 'How long the board stays up after a turn before the next player.' },
  { key: 'pacing.legPause', kind: 'number', group: 'pacing', label: 'Pause after a leg', default: 3200, min: 500, max: 8000, step: 100, unit: 'ms', op: 'set', integer: true, targets: ['config.timing.legPauseMs'], help: 'How long the leg result stays up.' },
  { key: 'pacing.announce', kind: 'number', group: 'pacing', label: 'Announcement time', default: 1500, min: 500, max: 4000, step: 50, unit: 'ms', op: 'set', integer: true, targets: ['config.timing.announceMs'], help: 'How long score calls like “One hundred and eighty” stay on screen.' },
  { key: 'camera.minFov', kind: 'number', group: 'camera', label: 'Closest zoom', default: 10, min: 5, max: 25, step: 0.5, unit: '°', op: 'set', targets: ['config.camera.minFov'], help: 'The narrowest field of view the board camera uses on wide screens.' },
  { key: 'camera.maxFov', kind: 'number', group: 'camera', label: 'Widest zoom', default: 34, min: 20, max: 60, step: 0.5, unit: '°', op: 'set', targets: ['config.camera.maxFov'], help: 'The widest field of view the board camera uses on tall or narrow screens.' },
  { key: 'graphics.boardTexture', kind: 'choice', group: 'graphics', label: 'Board face detail', default: 'tier', targets: ['config.board.textureSize', 'config.board.highTextureSize'], op: 'min', options: [
    { value: 'tier', label: 'As each tier sets it' }, { value: '2048', label: '2048 px at most', set: 2048 }, { value: '1024', label: '1024 px at most', set: 1024 },
  ], help: 'Caps the size of the painted board face.' },
  { key: 'graphics.slowFps', kind: 'number', group: 'graphics', label: 'Sharpness drops below', default: 45, min: 20, max: 60, step: 1, unit: 'fps', op: 'set', integer: true, targets: ['config.board.slowFps'], help: 'On the sharp tiers, the frame rate under which the page stops supersampling to keep up.' },
]

const tierChoice = (key: string, label: string, def: string, help: string, targets: readonly string[] = []): ChoiceField => ({ key, kind: 'choice', group: 'graphics', label, default: def, options: tierOptions, targets, help })

const RACKREEL: readonly TuningField[] = [
  { key: 'graphics.shadows', kind: 'toggle', group: 'graphics', label: 'Shadows for new players', default: false, targets: ['graphics.shadows'], help: 'Whether shadows start on for anyone who has not set them in the pause menu. Players can still switch them.' },
  { key: 'physics.utvSpeed', kind: 'number', group: 'physics', label: 'UTV top speed', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['atv.maxForward', 'atv.maxReverse'], help: 'Scales how fast the UTV goes, forward and in reverse.' },
  { key: 'physics.utvAccel', kind: 'number', group: 'physics', label: 'UTV acceleration', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['atv.accel'], help: 'Scales how quickly the UTV picks up speed.' },
  { key: 'physics.utvBrakes', kind: 'number', group: 'physics', label: 'UTV brakes', default: 1, min: 0.3, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['atv.brake'], help: 'Scales the UTV’s braking.' },
  { key: 'physics.utvSteer', kind: 'number', group: 'physics', label: 'UTV steering', default: 1, min: 0.5, max: 1.5, step: 0.05, unit: '×', op: 'scale', targets: ['atv.maxSteer'], help: 'Scales how far the UTV’s front wheels turn.' },
  { key: 'physics.utvClimb', kind: 'number', group: 'physics', label: 'UTV climbing', default: 1, min: 0.5, max: 1.6, step: 0.05, unit: '×', op: 'scale', targets: ['atv.maxClimb'], help: 'Scales the steepest slope the UTV can drive up.' },
  { key: 'physics.utvSuspension', kind: 'number', group: 'physics', label: 'UTV suspension', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['atv.spring', 'atv.damping'], help: 'Scales the UTV’s springs and dampers together. Softer bounces more on the trails.' },
  { key: 'physics.boatSpeed', kind: 'number', group: 'physics', label: 'Boat top speed', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['boat.maxForward', 'boat.maxReverse'], help: 'Scales how fast the bass boat goes, forward and in reverse.' },
  { key: 'physics.boatAccel', kind: 'number', group: 'physics', label: 'Boat acceleration', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['boat.accel'], help: 'Scales how quickly the boat picks up speed.' },
  { key: 'physics.boatTurn', kind: 'number', group: 'physics', label: 'Boat turning', default: 1, min: 0.5, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['boat.turnRate'], help: 'Scales how fast the boat turns.' },
  { key: 'physics.waves', kind: 'number', group: 'physics', label: 'Boat rocking', default: 1, min: 0, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['boat.bobAmplitude', 'boat.pitchAmplitude', 'boat.rollAmplitude'], help: 'Scales how much the boat bobs, pitches and rolls on the water. 0 holds it still.' },
  { key: 'difficulty.reelSpeed', kind: 'number', group: 'difficulty', label: 'Reeling speed', default: 1, min: 0.4, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['reel.crankProgress', 'reel.holdProgressPerSecond'], help: 'Scales how much line each crank and held reel gains. Higher lands fish sooner.' },
  { key: 'difficulty.tension', kind: 'number', group: 'difficulty', label: 'Line tension build-up', default: 1, min: 0.4, max: 2, step: 0.05, unit: '×', op: 'scale', targets: ['reel.crankTension', 'reel.holdTensionPerSecond'], help: 'Scales how fast reeling raises the line tension. Lower is more forgiving.' },
  { key: 'difficulty.fishFight', kind: 'number', group: 'difficulty', label: 'Fish fight', default: 1, min: 0, max: 2.5, step: 0.05, unit: '×', op: 'scale', targets: ['reel.surgeStrength'], help: 'Scales how hard fish run against the line.' },
  { key: 'difficulty.lineWear', kind: 'number', group: 'difficulty', label: 'Line wear', default: 1, min: 0, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['reel.slackFrictionPerPoint', 'reel.strainFrictionPerPoint'], help: 'Scales how fast slack and strain wear the line. 0 means the line never snaps.' },
  { key: 'difficulty.throwHook', kind: 'number', group: 'difficulty', label: 'Fish throws the hook after', default: 20, min: 5, max: 90, step: 1, unit: 's', op: 'set', integer: true, targets: ['reel.idleLimit'], help: 'Seconds without reeling before a fish works the hook loose.' },
  { key: 'difficulty.sway', kind: 'number', group: 'difficulty', label: 'Rifle sway', default: 1, min: 0, max: 3, step: 0.05, unit: '×', op: 'scale', targets: ['sway.hipAmplitude', 'sway.adsAmplitude', 'sway.breathAmplitude'], help: 'Scales how much the rifle drifts, from the hip and in the scope. 0 holds it dead still.' },
  { key: 'difficulty.breathHold', kind: 'number', group: 'difficulty', label: 'Breath hold', default: 4, min: 1, max: 15, step: 0.5, unit: 's', op: 'set', targets: ['sway.breathHoldSeconds'], help: 'How long a held breath steadies the scope.' },
  { key: 'difficulty.breathRecover', kind: 'number', group: 'difficulty', label: 'Breath recovery', default: 5, min: 1, max: 20, step: 0.5, unit: 's', op: 'set', targets: ['sway.breathRecoverSeconds'], help: 'How long before the next held breath is ready.' },
]

const QUARRY: readonly TuningField[] = [
  tierChoice('graphics.default', 'Starting preset', 'low', 'The graphics preset for anyone who has not changed it. The library starts on Low unless you raise it here.'),
  tierChoice('graphics.max', 'Highest preset offered', 'ultra', 'Players cannot pick a preset above this one, and their own resolution, shadow and texture choices are held to it.'),
  { key: 'graphics.locked', kind: 'toggle', group: 'graphics', label: 'Lock the preset', default: false, targets: [], help: 'Everyone runs the starting preset and cannot change graphics.' },
  { key: 'graphics.scaleMax', kind: 'number', group: 'graphics', label: 'Highest render resolution', default: 1, min: 0.4, max: 1, step: 0.05, unit: '×', op: 'set', targets: [], help: 'The most of the screen’s resolution the quarry may render at.' },
  { key: 'graphics.shadowCap', kind: 'choice', group: 'graphics', label: 'Shadow detail cap', default: '4096', targets: [], options: [
    { value: '4096', label: '4K (as each preset sets it)' }, { value: '2048', label: '2K at most' }, { value: '1024', label: '1K at most' },
  ], help: 'Caps the shadow map size.' },
  { key: 'graphics.texCap', kind: 'choice', group: 'graphics', label: 'Texture detail cap', default: '4k', targets: [], options: [
    { value: '4k', label: '4K scans (as each preset sets it)' }, { value: '2k', label: '2K at most' },
  ], help: 'Caps texture size. 2K uses much less video memory.' },
]

const SHORTTRACK: readonly TuningField[] = [
  { key: 'graphics.default', kind: 'choice', group: 'graphics', label: 'Starting quality', default: 'low', targets: ['start.quality'], options: [
    { value: 'low', label: 'Low', set: 'low' }, { value: 'med', label: 'Medium', set: 'med' }, { value: 'high', label: 'High', set: 'high' },
  ], help: 'The graphics quality for anyone who has not picked one yet.' },
  { key: 'graphics.max', kind: 'choice', group: 'graphics', label: 'Highest quality offered', default: 'high', targets: ['start.maxQuality'], options: [
    { value: 'low', label: 'Low', set: 'low' }, { value: 'med', label: 'Medium', set: 'med' }, { value: 'high', label: 'High', set: 'high' },
  ], help: 'Players cannot pick a quality above this one. A saved choice above it is lowered.' },
  { key: 'graphics.locked', kind: 'toggle', group: 'graphics', label: 'Lock the quality', default: false, targets: ['start.lockQuality'], help: 'Everyone runs the starting quality and the Graphics menu is disabled.' },
  { key: 'camera.default', kind: 'choice', group: 'camera', label: 'Starting camera', default: 'chase', targets: ['start.cam'], options: [
    { value: 'chase', label: 'Chase', set: 'chase' }, { value: 'far', label: 'Far chase', set: 'far' }, { value: 'hood', label: 'Hood', set: 'hood' }, { value: 'incar', label: 'In car', set: 'incar' },
  ], help: 'The camera for anyone who has not picked one yet.' },
  { key: 'rules.laps', kind: 'choice', group: 'rules', label: 'Laps to start with', default: '25', targets: ['start.laps'], options: [
    { value: '5', label: '5 laps', set: 5 }, { value: '10', label: '10 laps', set: 10 }, { value: '25', label: '25 laps', set: 25 }, { value: '40', label: '40 laps', set: 40 },
  ], help: 'The race length the setup screen starts on.' },
  { key: 'rules.ai', kind: 'number', group: 'rules', label: 'AI trucks to start with', default: 11, min: 0, max: 19, step: 1, unit: 'trucks', op: 'set', integer: true, targets: ['start.ai'], help: 'How many AI trucks the setup screen starts with.' },
  { key: 'difficulty.ai', kind: 'choice', group: 'difficulty', label: 'AI difficulty to start with', default: 'medium', targets: ['start.diff'], options: [
    { value: 'easy', label: 'Easy', set: 'easy' }, { value: 'medium', label: 'Medium', set: 'medium' }, { value: 'hard', label: 'Hard', set: 'hard' },
  ], help: 'The AI difficulty the setup screen starts on.' },
  { key: 'rules.night', kind: 'toggle', group: 'rules', label: 'Night races by default', default: false, targets: ['start.night'], help: 'Starts the setup screen on a night race under the lights.' },
]

const MODULE_FIELDS: Readonly<Record<string, { fields: readonly TuningField[]; skip?: readonly string[]; note?: string; engine?: boolean }>> = {
  demoderby: { fields: DEMODERBY },
  fairway: { fields: FAIRWAY, note: 'Online rooms read these settings when each golfer opens the page, so publish between rounds.' },
  darts: { fields: DARTS, skip: ['display.fov'], note: 'The throw meter, board and dart colours and the setup defaults stay in Darts → Settings. The computer spread applies to solo matches.' },
  hood: { fields: [], note: 'The Hood’s households, town and careers run on the server, so only the shared engine settings are offered here.' },
  rackreel: { fields: RACKREEL, engine: false, note: 'Payouts, prices and record scoring are checked by the server, so they stay as built.' },
  quarry: { fields: QUARRY, engine: false, note: 'XP, unlocks, equipment, work rates, the plant economy and the world colours are in Quarry Works → Settings.' },
  shorttrack: { fields: SHORTTRACK, engine: false, note: 'These set what the setup screen starts on; players can still change laps, trucks, difficulty and camera. Grip, power, brakes and steering per track are in Short Track Showdown → Handling.' },
}

export const TUNED_MODULES = Object.keys(MODULE_FIELDS)

export function isTunedModule(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODULE_FIELDS, id)
}

export function tuningSpec(id: string): ModuleTuningSpec {
  const entry = isTunedModule(id) ? MODULE_FIELDS[id] : null
  if (!entry) return { id, engine: false, note: null, fields: ACCESS_FIELDS }
  if (entry.engine === false) return { id, engine: false, note: entry.note ?? null, fields: [...ACCESS_FIELDS, ...entry.fields] }
  const skip = new Set(entry.skip ?? [])
  return { id, engine: true, note: entry.note ?? null, fields: [...ACCESS_FIELDS, ...ENGINE_FIELDS.filter(field => !skip.has(field.key)), ...entry.fields] }
}

export function defaultTuning(spec: ModuleTuningSpec): TuningValues {
  return Object.fromEntries(spec.fields.map(field => [field.key, field.default]))
}

function cleanValue(field: TuningField, raw: unknown): TuningValue {
  if (field.kind === 'number') {
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
    if (!Number.isFinite(n)) return field.default
    const clamped = Math.min(field.max, Math.max(field.min, n))
    return field.integer && field.op === 'set' ? Math.round(clamped) : Math.round(clamped * 1e6) / 1e6
  }
  if (field.kind === 'choice') return typeof raw === 'string' && field.options.some(option => option.value === raw) ? raw : field.default
  if (field.kind === 'toggle') return typeof raw === 'boolean' ? raw : field.default
  if (typeof raw !== 'string') return field.default
  const text = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, field.maxLength)
  return text || field.default
}

const tierIndex = (tier: unknown) => Math.max(0, QUALITY_TIERS.indexOf(tier as TuningTier))

/** Every field's value: saved values clamped to their ranges, unknown keys dropped, the rest at their defaults, and the tier and rival ranges kept in order. */
export function sanitizeTuning(spec: ModuleTuningSpec, input: unknown): TuningValues {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
  const values: TuningValues = {}
  for (const field of spec.fields) values[field.key] = cleanValue(field, source[field.key])
  if ('graphics.min' in values && 'graphics.max' in values) {
    let low = tierIndex(values['graphics.min'])
    let high = tierIndex(values['graphics.max'])
    if (low > high) [low, high] = [high, low]
    values['graphics.min'] = QUALITY_TIERS[low]
    values['graphics.max'] = QUALITY_TIERS[high]
    values['graphics.default'] = QUALITY_TIERS[Math.min(high, Math.max(low, tierIndex(values['graphics.default'])))]
  }
  const startField = spec.fields.find(field => field.key === 'graphics.default')
  if (!('graphics.min' in values) && 'graphics.max' in values && startField?.kind === 'choice') {
    const order = startField.options.map(option => option.value)
    const high = order.indexOf(String(values['graphics.max']))
    if (high >= 0 && order.indexOf(String(values['graphics.default'])) > high) values['graphics.default'] = order[high]
  }
  if ('rules.minOpponents' in values && 'rules.maxOpponents' in values && 'rules.defaultOpponents' in values) {
    let low = Number(values['rules.minOpponents'])
    let high = Number(values['rules.maxOpponents'])
    if (low > high) [low, high] = [high, low]
    values['rules.minOpponents'] = low
    values['rules.maxOpponents'] = high
    values['rules.defaultOpponents'] = Math.min(high, Math.max(low, Number(values['rules.defaultOpponents'])))
  }
  if ('camera.minFov' in values && 'camera.maxFov' in values && Number(values['camera.minFov']) > Number(values['camera.maxFov'])) {
    const low = values['camera.maxFov']
    values['camera.maxFov'] = values['camera.minFov']
    values['camera.minFov'] = low
  }
  return values
}

/** Only the values that differ from the defaults, which is what gets stored. */
export function changedTuning(spec: ModuleTuningSpec, input: unknown): TuningValues {
  const values = sanitizeTuning(spec, input)
  const out: TuningValues = {}
  for (const field of spec.fields) if (values[field.key] !== field.default) out[field.key] = values[field.key]
  return out
}

export interface ModuleAccess {
  enabled: boolean
  adminOnly: boolean
  message: string
}

export function accessOf(values: TuningValues): ModuleAccess {
  return {
    enabled: values['access.enabled'] !== false,
    adminOnly: values['access.adminOnly'] === true,
    message: typeof values['access.message'] === 'string' && values['access.message'] ? values['access.message'] : CLOSED_MESSAGE,
  }
}

export function isClosedToPlayers(access: ModuleAccess): boolean {
  return !access.enabled || access.adminOnly
}

export interface GraphicsBounds {
  min: TuningTier
  max: TuningTier
  locked: boolean
  start: TuningTier
}

export function graphicsBoundsOf(values: TuningValues): GraphicsBounds {
  return {
    min: QUALITY_TIERS[tierIndex(values['graphics.min'] ?? 'low')],
    max: QUALITY_TIERS[tierIndex(values['graphics.max'] ?? 'ultra')],
    locked: values['graphics.locked'] === true,
    start: QUALITY_TIERS[tierIndex(values['graphics.default'] ?? 'low')],
  }
}

export function clampTier(tier: TuningTier, bounds: Pick<GraphicsBounds, 'min' | 'max'>): TuningTier {
  return QUALITY_TIERS[Math.min(tierIndex(bounds.max), Math.max(tierIndex(bounds.min), tierIndex(tier)))]
}

interface Slot {
  owner: Record<string, unknown>
  key: string
}

function resolve(roots: Readonly<Record<string, unknown>>, path: string): Slot | null {
  const parts = path.split('.')
  let node: unknown = roots[parts[0]]
  for (let i = 1; i < parts.length - 1; i++) {
    if (!node || typeof node !== 'object') return null
    node = (node as Record<string, unknown>)[parts[i]]
  }
  const key = parts[parts.length - 1]
  if (!node || typeof node !== 'object' || parts.length < 2 || !(key in (node as object))) return null
  return { owner: node as Record<string, unknown>, key }
}

export interface ApplyReport {
  applied: number
  missing: string[]
}

/**
 * Writes the values into the module's own objects (`roots`, keyed by each target path's first segment). Scaled targets multiply the
 * value they had before this call, and a target reached by more than one path is only scaled once, so tiers that share an object are safe.
 * Call it once, before the module reads its config.
 */
export function applyTuning(spec: ModuleTuningSpec, values: TuningValues, roots: Readonly<Record<string, unknown>>): ApplyReport {
  const originals = new Map<Record<string, unknown>, Map<string, unknown>>()
  const report: ApplyReport = { applied: 0, missing: [] }
  const original = (slot: Slot) => {
    let byKey = originals.get(slot.owner)
    if (!byKey) originals.set(slot.owner, byKey = new Map())
    if (!byKey.has(slot.key)) byKey.set(slot.key, slot.owner[slot.key])
    return byKey.get(slot.key)
  }
  for (const field of spec.fields) {
    if (field.kind === 'text' || !field.targets.length) continue
    const value = values[field.key] ?? field.default
    if (value === field.default) continue
    for (const path of field.targets) {
      const slot = resolve(roots, path)
      if (!slot) { report.missing.push(path); continue }
      const before = original(slot)
      if (field.kind === 'number') {
        if (field.op === 'set') slot.owner[slot.key] = value
        else if (typeof before === 'number') {
          const scaled = before * Number(value)
          slot.owner[slot.key] = field.integer ? Math.round(scaled) : scaled
        } else { report.missing.push(path); continue }
      } else if (field.kind === 'choice') {
        const option = field.options.find(item => item.value === value)
        if (!option || option.set === undefined) continue
        if (field.op === 'min') {
          if (typeof before !== 'number' || typeof option.set !== 'number') { report.missing.push(path); continue }
          slot.owner[slot.key] = Math.min(before, option.set)
        } else slot.owner[slot.key] = option.set
      } else {
        if (field.when !== undefined && value !== field.when) continue
        slot.owner[slot.key] = field.set ?? value
      }
      report.applied++
    }
  }
  return report
}
