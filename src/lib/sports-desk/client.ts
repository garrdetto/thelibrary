import { generateCombos, swapWeakestLeg, type ComboResult } from './combos'
import { buildSportBook, type SportBook } from './engine'
import { hashSeed } from './math'
import { SPORT_IDS } from './sports'
import type { Combo, ComboRequest, Leg, SportId } from './types'

let worker: Worker | null = null
let failed = false
let next = 0

function getWorker() {
  if (failed || typeof Worker === 'undefined') return null
  try {
    worker ??= new Worker(new URL('./desk.worker.ts', import.meta.url), { type: 'module' })
    return worker
  } catch {
    failed = true
    return null
  }
}

type Reply = { id: number; progress?: number; label?: string; done?: boolean; error?: string; books?: Record<SportId, SportBook>; result?: ComboResult; combo?: Combo | null }

function ask<T>(message: Record<string, unknown>, pick: (reply: Reply) => T, fallback: () => T | Promise<T>, onProgress?: (share: number, label?: string) => void): Promise<T> {
  const current = getWorker()
  if (!current) return Promise.resolve().then(fallback)
  const id = ++next
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      current.removeEventListener('message', onMessage)
      current.removeEventListener('error', onError)
    }
    const onMessage = (event: MessageEvent<Reply>) => {
      if (event.data.id !== id) return
      if (!event.data.done) { onProgress?.(event.data.progress ?? 0, event.data.label); return }
      cleanup()
      if (event.data.error) reject(new Error(event.data.error))
      else resolve(pick(event.data))
    }
    const onError = () => {
      cleanup()
      failed = true
      worker = null
      Promise.resolve().then(fallback).then(resolve, reject)
    }
    current.addEventListener('message', onMessage)
    current.addEventListener('error', onError)
    current.postMessage({ ...message, id })
  })
}

/** Builds every sport's league, form tables and trained model in a background thread, falling back to this thread with a pause between sports. */
export function loadBooks(seed: number, onProgress?: (share: number, label?: string) => void) {
  return ask({ type: 'books', seed }, reply => reply.books!, async () => {
    const books = {} as Record<SportId, SportBook>
    for (const [position, sport] of SPORT_IDS.entries()) {
      await new Promise(resolve => setTimeout(resolve, 0))
      books[sport] = buildSportBook(sport, hashSeed(`${seed}:${sport}`))
      onProgress?.((position + 1) / SPORT_IDS.length, sport)
    }
    return books
  }, onProgress)
}

export const runCombos = (legs: Leg[], request: ComboRequest, onProgress?: (share: number) => void) =>
  ask({ type: 'combos', legs, request }, reply => reply.result!, () => generateCombos(legs, request, onProgress), onProgress)

export const runSwap = (combo: Combo, legs: Leg[], request: ComboRequest) =>
  ask({ type: 'swap', combo, legs, request }, reply => reply.combo ?? null, () => swapWeakestLeg(combo, legs, request))

export interface TicketLeg {
  matchupId: string
  ticker: string
  side: 'yes' | 'no'
  label: string
  sport: SportId
  prob: number
  price: number
  result?: 'won' | 'lost' | null
}

export interface Ticket {
  id: string
  createdAt: number
  source: 'sim' | 'kalshi'
  status: 'open' | 'won' | 'lost' | 'void'
  stake: number
  contracts: number
  costPerContract: number
  modelProb: number
  marketProb: number
  legs: TicketLeg[]
  settledAt: number | null
  pnl: number | null
}

export interface KalshiMarketRow {
  ticker: string
  event: string
  title: string
  side: string
  closes: string | null
  yesBid: number | null
  yesAsk: number | null
  last: number | null
  volume: number
  volume24h: number
  openInterest: number
}

async function request<T>(init?: RequestInit, query = ''): Promise<T> {
  const response = await fetch(`/api/sports-desk${query}`, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  const body = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(body.error ?? 'The sports desk is unavailable right now.')
  return body
}

export const fetchTickets = () => request<{ tickets: Ticket[] }>(undefined, '?tickets=1').then(body => body.tickets)
export const postTickets = (body: Record<string, unknown>) => request<{ tickets: Ticket[] }>({ method: 'POST', body: JSON.stringify(body) }).then(result => result.tickets)
export const fetchKalshiMarkets = (sport: SportId) => request<{ markets: KalshiMarketRow[]; latency: number; series: string; fetchedAt: string }>(undefined, `?kalshi=${sport}`)
export const fetchKalshiBook = (ticker: string) => request<{ book: { yes: { price: number; size: number }[]; no: { price: number; size: number }[] }; latency: number }>(undefined, `?book=${encodeURIComponent(ticker)}`)
