import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bloodLabel, KinGraph, lowestCommonAncestors, pathsBetween, relationshipsFrom } from '../../src/lib/genealogy/kinship'
import { expectedLabels, kinshipEdges, kinshipPersons } from './fixtures/kinship-family'

const graph = new KinGraph(kinshipPersons, kinshipEdges)

test('the fixture family has about 60 people', () => {
  assert.ok(kinshipPersons.length >= 55 && kinshipPersons.length <= 70, String(kinshipPersons.length))
})

test('blood labels', () => {
  assert.equal(bloodLabel(1, 0, 'M'), 'father')
  assert.equal(bloodLabel(2, 0, 'F'), 'grandmother')
  assert.equal(bloodLabel(5, 0, 'U'), '3× great-grandparent')
  assert.equal(bloodLabel(0, 3, 'M'), 'great-grandson')
  assert.equal(bloodLabel(1, 1, 'F', true), 'half-sister')
  assert.equal(bloodLabel(3, 1, 'M'), 'great-uncle')
  assert.equal(bloodLabel(1, 3, 'F'), 'grandniece')
  assert.equal(bloodLabel(2, 2, 'U'), '1st cousin')
  assert.equal(bloodLabel(4, 6, 'U'), '3rd cousin twice removed')
  assert.equal(bloodLabel(5, 2, 'U'), '1st cousin 3 times removed')
  assert.equal(bloodLabel(3, 3, 'U', true), 'half 2nd cousin')
})

test('expected labels from the home person (relationshipsFrom) and between two people (pathsBetween)', () => {
  for (const [from, to, label] of expectedLabels) {
    const map = relationshipsFrom(graph, from)
    const paths = pathsBetween(graph, from, to)
    if (!label) {
      assert.equal(map.has(to), false, `${from} -> ${to} should be unrelated`)
      assert.equal(paths.length, 0)
      continue
    }
    assert.equal(map.get(to)?.label, label, `relationshipsFrom ${from} -> ${to}`)
    assert.ok(paths.some(path => path.label === label), `pathsBetween ${from} -> ${to}: ${paths.map(path => path.label).join(', ')}`)
  }
})

test('double first cousins show both couples; pedigree collapse shows both lines', () => {
  const double = pathsBetween(graph, 'K1', 'K2')
  assert.equal(double.length, 2)
  assert.ok(double.every(path => path.label === '1st cousin' && !path.half))
  assert.deepEqual(double.map(path => path.commonAncestors.sort().join('+')).sort(), ['DA+DB', 'EA+EB'])
  const collapse = pathsBetween(graph, 'CC', 'GA')
  assert.equal(collapse.length, 2)
  assert.ok(collapse.every(path => path.label === 'great-grandfather'))
  assert.deepEqual(lowestCommonAncestors(graph, 'K1', 'K2').sort(), ['DA', 'DB', 'EA', 'EB'])
})

test('half relationships when only one parent is shared, and the weakest link is reported', () => {
  const half = pathsBetween(graph, 'H1', 'H2')
  assert.equal(half.length, 1)
  assert.equal(half[0].half, true)
  const weak = pathsBetween(graph, 'X', 'H1')[0]
  assert.deepEqual(weak.weakest, { edgeId: 'pc-L3b-P', confidence: 0.6 })
  assert.equal(weak.label, '1st cousin once removed')
  assert.equal(weak.reverseLabel, '1st cousin once removed')
})

test('every pair is consistent in both directions', () => {
  const ids = kinshipPersons.map(person => person.id)
  for (const a of ids) {
    const from = relationshipsFrom(graph, a)
    for (const b of ids) {
      if (a === b) continue
      const forward = pathsBetween(graph, a, b)
      const backward = pathsBetween(graph, b, a)
      assert.equal(forward.length > 0, backward.length > 0, `${a} <-> ${b} reachability`)
      assert.equal(from.has(b), forward.length > 0, `${a} -> ${b} relationshipsFrom agrees`)
      if (!forward.length) continue
      assert.equal(forward[0].path.steps.length, backward[0].path.steps.length, `${a} <-> ${b} distance`)
      assert.equal(from.get(b)!.path.steps.length, forward[0].path.steps.length, `${a} -> ${b} shortest`)
      const labels = new Set(backward.map(path => path.label))
      for (const path of forward) assert.ok(labels.has(path.reverseLabel), `${a} -> ${b}: reverse ${path.reverseLabel} not in ${[...labels].join(', ')}`)
    }
  }
})

test('relationshipsFrom handles 20,000 people in well under a second', () => {
  const persons = [] as { id: string; sex: 'M' | 'F' }[]
  const edges = [] as { fromId: string; toId: string; kind: 'parent_of' | 'spouse_of' }[]
  let next = 0
  const make = () => { const id = `n${next++}`; persons.push({ id, sex: next % 2 ? 'M' : 'F' }); return id }
  let generation = [make()]
  while (persons.length < 20_000) {
    const children: string[] = []
    for (const parentId of generation) {
      const spouse = make()
      edges.push({ fromId: parentId, toId: spouse, kind: 'spouse_of' })
      for (let i = 0; i < 3 && persons.length < 20_000; i++) {
        const child = make()
        edges.push({ fromId: parentId, toId: child, kind: 'parent_of' }, { fromId: spouse, toId: child, kind: 'parent_of' })
        children.push(child)
      }
    }
    generation = children
  }
  const big = new KinGraph(persons, edges)
  const started = performance.now()
  const map = relationshipsFrom(big, generation[generation.length - 1])
  const elapsed = performance.now() - started
  assert.ok(map.size > 10_000)
  assert.ok(elapsed < 1000, `${elapsed.toFixed(0)} ms`)
})
