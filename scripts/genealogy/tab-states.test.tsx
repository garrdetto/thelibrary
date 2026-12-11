import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TreeSnapshot } from '../../src/lib/genealogy/types'
import type { TreeApi } from '../../src/components/genealogy/useTree'
import { Related } from '../../src/components/genealogy/tabs/Related'
import { Relatives } from '../../src/components/genealogy/tabs/Relatives'
import { Timeline } from '../../src/components/genealogy/tabs/Timeline'
import { MigrationMap } from '../../src/components/genealogy/tabs/MigrationMap'
import { bigTree } from './fixtures/big-tree'

const empty: TreeSnapshot = { ...bigTree(1), persons: [], edges: [], events: [], places: [], sources: [], evidence: [], matches: [] }
empty.tree = { ...empty.tree, rootPersonId: null }

const apiFor = (snapshot: TreeSnapshot) => ({ snapshot, personById: new Map(snapshot.persons.map(person => [person.id, person])) }) as unknown as TreeApi
const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element)
const noop = () => {}

test('every tab renders its empty state on an empty tree', () => {
  const api = apiFor(empty)
  assert.match(render(createElement(Related, { api })), /Choose two people and press Run/)
  assert.match(render(createElement(Relatives, { api, onPivot: noop })), /No home person yet/)
  assert.match(render(createElement(Timeline, { api, onOpen: noop })), /Nothing dated yet/)
  assert.match(render(createElement(MigrationMap, { api })), /Loading the map/)
})

test('tabs render their content on the 500-person fixture', () => {
  const api = apiFor(bigTree(500))
  assert.match(render(createElement(Related, { api })), /Person A:/)
  const relatives = render(createElement(Relatives, { api, onPivot: noop }))
  assert.match(relatives, /of \d+ relatives/)
  assert.match(relatives, /<table/)
  assert.doesNotMatch(relatives, /<span>[^<]*(distance|miles|radius)[^<]*<\/span>/i)
  const timeline = render(createElement(Timeline, { api, onOpen: noop }))
  assert.match(timeline, /1860s/)
  assert.match(timeline, /Meanwhile/)
  assert.match(render(createElement(MigrationMap, { api })), /role="status"/)
})
