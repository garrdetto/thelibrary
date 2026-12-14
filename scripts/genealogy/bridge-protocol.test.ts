import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureGenealogyTables } from '../../src/server/genealogy/schema'
import { createPerson, createTree, insertEdge, requireTree, setRoot, treeSnapshot } from '../../src/server/genealogy/store'
import { enqueueResearch } from '../../src/server/genealogy/jobs'
import { makeLimiters } from '../../src/server/genealogy/limiter'
import { runDueJobs, type ResearchDeps } from '../../src/server/genealogy/research'
import { bridgeCacheKey, bridgeStatus, BRIDGE_HOURLY_KEY, requestBridge } from '../../src/server/genealogy/bridge'
import { sha256 as sha256Hex } from '../../src/server/genealogy/sources/http'
import { findEverywhere, searchRequest, type SearchForm } from '../../src/server/genealogy/search'
import { groundedEngine, openAIEngine, readOpenAIAnswer, type WebEngine } from '../../src/server/genealogy/web-research'
import { DEFAULT_RESEARCH, RETRY_ON_PIVOT } from '../../src/server/genealogy/jobs'
import { sanitizeResearch, type BridgeRequest } from '../../src/lib/genealogy/bridge-schema'
import { ensurePcTables, PC_GENEALOGY_CAP, queuePcPicture, queuePcResearch } from '../../src/server/pc-jobs'
import { handleApi } from '../../src/server/api'
import { setGenealogyEnabled } from '../../src/server/genealogy/flag'
import { request, testEnv } from './d1'
import { evidence, person, research } from './fixtures/bridge-family'

const YEAR = 2026
const TOKEN = 'test-bridge-token-0123456789abcdef'
const ORIGIN = 'https://thelibrary.test'

async function setup() {
  const { env, cookies } = await testEnv()
  Object.assign(env, { AXIOM_RADAR_TOKEN: TOKEN })
  await ensureGenealogyTables(env)
  await ensurePcTables(env)
  await setGenealogyEnabled(env, true)
  return { env, cookies }
}

type Env = Awaited<ReturnType<typeof setup>>['env']

const report = (version = '1.3.1', engines = ['claude', 'chatgpt', 'genealogy'], busy: string | null = null) => ({ host: 'test-pc', version, claude: null, engines, busy })

async function sync(env: Env, body: Record<string, unknown>) {
  const response = await handleApi(new Request(`${ORIGIN}/api/pc-images/sync`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ report: report(), wantJob: true, ...body }) }), env)
  assert.equal(response.status, 200, await response.clone().text())
  return response.json() as Promise<{ ok: boolean; keepGoing: boolean; job: null | { id: string; kind?: string; research?: BridgeRequest; timeoutMs?: number } }>
}

const result = (id: string, extra: Record<string, unknown>) => ({ id, status: 'done', note: null, error: null, costUsd: null, images: [], ...extra })

const personRequest = (personId: string): BridgeRequest => ({
  mode: 'person', treeId: 't_x', personId,
  identity: { given: 'Rose', middle: null, surname: 'Quillfeather', maidenName: null, otherSurnames: [], sex: 'F', birthYear: 1975, birthRange: 2, deathYear: 2020, deathRange: 1, status: 'deceased', birthPlace: null },
  knownRelatives: [], knownSources: [], priority: 0,
})

