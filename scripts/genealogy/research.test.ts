import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { ensureGenealogyTables } from '../../src/server/genealogy/schema'
import { createPerson, createTree, setRoot } from '../../src/server/genealogy/store'
import { enqueueResearch, BACKOFF_MS, MAX_ATTEMPTS } from '../../src/server/genealogy/jobs'
import { makeLimiters, RATES, TokenBucket } from '../../src/server/genealogy/limiter'
import { findOnline, runDueJobs, seedFromWikiTree, type ResearchDeps } from '../../src/server/genealogy/research'
import { buildQuery, searchUrl, textWindow } from '../../src/server/genealogy/sources/locgov'
import { normalizePerson, type RawWikiTreePerson } from '../../src/server/genealogy/sources/wikitree'
import { spanHolds } from '../../src/server/genealogy/extract'
import type { JsonModel } from '../../src/server/genealogy/model'
import { testEnv } from './d1'

const YEAR = 2026
const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = <T>(name: string) => JSON.parse(readFileSync(path.join(here, 'fixtures', name), 'utf8')) as T

const LIVING_CHILD: RawWikiTreePerson = { Id: 990001, Name: 'Lincoln-990001', FirstName: 'Living', LastNameAtBirth: 'Lincoln', Gender: 'Female', BirthDate: '1990-05-05', BirthLocation: 'Springfield, Sangamon, Illinois, United States', IsLiving: 1, Privacy: 20, Father: 8256, Mother: 0 }
const RECENT_NO_DEATH: RawWikiTreePerson = { Id: 990002, Name: 'Lincoln-990002', FirstName: 'Recent', LastNameAtBirth: 'Lincoln', Gender: 'Male', BirthDate: '1950-03-03', BirthLocation: 'Chicago, Cook, Illinois, United States', IsLiving: 0, Privacy: 60, Father: 8256, Mother: 0 }

/** A fake WikiTree built from recorded real profiles (Abraham Lincoln, five generations up and two down) plus two test profiles. */
function fakeWikiTree() {
  const recorded = fixture<[{ people: Record<string, RawWikiTreePerson> }]>('wikitree-lincoln.json')[0].people
  const people = new Map<number, RawWikiTreePerson>(Object.values(recorded).map(person => [person.Id, person]))
  people.set(LIVING_CHILD.Id, LIVING_CHILD)
  people.set(RECENT_NO_DEATH.Id, RECENT_NO_DEATH)
  const byKey = (key: string) => [...people.values()].find(person => person.Name === key || String(person.Id) === key)
  const group = (list: RawWikiTreePerson[]) => Object.fromEntries(list.map(person => [person.Id, person]))
  return (params: URLSearchParams) => {
    const action = params.get('action')
    if (action === 'getPeople') {
      const found = (params.get('keys') ?? '').split(',').map(byKey).filter(Boolean) as RawWikiTreePerson[]
      return [{ status: '', people: group(found) }]
    }
    if (action === 'getRelatives') {
      const person = byKey(params.get('keys') ?? '')
      if (!person) return [{ items: [] }]
      const children = [...people.values()].filter(other => other.Father === person.Id || other.Mother === person.Id)
      const spouseIds = new Set(children.flatMap(child => [child.Father, child.Mother]).filter(id => id && id !== person.Id))
      const parents = [person.Father, person.Mother].map(id => id && people.get(id)).filter(Boolean) as RawWikiTreePerson[]
      const siblings = [...people.values()].filter(other => other.Id !== person.Id && ((person.Father && other.Father === person.Father) || (person.Mother && other.Mother === person.Mother)))
      return [{ items: [{ key: person.Name, person: { ...person, Parents: group(parents), Children: group(children), Spouses: group([...spouseIds].map(id => people.get(id!)).filter(Boolean) as RawWikiTreePerson[]), Siblings: group(siblings) } }] }]
    }
    if (action === 'searchPerson') {
      const last = params.get('LastName')?.toLowerCase()
      const first = params.get('FirstName')?.toLowerCase()
      return [{ status: 0, matches: [...people.values()].filter(person => person.LastNameAtBirth?.toLowerCase() === last && (!first || person.FirstName?.toLowerCase() === first)) }]
    }
    return [{ status: 'unknown action' }]
  }
}

