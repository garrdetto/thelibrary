import { feePerContract } from '../orderbook'
import type { FairRow, Outcome } from './board'
import type { EventCard } from './events'
import { tickerDate } from './events'

/** One matchup's moneyline on Polymarket: its outcomes (away team first) and their prices as chances. */
export interface PolymarketLine { slug: string; title: string; outcomes: string[]; prices: number[]; volume: number; url: string }

/** Polymarket's event-slug prefix per league, for the leagues whose two-way moneylines it lists as `<prefix>-<away>-<home>-<date>`. */
export const POLYMARKET_PREFIX: Record<string, string> = { NBA: 'nba', NFL: 'nfl', NHL: 'nhl', MLB: 'mlb', NCAAB: 'cbb', NCAAF: 'cfb' }

/** The Polymarket slug for a Kalshi team matchup: league prefix, the two team codes from the market tickers in the event's order, and its date. */
export function polymarketSlug(league: string, eventTicker: string | null, tickers: readonly (string | null)[]) {
  const prefix = POLYMARKET_PREFIX[league]
  if (!prefix || !eventTicker) return null
  const date = tickerDate(eventTicker)
  const code = eventTicker.split('-')[1]?.slice(7) ?? ''
  const teams = tickers.map(ticker => ticker?.split('-').pop() ?? '').filter(team => team && code.includes(team)).sort((a, b) => code.indexOf(a) - code.indexOf(b))
  if (!Number.isFinite(date) || teams.length !== 2) return null
  return `${prefix}-${teams[0].toLowerCase()}-${teams[1].toLowerCase()}-${new Date(date).toISOString().slice(0, 10)}`
}

/** One benchmark reading for an outcome, with where it came from. */
export interface BenchmarkReading { source: string; prob: number; url: string | null; detail: string }

/** The scan's verdict on one buyable side, in the fields the page stores and shows. */
export interface ScanFlag {
  id: string
  cardId: string
  league: string
  leagueLabel: string
  event: string
  market: string
  ticker: string
  side: 'yes' | 'no'
  ask: number
  bid: number | null
  /** Ask minus bid on this side, in dollars. */
  spread: number | null
  estimated_true_prob: number
  benchmark_source: string
  benchmarks: BenchmarkReading[]
  model_prob: number
  /** Estimated probability minus the ask. */
  edge: number
  /** Expected profit per dollar spent at the ask plus Kalshi's fee: p ÷ (ask + fee) − 1. */
  ev_per_dollar: number
  /** Expected profit per contract: p·(1 − cost) − (1 − p)·cost, cost = ask + fee. */
  ev_per_contract: number
  /** A quarter of the Kelly stake for a contract that pays $1: 0.25·(p − cost)/(1 − cost), as a share of bankroll. */
  kelly_fraction: number
  /** Expected return per dollar annualised to Kalshi's expected expiry: ev_per_dollar × 365 ÷ days. */
  apy: number | null
  expires: number | null
  /** Favourite–longshot reading: a favourite at 85¢ or more, or a longshot at 15¢ or less. */
  bias: 'favourite' | 'longshot' | null
  /** Why a side that clears the edge is not flagged, when that is the reason. */
  held: string | null
  is_underestimated: boolean
  last_scanned_at: number
}

/**
 * The scan's thresholds: the estimate must beat the ask by more than four points, on a book no wider than six cents. Where an outside price
 * exists (Polymarket), it must clear the ask by more than four points on its own. An estimate that rests on the analyzer's model alone must sit
 * within 15 points of Kalshi's own midpoint, on a contract priced 8¢ to 92¢: a wider gap, or a deep longshot, on a traded market is far more often
 * a model blind spot (an unrated team, a lineup change) than a mispricing.
 */
export const SCAN_RULES = { minEdge: 0.04, maxSpread: 0.06, maxModelGap: 0.15, modelBand: [0.08, 0.92] as const }

const DAY = 86_400_000

/**
 * Readings for each outcome of a matchup, all against Kalshi's current prices: the analyzer's own model (built from ESPN's results, the page's
 * research data), Polymarket's moneyline where it lists the matchup, and for tennis the five-signal research in place of the single model.
 */
