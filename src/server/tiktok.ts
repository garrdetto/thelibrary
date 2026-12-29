import { z } from 'zod'
import type { Env } from './env.js'
import { parseStored } from './http.js'
import { projectSchema, type Project, type Song } from '../lib/tiktok/project.js'
import { addHistory, jobSilentMs, matchPost, pcOnlineMs, type JobKind, type JobStatus, type PostNumbers, type StudioJob, type StudioPc, type StudioVideo, type StudioView } from '../lib/tiktok/posts.js'

export type JobRow = { id: string; kind: JobKind; title: string; payload: string; video_id: string | null; status: JobStatus; step: string | null; progress: number; note: string | null; error: string | null; shot: number; created_at: number; heartbeat_at: number | null; finished_at: number | null }
export type VideoRow = {
  id: string; status: StudioVideo['status']; made: number; title: string; caption: string; hashtags: string; song: string | null; search: string | null; pc_file: string | null; info: string | null
  pieces: number; watch_bytes: number; cover: number; tiktok_id: string | null; sent_at: number | null; posted_at: number | null; created_at: number
  views: number; likes: number; comments: number; shares: number; saves: number; stats_at: number | null; history: string; hidden: number
}
export type VideoInfo = { seconds: number; width: number | null; height: number | null; fps: number | null; mbps: number | null; bytes: number | null }

const ready = new WeakSet<object>()

/** Also in migrations/0070_tiktok.sql; made on first use so the page never waits for a migration. */
export async function ensureTikTokTables(env: Pick<Env, 'DB'>) {
  if (ready.has(env.DB)) return
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS tiktok_projects (id TEXT PRIMARY KEY, project TEXT NOT NULL, route_key TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS tiktok_jobs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, payload TEXT NOT NULL, video_id TEXT, status TEXT NOT NULL, step TEXT, progress REAL NOT NULL DEFAULT 0, note TEXT, error TEXT, shot INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, heartbeat_at INTEGER, finished_at INTEGER)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS tiktok_jobs_status_idx ON tiktok_jobs (status, created_at)'),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS tiktok_videos (id TEXT PRIMARY KEY, status TEXT NOT NULL, made INTEGER NOT NULL, title TEXT NOT NULL, caption TEXT NOT NULL, hashtags TEXT NOT NULL DEFAULT '[]', song TEXT, search TEXT, pc_file TEXT, info TEXT, pieces INTEGER NOT NULL DEFAULT 0, watch_bytes INTEGER NOT NULL DEFAULT 0, cover INTEGER NOT NULL DEFAULT 0, tiktok_id TEXT UNIQUE, sent_at INTEGER, posted_at INTEGER, created_at INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0, comments INTEGER NOT NULL DEFAULT 0, shares INTEGER NOT NULL DEFAULT 0, saves INTEGER NOT NULL DEFAULT 0, stats_at INTEGER, history TEXT NOT NULL DEFAULT '[]', hidden INTEGER NOT NULL DEFAULT 0)"),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS tiktok_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
  ])
  ready.add(env.DB)
}

