import { useEffect, useMemo, useState } from 'react'
import { LoaderCircle, Pause, Play } from 'lucide-react'
import { geoAlbersUsa, geoNaturalEarth1, geoPath, type GeoProjection } from 'd3-geo'
import { feature, mesh } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import type { FeatureCollection, Geometry } from 'geojson'
import { atYear, MAP_START_YEAR, mapData, surnameColour, type Branch } from '../../../lib/genealogy/mapdata'
import { currentYearNow } from '../../../lib/genealogy/living'
import { useGraph, useRelations } from '../TreeChart/model'
import type { TreeApi } from '../useTree'

type Atlas = { world: FeatureCollection<Geometry>; states: Geometry }
type Status = { state: 'loading' } | { state: 'error' } | { state: 'ready'; atlas: Atlas }

const WIDTH = 960
const HEIGHT = 520
const BRANCHES: { id: Branch; label: string }[] = [{ id: 'paternal', label: 'Paternal' }, { id: 'maternal', label: 'Maternal' }, { id: 'other', label: 'Other' }]
const SPEEDS = [1, 2, 5, 10]

async function loadAtlas(): Promise<Atlas> {
  const [worldModule, usModule] = await Promise.all([import('world-atlas/countries-110m.json'), import('us-atlas/states-10m.json')])
  const world = (worldModule.default ?? worldModule) as unknown as Topology<{ countries: GeometryCollection }>
  const us = (usModule.default ?? usModule) as unknown as Topology<{ states: GeometryCollection }>
  return { world: feature(world, world.objects.countries) as unknown as FeatureCollection<Geometry>, states: mesh(us, us.objects.states, (a, b) => a !== b) as unknown as Geometry }
}

