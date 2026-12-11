import type { RadarPayload, RadarToken } from '../../../src/lib/axiom-radar-types.js'

/**
 * Terminal view of the momentum engine: reads the running tracker's local feed and prints the top coins every two seconds.
 * `--json` prints one JSON snapshot instead; `--top N` changes how many coins are shown.
 */

const args = process.argv.slice(2)
const json = args.includes('--json')
const topIndex = args.indexOf('--top')
const count = topIndex >= 0 ? Math.max(1, Math.min(50, Number(args[topIndex + 1]) || 15)) : 15
const port = Number(process.env.AXIOM_EXTENSION_PORT) || 8791

async function read(): Promise<RadarPayload> {
  const response = await fetch(`http://127.0.0.1:${port}/live/data`, { headers: { Origin: 'http://localhost:3000' }, signal: AbortSignal.timeout(5_000) })
  if (!response.ok) throw new Error(`tracker answered ${response.status}`)
  return await response.json() as RadarPayload
}

const ranked = (payload: RadarPayload) => payload.tokens.filter(token => token.momentum).sort((first, second) => (second.momentum?.score ?? 0) - (first.momentum?.score ?? 0)).slice(0, count)

function telemetry(token: RadarToken) {
  const momentum = token.momentum!
  return {
    symbol: token.symbol,
    mint: token.mint,
    score: momentum.score,
    grade: momentum.grade,
    regime: momentum.regime,
    positive: Object.fromEntries(momentum.positives.map(item => [item.key, item.points])),
    penalties: Object.fromEntries(momentum.penalties.map(item => [item.key, item.points])),
    buyerVelocityPerMin: momentum.buyerVelocity,
    bundlePct: momentum.bundlers,
    top10Pct: momentum.top10,
    marketCap: token.marketCap,
    persistent: momentum.persistent,
    rugRisk: momentum.rugRisk,
  }
}

const pad = (text: string, size: number) => text.length >= size ? text.slice(0, size) : text + ' '.repeat(size - text.length)
const num = (value: number | null | undefined, digits = 1) => value === null || value === undefined ? '—' : value.toFixed(digits)
const usd = (value: number | null) => value === null ? '—' : value >= 1e6 ? `$${(value / 1e6).toFixed(2)}M` : `$${(value / 1e3).toFixed(1)}K`

function draw(payload: RadarPayload) {
  const lines = [`Axiom momentum · ${new Date().toLocaleTimeString()} · ${payload.tokens.length} coins · top ${count}`, '']
  lines.push(`${pad('#', 3)}${pad('Coin', 12)}${pad('Score', 7)}${pad('Gr', 4)}${pad('+Pos', 6)}${pad('-Pen', 6)}${pad('Buyers/m', 9)}${pad('Bundle%', 8)}${pad('Top10%', 7)}${pad('MCap', 9)}Rug risk`)
  ranked(payload).forEach((token, index) => {
    const momentum = token.momentum!
    lines.push(`${pad(String(index + 1), 3)}${pad(token.symbol, 12)}${pad(String(momentum.score), 7)}${pad(momentum.disqualified ? 'DQ' : momentum.grade ?? '-', 4)}${pad(num(momentum.positiveTotal), 6)}${pad(num(momentum.penaltyTotal), 6)}${pad(num(momentum.buyerVelocity), 9)}${pad(num(momentum.bundlers), 8)}${pad(num(momentum.top10), 7)}${pad(usd(token.marketCap), 9)}${momentum.rugRisk}`)
  })
  process.stdout.write(`\x1b[2J\x1b[H${lines.join('\n')}\n`)
}

if (json) {
  read().then(payload => console.log(JSON.stringify(ranked(payload).map(telemetry), null, 2))).catch(error => { console.error(`Could not read the tracker: ${error instanceof Error ? error.message : error}`); process.exit(1) })
} else {
  const tick = () => read().then(draw).catch(error => process.stdout.write(`\x1b[2J\x1b[HWaiting for the tracker on port ${port}: ${error instanceof Error ? error.message : error}\n`))
  void tick()
  setInterval(tick, 2_000)
}
