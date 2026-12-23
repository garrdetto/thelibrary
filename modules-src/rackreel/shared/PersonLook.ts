/**
 * How a person in the lake country looks: body, skin, eyes, hair and some thirty shape sliders. Renderer-free and shared with the Worker.
 * It travels beside the older painted-head look (`Appearance`), which Life Sim's people still use; a look saved before this one is
 * turned into its nearest match by `personFrom`.
 */
export interface Pick { id: string; name: string }

export const BODIES: Pick[] = [{ id: 'm', name: 'Masculine' }, { id: 'f', name: 'Feminine' }]
/** Skin tones; the age slider picks the younger, middle or older scan of each. */
export const TONES: Pick[] = [
  { id: 'fair', name: 'Fair' }, { id: 'light', name: 'Light' }, { id: 'freckled', name: 'Freckled' }, { id: 'ginger', name: 'Rosy' },
  { id: 'tan', name: 'Tanned' }, { id: 'asian', name: 'Warm beige' }, { id: 'dark', name: 'Deep brown' },
]
export const EYE_COLORS: Pick[] = [
  { id: 'brown', name: 'Brown' }, { id: 'hazel', name: 'Hazel' }, { id: 'green', name: 'Green' }, { id: 'teal', name: 'Blue-green' },
  { id: 'blue', name: 'Blue' }, { id: 'deep', name: 'Deep blue' }, { id: 'ice', name: 'Pale blue' }, { id: 'grey', name: 'Grey' },
]
export const HUES: Pick[] = [
  { id: 'black', name: 'Black' }, { id: 'espresso', name: 'Espresso' }, { id: 'brown', name: 'Brown' }, { id: 'chestnut', name: 'Chestnut' },
  { id: 'auburn', name: 'Auburn' }, { id: 'ginger', name: 'Ginger' }, { id: 'sandy', name: 'Sandy' }, { id: 'blond', name: 'Blond' },
  { id: 'ash', name: 'Ash' }, { id: 'grey', name: 'Grey' }, { id: 'white', name: 'White' },
]
export const CUTS: Pick[] = [
  { id: 'buzz', name: 'Buzz cut' }, { id: 'short-1', name: 'Side part' }, { id: 'short-2', name: 'Tousled' }, { id: 'short-3', name: 'Neat crop' },
  { id: 'short-4', name: 'Swept back' }, { id: 'messy', name: 'Messy' }, { id: 'shaggy', name: 'Shaggy' }, { id: 'afro-1', name: 'Afro' },
  { id: 'bob-1', name: 'Bob' }, { id: 'bob-2', name: 'Long bob' }, { id: 'blunt', name: 'Blunt bob' }, { id: 'blunt-bangs', name: 'Blunt bob with bangs' },
  { id: 'curled', name: 'Curled-under bob' }, { id: 'inverted', name: 'Inverted bob' }, { id: 'bangs', name: 'Straight with bangs' },
  { id: 'waves', name: 'Waves' }, { id: 'ponytail-1', name: 'Ponytail' }, { id: 'braid-1', name: 'Braid' }, { id: 'long-1', name: 'Long' },
]
export const BROWS: Pick[] = Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), name: `Style ${i + 1}` }))
export const WHISKERS: Pick[] = [
  { id: 'none', name: 'Clean-shaven' }, { id: 'stubble', name: 'Stubble' }, { id: 'moustache', name: 'Moustache' }, { id: 'goatee', name: 'Goatee' },
  { id: 'short', name: 'Short beard' }, { id: 'full', name: 'Full beard' }, { id: 'long', name: 'Long beard' },
]
export const GLASSES: Pick[] = [{ id: 'none', name: 'None' }, { id: 'frames', name: 'Thick frames' }, { id: 'slim', name: 'Slim frames' }, { id: 'wire', name: 'Wire frames' }]

const PICKS = { body: BODIES, tone: TONES, eyes: EYE_COLORS, hue: HUES, cut: CUTS, brows: BROWS, whiskers: WHISKERS, glasses: GLASSES } as const
export type PersonPick = keyof typeof PICKS
export const PERSON_PICKS = Object.keys(PICKS) as PersonPick[]

type Pull = readonly (readonly [shape: string, amount: number])[]
export interface Slider { name: string; low: string; high: string; group: 'Head' | 'Eyes' | 'Nose' | 'Mouth and jaw' | 'Build'; less: Pull; more: Pull }
const pair = (shape: string, k = 1): { less: Pull; more: Pull } => ({ less: [[`${shape}-`, k]], more: [[`${shape}+`, k]] })