export function benchmarksFor(card: EventCard, polymarket: Readonly<Record<string, PolymarketLine>>): Partial<Record<Outcome, BenchmarkReading[]>> {
  const out: Partial<Record<Outcome, BenchmarkReading[]>> = {}
  const add = (key: Outcome, reading: BenchmarkReading) => { (out[key] ??= []).push(reading) }
  if (card.tennis) {
    if (card.research && card.research.verdict !== 'thin') {
      const detail = `${card.research.signals.length} models from both players' results (form, surface Elo, serve and return, surface record, head to head), ±${Math.round(card.research.sigma * 100)} pts`
      add('p1', { source: 'Tennis research', prob: card.research.fair, url: null, detail })
      add('p2', { source: 'Tennis research', prob: 1 - card.research.fair, url: null, detail })
    }
  } else if (card.fair) {
    const fair = card.fair
    const detail = fair.stackHome !== null ? 'Trained model and score simulation on ESPN results, injuries and rest' : 'Score simulation on ESPN results, injuries and rest'
    add('home', { source: 'Analyzer model', prob: fair.pHome, url: null, detail })
    add('away', { source: 'Analyzer model', prob: fair.pAway, url: null, detail })
    if (card.sides.some(side => side.key === 'draw')) add('draw', { source: 'Analyzer model', prob: fair.pDraw, url: null, detail })
  }
  const slug = polymarketSlug(card.league, card.eventTicker, card.sides.map(side => side.ticker))
  const line = slug ? polymarket[slug] : undefined
  if (line && line.prices.length === 2 && card.fair) {
    const names = [card.fair.away.name.toLowerCase(), card.fair.home.name.toLowerCase()]
    const awayIndex = line.outcomes.findIndex(name => names[0].includes(name.toLowerCase()))
    const homeIndex = line.outcomes.findIndex(name => names[1].includes(name.toLowerCase()))
    const [a, h] = awayIndex >= 0 && homeIndex >= 0 && awayIndex !== homeIndex ? [awayIndex, homeIndex] : [0, 1]
    const total = line.prices[a] + line.prices[h]
    if (total > 0.5 && total < 1.5) {
      const detail = `Polymarket moneyline ${line.outcomes[a]} ${Math.round(line.prices[a] * 100)}¢ / ${line.outcomes[h]} ${Math.round(line.prices[h] * 100)}¢`
      add('away', { source: 'Polymarket', prob: line.prices[a] / total, url: line.url, detail })
      add('home', { source: 'Polymarket', prob: line.prices[h] / total, url: line.url, detail })
    }
  }
  return out
}

function evaluate(card: EventCard, row: FairRow, readings: BenchmarkReading[], yes: boolean, mid: number | null, scannedAt: number): ScanFlag {
  const prob = readings.reduce((sum, reading) => sum + (yes ? reading.prob : 1 - reading.prob), 0) / readings.length
  const cost = row.ask + feePerContract(row.ask)
  const spread = row.bid !== null && row.bid > 0 ? row.ask - row.bid : null
  const expires = row.expires ?? (row.startsAt ? row.startsAt + 3 * 3_600_000 : null)
  const days = expires ? Math.max((expires - scannedAt) / DAY, 1 / 24) : null
  const evPerDollar = cost > 0 && cost < 1 ? prob / cost - 1 : -1
  const edge = prob - row.ask
  const outside = readings.filter(reading => reading.source === 'Polymarket').map(reading => yes ? reading.prob : 1 - reading.prob)
  const modelOnly = readings.every(reading => reading.source === 'Analyzer model')
  const sideMid = mid === null ? null : yes ? mid : 1 - mid
  const passes = edge > SCAN_RULES.minEdge && spread !== null && spread <= SCAN_RULES.maxSpread + 1e-9 && evPerDollar > 0
  const outsideMean = outside.length ? outside.reduce((sum, value) => sum + value, 0) / outside.length : null
  const held = !passes ? null
    : outsideMean !== null && outsideMean - row.ask <= SCAN_RULES.minEdge ? `Polymarket has it at ${Math.round(outsideMean * 100)}%, not more than ${Math.round(SCAN_RULES.minEdge * 100)} points above the ask`
    : modelOnly && (row.ask < SCAN_RULES.modelBand[0] || row.ask > SCAN_RULES.modelBand[1]) ? 'Model alone on a contract priced outside 8¢–92¢'
    : modelOnly && sideMid !== null && Math.abs(prob - sideMid) > SCAN_RULES.maxModelGap ? `Model alone is ${Math.round(Math.abs(prob - sideMid) * 100)} points from Kalshi's midpoint, with no outside price to confirm it`
    : null
  return {
    id: row.id, cardId: card.id, league: row.league, leagueLabel: row.leagueLabel, event: card.title, market: row.market, ticker: row.ticker, side: row.side,
    ask: row.ask, bid: row.bid, spread,
    estimated_true_prob: prob,
    benchmark_source: [...new Set(readings.map(reading => reading.source))].join(' + '),
    benchmarks: readings.map(reading => ({ ...reading, prob: yes ? reading.prob : 1 - reading.prob })),
    model_prob: row.modelP,
    edge,
    ev_per_dollar: evPerDollar,
    ev_per_contract: prob * (1 - cost) - (1 - prob) * cost,
    kelly_fraction: cost < 1 ? Math.max(0, 0.25 * (prob - cost) / (1 - cost)) : 0,
    apy: days ? evPerDollar * 365 / days : null,
    expires,
    bias: row.ask >= 0.85 ? 'favourite' : row.ask <= 0.15 ? 'longshot' : null,
    held,
    is_underestimated: passes && !held,
    last_scanned_at: scannedAt,
  }
}

