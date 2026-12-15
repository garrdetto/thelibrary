import { z } from 'zod'
import { DEFAULT_ECONOMY, PRODUCTS, UNITS, type Economy, type ProductId, type UnitId } from './quarry-plant.js'

/**
 * Quarry Works owner settings (admin console → Module settings → Quarry Works → Settings): XP rates and the level
 * curve, what unlocks at which level, equipment, vehicle skins, work rates, plant economy, world colours, lights and
 * the page's colour theme. Stored whole in D1 `quarry_settings` (key `tuning`); the page turns it into engine lines
 * with `tuningLines`, and the `QuarryWorld` Durable Object reads `economy` for the plant.
 */

export const QUARRY_SKILLS = [
  { id: 'hand', name: 'Hand Digging' }, { id: 'exc', name: 'Excavation' }, { id: 'haul', name: 'Hauling' },
  { id: 'load', name: 'Loading' }, { id: 'grade', name: 'Grading' }, { id: 'drill', name: 'Drilling' },
  { id: 'blast', name: 'Blasting' }, { id: 'roads', name: 'Road Building' }, { id: 'rail', name: 'Rail Haulage' },
  { id: 'conv', name: 'Conveyors' }, { id: 'survey', name: 'Surveying' }, { id: 'safety', name: 'Safety' },
  { id: 'tunnel', name: 'Tunnelling' },
] as const
export type SkillId = (typeof QUARRY_SKILLS)[number]['id']
const skillIds = QUARRY_SKILLS.map(s => s.id) as [SkillId, ...SkillId[]]

export const XP_SOURCES = [
  { id: 'hand_dig', skill: 'hand', label: 'Hand digging', per: 'per m³ dug', value: 3 },
  { id: 'barrow_tipped', skill: 'haul', label: 'Wheelbarrow tipped by you', per: 'per m³', value: 40 },
  { id: 'helper_barrow', skill: 'haul', label: 'Helper tips a barrow', per: 'per m³', value: 10 },
  { id: 'truck_tipped', skill: 'haul', label: 'Dump truck tips at the deposit', per: 'per m³', value: 12 },
  { id: 'skid_load', skill: 'load', label: 'Skid loader tips into the truck', per: 'per m³', value: 10 },
  { id: 'lift', skill: 'safety', label: 'Lift levelled', per: 'each', value: 12 },
  { id: 'plot', skill: 'safety', label: 'Plot finished with exit steps', per: 'each', value: 60 },
  { id: 'exc_bucket', skill: 'exc', label: 'Excavator bucket fill', per: 'per m³', value: 1.4 },
  { id: 'exc_load', skill: 'load', label: 'Excavator loads a truck', per: 'per m³', value: 0.6 },
  { id: 'haul_manual', skill: 'haul', label: 'Haul truck load, driven by you', per: 'per m³', value: 2 },
  { id: 'haul_auto', skill: 'haul', label: 'Haul truck load, automated', per: 'per m³', value: 1 },
  { id: 'tip_dump', skill: 'haul', label: 'Truck tipped at the dump', per: 'per m³', value: 2 },
  { id: 'tip_offsite', skill: 'haul', label: 'Truck tipped anywhere else', per: 'per m³', value: 0.6 },
  { id: 'grade', skill: 'grade', label: 'Dozer grading', per: 'per m³ moved', value: 1.2 },
  { id: 'loader_bucket', skill: 'load', label: 'Wheel loader bucket fill', per: 'per m³', value: 1.2 },
  { id: 'loader_truck', skill: 'load', label: 'Wheel loader loads a truck', per: 'per m³', value: 0.8 },
  { id: 'drill_hole', skill: 'drill', label: 'Blast hole drilled', per: 'each', value: 30 },
  { id: 'hole_charged', skill: 'blast', label: 'Blast hole charged', per: 'each', value: 15 },
  { id: 'blast_clear', skill: 'safety', label: 'Blast area cleared', per: 'each shot', value: 25 },
  { id: 'blast_rock', skill: 'blast', label: 'Rock broken by a shot', per: 'per m³', value: 0.9 },
  { id: 'core', skill: 'survey', label: 'Core sample logged', per: 'each', value: 8 },
  { id: 'core_ore', skill: 'survey', label: 'Core finds copper ore', per: 'bonus', value: 30 },
  { id: 'core_marble', skill: 'survey', label: 'Core finds marble', per: 'bonus', value: 15 },
  { id: 'plant_output', skill: 'conv', label: 'Plant output', per: 'per m³ processed', value: 4 },
  { id: 'sale', skill: 'conv', label: 'Plant sale', per: 'per dollar', value: 0.05 },
  { id: 'sale_cap', skill: 'conv', label: 'Most XP from one sale', per: 'cap', value: 400 },
  { id: 'tunnel_round', skill: 'tunnel', label: 'Tunnel round driven', per: 'per m³', value: 9 },
  { id: 'tunnel_hand', skill: 'hand', label: 'Tunnel round (Hand Digging share)', per: 'per m³', value: 1.5 },
  { id: 'arch_tunnel', skill: 'tunnel', label: 'Support arch set', per: 'each', value: 25 },
  { id: 'arch_safety', skill: 'safety', label: 'Support arch set (Safety share)', per: 'each', value: 20 },
] as const
export type XpSourceId = (typeof XP_SOURCES)[number]['id']

