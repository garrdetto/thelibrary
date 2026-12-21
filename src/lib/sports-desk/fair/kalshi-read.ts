import { applyLiveData, readMilestone, type KalshiLive } from './live'
import { competitionOf } from './markets'
import type { ProLeague } from './leagues'

/** Reads one path of Kalshi's public trade API (no key), cached at the edge for `ttl` seconds where the caller supports it. */
export type KalshiGet = (path: string, ttl?: number) => Promise<unknown>

const num = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export interface KalshiMarket {
  custom_strike?: Record<string, unknown>
  yes_bid_size_fp?: string
  yes_ask_size_fp?: string
  result?: string
  occurrence_datetime?: string
  expected_expiration_time?: string
  rules_primary?: string
  no_bid_dollars?: string
  no_ask_dollars?: string
  previous_price_dollars?: string
  strike_type?: string
  floor_strike?: number
  cap_strike?: number
  ticker?: string
  event_ticker?: string
  title?: string
  yes_sub_title?: string
  close_time?: string
  status?: string
  yes_bid_dollars?: string
  yes_ask_dollars?: string
  last_price_dollars?: string
  volume_fp?: string
  volume_24h_fp?: string
  open_interest_fp?: string
  yes_bid?: number
  yes_ask?: number
  last_price?: number
  volume?: number
}

export function readMarket(market: KalshiMarket) {
  const cents = (dollars: string | undefined, legacy: number | undefined) => dollars !== undefined ? num(dollars) : legacy !== undefined ? legacy / 100 : null
  return {
    ticker: String(market.ticker ?? ''),
    event: String(market.event_ticker ?? ''),
    title: String(market.title ?? '').slice(0, 140),
    side: String(market.yes_sub_title ?? '').slice(0, 80),
    closes: market.close_time ?? null,
    yesBid: cents(market.yes_bid_dollars, market.yes_bid),
    yesAsk: cents(market.yes_ask_dollars, market.yes_ask),
    last: cents(market.last_price_dollars, market.last_price),
    volume: num(market.volume_fp) ?? market.volume ?? 0,
    volume24h: num(market.volume_24h_fp) ?? 0,
    openInterest: num(market.open_interest_fp) ?? 0,
  }
}

/** Both sides' quotes, the strike and the 24-hour reference price, for the analyzer. */
export function readQuote(market: KalshiMarket, series: string) {
  const base = readMarket(market)
  const strike = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
  return {
    ...base,
    series,
    noBid: num(market.no_bid_dollars),
    noAsk: num(market.no_ask_dollars),
    previous: num(market.previous_price_dollars),
    expires: typeof market.expected_expiration_time === 'string' ? market.expected_expiration_time.slice(0, 40) : null,
    starts: typeof market.occurrence_datetime === 'string' ? market.occurrence_datetime.slice(0, 40) : null,
    strikeType: typeof market.strike_type === 'string' ? market.strike_type.slice(0, 24) : null,
    competition: competitionOf(market.rules_primary),
    floor: strike(market.floor_strike),
    cap: strike(market.cap_strike),
    strikeId: market.custom_strike && typeof market.custom_strike === 'object' ? String(Object.values(market.custom_strike)[0] ?? '').slice(0, 60) || null : null,
    bidSize: num(market.yes_bid_size_fp),
    askSize: num(market.yes_ask_size_fp),
  }
}

/** Every open market of a series, following Kalshi's cursor for up to three pages of 1,000. */
export async function openMarkets(kalshi: KalshiGet, series: string) {
  const markets: KalshiMarket[] = []
  let cursor = ''
  for (let page = 0; page < 3; page++) {
    const data = await kalshi(`/markets?series_ticker=${series}&status=open&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`) as { markets?: KalshiMarket[]; cursor?: string }
    markets.push(...(data.markets ?? []))
    cursor = typeof data.cursor === 'string' ? data.cursor : ''
    if (!cursor || (data.markets ?? []).length < 1000) break
  }
  return markets
}

/** One league's quotes: each of its named series read at once on the server, so the page makes one request a league instead of one a series. */

const LIVE_WINDOW = 36 * 3_600_000

/**
 * Kalshi's live scoreboard for a league: its milestones (Kalshi's matchups) from 36 hours ago to four days ahead, with the live feed read for every
 * one that has started and not finished. The milestone list is cached a minute at the edge; the live feed a few seconds.
 */
