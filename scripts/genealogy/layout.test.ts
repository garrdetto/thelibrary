import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KinGraph, relationshipsFrom } from '../../src/lib/genealogy/kinship'
import { CARD_WIDTH, computeLayout, LANE_GAP, neighbour, SLOT } from '../../src/lib/genealogy/layout'
import { exportGedcom } from '../../src/lib/genealogy/gedcom'
import { bigTree } from './fixtures/big-tree'
import { kinshipEdges, kinshipPersons } from './fixtures/kinship-family'

const snapshot = bigTree(500)
const graph = new KinGraph(snapshot.persons, snapshot.edges)
const birth = new Map(snapshot.persons.map(person => [person.id, person.birthYear]))
const root = snapshot.tree.rootPersonId!

test('the 500-person fixture lays out with no overlapping cards and lanes 320 px apart', () => {
  const relations = relationshipsFrom(graph, root)
  const started = performance.now()
  const layout = computeLayout({ graph, rootId: root, relations, birthYear: id => birth.get(id) ?? null })
  const elapsed = performance.now() - started
  assert.ok(layout.nodes.size >= 480, String(layout.nodes.size))
  assert.ok(elapsed < 100, `${elapsed.toFixed(0)} ms`)
  const byLane = new Map<number, number[]>()
  for (const node of layout.nodes.values()) {
    assert.equal(node.y, node.lane * LANE_GAP)
    assert.equal(node.lane, relations.get(node.id)!.generation)
    byLane.set(node.lane, [...(byLane.get(node.lane) ?? []), node.x])
  }
  for (const xs of byLane.values()) {
    xs.sort((a, b) => a - b)
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= SLOT - 0.01, `overlap at ${xs[i]}`)
  }
  assert.equal(layout.nodes.get(root)!.x, 0)
  assert.ok(layout.bounds.maxX - layout.bounds.minX >= CARD_WIDTH)
})

test('father\'s side left, mother\'s side right; spouses share a lane; children below parents', () => {
  const kin = new KinGraph(kinshipPersons, kinshipEdges)
  const relations = relationshipsFrom(kin, 'X')
  const layout = computeLayout({ graph: kin, rootId: 'X', relations, birthYear: () => null })
  const x = (id: string) => layout.nodes.get(id)!.x
  const lane = (id: string) => layout.nodes.get(id)!.lane
  assert.ok(x('L3h') < x('L3'), 'father left of mother')
  assert.ok(x('L2') < x('L2w'), 'grandfather left of grandmother')
  assert.equal(lane('L3'), -1)
  assert.equal(lane('G0'), -4)
  assert.equal(lane('Xw'), 0)
  assert.equal(lane('X1'), 1)
  assert.equal(lane('X11'), 2)
  assert.ok(layout.links.some(link => link.kind === 'spouse' && [link.from, link.to].sort().join() === ['X', 'Xw'].sort().join()))
  const ancestorsOnly = computeLayout({ graph: kin, rootId: 'X', relations, birthYear: () => null, view: 'ancestors' })
  assert.ok(!ancestorsOnly.nodes.has('X1') && ancestorsOnly.nodes.has('G0'))
  const descendantsOnly = computeLayout({ graph: kin, rootId: 'X', relations, birthYear: () => null, view: 'descendants' })
  assert.ok(descendantsOnly.nodes.has('X11') && !descendantsOnly.nodes.has('L3'))
})

test('arrow keys move to parent, child and lane neighbours', () => {
  const kin = new KinGraph(kinshipPersons, kinshipEdges)
  const relations = relationshipsFrom(kin, 'X')
  const layout = computeLayout({ graph: kin, rootId: 'X', relations, birthYear: () => null })
  assert.ok(['L3', 'L3h'].includes(neighbour(layout, kin, 'X', 'ArrowUp')!))
  assert.ok(['X1', 'X2'].includes(neighbour(layout, kin, 'X', 'ArrowDown')!))
  assert.ok(neighbour(layout, kin, 'X', 'ArrowRight') !== null || neighbour(layout, kin, 'X', 'ArrowLeft') !== null)
})

test('GEDCOM 5.5.1 leaves living people out unless asked, and then only their names', () => {
  const ged = exportGedcom(snapshot, { now: new Date(Date.UTC(2026, 11, 11)) })
  assert.match(ged, /^0 HEAD\r\n/)
  assert.match(ged, /2 VERS 5\.5\.1/)
  assert.match(ged, /0 TRLR\r\n$/)
  const livingCount = snapshot.persons.filter(person => person.living).length
  const deceasedCount = snapshot.persons.length - livingCount
  assert.equal((ged.match(/ INDI\r\n/g) ?? []).length, deceasedCount)
  const withLiving = exportGedcom(snapshot, { includeLiving: true })
  assert.equal((withLiving.match(/ INDI\r\n/g) ?? []).length, snapshot.persons.length)
  const rootBlock = withLiving.split('\r\n0 ').find(block => block.includes('/Stoegbauer/') && block.includes('INDI') && !block.includes('BIRT'))
  assert.ok(rootBlock)
  assert.ok(!/BIRT|DEAT|PLAC|NOTE/.test(rootBlock!))
  assert.match(ged, /1 BIRT\r\n2 DATE \d{4}\r\n2 PLAC [^\r]+, USA|1 BIRT\r\n2 DATE \d{4}\r\n2 PLAC [^\r]+, Germany/)
})
