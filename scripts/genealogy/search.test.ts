import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchPersons } from '../../src/lib/genealogy/search'
import { bigTree } from './fixtures/big-tree'

const snapshot = bigTree(500)

test('search needs a last name and matches spellings that sound alike', () => {
  assert.deepEqual(searchPersons(snapshot, { lastName: '  ' }), [])
  const exact = searchPersons(snapshot, { lastName: 'Stoegbauer' })
  assert.ok(exact.length > 0)
  assert.ok(exact.every(hit => hit.person.names.some(name => name.surname === 'Stoegbauer')))
  const sounded = searchPersons(snapshot, { lastName: 'Stögbauer' })
  assert.ok(sounded.length >= exact.length)
  assert.ok(searchPersons(snapshot, { lastName: 'Schmidt' }).some(hit => hit.person.names[0].surname === 'Schmitt'))
})

test('birth year and range narrow the results', () => {
  const hits = searchPersons(snapshot, { lastName: 'Weber', birthYear: 1880, yearRange: 5 })
  assert.ok(hits.every(hit => hit.person.birthYear != null && Math.abs(hit.person.birthYear - 1880) <= 5))
})

test('a city and radius in miles match nearby towns, never living people', () => {
  const near = searchPersons(snapshot, { lastName: 'Bauer', city: 'Beaver Dam', state: 'Wisconsin', radiusMiles: 15 })
  assert.ok(near.length > 0)
  const towns = new Map(snapshot.places.map(place => [place.id, place.city]))
  for (const hit of near) {
    assert.equal(hit.person.living, false)
    const cities = snapshot.events.filter(event => event.personId === hit.person.id && event.placeId).map(event => towns.get(event.placeId!))
    assert.ok(cities.some(city => city === 'Beaver Dam' || city === 'Juneau'), cities.join(','))
  }
  assert.equal(searchPersons(snapshot, { lastName: 'Bauer', city: 'Beaver Dam', state: 'Wisconsin', radiusMiles: 15 }).some(hit => hit.person.living), false)
})

test('living people can be found by name and by birth year', () => {
  const living = snapshot.persons.find(person => person.living)!
  const surname = living.names[0].surname!
  assert.ok(searchPersons(snapshot, { lastName: surname }).some(hit => hit.person.id === living.id))
  if (living.birthYear != null) assert.ok(searchPersons(snapshot, { lastName: surname, birthYear: living.birthYear, yearRange: 0 }).some(hit => hit.person.id === living.id))
})
