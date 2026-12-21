import { z } from 'zod'
import type { Env } from '../env.js'
import { json, readJson, requireSameOrigin } from '../http.js'
import { requireUser } from '../auth.js'
import { learningModules } from '../../lib/modules'
import { isScoredModule, scoreBoardParent } from '../../lib/module-scores'
import { PLAY_REPEAT_MS, dayOf, ensurePlaysTable } from '../module-tuning.js'

const knownIds = new Set<string>(learningModules.map(item => item.id))
const playInput = z.object({ module: z.string().refine(id => knownIds.has(id)) }).strict()
const WINDOWS = [7, 30, 90, 365, 0] as const
const SERIES_DAYS = 14
const DAY_MS = 86_400_000

interface PlayRow { module: string; plays: number; players: number; last: number }
interface ResultRow { module: string; results: number; players: number }

/**
 * POST (signed in, same-origin) `{module}`: counts one open of a module for this account today; repeats within a minute are ignored.
 * GET `?days=7|30|90|365|0` (administrators): per module, opens, distinct players and last open in the window (0 is all time), the opens
 * of each of the last 14 days, and leaderboard results saved in the same window (child boards count toward their module). Never returns account ids.
 */
export async function modulePlays(request: Request, env: Env) {
  if (request.method === 'POST') {
    requireSameOrigin(request)
    const user = await requireUser(request, env, 'Sign in to open learning modules.')
    const parsed = playInput.safeParse(await readJson(request, 200))
    if (!parsed.success) return json({ error: 'Unknown module.' }, 400)
    await ensurePlaysTable(env)
    const now = Date.now()
    await env.DB.prepare(`INSERT INTO module_plays (module, day, user_id, plays, last_at) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(module, day, user_id) DO UPDATE SET plays = module_plays.plays + 1, last_at = excluded.last_at
      WHERE excluded.last_at - module_plays.last_at >= ?`).bind(parsed.data.module, dayOf(now), user.id, now, PLAY_REPEAT_MS).run()
    return json({ counted: true })
  }
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405)
  const user = await requireUser(request, env, 'Sign in as an administrator to see module plays.')
  if (!user.isAdmin) return json({ error: 'Only administrators can see module plays.' }, 403)
  const asked = Number(new URL(request.url).searchParams.get('days') ?? 30)
  const days = (WINDOWS as readonly number[]).includes(asked) ? asked : 30
  await ensurePlaysTable(env)
  const now = Date.now()
  const fromDay = days ? dayOf(now - (days - 1) * DAY_MS) : '0000-00-00'
  const fromTime = days ? Date.parse(`${fromDay}T00:00:00Z`) : 0
  const seriesFrom = dayOf(now - (SERIES_DAYS - 1) * DAY_MS)
  const [plays, series, results, first] = await Promise.all([
    env.DB.prepare('SELECT module, SUM(plays) AS plays, COUNT(DISTINCT user_id) AS players, MAX(last_at) AS last FROM module_plays WHERE day >= ? GROUP BY module').bind(fromDay).all<PlayRow>(),
    env.DB.prepare('SELECT module, day, SUM(plays) AS plays FROM module_plays WHERE day >= ? GROUP BY module, day').bind(seriesFrom).all<{ module: string; day: string; plays: number }>(),
    env.DB.prepare('SELECT module, COUNT(*) AS results, COUNT(DISTINCT user_id) AS players FROM module_scores WHERE created_at >= ? GROUP BY module').bind(fromTime).all<ResultRow>()
      .catch(error => { if (String(error).includes('no such table')) return { results: [] as ResultRow[] }; throw error }),
    env.DB.prepare('SELECT MIN(day) AS day FROM module_plays').first<{ day: string | null }>(),
  ])
  const dayList = Array.from({ length: SERIES_DAYS }, (_, index) => dayOf(now - (SERIES_DAYS - 1 - index) * DAY_MS))
  const stats = new Map<string, { module: string; plays: number; players: number; lastAt: number | null; results: number; resultPlayers: number; daily: number[] }>()
  const entry = (module: string) => {
    let item = stats.get(module)
    if (!item) stats.set(module, item = { module, plays: 0, players: 0, lastAt: null, results: 0, resultPlayers: 0, daily: dayList.map(() => 0) })
    return item
  }
  for (const row of plays.results) {
    if (!knownIds.has(row.module)) continue
    Object.assign(entry(row.module), { plays: Number(row.plays) || 0, players: Number(row.players) || 0, lastAt: row.last ?? null })
  }
  for (const row of series.results) {
    if (!knownIds.has(row.module)) continue
    const index = dayList.indexOf(row.day)
    if (index >= 0) entry(row.module).daily[index] = Number(row.plays) || 0
  }
  for (const row of results.results) {
    if (!isScoredModule(row.module)) continue
    const parent = scoreBoardParent(row.module)
    if (!knownIds.has(parent)) continue
    const item = entry(parent)
    item.results += Number(row.results) || 0
    item.resultPlayers = Math.max(item.resultPlayers, Number(row.players) || 0)
  }
  return json({ days, since: first?.day ?? null, seriesDays: dayList, modules: [...stats.values()] }, 200, { 'Cache-Control': 'no-store' })
}