export const GATES = [
  { id: 'a_helper', label: 'First helper arrives', skill: 'hand', level: 4, needs: [] },
  { id: '2nd_helper', label: 'Hire a second helper', skill: 'hand', level: 8, needs: [] },
  { id: '3rd_helper', label: 'Hire a third helper', skill: 'hand', level: 13, needs: [] },
  { id: 'skid_loader', label: 'Skid loader and dump truck', skill: 'hand', level: 10, needs: [{ skill: 'haul', level: 8 }, { skill: 'safety', level: 4 }] },
  { id: 'tunnel', label: 'Tunnelling', skill: 'hand', level: 22, needs: [{ skill: 'safety', level: 10 }] },
  { id: 'haul_truck', label: 'Haul truck', skill: 'haul', level: 14, needs: [{ skill: 'hand', level: 12 }, { skill: 'load', level: 8 }] },
  { id: 'wheel_loader', label: 'Wheel loader', skill: 'load', level: 15, needs: [{ skill: 'hand', level: 15 }, { skill: 'haul', level: 18 }] },
  { id: 'bulldozer', label: 'Bulldozer', skill: 'exc', level: 25, needs: [{ skill: 'hand', level: 30 }, { skill: 'haul', level: 25 }] },
  { id: 'excavator', label: 'Excavator', skill: 'hand', level: 30, needs: [{ skill: 'load', level: 20 }, { skill: 'safety', level: 15 }] },
  { id: 'drill_rig', label: 'Drill rig', skill: 'hand', level: 40, needs: [{ skill: 'exc', level: 20 }, { skill: 'survey', level: 10 }] },
  { id: 'blasting', label: 'Blasting', skill: 'drill', level: 12, needs: [{ skill: 'safety', level: 25 }, { skill: 'survey', level: 12 }] },
  { id: 'laser_level', label: 'Dozer laser level', skill: 'grade', level: 25, needs: [{ skill: 'survey', level: 15 }] },
] as const satisfies readonly { id: string; label: string; skill: SkillId; level: number; needs: readonly { skill: SkillId; level: number }[] }[]
export type GateId = (typeof GATES)[number]['id']

