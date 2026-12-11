import type { KinGraph, Relation } from './kinship'

export const CARD_WIDTH = 220
export const CARD_HEIGHT = 280
export const CARD_GAP = 30
export const SLOT = CARD_WIDTH + CARD_GAP
export const LANE_GAP = 320

export type LayoutView = 'swimlane' | 'ancestors' | 'descendants'
export type LayoutNode = { id: string; x: number; y: number; lane: number }
export type LayoutLink = { kind: 'parent' | 'spouse'; from: string; to: string; edgeId: string; candidate: boolean; via?: string }
export type Layout = { nodes: Map<string, LayoutNode>; links: LayoutLink[]; bounds: { minX: number; maxX: number; minY: number; maxY: number } }

export type LayoutInput = {
  graph: KinGraph
  rootId: string
  relations: Map<string, Relation>
  birthYear: (id: string) => number | null
  candidateEdges?: ReadonlySet<string>
  view?: LayoutView
  maxNodes?: number
}

type Contour = { left: number[]; right: number[] }

/** Lane packing: sorted x positions per lane; `claim` takes the free slot nearest the wanted x. */
class Lanes {
  private lanes = new Map<number, number[]>()
  claim(lane: number, wanted: number) {
    const list = this.lanes.get(lane) ?? []
    this.lanes.set(lane, list)
    const free = (x: number) => {
      let lo = 0
      let hi = list.length
      while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < x) lo = mid + 1; else hi = mid }
      const before = list[lo - 1]
      const after = list[lo]
      return (before === undefined || x - before >= SLOT - 0.01) && (after === undefined || after - x >= SLOT - 0.01)
    }
    let x = wanted
    if (!free(x)) {
      let best = Infinity
      for (const taken of list) for (const option of [taken - SLOT, taken + SLOT]) {
        if (Math.abs(option - wanted) < Math.abs(best - wanted) && free(option)) best = option
      }
      x = best
    }
    let lo = 0
    while (lo < list.length && list[lo] < x) lo++
    list.splice(lo, 0, x)
    return x
  }
}

function merge(contour: Contour, other: Contour, shift: number) {
  for (let i = 0; i < other.left.length; i++) {
    const left = other.left[i] + shift
    const right = other.right[i] + shift
    if (i < contour.left.length) { contour.left[i] = Math.min(contour.left[i], left); contour.right[i] = Math.max(contour.right[i], right) }
    else { contour.left.push(left); contour.right.push(right) }
  }
}

function separation(a: Contour, b: Contour) {
  let needed = 0
  for (let i = 0; i < Math.min(a.right.length, b.left.length); i++) needed = Math.max(needed, a.right[i] - b.left[i] + SLOT)
  return needed
}

/**
 * Pedigree (ancestors) laid out as a tidy binary tree, father's side left and mother's right: each subtree is placed
 * by its contour and a person sits midway over their parents. Returns x offsets relative to the root.
 */
function pedigree(graph: KinGraph, rootId: string, sexOf: (id: string) => string, limit: number) {
  const offsets = new Map<string, number>()
  const seen = new Set<string>()
  const layout = (id: string, depth: number): { contour: Contour; place: Map<string, number> } => {
    seen.add(id)
    const parents = depth >= limit ? [] : graph.parentIds(id).filter(parent => !seen.has(parent))
    parents.sort((a, b) => (sexOf(a) === 'M' ? 0 : sexOf(a) === 'F' ? 2 : 1) - (sexOf(b) === 'M' ? 0 : sexOf(b) === 'F' ? 2 : 1))
    const subtrees = parents.map(parent => layout(parent, depth + 1))
    const place = new Map<string, number>([[id, 0]])
    const contour: Contour = { left: [0], right: [0] }
    if (!subtrees.length) return { contour, place }
    const shifts: number[] = [0]
    const combined: Contour = { left: [], right: [] }
    merge(combined, subtrees[0].contour, 0)
    for (let i = 1; i < subtrees.length; i++) {
      const shift = separation(combined, subtrees[i].contour)
      shifts.push(shift)
      merge(combined, subtrees[i].contour, shift)
    }
    const center = (shifts[0] + shifts[shifts.length - 1]) / 2
    subtrees.forEach((subtree, i) => { for (const [key, x] of subtree.place) place.set(key, x + shifts[i] - center) })
    contour.left.push(...combined.left.map(x => x - center))
    contour.right.push(...combined.right.map(x => x - center))
    return { contour, place }
  }
  const result = layout(rootId, 0)
  for (const [id, x] of result.place) offsets.set(id, x)
  return offsets
}

