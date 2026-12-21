import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { FairRow, TennisCard } from '@/lib/sports-desk/fair/board'
import type { TennisResearch, Workload } from '@/lib/sports-desk/fair/research'
import { cents, pct } from '../sports-desk/format'
import { startTime } from './Picks'
import { InfoTip } from './ViewSettings'
import { implied, payout } from './ui'
import type { ResearchView } from './views'

type Filter = 'all' | 'underestimated' | 'graded'

const VERDICT_TEXT: Record<TennisResearch['verdict'], string> = {
  underestimated: 'KALSHI UNDERESTIMATES',
  lean: 'SLIGHT LEAN',
  fair: 'PRICE LOOKS FAIR',
  thin: 'NOT ENOUGH DATA',
}

function workText(work: Workload) {
  const rest = work.restDays === null ? 'no recent match' : work.restDays < 1 ? 'played today' : `${Math.round(work.restDays)} days rest`
  return `${work.matches6d} matches, ${work.sets6d} sets in 6 days · ${rest} · ${work.rated} rated matches`
}

function headline(item: TennisResearch) {
  if (item.verdict === 'thin') return `One of the players has too few rated matches for the research to judge Kalshi's price.`
  const name = item.pick === 1 ? item.p1 : item.pick === 2 ? item.p2 : null
  if (item.verdict === 'underestimated' && name && item.pickAsk !== null) return `Kalshi prices ${name} at ${cents(item.pickAsk)}; the research puts them at ${pct(item.pickP, 0)}.`
  if (item.verdict === 'lean' && name && item.pickAsk !== null) return `The research leans ${name} (${pct(item.pickP, 0)} vs ${cents(item.pickAsk)}), but not by enough to call it mispriced.`
  if (item.market.devig !== null) return `Kalshi's ${pct(item.market.devig, 0)} for ${item.p1} sits within the research range of ${pct(item.fair, 0)} ± ${pct(item.sigma, 0)}.`
  return `Research fair ${pct(item.fair, 0)} for ${item.p1}; Kalshi has no usable price yet.`
}

function researchPoints(item: TennisResearch) {
  const out = [headline(item)]
  out.push(`Research ${pct(item.fair, 1)} for ${item.p1} (± ${pct(item.sigma, 0)}), a weighted blend of ${item.signals.length} models: ${item.signals.map(signal => `${signal.label} ${pct(signal.pA, 0)}`).join(', ')}.`)
  if (item.market.ask1 !== null || item.market.ask2 !== null) out.push(`Kalshi asks ${item.market.ask1 !== null ? `${cents(item.market.ask1)} (${payout(item.market.ask1)})` : '—'} for ${item.p1} and ${item.market.ask2 !== null ? `${cents(item.market.ask2)} (${payout(item.market.ask2)})` : '—'} for ${item.p2}.`)
  if (item.pick) out.push(`EV +${pct(item.ev, 1)} per dollar after the fee, z ${item.z.toFixed(2)}, quarter-Kelly stake ${pct(item.kelly, 1)}.`)
  if (item.fatigueElo) out.push(`Workload and rust move ${Math.round(Math.abs(item.fatigueElo))} Elo ${item.fatigueElo > 0 ? 'toward' : 'away from'} ${item.p1}.`)
  return [...new Set([...out, ...item.flags])]
}

