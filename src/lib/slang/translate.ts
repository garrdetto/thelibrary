import { findStyle, type SlangStyle } from './styles'

export const STRENGTH_MIN = 1
export const STRENGTH_MAX = 5

type Compiled = { pattern: RegExp; table: Map<string, readonly string[]> }

const compiledCache = new Map<string, Compiled | null>()

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tierFor(strength: number): 1 | 2 | 3 {
  if (strength >= 5) return 3
  if (strength >= 3) return 2
  return 1
}

function compile(style: SlangStyle, tier: number): Compiled | null {
  const key = `${style.id}:${tier}`
  if (compiledCache.has(key)) return compiledCache.get(key) ?? null
  const table = new Map<string, readonly string[]>()
  for (const [from, to, ruleTier = 1] of style.rules) {
    if (ruleTier > tier) continue
    table.set(from.toLowerCase().replace(/’/g, "'"), to.split('|'))
  }
  const keys = [...table.keys()].sort((a, b) => b.length - a.length).map(key => escapeRegExp(key).replace(/'/g, "['’]"))
  const compiled = keys.length ? { pattern: new RegExp(`(?<![\\p{L}\\p{N}'’])(${keys.join('|')})(?![\\p{L}\\p{N}'’])`, 'giu'), table } : null
  compiledCache.set(key, compiled)
  return compiled
}

export function hashText(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(items: readonly T[], next: () => number): T {
  return items[Math.floor(next() * items.length) % items.length]
}

function matchCase(source: string, replacement: string) {
  const letters = source.replace(/[^\p{L}]/gu, '')
  if (/^i(?:[^\p{L}]|$)/iu.test(source)) return replacement
  if (letters.length > 1 && letters === letters.toUpperCase()) return replacement.toUpperCase()
  if (source[0] && source[0] !== source[0].toLowerCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1)
  return replacement
}

const replaceChance = [0, 0.55, 0.7, 0.85, 0.95, 1]
const extraChance = [0, 0.08, 0.2, 0.38, 0.6, 0.9]

const SENTENCE = /[^.!?\n]+(?:[.!?]+|(?=\n)|$)|\n+/g

function startsWithPronounI(text: string) {
  return /^I(?:[^\p{L}]|$)/u.test(text)
}

function lowerFirst(text: string) {
  if (startsWithPronounI(text)) return text
  return text.charAt(0).toLowerCase() + text.slice(1)
}

function upperFirst(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function translateSentence(raw: string, style: SlangStyle, strength: number, shuffle: number) {
  if (!raw.trim() || /^\n+$/.test(raw)) return raw
  const leading = raw.match(/^\s*/)?.[0] ?? ''
  const trailing = raw.match(/\s*$/)?.[0] ?? ''
  let body = raw.slice(leading.length, raw.length - trailing.length)
  const next = random(hashText(`${style.id}|${strength}|${shuffle}|${body.toLowerCase()}`))
  const compiled = compile(style, tierFor(strength))
  const capital = /^\p{Lu}/u.test(body)
  if (compiled) {
    body = body.replace(compiled.pattern, (match: string) => {
      if (next() > replaceChance[strength]) return match
      const options = compiled.table.get(match.toLowerCase().replace(/’/g, "'"))
      return options ? matchCase(match, pick(options, next)) : match
    })
  }
  if (capital) body = upperFirst(body)
  let end = body.match(/[.!?]+$/)?.[0] ?? ''
  let core = end ? body.slice(0, -end.length) : body
  if (!core.trim()) return raw
  const chance = extraChance[strength]
  if (style.tails?.length && next() < chance) {
    const tail = pick(style.tails, next)
    core += tail
    if (/[.!?]$/.test(tail)) end = ''
  }
  let opener = ''
  if (style.openers?.length && next() < chance * 0.8) {
    opener = pick(style.openers, next)
    core = /[,:]$/.test(opener) ? lowerFirst(core) : upperFirst(core)
  }
  let closer = ''
  if (style.closers?.length && strength >= 3 && next() < chance * 0.6) closer = pick(style.closers, next)
  let sentence = `${opener ? `${opener} ` : ''}${core}${end}`
  if (closer) sentence += `${/[.!?…]$/.test(sentence) ? '' : '.'} ${closer}`
  return `${leading}${finish(sentence, style, strength, next)}${trailing}`
}

function finish(sentence: string, style: SlangStyle, strength: number, next: () => number) {
  switch (style.finish) {
    case 'upper':
      return strength >= 3 ? sentence.toUpperCase() : sentence
    case 'drop-period': {
      let text = strength >= 4 ? sentence.replace(/\.+$/, '') : sentence
      if (strength >= 5) text = text.toLowerCase()
      return text
    }
    case 'caveman': {
      if (strength < 3) return sentence
      const trimmed = sentence.replace(/(?<![\p{L}'])(the|a|an|is|are|am|was|were|to)(?![\p{L}'])\s*/giu, '').replace(/\s{2,}/g, ' ')
      return upperFirst(trimmed.trim()) || sentence
    }
    case 'emoji': {
      if (strength < 3) return sentence
      const sparkle = ['✨', '😂', '🔥', '💯', '🙌', '😎', '🥳']
      return strength >= 5 ? `${sentence} ${pick(sparkle, next)}${pick(sparkle, next)}` : sentence
    }
    default:
      return sentence
  }
}

export type TranslateOptions = { style: string; strength: number; shuffle?: number }

export function clampStrength(value: number) {
  if (!Number.isFinite(value)) return 3
  return Math.min(STRENGTH_MAX, Math.max(STRENGTH_MIN, Math.round(value)))
}

export function translateSlang(text: string, options: TranslateOptions): string {
  const style = findStyle(options.style)
  const strength = clampStrength(options.strength)
  const shuffle = options.shuffle ?? 0
  const normalized = text.replace(/\r\n?/g, '\n')
  return normalized.replace(SENTENCE, part => translateSentence(part, style, strength, shuffle))
}