export const SLIDERS = {
  age: { name: 'Age', low: 'Younger', high: 'Older', group: 'Build', less: [], more: [['old', 0.8]] },
  height: { name: 'Height', low: 'Shorter', high: 'Taller', group: 'Build', less: [['short', 0.3]], more: [['tall', 0.3]] },
  weight: { name: 'Weight', low: 'Lean', high: 'Heavy', group: 'Build', less: [['thin', 0.75]], more: [['heavy', 0.85]] },
  muscle: { name: 'Muscle', low: 'Slight', high: 'Strong', group: 'Build', less: [['slight', 0.8]], more: [['strong', 0.75]] },
  shoulders: { name: 'Shoulders', low: 'Narrow', high: 'Broad', group: 'Build', ...pair('shoulders', 0.45) },
  belly: { name: 'Belly', low: 'Flat', high: 'Round', group: 'Build', less: [['belly-', 0.6]], more: [['belly+', 0.32]] },
  hips: { name: 'Hips', low: 'Narrow', high: 'Wide', group: 'Build', ...pair('hips', 0.35) },
  legs: { name: 'Legs', low: 'Shorter', high: 'Longer', group: 'Build', ...pair('leg-length', 0.3) },
  neck: { name: 'Neck', low: 'Slim', high: 'Thick', group: 'Build', ...pair('neck', 0.4) },
  headWidth: { name: 'Face width', low: 'Narrow', high: 'Wide', group: 'Head', ...pair('head-width', 0.5) },
  headLength: { name: 'Face length', low: 'Short', high: 'Long', group: 'Head', ...pair('head-length', 0.45) },
  fullness: { name: 'Fullness', low: 'Gaunt', high: 'Full', group: 'Head', less: [['head-fat-', 0.6], ['cheek-hollow-', 0.5]], more: [['head-fat+', 0.7]] },
  cheekbones: { name: 'Cheekbones', low: 'Soft', high: 'High', group: 'Head', ...pair('cheekbones', 0.9) },
  brow: { name: 'Brow', low: 'Smooth', high: 'Heavy', group: 'Head', less: [['brow-', 0.8]], more: [['brow+', 0.7], ['brow-ridge+', 0.7]] },
  forehead: { name: 'Forehead', low: 'Low', high: 'High', group: 'Head', ...pair('forehead', 0.7) },
  ears: { name: 'Ears', low: 'Small', high: 'Large', group: 'Head', less: [['ears-', 0.7], ['ears-out-', 0.5]], more: [['ears+', 0.7], ['ears-out+', 0.5]] },
  eyeSize: { name: 'Eye size', low: 'Small', high: 'Large', group: 'Eyes', ...pair('eye-size', 0.6) },
  eyeOpen: { name: 'Eyelids', low: 'Narrow', high: 'Wide', group: 'Eyes', ...pair('eye-open', 0.55) },
  eyeSpace: { name: 'Eye spacing', low: 'Close', high: 'Apart', group: 'Eyes', ...pair('eye-space', 0.6) },
  eyeTilt: { name: 'Eye tilt', low: 'Down', high: 'Up', group: 'Eyes', ...pair('eye-tilt', 0.7) },
  eyeDepth: { name: 'Eye depth', low: 'Shallow', high: 'Deep-set', group: 'Eyes', ...pair('eye-deep', 0.55) },
  noseSize: { name: 'Nose size', low: 'Small', high: 'Large', group: 'Nose', ...pair('nose-size', 0.8) },
  noseWidth: { name: 'Nose width', low: 'Narrow', high: 'Wide', group: 'Nose', ...pair('nose-width', 0.75) },
  noseLength: { name: 'Nose length', low: 'Short', high: 'Long', group: 'Nose', ...pair('nose-length', 0.55) },
  noseBridge: { name: 'Nose bridge', low: 'Dipped', high: 'Humped', group: 'Nose', ...pair('nose-hump', 0.7) },
  noseTip: { name: 'Nose tip', low: 'Down', high: 'Up', group: 'Nose', ...pair('nose-tip', 0.6) },
  jaw: { name: 'Jaw', low: 'Narrow', high: 'Wide', group: 'Mouth and jaw', less: [['jaw-', 0.7], ['jaw-width-', 0.5]], more: [['jaw+', 0.8], ['jaw-width+', 0.5]] },
  chin: { name: 'Chin length', low: 'Short', high: 'Long', group: 'Mouth and jaw', ...pair('chin', 0.65) },
  chinOut: { name: 'Chin', low: 'Receding', high: 'Strong', group: 'Mouth and jaw', ...pair('chin-out', 0.7) },
  mouth: { name: 'Mouth', low: 'Narrow', high: 'Wide', group: 'Mouth and jaw', ...pair('mouth-width', 0.6) },
  lips: { name: 'Lips', low: 'Thin', high: 'Full', group: 'Mouth and jaw', less: [['upper-lip-', 0.7], ['lower-lip-', 0.7]], more: [['upper-lip+', 0.7], ['lower-lip+', 0.7]] },
  smile: { name: 'Expression', low: 'Stern', high: 'Warm', group: 'Mouth and jaw', less: [['mouth-corners-', 0.45]], more: [['mouth-corners+', 0.5], ['laugh-lines+', 0.4]] },
} satisfies Record<string, Slider>
export type PersonSlider = keyof typeof SLIDERS
export const PERSON_SLIDERS = Object.keys(SLIDERS) as PersonSlider[]
export const sliderOf = (key: PersonSlider): Slider => SLIDERS[key]
export const picksOf = (key: PersonPick): Pick[] => PICKS[key]

export type PersonLook = Record<PersonPick, string> & Record<PersonSlider, number>