export const TOOLS = [
  { id: 'shovel', label: 'Round-point Shovel', level: 1, speed: 1, hardness: 1 },
  { id: 'spade', label: 'Forged Trench Spade', level: 15, speed: 1.3, hardness: 1 },
  { id: 'pickaxe', label: 'Pick & Mattock', level: 30, speed: 1.45, hardness: 2 },
  { id: 'jackhammer', label: 'Pneumatic Jackhammer', level: 55, speed: 2.1, hardness: 3 },
  { id: 'breaker', label: 'Hydraulic Hand Breaker', level: 80, speed: 3, hardness: 3 },
] as const
export type ToolId = (typeof TOOLS)[number]['id']

export const SKINS = [
  { id: 'skin_factory', label: 'Factory Yellow', skill: 'hand', level: 1, tint: [1, 1, 1] },
  { id: 'skin_orange', label: 'Safety Orange', skill: 'haul', level: 15, tint: [1.1, 0.62, 0.32] },
  { id: 'skin_white', label: 'Fleet White', skill: 'exc', level: 30, tint: [1.25, 1.15, 1.05] },
  { id: 'skin_granite', label: 'Granite Grey', skill: 'grade', level: 45, tint: [0.55, 0.55, 0.58] },
  { id: 'skin_green', label: 'Quarry Green', skill: 'load', level: 60, tint: [0.45, 0.75, 0.35] },
  { id: 'skin_midnight', label: 'Midnight Blue', skill: 'blast', level: 75, tint: [0.28, 0.36, 0.7] },
  { id: 'skin_gold', label: 'Ninety-Nine Gold', skill: 'exc', level: 99, tint: [1.35, 1, 0.35] },
] as const satisfies readonly { id: string; label: string; skill: SkillId; level: number; tint: readonly number[] }[]
export type SkinId = (typeof SKINS)[number]['id']

export const WORK = [
  { id: 'hand_speed', label: 'Hand digging speed', unit: '×', value: 1, min: 0.05, max: 50, step: 0.05 },
  { id: 'tunnel_speed', label: 'Tunnelling speed', unit: '×', value: 1, min: 0.05, max: 50, step: 0.05 },
  { id: 'level_bonus', label: 'Speed bonus per level (hand and tunnel)', unit: 'share', value: 0.015, min: 0, max: 0.2, step: 0.001 },
  { id: 'exc_skill', label: 'Excavator bucket bonus per level', unit: 'share', value: 0.004, min: 0, max: 0.1, step: 0.001 },
  { id: 'barrow_cap', label: 'Wheelbarrow load', unit: 'm³', value: 0.45, min: 0.15, max: 3, step: 0.05 },
  { id: 'skid_cap', label: 'Skid loader bucket', unit: 'm³', value: 1, min: 0.3, max: 10, step: 0.1 },
  { id: 'truck_cap', label: 'Dump truck load', unit: 'm³', value: 6, min: 1, max: 60, step: 0.5 },
  { id: 'round_time', label: 'Tunnel round time', unit: 's', value: 1.6, min: 0.1, max: 30, step: 0.1 },
  { id: 'tunnel_round', label: 'Rock brought down per round', unit: 'm³', value: 0.16, min: 0.02, max: 2, step: 0.01 },
  { id: 'arch_every', label: 'Support arch every', unit: 'm', value: 2, min: 0.5, max: 20, step: 0.5 },
  { id: 'arch_time', label: 'Time to set an arch', unit: 's', value: 5, min: 0.2, max: 120, step: 0.5 },
  { id: 'core_depth', label: 'Core sample depth', unit: 'm', value: 36, min: 2, max: 40, step: 1 },
  { id: 'core_time', label: 'Time to take a core', unit: 's', value: 3.2, min: 0.1, max: 60, step: 0.1 },
  { id: 'drill_time', label: 'Blast hole drilling time', unit: 's', value: 14, min: 0.5, max: 120, step: 0.5 },
] as const
export type WorkId = (typeof WORK)[number]['id']

