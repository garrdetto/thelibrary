import { z } from 'zod'
import type { JsonModel } from './model.js'

export const summarySchema = z.object({ sentences: z.array(z.object({ text: z.string().min(1).max(220), sourceIds: z.array(z.string()).min(1).max(6) })).max(4) })

export type EvidenceLine = { sourceId: string; field: string; value: string }

const SYSTEM = `Write a short "known for" line about a person for a family tree card: two or three plain sentences.
Use only the evidence lines given; each sentence must list the sourceIds it relies on. No guesses, no flattery, no street addresses, no contact details.
Return JSON only.`

/**
 * Two to three sentences from the person's own evidence. Any sentence citing a source that isn't in that evidence is
 * dropped, so nothing unsupported reaches the card. Returns null with nothing to say.
 */
export async function summarize(model: JsonModel, name: string, evidence: EvidenceLine[]) {
  if (!evidence.length) return null
  const allowed = new Set(evidence.map(line => line.sourceId))
  const prompt = `PERSON: ${name}\nEVIDENCE:\n${evidence.slice(0, 60).map(line => `[${line.sourceId}] ${line.field}: ${line.value}`).join('\n')}`
  const parsed = summarySchema.safeParse(await model(SYSTEM, prompt, z.toJSONSchema(summarySchema) as Record<string, unknown>))
  if (!parsed.success) return null
  const kept = parsed.data.sentences.filter(sentence => sentence.sourceIds.every(id => allowed.has(id))).slice(0, 3).map(sentence => sentence.text.trim().replace(/\s+/g, ' '))
  const text = kept.join(' ').slice(0, 400)
  return text || null
}
