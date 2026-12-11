import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { actionBuyersFor, countLiveActionBuyers, ensureActionTables, loadActionWallets, markActionCoins, saveEarlyBuyers } from './action-buyers.js'

test('wallets that bought two action coins before they got big are flagged when they buy a live coin', () => {
  const database = new Database(':memory:')
  ensureActionTables(database)
  database.exec('CREATE TABLE coin_readings (mint TEXT, t INTEGER, holders INTEGER, viewers INTEGER)')
  const reading = database.prepare('INSERT INTO coin_readings VALUES (?, ?, ?, ?)')
  reading.run('CoinA', 1_000, 450, 320)
  reading.run('CoinB', 2_000, 600, 310)
  reading.run('CoinC', 3_000, 900, 120)
  const trade = database.prepare("INSERT INTO coin_trades (tx, mint, wallet, kind, usd, tokens, price_usd, at, source) VALUES (?, ?, ?, 'buy', 50, 1, 1, ?, 'test')")
  trade.run('t1', 'CoinA', 'Early', 500)
  trade.run('t2', 'CoinB', 'Early', 1_500)
  trade.run('t3', 'CoinA', 'Late', 1_500)
  trade.run('t4', 'CoinB', 'Late', 2_500)
  trade.run('t5', 'CoinA', 'Once', 600)
  assert.equal(markActionCoins(database, 10_000), 2)
  saveEarlyBuyers(database)
  const wallets = loadActionWallets(database)
  assert.deepEqual([...wallets.keys()], ['Early'])
  const now = 20 * 60_000
  trade.run('t6', 'Live', 'Early', now - 60_000)
  trade.run('t7', 'Live', 'Once', now - 60_000)
  countLiveActionBuyers(database, now)
  assert.deepEqual(actionBuyersFor('Live'), { count: 1, wallets: ['Early'] })
  assert.equal(actionBuyersFor('Other'), null)
})