/**
 * The edge scan: every winner side of every matchup that has not started, at Kalshi's current executable ask, against the mean of its readings.
 * A side is underestimated when the benchmark beats Kalshi's executable ask by more than four points on a book no wider than six cents, with
 * positive EV after Kalshi's fee. In a two-way matchup Yes on one side and No on the other are the same position, so only the better-priced of the
 * two is kept. Returns every position that has a benchmark, underestimated ones first by EV.
 */
export function scanCards(cards: readonly EventCard[], polymarket: Readonly<Record<string, PolymarketLine>>, scannedAt: number): ScanFlag[] {
  const out: ScanFlag[] = []
  for (const card of cards) {
    if (card.state !== 'pre' || !card.priced) continue
    const readings = benchmarksFor(card, polymarket)
    const twoWay = card.sides.length === 2
    const best = new Map<string, ScanFlag>()
    for (const side of card.sides) {
      const found = readings[side.key]
      if (!found?.length) continue
      const other = card.sides.find(item => item.key !== side.key)?.key ?? side.key
      for (const [row, yes] of [[side.yes, true], [side.no, false]] as const) {
        if (!row) continue
        const flag = evaluate(card, row, found, yes, side.chance, scannedAt)
        const position = twoWay ? (yes ? side.key : other) : `${side.key}:${yes}`
        const current = best.get(position)
        if (!current || flag.ev_per_dollar > current.ev_per_dollar) best.set(position, flag)
      }
    }
    out.push(...best.values())
  }
  return out.sort((a, b) => Number(b.is_underestimated) - Number(a.is_underestimated) || b.ev_per_dollar - a.ev_per_dollar)
}

/** Polymarket's `/events?slug=` reply as moneylines by slug: the two-outcome market Polymarket tags as the moneyline, or the event's only market. */
export function readPolymarket(raw: unknown): Record<string, PolymarketLine> {
  const out: Record<string, PolymarketLine> = {}
  const parseList = (value: unknown): unknown[] => {
    if (Array.isArray(value)) return value
    if (typeof value !== 'string') return []
    try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed : [] } catch { return [] }
  }
  for (const event of Array.isArray(raw) ? raw : []) {
    const record = (event && typeof event === 'object' ? event : {}) as { slug?: unknown; title?: unknown; markets?: unknown; volume?: unknown }
    const slug = typeof record.slug === 'string' ? record.slug.slice(0, 100) : ''
    const markets = (Array.isArray(record.markets) ? record.markets : []) as { sportsMarketType?: unknown; outcomes?: unknown; outcomePrices?: unknown; closed?: unknown; volume?: unknown }[]
    const market = markets.find(item => item.sportsMarketType === 'moneyline') ?? (markets.length === 1 ? markets[0] : undefined)
    if (!slug || !market || market.closed === true) continue
    const outcomes = parseList(market.outcomes).map(item => String(item).slice(0, 60))
    const prices = parseList(market.outcomePrices).map(Number)
    if (outcomes.length !== 2 || prices.length !== 2 || prices.some(value => !Number.isFinite(value) || value <= 0 || value >= 1)) continue
    out[slug] = { slug, title: typeof record.title === 'string' ? record.title.slice(0, 120) : slug, outcomes, prices, volume: Number(market.volume ?? record.volume) || 0, url: `https://polymarket.com/event/${slug}` }
  }
  return out
}
