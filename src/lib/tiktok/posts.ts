import type { Project, Song } from './project.js'

export const jobKinds = ['render', 'post', 'login', 'refresh'] as const
export type JobKind = (typeof jobKinds)[number]
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export type StudioJob = { id: string; kind: JobKind; title: string; status: JobStatus; step: string | null; progress: number; note: string | null; error: string | null; shot: string | null; videoId: string | null; createdAt: number; finishedAt: number | null }
export type StudioVideo = {
  id: string; status: 'ready' | 'posting' | 'posted'; made: boolean; title: string; caption: string; hashtags: string[]; song: Song | null; search: string | null
  seconds: number | null; width: number | null; height: number | null; fps: number | null; mbps: number | null; bytes: number | null
  watch: string | null; cover: string | null; onTikTok: boolean; postedAt: number | null; createdAt: number
  views: number; likes: number; comments: number; shares: number; saves: number; statsAt: number | null; history: [number, number][]
}
export type StudioPc = { online: boolean; checkedInAt: number | null; host: string | null; version: string | null; browser: string | null; signedIn: boolean; username: string | null; problem: string | null; statsAt: number | null }
export type StudioView = { now: number; pc: StudioPc; username: string; jobs: StudioJob[]; videos: StudioVideo[] }
export type SavedProject = { id: string; project: Project; hasRoute: boolean; updatedAt: number }

export const pcOnlineMs = 45_000
export const jobSilentMs = 3 * 60_000
export const pieceBytes = 8 * 1024 * 1024
export const maxWatchBytes = 120 * 1024 * 1024
/** How often the PC reads the numbers from TikTok while the page is open, and while it is not. */
export const statsEveryMs = { watching: 60_000, idle: 30 * 60_000 } as const

export type PostNumbers = { id: string; caption: string; createdAt: number; seconds: number | null; views: number; likes: number; comments: number; shares: number; saves: number }

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Finds the video made here that a post on TikTok came from: same words, posted after it was made, closest in time. */
export function matchPost(post: Pick<PostNumbers, 'caption' | 'createdAt'>, waiting: { id: string; text: string; sentAt: number }[]) {
  const words = plain(post.caption)
  if (words.length < 4) return null
  return waiting
    .filter(video => plain(video.text).length >= 4 && (plain(video.text).startsWith(words.slice(0, 60)) || words.startsWith(plain(video.text).slice(0, 60))))
    .filter(video => post.createdAt > video.sentAt - 10 * 60_000 && post.createdAt < video.sentAt + 2 * 3_600_000)
    .sort((a, b) => Math.abs(post.createdAt - a.sentAt) - Math.abs(post.createdAt - b.sentAt))[0]?.id ?? null
}

/** Keeps the view history short: a new point only when the number moved or an hour passed, 72 points at most. */
export function addHistory(history: [number, number][], at: number, views: number): [number, number][] {
  const last = history.at(-1)
  if (last && last[1] === views && at - last[0] < 3_600_000) return history
  const next: [number, number][] = [...history, [at, views]]
  if (next.length <= 72) return next
  return next.filter((_, index) => index === 0 || index >= next.length - 36 || index % 2 === 0)
}

export function viewsPerHour(history: [number, number][], now: number) {
  const recent = history.filter(point => now - point[0] <= 24 * 3_600_000)
  if (recent.length < 2) return null
  const [first, last] = [recent[0], recent.at(-1)!]
  const hours = (last[0] - first[0]) / 3_600_000
  return hours >= 0.05 ? Math.max(0, Math.round((last[1] - first[1]) / hours)) : null
}

export function shortNumber(value: number) {
  if (value < 10_000) return value.toLocaleString('en-US')
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}
