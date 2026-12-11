export type KinSex = 'M' | 'F' | 'U'
export type KinEdge = { id?: string; fromId: string; toId: string; kind: 'parent_of' | 'spouse_of'; confidence?: number; status?: string }
export type KinPerson = { id: string; sex: KinSex }

type Link = { id: string; edgeId: string; confidence: number }

/** Adjacency built once per tree; rejected edges are left out. */
export class KinGraph {
  readonly parents = new Map<string, Link[]>()
  readonly children = new Map<string, Link[]>()
  readonly spouses = new Map<string, Link[]>()
  readonly sex = new Map<string, KinSex>()
  private indexed: { ids: string[]; index: Map<string, number>; up: Int32Array[]; down: Int32Array[]; side: Int32Array[]; upLink: Link[][]; downLink: Link[][]; sideLink: Link[][] } | null = null

  constructor(persons: readonly KinPerson[], edges: readonly KinEdge[]) {
    for (const person of persons) this.sex.set(person.id, person.sex)
    const push = (map: Map<string, Link[]>, key: string, link: Link) => { const list = map.get(key); if (list) list.push(link); else map.set(key, [link]) }
    for (const edge of edges) {
      if (edge.status === 'rejected' || edge.fromId === edge.toId) continue
      const edgeId = edge.id ?? `${edge.fromId}>${edge.toId}`
      const confidence = edge.confidence ?? 1
      if (edge.kind === 'parent_of') {
        push(this.parents, edge.toId, { id: edge.fromId, edgeId, confidence })
        push(this.children, edge.fromId, { id: edge.toId, edgeId, confidence })
      } else {
        push(this.spouses, edge.fromId, { id: edge.toId, edgeId, confidence })
        push(this.spouses, edge.toId, { id: edge.fromId, edgeId, confidence })
      }
    }
  }

  parentIds(id: string) { return (this.parents.get(id) ?? []).map(link => link.id) }
  childIds(id: string) { return (this.children.get(id) ?? []).map(link => link.id) }
  spouseIds(id: string) { return (this.spouses.get(id) ?? []).map(link => link.id) }
  sexOf(id: string): KinSex { return this.sex.get(id) ?? 'U' }

  /** Integer-indexed adjacency for the hot breadth-first search, built once. */
  compact() {
    if (this.indexed) return this.indexed
    const ids = [...new Set([...this.sex.keys(), ...this.parents.keys(), ...this.children.keys(), ...this.spouses.keys()])]
    const index = new Map(ids.map((id, i) => [id, i]))
    const build = (map: Map<string, Link[]>) => {
      const links = ids.map(id => map.get(id) ?? [])
      return { arrays: links.map(list => Int32Array.from(list.map(link => index.get(link.id)!))), links }
    }
    const up = build(this.parents)
    const down = build(this.children)
    const side = build(this.spouses)
    this.indexed = { ids, index, up: up.arrays, down: down.arrays, side: side.arrays, upLink: up.links, downLink: down.links, sideLink: side.links }
    return this.indexed
  }
}

export type Step = 'up' | 'down' | 'spouse'
export type Segment = { u: number; d: number }

/** A path from the root to a person: the people visited, the step taken into each, and the edge used for it. */
export type KinPath = { nodes: string[]; steps: Step[]; edges: { id: string; confidence: number }[] }

export type Relation = {
  personId: string
  segments: Segment[]
  marriages: number
  generation: number
  path: KinPath
  label: string
  half: boolean
}

type Mode = 0 | 1
type State = { node: string; mode: Mode; m: number; u: number; d: number; dist: number; prev: State | null; step: Step | null; edge: Link | null }

export const MAX_MARRIAGES = 2

function* moves(graph: KinGraph, state: State, maxGen: number): Generator<[Link, Step, Mode, number, number, number]> {
  if (state.mode === 0 && state.u < maxGen) for (const link of graph.parents.get(state.node) ?? []) yield [link, 'up', 0, state.m, state.u + 1, state.d]
  if (state.d < maxGen) for (const link of graph.children.get(state.node) ?? []) yield [link, 'down', 1, state.m, state.u, state.d + 1]
  if (state.m < MAX_MARRIAGES && state.step !== 'spouse') for (const link of graph.spouses.get(state.node) ?? []) yield [link, 'spouse', 0, state.m + 1, 0, 0]
}

const keyOf = (node: string, mode: Mode, m: number) => `${node}|${mode}|${m}`

