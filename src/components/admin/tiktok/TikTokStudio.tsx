import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, Lightbulb, LoaderCircle, LogIn, Monitor, Music2, RefreshCw, Sparkles, Trash2, X } from 'lucide-react'
import { defaultProject, type MapRoute, type Project } from '@/lib/tiktok/project'
import { ideas, projectFromIdea } from '@/lib/tiktok/ideas'
import { rankSongs, startingSongs, type SongList, type SongMood, type TrendSong } from '@/lib/tiktok/songs'
import { shortNumber, type SavedProject, type StudioPc, type StudioView } from '@/lib/tiktok/posts'
import { MapEditor } from './MapEditor'
import { VideoList } from './VideoList'
import { ago, problem, studio } from './api'
import './tiktok.css'

type Tab = 'make' | 'videos' | 'ideas' | 'songs'
type FreshIdea = { what: string; state: string; hook: string; caption: string; hashtags: string[]; why: string }
const tabs: { id: Tab; label: string }[] = [{ id: 'make', label: 'Make' }, { id: 'videos', label: 'My TikToks' }, { id: 'ideas', label: 'Top 20 ideas' }, { id: 'songs', label: 'Songs' }]
const START = projectFromIdea(ideas[0], defaultProject)

function pcLine(pc: StudioPc, now: number) {
  if (!pc.checkedInAt) return { tone: 'bad', label: 'Not connected yet', hint: 'Your PC needs this update once. In PowerShell there, run the commands below; the picture bridge you already have then starts the TikTok worker by itself.' }
  if (!pc.online) return { tone: 'bad', label: 'PC offline', hint: `It last checked in ${ago(now - pc.checkedInAt)}. Anything you send waits here until it is back.` }
  if (pc.problem) return { tone: 'bad', label: 'Needs attention', hint: pc.problem }
  if (!pc.signedIn) return { tone: 'bad', label: 'Signed out of TikTok', hint: 'Videos can be made. To post and read views, sign in once in the browser window that opens on your PC.' }
  return { tone: 'good', label: pc.username ? `Connected as @${pc.username}` : 'Connected', hint: `Makes videos, posts them and reads your views with ${pc.browser ?? 'its browser'}.` }
}