export const WORLD_COLORS = [
  { id: 'plant_units', label: 'Plant: crushers, hopper and towers', value: '#efcb61' },
  { id: 'plant_steel', label: 'Plant: steelwork and rails', value: '#95979b' },
  { id: 'plant_belts', label: 'Plant: conveyor belts', value: '#3f3f3f' },
  { id: 'plant_cabin', label: 'Plant: control cabin', value: '#f3f3ef' },
  { id: 'plant_glass', label: 'Plant: cabin windows', value: '#505d65' },
  { id: 'arch', label: 'Tunnel support arches', value: '#997c61' },
  { id: 'lamp_body', label: 'Mine lamp housing', value: '#6f7376' },
  { id: 'lamp_lens', label: 'Mine lamp glow', value: '#ffedcb' },
  { id: 'sun_tint', label: 'Sunlight tint', value: '#ffffff' },
] as const
export type WorldColorId = (typeof WORLD_COLORS)[number]['id']

export const LIGHTS = [
  { id: 'headlamp', label: 'Headlamp (every worker underground)', color: '#fff9ed', intensity: 3, range: 16 },
  { id: 'mine_lamp', label: 'Mine lamps on the arches', color: '#ffeacb', intensity: 5, range: 13 },
] as const
export type LightId = (typeof LIGHTS)[number]['id']

export const UI_COLORS = [
  { id: 'accent', label: 'Accent: levels, XP drops, headings', value: '#f2c14e' },
  { id: 'accent2', label: 'Second accent: brand, tips, buttons', value: '#e8a63a' },
  { id: 'highlight', label: 'Highlight text', value: '#ffd27a' },
  { id: 'text', label: 'Main text', value: '#ece5d6' },
  { id: 'dim', label: 'Quiet text', value: '#a8a090' },
  { id: 'good', label: 'Done, unlocked, goals', value: '#7fc05a' },
  { id: 'good2', label: 'Unlocked text', value: '#9fd47e' },
  { id: 'info', label: 'Unlock notices', value: '#6fb3e8' },
  { id: 'warn', label: 'Warnings', value: '#e06a4a' },
  { id: 'panel', label: 'Panel background', value: '#000000' },
  { id: 'bar1', label: 'Gauge bar start', value: '#c98a2c' },
  { id: 'bar2', label: 'Gauge bar end', value: '#f0c050' },
  { id: 'map_you', label: 'Minimap: other workers', value: '#35e05a' },
  { id: 'map_core', label: 'Minimap: core samples', value: '#ff8a2a' },
] as const
export type UiColorId = (typeof UI_COLORS)[number]['id']

/** Skill icon sets on the page (`modules-src/quarry/web/img/`): a scene for each skill, or the original machine badges. */
export const ICON_SETS = [
  { id: 'hd', label: 'HD skill scenes', hint: 'A close-up of the work itself for each skill.', file: (i: number) => `skill-hd-${i}.webp` },
  { id: 'classic', label: 'Classic badges', hint: 'The original icons: a machine or tool for each skill.', file: (i: number) => `skill-${i}.webp` },
] as const
export type IconSetId = (typeof ICON_SETS)[number]['id']

const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'Colours are #rrggbb.')
const level = z.number().int().min(1).max(99)
const mult = z.number().min(0).max(100)
const ids = <T extends string>(list: readonly { id: T }[]) => list.map(x => x.id) as [T, ...T[]]

