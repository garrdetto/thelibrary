import { liveFiguresOf, type RadarHistoryPoint, type RadarLiveFigures, type RadarPayload, type RadarToken, type RadarTokenDetail } from '../../src/lib/axiom-radar-types.js'
import { openTrackerDatabase, recordHeartbeat, type TrackerDatabase } from './db.js'
import { buildTokenDetail, sharedRadarPayload } from './radar-query.js'
import { abandonIfHung, createLogger, errorMessage, isMainModule, sleep } from './runtime.js'
import { applyRadarSettings } from './settings-store.js'

const logger = createLogger('site-publisher')
const watchingIntervalMs = 1_000
const watchingPayloadMs = 1_000
const idleIntervalMs = 5_000
const watchingDetailsMs = 10_000
const idleDetailsMs = 10_000
const maxBodyBytes = 1_800_000
/** The site's ingest takes at most 300 coins; the list is already ordered pinned, then most watched. */
export const siteTokenLimit = 300
/** The most coins the leanest fallback sends, so a busy Pulse never sends fewer coins than before the limit went up. */
const fallbackTokenLimit = 160
const sendLimitMs = 30_000

function thin<T>(items: T[], limit: number) {
  if (items.length <= limit) return items
  const step = items.length / limit
  return Array.from({ length: limit }, (_, index) => items[Math.min(items.length - 1, Math.round(index * step))])
}

export function compactPayload(payload: RadarPayload): RadarPayload {
  return { ...payload, tokens: payload.tokens.slice(0, siteTokenLimit).map(token => ({ ...token, history: thin<RadarHistoryPoint>(token.history, 45) })) }
}

const byteSize = (text: string) => Buffer.byteLength(text, 'utf8')

/** The first body, from fullest to leanest, that fits under the site's upload limit (measured in bytes, as the site measures it). */
export function fitBody(candidates: Array<() => unknown>, limit = maxBodyBytes) {
  for (const candidate of candidates) {
    const body = JSON.stringify(candidate())
    if (byteSize(body) <= limit) return body
  }
  return null
}

/** The payload with shorter histories and without the per-coin score trail, for when every Pulse coin will not fit otherwise. */
export function slimPayload(payload: RadarPayload, ledgersFor = Infinity): RadarPayload {
  const keep = new Set([...payload.tokens].sort((first, second) => second.score - first.score).slice(0, ledgersFor).map(token => token.mint))
  return { ...payload, tokens: payload.tokens.map(token => ({ ...token, ...(keep.has(token.mint) ? {} : { scoreLedger: undefined, spark: { fast: [], slow: [] }, wallets: token.wallets ? { ...token.wallets, top: [] } : token.wallets, early: token.early ? { ...token.early, signs: [], missing: [] } : token.early }), history: thin<RadarHistoryPoint>(token.history, 15), scoreTrail: token.scoreTrail ? { points: token.scoreTrail.points.slice(-30), changes: token.scoreTrail.changes.slice(-3) } : token.scoreTrail })) }
}

/** One coin with its numbers kept and its long explanations dropped: score breakdowns, check details, factors and the score trail. */
export function leanToken(token: RadarToken): RadarToken {
  return {
    ...token,
    scoreLedger: undefined,
    scoreParts: undefined,
    scoreTrail: undefined,
    factors: [],
    spark: { fast: [], slow: [] },
    history: thin<RadarHistoryPoint>(token.history, 6),
    quality: { score: token.quality.score, checks: token.quality.checks.filter(check => check.status !== 'pass').map(check => ({ label: check.label, status: check.status, detail: '' })) },
    outlook: token.outlook ? { ...token.outlook, reasons: [] } : token.outlook,
    explode: token.explode ? { ...token.explode, reasons: [] } : token.explode,
    maker: token.maker ? { ...token.maker, reasons: [] } : token.maker,
    dex: token.dex ? { ...token.dex, checks: [] } : token.dex,
    safetyPlan: token.safetyPlan ? { ...token.safetyPlan, triggers: [], summary: '' } : token.safetyPlan,
    wallets: token.wallets ? { ...token.wallets, top: [] } : token.wallets,
    early: token.early ? { ...token.early, signs: [], missing: [] } : token.early,
  }
}

/** The slim payload with every coin outside the `fullFor` best-scored (and pinned) coins made lean, so twice as many coins fit. */
export function leanPayload(payload: RadarPayload, fullFor: number, tokenLimit = siteTokenLimit): RadarPayload {
  const tokens = payload.tokens.slice(0, tokenLimit)
  const keep = new Set([...tokens].sort((first, second) => second.score - first.score).slice(0, fullFor).map(token => token.mint))
  for (const token of tokens) if (token.pinned) keep.add(token.mint)
  return { ...payload, tokens: tokens.map(token => (keep.has(token.mint) ? token : leanToken(token))) }
}

function slimLive(live: { at: number; tokens: Record<string, RadarLiveFigures> } | undefined) {
  if (!live) return live
  return { at: live.at, tokens: Object.fromEntries(Object.entries(live.tokens).map(([mint, figures]) => [mint, { ...figures, scoreLedger: undefined, scoreTrail: undefined, momentum: figures.momentum ? { ...figures.momentum, positives: [], penalties: [] } : figures.momentum, axiomScore: figures.axiomScore ? { ...figures.axiomScore, parts: [] } : figures.axiomScore }])) }
}

const detailCache = new Map<string, { at: number; detail: RadarTokenDetail }>()
const detailsPerCycle = 12