/**
 * Descendants laid out as a tidy tree of couples: a person and their spouses side by side, children (by birth year)
 * centred under them.
 */
function descendants(graph: KinGraph, rootId: string, birthYear: (id: string) => number | null, limit: number) {
  const place = new Map<string, number>()
  const seen = new Set<string>()
  const layout = (id: string, depth: number): { contour: Contour; place: Map<string, number> } => {
    seen.add(id)
    const spouses = graph.spouseIds(id).filter(spouse => !seen.has(spouse))
    for (const spouse of spouses) seen.add(spouse)
    const local = new Map<string, number>([[id, 0]])
    spouses.forEach((spouse, i) => local.set(spouse, (i + 1) * SLOT))
    const width = spouses.length * SLOT
    const contour: Contour = { left: [0], right: [width] }
    const children = depth >= limit ? [] : graph.childIds(id).filter(child => !seen.has(child))
    children.sort((a, b) => (birthYear(a) ?? 9999) - (birthYear(b) ?? 9999))
    if (!children.length) return { contour, place: local }
    const subtrees = children.map(child => layout(child, depth + 1))
    const shifts: number[] = [0]
    const combined: Contour = { left: [], right: [] }
    merge(combined, subtrees[0].contour, 0)
    for (let i = 1; i < subtrees.length; i++) {
      const shift = separation(combined, subtrees[i].contour)
      shifts.push(shift)
      merge(combined, subtrees[i].contour, shift)
    }
    const childrenCenter = (shifts[0] + shifts[shifts.length - 1] + subtrees[subtrees.length - 1].contour.right[0]) / 2
    const offset = width / 2 - childrenCenter
    subtrees.forEach((subtree, i) => { for (const [key, x] of subtree.place) local.set(key, x + shifts[i] + offset) })
    contour.left.push(...combined.left.map(x => x + offset))
    contour.right.push(...combined.right.map(x => x + offset))
    return { contour, place: local }
  }
  const result = layout(rootId, 0)
  for (const [id, x] of result.place) place.set(id, x)
  return place
}

/**
 * Swimlane layout around the home person. Lane = generation (d - u summed over the path), so spouses share their
 * partner's lane. Direct ancestors are a tidy pedigree (father's side left), the home person's descendants a tidy
 * tree of couples, and everyone else (siblings, cousins, in-laws) takes the free slot nearest the relative they are
 * reached through, in order of closeness. Lanes are LANE_GAP apart.
 */