export const quarryTuningSchema = z.object({
  v: z.literal(1),
  xp: z.object({
    global: mult, manual: mult, auto: mult,
    curve: z.object({ linear: z.number().min(0).max(100000), coef: z.number().min(0).max(1000), power: z.number().min(1).max(4) }),
    skills: z.record(z.enum(skillIds), mult),
    sources: z.record(z.enum(ids(XP_SOURCES)), z.number().min(0).max(1e6)),
    dailyShare: z.number().min(0).max(5),
    dailyMin: z.number().min(0).max(1e6),
  }),
  gates: z.record(z.enum(ids(GATES)), z.object({ skill: z.enum(skillIds), level, needs: z.array(z.object({ skill: z.enum(skillIds), level })).max(6) })),
  tools: z.record(z.enum(ids(TOOLS)), z.object({ level, speed: z.number().min(0.1).max(20), hardness: z.number().int().min(1).max(3) })),
  skins: z.record(z.enum(ids(SKINS)), z.object({ skill: z.enum(skillIds), level, tint: z.tuple([z.number().min(0).max(3), z.number().min(0).max(3), z.number().min(0).max(3)]) })),
  work: z.record(z.enum(ids(WORK)), z.number().finite()),
  world: z.object({ sun: z.number().min(0.05).max(4), fog: z.number().min(0).max(20), colors: z.record(z.enum(ids(WORLD_COLORS)), color) }),
  lights: z.record(z.enum(ids(LIGHTS)), z.object({ color, intensity: z.number().min(0).max(40), range: z.number().min(2).max(60) })),
  ui: z.object({
    colors: z.record(z.enum(ids(UI_COLORS)), color),
    panelAlpha: z.number().min(0.2).max(1),
    iconSet: z.enum(ICON_SETS.map(s => s.id) as [IconSetId, ...IconSetId[]]),
    iconChoice: z.boolean(),
  }),
  economy: z.object({
    baseRate: z.number().min(0.05).max(100),
    coneMult: z.number().min(1).max(10),
    line2Mult: z.number().min(1).max(10),
    screenYield: z.number().min(1).max(3),
    drift: z.number().min(0).max(0.9),
    catchUpHours: z.number().min(0).max(72),
    prices: z.record(z.enum(Object.keys(PRODUCTS) as [ProductId, ...ProductId[]]), z.number().min(0).max(1e6)),
    units: z.record(z.enum(UNITS.map(u => u.id) as [UnitId, ...UnitId[]]), z.object({ cost: z.number().min(0).max(1e8), level })),
  }),
}).superRefine((value, ctx) => {
  for (const w of WORK) {
    const v = value.work[w.id]
    if (v < w.min || v > w.max) ctx.addIssue({ code: 'custom', path: ['work', w.id], message: `${w.label} must be between ${w.min} and ${w.max}.` })
  }
  if (value.tools.shovel.level !== 1) ctx.addIssue({ code: 'custom', path: ['tools', 'shovel'], message: 'The shovel must stay available from level 1.' })
  if (value.economy.units.jaw.level !== 1 || value.economy.units.jaw.cost !== 0) ctx.addIssue({ code: 'custom', path: ['economy', 'units', 'jaw'], message: 'The jaw crusher comes with every plant: level 1, no cost.' })
})

export type QuarryTuning = z.infer<typeof quarryTuningSchema>

const fromList = <T extends { id: string }, V>(list: readonly T[], pick: (x: T) => V) =>
  Object.fromEntries(list.map(x => [x.id, pick(x)])) as Record<T['id'], V>

