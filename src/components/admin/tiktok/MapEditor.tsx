import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Download, LoaderCircle, MonitorUp, Pause, Play, Save, Search, Square, Volume2, VolumeX } from 'lucide-react'
import { beatMoods, cleanHashtags, hookSeconds, hookStyles, projectSchema, soundKinds, stopLimits, suggestedMbps, themes, videoSeconds, widths, type MapRoute, type Project } from '@/lib/tiktok/project'
import { ideas } from '@/lib/tiktok/ideas'
import { renamePlace, splitSearch, states } from '@/lib/tiktok/states'
import { LookEditor, themeColours } from './LookEditor'
import { clock, megabytes, problem, type Tracer, type TracerState } from './api'

type Track = { id: string; title: string; artist: string }
type Work = { step: string; done: number; left: number | null }
type Shortcut = readonly [label: string, what: string, theme: Project['theme']]
const anywhere: Shortcut[] = [['Bars', 'Every Bar', 'cyan'], ['Breweries', 'Breweries', 'gold'], ['Strip clubs', 'Strip Clubs', 'magenta'], ["McDonald's", "McDonald's", 'gold'], ['Golf courses', 'Every Golf Course', 'golf'], ['Casinos', 'Casinos', 'gold'], ['Dollar General', 'Dollar General', 'gold'], ['Waterfalls', 'Waterfalls', 'cyan']]
const wisconsin: Shortcut[] = [['Kwik Trip', 'Kwik Trip', 'kwik'], ["Culver's", "Culver's", 'culvers'], ['Supper clubs', 'Supper Clubs', 'cyan'], ...anywhere.slice(0, 5)]
/** Shortcuts for a place. Ones with a route solved ahead of time come first, because they open at once. */
function shortcuts(where: string): Shortcut[] {
  if (where === 'Wisconsin') return wisconsin
  const solved = ideas.map(item => ({ ...splitSearch(item.project.search), theme: item.project.theme, title: item.project.title, preset: item.project.preset })).filter(item => item.preset && item.where === where)
  return [...solved.map(item => [`${item.title.replace(/^Every /, '').replace(/ in .*$/, '')} (ready)`, item.what, item.theme] as const), ...anywhere.filter(item => !solved.some(ready => ready.what === item[1]))]
}
const OTHER = 'other'
const options = (values: Record<string, string>) => Object.entries(values).map(([value, label]) => <option key={value} value={value}>{label}</option>)