test('only a 1.3.0 worker with the genealogy engine is handed research, after pictures, pivoted research first', async () => {
  const { env } = await setup()
  const older = await queuePcResearch(env, { request: personRequest('p_old'), genJobId: null, treeId: null, priority: 0, cacheKey: 'k1' })
  await new Promise(done => setTimeout(done, 5))
  const pivoted = await queuePcResearch(env, { request: personRequest('p_pivot'), genJobId: null, treeId: null, priority: 1, cacheKey: 'k2' })
  const picture = await queuePcPicture(env, { prompt: 'a lighthouse', aspect: '1:1', engine: 'claude', count: 1 })
  assert.equal((await sync(env, { report: report('1.2.0') })).job?.id, picture, 'pictures go first')
  assert.equal((await sync(env, { report: report('1.2.0') })).job, null, 'a 1.2.0 worker is never handed research')
  assert.equal((await sync(env, { report: report('1.3.0', ['claude', 'chatgpt']) })).job, null, 'no genealogy engine, no research')
  const first = await sync(env, {})
  assert.equal(first.job?.id, pivoted)
  assert.equal(first.job?.kind, 'genealogy')
  assert.equal(first.job?.research?.personId, 'p_pivot')
  assert.equal(first.job?.timeoutMs, 15 * 60_000)
  assert.equal((await sync(env, { report: report('1.3.0', ['genealogy'], pivoted), wantJob: true })).job, null, 'a busy worker gets nothing more')
  const view = await (await handleApi(request('/api/pc-images', { cookie: (await testEnv()).cookies.owner }), env)).json() as { jobs?: { id: string }[] }
  assert.ok(!JSON.stringify(view).includes(older), 'research never shows in the picture list')
})

test('the hourly budget and the 200-job cap hold, apart from the picture cap', async () => {
  const { env } = await setup()
  env.DB.raw.prepare('CREATE TABLE IF NOT EXISTS library_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)').run()
  env.DB.raw.prepare('INSERT INTO library_settings (key, value, updated_at) VALUES (?, ?, 0)').run(BRIDGE_HOURLY_KEY, '2')
  const ask = (n: number) => requestBridge(env, { request: { ...personRequest(`p_${n}`), identity: { ...personRequest('x').identity, given: `G${n}` } }, genJobId: null, queueWhenOffline: true, currentYear: YEAR })
  assert.equal((await ask(1)).kind, 'queued')
  assert.equal((await ask(2)).kind, 'queued')
  const third = await ask(3)
  assert.equal(third.kind, 'unavailable')
  assert.equal(third.kind === 'unavailable' && third.reason, 'budget')
  env.DB.raw.prepare('UPDATE library_settings SET value = ? WHERE key = ?').run('500', BRIDGE_HOURLY_KEY)
  const insert = env.DB.raw.prepare("INSERT INTO pc_image_jobs (id, prompt, aspect, engine, count, status, created_at, kind, research) VALUES (?, 'Genealogy research', '1:1', 'genealogy', 0, 'queued', ?, 'genealogy', '{}')")
  for (let index = 0; index < PC_GENEALOGY_CAP; index++) insert.run(crypto.randomUUID(), 0)
  const capped = await ask(4)
  assert.equal(capped.kind === 'unavailable' && capped.reason, 'cap')
  assert.ok(await queuePcPicture(env, { prompt: 'still fine', aspect: '1:1', engine: 'claude', count: 1 }), 'pictures are not blocked by research')
  const ask5 = await requestBridge(env, { request: personRequest('p_5'), genJobId: null, currentYear: YEAR })
  assert.equal(ask5.kind === 'unavailable' && ask5.reason, 'offline', 'person research is only queued while the PC can take it')
})

test('a usage limit pauses research dispatch and requeues the job without an attempt; pictures still flow', async () => {
  const { env } = await setup()
  const id = await queuePcResearch(env, { request: personRequest('p_1'), genJobId: null, treeId: null, priority: 0, cacheKey: 'k' })
  assert.equal((await sync(env, {})).job?.id, id)
  await sync(env, { result: result(id, { status: 'failed', error: 'ChatGPT usage limit reached.', usageLimit: { retryAfterMs: 2 * 3_600_000 } }), wantJob: false })
  const row = env.DB.raw.prepare('SELECT status, host, started_at FROM pc_image_jobs WHERE id = ?').get(id) as { status: string; host: string | null }
  assert.equal(row.status, 'queued')
  assert.equal(row.host, null)
  const status = await bridgeStatus(env)
  assert.ok(status.pausedUntil && status.pausedUntil > Date.now() + 3_500_000)
  assert.equal((await sync(env, {})).job, null, 'paused: no research handed out')
  const picture = await queuePcPicture(env, { prompt: 'a barn', aspect: '1:1', engine: 'claude', count: 1 })
  assert.equal((await sync(env, {})).job?.id, picture)
})

