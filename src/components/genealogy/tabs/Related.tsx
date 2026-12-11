import { useMemo, useState } from 'react'
import { ArrowLeftRight, Route, X } from 'lucide-react'
import { KinGraph, pathsBetween, relationshipsFrom, type PathResult } from '../../../lib/genealogy/kinship'
import { computeLayout } from '../../../lib/genealogy/layout'
import { lifespan, type TreeSnapshot } from '../../../lib/genealogy/types'
import { PersonSearch } from '../PersonSearch'
import { TreeChart } from '../TreeChart/TreeChart'
import { personNames, useCardData, useGraph } from '../TreeChart/model'
import type { TreeApi } from '../useTree'

const STEP_WORDS = { up: 'child of', down: 'parent of', spouse: 'spouse of' } as const

function sourceCounts(snapshot: TreeSnapshot) {
  const counts = new Map<string, Set<string>>()
  const add = (personId: string, sourceId: string | null) => { if (sourceId) counts.set(personId, (counts.get(personId) ?? new Set()).add(sourceId)) }
  for (const event of snapshot.events) add(event.personId, event.sourceId)
  for (const item of snapshot.evidence) add(item.subjectId, item.sourceId)
  return counts
}

function Picked({ snapshot, id, label, onClear }: { snapshot: TreeSnapshot; id: string | null; label: string; onClear: () => void }) {
  const person = id ? snapshot.persons.find(item => item.id === id) : null
  return <p className="gn-picked">
    <strong>{label}:</strong> {person ? <>{personNames(person).name} <span className="gn-muted">{lifespan(person)}</span> <button type="button" className="gn-icon" onClick={onClear} aria-label={`Clear ${label}`}><X size={13}/></button></> : <span className="gn-muted">not chosen yet</span>}
  </p>
}

/** The people on the chosen paths only, laid out from person A, with the common ancestors highlighted. */
function PathChart({ snapshot, result, from }: { snapshot: TreeSnapshot; result: PathResult; from: string }) {
  const ids = useMemo(() => new Set(result.path.nodes), [result])
  const sub = useMemo<TreeSnapshot>(() => ({ ...snapshot, persons: snapshot.persons.filter(person => ids.has(person.id)), edges: snapshot.edges.filter(edge => ids.has(edge.fromId) && ids.has(edge.toId)) }), [snapshot, ids])
  const graph = useGraph(sub)
  const relations = useMemo(() => relationshipsFrom(graph, from), [graph, from])
  const cards = useCardData(sub, relations)
  const layout = useMemo(() => {
    const birth = new Map(sub.persons.map(person => [person.id, person.birthYear]))
    return computeLayout({ graph, rootId: from, relations, birthYear: id => birth.get(id) ?? null, candidateEdges: new Set(sub.edges.filter(edge => edge.status === 'candidate').map(edge => edge.id)) })
  }, [sub, graph, relations, from])
  const [focus, setFocus] = useState<string | null>(from)
  const common = useMemo(() => new Set(result.commonAncestors), [result])
  return <TreeChart layout={layout} graph={graph} relations={relations} cards={cards} rootId={from} focusId={focus} onFocus={setFocus} onPivot={setFocus} onOpen={setFocus} compact highlight={common} label="People on this connection"/>
}

/** Tab 2: how two people are related, every distinct shortest path, both ways. */
export function Related({ api }: { api: TreeApi }) {
  const snapshot = api.snapshot!
  const [a, setA] = useState<string | null>(snapshot.tree.rootPersonId)
  const [b, setB] = useState<string | null>(null)
  const [results, setResults] = useState<{ a: string; b: string; paths: PathResult[] } | null>(null)
  const [shown, setShown] = useState(0)
  const graph = useMemo(() => new KinGraph(snapshot.persons, snapshot.edges), [snapshot])
  const counts = useMemo(() => sourceCounts(snapshot), [snapshot])
  const byId = useMemo(() => new Map(snapshot.persons.map(person => [person.id, person])), [snapshot])
  const edgeById = useMemo(() => new Map(snapshot.edges.map(edge => [edge.id, edge])), [snapshot])
  const name = (id: string) => { const person = byId.get(id); return person ? personNames(person).name : 'Unknown' }

  function run() {
    if (!a || !b) return
    setResults({ a, b, paths: a === b ? [] : pathsBetween(graph, a, b, 12, 8) })
    setShown(0)
  }

  const current = results?.paths[shown]
  return <div className="gn-related">
    <div className="gn-related-pickers">
      <section aria-label="Person A"><Picked snapshot={snapshot} id={a} label="Person A" onClear={() => setA(null)}/><PersonSearch snapshot={snapshot} onPick={setA} title="Find person A"/></section>
      <section aria-label="Person B"><Picked snapshot={snapshot} id={b} label="Person B" onClear={() => setB(null)}/><PersonSearch snapshot={snapshot} onPick={setB} title="Find person B"/></section>
    </div>
    <div className="gn-explorer-bar">
      <button type="button" className="gn-button" disabled={!a || !b} onClick={run}><Route size={14}/>Run</button>
      <button type="button" className="gn-button ghost" disabled={!a && !b} onClick={() => { setA(b); setB(a); setResults(null) }}><ArrowLeftRight size={14}/>Swap</button>
    </div>
    {!results && <div className="gn-empty"><p>Choose two people and press Run to see every way they are related.</p></div>}
    {results && results.a === results.b && <div className="gn-empty"><p>Those are the same person.</p></div>}
    {results && results.a !== results.b && !results.paths.length && <div className="gn-empty"><h2>No connection found</h2><p>{name(results.a)} and {name(results.b)} are not connected within twelve generations in this tree, through blood or up to two marriages.</p></div>}
    {results && results.paths.length > 0 && <div className="gn-related-results">
      <ol className="gn-path-list" aria-label="Connections">
        {results.paths.map((path, index) => <li key={path.path.nodes.join('>') + index}>
          <button type="button" className={index === shown ? 'is-active' : ''} aria-pressed={index === shown} onClick={() => setShown(index)}>
            <strong>{name(results.b)} is {name(results.a)}'s {path.label}</strong>
            <span>{name(results.a)} is {name(results.b)}'s {path.reverseLabel}</span>
            {path.commonAncestors.length > 0 && <small>Common ancestors: {path.commonAncestors.map(name).join(' and ')}</small>}
            {path.weakest && <small>Weakest link: {Math.round(path.weakest.confidence * 100)}% {edgeById.get(path.weakest.edgeId)?.status === 'candidate' ? '(unconfirmed)' : ''}</small>}
          </button>
        </li>)}
      </ol>
      {current && <div className="gn-stack">
        <ol className="gn-hops" aria-label="Each step with its evidence">
          {current.path.steps.map((step, index) => {
            const from = current.path.nodes[index]
            const to = current.path.nodes[index + 1]
            const edge = edgeById.get(current.path.edges[index]?.id ?? '')
            return <li key={index}>
              <span>{name(from)} is the {STEP_WORDS[step]} {name(to)}</span>
              <small className="gn-muted">{edge ? `${edge.status === 'confirmed' ? 'confirmed' : 'unconfirmed'} link, ${Math.round(edge.confidence * 100)}%` : 'link'} · {counts.get(to)?.size ?? 0} sources for {name(to)}</small>
            </li>
          })}
        </ol>
        <PathChart snapshot={snapshot} result={current} from={results.a}/>
      </div>}
    </div>}
  </div>
}