export const readState = (env: Pick<Env, 'DB'>, key: string) => env.DB.prepare('SELECT value, updated_at FROM tiktok_state WHERE key = ?').bind(key).first<{ value: string; updated_at: number }>()
export const writeState = (env: Pick<Env, 'DB'>, key: string, value: string, now = Date.now()) => env.DB.prepare('INSERT INTO tiktok_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(key, value, now).run()

export const reportSchema = z.object({
  host: z.string().max(80), version: z.string().max(20), browser: z.string().max(40).nullable(), signedIn: z.boolean(),
  username: z.string().max(40).nullable(), problem: z.string().max(400).nullable(), statsAt: z.number().int().min(0).nullable(), busy: z.string().uuid().nullable(),
}).strict()
export type PcReport = z.infer<typeof reportSchema>

const lostMessage = (kind: string) => kind === 'post'
  ? 'Your PC stopped answering while it was posting. The video may already be on TikTok, so wait for the numbers below to refresh before you post it again.'
  : 'Your PC stopped answering while it was working on this (closed, asleep or restarted). Try again.'

export async function failLostJobs(env: Env, now: number) {
  const { results } = await env.DB.prepare("SELECT id, kind, video_id FROM tiktok_jobs WHERE status = 'running' AND IFNULL(heartbeat_at, 0) < ?").bind(now - jobSilentMs).all<Pick<JobRow, 'id' | 'kind' | 'video_id'>>()
  if (!results.length) return
  await env.DB.batch(results.flatMap(row => [
    env.DB.prepare("UPDATE tiktok_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'running'").bind(lostMessage(row.kind), now, row.id),
    ...(row.kind === 'post' && row.video_id ? [env.DB.prepare("UPDATE tiktok_videos SET status = 'ready' WHERE id = ? AND status = 'posting'").bind(row.video_id)] : []),
  ]))
}

const toJob = (row: JobRow): StudioJob => ({ id: row.id, kind: row.kind, title: row.title, status: row.status, step: row.step, progress: row.progress, note: row.note, error: row.error, shot: row.shot ? `/api/tiktok?shot=${row.id}` : null, videoId: row.video_id, createdAt: row.created_at, finishedAt: row.finished_at })

function toVideo(row: VideoRow): StudioVideo {
  const info = parseStored<Partial<VideoInfo>>(row.info, {})
  return {
    id: row.id, status: row.status, made: Boolean(row.made), title: row.title, caption: row.caption, hashtags: parseStored<string[]>(row.hashtags, []), song: parseStored<Song | null>(row.song, null), search: row.search,
    seconds: info.seconds ?? null, width: info.width ?? null, height: info.height ?? null, fps: info.fps ?? null, mbps: info.mbps ?? null, bytes: info.bytes ?? null,
    watch: row.pieces ? `/api/tiktok?video=${row.id}` : null, cover: row.cover ? `/api/tiktok?cover=${row.id}` : null, onTikTok: Boolean(row.tiktok_id), postedAt: row.posted_at, createdAt: row.created_at,
    views: row.views, likes: row.likes, comments: row.comments, shares: row.shares, saves: row.saves, statsAt: row.stats_at, history: parseStored<[number, number][]>(row.history, []),
  }
}

export async function pcState(env: Env, now: number): Promise<StudioPc> {
  const row = await readState(env, 'pc'), report = parseStored<PcReport | null>(row?.value, null)
  return { online: Boolean(row && now - row.updated_at < pcOnlineMs), checkedInAt: row?.updated_at ?? null, host: report?.host ?? null, version: report?.version ?? null, browser: report?.browser ?? null, signedIn: report?.signedIn ?? false, username: report?.username ?? null, problem: report?.problem ?? null, statsAt: report?.statsAt ?? null }
}

export async function studioView(env: Env, now: number): Promise<StudioView> {
  await failLostJobs(env, now)
  const [pc, name, watched, jobs, videos] = await Promise.all([
    pcState(env, now), readState(env, 'username'), readState(env, 'watched'),
    env.DB.prepare("SELECT * FROM tiktok_jobs WHERE kind != 'refresh' OR status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 12").all<JobRow>(),
    env.DB.prepare('SELECT * FROM tiktok_videos WHERE hidden = 0 ORDER BY COALESCE(posted_at, created_at) DESC LIMIT 60').all<VideoRow>(),
  ])
  if (!watched || now - watched.updated_at > 20_000) await writeState(env, 'watched', '1', now)
  return { now, pc, username: name?.value ?? '', jobs: jobs.results.map(toJob), videos: videos.results.map(toVideo) }
}

export async function queueJob(env: Env, kind: JobKind, title: string, payload: unknown, videoId: string | null = null) {
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO tiktok_jobs (id, kind, title, payload, video_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'queued', ?)").bind(id, kind, title, JSON.stringify(payload), videoId, Date.now()).run()
  return id
}

export async function claimJob(env: Env, now: number) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const next = await env.DB.prepare("SELECT * FROM tiktok_jobs WHERE status = 'queued' ORDER BY CASE kind WHEN 'login' THEN 0 WHEN 'refresh' THEN 1 WHEN 'post' THEN 2 ELSE 3 END, created_at LIMIT 1").first<JobRow>()
    if (!next) return null
    const claimed = await env.DB.prepare("UPDATE tiktok_jobs SET status = 'running', heartbeat_at = ? WHERE id = ? AND status = 'queued'").bind(now, next.id).run()
    if (claimed.meta.changes) return { id: next.id, kind: next.kind, videoId: next.video_id, payload: parseStored<unknown>(next.payload, {}) }
  }
  return null
}

