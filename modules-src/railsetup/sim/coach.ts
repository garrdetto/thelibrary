import { Lab, tblAt } from './lab'
import type { MrTable, Side } from './lab'
import { ADJ0, RADJ0, SETUP_INPUTS } from './inputs'
import type { FrontAdj, RearAdj } from './inputs'
import { HANDLING_PHASES } from './vehicle'

const CORNERS = ['LF', 'RF', 'LR', 'RR']
const SPRING = ['lf', 'rf', 'lr', 'rr'], BUMP = ['blf', 'brf', 'blr', 'brr'], GAP = ['glf', 'grf', 'glr', 'grr']

export const FRONT_ADJ_LABELS: Record<keyof FrontAdj, string> = {
  ufz: 'Upper arm front bolt up, in', urz: 'Upper arm rear bolt up, in', ufx: 'Upper arm front bolt fwd, in', urx: 'Upper arm rear bolt fwd, in',
  lfz: 'Lower arm front mount up, in', lrz: 'Lower arm rear mount up, in', lfx: 'Lower arm front mount fwd, in', lrx: 'Lower arm rear mount fwd, in',
  lslug: 'Lower ball joint slug, in', uslug: 'Upper ball joint slug, in', camber: 'Camber shim', caster: 'Caster shim', tro: 'Outer tie rod shim, in',
  toeIn: 'Static toe-out, in', ucaLen: 'Upper arm length, in', lcaLen: 'Lower arm length, in', ucaX: 'Upper arm fwd (cross-shaft spacers), in',
  tri: 'Inner tie rod up, in', umh: 'Upper ball joint mount height on knuckle, in', lmh: 'Lower ball joint mount height on knuckle, in',
}

export const REAR_ADJ_LABELS: Record<keyof RearAdj, string> = {
  LLa: 'LR lower link axle end up, in', LLc: 'LR lower link chassis end up, in', RLa: 'RR lower link axle end up, in', RLc: 'RR lower link chassis end up, in',
  ULa: '3rd link axle end up, in', ULc: '3rd link chassis end up, in', ULlen: '3rd link length, in', ULya: '3rd link axle end left, in', ULyc: '3rd link chassis end left, in',
  TBa: 'Track bar axle end up, in', TBc: 'Track bar chassis end up, in', TBtype: 'Lateral link type (0 track bar, 1 J-bar)', TBflip: 'Lateral link mounting (0 as modelled, 1 reversed)',
}

type Change =
  | { kind: 'input'; id: string; by: number; label: string }
  | { kind: 'front'; side: Side | 'both'; key: keyof FrontAdj; by: number; label: string }
  | { kind: 'rear'; key: keyof RearAdj; by: number; label: string }

export type CornerState = { tire: number; shock: number; travel: number; intoBump: number; bumpLeft: number }
export type PhaseState = { corners: CornerState[]; balance: number; roll: number; lltd: number; frontRc: number; rearRc: number; frontJack: number; rearJack: number }

const r0 = (x: number) => Math.round(x)
const r2 = (x: number) => +x.toFixed(2)
const r3 = (x: number) => +x.toFixed(3)
const signed = (x: number, d = 0) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d)

/** The bank the track test runs: the Lab's banking, or Dells' 9° when the Lab's is under 5°. */
export function trackBank(lab: Lab): number {
  const b = lab.num('bank')
  return b < 5 ? 9 : b
}

function springs(lab: Lab) {
  const fixed = lab.mrFixed()
  const tables: (MrTable | null)[] = [fixed ? null : lab.MRT.L, fixed ? null : lab.MRT.R, lab.MRTR.L, lab.MRTR.R]
  const mr0 = [lab.mr0('L'), lab.mr0('R'), lab.MRTR.L.mr0, lab.MRTR.R.mr0]
  return { tables, mr0 }
}

/** Each corner's coil and bump spring load at the shock at rest, lb (the sprung corner load over the motion ratio), as the track test computes it. Solves `lab` in place with no g and no banking. */
export function restShockLoads(lab: Lab): number[] {
  Object.assign(lab.inputs, { g: 0, gx: 0, bank: 0 })
  lab.update()
  const loads = lab.model.loads, Uf = lab.num('unf'), Ur = lab.num('unr'), sbase = lab.num('rsb')
  const rS = loads[2] + loads[3] - Ur, rD = (loads[3] - loads[2]) * lab.TR / sbase
  const sprung = [loads[0] - Uf / 2, loads[1] - Uf / 2, (rS - rD) / 2, (rS + rD) / 2]
  const { tables, mr0 } = springs(lab)
  return sprung.map((s, i) => Math.max(0, s / (tables[i] ? tblAt(tables[i] as MrTable, 'mr', 0) : mr0[i])))
}