/** A fake model: points at real words in the OCR window, includes a survivor and a field whose span does not hold. */
const fakeModel: JsonModel = async (_system, prompt) => {
  const text = prompt.slice(prompt.indexOf('TEXT:\n') + 6)
  if (prompt.startsWith('PERSON:') && !prompt.includes('EVIDENCE:')) {
    const at = (value: string) => { const start = text.indexOf(value); return start < 0 ? null : { value, spanStart: start, spanEnd: start + value.length } }
    const subject = /^PERSON: (.+)$/m.exec(prompt)![1]
    if (!subject.includes('Abraham Lincoln')) return { isNoticeAboutSubject: false, deceased: null }
    return {
      isNoticeAboutSubject: true,
      deceased: { given: at('Abraham'), surname: at('Lincoln'), deathDate: at('APRIL 17, 1865'), burialPlace: { value: 'Springfield', spanStart: 0, spanEnd: 10 }, occupation: at('statesman'), military: [], organizations: [] },
      survivors: [{ name: at('William Brow'), relationship: 'son', birthPlace: 'Springfield', age: 30 }],
      parents: [], spouses: [], children: [], siblings: [],
    }
  }
  const ids = [...prompt.matchAll(/\[(src_[a-z0-9]+)\]/g)].map(match => match[1])
  return { sentences: [{ text: 'Sixteenth president of the United States.', sourceIds: ids.slice(0, 1) }, { text: 'Invented claim.', sourceIds: ['src_madeup'] }] }
}

function harness() {
  let clock = Date.UTC(2026, 0, 1)
  const urls: string[] = []
  const wikitree = fakeWikiTree()
  const search = fixture<unknown>('locgov-search.json')
  const resource = fixture<unknown>('locgov-resource.json')
  const fulltext = fixture<unknown>('locgov-fulltext.json')
  const fetcher = async (input: string) => {
    urls.push(input)
    const url = new URL(input)
    const body = url.host === 'api.wikitree.com' ? wikitree(url.searchParams)
      : url.host === 'www.loc.gov' && url.pathname.startsWith('/collections/') ? search
        : url.host === 'www.loc.gov' && url.pathname.startsWith('/resource/') ? resource
          : url.host === 'tile.loc.gov' ? fulltext
            : url.host === 'query.wikidata.org' ? { results: { bindings: [] } }
              : null
    if (!body) return new Response('not found', { status: 404 })
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  }
  const deps: ResearchDeps = { context: { fetch: fetcher, limiters: makeLimiters(() => clock), kv: undefined as never, clock: () => clock }, model: fakeModel, now: () => clock, currentYear: YEAR }
  return { deps, urls, tick: (ms: number) => { clock += ms }, now: () => clock }
}

test('a fixture-driven research run over five generations researches living and deceased people alike', async () => {
  const { env } = await testEnv()
  await ensureGenealogyTables(env)
  const tree = await createTree(env, 'u-owner', 'Lincoln')
  const abe = await createPerson(env, tree.id, { sex: 'M', birthYear: 1809, deathYear: 1865, names: [{ kind: 'birth', given: 'Abraham', surname: 'Lincoln' }] }, YEAR)
  await setRoot(env, tree.id, abe)
  const { deps, urls, tick, now } = harness()
  deps.context.kv = env.FILES
  assert.ok(await enqueueResearch(env, tree.id, abe, undefined, now(), YEAR) > 0)
  for (let round = 0; round < 20_000; round++) {
    const { nextAt } = await runDueJobs(env, deps, tree.id)
    if (nextAt == null) break
    tick(Math.max(1000, nextAt - now()))
  }
  const raw = env.DB.raw
  const persons = raw.prepare('SELECT id, living, birth_year, death_year, known_for FROM gen_persons').all() as { id: string; living: number; birth_year: number | null; death_year: number | null; known_for: string | null }[]
  assert.ok(persons.length >= 20, `only ${persons.length} people`)
  const ancestorsDeep = raw.prepare("SELECT COUNT(*) AS n FROM gen_names WHERE given = 'Mordecai'").get() as { n: number }
  assert.ok(ancestorsDeep.n >= 1, 'research should reach great-great-grandparents')

  const living = persons.filter(person => person.living === 1)
  assert.ok(living.length >= 3, 'the living child, the 1950 profile and the newspaper survivor are in the tree')
  for (const person of living) assert.ok((raw.prepare('SELECT COUNT(*) AS n FROM gen_jobs WHERE person_id = ?').get(person.id) as { n: number }).n > 0, 'living people are researched too')
  const survivor = raw.prepare("SELECT p.living FROM gen_names n JOIN gen_persons p ON p.id = n.person_id WHERE n.given = 'William' AND n.surname = 'Brow'").get() as { living: number } | undefined
  assert.equal(survivor?.living, 1, 'a survivor named in a notice is added as living')
  assert.equal((raw.prepare("SELECT COUNT(*) AS n FROM gen_names WHERE given = 'Recent'").get() as { n: number }).n, 0, 'a child born 1950 to a father born 1778 breaks the parent-age rule now that living people keep their years')

  const abeEvents = raw.prepare('SELECT kind FROM gen_events WHERE person_id = ?').all(abe) as { kind: string }[]
  assert.ok(abeEvents.some(event => event.kind === 'birth') && abeEvents.some(event => event.kind === 'death'))
  assert.ok(!abeEvents.some(event => event.kind === 'burial'), 'a field whose span does not hold is dropped')
  const known = raw.prepare('SELECT known_for FROM gen_persons WHERE id = ?').get(abe) as { known_for: string | null }
  assert.equal(known.known_for, 'Sixteenth president of the United States.', 'unsupported summary sentences are dropped')

  const hosts = new Set(urls.map(url => new URL(url).host))
  for (const host of hosts) assert.ok(['api.wikitree.com', 'www.loc.gov', 'tile.loc.gov', 'query.wikidata.org', 'secure.geonames.org'].includes(host), `rule 6: unexpected host ${host}`)
  assert.ok(!urls.some(url => /\.(jpe?g|png|gif|webp|jp2)(\?|$)|iiif|image-services/i.test(url)), 'rule 5: no images fetched')
  for (const url of urls.filter(url => url.includes('wikitree'))) {
    assert.ok(url.includes('appId=thelibrary-genealogy'))
    assert.ok(!/login|auth|password|cookie/i.test(url), 'rule 10: never tries to unlock private profiles')
  }
  assert.equal(urls.filter(url => url.includes('Lincoln-990001') && url.includes('getPeople')).length, 0, 'rule 10: a private living profile is never fetched on its own')
  for (const url of urls.filter(url => url.includes('www.loc.gov/collections'))) assert.ok(new URL(url).searchParams.get('dates'), 'loc.gov queries always carry a date window')

  const confirmed = raw.prepare("SELECT COUNT(*) AS n FROM gen_edges WHERE status = 'confirmed'").get() as { n: number }
  assert.ok(confirmed.n >= 3, 'links both profiles agree on are confirmed by the cross-check')

  const unfinished = raw.prepare("SELECT kind, status FROM gen_jobs WHERE status <> 'done'").all()
  assert.deepEqual(unfinished, [], 'every job finished')
})