function pathOf(state: State): KinPath {
  const nodes: string[] = []
  const steps: Step[] = []
  const edges: { id: string; confidence: number }[] = []
  for (let cursor: State | null = state; cursor; cursor = cursor.prev) {
    nodes.push(cursor.node)
    if (cursor.step && cursor.edge) { steps.push(cursor.step); edges.push({ id: cursor.edge.edgeId, confidence: cursor.edge.confidence }) }
  }
  return { nodes: nodes.reverse(), steps: steps.reverse(), edges: edges.reverse() }
}

export function segmentsOf(steps: readonly Step[]): Segment[] {
  const segments: Segment[] = [{ u: 0, d: 0 }]
  for (const step of steps) {
    const current = segments[segments.length - 1]
    if (step === 'up') current.u++
    else if (step === 'down') current.d++
    else segments.push({ u: 0, d: 0 })
  }
  return segments
}

/** For a blood segment with u, d >= 1, whether the two lines meet in one person (half) rather than a couple (full). */
function isHalf(graph: KinGraph, path: KinPath, startIndex: number, segment: Segment) {
  if (segment.u < 1 || segment.d < 1) return false
  const top = startIndex + segment.u
  const left = path.nodes[top - 1]
  const right = path.nodes[top + 1]
  if (left == null || right == null) return false
  const a = new Set(graph.parentIds(left))
  return graph.parentIds(right).filter(id => a.has(id)).length < 2
}

function halfFlags(graph: KinGraph, path: KinPath, segments: Segment[]) {
  const flags: boolean[] = []
  let index = 0
  for (let i = 0; i < segments.length; i++) {
    flags.push(isHalf(graph, path, index, segments[i]))
    index += segments[i].u + segments[i].d + 1
  }
  return flags
}

/** One breadth-first search from the root, O(N + E): the shortest relationship to everyone reachable. Paths and labels are worked out on first read. */
export function relationshipsFrom(graph: KinGraph, rootId: string, maxGen = 30): Map<string, Relation> {
  const out = new Map<string, Relation>()
  const g = graph.compact()
  const root = g.index.get(rootId)
  if (root === undefined) return out
  const n = g.ids.length
  const seen = new Uint8Array(n * 6)
  const best = new Int32Array(n).fill(-1)
  const cap = n * 6 + 1
  const node = new Int32Array(cap), mode = new Uint8Array(cap), mar = new Uint8Array(cap), up = new Int16Array(cap), down = new Int16Array(cap), gen = new Int16Array(cap), prev = new Int32Array(cap)
  const step = new Uint8Array(cap)
  const link: (Link | null)[] = new Array(cap)
  let count = 0
  const push = (nd: number, md: number, m: number, u: number, d: number, gn: number, pv: number, st: number, ln: Link | null) => {
    node[count] = nd; mode[count] = md; mar[count] = m; up[count] = u; down[count] = d; gen[count] = gn; prev[count] = pv; step[count] = st; link[count] = ln
    if (best[nd] < 0) best[nd] = count
    return count++
  }
  seen[root * 6] = 1
  push(root, 0, 0, 0, 0, 0, -1, 0, null)
  let head = 0
  while (head < count) {
    const levelEnd = count
    for (let pass = 0; pass <= MAX_MARRIAGES; pass++) {
      for (let i = head; i < levelEnd; i++) {
        if (mar[i] !== pass) continue
        const at = node[i], m = mar[i], u = up[i], d = down[i]
        if (mode[i] === 0 && u < maxGen) {
          const list = g.up[at]
          for (let k = 0; k < list.length; k++) {
            const to = list[k]
            const key = to * 6 + m
            if (to === root || seen[key]) continue
            seen[key] = 1
            push(to, 0, m, u + 1, d, gen[i] - 1, i, 1, g.upLink[at][k])
          }
        }
        if (d < maxGen) {
          const list = g.down[at]
          for (let k = 0; k < list.length; k++) {
            const to = list[k]
            const key = to * 6 + 3 + m
            if (to === root || seen[key]) continue
            seen[key] = 1
            push(to, 1, m, u, d + 1, gen[i] + 1, i, 2, g.downLink[at][k])
          }
        }
        if (m < MAX_MARRIAGES && step[i] !== 3) {
          const list = g.side[at]
          for (let k = 0; k < list.length; k++) {
            const to = list[k]
            const key = to * 6 + m + 1
            if (to === root || seen[key]) continue
            seen[key] = 1
            push(to, 0, m + 1, 0, 0, gen[i], i, 3, g.sideLink[at][k])
          }
        }
      }
    }
    head = levelEnd
  }
  const context: SearchContext = { graph, rootId, ids: g.ids, node, prev, step, link }
  for (let id = 0; id < n; id++) {
    const state = best[id]
    if (state >= 0) out.set(g.ids[id], new LazyRelation(context, state, g.ids[id], gen[state]))
  }
  return out
}

