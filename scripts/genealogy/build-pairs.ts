/**
 * Builds scripts/genealogy/fixtures/pairs.json, the same-person calibration set: about 300 labeled pairs drawn from
 * public WikiTree profiles of people who died long ago. Run by hand (network); tests read the committed file.
 *
 *   npx tsx scripts/genealogy/build-pairs.ts
 *
 * Matches pair a profile with a perturbed "record" of the same person (spelling variants, a year or two off, a
 * nickname or initial, coarser place, fewer parents) the way a newspaper or census record differs from a profile.
 * Non-matches pair two different profiles with the same surname and birth years within 10, the hard case.
 */
import { writeFileSync } from 'node:fs'
import type { PersonRecord } from '../../src/lib/genealogy/score'

const API = 'https://api.wikitree.com/api.php'
const APP = 'thelibrary-genealogy'
const FIELDS = 'Id,Name,FirstName,MiddleName,LastNameAtBirth,LastNameCurrent,BirthDate,DeathDate,BirthLocation,Gender,Father,Mother,IsLiving,Privacy'
const SURNAMES = ['Schmidt', 'Mueller', 'Wagner', 'Becker', 'Hoffmann', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Koch', 'Bauer', 'Richter', 'Klein', 'Wolf', 'Schroeder', 'Neumann', 'Braun', 'Zimmermann', 'Krueger', 'Hartmann']

type Profile = { Id: number; Name: string; FirstName?: string; MiddleName?: string; LastNameAtBirth?: string; LastNameCurrent?: string; BirthDate?: string; DeathDate?: string; BirthLocation?: string; Gender?: string; Father?: number; Mother?: number; IsLiving?: number }

let seed = 20261211
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
const pick = <T>(items: readonly T[]) => items[Math.floor(rand() * items.length)]
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function call(params: Record<string, string>) {
  const url = `${API}?${new URLSearchParams({ ...params, appId: APP, fields: FIELDS })}`
  const response = await fetch(url, { headers: { 'User-Agent': `${APP}/1.0 (calibration set)` } })
  await sleep(500)
  if (!response.ok) throw new Error(`WikiTree ${response.status}`)
  return response.json() as Promise<unknown[]>
}

const year = (date?: string) => { const value = Number((date ?? '').slice(0, 4)); return value > 0 ? value : null }
function place(location?: string) {
  const parts = (location ?? '').split(',').map(part => part.trim()).filter(Boolean)
  if (!parts.length) return null
  if (parts.length >= 4) return { city: parts[0], county: parts[1], state: parts[2], country: parts[parts.length - 1] }
  if (parts.length === 3) return { city: parts[0], county: null, state: parts[1], country: parts[2] }
  if (parts.length === 2) return { city: null, county: null, state: parts[0], country: parts[1] }
  return { city: null, county: null, state: null, country: parts[0] }
}

const variants: Record<string, string[]> = {
  mueller: ['Muller', 'Miller', 'Müller', 'Mueler'], schmidt: ['Schmitt', 'Smith', 'Schmid', 'Schmit'], schroeder: ['Schröder', 'Schroder', 'Shrader'], krueger: ['Krüger', 'Kruger', 'Kreuger'],
  hoffmann: ['Hoffman', 'Hofmann'], wagner: ['Wegner', 'Waggoner'], becker: ['Baker', 'Bekker'], schneider: ['Snyder', 'Schnieder'], fischer: ['Fisher'], weber: ['Webber', 'Weaver'],
  meyer: ['Meier', 'Mayer', 'Myers'], koch: ['Cook', 'Kock'], bauer: ['Bower', 'Baur'], richter: ['Rickter'], klein: ['Kline', 'Cline'], wolf: ['Wolff', 'Woolf'], neumann: ['Newman', 'Neuman'],
  braun: ['Brown', 'Brawn'], zimmermann: ['Zimmerman', 'Simmerman'], hartmann: ['Hartman'],
}
const nick: Record<string, string> = { william: 'Bill', johann: 'Hans', john: 'Jack', margaret: 'Maggie', elizabeth: 'Lizzie', katherine: 'Kate', catherine: 'Kate', frederick: 'Fred', friedrich: 'Fritz', henry: 'Harry', heinrich: 'Henry', charles: 'Chas', robert: 'Bob', james: 'Jim', joseph: 'Joe', mary: 'Mollie', anna: 'Annie', wilhelm: 'William' }

function toRecord(profile: Profile, parents: Map<number, Profile>, source: string): PersonRecord {
  const parentNames = [profile.Father, profile.Mother].map(id => id ? parents.get(id) : undefined).filter((p): p is Profile => !!p).map(p => `${p.FirstName ?? ''} ${p.LastNameAtBirth ?? ''}`.trim())
  return {
    given: profile.FirstName || null, middle: profile.MiddleName || null,
    surnames: [...new Set([profile.LastNameAtBirth, profile.LastNameCurrent].filter((name): name is string => !!name))],
    sex: profile.Gender === 'Male' ? 'M' : profile.Gender === 'Female' ? 'F' : 'U',
    birthYear: year(profile.BirthDate), deathYear: year(profile.DeathDate), place: place(profile.BirthLocation), parentNames, spouseNames: [], sourceIds: [source],
  }
}

function perturb(record: PersonRecord): PersonRecord {
  const surname = record.surnames[0] ?? ''
  const options = variants[surname.toLowerCase()] ?? []
  const surnames = rand() < 0.45 && options.length ? [pick(options)] : [surname]
  const firstKey = (record.given ?? '').split(' ')[0].toLowerCase()
  const roll = rand()
  const given = roll < 0.15 && nick[firstKey] ? nick[firstKey] : roll < 0.3 && record.given ? record.given[0] : record.given
  const shift = rand() < 0.55 ? 0 : rand() < 0.7 ? pick([-1, 1]) : pick([-2, 2, -3, 3])
  const birthYear = record.birthYear == null ? null : rand() < 0.15 ? null : record.birthYear + shift
  const coarse = rand()
  const placeOut = !record.place ? null : coarse < 0.25 ? null : coarse < 0.55 ? { ...record.place, city: null } : record.place
  const parentNames = rand() < 0.5 ? (record.parentNames ?? []).slice(0, rand() < 0.5 ? 1 : 2) : []
  const sources = rand() < 0.8 ? ['record-' + Math.floor(rand() * 1e9)] : [...(record.sourceIds ?? [])]
  return { ...record, given, middle: rand() < 0.5 ? null : record.middle, surnames, birthYear, deathYear: rand() < 0.5 ? null : record.deathYear, place: placeOut, parentNames, sourceIds: sources }
}

async function main() {
  const profiles: Profile[] = []
  for (const surname of SURNAMES) {
    const result = await call({ action: 'searchPerson', LastName: surname, limit: '100', BirthDateBefore: '1900-01-01' }) as { matches?: Profile[] }[]
    const matches = (result[0]?.matches ?? []).filter(profile => profile.IsLiving === 0 && (year(profile.BirthDate) ?? 9999) <= 1900 && year(profile.DeathDate))
    profiles.push(...matches)
    process.stdout.write(`${surname}: ${matches.length}\n`)
  }
  const parentIds = [...new Set(profiles.flatMap(profile => [profile.Father, profile.Mother]).filter((id): id is number => !!id))]
  const parents = new Map<number, Profile>()
  for (let i = 0; i < parentIds.length; i += 100) {
    const result = await call({ action: 'getPeople', keys: parentIds.slice(i, i + 100).join(',') }) as { people?: Record<string, Profile> }[]
    for (const person of Object.values(result[0]?.people ?? {})) parents.set(person.Id, person)
  }
  const records = profiles.map(profile => ({ profile, record: toRecord(profile, parents, `wikitree-${profile.Id}`) }))
  const pairs: { a: PersonRecord; b: PersonRecord; match: boolean; note: string }[] = []
  for (const { profile, record } of records.filter(() => rand() < 0.6).slice(0, 160)) pairs.push({ a: record, b: perturb(record), match: true, note: profile.Name })
  const bySurname = new Map<string, typeof records>()
  for (const item of records) {
    const key = (item.record.surnames[0] ?? '').toLowerCase()
    bySurname.set(key, [...(bySurname.get(key) ?? []), item])
  }
  const negatives: typeof pairs = []
  for (const group of bySurname.values()) {
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const a = group[i].record
      const b = group[j].record
      if (a.birthYear == null || b.birthYear == null || Math.abs(a.birthYear - b.birthYear) > 10) continue
      negatives.push({ a, b: rand() < 0.5 ? perturb(b) : b, match: false, note: `${group[i].profile.Name} vs ${group[j].profile.Name}` })
    }
  }
  negatives.sort(() => rand() - 0.5)
  pairs.push(...negatives.slice(0, 300 - pairs.length))
  writeFileSync(new URL('./fixtures/pairs.json', import.meta.url), JSON.stringify({ built: new Date().toISOString().slice(0, 10), source: 'WikiTree public profiles (deceased, born before 1900)', pairs }, null, 1) + '\n')
  process.stdout.write(`${pairs.length} pairs (${pairs.filter(pair => pair.match).length} matches)\n`)
}

void main()
