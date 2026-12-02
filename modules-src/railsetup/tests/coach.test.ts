import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Hardpoints } from '../sim/hardpoints'
import { coachReport, restShockLoads, sensitivities, solvePhases } from '../sim/coach'
import { DEFAULT_BASELINE_INPUTS as B, defaultBaseline } from '../site/baseline'
import { labFromState } from '../site/page'
import type { PageState } from '../site/page'
import fixture from './fixtures/page-parity.json'

const fx = fixture as unknown as { hp0: Hardpoints }
const state = (over: Record<string, string> = {}): PageState => {
  const s = defaultBaseline()
  return { hp: fx.hp0, def: { ...B }, inputs: { ...s.inputs, ...over }, adj: s.adj as PageState['adj'], radj: s.radj as PageState['radj'], mrFixed: false }
}

test('the coach reads the Default Baseline\'s shock loads as the track test does', () => {
  const lab = labFromState(state())
  const rest = restShockLoads(lab)
  assert.ok(Math.abs(rest[0] - 1042) < 15, `LF spring load at the shock at rest ${rest[0]}`)
  const { rest: atRest, phases } = solvePhases(lab)
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(atRest.corners[i].shock - rest[i]) < 1, 'no travel at rest')
  const center = phases[1]
  assert.ok(center.corners[1].shock > rest[1], 'the RF shock carries more mid-corner')
  assert.ok(center.corners[0].tire < atRest.corners[0].tire, 'the LF tire unloads mid-corner')
})

test('a stiffer RF spring changes the RF shock load and the coach report lists it', () => {
  const lab = labFromState(state())
  const list = sensitivities(lab)
  assert.ok(list.length >= 20, `${list.length} adjustments solved`)
  const rf = list.find(s => s.label.startsWith('RF spring'))
  const base = solvePhases(lab).phases[1]
  assert.ok(rf && rf.center.corners[1].shock !== base.corners[1].shock)
  const started = Date.now()
  const text = coachReport(lab, 'Default Baseline')
  const ms = Date.now() - started
  assert.ok(ms < 8000, `report took ${ms} ms`)
  for (const part of ['SETUP INPUTS', 'CORNER PHASES', 'WHAT ONE STEP', 'RF spring, lb/in [rf]: 250', 'Track bar axle end up, in: -1']) assert.ok(text.includes(part), part)
  assert.ok(text.length < 40_000, `report ${text.length} characters`)
})

test('the coach\'s reply is shown as safe text with lists and bold', async () => {
  const { replyHtml } = await import('../site/coach')
  const html = replyHtml('Try this:\n- **RF spring** 250 → 275\n- <script>x</script>\n\n1. Test on track')
  assert.ok(html.includes('<ul><li><b>RF spring</b> 250 → 275</li><li>&lt;script&gt;x&lt;/script&gt;</li></ul>'))
  assert.ok(html.includes('<ol><li>Test on track</li></ol>'))
})