test('malformed, oversized and contact-carrying results fail the job and nothing is kept; a cancel stops the worker', async () => {
  const { env } = await setup()
  const make = () => queuePcResearch(env, { request: personRequest('p_1'), genJobId: null, treeId: null, priority: 0, cacheKey: `k${Math.random()}` })
  for (const bad of [research({ address: '14 Larch Lane' }), research({ relatives: [{ ...person(), relationship: 'child', phone: '555-201-0199', evidence: [] }] }), { mode: 'person' }, 'x'.repeat(600_000), research({ mode: 'search' })]) {
    const id = await make()
    assert.equal((await sync(env, {})).job?.id, id)
    await sync(env, { result: result(id, { research: bad }), wantJob: false })
    const row = env.DB.raw.prepare('SELECT status, research FROM pc_image_jobs WHERE id = ?').get(id) as { status: string; research: string }
    assert.equal(row.status, 'failed')
    assert.ok(!row.research.includes('Larch') && !row.research.includes('555-201'))
  }
  assert.equal([...env.FILES.store.keys()].filter(key => key.startsWith('genealogy/bridge')).length, 0, 'nothing cached')
  const id = await make()
  await sync(env, {})
  env.DB.raw.prepare("UPDATE pc_image_jobs SET status = 'cancelled' WHERE id = ?").run(id)
  assert.equal((await sync(env, { report: report('1.3.0', ['genealogy'], id), wantJob: false })).keepGoing, false)
})

const fakeContext = () => ({
  fetch: async (input: string) => {
    const url = new URL(input)
    const body = url.host === 'api.wikitree.com' ? (url.searchParams.get('action') === 'searchPerson' ? [{ status: 0, matches: [] }] : url.searchParams.get('action') === 'getRelatives' ? [{ items: [] }] : [{ status: '', people: {} }])
      : url.host === 'www.loc.gov' ? { results: [], pagination: { total: 0 } } : url.host === 'query.wikidata.org' ? { results: { bindings: [] } } : null
    return body ? new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }) : new Response('no', { status: 404 })
  },
  limiters: makeLimiters(),
  kv: undefined as never,
})

const form: SearchForm = { lastName: 'Quillfeather', firstName: 'Cora', middleName: null, otherSurnames: [], sex: 'F', birthYear: 1921, birthRange: 2, deathYear: null, deathRange: 2, status: 'unknown', birthPlace: { city: 'Marrowby', county: null, state: 'Ohio', country: 'United States' }, relatives: [{ name: 'Rose Quillfeather', relationship: 'parent' }] }

const searchAnswer = research({
  mode: 'search', subject: null, candidates: [
    { ...person(), matchConfidence: 0.85, evidence: [evidence('https://www.findagrave.com/memorial/48213/cora-quillfeather', { sourceType: 'grave-memorial', excerpt: 'Cora Quillfeather 1921-1990, Marrowby Cemetery' })] },
    { ...person({ given: 'Cora', birthYear: 2014, deathYear: null, status: 'living' }), matchConfidence: 0.4, evidence: [evidence('https://marrowbyschools.org/honor-roll', { excerpt: 'Honor roll: Cora Quillfeather, grade 6' })] },
  ],
})

