const SENSITIVITY_KEY = 'tl-arena-sensitivity'
const GRAPHICS_KEY = 'tl-arena-graphics'
const TRACERS_KEY = 'tl-arena-tracers'

export type ArenaGraphics = 'low' | 'high' | 'ultra'
export const GRAPHICS_LEVELS: readonly ArenaGraphics[] = ['low', 'high', 'ultra']

function graphicsValue(value: string | null): ArenaGraphics | null {
  return value && (GRAPHICS_LEVELS as readonly string[]).includes(value) ? value as ArenaGraphics : null
}

/** The Graphics setting: low (the default) renders at one pixel per CSS pixel with small shadow maps; high adds SSAO and light shafts at device resolution; ultra raises shadow and texture resolution for 4K screens. */
export function loadGraphics(): ArenaGraphics {
  try {
    return graphicsValue(new URLSearchParams(location.search).get('quality')) ?? graphicsValue(localStorage.getItem(GRAPHICS_KEY)) ?? 'low'
  } catch {
    return 'low'
  }
}

export const TRACER_PRESETS: readonly { name: string; color: number }[] = [
  { name: 'Classic', color: 0xffc870 },
  { name: 'Neon pink', color: 0xff2bd6 },
  { name: 'Neon cyan', color: 0x18f0ff },
  { name: 'Neon green', color: 0x39ff14 },
  { name: 'Electric violet', color: 0x9d4dff },
  { name: 'Laser red', color: 0xff2a2a },
  { name: 'Volt yellow', color: 0xf4ff1f },
  { name: 'Ice blue', color: 0x4d8dff },
  { name: 'Neon orange', color: 0xff7a00 },
]

export const MAX_TRACERS = 3

export function cleanTracers(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value.filter((color): color is number => Number.isInteger(color) && color >= 0 && color <= 0xffffff).slice(0, MAX_TRACERS)
}

/** Custom tracer colours: up to three, which shots cycle through. An empty list keeps the classic warm tracer. */
export function loadTracers(): number[] {
  try {
    const saved = localStorage.getItem(TRACERS_KEY)
    return saved ? cleanTracers(JSON.parse(saved)) : []
  } catch {
    return []
  }
}

export function saveTracers(colors: readonly number[]): void {
  try {
    localStorage.setItem(TRACERS_KEY, JSON.stringify(cleanTracers([...colors])))
  } catch {
    return
  }
}

export function colorHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`
}

export function saveGraphics(value: ArenaGraphics): void {
  try {
    localStorage.setItem(GRAPHICS_KEY, value)
  } catch {
    return
  }
}
export const SENSITIVITY_MIN = 0.2
export const SENSITIVITY_MAX = 3

export function clampSensitivity(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(SENSITIVITY_MAX, Math.max(SENSITIVITY_MIN, value))
}

export function loadSensitivity(): number {
  try {
    const saved = localStorage.getItem(SENSITIVITY_KEY)
    return saved === null ? 1 : clampSensitivity(Number(saved))
  } catch {
    return 1
  }
}

export function saveSensitivity(value: number): void {
  try {
    localStorage.setItem(SENSITIVITY_KEY, String(clampSensitivity(value)))
  } catch {
    return
  }
}
