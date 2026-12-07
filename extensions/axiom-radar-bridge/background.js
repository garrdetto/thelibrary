const defaultPort = 8791
const tripWindow = 30
const roundTrips = []
let trackerSettings = null

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.port || changes.trackerUrl || changes.bridgeKey)) trackerSettings = null
})

/** Where the tracker is: `trackerUrl` (a server address) when set, otherwise the tracker on this computer at `port`. */
async function tracker() {
  if (trackerSettings) return trackerSettings
  const { port, trackerUrl, bridgeKey } = await chrome.storage.local.get(['port', 'trackerUrl', 'bridgeKey'])
  const base = String(trackerUrl ?? '').trim().replace(/\/+$/, '') || `http://127.0.0.1:${Number(port) || defaultPort}`
  const key = String(bridgeKey ?? '').trim()
  trackerSettings = { base, headers: key ? { Authorization: `Bearer ${key}` } : {}, remote: !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base) }
  return trackerSettings
}

async function trackerFetch(path, init = {}) {
  const { base, headers } = await tracker()
  return fetch(`${base}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } })
}

function medianTrip() {
  if (!roundTrips.length) return null
  const sorted = [...roundTrips].sort((first, second) => first - second)
  return Math.round(sorted[Math.floor(sorted.length / 2)])
}

async function gzipped(text) {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
}

/** Posts one report; to a server it goes gzip-compressed, and every post carries the median round trip of the last 30 so the tracker can show it. */
async function postReport(report) {
  const { remote } = await tracker()
  const text = JSON.stringify(report)
  const headers = { 'Content-Type': 'application/json' }
  const trip = medianTrip()
  if (trip !== null) headers['X-Bridge-Rtt'] = String(trip)
  let body = text
  if (remote && text.length > 1024) {
    body = await gzipped(text)
    headers['Content-Encoding'] = 'gzip'
  }
  const started = performance.now()
  const response = await trackerFetch('/extension/report', { method: 'POST', headers, body })
  roundTrips.push(performance.now() - started)
  if (roundTrips.length > tripWindow) roundTrips.shift()
  return response
}

const pinnedTabs = new Set()
let pollList = { at: 0, mints: [], hot: [] }

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'axiom-radar-poll-list' || !sender.tab?.url?.startsWith('https://axiom.trade/')) return
  void (async () => {
    if (Date.now() - pollList.at > 5000) {
      try {
        const response = await trackerFetch('/extension/status')
        const { tracked = [], hot = [] } = await response.json()
        pollList = { at: Date.now(), mints: tracked.map(item => item.mint).filter(Boolean).slice(0, 60), hot: Array.isArray(hot) ? hot.filter(mint => typeof mint === 'string').slice(0, 10) : [] }
      } catch {
        pollList = { at: Date.now(), mints: pollList.mints, hot: pollList.hot }
      }
    }
    sendResponse({ mints: pollList.mints, hot: pollList.hot })
  })()
  return true
})

/** The fast lane: Pulse rows for the top momentum coins, posted the moment Axiom changes them (a few times a second at most). */
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'axiom-radar-hot' || !sender.tab?.url?.startsWith('https://axiom.trade/') || !Array.isArray(message.rows)) return
  void (async () => {
    try {
      const response = await trackerFetch('/extension/hot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usdPerSol: message.usdPerSol, rows: message.rows.slice(0, 10) }) })
      const result = await response.json().catch(() => ({}))
      if (response.ok && Array.isArray(result.hot)) pollList = { ...pollList, hot: result.hot.filter(mint => typeof mint === 'string').slice(0, 10) }
    } catch { }
  })()
})

chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: 'https://axiom.trade/*' }).catch(() => [])
  for (const tab of tabs) if (tab.id !== undefined) chrome.tabs.reload(tab.id).catch(() => undefined)
})

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'axiom-radar-report' || !sender.tab?.url?.startsWith('https://axiom.trade/')) return
  if (onShow && sender.tab.id === onShow.tabId && message.report?.stats) onShow = { ...onShow, awaitingFigures: false, gotFigures: true }
  if (sender.tab.id !== undefined && !pinnedTabs.has(sender.tab.id)) {
    pinnedTabs.add(sender.tab.id)
    chrome.tabs.update(sender.tab.id, { autoDiscardable: false }).catch(() => pinnedTabs.delete(sender.tab.id))
  }
  void (async () => {
    try {
      const send = postReport
      let response = await send(message.report)
      if (response.status === 400 && (message.report?.stats || message.report?.pulse || message.report?.api || message.report?.streams || message.report?.lists || message.report?.probe || message.report?.digest || message.report?.discover || message.report?.tabs)) {
        const { stats, pulse, api, streams, lists, probe, digest, discover, tabs, ...plain } = message.report
        response = await send(plain)
      }
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`)
      await chrome.storage.local.set({ lastSentAt: Date.now(), lastMatched: result.matched ?? 0, lastError: null, lastTripMs: medianTrip() })
    } catch (error) {
      await chrome.storage.local.set({ lastError: `${error instanceof Error ? error.message : error} (is the tracker running with AXIOM_COLLECTOR=extension, and are its address and key right?)`, lastErrorAt: Date.now() })
    }
  })()
})

