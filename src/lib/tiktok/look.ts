import { z } from 'zod'

export const lineModes = { single: 'One color', gradient: 'Two-color blend', rainbow: 'Moving rainbow', cycle: 'Color shifts over time' } as const
export const mapMotions = { none: 'Steady', sway: 'Slow sway', beat: 'Pulse on the beat', shake: 'Handheld shake' } as const
export const particleKinds = { none: 'Nothing', snow: 'Snow', rain: 'Rain', embers: 'Embers', stars: 'Twinkling stars', bubbles: 'Bubbles', confetti: 'Confetti', emoji: 'An emoji' } as const
export const finishes = { none: 'Nothing extra', confetti: 'Confetti burst', fireworks: 'Fireworks' } as const
export const hookMoves = { pop: 'Pop in', slam: 'Slam in', type: 'Type out', bounce: 'Drop and bounce', slide: 'Slide in', shake: 'Shake', wave: 'Wavy letters', glitch: 'Glitch', fade: 'Fade in' } as const
export const transitions = { flash: 'Flash', wipe: 'Wipe', iris: 'Closing circle', glitch: 'Glitch' } as const

export const colourNames = { background: 'Background', land: 'State', border: 'State border', counties: 'County lines', stops: 'Stops not visited yet', text: 'Title and numbers', label: 'Name labels', labelText: 'Name label text' } as const

const keys = <T extends Record<string, string>>(value: T) => Object.keys(value) as [Extract<keyof T, string>, ...Extract<keyof T, string>[]]
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const share = z.number().min(0).max(1)
const symbol = z.string().trim().max(16).refine(text => !text || /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text))

export const coloursSchema = z.object({ background: hex, land: hex, border: hex, counties: hex, stops: hex, text: hex, label: hex, labelText: hex, panel: hex.nullable() }).strict()
export type Colours = z.infer<typeof coloursSchema>

export const lookSchema = z.object({
  /** Null follows the colour theme. `panel` is a solid bar behind the title and the bottom line. */
  colours: coloursSchema.nullable(),
  lineMode: z.enum(keys(lineModes)), line2: hex.nullable(), lineWidth: z.number().min(0.5).max(2.5), glow: z.number().min(0).max(2), neon: z.boolean(),
  /** An emoji that rides at the front of the line, or an empty string. */
  rider: symbol,
  motion: z.enum(keys(mapMotions)),
  particles: z.enum(keys(particleKinds)), particleColour: hex.nullable(), particleEmoji: symbol, particleAmount: share,
  finish: z.enum(keys(finishes)),
  hookMove: z.enum(keys(hookMoves)), hookBox: hex.nullable(), hookText: hex.nullable(),
  transition: z.enum(keys(transitions)), transitionColour: hex,
  grain: share, scanlines: share, vignette: share,
}).strict()
export type Look = z.infer<typeof lookSchema>

export const plainLook: Look = {
  colours: null, lineMode: 'single', line2: null, lineWidth: 1, glow: 1, neon: false, rider: '', motion: 'none', particles: 'none', particleColour: null, particleEmoji: '', particleAmount: 0.4,
  finish: 'none', hookMove: 'pop', hookBox: null, hookText: null, transition: 'flash', transitionColour: '#FFFFFF', grain: 0, scanlines: 0, vignette: 0,
}

/** What the AI answers with. Colours it leaves out come back as an empty string. */
const string = { type: 'string' }, number = { type: 'number' }, choice = (values: Record<string, string>) => ({ type: 'string', enum: Object.keys(values) })
const colourList = { type: 'object', additionalProperties: false, required: [...Object.keys(colourNames), 'panel'], properties: Object.fromEntries([...Object.keys(colourNames), 'panel'].map(name => [name, string])) }
const replyFields = {
  line: string, colours: colourList, lineMode: choice(lineModes), line2: string, lineWidth: number, glow: number, neon: { type: 'boolean' }, rider: string, motion: choice(mapMotions),
  particles: choice(particleKinds), particleColour: string, particleEmoji: string, particleAmount: number, finish: choice(finishes), hookMove: choice(hookMoves), hookBox: string, hookText: string,
  transition: choice(transitions), transitionColour: string, grain: number, scanlines: number, vignette: number, summary: string, missing: string,
}
export const lookReplySchema = { name: 'video_look', schema: { type: 'object', additionalProperties: false, required: Object.keys(replyFields), properties: replyFields } }