export function computeLayout(input: LayoutInput): Layout {
  const { graph, rootId, relations, birthYear } = input
  const view = input.view ?? 'swimlane'
  const maxNodes = input.maxNodes ?? 5000
  const nodes = new Map<string, LayoutNode>()
  const lanes = new Lanes()
  const put = (id: string, lane: number, wanted: number) => {
    if (nodes.has(id) || nodes.size >= maxNodes) return
    const x = lanes.claim(lane, wanted)
    nodes.set(id, { id, x, y: lane * LANE_GAP, lane })
  }
  const rootRelation = relations.get(rootId)
  if (!rootRelation) return { nodes, links: [], bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 } }
  const ancestorOffsets = view === 'descendants' ? new Map([[rootId, 0]]) : pedigree(graph, rootId, id => graph.sexOf(id), 12)
  const descendantOffsets = view === 'ancestors' ? new Map([[rootId, 0]]) : descendants(graph, rootId, birthYear, 12)
  const ancestorsByLane = [...ancestorOffsets.keys()].sort((a, b) => (relations.get(b)?.generation ?? 0) - (relations.get(a)?.generation ?? 0))
  put(rootId, 0, 0)
  for (const id of ancestorsByLane) if (id !== rootId) put(id, relations.get(id)?.generation ?? 0, ancestorOffsets.get(id) ?? 0)
  for (const [id, x] of descendantOffsets) if (id !== rootId && relations.has(id)) put(id, relations.get(id)!.generation, x)
  if (view === 'swimlane') {
    const rest = [...relations.values()].filter(relation => !nodes.has(relation.personId)).sort((a, b) => a.path.steps.length - b.path.steps.length || (birthYear(a.personId) ?? 9999) - (birthYear(b.personId) ?? 9999))
    const rootBirth = birthYear(rootId)
    for (const relation of rest) {
      const steps = relation.path.steps
      const anchorId = relation.path.nodes[relation.path.nodes.length - 2]
      const anchor = anchorId ? nodes.get(anchorId) : undefined
      let wanted = anchor?.x ?? 0
      const last = steps[steps.length - 1]
      if (last === 'spouse') wanted += SLOT
      else if (last === 'up') wanted += graph.sexOf(relation.personId) === 'F' ? SLOT / 2 : -SLOT / 2
      else if (relation.generation === 0 && relation.segments.length === 1 && relation.segments[0].u === 1) {
        const year = birthYear(relation.personId)
        wanted = (nodes.get(rootId)?.x ?? 0) + (year != null && rootBirth != null && year < rootBirth ? -SLOT : SLOT * 2)
      }
      put(relation.personId, relation.generation, wanted)
    }
  } else if (view === 'ancestors') {
    for (const id of [...nodes.keys()]) for (const spouse of graph.spouseIds(id)) if (relations.has(spouse) && !nodes.has(spouse) && ancestorOffsets.has(spouse)) put(spouse, nodes.get(id)!.lane, nodes.get(id)!.x + SLOT)
  }
  const links: LayoutLink[] = []
  const candidate = input.candidateEdges ?? new Set<string>()
  for (const id of nodes.keys()) {
    for (const link of graph.children.get(id) ?? []) if (nodes.has(link.id)) links.push({ kind: 'parent', from: id, to: link.id, edgeId: link.edgeId, candidate: candidate.has(link.edgeId) })
    for (const link of graph.spouses.get(id) ?? []) if (nodes.has(link.id) && id < link.id) links.push({ kind: 'spouse', from: id, to: link.id, edgeId: link.edgeId, candidate: candidate.has(link.edgeId) })
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const node of nodes.values()) {
    minX = Math.min(minX, node.x - CARD_WIDTH / 2); maxX = Math.max(maxX, node.x + CARD_WIDTH / 2)
    minY = Math.min(minY, node.y - CARD_HEIGHT / 2); maxY = Math.max(maxY, node.y + CARD_HEIGHT / 2)
  }
  return { nodes, links, bounds: { minX, maxX, minY, maxY } }
}

/** Ids along the path from the home person to `id`, for hover highlighting. */
export function pathToRoot(relations: Map<string, Relation>, id: string) {
  return new Set(relations.get(id)?.path.nodes ?? [])
}

/** The neighbour to move to with the arrow keys: parent (up), child (down), sibling or spouse in the same lane (left/right). */
export function neighbour(layout: Layout, graph: KinGraph, id: string, key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight') {
  const node = layout.nodes.get(id)
  if (!node) return null
  const closest = (ids: string[]) => ids.map(other => layout.nodes.get(other)).filter((item): item is LayoutNode => !!item).sort((a, b) => Math.abs(a.x - node.x) - Math.abs(b.x - node.x))[0]?.id ?? null
  if (key === 'ArrowUp') return closest(graph.parentIds(id))
  if (key === 'ArrowDown') return closest(graph.childIds(id))
  const sameLane = [...layout.nodes.values()].filter(other => other.lane === node.lane && other.id !== id && (key === 'ArrowLeft' ? other.x < node.x : other.x > node.x))
  sameLane.sort((a, b) => Math.abs(a.x - node.x) - Math.abs(b.x - node.x))
  return sameLane[0]?.id ?? null
}