function phaseState(lab: Lab, rest: number[]): PhaseState {
  const m = lab.model
  const corners = m.bump.map((b, i): CornerState => {
    const k = lab.num(SPRING[i]), kb = lab.num(BUMP[i]), gap = lab.num(GAP[i])
    const into = kb > 0 ? Math.max(0, b.s - gap) : 0
    return { tire: m.loads[i], shock: Math.max(0, rest[i] + k * b.s + kb * into), travel: b.s, intoBump: into, bumpLeft: kb > 0 ? gap - b.s : NaN }
  })
  return { corners, balance: m.bal, roll: m.phi * 180 / Math.PI, lltd: m.lltd * 100, frontRc: m.hf, rearRc: m.hr, frontJack: m.fj.tot + m.fjL, rearJack: m.jk.Fz + m.rjL }
}

type Solved = { rest: PhaseState; phases: (PhaseState & { key: string; g: number; gx: number })[] }

/** The car solved at rest (on the scales) and in the track test's three corner phases at the track's banking, in place on `work` (a copy). */
function solveIn(work: Lab, bank: number): Solved {
  const rest = restShockLoads(work)
  const atRest = phaseState(work, rest)
  const phases = HANDLING_PHASES.map(p => {
    Object.assign(work.inputs, { g: p.g, gx: p.gx, bank })
    work.update()
    return { key: p.key, g: p.g, gx: p.gx, ...phaseState(work, rest) }
  })
  Object.assign(work.inputs, { g: 0, gx: 0, bank })
  return { rest: atRest, phases }
}

export function solvePhases(lab: Lab): Solved {
  return solveIn(lab.copy('coach'), trackBank(lab))
}

function changes(lab: Lab): Change[] {
  const adv = lab.num('adv') >= 0.5
  const out: Change[] = [
    { kind: 'input', id: 'lf', by: 25, label: 'LF spring +25 lb/in' },
    { kind: 'input', id: 'rf', by: 25, label: 'RF spring +25 lb/in' },
    { kind: 'input', id: 'lr', by: 25, label: 'LR spring +25 lb/in' },
    { kind: 'input', id: 'rr', by: 25, label: 'RR spring +25 lb/in' },
    { kind: 'input', id: 'blf', by: 250, label: 'LF bump rate +250 lb/in' },
    { kind: 'input', id: 'brf', by: 250, label: 'RF bump rate +250 lb/in' },
    { kind: 'input', id: 'glf', by: -0.125, label: 'LF bump gap −1/8 in' },
    { kind: 'input', id: 'grf', by: -0.125, label: 'RF bump gap −1/8 in' },
    { kind: 'input', id: 'bar', by: 0.0625, label: 'Front bar OD +1/16 in' },
    { kind: 'input', id: 'bpre', by: 0.0625, label: 'Bar preload +1/16 in' },
    { kind: 'input', id: 'cg', by: 0.25, label: 'CG height +1/4 in' },
    { kind: 'input', id: 'ls', by: 0.5, label: 'Left % +0.5' },
    { kind: 'input', id: 'rp', by: 0.5, label: 'Rear % +0.5' },
    { kind: 'input', id: 'tcrr', by: 0.25, label: 'RR rollout +1/4 in (more stagger)' },
    { kind: 'input', id: 'rnlf', by: 1, label: 'LF +1 round' },
    { kind: 'input', id: 'rnrf', by: 1, label: 'RF +1 round' },
    { kind: 'input', id: 'rnlr', by: 1, label: 'LR +1 round' },
    { kind: 'input', id: 'rnrr', by: 1, label: 'RR +1 round' },
    { kind: 'input', id: 'rsb', by: 1, label: 'Rear spring base +1 in' },
    { kind: 'front', side: 'both', key: 'lfz', by: 0.25, label: 'Both lower arm inner mounts up 1/4 in (front and rear)' },
    { kind: 'front', side: 'R', key: 'ufz', by: 0.25, label: 'RF upper arm inner bolts up 1/4 in' },
    { kind: 'rear', key: 'TBc', by: 0.5, label: 'Track bar chassis end up 1/2 in' },
    { kind: 'rear', key: 'TBa', by: 0.5, label: 'Track bar axle end up 1/2 in' },
    { kind: 'rear', key: 'ULa', by: 0.5, label: '3rd link axle end up 1/2 in' },
  ]
  if (adv) {
    for (const [i, c] of CORNERS.entries()) out.push({ kind: 'input', id: ['pllf', 'plrf', 'pllr', 'plrr'][i], by: 0.0625, label: `${c} spring preload +1/16 in` })
  } else {
    out.push({ kind: 'input', id: 'cr', by: 0.5, label: 'Cross % +0.5' })
    out.push({ kind: 'input', id: 'hrf', by: 0.125, label: 'RF ride height +1/8 in' })
  }
  return out
}