const channels = (colour: string) => [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16))
function luminance(colour: string) {
  const [red, green, blue] = channels(colour).map(value => { const part = value / 255; return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
export function contrast(one: string, other: string) {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}
/** Moves a colour toward white or black, whichever is quicker, until it stands out from what is behind it. */
export function standOut(colour: string, behind: string[], least: number) {
  const enough = (value: string) => behind.every(back => contrast(value, back) >= least)
  if (enough(colour)) return colour
  for (let step = 1; step <= 20; step++) for (const target of [255, 0]) {
    const moved = `#${channels(colour).map(value => Math.round(value + (target - value) * step / 20).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
    if (enough(moved)) return moved
  }
  return behind.length && luminance(behind[0]) > 0.18 ? '#000000' : '#FFFFFF'
}

const asHex = (value: unknown) => typeof value === 'string' && hex.safeParse(value.trim()).success ? value.trim().toUpperCase() : null

/** Turns the AI's answer into a look that always works: bad values fall back to the current ones and every text stays readable. */
export function lookFromReply(reply: unknown, current: Look, currentLine: string): { look: Look; line: string; summary: string; missing: string } | null {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null
  const answer = reply as Record<string, unknown>
  const pick = <K extends keyof Look>(key: K): Look[K] => {
    const field = lookSchema.shape[key].safeParse(answer[key])
    return field.success ? field.data as Look[K] : current[key]
  }
  const amount = (key: 'lineWidth' | 'glow' | 'particleAmount' | 'grain' | 'scanlines' | 'vignette', least: number, most: number) => typeof answer[key] === 'number' && Number.isFinite(answer[key]) ? Math.min(most, Math.max(least, answer[key])) : current[key]
  const given = (answer.colours && typeof answer.colours === 'object' ? answer.colours : {}) as Record<string, unknown>
  const background = asHex(given.background), land = asHex(given.land)
  let colours = current.colours
  if (background && land) {
    const panel = asHex(given.panel), behindText = [panel ?? background], label = asHex(given.label) ?? background
    colours = {
      background, land, panel, label,
      border: standOut(asHex(given.border) ?? land, [background], 1.6), counties: asHex(given.counties) ?? land, stops: standOut(asHex(given.stops) ?? land, [land], 1.8),
      text: standOut(asHex(given.text) ?? '#FFFFFF', behindText, 4.5), labelText: standOut(asHex(given.labelText) ?? '#FFFFFF', [label], 4.5),
    }
  }
  const lineBehind = colours ? [colours.land] : [], hookBox = asHex(answer.hookBox)
  let lineMode = pick('lineMode')
  const line2 = asHex(answer.line2)
  if (!line2 && (lineMode === 'gradient' || lineMode === 'cycle')) lineMode = 'single'
  let particles = pick('particles')
  const particleEmoji = pick('particleEmoji')
  if (particles === 'emoji' && !particleEmoji) particles = 'none'
  const look: Look = {
    colours, lineMode, line2: line2 && standOut(line2, lineBehind, 2.2), lineWidth: amount('lineWidth', 0.5, 2.5), glow: amount('glow', 0, 2), neon: pick('neon'), rider: pick('rider'), motion: pick('motion'),
    particles, particleColour: asHex(answer.particleColour), particleEmoji, particleAmount: amount('particleAmount', 0, 1), finish: pick('finish'),
    hookMove: pick('hookMove'), hookBox, hookText: hookBox ? standOut(asHex(answer.hookText) ?? '#FFFFFF', [hookBox], 4.5) : null,
    transition: pick('transition'), transitionColour: asHex(answer.transitionColour) ?? current.transitionColour, grain: amount('grain', 0, 1), scanlines: amount('scanlines', 0, 1), vignette: amount('vignette', 0, 1),
  }
  const words = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 300) : ''
  return { look: lookSchema.parse(look), line: standOut(asHex(answer.line) ?? currentLine, lineBehind, 2.2), summary: words(answer.summary), missing: words(answer.missing) }
}