export function TennisResearchPanel({ items, cards, rows, onAdd, inSlip, show }: { items: TennisResearch[]; cards: TennisCard[]; rows: FairRow[]; onAdd: (row: FairRow) => void; inSlip: Set<string>; show: Record<ResearchView, boolean> }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<string | null>(null)
  const shown = items.filter(item => filter === 'all' || (filter === 'underestimated' ? item.verdict === 'underestimated' : item.grade !== null))
  const underCount = items.filter(item => item.verdict === 'underestimated').length
  if (!items.length) return <p className="kpa-note">No Kalshi tennis match has a price the research can check right now. Kalshi lists ATP and WTA matches a day or two before they start.</p>
  return <div className="kpa-tennis">
    {show.about ? <p className="kpa-note">
      Each match is checked five ways from both players' previous matches: the form model, surface Elo alone, serve and return points, surface record and head to head, then adjusted for workload and rust.
      The verdict compares that research with Kalshi's price after its fee. {underCount ? `${underCount} of ${items.length} matches look underestimated.` : `None of the ${items.length} matches looks underestimated right now.`}
    </p> : null}
    <div className="kpa-toolbar">
      <div className="kpa-seg" role="group" aria-label="Show">
        {([['all', 'ALL'], ['underestimated', 'UNDERESTIMATED'], ['graded', '+EV ONLY']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </div>
      <span className="kpa-dim">{shown.length} matches</span>
    </div>
    {shown.map(item => {
      const expanded = open === item.id
      const card = cards.find(entry => entry.id === item.id)
      const row = item.pickAsk !== null ? rows.find(entry => entry.eventId === item.id && entry.kind === 'winner' && Math.abs(entry.ask - item.pickAsk!) < 1e-9 && Math.abs(entry.modelP - item.pickP) < 0.25) : undefined
      return <article key={item.id} className={`kpa-match kpa-research is-${item.verdict}`}>
        <button type="button" className="kpa-match-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : item.id)}>
          <span className="kpa-tag">{item.league}</span>
          <strong>{item.p1} v {item.p2}</strong>
          <span className="kpa-dim">{item.tournament} · {item.surface} · {item.round} · {startTime(item.startsAt, item.state)}</span>
          <span className={`kpa-tag kpa-verdict is-${item.verdict}`}>{VERDICT_TEXT[item.verdict]}{item.grade ? ` · GRADE ${item.grade}` : ''}</span>
        </button>
        <div className="kpa-research-body">
          <p className="kpa-research-line">{headline(item)}<InfoTip prefix="kpa" title="Key points behind this research" points={researchPoints(item)}/></p>
          <div className="kpa-kv">
            <span title="Weighted blend of the models, adjusted for workload">Research {item.p1.split(' ').pop()} <b>{pct(item.fair, 1)}</b> ± {pct(item.sigma, 0)}</span>
            <span title="Kalshi's chance for player 1 with its margin taken out">Kalshi no-margin <b>{item.market.devig !== null ? pct(item.market.devig, 1) : '—'}</b></span>
            <span>Asks <b>{item.market.ask1 !== null ? cents(item.market.ask1) : '—'} / {item.market.ask2 !== null ? cents(item.market.ask2) : '—'}</b></span>
            {show.odds ? <span title="Kalshi's payout per dollar at each player's ask">Kalshi odds <b>{payout(item.market.ask1)} / {payout(item.market.ask2)}</b></span> : null}
            {show.odds ? <span title="Kalshi's ask read as a chance, for each player">Kalshi % <b>{implied(item.market.ask1)} / {implied(item.market.ask2)}</b></span> : null}
            {show.stats && item.pick ? <span title="Expected value per dollar after Kalshi's fee">EV <b className="kpa-up">+{pct(item.ev, 1)}</b></span> : null}
            {show.stats && item.pick ? <span title="Edge divided by the research uncertainty">z <b>{item.z.toFixed(2)}</b></span> : null}
            {show.stats && item.pick ? <span title="Quarter Kelly, capped at 5% of bankroll">Stake <b>{pct(item.kelly, 1)}</b></span> : null}
            <span>Volume 24h <b>{item.market.volume24h.toLocaleString()}</b></span>
          </div>
          {show.flags && item.flags.length ? <ul className="kpa-flags">{item.flags.map(flag => <li key={flag}>{flag}</li>)}</ul> : null}
          {row ? <button type="button" className="kpa-btn kpa-mini" disabled={inSlip.has(row.id)} onClick={() => onAdd(row)}><Plus size={11} aria-hidden/> {row.market} at {cents(row.ask)} · {payout(row.ask)}</button> : null}
        </div>
        {expanded ? <div className="kpa-research-detail">
          <div className="kpa-table-wrap">
            <table className="kpa-table is-compact">
              <thead><tr><th className="is-left"><button type="button" tabIndex={-1}>MODEL</button></th><th><button type="button" tabIndex={-1}>{item.p1.split(' ').pop()?.toUpperCase()}</button></th><th><button type="button" tabIndex={-1}>{item.p2.split(' ').pop()?.toUpperCase()}</button></th><th><button type="button" tabIndex={-1}>WEIGHT</button></th><th className="is-left"><button type="button" tabIndex={-1}>BASIS</button></th></tr></thead>
              <tbody>
                {item.signals.map(signal => <tr key={signal.key}>
                  <td className="is-left">{signal.label}</td>
                  <td className={item.market.ask1 !== null && signal.pA > item.market.ask1 ? 'kpa-up' : ''}>{pct(signal.pA, 1)}</td>
                  <td className={item.market.ask2 !== null && 1 - signal.pA > item.market.ask2 ? 'kpa-up' : ''}>{pct(1 - signal.pA, 1)}</td>
                  <td className="kpa-dim">{signal.weight.toFixed(2)}</td>
                  <td className="is-left kpa-dim">{signal.note}</td>
                </tr>)}
                <tr><td className="is-left">Workload and rust</td><td colSpan={2}>{item.fatigueElo ? `${item.fatigueElo > 0 ? '+' : ''}${Math.round(item.fatigueElo)} Elo to ${item.p1.split(' ').pop()}` : 'Even'}</td><td/><td className="is-left kpa-dim">−6 Elo per extra set in six days, −25 after 45 days out</td></tr>
                <tr><td className="is-left"><b>Research</b></td><td><b>{pct(item.fair, 1)}</b></td><td><b>{pct(1 - item.fair, 1)}</b></td><td/><td className="is-left kpa-dim">± {pct(item.sigma, 1)}</td></tr>
                <tr><td className="is-left">Kalshi ask</td><td>{item.market.ask1 !== null ? cents(item.market.ask1) : '—'}</td><td>{item.market.ask2 !== null ? cents(item.market.ask2) : '—'}</td><td/><td className="is-left kpa-dim">{item.market.overround !== null ? `${Math.round(item.market.overround * 100)}¢ margin across both` : ''}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="kpa-kv">
            <span>{item.p1}: <b>{workText(item.work1)}</b></span>
            <span>{item.p2}: <b>{workText(item.work2)}</b></span>
          </div>
          {item.meetings.length ? <div>
            <p className="kpa-label">Previous meetings ({item.meetings.filter(meeting => meeting.won).length}-{item.meetings.filter(meeting => !meeting.won).length} for {item.p1})</p>
            <ul className="kpa-flags">{item.meetings.slice(0, 6).map(meeting => <li key={`${meeting.date}${meeting.tournament}`}><span className={meeting.won ? 'kpa-up' : 'kpa-down'}>{meeting.won ? 'W' : 'L'}</span> {meeting.score} · {meeting.tournament} · {meeting.surface} · {meeting.date.slice(0, 10)}</li>)}</ul>
          </div> : <p className="kpa-note">They have not met in the window the research reads.</p>}
          {card ? <p className="kpa-note">Each player's last ten matches are in the Tennis last-10 tab.</p> : null}
        </div> : null}
      </article>
    })}
  </div>
}
