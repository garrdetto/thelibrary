import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TreeSnapshot } from '../../src/lib/genealogy/types'
import type { TreeApi } from '../../src/components/genealogy/useTree'
import { CandidateCard, EMPTY_START_FORM, formProblems, parseQuery, searchBody, StartSearch } from '../../src/components/genealogy/StartSearch'
import { PersonCard } from '../../src/components/genealogy/PersonCard'
import { BridgeBadge } from '../../src/components/genealogy/BridgeBadge'
import { ConflictQueue } from '../../src/components/genealogy/ConflictQueue'
import { privateCandidate, type SearchCandidate } from '../../src/lib/genealogy/candidates'
import { bigTree } from './fixtures/big-tree'

const YEAR = 2026
const noop = () => {}
const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element)
const apiFor = (snapshot: TreeSnapshot | null) => ({ snapshot, busy: false, personById: new Map((snapshot?.persons ?? []).map(person => [person.id, person])), act: noop }) as unknown as TreeApi

const hostile = '<img src=x onerror=alert(1)>Cora "Quill" Feather'
const candidate = (extra: Partial<SearchCandidate> = {}): SearchCandidate => ({
  key: 'bridge:00000000-0000-4000-8000-000000000001:0', name: hostile, given: 'Cora', middle: null, surname: 'Quillfeather', sex: 'F', birthYear: 1962, deathYear: null, living: true, possibleMinor: false,
  birthPlace: 'Marrowby, Ohio', deathPlace: null, confidence: 0.8, sourceCount: 2, sourceTypes: ['obituary', 'grave-memorial'],
  links: [{ url: 'https://www.findagrave.com/memorial/48213', title: '<script>steal()</script>' }], paths: ['bridge', 'wikitree'], hidden: false, ...extra,
})

test('candidate cards escape hostile text and show a living person with the birth year only', () => {
  const html = render(createElement('ul', null, createElement(CandidateCard, { candidate: privateCandidate(candidate(), YEAR), busy: false, onBuild: noop })))
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>'), 'markup is escaped')
  assert.match(html, /b\. 1962 · Living/)
  assert.match(html, /Born in Marrowby, Ohio/)
  assert.match(html, /2 sources \(obituary, grave memorial\)/)
  assert.match(html, /Found by PC research, WikiTree/)
  assert.match(html, /rel="noreferrer noopener"/)
})

test('a possible minor card shows only the name, "Living" and the build button', () => {
  const minor = privateCandidate(candidate({ name: 'Mia Quillfeather', birthYear: 2015 }), YEAR)
  const html = render(createElement('ul', null, createElement(CandidateCard, { candidate: minor, busy: false, onBuild: noop })))
  assert.match(html, /Mia Quillfeather/)
  assert.match(html, />Living</)
  for (const hidden of ['2015', 'Marrowby', 'findagrave', 'source', 'Match']) assert.ok(!html.includes(hidden), hidden)
})

test('the start form validates like the server: addresses, contact details and impossible years are caught', () => {
  assert.ok(formProblems(EMPTY_START_FORM).lastName)
  const good = { ...EMPTY_START_FORM, lastName: 'Quillfeather', firstName: 'Cora', city: 'Marrowby', state: 'Ohio', birthYear: '1921' }
  assert.deepEqual(formProblems(good), {})
  for (const [key, value] of [['city', '14 Larch Lane'], ['city', 'PO Box 12'], ['state', 'OH 43001'], ['county', 'Apt 4B'], ['firstName', 'Cora2'], ['lastName', 'me@example.com'], ['birthYear', '19x1']] as const) {
    assert.ok(formProblems({ ...good, [key]: value })[key], `${key}: ${value}`)
  }
  assert.ok(formProblems({ ...good, deathYear: '1900' }).deathYear)
  assert.ok(formProblems({ ...good, relatives: [{ name: 'call 555-201-0199', relationship: 'parent' }] }).relative0)
  const body = searchBody({ ...good, status: 'living', deathYear: '1990', otherSurnames: 'Hale, Brook', relatives: [{ name: 'Rose', relationship: 'parent' }, { name: ' ', relationship: 'child' }] })
  assert.equal(body.deathYear, null, 'a living search sends no death year')
  assert.deepEqual(body.otherSurnames, ['Hale', 'Brook'])
  assert.deepEqual(body.relatives, [{ name: 'Rose', relationship: 'parent' }])
  assert.deepEqual(body.birthPlace, { city: 'Marrowby', county: null, state: 'Ohio', country: null })
})

test('the start search is one labelled search box with no address field', () => {
  const html = render(createElement(StartSearch, { api: apiFor(null) }))
  assert.match(html, /role="search"/)
  assert.match(html, /<label[^>]*>Name<\/label>/)
  assert.equal((html.match(/<input/g) ?? []).length, 1, 'only one field to fill in')
  assert.ok(!/street|address line|zip|postcode|phone|email/i.test(html))
})