function applyChange(lab: Lab, c: Change, sign: 1 | -1) {
  if (c.kind === 'input') {
    lab.inputs[c.id] = lab.num(c.id) + sign * c.by
  } else if (c.kind === 'front') {
    for (const s of (c.side === 'both' ? ['L', 'R'] : [c.side]) as Side[]) {
      lab.adj[s][c.key] += sign * c.by
      if (c.key === 'lfz') lab.adj[s].lrz += sign * c.by
      if (c.key === 'ufz') lab.adj[s].urz += sign * c.by
    }
    lab.recompute()
  } else {
    lab.radj[c.key] += sign * c.by
    lab.rearSet()
    lab.recompute()
  }
  lab.update()
}

export type Sensitivity = { label: string; entry: PhaseState; center: PhaseState; exit: PhaseState }

function sensitivitiesIn(work: Lab, bank: number): Sensitivity[] {
  const out: Sensitivity[] = []
  for (const c of changes(work)) {
    applyChange(work, c, 1)
    const { phases } = solveIn(work, bank)
    applyChange(work, c, -1)
    if (phases.some(p => p.corners.some(x => !Number.isFinite(x.shock) || !Number.isFinite(x.tire)))) continue
    out.push({ label: c.label, entry: phases[0], center: phases[1], exit: phases[2] })
  }
  return out
}

/** What one step of each common adjustment does to the solved car in each corner phase (the changed car's numbers). */
export function sensitivities(lab: Lab): Sensitivity[] {
  return sensitivitiesIn(lab.copy('coach'), trackBank(lab))
}

function inputLine(lab: Lab, id: string): string | null {
  const s = SETUP_INPUTS.find(x => x.id === id)
  if (!s) return null
  const range = s.min !== undefined && s.max !== undefined ? ` (range ${s.min} to ${s.max}${s.step ? `, step ${s.step}` : ''})` : ''
  return `- ${s.label} [${s.id}]: ${r3(lab.num(id))}${range}`
}

function cornerTable(p: PhaseState): string {
  return CORNERS.map((c, i) => {
    const x = p.corners[i]
    const bump = Number.isFinite(x.bumpLeft) ? (x.intoBump > 0 ? `, on the bump spring ${r3(x.intoBump)} in` : `, ${r3(x.bumpLeft)} in from the bump spring`) : ''
    const share = x.tire > 1 ? `, shock load ÷ tire load ${r2(x.shock / x.tire)}` : ''
    return `  ${c}: tire ${r0(x.tire)} lb, spring load at shock ${r0(x.shock)} lb, shock travel ${signed(x.travel, 3)} in (+ compressed)${bump}${share}`
  }).join('\n')
}

function phaseLine(p: PhaseState): string {
  return `  Balance ${signed(p.balance, 2)} (+ tight, − loose), body roll ${r2(p.roll)}°, front LLTD ${r2(p.lltd)} %, front roll center ${r2(p.frontRc)} in, rear roll center ${r2(p.rearRc)} in, front jacking ${r0(p.frontJack)} lb, rear jacking ${r0(p.rearJack)} lb`
}

function deltaLine(base: PhaseState, next: PhaseState, phase: string): string {
  const d = CORNERS.map((c, i) => `${c} shock ${signed(next.corners[i].shock - base.corners[i].shock)} / tire ${signed(next.corners[i].tire - base.corners[i].tire)} / travel ${signed(next.corners[i].travel - base.corners[i].travel, 3)}`).join('; ')
  return `  ${phase}: ${d}; balance ${signed(next.balance - base.balance, 2)}`
}

