import { z } from 'zod'
import { lookSchema, plainLook } from './look.js'

/** Every video opens with this many seconds of hook before the flash into the map (HOOK in public/map-tracer/studio.js). */
export const hookSeconds = 5
export const videoSeconds = { min: 60, max: 180 } as const
export const themes = { kwik: 'Kwik Trip Red', culvers: "Culver's Blue", golf: 'Fairway Green', cyan: 'Cyber Cyan', gold: 'Wisconsin Gold', magenta: 'Neon Magenta' } as const
export const hookStyles = { box: 'White box', dark: 'Black box', red: 'Red box', accent: 'Theme color box', outline: 'Outlined words' } as const
export const beatMoods = { hype: 'Hype', bounce: 'Bounce', tension: 'Tension', chill: 'Chill' } as const
export const soundKinds = { beat: 'Built-in beat + pops', effects: 'Pops and impact only', track: 'My own MP3', none: 'Silent' } as const
export const stopLimits = [0, 1000, 500, 250, 100, 50, 25] as const
export const widths = { 1080: '1080 × 1920', 1440: '1440 × 2560', 2160: '2160 × 3840 (4K)' } as const

const keys = <T extends Record<string, string>>(value: T) => Object.keys(value) as [Extract<keyof T, string>, ...Extract<keyof T, string>[]]
const unit = z.number().min(0).max(1)

export const songSchema = z.object({ title: z.string().trim().min(1).max(120), artist: z.string().trim().max(120) }).strict()

export const projectSchema = z.object({
  search: z.string().trim().min(3).max(120),
  title: z.string().trim().min(1).max(70),
  preset: z.string().regex(/^[a-z0-9-]{2,40}$/).nullable(),
  theme: z.enum(keys(themes)),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable(),
  maxStops: z.union(stopLimits.map(value => z.literal(value)) as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]),
  /** `rule` follows the engine (Wisconsin opens in Marquette County), `auto` is the shortest route, anything else is a county name. */
  startCounty: z.string().trim().min(1).max(60),
  seconds: z.number().int().min(videoSeconds.min).max(videoSeconds.max),
  cta: z.string().trim().max(40),
  labels: z.enum(['some', 'all', 'off']),
  hook: z.object({ text: z.string().trim().min(1).max(160), style: z.enum(keys(hookStyles)), position: z.enum(['middle', 'top']), preview: z.boolean() }).strict(),
  fps: z.union([z.literal(30), z.literal(60)]),
  width: z.union([z.literal(1080), z.literal(1440), z.literal(2160)]),
  mbps: z.number().int().min(12).max(80),
  sound: z.object({ kind: z.enum(keys(soundKinds)), mood: z.enum(keys(beatMoods)), musicVolume: unit, effectsVolume: unit, trackId: z.string().uuid().nullable(), trackStart: z.number().min(0).max(3600) }).strict(),
  look: lookSchema.default(plainLook),
  song: songSchema.nullable(),
  caption: z.string().trim().max(1500),
  hashtags: z.array(z.string().regex(/^[\p{L}\p{N}_]{2,40}$/u)).max(10),
}).strict()

export type Project = z.infer<typeof projectSchema>
export type Song = z.infer<typeof songSchema>
export type MapRoute = { rows: unknown[]; sol: { order: number[]; spacing: number[]; geo: string; si: number[]; km: number; gaps: number }; total: number }

export const defaultProject: Project = {
  search: 'Kwik Trip in Wisconsin', title: 'Every Kwik Trip in Wisconsin', preset: null, theme: 'kwik', accent: null, maxStops: 0, startCounty: 'rule', seconds: 75,
  cta: 'FOLLOW FOR MORE!', labels: 'some', hook: { text: 'Tag the friend who has cried in at least 3 of these 😭', style: 'box', position: 'middle', preview: true },
  fps: 60, width: 1080, mbps: 24, sound: { kind: 'beat', mood: 'hype', musicVolume: 0.7, effectsVolume: 0.8, trackId: null, trackStart: 0 },
  look: plainLook, song: null, caption: '', hashtags: [],
}

/** Bits per second that keep sharp lines clean at each size. TikTok re-compresses every upload, so a clean, heavy master is what survives. */
export function suggestedMbps(width: Project['width'], fps: Project['fps']) {
  return ({ 1080: 24, 1440: 40, 2160: 70 })[width] * (fps === 30 ? 0.7 : 1) | 0
}

export function cleanHashtags(text: string) {
  return [...new Set(text.split(/[\s,#]+/).map(tag => tag.replace(/[^\p{L}\p{N}_]/gu, '').toLowerCase()).filter(tag => tag.length >= 2 && tag.length <= 40))].slice(0, 10)
}

export function postText(caption: string, hashtags: string[]) {
  return [caption.trim(), hashtags.map(tag => `#${tag}`).join(' ')].filter(Boolean).join(' ')
}