/** Stores the numbers the PC read from TikTok, linking each post to the video made here when it is one. */
export async function applyPosts(env: Env, posts: PostNumbers[], now: number) {
  const { results } = await env.DB.prepare('SELECT * FROM tiktok_videos').all<VideoRow>()
  const known = new Map(results.filter(row => row.tiktok_id).map(row => [row.tiktok_id!, row]))
  const waiting = results.filter(row => !row.tiktok_id && row.sent_at).map(row => ({ id: row.id, text: row.caption, sentAt: row.sent_at! }))
  const statements = []
  for (const post of posts) {
    let row = known.get(post.id)
    if (!row) {
      const match = matchPost(post, waiting)
      if (match) {
        waiting.splice(waiting.findIndex(video => video.id === match), 1)
        row = results.find(item => item.id === match)!
        statements.push(env.DB.prepare("UPDATE tiktok_videos SET tiktok_id = ?, status = 'posted', posted_at = ? WHERE id = ?").bind(post.id, post.createdAt, row.id))
      }
    }
    if (row) {
      const history = addHistory(parseStored<[number, number][]>(row.history, []), now, post.views)
      statements.push(env.DB.prepare('UPDATE tiktok_videos SET views = ?, likes = ?, comments = ?, shares = ?, saves = ?, stats_at = ?, history = ? WHERE id = ?').bind(post.views, post.likes, post.comments, post.shares, post.saves, now, JSON.stringify(history), row.id))
    } else {
      statements.push(env.DB.prepare("INSERT INTO tiktok_videos (id, status, made, title, caption, info, tiktok_id, posted_at, created_at, views, likes, comments, shares, saves, stats_at, history) VALUES (?, 'posted', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tiktok_id) DO NOTHING")
        .bind(crypto.randomUUID(), post.caption.slice(0, 80) || 'TikTok video', post.caption, JSON.stringify({ seconds: post.seconds }), post.id, post.createdAt, post.createdAt, post.views, post.likes, post.comments, post.shares, post.saves, now, JSON.stringify([[now, post.views]])))
    }
  }
  if (statements.length) await env.DB.batch(statements)
}

/** Posts on TikTok whose video is not stored here yet, newest first, for the PC to fetch. */
export async function postsWithoutVideo(env: Env) {
  const { results } = await env.DB.prepare('SELECT id, tiktok_id, cover FROM tiktok_videos WHERE tiktok_id IS NOT NULL AND pieces = 0 AND hidden = 0 ORDER BY posted_at DESC LIMIT 40').all<{ id: string; tiktok_id: string; cover: number }>()
  return results.map(row => ({ id: row.id, tiktokId: row.tiktok_id, cover: !row.cover }))
}

export async function savedProjects(env: Env) {
  const { results } = await env.DB.prepare('SELECT id, project, route_key, updated_at FROM tiktok_projects ORDER BY updated_at DESC LIMIT 60').all<{ id: string; project: string; route_key: string | null; updated_at: number }>()
  return results.flatMap(row => {
    const parsed = projectSchema.safeParse(parseStored<unknown>(row.project, null))
    return parsed.success ? [{ id: row.id, project: parsed.data as Project, hasRoute: Boolean(row.route_key), updatedAt: row.updated_at }] : []
  })
}