test('the start search: WikiTree at once, the PC job queued while offline, the server engine meanwhile; then the PC answers and a tree starts from its candidate', async () => {
  const { env, cookies } = await setup()
  const context = { ...fakeContext(), kv: env.FILES }
  const gemini = groundedEngine({ GEMINI_API_KEY: undefined } as never, async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(searchAnswer) }] }, groundingMetadata: { groundingChunks: [{ web: { title: 'findagrave.com' } }] } }] })) as WebEngine
  const deps: ResearchDeps = { context, model: null, currentYear: YEAR, bridge: true, web: [gemini] }
  const found = await findEverywhere(env, deps, form)
  assert.equal(found.bridgeOnline, false)
  assert.ok(found.bridgeJobId)
  assert.match(found.note ?? '', /offline/)
  assert.equal(found.matches.length, 1, 'the grounded answer may cite only the domains its search returned')
  assert.equal(found.matches[0].birthYear, 1921)
  assert.deepEqual(found.matches[0].paths, ['gemini'])
  assert.ok(found.matches[0].links[0].url.endsWith('/48213/cora-quillfeather'), 'evidence links are kept whole')

  const pending = await (await handleApi(request(`/api/genealogy/bridge?job=${found.bridgeJobId}`, { cookie: cookies.owner }), env)).json() as { status: string; candidates: unknown[]; online: boolean }
  assert.equal(pending.status, 'queued')
  assert.equal(pending.online, false)
  assert.equal((await handleApi(request(`/api/genealogy/bridge?job=${found.bridgeJobId}`, { cookie: cookies.member }), env)).status, 404, 'only the owner')

  const claimed = await sync(env, {})
  assert.equal(claimed.job?.id, found.bridgeJobId)
  assert.equal(claimed.job?.research?.mode, 'search')
  assert.deepEqual(claimed.job?.research, searchRequest(form))
  await sync(env, { result: result(found.bridgeJobId!, { research: searchAnswer }), wantJob: false })
  const done = await (await handleApi(request(`/api/genealogy/bridge?job=${found.bridgeJobId}`, { cookie: cookies.owner }), env)).json() as { status: string; online: boolean; candidates: { key: string; birthYear: number | null; possibleMinor: boolean; links: unknown[]; birthPlace: string | null }[] }
  assert.equal(done.status, 'done')
  assert.equal(done.online, true)
  assert.equal(done.candidates.length, 2)
  const minor = done.candidates.find(item => item.possibleMinor)!
  assert.ok(minor, 'a child found on a school page is a possible minor')
  assert.equal(minor.birthYear, null)
  assert.equal(minor.birthPlace, null)
  assert.deepEqual(minor.links, [])

  const adult = done.candidates.find(item => !item.possibleMinor)!
  const built = await handleApi(request('/api/genealogy/action', { cookie: cookies.owner, origin: ORIGIN, body: { action: 'build-tree', key: adult.key, name: 'Quillfeather' } }), env)
  assert.equal(built.status, 200, await built.clone().text())
  const { tree } = await built.json() as { tree: { id: string } }
  const { snapshot } = await (await handleApi(request(`/api/genealogy/tree?id=${tree.id}`, { cookie: cookies.owner }), env)).json() as { snapshot: { persons: { id: string; status: string }[]; sources: { url: string | null }[] } }
  assert.equal(snapshot.persons.length, 1)
  assert.equal(snapshot.persons[0].status, 'confirmed')
  assert.ok(snapshot.sources.some(source => source.url?.includes('findagrave.com/memorial/48213')))
  const expired = await handleApi(request('/api/genealogy/action', { cookie: cookies.owner, origin: ORIGIN, body: { action: 'build-tree', key: `bridge:${crypto.randomUUID()}:0`, name: 'Gone' } }), env)
  assert.equal(expired.status, 404)
})

test('the start form refuses addresses, PO boxes, postcodes, units and contact details', async () => {
  const { env, cookies } = await setup()
  const post = (body: Record<string, unknown>) => handleApi(request('/api/genealogy/action', { cookie: cookies.owner, origin: ORIGIN, body: { action: 'find-online', lastName: 'Quillfeather', ...body } }), env)
  for (const birthPlace of [{ city: '14 Larch Lane' }, { city: 'PO Box 12' }, { city: 'Marrowby', state: 'OH 43001' }, { city: 'Apt 4B' }, { county: 'call 555-201-0199' }, { country: 'me@example.com' }, { street: 'Elm' }]) {
    const response = await post({ birthPlace })
    assert.equal(response.status, 400, JSON.stringify(birthPlace))
  }
  for (const body of [{ lastName: '' }, { lastName: 'Smith 12' }, { firstName: 'jo@x.com' }, { relatives: [{ name: '14 Larch Lane', relationship: 'parent' }] }, { status: 'living', deathYear: 1990 }, { birthYear: 1950, deathYear: 1940 }, { address: '1 Elm' }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body))
  }
})