test('one line of text becomes the search: name, years and a city-level place', () => {
  const full = parseQuery('Cora Mae Quillfeather, Marrowby Ohio 1921')
  assert.equal(full.firstName, 'Cora')
  assert.equal(full.middleName, 'Mae')
  assert.equal(full.lastName, 'Quillfeather')
  assert.equal(full.birthYear, '1921')
  assert.equal(full.city, 'Marrowby')
  assert.equal(full.state, 'Ohio')
  assert.deepEqual(formProblems(full), {})
  const plain = parseQuery('Cora Quillfeather')
  assert.equal(plain.firstName, 'Cora')
  assert.equal(plain.lastName, 'Quillfeather')
  assert.equal(plain.middleName, '')
  assert.equal(plain.city, '')
  assert.equal(parseQuery('Quillfeather').lastName, 'Quillfeather')
  assert.equal(parseQuery('Cora Quillfeather Jr.').lastName, 'Quillfeather')
  const lived = parseQuery('Abe Quillfeather 1809 1865, Kentucky')
  assert.equal(lived.birthYear, '1809')
  assert.equal(lived.deathYear, '1865')
  assert.equal(lived.state, 'Kentucky')
  assert.equal(lived.city, '')
  const two = parseQuery('Cora Quillfeather, Marrowby, New South Wales, Australia')
  assert.deepEqual([two.city, two.state, two.country], ['Marrowby', 'New South Wales', 'Australia'])
  assert.deepEqual(parseQuery('Cora Quillfeather, New York').state, 'New York')
  assert.ok(formProblems(parseQuery('Cora Quillfeather, 14 Larch Lane')).city, 'a street address is still refused')
  assert.deepEqual(searchBody(full).birthPlace, { city: 'Marrowby', county: null, state: 'Ohio', country: null })
})

test('cards carry the verification badge, research status and conflict marker; living cards hide full dates', () => {
  const tree = bigTree(5)
  const person = { ...tree.persons[0], living: true, birthYear: 1962, deathYear: null, status: 'candidate' as const }
  const data = { person, name: hostile, maiden: null, city: 'Marrowby', relation: 'Home person', sources: 1, verification: 'conflict' as const, conflicts: 2, research: 'waiting-pc' as const, photoUrl: null }
  const html = render(createElement('svg', null, createElement(PersonCard, { data, x: 0, y: 0, level: 'full', root: false, focused: false, highlighted: false, domId: 'c1' })))
  assert.ok(!html.includes('<img src=x'))
  assert.match(html, /Conflict/)
  assert.match(html, /Waiting for PC/)
  assert.match(html, /is-candidate/)
  assert.match(html, /is-conflict/)
  assert.match(html, /b\. 1962 · Living/)
  assert.match(html, /2 conflicts to review/)
  const minor = render(createElement('svg', null, createElement(PersonCard, { data: { ...data, person: { ...person, possibleMinor: true, birthYear: null }, conflicts: 0, verification: 'candidate' as const }, x: 0, y: 0, level: 'full', root: false, focused: false, highlighted: false, domId: 'c2' })))
  assert.match(minor, />Living</)
  for (const hidden of ['1962', 'Marrowby', 'source']) assert.ok(!minor.includes(hidden), hidden)
})

test('the bridge badge shows online, offline, paused and queue counts', () => {
  const base = { online: true, checkedInAt: Date.now(), version: '1.3.0', researches: true, pausedUntil: null, queued: 3, running: 1 }
  const jobs = { queued: 0, running: 0, done: 0, failed: 0, waiting: 2 }
  assert.match(render(createElement(BridgeBadge, { bridge: base, jobs })), /PC online · 1 researching · 3 queued · 2 waiting for PC/)
  assert.match(render(createElement(BridgeBadge, { bridge: { ...base, online: false }, jobs })), /PC offline/)
  assert.match(render(createElement(BridgeBadge, { bridge: { ...base, pausedUntil: Date.now() + 3_600_000 }, jobs })), /PC paused until .* usage limit/)
  assert.match(render(createElement(BridgeBadge, { bridge: { ...base, version: '1.2.0', researches: false }, jobs })), /update to 1\.3\.0/)
  assert.equal(render(createElement(BridgeBadge, { bridge: null, jobs })), '')
})

test('the conflict queue lists conflicts with their sources and both actions, and an empty state', () => {
  const tree = bigTree(5)
  const empty = render(createElement(ConflictQueue, { api: apiFor({ ...tree, conflicts: [] }) }))
  assert.match(empty, /No conflicts/)
  const source = { id: 'rec_1', provider: 'bridge' as const, externalId: null, url: 'https://www.findagrave.com/memorial/1', title: hostile, citation: null, retrievedAt: 0 }
  const snapshot = { ...tree, sources: [...tree.sources, source], conflicts: [{ id: 'cf_1', personId: tree.persons[0].id, otherId: null, field: 'birth year', values: ['1921', '1927'], evidence: [{ sourceId: 'rec_1', value: 'born 1927' }], createdAt: 0 }] }
  const html = render(createElement(ConflictQueue, { api: apiFor(snapshot) }))
  assert.match(html, /birth year/)
  assert.match(html, /1921 · 1927/)
  assert.match(html, /Not a real conflict/)
  assert.ok(!html.includes('<img src=x'))
})