export function MapEditor({ project, route, onChange, onSave, onRender, saving, pcReady }: {
  project: Project; route: MapRoute | null; onChange: (next: Project) => void; saving: 'save' | 'render' | null; pcReady: boolean
  onSave: (route: MapRoute | null) => void; onRender: (route: MapRoute | null) => void
}) {
  const frame = useRef<HTMLIFrameElement>(null), tracer = useRef<Tracer | null>(null), wanted = useRef({ project, route }), audio = useRef<{ context: AudioContext; source: AudioBufferSourceNode } | null>(null)
  const [state, setState] = useState<TracerState | null>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [withSound, setWithSound] = useState(false)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('Opening the map engine…')
  const [error, setError] = useState('')
  const [work, setWork] = useState<Work | null>(null)
  const [tracks, setTracks] = useState<Track[]>([])
  const place = splitSearch(project.search), listed = states.includes(place.where)
  const [what, setWhat] = useState(place.what)
  const [elsewhere, setElsewhere] = useState<string | null>(listed ? null : place.where)
  const [tags, setTags] = useState(project.hashtags.map(tag => `#${tag}`).join(' '))
  wanted.current = { project, route }

  const quiet = useCallback(() => { audio.current?.source.stop(); void audio.current?.context.close(); audio.current = null }, [])
  const pause = useCallback(() => { tracer.current?.pause(); quiet(); setPlaying(false) }, [quiet])

  const apply = useCallback(async () => {
    if (!tracer.current) return
    setLoading(true); setError('')
    try {
      if (await tracer.current.apply(wanted.current.project, wanted.current.route)) { setState(tracer.current.state()); setLoading(false) }
    } catch (failure) { setError(problem(failure)); setState(null); setLoading(false) }
  }, [])

  const connect = useCallback(() => {
    const view = frame.current?.contentWindow as (Window & { MapTracer?: Tracer }) | null | undefined
    if (!view?.MapTracer || tracer.current === view.MapTracer) return
    tracer.current = view.MapTracer
    view.MapTracer.watch((kind, detail) => {
      if (kind === 'status') setStatus(String(detail.text ?? ''))
      if (kind === 'time') setTime(Number(detail.time))
      if (kind === 'progress') setWork({ step: detail.step === 'video' ? 'Drawing the video' : detail.step === 'sound' ? 'Making the sound' : 'Saving the file', done: Number(detail.done ?? 0), left: typeof detail.left === 'number' ? detail.left : null })
    })
    void apply()
  }, [apply])

  useEffect(() => { connect(); return () => { quiet() } }, [connect, quiet])
  useEffect(() => {
    if (!tracer.current) return
    quiet(); tracer.current.pause(); setPlaying(false)
    const timer = window.setTimeout(() => void apply(), 300)
    return () => window.clearTimeout(timer)
  }, [project, route, apply, quiet])
  useEffect(() => {
    const next = splitSearch(project.search)
    setWhat(next.what); setElsewhere(states.includes(next.where) ? null : next.where)
  }, [project.search])
  useEffect(() => { setTags(before => cleanHashtags(before).join() === project.hashtags.join() ? before : project.hashtags.map(tag => `#${tag}`).join(' ')) }, [project.hashtags])
  useEffect(() => {
    if (project.sound.kind !== 'track' || tracks.length) return
    void fetch('/api/music?admin=1').then(response => response.json()).then((result: { tracks?: Track[] }) => setTracks(result.tracks ?? [])).catch(() => {})
  }, [project.sound.kind, tracks.length])

  const set = <K extends keyof Project>(key: K, value: Project[K]) => onChange({ ...project, [key]: value })
  const setHook = (value: Partial<Project['hook']>) => set('hook', { ...project.hook, ...value })
  const setSound = (value: Partial<Project['sound']>) => set('sound', { ...project.sound, ...value })
  const quality = (width: Project['width'], fps: Project['fps']) => onChange({ ...project, width, fps, mbps: suggestedMbps(width, fps) })

  function load(event: FormEvent) {
    event.preventDefault()
    pick(what.trim(), elsewhere === null ? place.where : elsewhere.trim())
  }
  function choosePlace(value: string) {
    if (value === OTHER) { setElsewhere(''); return }
    setElsewhere(null)
    if (value !== place.where) pick(what.trim() || place.what, value)
  }
  function pick(nextWhat: string, where: string, theme?: Project['theme']) {
    const next = `${nextWhat} in ${where}`
    if (nextWhat.length < 2 || where.length < 2 || next.length > 120 || !tracer.current) return
    if (next === project.search) { void apply(); return }
    try {
      const title = tracer.current.parse(next).title.slice(0, 70), moved = renamePlace(project, place.where, where)
      const preset = ideas.find(item => item.project.search === next)?.project.preset ?? null
      onChange({ ...project, ...moved, title: nextWhat === place.what ? moved.title : title, search: next, preset, maxStops: 0, startCounty: 'rule', ...(theme && !project.look.colours ? { theme, accent: null } : {}) })
    } catch (failure) { setError(problem(failure)) }
  }

  const trackBytes = async () => {
    if (project.sound.kind !== 'track') return null
    if (!project.sound.trackId) throw new Error('Choose one of your MP3s first.')
    const response = await fetch(`/api/music?file=${project.sound.trackId}`)
    if (!response.ok) throw new Error('That MP3 could not be loaded.')
    return response.arrayBuffer()
  }
  async function toggle() {
    if (!tracer.current) return
    if (playing) { pause(); return }
    try {
      if (withSound) {
        const context = new AudioContext(), buffer = await tracer.current.sound(await trackBytes())
        if (buffer) {
          const source = context.createBufferSource(), copy = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate)
          for (let channel = 0; channel < buffer.numberOfChannels; channel++) copy.copyToChannel(buffer.getChannelData(channel), channel)
          source.buffer = copy; source.loop = true; source.connect(context.destination); source.start(0, tracer.current.state().time)
          audio.current = { context, source }
        } else void context.close()
      }
      tracer.current.play(); setPlaying(true)
    } catch (failure) { setError(problem(failure)) }
  }
  function seek(value: number) { pause(); tracer.current?.seek(value); setTime(value) }

  async function makeHere() {
    if (!tracer.current) return
    pause(); setError(''); setWork({ step: 'Starting', done: 0, left: null })
    try {
      const made = await tracer.current.exportVideo({ trackBytes: await trackBytes() }), url = URL.createObjectURL(made.video), link = document.createElement('a')
      link.href = url; link.download = `${project.title.replace(/[^\p{L}\p{N} ]+/gu, '') || 'map'}.mp4`; link.click()
      setStatus(`Saved ${made.info.width}×${made.info.height} at ${made.info.fps} fps, ${made.info.mbps} Mbps, ${megabytes(made.info.bytes)}.`)
      window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
    } catch (failure) { if (!(failure instanceof Error && failure.name === 'AbortError')) setError(problem(failure)) }
    finally { setWork(null) }
  }
  const routeToSave = () => {
    const engine = tracer.current
    if (!engine || (project.preset && !project.maxStops) || (engine.builtIn(project.search) && project.startCounty === 'rule')) return null
    return engine.route()
  }

  const checked = projectSchema.safeParse(project), total = state?.total ?? project.seconds, stopped = loading || !state || Boolean(work)
  return <div className="tks-editor">
    <section className="tks-stage" aria-label="Preview">
      <div className="tks-phone">
        <iframe ref={frame} src="/map-tracer/engine.html?studio=1" title="Video preview" onLoad={connect}/>
        {loading && <p className="tks-over" role="status"><LoaderCircle className="spin" size={20}/> {status || 'Building the map…'}</p>}
      </div>
      <div className="tks-play">
        <button type="button" className="adm-btn" onClick={() => void toggle()} disabled={stopped}>{playing ? <Pause size={16}/> : <Play size={16}/>} {playing ? 'Pause' : 'Play'}</button>
        <button type="button" className={`adm-icon${withSound ? ' is-on' : ''}`} aria-pressed={withSound} aria-label="Play with sound" title="Play with sound" onClick={() => { pause(); setWithSound(!withSound) }}>{withSound ? <Volume2 size={17}/> : <VolumeX size={17}/>}</button>
        <input type="range" min={0} max={total} step={0.05} value={Math.min(time, total)} onChange={event => seek(Number(event.target.value))} disabled={stopped} aria-label="Timeline" aria-valuetext={clock(time)}/>
        <output>{clock(time)} / {clock(total)}</output>
      </div>
      <div className="tks-jumps">
        <button type="button" className="adm-link" onClick={() => seek(1.5)} disabled={stopped}>Hook</button>
        <button type="button" className="adm-link" onClick={() => seek(hookSeconds)} disabled={stopped}>Flash</button>
        <button type="button" className="adm-link" onClick={() => seek(total / 2)} disabled={stopped}>Middle</button>
        <button type="button" className="adm-link" onClick={() => seek(total - 0.5)} disabled={stopped}>End</button>
      </div>
      {state && !loading && <p className="adm-help tks-tight">{state.stops.toLocaleString('en-US')} stops, {state.miles.toLocaleString('en-US')} miles by road, starting in {state.first || 'the first stop'}.</p>}
      {error && <p role="alert" className="adm-error">{error}</p>}
    </section>

    <div className="tks-controls">
      <section className="adm-card">
        <h2>Map</h2>
        <form className="tks-search" onSubmit={load}>
          <div className="tks-where">
            <label>What to visit<input className="tks-input" value={what} maxLength={80} placeholder="Waffle House" onChange={event => setWhat(event.target.value)}/></label>
            <label>State<select className="tks-input" value={elsewhere === null ? place.where : OTHER} disabled={Boolean(work)} onChange={event => choosePlace(event.target.value)}>{states.map(name => <option key={name} value={name}>{name}</option>)}<option value={OTHER}>A city, county or country…</option></select></label>
            {elsewhere !== null && <label>Which place<input className="tks-input" value={elsewhere} maxLength={60} placeholder="Milwaukee" onChange={event => setElsewhere(event.target.value)}/></label>}
            <button type="submit" className="adm-btn" disabled={what.trim().length < 2 || (elsewhere !== null && elsewhere.trim().length < 2) || Boolean(work)}><Search size={16}/> Load map</button>
          </div>
        </form>
        <div className="tks-chips" role="group" aria-label={`Shortcuts for ${place.where}`}>{shortcuts(place.where).map(([label, value, theme]) => <button key={value} type="button" aria-pressed={place.what === value} disabled={Boolean(work)} onClick={() => pick(value, place.where, theme)}>{label}</button>)}</div>
        <p className="adm-help tks-tight">{place.where === 'Wisconsin' ? 'The Wisconsin shortcuts open at once.' : 'Shortcuts marked ready open at once.'} Anything else is looked up live on free OpenStreetMap servers, which takes from half a minute to several minutes. The finished route is saved with the map.</p>
        <div className="tks-grid">
          <label>Title on the video<input className="tks-input" value={project.title} maxLength={70} onChange={event => set('title', event.target.value)}/></label>
          <label>Bottom line<input className="tks-input" value={project.cta} maxLength={40} onChange={event => set('cta', event.target.value)}/></label>
          <label>Most stops<select className="tks-input" value={project.maxStops} onChange={event => onChange({ ...project, maxStops: Number(event.target.value) as Project['maxStops'] })}>{stopLimits.map(limit => <option key={limit} value={limit}>{limit ? limit.toLocaleString('en-US') : 'All of them'}</option>)}</select></label>
          <label>Start in<select className="tks-input" value={project.startCounty} onChange={event => set('startCounty', event.target.value)}>{place.where === 'Wisconsin' ? <><option value="rule">House rule (Marquette)</option><option value="auto">Shortest route decides</option></> : <><option value="rule">Shortest route decides</option>{project.startCounty === 'auto' && <option value="auto">Shortest route</option>}</>}{[...new Set([...(project.startCounty === 'rule' || project.startCounty === 'auto' ? [] : [project.startCounty]), ...(state?.counties ?? [])])].map(county => <option key={county} value={county}>{county}{place.where === 'Louisiana' ? ' Parish' : place.where === 'Alaska' || place.where === 'District of Columbia' ? '' : ' County'}</option>)}</select></label>
          <label>Name labels<select className="tks-input" value={project.labels} onChange={event => set('labels', event.target.value as Project['labels'])}><option value="some">Readable (up to 8 a second)</option><option value="all">Every stop</option><option value="off">None</option></select></label>
          <label>Length <b>{clock(project.seconds)}</b><input type="range" min={videoSeconds.min} max={videoSeconds.max} step={1} value={project.seconds} onChange={event => set('seconds', Number(event.target.value))}/></label>
        </div>
        <fieldset className="tks-colours"><legend>Colors</legend>
          {(Object.keys(themes) as Project['theme'][]).map(theme => <button key={theme} type="button" aria-pressed={project.theme === theme && !project.accent && !project.look.colours} onClick={() => onChange({ ...project, theme, accent: null, look: { ...project.look, colours: null } })}><i style={{ background: themeColours[theme] }}/>{themes[theme]}</button>)}
          <label className={project.accent ? 'is-active' : ''}><input type="color" value={project.accent ?? themeColours[project.theme]} onChange={event => set('accent', event.target.value)}/>My own line color</label>
        </fieldset>
      </section>

      <LookEditor project={project} onChange={next => onChange({ ...project, ...next })}/>

      <section className="adm-card">
        <h2>First 5 seconds</h2>
        <label className="tks-wide">Hook text<textarea className="tks-input" rows={3} maxLength={160} value={project.hook.text} onChange={event => setHook({ text: event.target.value })}/></label>
        <div className="tks-grid">
          <label>Look<select className="tks-input" value={project.hook.style} onChange={event => onChange({ ...project, hook: { ...project.hook, style: event.target.value as Project['hook']['style'] }, look: { ...project.look, hookBox: null, hookText: null } })}>{options(hookStyles)}</select></label>
          <label>Place<select className="tks-input" value={project.hook.position} onChange={event => setHook({ position: event.target.value as Project['hook']['position'] })}><option value="middle">Middle</option><option value="top">Top</option></select></label>
          <label className="tks-check"><input type="checkbox" checked={project.hook.preview} onChange={event => setHook({ preview: event.target.checked })}/> Race through the whole route behind the text</label>
        </div>
      </section>

      <section className="adm-card">
        <h2>Sound</h2>
        <div className="tks-grid">
          <label>In the video file<select className="tks-input" value={project.sound.kind} onChange={event => setSound({ kind: event.target.value as Project['sound']['kind'] })}>{options(soundKinds)}</select></label>
          {project.sound.kind === 'beat' && <label>Beat<select className="tks-input" value={project.sound.mood} onChange={event => setSound({ mood: event.target.value as Project['sound']['mood'] })}>{options(beatMoods)}</select></label>}
          {project.sound.kind === 'track' && <><label>MP3 from your music player<select className="tks-input" value={project.sound.trackId ?? ''} onChange={event => setSound({ trackId: event.target.value || null })}><option value="">Choose…</option>{tracks.map(track => <option key={track.id} value={track.id}>{track.title}{track.artist ? `, ${track.artist}` : ''}</option>)}</select></label>
            <label>Start the song at (seconds)<input className="tks-input" type="number" min={0} max={3600} value={project.sound.trackStart} onChange={event => setSound({ trackStart: Math.min(3600, Math.max(0, Number(event.target.value) || 0)) })}/></label></>}
          {(project.sound.kind === 'beat' || project.sound.kind === 'track') && <label>Music volume <b>{Math.round(project.sound.musicVolume * 100)}%</b><input type="range" min={0} max={1} step={0.05} value={project.sound.musicVolume} onChange={event => setSound({ musicVolume: Number(event.target.value) })}/></label>}
          {project.sound.kind !== 'none' && <label>Pops and impact <b>{Math.round(project.sound.effectsVolume * 100)}%</b><input type="range" min={0} max={1} step={0.05} value={project.sound.effectsVolume} onChange={event => setSound({ effectsVolume: Number(event.target.value) })}/></label>}
        </div>
        <p className="adm-help tks-tight">{project.song ? <>TikTok song to add when posting: <b>{project.song.title}</b>{project.song.artist ? ` by ${project.song.artist}` : ''}. <button type="button" className="adm-link" onClick={() => set('song', null)}>Remove</button></> : 'No TikTok song chosen. Pick one in the Songs tab to have your PC add it in TikTok’s editor when it posts.'}</p>
      </section>

      <section className="adm-card">
        <h2>Caption</h2>
        <label className="tks-wide">Caption<textarea className="tks-input" rows={2} maxLength={1500} value={project.caption} onChange={event => set('caption', event.target.value)}/></label>
        <label className="tks-wide">Hashtags<input className="tks-input" value={tags} onChange={event => { setTags(event.target.value); set('hashtags', cleanHashtags(event.target.value)) }}/></label>
      </section>

      <section className="adm-card">
        <h2>Quality</h2>
        <div className="tks-grid">
          <label>Size<select className="tks-input" value={project.width} onChange={event => quality(Number(event.target.value) as Project['width'], project.fps)}>{options(widths as unknown as Record<string, string>)}</select></label>
          <label>Frame rate<select className="tks-input" value={project.fps} onChange={event => quality(project.width, Number(event.target.value) as Project['fps'])}><option value={60}>60 fps</option><option value={30}>30 fps</option></select></label>
          <label>Bitrate <b>{project.mbps} Mbps</b><input type="range" min={12} max={80} value={project.mbps} onChange={event => set('mbps', Number(event.target.value))}/></label>
        </div>
        <p className="adm-help tks-tight">About {megabytes(project.seconds * project.mbps * 125_000)} at most. TikTok shows 1080p and compresses every upload again, so 1080p at 24 Mbps is the sweet spot.</p>
      </section>

      <div className="tks-actions">
        {!checked.success && <p className="adm-error">Fill in the title and hook text first.</p>}
        <button type="button" className="adm-btn adm-btn-primary" disabled={stopped || !checked.success || saving !== null} onClick={() => onRender(routeToSave())}>{saving === 'render' ? <LoaderCircle className="spin" size={16}/> : <MonitorUp size={16}/>} Make it on my PC</button>
        <button type="button" className="adm-btn" disabled={stopped || !checked.success || saving !== null} onClick={() => onSave(routeToSave())}>{saving === 'save' ? <LoaderCircle className="spin" size={16}/> : <Save size={16}/>} Save map</button>
        {work ? <button type="button" className="adm-btn" onClick={() => tracer.current?.stop()}><Square size={15}/> Stop</button>
          : <button type="button" className="adm-btn adm-btn-ghost" disabled={stopped || !checked.success} onClick={() => void makeHere()}><Download size={16}/> Make it in this browser</button>}
        {work && <div className="tks-progress" role="status"><progress max={1} value={work.done}/><span>{work.step} {Math.round(work.done * 100)}%{work.left !== null ? `, about ${work.left > 90 ? `${Math.round(work.left / 60)} min` : `${Math.round(work.left)}s`} left` : ''}. Keep this tab in front.</span></div>}
        {!pcReady && !work && <p className="adm-help tks-tight">Your PC is offline, so videos you send wait until it is back. “Make it in this browser” works without it.</p>}
      </div>
    </div>
  </div>
}
