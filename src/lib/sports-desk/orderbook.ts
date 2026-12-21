import type { BookLevel, Fill, LegSide, OrderBook } from './types'

export const FEE_RATE = 0.07

/** Kalshi's trading fee for one order: 7% of contracts × price × (1 − price), rounded up to the next cent. */
export function kalshiFee(contracts: number, price: number) {
  if (contracts <= 0) return 0
  return Math.ceil(FEE_RATE * contracts * price * (1 - price) * 100 - 1e-9) / 100
}

export const feePerContract = (price: number) => FEE_RATE * price * (1 - price)

/** Asks to buy one side, best first, in dollars. Kalshi books hold bids only: a YES ask at p is a NO bid at 1 − p. */
export function asksFor(book: OrderBook, side: LegSide): BookLevel[] {
  const opposite = side === 'yes' ? book.no : book.yes
  return opposite.map(level => ({ price: Math.round((1 - level.price) * 10000) / 10000, size: level.size })).sort((a, b) => a.price - b.price)
}

export function bidsFor(book: OrderBook, side: LegSide): BookLevel[] {
  return [...(side === 'yes' ? book.yes : book.no)].sort((a, b) => b.price - a.price)
}

export const bestAsk = (book: OrderBook, side: LegSide) => asksFor(book, side)[0]?.price ?? NaN
export const bestBid = (book: OrderBook, side: LegSide) => bidsFor(book, side)[0]?.price ?? NaN

/** Walks the asks to spend up to `stake` dollars including the fee, and returns the volume-weighted average price and its slippage against the best ask. */
export function fillForStake(asks: readonly BookLevel[], stake: number): Fill {
  const best = asks[0]?.price ?? NaN
  let contracts = 0
  let cost = 0
  let levels = 0
  for (const level of asks) {
    if (cost >= stake) break
    const unit = level.price + FEE_RATE * level.price * (1 - level.price)
    const affordable = Math.floor((stake - cost) / unit + 1e-9)
    const take = Math.min(level.size, affordable)
    if (take <= 0) break
    contracts += take
    cost += take * level.price
    levels++
    if (take < level.size) break
  }
  const fee = kalshiFee(contracts, contracts ? cost / contracts : 0)
  const vwap = contracts ? cost / contracts : best
  const depthDollars = asks.reduce((sum, level) => sum + level.size * level.price, 0)
  const complete = stake <= 0 || depthDollars * 1.08 >= stake
  return { contracts, cost, fee, vwap, bestAsk: best, slippage: Number.isFinite(best) ? vwap - best : 0, levels, complete }
}

export function fillForContracts(asks: readonly BookLevel[], wanted: number): Fill {
  const best = asks[0]?.price ?? NaN
  let contracts = 0
  let cost = 0
  let levels = 0
  for (const level of asks) {
    if (contracts >= wanted) break
    const take = Math.min(level.size, wanted - contracts)
    contracts += take
    cost += take * level.price
    levels++
  }
  const vwap = contracts ? cost / contracts : best
  return { contracts, cost, fee: kalshiFee(contracts, vwap), vwap, bestAsk: best, slippage: Number.isFinite(best) ? vwap - best : 0, levels, complete: contracts >= wanted }
}

/** Cost of one contract including its share of the fee. */
export const costPerContract = (fill: Fill) => fill.contracts ? (fill.cost + fill.fee) / fill.contracts : fill.bestAsk + feePerContract(fill.bestAsk)

/** Net expected value per dollar spent: a contract pays $1 if it wins. */
export const netEdge = (probability: number, unitCost: number) => unitCost > 0 && unitCost < 1 ? probability / unitCost - 1 : -1

/** Full-Kelly fraction of bankroll for a binary contract that costs `unitCost` and pays $1. */
export function kellyFraction(probability: number, unitCost: number) {
  if (!(unitCost > 0 && unitCost < 1)) return 0
  return Math.max(0, (probability - unitCost) / (1 - unitCost))
}

/** Stake sized by fractional Kelly, re-priced against the book twice so the slippage of the stake itself is counted. */
export function sizeStake(asks: readonly BookLevel[], probability: number, bankroll: number, multiplier: number) {
  let fill = fillForStake(asks, Math.min(bankroll * 0.001 + 1, bankroll))
  let stake = 0
  for (let pass = 0; pass < 3; pass++) {
    const unit = costPerContract(fill)
    stake = bankroll * multiplier * kellyFraction(probability, unit)
    if (stake < 1) return { stake: 0, fill: fillForStake(asks, 0), unit }
    fill = fillForStake(asks, stake)
  }
  return { stake: fill.cost + fill.fee, fill, unit: costPerContract(fill) }
}

export interface OrderPayload {
  endpoint: string
  body: Record<string, string | number | boolean>
}

const dollars = (value: number) => value.toFixed(4)

/** The request bodies a buy would use, for display only: the current events order shape and the older v2 portfolio order shape. Nothing here sends them. */
export function orderPayloads(ticker: string, side: LegSide, contracts: number, limit: number, clientOrderId: string): OrderPayload[] {
  const yesPrice = side === 'yes' ? limit : 1 - limit
  return [
    {
      endpoint: 'POST /trade-api/v2/portfolio/events/orders',
      body: {
        ticker,
        side: side === 'yes' ? 'bid' : 'ask',
        count: contracts.toFixed(2),
        price: dollars(yesPrice),
        time_in_force: 'immediate_or_cancel',
        self_trade_prevention_type: 'taker_at_cross',
        client_order_id: clientOrderId,
      },
    },
    {
      endpoint: 'POST /trade-api/v2/portfolio/orders',
      body: {
        ticker,
        action: 'buy',
        side,
        count: contracts,
        type: 'limit',
        [side === 'yes' ? 'yes_price' : 'no_price']: Math.round(limit * 100),
        time_in_force: 'immediate_or_cancel',
        client_order_id: clientOrderId,
      },
    },
  ]
}

interface KalshiLevels { yes_dollars?: unknown; no_dollars?: unknown }

/** Reads a Kalshi orderbook response (`orderbook_fp` with dollar strings, or the older `orderbook` in cents). */
export function parseKalshiBook(raw: unknown): OrderBook {
  const root = (raw && typeof raw === 'object' ? raw : {}) as { orderbook_fp?: KalshiLevels; orderbook?: { yes?: unknown; no?: unknown } }
  const read = (list: unknown, cents: boolean): BookLevel[] => Array.isArray(list)
    ? list.flatMap(entry => {
      if (!Array.isArray(entry) || entry.length < 2) return []
      const price = Number(entry[0]) / (cents ? 100 : 1)
      const size = Number(entry[1])
      return price > 0 && price < 1 && size > 0 ? [{ price, size }] : []
    })
    : []
  if (root.orderbook_fp) return { yes: read(root.orderbook_fp.yes_dollars, false), no: read(root.orderbook_fp.no_dollars, false) }
  if (root.orderbook) return { yes: read(root.orderbook.yes, true), no: read(root.orderbook.no, true) }
  return { yes: [], no: [] }
}
