import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KinGraph, pathsBetween, relationshipsFrom } from '../../src/lib/genealogy/kinship'
import { filterRows, kinType, relativeRows } from '../../src/lib/genealogy/relatives'
import { atYear, mapData } from '../../src/lib/genealogy/mapdata'
import { HISTORY_CONTEXT, timeline, treeRegions } from '../../src/lib/genealogy/timeline'
import type { TreeSnapshot } from '../../src/lib/genealogy/types'
import { bigTree } from './fixtures/big-tree'
import { expectedLabels, kinshipEdges, kinshipPersons } from './fixtures/kinship-family'

const snapshot = bigTree(500)
const graph = new KinGraph(snapshot.persons, snapshot.edges)
const root = snapshot.tree.rootPersonId!
const relations = relationshipsFrom(graph, root)

test('tab 2: the kinship fixture gives the expected label both ways', () => {
  const kin = new KinGraph(kinshipPersons, kinshipEdges)
  for (const [from, to, label] of expectedLabels) {
    if (!label) continue
    const paths = pathsBetween(kin, from, to, 12, 8)
    assert.ok(paths.some(path => path.label === label), `${from} -> ${to}`)
    const back = pathsBetween(kin, to, from, 12, 8)
    for (const path of paths) assert.ok(back.some(other => other.label === path.reverseLabel), `${to} -> ${from} should be ${path.reverseLabel}`)
  }
})

test('tab 3: relatives are typed and filtered; birth-year ranges never match living people', () => {
  const rows = relativeRows(snapshot.persons, relations, graph, root)
  assert.ok(rows.length > 400)
  assert.ok(!rows.some(row => row.person.id === root))
  const ancestors = filterRows(rows, { types: new Set(['ancestor']) })
  assert.ok(ancestors.length > 0 && ancestors.every(row => row.relation.generation < 0 && kinType(row.relation) === 'ancestor'))
  const paternal = filterRows(rows, { types: new Set(['ancestor']), side: 'paternal' })
  const maternal = filterRows(rows, { types: new Set(['ancestor']), side: 'maternal' })
  assert.ok(paternal.length > 0 && maternal.length > 0)
  assert.equal(paternal.filter(row => maternal.includes(row)).length, 0)
  const born = filterRows(rows, { bornFrom: 1900, bornTo: 1960 })
  assert.ok(born.every(row => !row.person.living && row.person.birthYear! >= 1900 && row.person.birthYear! <= 1960))
  const living = filterRows(rows, { status: 'living' })
  assert.ok(living.length > 0 && living.every(row => row.person.living))
  const parents = filterRows(rows, { generation: -1 })
  assert.ok(parents.every(row => row.relation.generation === -1))
  assert.ok(filterRows(rows, { surname: 'stoeg' }).every(row => row.person.names.some(name => name.surname?.toLowerCase().startsWith('stoeg'))))
})

test('tab 4: the map slider shows events up to the year, arcs once the person has died, deceased people only', () => {
  const data = mapData(snapshot, relations, graph)
  assert.ok(data.points.length > 0)
  const living = new Set(snapshot.persons.filter(person => person.living).map(person => person.id))
  assert.ok(!data.points.some(point => living.has(point.personId)), 'no living people on the map')
  const all = new Set(['paternal', 'maternal', 'other'] as const)
  for (const year of [1850, 1880, 1920, 2026]) {
    const shown = atYear(data, year, all)
    assert.ok(shown.points.every(point => point.year <= year))
    assert.ok(shown.arcs.every(arc => arc.deathYear <= year))
    assert.equal(shown.points.length, data.points.filter(point => point.year <= year).length)
  }
  assert.ok(atYear(data, 1880, all).points.length <= atYear(data, 1920, all).points.length)
  const paternalOnly = atYear(data, 2026, new Set(['paternal']))
  assert.ok(paternalOnly.points.every(point => point.branch === 'paternal'))
  assert.equal(atYear(data, 2026, new Set()).points.length, 0)
})

test('tab 5: the timeline has decade bands, lanes by branch, loc.gov excerpts with links, and regional background', () => {
  const person = snapshot.persons.find(item => !item.living && item.birthYear && item.birthYear < 1880)!
  const withSource: TreeSnapshot = {
    ...snapshot,
    sources: [{ id: 'src_loc1', provider: 'locgov', externalId: 'https://www.loc.gov/resource/x/1890-01-02/ed-1/?sp=3', url: 'https://www.loc.gov/resource/x/1890-01-02/ed-1/?sp=3', title: 'Image 3 of The Dodge County Pionier', citation: 'the dodge county pionier, 1890-01-02', retrievedAt: 0 }],
    evidence: [{ id: 'ev_loc1', subjectId: person.id, field: 'obituary', value: 'Image 3 of The Dodge County Pionier: died at his home near Juneau', sourceId: 'src_loc1', weight: 0.5, spanStart: null, spanEnd: null }],
  }
  const data = timeline(withSource, relations, graph)
  assert.ok(data.bands.length > 5)
  assert.ok(data.bands.every((band, index) => index === 0 || band.decade === data.bands[index - 1].decade + 10))
  assert.ok(data.lanes.some(lane => lane.id.startsWith('gp:')), 'grandparent lanes')
  assert.ok(data.lanes.length <= 6)
  const band1890 = data.bands.find(band => band.decade === 1890)!
  assert.equal(band1890.excerpts.length, 1)
  assert.equal(band1890.excerpts[0].source.url, 'https://www.loc.gov/resource/x/1890-01-02/ed-1/?sp=3')
  const living = new Set(snapshot.persons.filter(item => item.living).map(item => item.id))
  for (const band of data.bands) for (const chips of band.cells.values()) assert.ok(chips.every(chip => !living.has(chip.personId)))
  const regions = treeRegions(snapshot)
  assert.ok(regions.has('US-wisconsin') && regions.has('Germany') && regions.has('Bavaria') && !regions.has('US-bavaria'))
  const band1860 = data.bands.find(band => band.decade === 1860)
  assert.ok(band1860?.background.some(item => item.title.includes('Civil War')))
  assert.ok(!data.bands.some(band => band.background.some(item => item.regions.every(region => region === 'Ireland'))), 'background is filtered by region')
  assert.ok(HISTORY_CONTEXT.every(item => item.year >= 1500 && item.year <= 2030 && item.regions.length > 0))
})