test('every rate stays under the published limit', () => {
  const published = { wikitree: 200, locgov: 20, loctext: 150, wikidata: 60, geonames: 1000 / 60 } as const
  for (const [name, rate] of Object.entries(RATES)) assert.ok(rate.perMinute + rate.burst / 60 <= published[name as keyof typeof published] * 0.85, name)
  assert.ok(RATES.geonames.perMinute * 60 * 24 < 20_000, 'GeoNames daily limit')
})

test('the limiter never exceeds its rate in a simulated burst', () => {
  for (const [name, rate] of Object.entries(RATES)) {
    let clock = 0
    const bucket = new TokenBucket(rate.perMinute, rate.burst, () => clock)
    const granted: number[] = []
    for (let step = 0; step < 20_000; step++) {
      if (bucket.take() === 0) granted.push(clock)
      clock += 17
    }
    for (let i = 0; i < granted.length; i++) {
      const inWindow = granted.filter(at => at >= granted[i] && at < granted[i] + 60_000).length
      assert.ok(inWindow <= rate.perMinute + rate.burst, `${name}: ${inWindow} in a minute`)
    }
    assert.ok(granted.length > 0)
  }
  let clock = 0
  const bucket = new TokenBucket(20, 2, () => clock)
  bucket.pause(3_600_000)
  assert.equal(bucket.take(), 3_600_000)
  clock = 3_600_001
  assert.equal(bucket.take(), 0)
})

test('failed jobs back off 30 s, 2 min, 10 min, 1 h, then fail after five attempts; rate limits cost no attempt', async () => {
  const { env } = await testEnv()
  await ensureGenealogyTables(env)
  const tree = await createTree(env, 'u-owner', 'Backoff')
  const person = await createPerson(env, tree.id, { sex: 'M', birthYear: 1850, deathYear: 1920, names: [{ kind: 'birth', given: 'Johann', surname: 'Stoegbauer' }] }, YEAR)
  let clock = 1_000_000
  let mode: 'down' | 'busy' = 'busy'
  const deps: ResearchDeps = {
    context: { fetch: async () => mode === 'busy' ? new Response('slow down', { status: 429, headers: { 'retry-after': '30' } }) : new Response('down', { status: 503 }), limiters: makeLimiters(() => clock), kv: env.FILES, clock: () => clock },
    now: () => clock, currentYear: YEAR,
  }
  await enqueueResearch(env, tree.id, person, ['wikitree-person'], clock, YEAR)
  const job = () => env.DB.raw.prepare('SELECT status, attempts, next_run_at FROM gen_jobs').get() as { status: string; attempts: number; next_run_at: number }
  await runDueJobs(env, deps, tree.id)
  assert.equal(job().attempts, 0, 'a 429 does not count as an attempt')
  assert.equal(job().status, 'queued')
  mode = 'down'
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    clock = Math.max(clock, job().next_run_at) + 60_000
    await runDueJobs(env, deps, tree.id)
    if (attempt < MAX_ATTEMPTS) {
      assert.equal(job().attempts, attempt)
      assert.equal(job().next_run_at, clock + BACKOFF_MS[attempt - 1])
    }
  }
  assert.equal(job().status, 'failed')
  assert.equal(job().attempts, MAX_ATTEMPTS)
})

