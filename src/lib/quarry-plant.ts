import { z } from 'zod'

/**
 * Quarry Works processing plant: what each delivered material turns into, what the plant units cost and do, and
 * how a stockpile ledger advances over time. Pure and deterministic, so the `QuarryWorld` Durable Object runs it
 * and the tests check it; the page only shows the state the server sends.
 *
 * Raw stock is kept per engine material (index = `Material` in the engine's terrain.h).
 */
export const RAW = ['Topsoil', 'Fill dirt', 'Limestone', 'Granite', 'Gravel', 'Blasted rock', 'Marble', 'Copper ore'] as const
export const RAW_COUNT = RAW.length

export type UnitId = 'jaw' | 'cone' | 'screen' | 'wash' | 'saw' | 'flotation' | 'line2'
export type ProductId =
  | 'topsoil' | 'fill' | 'lime_agg' | 'granite_agg' | 'pit_gravel' | 'washed_gravel'
  | 'marble_chips' | 'marble_block' | 'raw_ore' | 'copper_conc'

export const PRODUCTS: Record<ProductId, { name: string; price: number }> = {
  topsoil: { name: 'Screened topsoil', price: 14 },
  fill: { name: 'Engineered fill', price: 6 },
  lime_agg: { name: 'Crushed limestone', price: 22 },
  granite_agg: { name: 'Crushed granite', price: 30 },
  pit_gravel: { name: 'Pit-run gravel', price: 12 },
  washed_gravel: { name: 'Washed gravel', price: 26 },
  marble_chips: { name: 'Marble chips', price: 40 },
  marble_block: { name: 'Marble blocks', price: 180 },
  raw_ore: { name: 'Run-of-mine ore', price: 60 },
  copper_conc: { name: 'Copper concentrate', price: 320 },
}

/** Plant units in the order they unlock. `level` is the Conveyors level the buyer needs. */
export const UNITS: { id: UnitId; name: string; cost: number; level: number; does: string }[] = [
  { id: 'jaw', name: 'Jaw crusher', cost: 0, level: 1, does: 'Crushes rock and screens soil: 1.5 m³ a minute' },
  { id: 'cone', name: 'Cone crusher', cost: 2500, level: 8, does: 'Doubles the plant rate' },
  { id: 'screen', name: 'Screen deck', cost: 4000, level: 15, does: 'Sizes aggregate: 25 % more saleable crushed stone' },
  { id: 'wash', name: 'Wash plant', cost: 6000, level: 22, does: 'Gravel comes out washed (more than twice the price)' },
  { id: 'saw', name: 'Block saw', cost: 12000, level: 30, does: 'Marble is cut into blocks instead of chips' },
  { id: 'flotation', name: 'Flotation cells', cost: 25000, level: 45, does: 'Copper ore becomes concentrate' },
  { id: 'line2', name: 'Second line', cost: 40000, level: 60, does: 'Doubles the plant rate again' },
]

export const BASE_RATE = 1.5
export const MAX_CATCH_UP_MIN = 12 * 60

/** The plant's numbers, set by the owner in the admin console (`quarry-tuning.ts` → `economyOf`). */
export type Economy = {
  baseRate: number
  coneMult: number
  line2Mult: number
  screenYield: number
  drift: number
  catchUpMinutes: number
  prices: Record<ProductId, number>
  units: Record<UnitId, { cost: number; level: number }>
}

export const DEFAULT_ECONOMY: Economy & { catchUpHours: number } = {
  baseRate: BASE_RATE,
  coneMult: 2,
  line2Mult: 2,
  screenYield: 1.25,
  drift: 0.15,
  catchUpMinutes: MAX_CATCH_UP_MIN,
  catchUpHours: MAX_CATCH_UP_MIN / 60,
  prices: Object.fromEntries(Object.entries(PRODUCTS).map(([id, p]) => [id, p.price])) as Record<ProductId, number>,
  units: Object.fromEntries(UNITS.map(u => [u.id, { cost: u.cost, level: u.level }])) as Record<UnitId, { cost: number; level: number }>,
}

const pct = (v: number) => `${Math.round(v * 100)} %`
function unitText(id: UnitId, eco: Economy) {
  switch (id) {
    case 'jaw': return `Crushes rock and screens soil: ${Math.round(eco.baseRate * 100) / 100} m³ a minute`
    case 'cone': return `Multiplies the plant rate by ${eco.coneMult}`
    case 'screen': return `Sizes aggregate: ${pct(eco.screenYield - 1)} more saleable crushed stone`
    case 'line2': return `Multiplies the plant rate by ${eco.line2Mult} again`
    default: return UNITS.find(u => u.id === id)?.does ?? ''
  }
}

export type Ledger = {
  v: 1
  raw: number[]
  products: Partial<Record<ProductId, number>>
  units: UnitId[]
  bank: number
  earned: number
  processed: number
  at: number
}

const unitIds = UNITS.map(u => u.id) as [UnitId, ...UnitId[]]
const productIds = Object.keys(PRODUCTS) as [ProductId, ...ProductId[]]
export const ledgerSchema = z.object({
  v: z.literal(1),
  raw: z.array(z.number().min(0).finite()).length(RAW_COUNT),
  products: z.partialRecord(z.enum(productIds), z.number().min(0).finite()),
  units: z.array(z.enum(unitIds)),
  bank: z.number().finite(),
  earned: z.number().min(0).finite(),
  processed: z.number().min(0).finite(),
  at: z.number().int().min(0),
})

export function newLedger(now: number): Ledger {
  return { v: 1, raw: Array(RAW_COUNT).fill(0), products: {}, units: ['jaw'], bank: 0, earned: 0, processed: 0, at: now }
}