type SearchContext = { graph: KinGraph; rootId: string; ids: string[]; node: Int32Array; prev: Int32Array; step: Uint8Array; link: (Link | null)[] }
const STEP_NAMES: Step[] = ['up', 'up', 'down', 'spouse']

class LazyRelation implements Relation {
  private cache: { path: KinPath; segments: Segment[]; halves: boolean[] } | null = null
  private text: string | null = null
  constructor(private context: SearchContext, private state: number, readonly personId: string, readonly generation: number) {}

  private compute() {
    if (this.cache) return this.cache
    const { ids, node, prev, step, link, graph } = this.context
    const nodes: string[] = []
    const steps: Step[] = []
    const edges: { id: string; confidence: number }[] = []
    for (let cursor = this.state; cursor >= 0; cursor = prev[cursor]) {
      nodes.push(ids[node[cursor]])
      const ln = link[cursor]
      if (ln) { steps.push(STEP_NAMES[step[cursor]]); edges.push({ id: ln.edgeId, confidence: ln.confidence }) }
    }
    const path = { nodes: nodes.reverse(), steps: steps.reverse(), edges: edges.reverse() }
    const segments = segmentsOf(path.steps)
    this.cache = { path, segments, halves: halfFlags(graph, path, segments) }
    return this.cache
  }

  get marriages() { return this.compute().segments.length - 1 }
  get segments() { return this.compute().segments }
  get path() { return this.compute().path }
  get half() { return this.compute().halves.some(Boolean) }
  get label() {
    if (this.text === null) {
      const c = this.compute()
      this.text = this.personId === this.context.rootId ? 'Home person' : describe(c.segments, c.halves, this.context.graph.sexOf(this.personId), c.path, this.context.graph)
    }
    return this.text
  }
}

const ORDINALS = ['', '1st', '2nd', '3rd']
export const ordinal = (n: number) => n < 4 ? ORDINALS[n] : `${n}th`
const removedText = (n: number) => n === 0 ? '' : n === 1 ? ' once removed' : n === 2 ? ' twice removed' : ` ${n} times removed`
const greats = (n: number) => n <= 0 ? '' : n === 1 ? 'great-' : n === 2 ? 'great-great-' : `${n}× great-`
const word = (sex: KinSex, male: string, female: string, neutral: string) => sex === 'M' ? male : sex === 'F' ? female : neutral

/** Label for one blood segment: what a person `u` up and `d` down from the root is to the root. */
export function bloodLabel(u: number, d: number, sex: KinSex, half = false): string {
  const h = half ? 'half-' : ''
  if (u === 0 && d === 0) return 'self'
  if (d === 0) {
    const base = word(sex, 'father', 'mother', 'parent')
    if (u === 1) return base
    return `${greats(u - 2)}grand${base}`
  }
  if (u === 0) {
    const base = word(sex, 'son', 'daughter', 'child')
    if (d === 1) return base
    return `${greats(d - 2)}grand${base}`
  }
  if (u === 1 && d === 1) return h + word(sex, 'brother', 'sister', 'sibling')
  if (d === 1) {
    const base = word(sex, 'uncle', 'aunt', 'aunt or uncle')
    return h + (u === 2 ? base : `${greats(u - 2)}${base}`)
  }
  if (u === 1) {
    const base = word(sex, 'nephew', 'niece', 'niece or nephew')
    return h + (d === 2 ? base : `${greats(d - 3)}grand${base}`)
  }
  const degree = Math.min(u, d) - 1
  return `${half ? 'half ' : ''}${ordinal(degree)} cousin${removedText(Math.abs(u - d))}`
}

const sameSeg = (segment: Segment, u: number, d: number) => segment.u === u && segment.d === d

