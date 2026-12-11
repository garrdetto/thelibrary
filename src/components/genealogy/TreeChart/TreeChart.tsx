import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { Minus, Plus, Scan } from 'lucide-react'
import type { KinGraph, Relation } from '../../../lib/genealogy/kinship'
import { CARD_HEIGHT, CARD_WIDTH, LANE_GAP, neighbour, pathToRoot, type Layout } from '../../../lib/genealogy/layout'
import { PersonCard, cardLevel, type CardData } from '../PersonCard'

type View = { x: number; y: number; k: number }
type Props = {
  layout: Layout
  graph: KinGraph
  relations: Map<string, Relation>
  cards: Map<string, CardData>
  rootId: string
  focusId: string | null
  onFocus: (id: string) => void
  onPivot: (id: string) => void
  onOpen: (id: string) => void
  svgRef?: RefObject<SVGSVGElement | null>
  label?: string
  compact?: boolean
  highlight?: ReadonlySet<string>
  renderAll?: boolean
}

const MIN_K = 0.06
const MAX_K = 2
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k))

function linkPath(layout: Layout, from: string, to: string, coParent: string | null) {
  const a = layout.nodes.get(from)!
  const b = layout.nodes.get(to)!
  const partner = coParent ? layout.nodes.get(coParent) : undefined
  const startX = partner && partner.lane === a.lane && Math.abs(partner.x - a.x) < CARD_WIDTH * 1.6 ? (a.x + partner.x) / 2 : a.x
  const startY = partner && startX !== a.x ? a.y : a.y + CARD_HEIGHT / 2
  const midY = b.y - CARD_HEIGHT / 2 - (LANE_GAP - CARD_HEIGHT) / 2
  return `M${startX},${startY} V${midY} H${b.x} V${b.y - CARD_HEIGHT / 2}`
}

/**
 * The swimlane chart: SVG with pan (drag), zoom (wheel, pinch, buttons, + and -), viewport culling, cards that shrink
 * to silhouettes and then dots as you zoom out, a 400 ms glide when the home person changes (instant with reduced
 * motion), the path to the home person highlighted on hover, and arrow-key navigation.
 */