const PERSON_ANSWER = (rose: string) => research({
  subject: { matchConfidence: 0.92, identityEvidence: [evidence('https://www.findagrave.com/memorial/7001/rose-quillfeather', { sourceType: 'grave-memorial', excerpt: 'Rose Quillfeather 1975-2020' })] },
  relatives: [
    { ...person({ given: 'Cora', birthYear: 1995, deathYear: 2019 }), relationship: 'child', evidence: [
      evidence('https://www.marrowbyledger.com/obits/2020/rose', { sourceType: 'newspaper', publishedYear: 2020, excerpt: 'Rose Quillfeather, 45, died Sunday. She was preceded in death by her daughter Cora and leaves a son, Dale.', claim: `Daughter of ${rose}` }),
      evidence('https://www.findagrave.com/memorial/7002/cora-quillfeather', { sourceType: 'grave-memorial', excerpt: 'Cora Quillfeather 1995-2019, daughter of Rose', claim: 'Mother: Rose' }),
    ] },
    { ...person({ given: 'Dale', sex: 'M', birthYear: 1998, deathYear: null, status: 'living', birthPlace: { city: 'Marrowby', county: null, state: 'Ohio', country: null } }), relationship: 'child', evidence: [
      evidence('https://www.marrowbyledger.com/obits/2020/rose', { sourceType: 'newspaper', publishedYear: 2020, excerpt: 'a son, Dale, born June 2, 1998, of 14 Larch Lane, Marrowby OH 43001, phone 555-201-0199', claim: 'Son Dale of 14 Larch Lane' }),
    ] },
    { ...person({ given: 'Mia', birthYear: 2014, deathYear: null, status: 'living' }), relationship: 'child', evidence: [evidence('https://marrowbyschools.org/honor-roll', { publishedYear: 2020, excerpt: 'Mia Quillfeather, grade 6' })] },
    { ...person({ given: 'Spokey', birthYear: 2000, deathYear: null, status: 'living' }), relationship: 'child', evidence: [evidence('https://www.spokeo.com/Spokey-Quillfeather')] },
    { ...person({ given: 'Henry', sex: 'M', birthYear: 1940, deathYear: 2001 }), relationship: 'parent', evidence: [evidence('https://www.findagrave.com/memorial/7003/henry', { excerpt: 'Henry, father of Rose' })] },
  ],
  conflicts: [{ field: 'birth year', values: ['1975', '1976'], evidence: [evidence('https://www.marrowbyledger.com/obits/2020/rose'), evidence('https://www.findagrave.com/memorial/7001/rose-quillfeather')] }],
})