/** Tab 4: where the family lived, with a year slider. The atlases are bundled with the site, never loaded from a CDN. */
export function MigrationMap({ api }: { api: TreeApi }) {
  const snapshot = api.snapshot!
  const graph = useGraph(snapshot)
  const relations = useRelations(graph, snapshot.tree.rootPersonId)
  const data = useMemo(() => mapData(snapshot, relations, graph), [snapshot, relations, graph])
  const nowYear = currentYearNow()
  const start = Math.min(MAP_START_YEAR, Math.floor(data.firstYear / 10) * 10)
  const [year, setYear] = useState(nowYear)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(2)
  const [branches, setBranches] = useState<Set<Branch>>(new Set(['paternal', 'maternal', 'other']))
  const [scope, setScope] = useState<'auto' | 'world' | 'us'>('auto')
  const [status, setStatus] = useState<Status>({ state: 'loading' })

  useEffect(() => {
    let live = true
    loadAtlas().then(atlas => { if (live) setStatus({ state: 'ready', atlas }) }, () => { if (live) setStatus({ state: 'error' }) })
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setYear(current => {
      if (current >= nowYear) { setPlaying(false); return nowYear }
      return Math.min(nowYear, current + 1)
    }), 400 / speed)
    return () => window.clearInterval(timer)
  }, [playing, speed, nowYear])

  const shown = useMemo(() => atYear(data, year, branches), [data, year, branches])
  const inUs = data.points.length > 0 && data.points.every(point => point.lat > 18 && point.lat < 72 && point.lon > -170 && point.lon < -60)
  const useUs = scope === 'us' || (scope === 'auto' && inUs)
  const projection: GeoProjection = useMemo(() => useUs ? geoAlbersUsa().scale(1050).translate([WIDTH / 2, HEIGHT / 2]) : geoNaturalEarth1().fitSize([WIDTH, HEIGHT], { type: 'Sphere' }), [useUs])
  const path = useMemo(() => geoPath(projection), [projection])
  const unmapped = snapshot.places.filter(place => place.lat == null).length
  const surnames = [...new Set(shown.points.map(point => point.surname))].sort()

  function toggle(branch: Branch) {
    setBranches(current => { const next = new Set(current); if (next.has(branch)) next.delete(branch); else next.add(branch); return next })
  }

  return <div className="gn-map">
    <div className="gn-explorer-bar">
      <button type="button" className="gn-button" onClick={() => { if (year >= nowYear) setYear(start); setPlaying(value => !value) }} aria-pressed={playing}>{playing ? <Pause size={14}/> : <Play size={14}/>}{playing ? 'Pause' : 'Play'}</button>
      <label className="gn-field narrow gn-inline-field"><span>Speed</span><select value={speed} onChange={event => setSpeed(Number(event.target.value))}>{SPEEDS.map(value => <option key={value} value={value}>{value}x</option>)}</select></label>
      <label className="gn-year"><span>Year <strong>{year}</strong></span><input type="range" min={start} max={nowYear} value={year} onChange={event => { setPlaying(false); setYear(Number(event.target.value)) }} aria-valuetext={`Up to ${year}`}/></label>
      <div className="gn-chips" role="group" aria-label="Branches">
        {BRANCHES.map(branch => <button key={branch.id} type="button" className={`gn-chip${branches.has(branch.id) ? ' is-active' : ''}`} aria-pressed={branches.has(branch.id)} onClick={() => toggle(branch.id)}>{branch.label}</button>)}
      </div>
      <div className="gn-segmented" role="radiogroup" aria-label="Map area">
        {(['auto', 'world', 'us'] as const).map(value => <button key={value} type="button" role="radio" aria-checked={scope === value} className={scope === value ? 'is-active' : ''} onClick={() => setScope(value)}>{value === 'auto' ? 'Auto' : value === 'world' ? 'World' : 'United States'}</button>)}
      </div>
    </div>
    {status.state === 'loading' && <div className="gn-gate" role="status"><LoaderCircle size={20} className="spin" aria-hidden/><p>Loading the map…</p></div>}
    {status.state === 'error' && <div className="gn-gate" role="alert"><h2>The map could not load</h2><p>Reload the page to try again.</p></div>}
    {status.state === 'ready' && <figure className="gn-map-figure">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`Map of ${shown.points.length} family events up to ${year}`}>
        {!useUs && <path d={path({ type: 'Sphere' } as never) ?? ''} className="gn-map-sphere"/>}
        <g className="gn-map-land">{status.atlas.world.features.map((country, index) => <path key={index} d={path(country) ?? ''}/>)}</g>
        {useUs && <path d={path(status.atlas.states) ?? ''} className="gn-map-borders"/>}
        <g className="gn-map-arcs">{shown.arcs.map(arc => {
          const d = path({ type: 'LineString', coordinates: [arc.from, arc.to] })
          return d ? <path key={arc.personId} d={d} stroke={surnameColour(arc.surname)}><title>{arc.surname}: {arc.birthYear}–{arc.deathYear}</title></path> : null
        })}</g>
        <g className="gn-map-dots">{shown.points.map(point => {
          const xy = projection([point.lon, point.lat])
          return xy ? <circle key={point.id} cx={xy[0]} cy={xy[1]} r={point.kind === 'birth' || point.kind === 'death' ? 4 : 3} fill={surnameColour(point.surname)}><title>{point.surname} · {point.kind} {point.year} · {point.place}</title></circle> : null
        })}</g>
      </svg>
      <figcaption>
        {surnames.length > 0 && <ul className="gn-legend">{surnames.slice(0, 16).map(name => <li key={name}><span style={{ background: surnameColour(name) }} aria-hidden/>{name}</li>)}</ul>}
        {data.points.length === 0 && <p className="gn-muted">No mapped places yet. {unmapped ? `${unmapped} places have no coordinates; ` : ''}places get coordinates from GeoNames when the site has a GeoNames account set up. Living people are never shown.</p>}
        {data.points.length > 0 && unmapped > 0 && <p className="gn-muted small">{unmapped} places are not on the map yet (no coordinates). Living people are never shown.</p>}
      </figcaption>
    </figure>}
  </div>
}
