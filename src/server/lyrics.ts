import { z } from 'zod'
import type { SongSettings } from '../lib/studio-types'
import type { Env } from './env'
import type { StudioSchema } from './studio-ai'
import { askStudio } from './studio-ai'
import type { RuleAllowances } from './lyric-rules'

export { songwriterInstruction } from './lyric-rules'

export type SongRecord = { title: string; content: string }

export function repeatsSong(lyrics: string, title: string, previous: SongRecord | undefined) {
  if (!previous) return false
  if (title.toLowerCase().trim() === previous.title.toLowerCase().trim()) return true
  const normalize = (line: string) => line.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
  const previousLines = new Set(previous.content.split('\n').filter((line) => !line.trim().startsWith('[')).map(normalize).filter((line) => line.split(' ').length >= 5))
  return lyrics.split('\n').filter((line) => !line.trim().startsWith('[')).map(normalize).some((line) => previousLines.has(line))
}

const stopWords = new Set('a an and are as at be but by for from had has have he her his i if in into is it its me my no not of on or our she so that the their them then there they this to up was we were what when where which who will with you your'.split(' '))
const imageryPatterns = [/\bembers?\b/i, /\bwhisper(s|ed|ing)?\b/i, /\bshatter(ed|s)?\b/i, /\bablaze\b/i, /\byearn(ing|s)?\b/i, /\bvelvet\b/i, /\bmoonlit\b/i, /\bstarlit\b/i, /\bcosmic\b/i, /\bignite[sd]?\b/i, /\bunravel(s|ed|ing)?\b/i, /\bcrimson\b/i, /\bazure\b/i, /\bgilded\b/i, /\bsilhouettes?\b/i, /\baflame\b/i, /\bwings of\b/i, /\bchains of\b/i, /\briver of\b/i, /\bshards? of\b/i]
const stockPhrasePatterns = [/\bneon\b/i, /\btapestr(y|ies)\b/i, /\bsymphon(y|ies)\b/i, /\bthee\b/i, /\bthou\b/i, /\bthy\b/i, /\bo['’]er\b/i, /\bne['’]er\b/i, /\b['’]?twas\b/i, /\babyss\b/i, /\bethereal\b/i, /\bcelestial\b/i, /\bserenade\b/i, /\bkaleidoscope\b/i, /\blabyrinth\b/i, /\bphoenix\b/i, /\bsilver lining\b/i, /\bheart of gold\b/i, /\bbroken wings?\b/i, /\bstars? align/i, /\bdanc(e|ing) in the rain\b/i, /\bsoul (is )?on fire\b/i, /\bfire in my soul\b/i, /\bheart on my sleeve\b/i, /\bchasing (my |the )?dreams?\b/i, /\bagainst all odds\b/i, /\btears (fall )?like rain\b/i, /\bshadows? danc/i, /\bendless night\b/i, /\bsea of\b/i, /\bocean of\b/i, /\btides? of\b/i, /\bin the dead of night\b/i, /\bburning bright\b/i, /\becho(es)? of\b/i, /\bcanvas of\b/i, /\bpaint(ed|ing)? the sky\b/i, /\bhearts? collide\b/i, /\bset the world on fire\b/i, /\bstardust\b/i, /\breverie\b/i, /\bsolace\b/i, /\bundying\b/i, /\bamidst\b/i, /['’]neath\b/i, /\bsymphony of\b/i, /\bmelod(y|ies) of (my|the|your) (heart|soul)\b/i, /\bheart(beat)? of the (city|night)\b/i, /\bsoul('s| is) (a |an )?\w+ (of|in)\b/i]

export function normalizeLine(line: string) {
  return line.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

export function sungLines(lyrics: string) {
  return lyrics.split('\n').filter((line) => line.trim() && !line.trim().startsWith('[')).map(normalizeLine)
}

export function echoedIdeas(lyrics: string, ideas: string[], existingSong = '', allowedPhrases: string[] = []) {
  const allowed = allowedPhrases.map(normalizeLine).filter(Boolean)
  const sung = ` ${sungLines(lyrics).join(' | ')} `
  const existing = ` ${sungLines(existingSong).join(' | ')} `
  const echoes = new Set<string>()
  for (const idea of ideas) {
    const words = normalizeLine(idea).split(' ').filter(Boolean)
    for (let size = 4; size <= 5; size += 1) {
      for (let start = 0; start + size <= words.length; start += 1) {
        const phrase = words.slice(start, start + size)
        if (size === 4 && phrase.filter((word) => !stopWords.has(word)).length < 3) continue
        const text = phrase.join(' ')
        if (allowed.some(phrase => ` ${phrase} `.includes(` ${text} `) || ` ${text} `.includes(` ${phrase} `))) continue
        if (sung.includes(` ${text} `) && !existing.includes(` ${text} `)) echoes.add(text)
      }
    }
  }
  return [...echoes]
}

export function clichesIn(lyrics: string, allowances?: Pick<RuleAllowances, 'imagery' | 'words'>) {
  const sung = sungLines(lyrics).join('\n')
  const patterns = allowances?.imagery ? stockPhrasePatterns : [...imageryPatterns, ...stockPhrasePatterns]
  const allowedWords = (allowances?.words ?? []).map(normalizeLine).filter(Boolean)
  return patterns.map((pattern) => sung.match(pattern)?.[0]).filter((match): match is string => Boolean(match))
    .filter((match) => !allowedWords.some((word) => normalizeLine(match).includes(word) || word.includes(normalizeLine(match))))
}

export function keptLineShare(lyrics: string, previousSong: string) {
  const before = sungLines(previousSong)
  if (!before.length) return 1
  const after = new Set(sungLines(lyrics))
  return before.filter((line) => after.has(line)).length / before.length
}

export type SongDraft = { title: string; lyrics: string }
export type SongReply = { declined: true; reason: string } | { declined: false; song: SongDraft | null }

export const songSchema: StudioSchema = {
  name: 'submit_song',
  schema: {
    type: 'object',
    properties: {
      declined: { type: 'boolean', description: 'true only when the request is for code or anything other than song lyrics' },
      reason: { type: 'string', description: 'one plain sentence when declined, otherwise empty' },
      title: { type: 'string' },
      lyrics: { type: 'string' },
    },
    required: ['declined', 'title', 'lyrics'],
  },
}

export function readSong(data: unknown): SongReply {
  const input = data as { declined?: boolean; reason?: string; title?: string; lyrics?: string } | null
  if (input?.declined) return { declined: true, reason: (input.reason || '').trim().slice(0, 300) }
  try {
    return { declined: false, song: z.object({ title: z.string().trim().min(1).max(180), lyrics: z.string().min(20).max(20000) }).parse(input) }
  } catch { return { declined: false, song: null } }
}

export async function researchStyle(env: Env, settings: SongSettings) {
  const targets = [settings.artist ? `the artist "${settings.artist}"` : '', settings.customGenre ? `the music genre "${settings.customGenre}"` : ''].filter(Boolean).join(' and ')
  const request = `Research the songwriting style of ${targets}. Write compact notes for a lyricist covering: typical subject matter and attitude, everyday vocabulary and slang, how explicit the language usually is, rhyme habits (end, internal, multisyllabic), flow and cadence, line length, song structure, hooks and ad-libs, and what makes it sound authentic rather than generic. Describe techniques only. Never quote or paraphrase actual lyrics. Under 280 words, plain text, no code.`
  const system = 'You are a music researcher who writes short factual notes for a songwriter. Plain text only. Never include lyrics, code or markup.'
  const ask = async (withSearch: boolean) => (await askStudio(env, { system, messages: [{ role: 'user', content: request }], maxTokens: 4000, webSearch: withSearch })).text
  try { return (await ask(true)).slice(0, 3000) || (await ask(false)).slice(0, 3000) } catch {
    try { return (await ask(false)).slice(0, 3000) } catch { return '' }
  }
}

export function validSong(lyrics: string) {
  const lines = lyrics.trim().split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines[0]?.toLowerCase() !== '[intro]') return false
  let section = 'intro'
  let sections = 0
  let introCues = 0
  for (const line of lines) {
    if (line.startsWith('[')) {
      if (!/^\[[^\[\]]+\]$/.test(line)) return false
      const label = line.slice(1, -1).toLowerCase()
      if (/^(intro|verse(?: \d+)?|pre-chorus(?: \d+)?|chorus(?: \d+)?|pre-hook(?: \d+)?|hook(?: \d+)?|post-hook|bridge|outro|final chorus|final hook|post-chorus|interlude|instrumental|breakdown)$/.test(label)) {
        section = label
        sections += 1
      } else if (section === 'intro') introCues += 1
    } else if (section === 'intro' || /[\[\]]/.test(line)) return false
  }
  return sections >= 3 && introCues >= 1 && lines.some((line) => !line.startsWith('['))
}