const rest = Object.fromEntries(PERSON_SLIDERS.map((key) => [key, 0])) as Record<PersonSlider, number>
export const DEFAULT_PERSON: PersonLook = { body: 'm', tone: 'fair', eyes: 'brown', hue: 'brown', cut: 'short-1', brows: '1', whiskers: 'stubble', glasses: 'none', ...rest }

const step = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(-1, Math.min(1, v)) * 10) / 10 + 0 : 0)

export function normalizePerson(raw: unknown): PersonLook {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = { ...DEFAULT_PERSON }
  for (const key of PERSON_PICKS) if (PICKS[key].some((o) => o.id === r[key])) out[key] = r[key] as string
  for (const key of PERSON_SLIDERS) out[key] = step(r[key])
  return out
}

export const samePerson = (a: PersonLook, b: PersonLook): boolean => PERSON_PICKS.every((k) => a[k] === b[k]) && PERSON_SLIDERS.every((k) => a[k] === b[k])

/** For the wire: each pick's place in its list, then each slider as a letter, `a` for -1 to `u` for 1. */
export function packPerson(p: PersonLook): string {
  const picks = PERSON_PICKS.map((key) => Math.max(0, PICKS[key].findIndex((o) => o.id === p[key])).toString(36)).join('')
  return picks + PERSON_SLIDERS.map((key) => String.fromCharCode(97 + Math.round((p[key] + 1) * 10))).join('')
}

export function unpackPerson(packed: string): PersonLook {
  const raw: Record<string, unknown> = {}
  PERSON_PICKS.forEach((key, i) => { raw[key] = PICKS[key][parseInt(packed[i] ?? '', 36)]?.id })
  PERSON_SLIDERS.forEach((key, i) => { raw[key] = (packed.charCodeAt(PERSON_PICKS.length + i) - 97) / 10 - 1 })
  return normalizePerson(raw)
}

/** The shape targets a look adds up to. */
export function shapeWeights(p: PersonLook): [string, number][] {
  const out: [string, number][] = []
  if (p.tone === 'asian') out.push(['asian', 0.9])
  if (p.tone === 'dark') out.push(['african', 0.9])
  for (const key of PERSON_SLIDERS) {
    const v = p[key]
    if (v) for (const [shape, k] of v > 0 ? sliderOf(key).more : sliderOf(key).less) out.push([shape, Math.abs(v) * k])
  }
  return out
}

/** Which scan a person's skin comes from: only some tones were scanned at every age. */
export function skinOf(p: PersonLook): string {
  const aged = p.tone === 'asian' || p.tone === 'dark' ? p.tone : 'fair'
  if (p.age > 0.65) return `${p.body}-${aged}-old`
  if (p.age > 0.25) return `${p.body}-${aged}-mid`
  return `${p.body}-${p.tone}`
}

interface OldLook { face: string; hair: string; beard: string; style: string; jaw: number; chin: number; nose: number; brow: number; cheeks: number; height: number; build: number; shoulders: number }
const OLD_FACE: Record<string, Partial<PersonLook>> = {
  base: { age: 0.3, brow: 0.2 }, soft: { fullness: 0.3, smile: 0.4 }, brow: { brow: 0.8, jaw: 0.3 }, stern: { smile: -0.6, cheekbones: 0.5, age: 0.3 }, young: { age: -0.2, tone: 'light', eyes: 'hazel' },
  blond: { jaw: 0.7, headWidth: 0.3, eyes: 'blue', tone: 'light' }, ginger: { tone: 'freckled', eyes: 'green' }, sandy: { eyeSize: 0.4, eyes: 'ice' }, elder: { age: 1, noseSize: 0.4, eyes: 'grey' }, silver: { age: 0.7, brow: 0.4, eyes: 'grey' },
}
const OLD_HAIR: Record<string, string> = { base: 'espresso', young: 'black', sandy: 'sandy', blond: 'blond', ginger: 'ginger', silver: 'grey', elder: 'white' }
const OLD_STYLE: Record<string, string> = { painted: 'short-1', crop: 'buzz', quiff: 'short-4', spiky: 'messy', curly: 'short-2', afro: 'afro-1', mohawk: 'shaggy', bun: 'short-4', ponytail: 'ponytail-1', long: 'long-1' }
const OLD_BEARD: Record<string, string> = { base: 'short', young: 'none', blond: 'stubble', auburn: 'full', black: 'full', ginger: 'full', salt: 'short', sandy: 'short', elder: 'goatee', silver: 'long' }

/** The nearest person to a look made with the painted heads. */
export function personFrom(old: OldLook): PersonLook {
  return normalizePerson({
    ...OLD_FACE[old.face], hue: OLD_HAIR[old.hair], cut: OLD_STYLE[old.style], whiskers: OLD_BEARD[old.beard],
    ...(old.jaw ? { jaw: old.jaw } : {}), ...(old.brow ? { brow: old.brow } : {}), ...(old.nose ? { noseSize: old.nose } : {}), chin: old.chin, ...(old.cheeks ? { fullness: old.cheeks } : {}),
    height: old.height, weight: old.build, shoulders: old.shoulders,
  })
}