/** Joins blood-segment labels across marriages, naming the common patterns (in-laws, step relations, co-parents-in-law). */
export function describe(segments: Segment[], halves: boolean[], sex: KinSex, path?: KinPath, graph?: KinGraph): string {
  const blood = segments.filter(segment => segment.u || segment.d)
  if (segments.length === 1) return bloodLabel(segments[0].u, segments[0].d, sex, halves[0])
  const spouseWord = word(sex, 'husband', 'wife', 'spouse')
  if (!blood.length) return spouseWord
  if (segments.length === 2) {
    const [first, second] = segments
    if (sameSeg(first, 0, 0)) {
      if (sameSeg(second, 1, 1)) return word(sex, 'brother-in-law', 'sister-in-law', 'sibling-in-law')
      if (sameSeg(second, 0, 1)) return word(sex, 'stepson', 'stepdaughter', 'stepchild')
      if (second.d === 0) return `${bloodLabel(second.u, 0, sex)}-in-law`
      if (second.u === 0) return `step-${bloodLabel(0, second.d, sex)}`
      return `${bloodLabel(second.u, second.d, sex, halves[1])}-in-law`
    }
    if (sameSeg(second, 0, 0)) {
      if (sameSeg(first, 1, 1)) return word(sex, 'brother-in-law', 'sister-in-law', 'sibling-in-law')
      if (first.u === 0) return `${bloodLabel(0, first.d, sex)}-in-law`
      if (first.d === 0) return first.u === 1 ? word(sex, 'stepfather', 'stepmother', 'step-parent') : `step-${bloodLabel(first.u, 0, sex)}`
      if (first.d === 1) return `${word(sex, 'uncle', 'aunt', 'aunt or uncle')} by marriage`
      return `${bloodLabel(first.u, first.d, 'U', halves[0])}'s ${spouseWord}`
    }
    if (sameSeg(first, 0, 1) && sameSeg(second, 1, 0)) return word(sex, 'co-father-in-law', 'co-mother-in-law', 'co-parent-in-law')
    if (sameSeg(first, 1, 0) && sameSeg(second, 0, 1)) return word(sex, 'stepbrother', 'stepsister', 'stepsibling')
  }
  const names = path?.nodes ?? []
  let index = 0
  const parts: string[] = []
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    index += segment.u + segment.d
    const last = i === segments.length - 1
    const label = last ? bloodLabel(segment.u, segment.d, sex, halves[i]) : bloodLabel(segment.u, segment.d, graph?.sexOf(names[index]) ?? 'U', halves[i])
    if (segment.u || segment.d) parts.push(label)
    if (!last) { parts.push('spouse'); index += 1 }
  }
  return parts.reverse().map((part, i) => i === 0 ? part : `the ${part}`).join(' of ') + ' of the home person'
}

export type PathResult = {
  path: KinPath
  segments: Segment[]
  label: string
  reverseLabel: string
  half: boolean
  commonAncestors: string[]
  weakest: { edgeId: string; confidence: number } | null
}

/**
 * Every distinct shortest connection between a and b, up to `maxGen` generations up or down per segment. Paths that
 * differ only by which member of an ancestral couple they pass through are one full relationship; distinct couples
 * (double cousins, pedigree collapse) stay separate.
 */
