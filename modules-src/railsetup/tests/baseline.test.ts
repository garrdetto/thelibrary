import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snapshotSchema } from '../sim/files'
import type { Hardpoints } from '../sim/hardpoints'
import { INPUT_IDS, SETUP_INPUTS } from '../sim/inputs'
import { DEFAULT_BASELINE_INPUTS as B, DEFAULT_BASELINE_NAME, defaultBaseline } from '../site/baseline'
import { labFromState } from '../site/page'
import type { PageState } from '../site/page'
import fixture from './fixtures/page-parity.json'

const fx = fixture as unknown as { hp0: Hardpoints; def: Record<string, string> }
const ADV_OUT = new Set(['hlf', 'hrf', 'hrr', 'cr'])
const state = (over: Record<string, string> = {}): PageState => {
  const s = defaultBaseline()
  return { hp: fx.hp0, def: { ...B }, inputs: { ...s.inputs, ...over }, adj: s.adj as PageState['adj'], radj: s.radj as PageState['radj'], mrFixed: false }
}
const n = (id: string) => Number(B[id])

test('the Default Baseline sets every page input, inside the page\'s ranges and steps', () => {
  assert.deepEqual(Object.keys(B).sort(), [...INPUT_IDS].sort())
  assert.deepEqual(Object.keys(B).sort(), Object.keys(fx.def).sort())
  for (const s of SETUP_INPUTS) {
    const v = n(s.id)
    assert.ok(Number.isFinite(v), s.id)
    if (s.min !== undefined) assert.ok(v >= s.min, `${s.id} ${v} < ${s.min}`)
    if (s.max !== undefined) assert.ok(v <= s.max, `${s.id} ${v} > ${s.max}`)
    if (s.step && !ADV_OUT.has(s.id)) {
      const k = (v - (s.min ?? 0)) / s.step
      assert.ok(Math.abs(k - Math.round(k)) < 1e-6, `${s.id} ${v} is off the ${s.step} step`)
    }
  }
  assert.equal(B.adv, '1', 'Advanced mode: springs and shocks set the ride heights and cross')
})

test('it meets the 2026 ASA Midwest Tour Super Late Model rules the Lab can show', () => {
  assert.ok(n('wt') >= 2750, 'base weight with driver (2,700–2,750 lb by engine)')
  assert.ok(n('ls') <= 58, 'left side at most 58.0 %')
  assert.equal(n('rbar'), 0, 'no rear sway bar')
  for (const c of ['lf', 'rf', 'lr', 'rr']) assert.ok(n('ww' + c) === 10, 'steel 15 x 10 wheels')
  assert.ok(n('tclf') >= 84.75 && n('tclf') <= 85.75, 'LF: ST1 left chalk 84 3/4 – 85 3/4')
  assert.ok(n('tcrf') >= 86.25 && n('tcrf') <= 87.25, 'RF: ST2 right chalk 86 1/4 – 87 1/4')
  assert.equal(n('tcrr') - n('tclr'), 3.25, '3 1/4 in of rear stagger, as the owner runs')
  assert.ok(n('blf') > 0 && n('brf') > 0, 'front bump springs')
  assert.ok(n('lf') < 650 && n('rf') < 700, 'front springs well under the modelled car\'s conventional 650/700')
})

test('Advanced mode puts it at the recorded ride heights and cross, every frame point at least 4 in', () => {
  const lab = labFromState(state())
  const A = lab.advSolve()
  assert.ok(A.ok)
  assert.ok(A.top.every(t => !t), 'no shock topped out')
  assert.ok(A.len.every((l, i) => l > 0.5 * n(['fllf', 'flrf', 'fllr', 'flrr'][i])), 'springs keep at least half their free length')
  assert.ok(Math.abs(A.hts[0] - n('hlf')) < 1e-3 && Math.abs(A.hts[1] - n('hrf')) < 1e-3 && Math.abs(A.hts[3] - n('hrr')) < 1e-3)
  assert.ok(Math.abs(A.cross * 100 - n('cr')) < 0.01)
  for (const h of A.hts) assert.ok(h >= 4, `frame height ${h} under the 4 in minimum`)
  const m = lab.model
  const W = n('wt')
  assert.ok(Math.abs((m.loads[0] + m.loads[2]) / W * 100 - n('ls')) < 0.05)
  assert.ok(Math.abs((m.loads[2] + m.loads[3]) / W * 100 - n('rp')) < 0.05)
  assert.deepEqual(lab.warnings(), [])
  assert.ok(m.stg > 0.5 && m.stg < 1, `more rear stagger than rolls true at the set corner radius, to help the car turn (${m.stg.toFixed(2)} in)`)
  assert.ok(m.hr > 11 && m.hr < 13, `track bar at 11 1/4 and 12 1/4 in: rear roll center ${m.hr.toFixed(2)} in`)
  assert.ok(m.asq > 0.3 && m.asq < 0.7, `3rd link set for forward bite: anti-squat ${(m.asq * 100).toFixed(0)} %`)
})

test('on 18° of banking the fronts ride the bump springs on entry and through the center, and come off on exit', () => {
  const at = (g: number, gx: number) => labFromState(state({ adv: '0', g: String(g), gx: String(gx), bank: '18' }))
  const entry = at(0.9, -0.45), center = at(1.15, 0), exit = at(0.9, 0.3)
  for (const l of [entry, center]) {
    assert.ok(l.model.bump[0].into > 0 && l.model.bump[1].into > 0, 'LF and RF on their bump springs')
    assert.deepEqual(l.warnings(), [])
  }
  assert.ok(exit.model.bump[0].into === 0 && exit.model.bump[1].into === 0)
  assert.ok(Math.abs(entry.model.bal) < 2 && Math.abs(center.model.bal) < 2, 'near neutral on entry and in the center')
})

test('the pre-saved Default Baseline fits the account\'s setup format', () => {
  const s = defaultBaseline()
  assert.equal(s.name, DEFAULT_BASELINE_NAME)
  const kept = snapshotSchema.parse(JSON.parse(JSON.stringify(s)))
  for (const id of INPUT_IDS) assert.equal(kept.inputs[id], n(id), id)
})