export default function TikTokStudio() {
  const [view, setView] = useState<StudioView | null>(null)
  const [denied, setDenied] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<Tab>('make')
  const [project, setProject] = useState<Project>(START)
  const [route, setRoute] = useState<MapRoute | null>(null)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [mood, setMood] = useState<SongMood | null>(ideas[0].mood)
  const [saved, setSaved] = useState<SavedProject[]>([])
  const [songs, setSongs] = useState<SongList>(startingSongs)
  const [fresh, setFresh] = useState<FreshIdea[]>([])
  const [about, setAbout] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setView(await studio<StudioView>()); setError('') }
    catch (failure) { if (/only the owner/i.test(problem(failure))) setDenied(problem(failure)); else setError(problem(failure)) }
  }, [])
  useEffect(() => {
    void load()
    void studio<{ projects: SavedProject[] }>('?projects').then(result => setSaved(result.projects)).catch(() => {})
    void studio<SongList>('?songs').then(setSongs).catch(() => {})
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, 4000)
    return () => window.clearInterval(timer)
  }, [load])
  useEffect(() => { if (view?.username) setUsername(before => before || view.username) }, [view?.username])

  const run = useCallback(async <T,>(tag: string, body: Record<string, unknown>, use: (result: T) => void) => {
    setBusy(tag); setError(''); setNotice('')
    try { use(await studio<T>('', body)); return true }
    catch (failure) { setError(problem(failure)); return false }
    finally { setBusy(null) }
  }, [])
  const act = useCallback((body: Record<string, unknown>) => run<StudioView>(String(body.id ?? body.action), body, setView), [run])

  function open(next: Project, options: { id?: string | null; route?: MapRoute | null; mood?: SongMood | null } = {}) {
    setProject(next); setRoute(options.route ?? null); setProjectId(options.id ?? null); setMood(options.mood ?? null); setTab('make')
    document.getElementById('tks-top')?.scrollIntoView({ block: 'start' })
  }
  function change(next: Project) {
    if (next.search !== project.search || next.maxStops !== project.maxStops || next.startCounty !== project.startCounty) setRoute(null)
    if (next.search !== project.search) { setProjectId(null); setMood(null) }
    setProject(next)
  }
  async function save(solved: MapRoute | null, render: boolean) {
    let id = ''
    const ok = await run<{ id: string; projects: SavedProject[] }>(render ? 'render' : 'save', { action: 'save', id: projectId, project, route: solved }, result => { id = result.id; setProjectId(result.id); setSaved(result.projects) })
    if (!ok) return
    if (!render) { setNotice('Saved.'); return }
    if (await act({ action: 'render', id })) setNotice('Sent to your PC. It shows up under My TikToks when it is done, and nothing is posted until you press Post.')
  }
  async function openSaved(item: SavedProject) {
    setBusy(item.id)
    try { open(item.project, { id: item.id, route: item.hasRoute ? (await studio<{ route: MapRoute | null }>(`?route=${item.id}`)).route : null }) }
    catch (failure) { setError(problem(failure)) } finally { setBusy(null) }
  }
  function useSong(song: TrendSong) {
    setProject(before => ({ ...before, song: { title: song.title, artist: song.artist }, sound: { ...before.sound, kind: before.sound.kind === 'none' ? 'none' : 'effects', effectsVolume: Math.min(before.sound.effectsVolume, 0.5) } }))
    setNotice(`${song.title} will be added in TikTok when your PC posts this map. The built-in beat is switched off so they do not clash.`); setTab('make')
  }

  const ranked = useMemo(() => rankSongs(songs.songs, mood), [songs, mood])
  if (denied) return <p className="adm-empty">{denied}</p>
  if (!view) return error ? <p role="alert" className="adm-error">{error}</p> : <p className="race-loading" role="status"><LoaderCircle className="spin" size={18}/> Opening the studio…</p>

  const { pc, now } = view, state = pcLine(pc, now), active = view.jobs.filter(job => job.status === 'queued' || job.status === 'running'), recent = view.jobs.filter(job => job.status === 'failed' || (job.status === 'done' && now - (job.finishedAt ?? 0) < 10 * 60_000)).slice(0, 3)
  return <div className="tks" id="tks-top">
    <section className="adm-card pci-host" aria-label="Your PC">
      <div className="pci-host-main">
        <span className="adm-stat-icon"><Monitor size={18} aria-hidden/></span>
        <div><span className="pci-label">Your PC{pc.host ? ` · ${pc.host}` : ''}</span><strong className={`pci-state is-${state.tone}`} role="status">{state.label}</strong></div>
        {pc.checkedInAt && <button type="button" className="adm-btn tks-login" disabled={!pc.online || busy !== null || active.some(job => job.kind === 'login')} onClick={() => void act({ action: 'login' })}><LogIn size={15}/> Sign in on my PC</button>}
      </div>
      <p className="adm-help tks-tight">{state.hint}</p>
      {!pc.online && <details className="pci-setup" open={!pc.checkedInAt}><summary>Set up or update the PC</summary><p>On the PC, open PowerShell, paste this line and press Enter. It installs what is missing and tells you the one step left.</p><pre><code>{'irm https://raw.githubusercontent.com/garrdetto/thelibrary/main/scripts/pc-bridge/setup.ps1 | iex'}</code></pre></details>}
      {pc.checkedInAt && !pc.username && <form className="tks-name" onSubmit={(event: FormEvent) => { event.preventDefault(); void act({ action: 'username', username }) }}><label htmlFor="tks-user">TikTok username</label><input id="tks-user" className="tks-input" value={username} maxLength={31} placeholder="@yourname" onChange={event => setUsername(event.target.value)}/><button type="submit" className="adm-btn" disabled={busy !== null || username.replace('@', '') === view.username}>Save</button></form>}
      {(active.length > 0 || recent.length > 0) && <ul className="tks-jobs">{[...active, ...recent].map(job => <li key={job.id} className={`is-${job.status}`}>
        {job.status === 'failed' ? <X size={15} aria-hidden/> : job.status === 'done' ? <Check size={15} aria-hidden/> : <LoaderCircle className="spin" size={15} aria-hidden/>}
        <div><strong>{job.kind === 'post' ? 'Posting: ' : job.kind === 'render' ? 'Making: ' : ''}{job.title}</strong><span>{job.status === 'queued' ? (pc.online ? 'Waiting its turn' : 'Waiting for your PC') : job.status === 'running' ? `${job.step ?? 'Starting'}${job.progress > 0 ? ` (${Math.round(job.progress * 100)}%)` : ''}` : job.error ?? job.note}</span>
          {job.status === 'running' && <progress max={1} value={job.progress}/>}
          {job.status === 'failed' && job.shot && <details><summary>What the PC saw</summary><img src={job.shot} alt="Screenshot of the browser on the PC"/></details>}</div>
        {(job.status === 'queued' || (job.status === 'running' && job.kind !== 'post')) && <button type="button" className="adm-icon" aria-label={`Cancel ${job.title}`} title="Cancel" onClick={() => void act({ action: 'cancel', id: job.id })}><X size={16}/></button>}
      </li>)}</ul>}
    </section>

    <div className="adm-segment tks-tabs" role="tablist" aria-label="TikTok studio">{tabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'is-active' : ''} onClick={() => setTab(item.id)}>{item.label}{item.id === 'videos' && view.videos.length > 0 && <span>{view.videos.length}</span>}</button>)}</div>
    {error && <p role="alert" className="adm-error">{error}</p>}
    {notice && <p role="status" className="tks-notice">{notice}</p>}

    <div role="tabpanel" hidden={tab !== 'make'} aria-label="Make">
      {saved.length > 0 && <div className="tks-chips tks-saved" role="group" aria-label="Saved maps"><span>Saved</span>{saved.slice(0, 12).map(item => <span key={item.id} className="tks-saved-item"><button type="button" aria-pressed={projectId === item.id} disabled={busy !== null} onClick={() => void openSaved(item)}>{item.project.title}</button><button type="button" aria-label={`Delete ${item.project.title}`} title="Delete" onClick={() => { if (window.confirm(`Delete the saved map “${item.project.title}”? Videos made from it stay.`)) void run<{ projects: SavedProject[] }>(item.id, { action: 'delete-project', id: item.id }, result => { setSaved(result.projects); if (projectId === item.id) setProjectId(null) }) }}><Trash2 size={13}/></button></span>)}</div>}
      <MapEditor project={project} route={route} onChange={change} pcReady={pc.online} saving={busy === 'save' ? 'save' : busy === 'render' ? 'render' : null} onSave={solved => void save(solved, false)} onRender={solved => void save(solved, true)}/>
    </div>

    {tab === 'videos' && <div role="tabpanel" aria-label="My TikToks"><VideoList videos={view.videos} now={now} pc={pc} busy={busy !== null} act={act}/></div>}

    {tab === 'ideas' && <div role="tabpanel" aria-label="Top 20 ideas">
      <p className="adm-help">Ranked by how likely people are to share them or tag someone. That ranking is my judgement, not a forecast. “Every” means every place listed on OpenStreetMap, so check the count before you argue in the comments. Every map here is already solved, so it opens right away with its hook, caption and hashtags.</p>
      <ol className="tks-ideas">{ideas.map((item, index) => <li key={item.id} className="adm-card">
        <span className="tks-rank">{index + 1}</span>
        <div><h3>{item.project.title} <span className="adm-pill">{item.tag}</span></h3><p className="tks-hook">“{item.project.hook.replace('\n', ' ')}”</p><p>{item.why}</p></div>
        <button type="button" className="adm-btn" onClick={() => open(projectFromIdea(item, project), { mood: item.mood })}>Use it</button>
      </li>)}</ol>
      <section className="adm-card">
        <h2><Lightbulb size={17} aria-hidden/> Need more?</h2>
        <form className="tks-search" onSubmit={(event: FormEvent) => { event.preventDefault(); void run<{ ideas: FreshIdea[] }>('ideas', { action: 'ideas', about: about.trim() }, result => setFresh(result.ideas)) }}>
          <label htmlFor="tks-about">Topic (optional)</label>
          <div><input id="tks-about" className="tks-input" value={about} maxLength={200} placeholder="Things only truckers know" onChange={event => setAbout(event.target.value)}/><button type="submit" className="adm-btn" disabled={busy !== null}>{busy === 'ideas' ? <LoaderCircle className="spin" size={16}/> : <Sparkles size={16}/>} Think up 5 more</button></div>
        </form>
        {fresh.length > 0 && <ul className="tks-ideas">{fresh.map(item => <li key={`${item.what}${item.state}${item.hook}`}><div><h3>{item.what} in {item.state}</h3><p className="tks-hook">“{item.hook}”</p><p>{item.why}</p></div>
          <button type="button" className="adm-btn" onClick={() => open({ ...project, search: `${item.what} in ${item.state}`.slice(0, 120), title: `Every ${item.what} in ${item.state}`.slice(0, 70), preset: null, maxStops: 0, startCounty: 'rule', song: null, hook: { ...project.hook, text: item.hook }, caption: item.caption, hashtags: item.hashtags })}>Use it</button></li>)}</ul>}
      </section>
    </div>}

    {tab === 'songs' && <div role="tabpanel" aria-label="Songs">
      <div className="adm-toolbar"><p className="adm-muted tks-small">{songs.live ? 'Live web search' : 'Starting list'} from {new Date(songs.checkedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}, ranked for “{project.title}”.</p>
        <button type="button" className="adm-btn" disabled={busy !== null} onClick={() => void run<SongList>('songs', { action: 'songs' }, setSongs)}>{busy === 'songs' ? <LoaderCircle className="spin" size={15}/> : <RefreshCw size={15}/>} Check what is trending now</button></div>
      <ol className="tks-ideas">{ranked.map((song, index) => <li key={`${song.title}${song.artist}`} className={`adm-card${index === 0 ? ' is-pick' : ''}`}>
        <span className="tks-rank">{index === 0 ? <Music2 size={18} aria-label="My pick"/> : index + 1}</span>
        <div><h3>{song.title} <small>{song.artist}</small> {index === 0 && <span className="adm-pill adm-pill-accent">My pick for this map</span>}</h3><p>{song.take}</p>
          <p className="adm-muted tks-small">Fit {song.fit}/10{song.videos ? ` · ${shortNumber(song.videos)} TikToks` : ''}{song.chart ? ` · #${song.chart} on Apple Music US` : ''} · {song.from}</p></div>
        <button type="button" className="adm-btn" aria-pressed={project.song?.title === song.title} onClick={() => useSong(song)}>{project.song?.title === song.title ? 'Chosen' : 'Use it'}</button>
      </li>)}</ol>
      <p className="adm-help">Your PC adds the song from TikTok’s own library when it posts, which keeps it licensed. If TikTok does not have it for your account (business accounts get a smaller library), nothing is posted and you can choose again.</p>
    </div>}
  </div>
}
