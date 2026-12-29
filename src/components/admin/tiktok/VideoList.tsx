import { useState } from 'react'
import { ChartNoAxesColumn, Heart, LoaderCircle, MessageCircle, Pencil, RefreshCw, Send, Share2, Trash2 } from 'lucide-react'
import { shortNumber, viewsPerHour, type StudioPc, type StudioVideo } from '@/lib/tiktok/posts'
import { cleanHashtags, postText } from '@/lib/tiktok/project'
import { ago, clock, megabytes } from './api'

function Trend({ history }: { history: [number, number][] }) {
  if (history.length < 2) return null
  const from = history[0][0], span = Math.max(1, history.at(-1)![0] - from), values = history.map(point => point[1]), low = Math.min(...values), rise = Math.max(1, Math.max(...values) - low)
  const line = history.map(([at, views]) => `${((at - from) / span * 118 + 1).toFixed(1)},${(29 - (views - low) / rise * 26).toFixed(1)}`).join(' ')
  return <svg className="tks-trend" viewBox="0 0 120 30" role="img" aria-label={`Views went from ${values[0].toLocaleString('en-US')} to ${values.at(-1)!.toLocaleString('en-US')}`}><polyline points={line}/></svg>
}

function Card({ video, now, pc, busy, act }: { video: StudioVideo; now: number; pc: StudioPc; busy: boolean; act: (body: Record<string, unknown>) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false)
  const [caption, setCaption] = useState(video.caption)
  const [tags, setTags] = useState('')
  const pace = viewsPerHour(video.history, now)

  function post(withoutSong: boolean) {
    const song = video.song && !withoutSong ? `\n\nSong added in TikTok: ${video.song.title}` : ''
    if (window.confirm(`Post this to TikTok${pc.username ? ` as @${pc.username}` : ''} now?\n\n${postText(video.caption, video.hashtags) || '(no caption)'}${song}`)) void act({ action: 'post', id: video.id, withoutSong })
  }
  function remove() {
    if (window.confirm(video.onTikTok || video.status === 'posted' ? 'Remove this from the site? It stays on TikTok.' : 'Remove this from the site? The file stays in Videos\\Map TikToks on your PC.')) void act({ action: 'delete-video', id: video.id })
  }
  async function save() { if (await act({ action: 'caption', id: video.id, caption: caption.trim(), hashtags: cleanHashtags(tags) })) setEditing(false) }

  return <li className="adm-card tks-video">
    <div className="tks-screen">{video.watch ? <video src={video.watch} poster={video.cover ?? undefined} controls playsInline preload="none" loop aria-label={video.title}/> : <p>{video.cover && <img src={video.cover} alt=""/>}<span>{video.onTikTok || video.made ? 'The copy to watch here is on its way from your PC.' : 'Not copied yet.'}</span></p>}</div>
    <div className="tks-video-body">
      <h3>{video.title}</h3>
      {video.status === 'posted' ? <>
        <p className="tks-views"><strong>{shortNumber(video.views)}</strong> views{pace !== null && pace > 0 && <span> +{shortNumber(pace)} an hour</span>}</p>
        <Trend history={video.history}/>
        <p className="tks-numbers"><span title="Likes"><Heart size={14} aria-label="Likes"/> {shortNumber(video.likes)}</span><span title="Comments"><MessageCircle size={14} aria-label="Comments"/> {shortNumber(video.comments)}</span><span title="Shares"><Share2 size={14} aria-label="Shares"/> {shortNumber(video.shares)}</span></p>
        <p className="adm-muted tks-small">{video.postedAt ? `Posted ${ago(now - video.postedAt)}` : 'Posted'}{video.statsAt ? ` · read ${ago(now - video.statsAt)}` : ' · numbers not in yet'}</p>
      </> : <p className="adm-muted tks-small">{video.seconds ? clock(video.seconds) : ''} · {video.width}×{video.height} · {video.fps} fps · {video.mbps} Mbps{video.bytes ? ` · ${megabytes(video.bytes)}` : ''}</p>}
      {editing ? <div className="tks-edit">
        <label>Caption<textarea className="tks-input" rows={3} maxLength={1500} value={caption} onChange={event => setCaption(event.target.value)}/></label>
        <label>Hashtags<input className="tks-input" value={tags} onChange={event => setTags(event.target.value)}/></label>
        <div><button type="button" className="adm-btn adm-btn-primary" disabled={busy} onClick={() => void save()}>Save</button><button type="button" className="adm-btn adm-btn-ghost" onClick={() => setEditing(false)}>Cancel</button></div>
      </div> : <p className="tks-caption">{postText(video.caption, video.hashtags) || <em>No caption</em>}</p>}
      {video.song && video.status !== 'posted' && <p className="adm-muted tks-small">Song to add: {video.song.title}{video.song.artist ? `, ${video.song.artist}` : ''}</p>}
      <div className="tks-video-actions">
        {video.status === 'posting' && <span className="adm-pill"><LoaderCircle className="spin" size={13}/> Posting</span>}
        {video.status === 'ready' && !editing && <>
          <button type="button" className="adm-btn adm-btn-primary" disabled={busy || !pc.signedIn} onClick={() => post(false)}><Send size={15}/> Post to TikTok</button>
          {video.song && <button type="button" className="adm-btn adm-btn-ghost" disabled={busy || !pc.signedIn} onClick={() => post(true)}>Post without the song</button>}
          <button type="button" className="adm-icon" aria-label="Edit the caption" title="Edit the caption" onClick={() => { setCaption(video.caption); setTags(video.hashtags.map(tag => `#${tag}`).join(' ')); setEditing(true) }}><Pencil size={16}/></button>
        </>}
        {video.status !== 'posting' && <button type="button" className="adm-icon" disabled={busy} aria-label="Remove from the site" title="Remove from the site" onClick={remove}><Trash2 size={16}/></button>}
      </div>
      {video.status === 'ready' && !pc.signedIn && <p className="adm-muted tks-small">Sign in to TikTok on your PC first (top of this page).</p>}
    </div>
  </li>
}

