import { z } from 'zod'
import { foldName, isNameCandidate } from '../../lib/genealogy/phonetics.js'
import { splitName } from '../../lib/genealogy/living.js'
import type { JsonModel } from './model.js'

const span = { spanStart: z.number().int().nonnegative(), spanEnd: z.number().int().nonnegative() }
const field = z.object({ value: z.string().min(1).max(300), ...span })
const relative = z.object({ name: field, relationship: z.string().max(40).optional() })

export const extractionSchema = z.object({
  isNoticeAboutSubject: z.boolean(),
  deceased: z.object({
    given: field.nullish(), middle: field.nullish(), surname: field.nullish(), maidenName: field.nullish(), deathDate: field.nullish(), age: field.nullish(),
    birthPlace: field.nullish(), burialPlace: field.nullish(), occupation: field.nullish(), military: z.array(field).max(5).default([]), organizations: z.array(field).max(8).default([]),
  }).nullish(),
  parents: z.array(relative).max(4).default([]),
  spouses: z.array(relative).max(4).default([]),
  children: z.array(relative).max(20).default([]),
  siblings: z.array(relative).max(20).default([]),
  survivors: z.array(relative).max(30).default([]),
})

export type Extraction = z.infer<typeof extractionSchema>
export type Field = z.infer<typeof field>
export type Relation = 'parent' | 'spouse' | 'child' | 'sibling' | 'survivor'

/** What reaches the store: facts with checked spans for the deceased, and only a name and a relationship for others. */
export type CleanExtraction = {
  deceased: Partial<Record<'given' | 'middle' | 'surname' | 'maidenName' | 'deathDate' | 'age' | 'birthPlace' | 'burialPlace' | 'occupation', Field>> & { military: Field[]; organizations: Field[] }
  relatives: { name: string; given: string | null; middle: string | null; surname: string | null; relation: Relation; label: string | null; span: Field }[]
}

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** A field is kept only when its span lies inside the text and the text there actually says the value. */
export function spanHolds(text: string, item: Field | null | undefined): item is Field {
  if (!item || item.spanEnd <= item.spanStart || item.spanEnd > text.length || item.spanEnd - item.spanStart > 400) return false
  const quoted = squash(text.slice(item.spanStart, item.spanEnd))
  const value = squash(item.value)
  return !!value && (quoted.includes(value) || value.includes(quoted) && quoted.length >= value.length * 0.6)
}

const SYSTEM = `You read OCR text from a historic newspaper page and extract facts about one deceased person named by the user.
Return JSON only. For every value give spanStart and spanEnd: character offsets into the TEXT where that value appears.
Leave out anything you cannot point to in the text. Set isNoticeAboutSubject to false when the text is not about that person.
For relatives (parents, spouses, children, siblings, survivors) give only the name and the relationship words, nothing else.`

/**
 * Asks the model for an obituary's facts, then enforces the rules here rather than trusting it: fields whose spans do
 * not check out are dropped, a notice about someone else yields nothing, and relatives keep only a name and a
 * relationship (rule 3: survivors are usually living).
 */
export async function extractNotice(model: JsonModel, text: string, subject: { given: string | null; surname: string }): Promise<CleanExtraction | null> {
  const prompt = `PERSON: ${[subject.given, subject.surname].filter(Boolean).join(' ')}\n\nTEXT:\n${text}`
  const parsed = extractionSchema.safeParse(await model(SYSTEM, prompt, z.toJSONSchema(extractionSchema) as Record<string, unknown>))
  if (!parsed.success || !parsed.data.isNoticeAboutSubject || !parsed.data.deceased) return null
  const raw = parsed.data.deceased
  const surname = spanHolds(text, raw.surname) ? raw.surname.value : null
  const given = spanHolds(text, raw.given) ? raw.given.value : null
  if (!surname || !isNameCandidate(surname, subject.surname)) return null
  if (subject.given && given && !isNameCandidate(given, subject.given) && foldName(given)[0] !== foldName(subject.given)[0]) return null
  const deceased: CleanExtraction['deceased'] = { military: raw.military.filter(item => spanHolds(text, item)), organizations: raw.organizations.filter(item => spanHolds(text, item)) }
  for (const key of ['given', 'middle', 'surname', 'maidenName', 'deathDate', 'age', 'birthPlace', 'burialPlace', 'occupation'] as const) {
    const item = raw[key]
    if (spanHolds(text, item)) deceased[key] = item
  }
  const relatives: CleanExtraction['relatives'] = []
  const groups: [Relation, z.infer<typeof relative>[]][] = [['parent', parsed.data.parents], ['spouse', parsed.data.spouses], ['child', parsed.data.children], ['sibling', parsed.data.siblings], ['survivor', parsed.data.survivors]]
  const seen = new Set<string>()
  for (const [relation, list] of groups) {
    for (const item of list) {
      if (!spanHolds(text, item.name)) continue
      const name = item.name.value.replace(/^(mr|mrs|miss|ms|dr|rev)\.?\s+/i, '').trim()
      const key = foldName(name)
      if (!key || seen.has(key)) continue
      seen.add(key)
      const parts = splitName(name)
      relatives.push({ name, given: parts.given ?? null, middle: parts.middle ?? null, surname: parts.surname ?? null, relation, label: item.relationship?.slice(0, 40) ?? null, span: item.name })
    }
  }
  return { deceased, relatives }
}