export function TreeChart({ layout, graph, relations, cards, rootId, focusId, onFocus, onPivot, onOpen, svgRef, label = 'Family tree', compact = false, highlight, renderAll = false }: Props) {
  const ownRef = useRef<SVGSVGElement | null>(null)
  const ref = svgRef ?? ownRef
  const [size, setSize] = useState({ w: 900, h: 600 })
  const [view, setView] = useState<View>({ x: 450, y: 300, k: compact ? 0.35 : 0.7 })
  const [gliding, setGliding] = useState(false)
  const [hover, setHover] = useState<string | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const drag = useRef<{ x: number; y: number; view: View; moved: number; person: string | null; pinch?: { distance: number; k: number; cx: number; cy: number } } | null>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(entries => {
      const rect = entries[0].contentRect
      setSize({ w: Math.max(200, rect.width), h: Math.max(200, rect.height) })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])

  const center = useCallback((id: string, k?: number) => {
    const node = layout.nodes.get(id)
    if (!node) return
    setView(current => { const scale = k ?? current.k; return { k: scale, x: size.w / 2 - node.x * scale, y: size.h / 2 - node.y * scale } })
  }, [layout, size])

  const fit = useCallback(() => {
    const { minX, maxX, minY, maxY } = layout.bounds
    if (!Number.isFinite(minX)) return
    const k = clampK(Math.min(size.w / (maxX - minX + 80), size.h / (maxY - minY + 80)))
    setView({ k, x: size.w / 2 - ((minX + maxX) / 2) * k, y: size.h / 2 - ((minY + maxY) / 2) * k })
  }, [layout, size])

  const lastRoot = useRef<string | null>(null)
  useEffect(() => {
    if (lastRoot.current === rootId) return
    const first = lastRoot.current === null
    lastRoot.current = rootId
    if (!first) { setGliding(true); window.setTimeout(() => setGliding(false), 420) }
    center(rootId)
  }, [rootId, center])

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top
      setView(current => {
        const k = clampK(current.k * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)))
        return { k, x: px - ((px - current.x) / current.k) * k, y: py - ((py - current.y) / current.k) * k }
      })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [ref])

  const zoomBy = (factor: number) => setView(current => {
    const k = clampK(current.k * factor)
    return { k, x: size.w / 2 - ((size.w / 2 - current.x) / current.k) * k, y: size.h / 2 - ((size.h / 2 - current.y) / current.k) * k }
  })

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    const person = (event.target as Element).closest?.('[data-person]')?.getAttribute('data-person') ?? null
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    event.currentTarget.setPointerCapture(event.pointerId)
    if (pointers.current.size === 2) {
      const [p, q] = [...pointers.current.values()]
      const rect = event.currentTarget.getBoundingClientRect()
      drag.current = { x: 0, y: 0, view, moved: 99, person: null, pinch: { distance: Math.hypot(p.x - q.x, p.y - q.y), k: view.k, cx: (p.x + q.x) / 2 - rect.left, cy: (p.y + q.y) / 2 - rect.top } }
    } else {
      drag.current = { x: event.clientX, y: event.clientY, view, moved: 0, person }
    }
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const state = drag.current
    if (!state || !pointers.current.has(event.pointerId)) {
      const target = (event.target as Element).closest?.('[data-person]')
      setHover(target?.getAttribute('data-person') ?? null)
      return
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (state.pinch && pointers.current.size >= 2) {
      const [p, q] = [...pointers.current.values()]
      const k = clampK(state.pinch.k * Math.hypot(p.x - q.x, p.y - q.y) / Math.max(1, state.pinch.distance))
      const { cx, cy } = state.pinch
      setView({ k, x: cx - ((cx - state.view.x) / state.view.k) * k, y: cy - ((cy - state.view.y) / state.view.k) * k })
      return
    }
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y
    state.moved = Math.max(state.moved, Math.hypot(dx, dy))
    if (state.moved > 4) setView({ ...state.view, x: state.view.x + dx, y: state.view.y + dy })
  }

  function onPointerUp(event: PointerEvent<SVGSVGElement>) {
    const state = drag.current
    pointers.current.delete(event.pointerId)
    if (pointers.current.size === 0) drag.current = null
    if (!state || state.moved > 4 || state.pinch) return
    const id = state.person
    if (!id) return
    onFocus(id)
    if (id !== rootId) onPivot(id)
  }

  function onKeyDown(event: KeyboardEvent<SVGSVGElement>) {
    const current = focusId ?? rootId
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const next = neighbour(layout, graph, current, event.key)
      if (next) {
        onFocus(next)
        const node = layout.nodes.get(next)!
        const sx = node.x * view.k + view.x
        const sy = node.y * view.k + view.y
        if (sx < 60 || sx > size.w - 60 || sy < 60 || sy > size.h - 60) center(next)
      }
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (current !== rootId) onPivot(current)
    } else if (event.key === ' ') {
      event.preventDefault()
      onOpen(current)
    } else if (event.key === '+' || event.key === '=') zoomBy(1.25)
    else if (event.key === '-') zoomBy(0.8)
    else if (event.key === 'Home') { event.preventDefault(); onFocus(rootId); center(rootId) }
  }

  const level = cardLevel(view.k)
  const margin = CARD_WIDTH
  const world = { minX: -view.x / view.k - margin, maxX: (size.w - view.x) / view.k + margin, minY: -view.y / view.k - margin, maxY: (size.h - view.y) / view.k + margin }
  const inView = (x: number, y: number) => renderAll || x >= world.minX && x <= world.maxX && y >= world.minY && y <= world.maxY
  const pathIds = useMemo(() => hover ? pathToRoot(relations, hover) : new Set<string>(), [hover, relations])

  const coParentOf = useMemo(() => {
    const map = new Map<string, string | null>()
    for (const link of layout.links) {
      if (link.kind !== 'parent') continue
      const others = graph.parentIds(link.to).filter(id => id !== link.from && layout.nodes.has(id))
      map.set(`${link.from}>${link.to}`, others.find(id => graph.spouseIds(link.from).includes(id)) ?? null)
    }
    return map
  }, [layout, graph])

  const visibleLinks = layout.links.filter(link => {
    const a = layout.nodes.get(link.from)!
    const b = layout.nodes.get(link.to)!
    return renderAll || !(Math.max(a.x, b.x) < world.minX || Math.min(a.x, b.x) > world.maxX || Math.max(a.y, b.y) < world.minY || Math.min(a.y, b.y) > world.maxY)
  })
  const drawnParents = new Set<string>()
  const visibleNodes = [...layout.nodes.values()].filter(node => inView(node.x, node.y))

  return <div className={`gn-chart${compact ? ' is-compact' : ''}`}>
    <svg
      ref={ref}
      className={`gn-chart-svg${gliding ? ' is-gliding' : ''}`}
      role="group"
      aria-roledescription="family tree chart"
      aria-label={`${label}. Arrow keys move between relatives, Enter makes the focused person the home person, Space opens their sources, plus and minus zoom.`}
      aria-activedescendant={focusId ? `gn-card-${focusId}` : undefined}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onKeyDown={onKeyDown}
      onDoubleClick={event => { const id = (event.target as Element).closest?.('[data-person]')?.getAttribute('data-person'); if (id) onOpen(id) }}
    >
      <g className="gn-viewport" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <g className="gn-links">
          {visibleLinks.map(link => {
            const highlighted = (pathIds.has(link.from) && pathIds.has(link.to)) || (!!highlight && highlight.has(link.from) && highlight.has(link.to))
            const className = `gn-link-line${link.candidate ? ' is-candidate' : ''}${highlighted ? ' is-path' : ''}`
            if (link.kind === 'spouse') {
              const a = layout.nodes.get(link.from)!
              const b = layout.nodes.get(link.to)!
              const [left, right] = a.x < b.x ? [a, b] : [b, a]
              return <line key={link.edgeId} className={className} x1={left.x + CARD_WIDTH / 2} y1={left.y} x2={right.x - CARD_WIDTH / 2} y2={right.y}/>
            }
            const coParent = coParentOf.get(`${link.from}>${link.to}`) ?? null
            const key = coParent ? `${[link.from, coParent].sort().join('+')}>${link.to}` : link.edgeId
            if (coParent && drawnParents.has(key) && !link.candidate) return null
            drawnParents.add(key)
            return <path key={link.edgeId} className={className} d={linkPath(layout, link.from, link.to, coParent)}/>
          })}
        </g>
        <g className="gn-cards">
          {visibleNodes.map(node => {
            const data = cards.get(node.id)
            if (!data) return null
            return <g key={node.id} className="gn-card-slot" style={{ transform: `translate(${node.x}px, ${node.y}px)` }}>
              <PersonCard data={data} x={0} y={0} level={level} root={node.id === rootId} focused={node.id === focusId} highlighted={pathIds.has(node.id) || !!highlight?.has(node.id)} domId={`gn-card-${node.id}`}/>
            </g>
          })}
        </g>
      </g>
    </svg>
    <div className="gn-chart-tools" role="toolbar" aria-label="Zoom">
      <button type="button" className="gn-icon" onClick={() => zoomBy(1.25)} aria-label="Zoom in"><Plus size={15}/></button>
      <button type="button" className="gn-icon" onClick={() => zoomBy(0.8)} aria-label="Zoom out"><Minus size={15}/></button>
      <button type="button" className="gn-icon" onClick={fit} aria-label="Fit the whole tree"><Scan size={15}/></button>
    </div>
    <p className="gn-chart-count gn-muted" aria-live="polite">{layout.nodes.size} people · showing {visibleNodes.length}</p>
  </div>
}
