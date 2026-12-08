import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyAxiomLists, axiomListMints, axiomListNote, axiomListsOf, axiomListsSchema, axiomListWindowMs, resetAxiomLists } from './axiom-lists.js'
import { trackerState } from './state.js'

const now = 1_800_000_000_000
const mintA = 'D2Zkpv4m8M9Yh7tSDDCtcyZb6WQYVKzkQjM4x5eMQDZB'
const mintB = 'GNphUdE4w3JX9ZtrvpDMnPg2ChWrfBX6BQ6jit5fpump'

test('coins on the Trending and Surge lists are remembered with the list they were seen on', () => {
  resetAxiomLists()
  const taken = applyAxiomLists([
    { list: 'trending', rows: [{ tokenAddress: mintA, userCount: 412, tokenTicker: 'Jojo' }, { tokenAddress: mintB }, { tokenAddress: 'not an address' }, null, 7] },
    { list: 'surge', rows: [{ tokenAddress: mintA, userCount: '420' }] },
  ], now)
  assert.equal(taken, 3)
  assert.deepEqual(axiomListsOf(mintA, now), ['trending', 'surge'])
  assert.deepEqual(axiomListsOf(mintB, now), ['trending'])
  assert.deepEqual(axiomListsOf('other', now), [])
  assert.deepEqual(axiomListMints(now).sort(), [mintA, mintB].sort())
  assert.deepEqual(trackerState.viewers.get(mintA), { count: 420, at: now, source: 'extension' })
  assert.equal(axiomListNote(now + 5_000), ', 2 on Trending, 1 on Surge')
  assert.equal(axiomListNote(now + 60_000), '')
  trackerState.viewers.delete(mintA)
})

test('a coin drops off a list once the bridge has not seen it there for three minutes', () => {
  resetAxiomLists()
  applyAxiomLists([{ list: 'trending', rows: [{ tokenAddress: mintA }, { tokenAddress: mintB }] }], now)
  applyAxiomLists([{ list: 'trending', rows: [{ tokenAddress: mintB }] }, { list: 'surge', rows: [{ tokenAddress: mintA }] }], now + 120_000)
  const later = now + axiomListWindowMs + 1_000
  assert.deepEqual(axiomListsOf(mintA, later), ['surge'])
  assert.deepEqual(axiomListsOf(mintB, later), ['trending'])
  const muchLater = now + 120_000 + axiomListWindowMs + 1_000
  assert.deepEqual(axiomListMints(muchLater), [])
  assert.deepEqual(axiomListsOf(mintA, muchLater), [])
})

test('the report only takes known lists and a bounded number of rows', () => {
  assert.equal(axiomListsSchema.safeParse([{ list: 'trending', rows: [] }]).success, true)
  assert.equal(axiomListsSchema.safeParse([{ list: 'portfolio', rows: [] }]).success, false)
  assert.equal(axiomListsSchema.safeParse([{ list: 'surge', rows: Array.from({ length: 301 }, () => ({})) }]).success, false)
  assert.equal(axiomListsSchema.safeParse([{ list: 'surge', rows: [], extra: 1 }]).success, false)
})

test('a Trending coin that is not on Pulse is followed from its row; a Pulse coin keeps its own card', async () => {
  const { applyAxiomLists } = await import('./axiom-lists.js')
  const { trackerState } = await import('./state.js')
  const now = Date.now()
  const listOnly = 'Gh9ZwEmdLJ8DscKNTkTqPbNwLNNjH7e7SjBgasSBn2kW'
  const onPulse = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'
  trackerState.pulseCards.set(onPulse, { holders: 900, devMigrated: null, devCreated: null, top10Pct: 20, devPct: 0, devSold: false, snipersPct: 0, insidersPct: 0, bundlersPct: 0, feesSol: null, txCount: 5_000, volume: 80_000, marketCap: 250_000, column: 'migrated', seenAt: now })
  applyAxiomLists([{ list: 'trending', rows: [
    { tokenAddress: listOnly, pairAddress: listOnly, tokenTicker: 'TRND', userCount: 420, marketCapUsd: 1_200_000, liquidityUsd: 90_000, volumeUsd: 300_000, txns: 2_500 },
    { tokenAddress: onPulse, userCount: 300, marketCapUsd: 1, liquidityUsd: 1 },
    { tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', userCount: 50 },
  ] }], now)
  const card = trackerState.pulseCards.get(listOnly)
  assert.equal(card?.marketCap, 1_200_000)
  assert.equal(card?.liquidityUsd, 90_000)
  assert.equal(card?.viewers, 420)
  assert.equal(card?.volume, null)
  assert.equal(trackerState.pulse.get(listOnly), now)
  assert.equal(trackerState.pulseNames.get(listOnly)?.symbol, 'TRND')
  assert.equal(trackerState.pulseCards.get(onPulse)?.marketCap, 250_000)
  assert.equal(trackerState.pulseCards.has('7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr'), false)
})