test('seeding from a WikiTree search adds matches and queues their research', async () => {
  const { env } = await testEnv()
  await ensureGenealogyTables(env)
  const tree = await createTree(env, 'u-owner', 'Seed')
  const { deps } = harness()
  deps.context.kv = env.FILES
  const result = await seedFromWikiTree(env, deps, tree.id, { lastName: 'Lincoln' })
  assert.ok(result.added.length > 0)
  const jobs = env.DB.raw.prepare('SELECT DISTINCT person_id FROM gen_jobs').all() as { person_id: string }[]
  assert.equal(jobs.length, result.added.length)
})

test('connector helpers: query windows, living profiles at city level, spans checked', () => {
  const obituary = buildQuery('obituary', { given: 'Franz', surname: 'Stoegbauer', birthYear: 1880, deathYear: 1950, state: 'Wisconsin' })!
  assert.equal(obituary.q, '"Franz Stoegbauer"')
  assert.equal(obituary.dates, '1950/1951')
  const url = new URL(searchUrl(obituary))
  assert.equal(url.searchParams.get('fa'), 'location_state:wisconsin')
  assert.equal(url.searchParams.get('c'), '50')
  assert.equal(buildQuery('marriage', { given: 'Franz', surname: 'Stoegbauer', birthYear: 1880, deathYear: null })!.dates, '1898/1920')
  assert.equal(buildQuery('obituary', { given: 'Franz', surname: 'Stoegbauer', birthYear: 1880, deathYear: null }), null)
  const living = normalizePerson(LIVING_CHILD)
  assert.equal(living.living, true)
  for (const place of [living.birthPlace, living.deathPlace]) if (place) assert.ok(Object.keys(place).every(key => ['city', 'county', 'state', 'country'].includes(key)))
  assert.equal(textWindow('aaa Abraham Lincoln bbb', ['Abraham Lincoln'])?.includes('Abraham Lincoln'), true)
  assert.equal(spanHolds('he was a farmer', { value: 'farmer', spanStart: 9, spanEnd: 15 }), true)
  assert.equal(spanHolds('he was a farmer', { value: 'lawyer', spanStart: 9, spanEnd: 15 }), false)
  assert.equal(spanHolds('short', { value: 'x', spanStart: 3, spanEnd: 99 }), false)
})

test('the first search pages through every WikiTree result, asks for living profiles, and never sends years after 1940', async () => {
  const { env } = await testEnv()
  const urls: URL[] = []
  const profile = (index: number, living = false): RawWikiTreePerson => ({ Id: 500000 + index, Name: `Stone-${500000 + index}`, FirstName: living ? undefined : `Person${index}`, LastNameAtBirth: 'Stone', BirthDate: living ? undefined : `${1800 + (index % 150)}-01-01`, IsLiving: living ? 1 : 0, Privacy: living ? 40 : 60 })
  const everyone = Array.from({ length: 230 }, (_, index) => profile(index))
  const living = Array.from({ length: 5 }, (_, index) => profile(1000 + index, true))
  const fetcher = async (input: string) => {
    const url = new URL(input)
    urls.push(url)
    const params = url.searchParams
    const birth = Number(params.get('BirthDate') ?? 0)
    if (birth > 1940) return Response.json([{ status: 'Birth dates after 1940 can only be searched within the Watchlists of logged-in members.' }])
    const start = Number(params.get('start') ?? 0)
    const limit = Number(params.get('limit') ?? 10)
    const pool = params.get('isLiving') === '1' ? living : everyone
    return Response.json([{ status: 0, total: pool.length, matches: pool.slice(start, start + limit) }])
  }
  const deps: ResearchDeps = { context: { fetch: fetcher, limiters: makeLimiters(), kv: env.FILES }, currentYear: YEAR }
  const all = await findOnline(deps, { lastName: 'Stone' })
  assert.equal(all.length, 235)
  assert.equal(all.filter(match => match.living).length, 5)
  const recent = await findOnline(deps, { lastName: 'Stone', firstName: 'Sam', birthYear: 1975 })
  assert.ok(urls.every(url => Number(url.searchParams.get('BirthDate') ?? 0) <= 1940))
  assert.deepEqual(recent.map(match => match.living), [true, true, true, true, true])
  assert.ok(recent.every(match => match.name === 'Sam Stone' && match.hidden))
})
