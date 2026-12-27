import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isOpenAccess, matchPolyHaven, parseTarget } from './models.mjs'

test('Poly Haven search needs every word and puts name matches first', () => {
  const assets = {
    a_shelf: { name: 'Shelf', tags: ['book', 'wood'] },
    book_shelf: { name: 'Book Shelf', tags: ['wood'] },
    lamp: { name: 'Lamp', tags: ['book'] },
  }
  assert.deepEqual(matchPolyHaven(assets, 'Book shelf').map(([id]) => id), ['book_shelf', 'a_shelf'])
})

test('Smithsonian items count as open only when their record says CC0', () => {
  const document = (access) => ({ metas: [{ collection: { edanEntry: JSON.stringify({ content: { descriptiveNonRepeating: { metadata_usage: { access } } } }) } }] })
  assert.equal(isOpenAccess(document('CC0')), true)
  assert.equal(isOpenAccess(document('Usage conditions apply')), false)
  assert.equal(isOpenAccess({}), false)
})

test('targets stay inside the models folder', () => {
  assert.equal(parseTarget('hood/bookshelf'), 'hood/bookshelf.glb')
  for (const bad of ['../x', 'hood/../../x', '/etc/x', 'bookshelf', undefined]) assert.throws(() => parseTarget(bad))
})