export function VideoList({ videos, now, pc, busy, act }: { videos: StudioVideo[]; now: number; pc: StudioPc; busy: boolean; act: (body: Record<string, unknown>) => Promise<boolean> }) {
  const posted = videos.filter(video => video.status === 'posted'), waiting = videos.filter(video => video.status !== 'posted')
  const sum = (pick: (video: StudioVideo) => number) => posted.reduce((total, video) => total + pick(video), 0)
  const card = (video: StudioVideo) => <Card key={video.id} video={video} now={now} pc={pc} busy={busy} act={act}/>
  return <>
    <section className="tks-totals" aria-label="All posts together">
      <div className="adm-card"><span>Views</span><strong>{sum(video => video.views).toLocaleString('en-US')}</strong></div>
      <div className="adm-card"><span>Likes</span><strong>{sum(video => video.likes).toLocaleString('en-US')}</strong></div>
      <div className="adm-card"><span>Comments</span><strong>{sum(video => video.comments).toLocaleString('en-US')}</strong></div>
      <div className="adm-card"><span>Posts</span><strong>{posted.length}</strong></div>
    </section>
    <div className="adm-toolbar"><p className="adm-muted tks-small"><ChartNoAxesColumn size={15} aria-hidden/> {pc.statsAt ? `Read from TikTok ${ago(now - pc.statsAt)}. While this page is open your PC reads them again about every minute.` : 'Numbers appear once your PC is signed in to TikTok.'}</p>
      <button type="button" className="adm-btn" disabled={busy || !pc.online || !pc.signedIn} onClick={() => void act({ action: 'refresh' })}><RefreshCw size={15}/> Read now</button></div>
    {waiting.length > 0 && <><h2 className="tks-heading">Ready to post</h2><ul className="tks-videos">{waiting.map(card)}</ul></>}
    <h2 className="tks-heading">On TikTok</h2>
    {posted.length ? <ul className="tks-videos">{posted.map(card)}</ul> : <p className="adm-empty">Nothing here yet. Posts you already have on TikTok appear too, once your PC is signed in.</p>}
  </>
}