export function parseLedger(text: string | null | undefined, now: number): Ledger {
  if (!text) return newLedger(now)
  try {
    const parsed = ledgerSchema.safeParse(JSON.parse(text))
    return parsed.success ? (parsed.data as Ledger) : newLedger(now)
  } catch {
    return newLedger(now)
  }
}

export function rate(ledger: Pick<Ledger, 'units'>, eco: Economy = DEFAULT_ECONOMY) {
  let r = eco.baseRate
  if (ledger.units.includes('cone')) r *= eco.coneMult
  if (ledger.units.includes('line2')) r *= eco.line2Mult
  return r
}

/** What one cubic metre of a raw material becomes with these units, and how much of it. */
export function output(raw: number, units: UnitId[], eco: Economy = DEFAULT_ECONOMY): { product: ProductId; yield: number } {
  const screen = units.includes('screen') ? eco.screenYield : 1
  switch (raw) {
    case 0: return { product: 'topsoil', yield: 1 }
    case 1: return { product: 'fill', yield: 1 }
    case 2: case 5: return { product: 'lime_agg', yield: screen }
    case 3: return { product: 'granite_agg', yield: screen }
    case 4: return units.includes('wash') ? { product: 'washed_gravel', yield: 1 } : { product: 'pit_gravel', yield: 1 }
    case 6: return units.includes('saw') ? { product: 'marble_block', yield: 1 } : { product: 'marble_chips', yield: 1 }
    default: return units.includes('flotation') ? { product: 'copper_conc', yield: 1 } : { product: 'raw_ore', yield: 1 }
  }
}

/** Market price today: each product drifts within ± `drift` (15 %) of its list price, a new figure every UTC day. */
export function price(product: ProductId, now: number, eco: Economy = DEFAULT_ECONOMY) {
  const day = Math.floor(now / 86_400_000)
  let h = (day * 2654435761) >>> 0
  for (const c of product) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12
  const f = 1 - eco.drift + 2 * eco.drift * (((h >>> 0) % 10000) / 10000)
  return Math.round(eco.prices[product] * f * 100) / 100
}

/** The order the plant works through the stockpile: the most valuable feed first. */
function feedOrder(units: UnitId[], now: number, eco: Economy) {
  return Array.from({ length: RAW_COUNT }, (_, i) => i)
    .sort((a, b) => {
      const oa = output(a, units, eco), ob = output(b, units, eco)
      return price(ob.product, now, eco) * ob.yield - price(oa.product, now, eco) * oa.yield
    })
}

/** Runs the plant from `ledger.at` to `now` (at most twelve hours of catching up). Returns cubic metres processed. */
export function advance(ledger: Ledger, now: number, eco: Economy = DEFAULT_ECONOMY) {
  const minutes = Math.min(eco.catchUpMinutes, Math.max(0, (now - ledger.at) / 60_000))
  ledger.at = Math.max(ledger.at, now)
  let budget = minutes * rate(ledger, eco)
  let done = 0
  for (const r of feedOrder(ledger.units, now, eco)) {
    if (budget <= 1e-9) break
    const take = Math.min(ledger.raw[r], budget)
    if (take <= 0) continue
    ledger.raw[r] -= take
    budget -= take
    done += take
    const out = output(r, ledger.units, eco)
    ledger.products[out.product] = (ledger.products[out.product] ?? 0) + take * out.yield
  }
  ledger.processed += done
  return done
}

export function deliver(ledger: Ledger, raw: number, m3: number) {
  if (!Number.isInteger(raw) || raw < 0 || raw >= RAW_COUNT || !(m3 > 0)) return false
  ledger.raw[raw] += m3
  return true
}

/** Sells everything the plant has made at today's prices. */
export function sell(ledger: Ledger, now: number, eco: Economy = DEFAULT_ECONOMY) {
  let value = 0
  for (const id of productIds) {
    const q = ledger.products[id] ?? 0
    if (q <= 0) continue
    value += q * price(id, now, eco)
  }
  value = Math.round(value * 100) / 100
  ledger.products = {}
  ledger.bank = Math.round((ledger.bank + value) * 100) / 100
  ledger.earned = Math.round((ledger.earned + value) * 100) / 100
  return value
}

export function buy(ledger: Ledger, id: UnitId, conveyorsLevel: number, eco: Economy = DEFAULT_ECONOMY): string | null {
  const base = UNITS.find(u => u.id === id)
  if (!base) return 'Unknown plant unit.'
  const unit = { ...base, ...eco.units[id] }
  if (ledger.units.includes(id)) return `${unit.name} is already installed.`
  if (conveyorsLevel < unit.level) return `${unit.name} needs Conveyors level ${unit.level}.`
  if (ledger.bank < unit.cost) return `${unit.name} costs $${unit.cost.toLocaleString('en-US')}.`
  ledger.bank = Math.round((ledger.bank - unit.cost) * 100) / 100
  ledger.units.push(id)
  return null
}

/** What the page shows. */
export function view(ledger: Ledger, now: number, eco: Economy = DEFAULT_ECONOMY) {
  return {
    raw: ledger.raw.map(v => Math.round(v * 100) / 100),
    products: productIds
      .filter(id => (ledger.products[id] ?? 0) > 0.005)
      .map(id => ({ id, name: PRODUCTS[id].name, m3: Math.round((ledger.products[id] ?? 0) * 100) / 100, price: price(id, now, eco) })),
    prices: productIds.map(id => ({ id, name: PRODUCTS[id].name, price: price(id, now, eco) })),
    units: UNITS.map(u => ({ ...u, ...eco.units[u.id], does: unitText(u.id, eco), owned: ledger.units.includes(u.id) })),
    rate: rate(ledger, eco),
    bank: ledger.bank,
    earned: ledger.earned,
    processed: Math.round(ledger.processed * 10) / 10,
  }
}