test('offline loop over a fictional family: a person job waits on the PC, the answer is verified, living kept private, minors never researched, conflicts reviewed', async () => {
  const { env } = await setup()
  const tree = await createTree(env, 'u-owner', 'Quillfeather')
  const rose = await createPerson(env, tree.id, { sex: 'F', birthYear: 1975, deathYear: 2020, status: 'confirmed', names: [{ kind: 'birth', given: 'Rose', surname: 'Quillfeather' }] }, YEAR)
  const knownFather = await createPerson(env, tree.id, { sex: 'M', birthYear: 1945, deathYear: 2010, status: 'confirmed', names: [{ kind: 'birth', given: 'Abel', surname: 'Quillfeather' }] }, YEAR)
  await insertEdge(env, tree.id, knownFather, rose, 'parent_of', 0.9, 'confirmed')
  await setRoot(env, tree.id, rose)
  await enqueueResearch(env, tree.id, rose, ['bridge-person'], Date.now(), YEAR)
  const deps: ResearchDeps = { context: { ...fakeContext(), kv: env.FILES }, model: null, currentYear: YEAR, bridge: true, web: [] }

  await sync(env, { wantJob: false })
  await runDueJobs(env, deps, tree.id)
  const waiting = env.DB.raw.prepare("SELECT status, last_error FROM gen_jobs WHERE person_id = ? AND kind = 'bridge-person'").get(rose) as { status: string; last_error: string }
  assert.equal(waiting.status, 'waiting')
  assert.match(waiting.last_error, /^pc:/)
  const header = await treeSnapshot(env, await requireTree(env, 'u-owner', tree.id), await bridgeStatus(env), YEAR)
  assert.equal(header.bridge?.queued, 1)
  assert.equal(header.research?.[rose], 'waiting-pc')

  const job = (await sync(env, {})).job!
  assert.equal(job.research?.personId, rose)
  assert.deepEqual(job.research?.knownRelatives, [{ name: 'Abel Quillfeather', relationship: 'parent' }])
  await sync(env, { result: result(job.id, { research: PERSON_ANSWER('Rose') }), wantJob: false })
  for (let round = 0; round < 40; round++) { const { nextAt } = await runDueJobs(env, deps, tree.id); if (nextAt == null || nextAt > Date.now() + 60_000) break }

  const raw = env.DB.raw
  const named = (given: string) => raw.prepare("SELECT p.id, p.living, p.birth_year, p.status FROM gen_names n JOIN gen_persons p ON p.id = n.person_id WHERE n.given = ? AND n.kind = 'birth'").get(given) as { id: string; living: number; birth_year: number | null; status: string } | undefined
  const cora = named('Cora')!, dale = named('Dale')!, mia = named('Mia')!
  assert.ok(cora && dale && mia)
  assert.equal(named('Spokey'), undefined, 'people-search evidence never adds anyone')
  assert.equal(named('Henry'), undefined, 'a third parent is a conflict, not a person')
  assert.equal(dale.living, 1)
  const edge = (child: string) => raw.prepare("SELECT status FROM gen_edges WHERE from_id = ? AND to_id = ? AND kind = 'parent_of'").get(rose, child) as { status: string }
  assert.equal(edge(cora.id).status, 'confirmed', 'two independent sources confirm the link')
  assert.equal(edge(dale.id).status, 'candidate', 'one source leaves it a dashed candidate')

  const dump = JSON.stringify([raw.prepare('SELECT * FROM gen_evidence').all(), raw.prepare('SELECT * FROM gen_records').all(), raw.prepare('SELECT * FROM gen_events').all(), raw.prepare('SELECT * FROM gen_places').all(), raw.prepare('SELECT * FROM gen_conflicts').all(), raw.prepare('SELECT research, note, error FROM pc_image_jobs').all(), [...env.FILES.store.values()].map(value => new TextDecoder().decode(value))])
  for (const secret of ['Larch', '43001', '555-201-0199', 'June 2']) assert.ok(!dump.includes(secret), `stored: ${secret}`)

  const miaJobs = raw.prepare('SELECT kind, status, last_error FROM gen_jobs WHERE person_id = ?').all(mia.id) as { kind: string; status: string; last_error: string | null }[]
  assert.equal((raw.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE json_extract(research, '$.request.personId') = ?").get(mia.id) as { n: number }).n, 0, 'a possible minor is never sent out for research')
  assert.ok(miaJobs.filter(item => item.kind === 'bridge-person').every(item => item.status !== 'waiting'))

  const snapshot = await treeSnapshot(env, await requireTree(env, 'u-owner', tree.id), await bridgeStatus(env), YEAR)
  const miaView = snapshot.persons.find(item => item.id === mia.id)!
  assert.equal(miaView.possibleMinor, true)
  assert.equal(miaView.birthYear, null)
  assert.equal(snapshot.events.filter(event => event.personId === mia.id).length, 0)
  const daleView = snapshot.persons.find(item => item.id === dale.id)!
  assert.equal(daleView.birthYear, 1998, 'a living adult keeps the birth year')
  assert.ok(snapshot.events.filter(event => event.personId === dale.id).every(event => event.kind !== 'residence' && !event.dateText))
  assert.ok((snapshot.conflicts ?? []).some(item => item.field === 'birth year' && item.personId === rose))
  assert.ok((snapshot.conflicts ?? []).some(item => /father|parent/.test(item.field)), 'the third parent went to review')
  assert.equal(snapshot.research?.[rose], 'verified')
  assert.ok(snapshot.sources.every(source => !/spokeo/.test(source.url ?? '')))
})

test('a second run of the same research is served from the 30-day cache without the PC', async () => {
  const { env } = await setup()
  const first = await requestBridge(env, { request: personRequest('p_1'), genJobId: null, queueWhenOffline: true, currentYear: YEAR })
  assert.equal(first.kind, 'queued')
  const id = first.kind === 'queued' ? first.pcJobId : ''
  await sync(env, {})
  await sync(env, { result: result(id, { research: PERSON_ANSWER('Rose') }), wantJob: false })
  const again = await requestBridge(env, { request: personRequest('p_1'), genJobId: null, currentYear: YEAR })
  assert.equal(again.kind, 'cached')
  const checked = sanitizeResearch(PERSON_ANSWER('Rose'), YEAR)
  assert.ok(checked.ok && again.kind === 'cached' && again.research.relatives.length === checked.research.relatives.length)
})

test('an answer from a worker on the older prompt is used but never cached, and the cache key carries the prompt version', async () => {
  const { env } = await setup()
  const first = await requestBridge(env, { request: personRequest('p_2'), genJobId: null, queueWhenOffline: true, currentYear: YEAR })
  const id = first.kind === 'queued' ? first.pcJobId : ''
  await sync(env, { report: report('1.3.0') })
  await sync(env, { report: report('1.3.0'), result: result(id, { research: PERSON_ANSWER('Rose') }), wantJob: false })
  assert.equal((env.DB.raw.prepare('SELECT status FROM pc_image_jobs WHERE id = ?').get(id) as { status: string }).status, 'done', 'the answer itself is kept for its job')
  const again = await requestBridge(env, { request: personRequest('p_2'), genJobId: null, currentYear: YEAR })
  assert.equal(again.kind, 'queued', 'asked again of the PC instead of served from the cache')
  assert.notEqual(await bridgeCacheKey(personRequest('p_2')), `genealogy/bridge/${await sha256Hex(JSON.stringify({ mode: 'person', identity: personRequest('p_2').identity, knownRelatives: [], knownSources: [] }))}`, 'old-prompt keys no longer match')
})

test('a finished PC answer wakes that tree\'s research Durable Object so a closed page still applies it', async () => {
  const { env } = await setup()
  const kicked: string[] = []
  const namespace = {
    idFromName: (name: string) => name,
    get: (id: string) => ({ fetch: async (incoming: Request) => { const body = await incoming.json() as { treeId: string }; kicked.push(`${id}:${body.treeId}`); return new Response(null, { status: 204 }) } }),
  }
  Object.assign(env, { GENEALOGY_RESEARCH: namespace })
  const pcJobId = await queuePcResearch(env, { request: { ...personRequest('p_rose'), treeId: 't_wake' }, genJobId: null, treeId: 't_wake', priority: 0, cacheKey: 'wake' })
  assert.equal((await sync(env, {})).job?.id, pcJobId)
  await sync(env, { wantJob: false, result: result(pcJobId, { research: research() }) })
  assert.deepEqual(kicked, ['t_wake:t_wake'])
})

test('the research Durable Object\'s alarm uses the PC bridge like the page loop does', async () => {
  const { env } = await setup()
  const { GenealogyResearch } = await import('../../src/server/genealogy/research-do')
  const tree = await createTree(env, 'u-owner', 'Quillfeather')
  const rose = await createPerson(env, tree.id, { sex: 'F', birthYear: 1921, deathYear: 1990, status: 'confirmed', names: [{ kind: 'birth', given: 'Rose', surname: 'Quillfeather' }] }, YEAR)
  await env.DB.prepare("INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at) VALUES ('j_pc', ?, ?, 'bridge-person', 'queued', 0, 0)").bind(tree.id, rose).run()
  const stored = new Map<string, unknown>([['treeId', tree.id]])
  const storage = { getAlarm: async () => null, setAlarm: async () => {}, get: async <T>(key: string) => stored.get(key) as T | undefined, put: async (key: string, value: unknown) => { stored.set(key, value) } }
  await new GenealogyResearch({ storage }, env as never).alarm()
  const job = await env.DB.prepare("SELECT status, last_error FROM gen_jobs WHERE id = 'j_pc'").first<{ status: string; last_error: string | null }>()
  assert.equal(job?.status, 'waiting', `the job waits on the PC instead of being skipped (${job?.last_error})`)
})


const openAIAnswer = (text: string, urls: string[]) => ({
  output: [
    { type: 'web_search_call', action: { type: 'search', sources: urls.map(url => ({ url })) } },
    { type: 'message', content: [{ type: 'output_text', text, annotations: [] }] },
  ],
})

test('ChatGPT web search on the server keeps only evidence from pages its search reached', () => {
  const reached = readOpenAIAnswer(openAIAnswer(JSON.stringify(searchAnswer), ['https://www.findagrave.com/memorial/48213/cora-quillfeather']), YEAR)
  assert.ok(reached && reached.mode === 'search')
  assert.equal(reached.candidates.length, 1, 'the school page was never reached, so that candidate has no evidence left')
  assert.equal(readOpenAIAnswer(openAIAnswer('not json', []), YEAR), null)
  assert.equal(openAIEngine({ OPENAI_API_KEY: undefined } as never), null, 'no key, no engine')
})

test('every search runs every engine at once, even while the PC is online', async () => {
  const { env } = await setup()
  await sync(env, { wantJob: false })
  const context = { ...fakeContext(), kv: env.FILES }
  const seen: string[] = []
  const gpt = openAIEngine({ OPENAI_API_KEY: undefined } as never, async () => { seen.push('openai'); return openAIAnswer(JSON.stringify(searchAnswer), ['https://findagrave.com/']) }) as WebEngine
  const gemini = groundedEngine({ GEMINI_API_KEY: undefined } as never, async () => { seen.push('gemini'); return { candidates: [{ content: { parts: [{ text: JSON.stringify(searchAnswer) }] }, groundingMetadata: { groundingChunks: [{ web: { title: 'findagrave.com' } }] } }] } }) as WebEngine
  const broken: WebEngine = { path: 'brave', run: async () => { seen.push('brave'); throw new Error('down') } }
  const deps: ResearchDeps = { context, model: null, currentYear: YEAR, bridge: true, web: [gpt, gemini, broken] }
  const found = await findEverywhere(env, deps, form)
  assert.equal(found.bridgeOnline, true)
  assert.ok(found.bridgeJobId, 'the PC is asked too')
  assert.deepEqual(seen.sort(), ['brave', 'gemini', 'openai'])
  assert.equal(found.matches.length, 1, 'the same person from two engines is one candidate')
  assert.deepEqual([...found.matches[0].paths].sort(), ['gemini', 'openai'])
  assert.match(found.note ?? '', /Brave web search could not be reached/)
  assert.ok(DEFAULT_RESEARCH.includes('web-person') && DEFAULT_RESEARCH.includes('bridge-person'), 'each person gets PC and server research')
  assert.ok(RETRY_ON_PIVOT.includes('web-person'))
})
