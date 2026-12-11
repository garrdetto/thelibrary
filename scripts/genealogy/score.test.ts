import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkParentLink, checkSpouseLink, createsCycle, distanceKm, matchAction, samePersonScore, type PersonRecord } from '../../src/lib/genealogy/score'

const base: PersonRecord = { given: 'Johann', middle: 'Georg', surnames: ['Stögbauer'], sex: 'M', birthYear: 1872, place: { city: 'Beaver Dam', county: 'Dodge', state: 'Wisconsin', country: 'USA' }, parentNames: ['Michael Stoegbauer', 'Anna Weber'], sourceIds: ['s1'] }

test('points add up as the spec table says', () => {
  const same = samePersonScore(base, { ...base, surnames: ['Stoegbauer'], sourceIds: ['s2'] })
  assert.equal(same.score, 3 + 2 + 1 + 2 + 1.5 + 4 + 0.5)
  assert.equal(matchAction(same), 'merge')
  const phonetic = samePersonScore({ ...base, parentNames: [], place: null, middle: null }, { ...base, surnames: ['Steckbauer'], parentNames: [], place: null, middle: null })
  assert.equal(phonetic.score, 2 + 2 + 2)
  assert.equal(matchAction(phonetic), 'review')
  const conflict = samePersonScore(base, { ...base, given: 'Michael', middle: 'Anton', birthYear: 1880, parentNames: [], place: null })
  assert.equal(conflict.score, 3 - 3 - 3 - 4)
  assert.equal(matchAction(conflict), 'drop')
  assert.ok(samePersonScore({ ...base, given: 'J' }, base).reasons.some(reason => reason.startsWith('first initial')))
  assert.ok(samePersonScore({ ...base, given: 'Hans' }, base).reasons.some(reason => reason.startsWith('known nickname')))
})

test('a single source caps a strong match at review; extra sources add at most 2', () => {
  const one = samePersonScore(base, { ...base, sourceIds: ['s1'] })
  assert.ok(one.score >= 8)
  assert.equal(matchAction(one), 'review')
  const many = samePersonScore({ ...base, sourceIds: ['a', 'b', 'c'] }, { ...base, sourceIds: ['d', 'e', 'f', 'g'] })
  const none = samePersonScore({ ...base, sourceIds: [] }, { ...base, sourceIds: [] })
  assert.equal(many.score - none.score, 2)
})

test('birth years more than 10 apart are a hard reject', () => {
  const result = samePersonScore(base, { ...base, birthYear: 1883 })
  assert.equal(result.rejected, true)
  assert.equal(matchAction(result), 'drop')
  assert.equal(samePersonScore(base, { ...base, birthYear: 1882 }).rejected, false)
})

test('parent link hard rules and soft flags', () => {
  const child = { id: 'c', birthYear: 1900 }
  assert.equal(checkParentLink({ id: 'm', sex: 'F', birthYear: 1889 }, child).ok, false)
  assert.equal(checkParentLink({ id: 'm', sex: 'F', birthYear: 1888 }, child).ok, true)
  assert.equal(checkParentLink({ id: 'm', sex: 'F', birthYear: 1844 }, child).ok, false)
  assert.deepEqual(checkParentLink({ id: 'm', sex: 'F', birthYear: 1852 }, child).flags, ['mother was 48 at the birth'])
  assert.equal(checkParentLink({ id: 'f', sex: 'M', birthYear: 1887 }, child).ok, false)
  assert.equal(checkParentLink({ id: 'f', sex: 'M', birthYear: 1819 }, child).ok, false)
  assert.equal(checkParentLink({ id: 'f', sex: 'M', birthYear: 1820 }, child).ok, true)
  assert.equal(checkParentLink({ id: 'f', sex: 'M', birthYear: 1900 }, child).ok, false)
  assert.equal(checkParentLink({ id: 'm', sex: 'F', birthYear: 1870, deathYear: 1899 }, child).ok, false)
  assert.equal(checkParentLink({ id: 'f', sex: 'M', birthYear: 1870, deathYear: 1899 }, child).ok, true)
  assert.equal(checkParentLink({ id: 'f', sex: 'M', birthYear: 1870, deathYear: 1898 }, child).ok, false)
  assert.ok(checkParentLink({ id: 'f', sex: 'M', birthYear: 1850, deathYear: 1960 }, child).flags.includes('lifespan over 105 years'))
  const far = checkParentLink({ id: 'f', sex: 'M', birthYear: 1870 }, child, { sameYearPlaces: { parent: { lat: 43.45, lon: -88.83 }, child: { lat: 40.71, lon: -74.0 } } })
  assert.ok(far.flags.includes('parent and child more than 500 km apart in the same year'))
  assert.equal(far.penalty, -1)
})

test('spouse rules, cycles and distance', () => {
  assert.equal(checkSpouseLink({ id: 'a', birthYear: 1900 }, { id: 'b', birthYear: 1902 }, 1912).ok, false)
  assert.equal(checkSpouseLink({ id: 'a', birthYear: 1900 }, { id: 'b', birthYear: 1902 }, 1920).ok, true)
  assert.deepEqual(checkSpouseLink({ id: 'a', birthYear: 1860 }, { id: 'b', birthYear: 1890 }).flags, ['spouses more than 25 years apart in age'])
  const parents: Record<string, string[]> = { child: ['dad'], dad: ['grandpa'], grandpa: [] }
  assert.equal(createsCycle('child', 'grandpa', id => parents[id] ?? []), true)
  assert.equal(createsCycle('grandpa', 'newkid', id => parents[id] ?? []), false)
  assert.equal(createsCycle('x', 'x', () => []), true)
  assert.ok(Math.abs(distanceKm({ lat: 43.07, lon: -89.4 }, { lat: 41.88, lon: -87.63 }) - 196) < 5)
})

test('calibration: fewer than 2% of auto-merges are false on the labeled WikiTree pairs', () => {
  const data = JSON.parse(readFileSync(new URL('./fixtures/pairs.json', import.meta.url), 'utf8')) as { pairs: { a: PersonRecord; b: PersonRecord; match: boolean }[] }
  assert.ok(data.pairs.length >= 280, String(data.pairs.length))
  let merged = 0
  let falseMerges = 0
  let matchesKept = 0
  let matches = 0
  for (const pair of data.pairs) {
    const action = matchAction(samePersonScore(pair.a, pair.b))
    if (action === 'merge') { merged++; if (!pair.match) falseMerges++ }
    if (pair.match) { matches++; if (action !== 'drop') matchesKept++ }
  }
  assert.ok(merged > 0)
  assert.ok(falseMerges / merged < 0.02, `${falseMerges} of ${merged} auto-merges are false`)
  assert.ok(matchesKept / matches > 0.8, `only ${matchesKept} of ${matches} true matches reach merge or review`)
})