export function pathsBetween(graph: KinGraph, a: string, b: string, maxGen = 12, limit = 24): PathResult[] {
  if (a === b) return []
  type Pred = { key: string; step: Step; edge: Link }
  type Entry = { state: State; preds: Pred[] }
  const fullKey = (state: Pick<State, 'node' | 'mode' | 'm' | 'u' | 'd'>) => `${state.node}|${state.mode}|${state.m}|${state.u}|${state.d}`
  const startState: State = { node: a, mode: 0, m: 0, u: 0, d: 0, dist: 0, prev: null, step: null, edge: null }
  const entries = new Map<string, Entry>([[fullKey(startState), { state: startState, preds: [] }]])
  const settled = new Set<string>([keyOf(a, 0, 0)])
  let frontier = [fullKey(startState)]
  let targets: string[] = []
  while (frontier.length && !targets.length) {
    const next = new Map<string, Entry>()
    for (const key of frontier) {
      const { state } = entries.get(key)!
      for (const [link, step, mode, m, u, d] of moves(graph, state, maxGen)) {
        if (link.id === a || settled.has(keyOf(link.id, mode, m))) continue
        const child: State = { node: link.id, mode, m, u, d, dist: state.dist + 1, prev: null, step, edge: link }
        const childKey = fullKey(child)
        const entry = next.get(childKey)
        if (entry) entry.preds.push({ key, step, edge: link })
        else next.set(childKey, { state: child, preds: [{ key, step, edge: link }] })
      }
    }
    for (const [key, entry] of next) { entries.set(key, entry); settled.add(keyOf(entry.state.node, entry.state.mode, entry.state.m)) }
    frontier = [...next.keys()]
    targets = frontier.filter(key => entries.get(key)!.state.node === b)
  }
  const raw: KinPath[] = []
  const walk = (key: string, suffix: KinPath) => {
    if (raw.length >= limit * 4) return
    const entry = entries.get(key)!
    const nodes = [entry.state.node, ...suffix.nodes]
    if (!entry.preds.length) { raw.push({ nodes, steps: suffix.steps, edges: suffix.edges }); return }
    for (const pred of entry.preds) walk(pred.key, { nodes, steps: [pred.step, ...suffix.steps], edges: [{ id: pred.edge.edgeId, confidence: pred.edge.confidence }, ...suffix.edges] })
  }
  for (const key of targets) walk(key, { nodes: [], steps: [], edges: [] })
  const groups = new Map<string, KinPath[]>()
  for (const path of raw) {
    const segments = segmentsOf(path.steps)
    let index = 0
    const masked = [...path.nodes]
    for (const segment of segments) {
      if (segment.u && segment.d) masked[index + segment.u] = '*' + coupleKey(graph, path.nodes[index + segment.u], path.nodes[index + segment.u - 1], path.nodes[index + segment.u + 1])
      index += segment.u + segment.d + 1
    }
    const key = masked.join('>')
    const list = groups.get(key)
    if (list) list.push(path)
    else groups.set(key, [path])
  }
  const results: PathResult[] = []
  for (const paths of groups.values()) {
    const path = paths[0]
    const segments = segmentsOf(path.steps)
    const halves = halfFlags(graph, path, segments)
    const commonAncestors = new Set<string>()
    for (const option of paths) {
      let index = 0
      for (const segment of segmentsOf(option.steps)) {
        if (segment.u && segment.d) commonAncestors.add(option.nodes[index + segment.u])
        else if (segment.u && !segment.d) commonAncestors.add(option.nodes[index + segment.u])
        index += segment.u + segment.d + 1
      }
    }
    const weakest = path.edges.reduce<{ edgeId: string; confidence: number } | null>((low, edge) => !low || edge.confidence < low.confidence ? { edgeId: edge.id, confidence: edge.confidence } : low, null)
    const reversed = reversePath(path)
    const reverseSegments = segmentsOf(reversed.steps)
    results.push({
      path,
      segments,
      half: halves.some(Boolean),
      label: describe(segments, halves, graph.sexOf(b), path, graph),
      reverseLabel: describe(reverseSegments, halfFlags(graph, reversed, reverseSegments), graph.sexOf(a), reversed, graph),
      commonAncestors: [...commonAncestors],
      weakest,
    })
    if (results.length >= limit) break
  }
  return results
}

function coupleKey(graph: KinGraph, top: string, left: string | undefined, right: string | undefined) {
  if (!left || !right) return top
  const shared = graph.parentIds(left).filter(id => graph.parentIds(right).includes(id))
  return shared.length >= 2 ? shared.sort().join('+') : top
}

function reversePath(path: KinPath): KinPath {
  const flip: Record<Step, Step> = { up: 'down', down: 'up', spouse: 'spouse' }
  return { nodes: [...path.nodes].reverse(), steps: [...path.steps].reverse().map(step => flip[step]), edges: [...path.edges].reverse() }
}

/** Ancestors of a person with their generation depth, up to maxGen. */
export function ancestorDepths(graph: KinGraph, id: string, maxGen = 12) {
  const depths = new Map<string, number>()
  let frontier = [id]
  for (let depth = 1; depth <= maxGen && frontier.length; depth++) {
    const next: string[] = []
    for (const node of frontier) for (const parent of graph.parentIds(node)) {
      if (depths.has(parent)) continue
      depths.set(parent, depth)
      next.push(parent)
    }
    frontier = next
  }
  return depths
}

/** Lowest common ancestors of a and b: shared ancestors none of whose children on the way down are also shared. */
export function lowestCommonAncestors(graph: KinGraph, a: string, b: string, maxGen = 12) {
  const left = ancestorDepths(graph, a, maxGen)
  const right = ancestorDepths(graph, b, maxGen)
  if (left.has(b)) left.delete(b)
  const common = [...left.keys()].filter(id => right.has(id) || id === b)
  const commonSet = new Set(common)
  return common.filter(id => !graph.childIds(id).some(child => commonSet.has(child) && (left.has(child) || child === a) && (right.has(child) || child === b)))
}