/** Rebuilds the detail pages of the dozen coins whose copy is oldest. Building all of them at once blocked the tracker for about 3 s; a few each second keeps every loop on time and every page under ~15 s old. */
function refreshDetails(database: TrackerDatabase, payload: RadarPayload, now: number) {
  const mints = new Set(payload.tokens.map(token => token.mint))
  for (const mint of detailCache.keys()) if (!mints.has(mint)) detailCache.delete(mint)
  const due = [...mints].sort((first, second) => (detailCache.get(first)?.at ?? 0) - (detailCache.get(second)?.at ?? 0)).slice(0, detailsPerCycle)
  for (const mint of due) {
    const detail = buildTokenDetail(database, mint)
    if (detail) detailCache.set(mint, { at: now, detail })
  }
}

function collectDetails(payload: RadarPayload, historyLimit: number) {
  const details: Record<string, RadarTokenDetail> = {}
  for (const token of payload.tokens) {
    const detail = detailCache.get(token.mint)?.detail
    if (detail) details[token.mint] = { ...detail, history: thin(detail.history, historyLimit), live: thin(detail.live, 90), axiomChart: detail.axiomChart ? thin(detail.axiomChart, historyLimit) : undefined, token: { ...detail.token, history: thin(detail.token.history, 45), spark: { fast: [], slow: [] } } }
  }
  return details
}

function send(endpoint: string, token: string, body: string) {
  return abandonIfHung('site upload', sendLimitMs, async () => {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body, signal: AbortSignal.timeout(15_000) })
    return { response, result: await response.json().catch(() => ({})) as { watching?: boolean; error?: string; settings?: unknown } }
  })
}

export function startSitePublisher(database: TrackerDatabase, signal: AbortSignal) {
  const token = process.env.AXIOM_RADAR_TOKEN?.trim() ?? ''
  const origin = (process.env.AXIOM_SITE_ORIGIN?.trim() || 'https://thelibrary.garrdetto.workers.dev').replace(/\/$/, '')
  if (token.length < 24) {
    logger.warn('AXIOM_RADAR_TOKEN is missing or shorter than 24 characters; nothing is sent to the site')
    recordHeartbeat(database, 'site-publisher', 'disabled', 'AXIOM_RADAR_TOKEN missing')
    return Promise.resolve()
  }
  const endpoint = `${origin}/api/admin/axiom/ingest`
  logger.info('Publishing radar updates to the site', { endpoint })
  return (async () => {
    let watching = false
    let lastDetailsAt = 0
    let lastPayloadAt = 0
    let liveSupported = true
    let liveRetryAt = 0
    let failures = 0
    while (!signal.aborted) {
      const started = Date.now()
      try {
        const full = sharedRadarPayload(database)
        if (!liveSupported && started >= liveRetryAt) liveSupported = true
        const live = watching && liveSupported ? { at: full.generatedAt, tokens: Object.fromEntries(full.tokens.map(token => [token.mint, liveFiguresOf(token)])) } : undefined
        const payloadDue = !live || started - lastPayloadAt >= watchingPayloadMs
        const payload = compactPayload(full)
        refreshDetails(database, payload, started)
        const detailsDue = payloadDue && started - lastDetailsAt >= (watching ? watchingDetailsMs : idleDetailsMs)
        const body = fitBody(!payloadDue ? [() => ({ live }), () => ({ live: slimLive(live) })] : [
          ...(detailsDue ? [() => ({ payload, live, details: collectDetails(payload, 180) }), () => ({ payload, live, details: collectDetails(payload, 60) })] : []),
          () => ({ payload, live }),
          () => ({ payload }),
          () => ({ payload: slimPayload(payload) }),
          () => ({ payload: slimPayload(payload, 40) }),
          () => ({ payload: leanPayload(slimPayload(payload, 40), 60) }),
          () => ({ payload: leanPayload(slimPayload(payload, 20), 20) }),
          () => ({ payload: leanPayload(slimPayload(payload, 20), 20, fallbackTokenLimit) }),
        ])
        if (!body) throw new Error('The radar update is larger than the site accepts even after trimming')
        const { response, result } = await send(endpoint, token, body)
        if (result.settings) applyRadarSettings(result.settings)
        if (response.status === 400 && live) {
          liveSupported = false
          liveRetryAt = started + 10 * 60_000
          logger.info('The site does not take per-second updates yet; sending every 3 seconds until it is redeployed')
          continue
        }
        if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`)
        if (detailsDue && body.includes('"details"')) lastDetailsAt = started
        if (payloadDue) lastPayloadAt = started
        if (Boolean(result.watching) !== watching) logger.info(result.watching ? 'An admin is watching; sending viewers every second' : 'Nobody is watching; sending every 5 seconds')
        watching = Boolean(result.watching)
        failures = 0
        recordHeartbeat(database, 'site-publisher', 'ok', `${payload.tokens.length} coins sent${watching ? ', admin watching' : ''}`)
      } catch (error) {
        failures += 1
        recordHeartbeat(database, 'site-publisher', 'error', errorMessage(error))
        if (failures === 1 || failures % 10 === 0) logger.warn('Could not send the radar update to the site', { error: errorMessage(error), failures })
      }
      const interval = failures ? Math.min(60_000, 5_000 * failures) : !watching ? idleIntervalMs : liveSupported ? watchingIntervalMs : watchingPayloadMs
      await sleep(Math.max(250, interval - (Date.now() - started)), signal)
    }
  })()
}

if (isMainModule(import.meta.url)) {
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  process.once('SIGTERM', () => controller.abort())
  void startSitePublisher(openTrackerDatabase(), controller.signal)
}