/**
 * Everything the setup coach needs as plain text: the setup on the page with each box's range, the kinematics moves,
 * the car at rest and in the track test's three corner phases, and what one step of each common adjustment changes.
 */
export function coachReport(lab: Lab, name: string, withSensitivities = true): string {
  const work = lab.copy('coach'), bank = trackBank(lab)
  const solved = solveIn(work, bank)
  const adv = lab.num('adv') >= 0.5
  const ids = SETUP_INPUTS.map(s => s.id).filter(id => !['g', 'gx', 'adv'].includes(id))
  const lines: string[] = []
  lines.push(`Setup name: ${name || 'Current setup'}`)
  lines.push(`Mode: ${adv ? 'Advanced (springs, free lengths, preloads and eye-to-eye set the ride heights and cross; Left %, Rear %, Cross % and ride heights are results)' : 'Standard (Left %, Rear %, Cross % and the ride heights are set directly as the scale readings; rounds and bar preload move weight from there)'}`)
  lines.push(`Motion ratios at ride height (shock travel per inch of wheel travel): LF ${r3(lab.mr0('L'))}, RF ${r3(lab.mr0('R'))}, LR ${r3(lab.MRTR.L.mr0)}, RR ${r3(lab.MRTR.R.mr0)}${lab.mrFixed() ? ' (fixed-MR switch on: fronts use 0.65)' : ''}`)
  lines.push(`Wheel rates (spring × MR²), lb/in: ${CORNERS.map((c, i) => `${c} ${r0(lab.num(SPRING[i]) * ([lab.mr0('L'), lab.mr0('R'), lab.MRTR.L.mr0, lab.MRTR.R.mr0][i] ** 2))}`).join(', ')}`)
  lines.push('', 'SETUP INPUTS (label [id]: value (allowed range, step))')
  for (const id of ids) { const l = inputLine(lab, id); if (l) lines.push(l) }
  const front: string[] = []
  for (const s of ['L', 'R'] as Side[]) for (const k of Object.keys(ADJ0) as (keyof FrontAdj)[]) if (lab.adj[s][k]) front.push(`- ${s === 'L' ? 'LF' : 'RF'} ${FRONT_ADJ_LABELS[k]}: ${r3(lab.adj[s][k])}`)
  const rear: string[] = []
  for (const k of Object.keys(RADJ0) as (keyof RearAdj)[]) if (lab.radj[k]) rear.push(`- ${REAR_ADJ_LABELS[k]}: ${r3(lab.radj[k])}`)
  lines.push('', 'KINEMATICS TAB MOVES FROM THE MODELLED CAR (anything not listed is 0, as modelled)')
  lines.push(...(front.length ? front : ['- Front: none']), ...(rear.length ? rear : ['- Rear: none']))
  lines.push('', 'CAR ON THE SCALES (no g, no banking)')
  lines.push(cornerTable(solved.rest))
  lines.push(`  Ride heights now, in: ${CORNERS.map((c, i) => `${c} ${r3(lab.model.rest.hNow[i])}`).join(', ')}; cross ${r2(lab.model.cross * 100)} %`)
  const warn = lab.warnings()
  if (warn.length) lines.push(`  Warnings on the page: ${warn.join(' ')}`)
  lines.push('', `CORNER PHASES ON THE TRACK TEST (corner radius ${lab.num('rad')} ft, banking ${trackBank(lab)}°${lab.num('bank') < 5 ? ' (Dells Raceway Park, used because the Lab banking is under 5°)' : ''})`)
  for (const p of solved.phases) {
    lines.push(`${p.key.toUpperCase()} (lateral ${p.g} g, long ${p.gx} g${p.gx < 0 ? ' braking' : p.gx > 0 ? ' throttle' : ''})`)
    lines.push(cornerTable(p), phaseLine(p))
  }
  if (withSensitivities) {
    lines.push('', 'WHAT ONE STEP OF EACH ADJUSTMENT CHANGES (solved by the program, change from the setup above, lb and in; shock = spring load at the shock)')
    for (const s of sensitivitiesIn(work, bank)) {
      lines.push(s.label)
      lines.push(deltaLine(solved.phases[0], s.entry, 'entry'), deltaLine(solved.phases[1], s.center, 'center'), deltaLine(solved.phases[2], s.exit, 'exit'))
    }
  }
  return lines.join('\n')
}