const cycleStepMs = 6_000
const cycleMinMs = 4_000
const cycleMaxMs = 15_000
const revisitAfterMs = 45_000
const visitedAt = new Map()
const tabsOpenedAt = new Map()
const tabsEveryMs = 10 * 60_000
let lastStepAt = 0
let onShow = null

const watchRetryMs = 30_000
const watchTriedAt = new Map()

/** Asks the coin page to set its Axiom watchlist star, retrying while the page loads, then tells the tracker how it went. */
async function runWatchJob(tabId, job) {
  const started = Date.now()
  let answer = null
  while (Date.now() - started < cycleMaxMs - 1_000) {
    await new Promise(resolve => setTimeout(resolve, 1_500))
    answer = await chrome.tabs.sendMessage(tabId, { type: 'axiom-radar-star', mint: job.mint, pairAddress: job.pairAddress, want: job.action === 'add' }).catch(() => null)
    if (answer?.done) break
  }
  if (onShow?.tabId === tabId) onShow = { ...onShow, awaitingFigures: false, gotFigures: true }
  const ok = Boolean(answer?.done && answer.ok)
  await trackerFetch('/extension/watchlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mint: job.mint, pairAddress: job.pairAddress, symbol: String(job.symbol ?? '').slice(0, 40), action: job.action, ok, ...(ok ? { reason: String(job.reason ?? '').slice(0, 200) } : { reason: String(answer?.reason ?? 'the star button did not load').slice(0, 200) }) }),
  }).catch(() => undefined)
  const { watchlistDone = 0 } = await chrome.storage.local.get('watchlistDone')
  await chrome.storage.local.set({ watchlistDone: watchlistDone + (ok ? 1 : 0), watchlistLast: { symbol: job.symbol, action: job.action, ok, at: Date.now() } })
}

function nextWatchJob(watchlist, now) {
  if (!watchlist) return null
  const jobs = [...(watchlist.remove ?? []).map(item => ({ ...item, action: 'remove' })), ...(watchlist.add ?? []).map(item => ({ ...item, action: 'add' }))]
  for (const [key, at] of watchTriedAt) if (now - at > 10 * 60_000) watchTriedAt.delete(key)
  return jobs.find(job => job.pairAddress && job.mint && now - (watchTriedAt.get(`${job.action}:${job.mint}`) ?? 0) > watchRetryMs) ?? null
}

async function showInCycler(pulseTab, url) {
  const tab = await existingCyclerTab()
  if (tab) {
    await chrome.tabs.update(tab.id, { url, autoDiscardable: false })
    return tab.id
  }
  const created = await chrome.tabs.create({ url, active: false, windowId: pulseTab.windowId, index: pulseTab.index + 1 })
  await chrome.storage.session.set({ cyclerTabId: created.id })
  await chrome.tabs.update(created.id, { autoDiscardable: false })
  return created.id
}