export async function readKalshiLive(kalshi: KalshiGet, league: ProLeague, now = Date.now()): Promise<KalshiLive[]> {
  const since = new Date(now - LIVE_WINDOW).toISOString().replace(/\.\d+Z$/, 'Z')
  const filter = league.milestones.type ? `type=${encodeURIComponent(league.milestones.type)}` : `competition=${encodeURIComponent(league.milestones.competition ?? league.key)}`
  const raw: unknown[] = []
  let cursor = ''
  for (let page = 0; page < 4; page++) {
    const data = await kalshi(`/milestones?limit=500&category=Sports&minimum_start_date=${since}&${filter}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 60) as { milestones?: unknown[]; cursor?: string }
    const items = data.milestones ?? []
    raw.push(...items)
    cursor = typeof data.cursor === 'string' ? data.cursor : ''
    const last = items[items.length - 1] as { start_date?: string } | undefined
    if (!cursor || !items.length || Date.parse(last?.start_date ?? '') > now + 4 * 86_400_000) break
  }
  const gender = league.milestones.gender
  const types = new Map<string, string>()
  const items: KalshiLive[] = []
  for (const item of raw) {
    const record = item as { type?: string; details?: { gender?: string } }
    if (gender && record.details?.gender && record.details.gender !== gender) continue
    const read = readMilestone(item, now)
    if (!read || Date.parse(read.start) > now + 4 * 86_400_000) continue
    types.set(read.id, String(record.type ?? ''))
    items.push(read)
  }
  const watch = items.filter(item => item.state !== 'post' && Date.parse(item.start) <= now + 10 * 60_000).slice(0, 120)
  const byId = new Map(items.map(item => [item.id, item]))
  for (let start = 0; start < watch.length; start += 40) {
    const group = watch.slice(start, start + 40)
    const data = await kalshi(`/live_data/batch?${group.map(item => `milestone_ids=${encodeURIComponent(item.id)}`).join('&')}`, 4).catch(() => null) as { live_datas?: { milestone_id?: string; type?: string }[] | null } | null
    for (const reading of data?.live_datas ?? []) {
      const base = byId.get(String(reading.milestone_id ?? ''))
      if (base) byId.set(base.id, applyLiveData(base, reading, String(reading.type ?? types.get(base.id) ?? '')))
    }
  }
  return [...byId.values()]
}

export const HISTORY_RANGES: Record<string, { span: number; interval: 1 | 60 | 1440; ttl: number }> = {
  '6h': { span: 6 * 3600, interval: 1, ttl: 10 },
  '1d': { span: 86400, interval: 1, ttl: 20 },
  '1w': { span: 7 * 86400, interval: 60, ttl: 120 },
  '1m': { span: 30 * 86400, interval: 60, ttl: 300 },
  all: { span: 365 * 86400, interval: 1440, ttl: 900 },
}

interface Candle { end_period_ts?: number; volume_fp?: string; price?: { close_dollars?: string; mean_dollars?: string }; yes_bid?: { close_dollars?: string }; yes_ask?: { close_dollars?: string } }

/** Kalshi's price history for up to four markets (both sides of a matchup), as [time, price, volume] thinned to about 240 points each. */
export async function readPriceHistory(kalshi: KalshiGet, tickers: string[], range: string, now = Date.now()) {
  const spec = HISTORY_RANGES[range] ?? HISTORY_RANGES['1d']
  const end = Math.floor(now / 1000)
  const data = await kalshi(`/markets/candlesticks?market_tickers=${tickers.map(encodeURIComponent).join(',')}&start_ts=${end - spec.span}&end_ts=${end}&period_interval=${spec.interval}`, spec.ttl) as { markets?: { market_ticker?: string; candlesticks?: Candle[] }[] }
  const series: Record<string, [number, number, number][]> = {}
  for (const market of data.markets ?? []) {
    const ticker = String(market.market_ticker ?? '')
    if (!tickers.includes(ticker)) continue
    const points: [number, number, number][] = []
    for (const candle of market.candlesticks ?? []) {
      const at = Number(candle.end_period_ts)
      const bid = num(candle.yes_bid?.close_dollars)
      const ask = num(candle.yes_ask?.close_dollars)
      const price = num(candle.price?.close_dollars) ?? (bid !== null && ask !== null ? (bid + ask) / 2 : bid ?? ask)
      if (!Number.isFinite(at) || price === null) continue
      points.push([at, Math.round(price * 10000) / 10000, Math.round((num(candle.volume_fp) ?? 0) * 100) / 100])
    }
    const step = Math.max(1, Math.ceil(points.length / 240))
    const thinned: [number, number, number][] = []
    for (let index = 0; index < points.length; index += step) {
      const bucket = points.slice(index, index + step)
      const last = bucket[bucket.length - 1]
      thinned.push([last[0], last[1], bucket.reduce((sum, point) => sum + point[2], 0)])
    }
    series[ticker] = thinned
  }
  return { range: HISTORY_RANGES[range] ? range : '1d', series, fetchedAt: new Date().toISOString() }
}