export const defaultQuarryTuning: QuarryTuning = {
  v: 1,
  xp: {
    global: 1, manual: 5, auto: 1,
    curve: { linear: 60, coef: 7, power: 2.47 },
    skills: fromList(QUARRY_SKILLS, () => 1),
    sources: fromList(XP_SOURCES, s => s.value),
    dailyShare: 0.15, dailyMin: 250,
  },
  gates: fromList(GATES, g => ({ skill: g.skill as SkillId, level: g.level, needs: g.needs.map(n => ({ skill: n.skill as SkillId, level: n.level })) })),
  tools: fromList(TOOLS, t => ({ level: t.level, speed: t.speed, hardness: t.hardness })),
  skins: fromList(SKINS, s => ({ skill: s.skill as SkillId, level: s.level, tint: [...s.tint] as [number, number, number] })),
  work: fromList(WORK, w => w.value),
  world: { sun: 1, fog: 1, colors: fromList(WORLD_COLORS, c => c.value) },
  lights: fromList(LIGHTS, l => ({ color: l.color, intensity: l.intensity, range: l.range })),
  ui: { colors: fromList(UI_COLORS, c => c.value), panelAlpha: 0.75, iconSet: 'hd', iconChoice: true },
  economy: {
    baseRate: DEFAULT_ECONOMY.baseRate,
    coneMult: DEFAULT_ECONOMY.coneMult,
    line2Mult: DEFAULT_ECONOMY.line2Mult,
    screenYield: DEFAULT_ECONOMY.screenYield,
    drift: DEFAULT_ECONOMY.drift,
    catchUpHours: DEFAULT_ECONOMY.catchUpHours,
    prices: { ...DEFAULT_ECONOMY.prices },
    units: structuredClone(DEFAULT_ECONOMY.units),
  },
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function deepMerge(base: unknown, over: unknown): unknown {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over
  const out: Record<string, unknown> = { ...base }
  for (const key of Object.keys(base)) if (key in over) out[key] = deepMerge(base[key], over[key])
  return out
}

/** Fills anything missing (a setting added after the owner last saved) from the defaults, then validates. */
export function normalizeQuarryTuning(input: unknown) {
  return quarryTuningSchema.safeParse(deepMerge(structuredClone(defaultQuarryTuning), input))
}

export function economyOf(tuning: QuarryTuning): Economy {
  const e = tuning.economy
  return { ...e, catchUpMinutes: e.catchUpHours * 60 }
}

/** XP needed to reach a level with this curve (the engine's formula). */
export function xpForLevel(tuning: QuarryTuning, levelNumber: number) {
  const { linear, coef, power } = tuning.xp.curve
  const l = Math.max(1, Math.min(99, levelNumber))
  return Math.floor(linear * (l - 1) + coef * Math.pow(l - 1, power))
}

/** The engine's tuning lines (tuning.cpp): one setting per line. */
export function tuningLines(t: QuarryTuning) {
  const n = (v: number) => String(Math.round(v * 1e6) / 1e6)
  const out = [
    `xp.global ${n(t.xp.global)}`, `xp.manual ${n(t.xp.manual)}`, `xp.auto ${n(t.xp.auto)}`,
    `xp.linear ${n(t.xp.curve.linear)}`, `xp.coef ${n(t.xp.curve.coef)}`, `xp.power ${n(t.xp.curve.power)}`,
    `xp.daily_share ${n(t.xp.dailyShare)}`, `xp.daily_min ${n(t.xp.dailyMin)}`,
  ]
  for (const s of QUARRY_SKILLS) out.push(`xp.skill ${s.id} ${n(t.xp.skills[s.id])}`)
  for (const s of XP_SOURCES) out.push(`xp.src ${s.id} ${n(t.xp.sources[s.id])}`)
  for (const g of GATES) { const v = t.gates[g.id]; out.push([`gate ${g.id} ${v.skill} ${v.level}`, ...v.needs.map(r => `${r.skill} ${r.level}`)].join(' ')) }
  for (const tool of TOOLS) { const v = t.tools[tool.id]; out.push(`tool ${tool.id} ${v.level} ${n(v.speed)} ${v.hardness}`) }
  for (const s of SKINS) { const v = t.skins[s.id]; out.push(`skin ${s.id} ${v.skill} ${v.level} ${v.tint.map(n).join(' ')}`) }
  for (const w of WORK) out.push(`work ${w.id} ${n(t.work[w.id])}`)
  for (const c of WORLD_COLORS) out.push(`color ${c.id} ${t.world.colors[c.id]}`)
  for (const l of LIGHTS) { const v = t.lights[l.id]; out.push(`light ${l.id} ${v.color} ${n(v.intensity)} ${n(v.range)}`) }
  out.push(`world sun ${n(t.world.sun)}`, `world fog ${n(t.world.fog)}`)
  return out.join('\n')
}