/** Asks the coin page to open its Holders and Top Traders tabs, retrying while the page loads; the page's turn lasts until it is done. */
async function runTabsJob(tabId) {
  const started = Date.now()
  let answer = null
  while (Date.now() - started < cycleMaxMs - 1_000) {
    await new Promise(resolve => setTimeout(resolve, 1_500))
    if (onShow?.tabId !== tabId) return
    answer = await chrome.tabs.sendMessage(tabId, { type: 'axiom-radar-open-tabs' }).catch(() => null)
    if (answer?.done) break
  }
  if (onShow?.tabId === tabId) onShow = { ...onShow, awaitingTabs: false }
  const { listTabsOpened = 0 } = await chrome.storage.local.get('listTabsOpened')
  await chrome.storage.local.set({ listTabsOpened: listTabsOpened + (answer?.ok ? 1 : 0), listTabsLast: { ok: Boolean(answer?.ok), reason: answer?.reason ?? null, at: Date.now() } })
}

/** How long the coin page on show keeps its turn: until its holder figures arrive (they load about 6 seconds in) or 15 seconds pass, and 6 seconds when only its viewer count is wanted. */
function turnOver(now) {
  const shown = now - lastStepAt
  if (!onShow) return shown >= cycleStepMs
  if (onShow.awaitingTabs) return shown >= cycleMaxMs + 5_000
  if (onShow.awaitingFigures) return shown >= cycleMaxMs
  return shown >= (onShow.gotFigures ? cycleMinMs : cycleStepMs)
}

async function existingCyclerTab() {
  const { cyclerTabId } = await chrome.storage.session.get('cyclerTabId')
  if (!cyclerTabId) return null
  try { return await chrome.tabs.get(cyclerTabId) } catch { return null }
}

async function stepMissingViewers(pulseTab) {
  const now = Date.now()
  if (!turnOver(now)) return
  lastStepAt = now
  onShow = null
  const { cycleMissing = true, keepWatchlist = true } = await chrome.storage.local.get(['cycleMissing', 'keepWatchlist'])
  if (!cycleMissing && !keepWatchlist) return
  const response = await trackerFetch('/extension/status')
  const { missing = [], stale = [], visit = [], watchlist = null } = await response.json()
  const job = keepWatchlist ? nextWatchJob(watchlist, now) : null
  if (job) {
    watchTriedAt.set(`${job.action}:${job.mint}`, now)
    visitedAt.set(job.pairAddress, now)
    const tabId = await showInCycler(pulseTab, `https://axiom.trade/meme/${job.pairAddress}`)
    onShow = { tabId, awaitingFigures: true, gotFigures: false }
    void runWatchJob(tabId, job).catch(() => undefined)
    return
  }
  if (!cycleMissing) return
  const lastVisit = item => visitedAt.get(item.pairAddress) ?? 0
  const waiting = [...missing, ...stale].filter((item, index, all) => item.pairAddress && all.findIndex(other => other.pairAddress === item.pairAddress) === index)
  const next = waiting.filter(item => now - lastVisit(item) > revisitAfterMs).sort((first, second) => lastVisit(first) - lastVisit(second))[0] ?? visit.find(item => item.pairAddress && now - lastVisit(item) > revisitAfterMs)
  await chrome.storage.local.set({ missingViewers: missing.length })
  if (!next) return
  visitedAt.set(next.pairAddress, now)
  for (const [pairAddress, at] of visitedAt) if (now - at > 60 * 60_000) visitedAt.delete(pairAddress)
  const awaitingFigures = stale.some(item => item.pairAddress === next.pairAddress)
  const tabId = await showInCycler(pulseTab, `https://axiom.trade/meme/${next.pairAddress}`)
  const wantTabs = now - (tabsOpenedAt.get(next.pairAddress) ?? 0) > tabsEveryMs
  if (wantTabs) tabsOpenedAt.set(next.pairAddress, now)
  for (const [pairAddress, at] of tabsOpenedAt) if (now - at > 60 * 60_000) tabsOpenedAt.delete(pairAddress)
  onShow = { tabId, awaitingFigures, gotFigures: false, awaitingTabs: wantTabs }
  if (wantTabs) void runTabsJob(tabId).catch(() => undefined)
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'axiom-radar-report' || !sender.tab?.url?.startsWith('https://axiom.trade/pulse')) return
  stepMissingViewers(sender.tab).catch(() => undefined)
})
