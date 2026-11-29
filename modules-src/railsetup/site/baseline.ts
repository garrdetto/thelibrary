import { ADJ0, RADJ0 } from '../sim/inputs'
import type { Snapshot } from '../sim/lab'

export const DEFAULT_BASELINE_NAME = 'Default Baseline'

/**
 * Midwest ASA Super Late Model starting setup, soft front springs with front bump springs (sources and reasoning in
 * docs/agents/modules/railsetup.md, "Default Baseline"). Every page input, as the page holds it (strings). Advanced
 * mode: the springs, free lengths, preloads and shock lengths set the ride heights and cross; `hlf`, `hrf`, `hrr`
 * and `cr` are what that solve gives (tests/baseline.test.ts checks them). Kinematics stay as modelled.
 */
export const DEFAULT_BASELINE_INPUTS: Record<string, string> = {
  g: '0', gx: '0', bank: '0',
  wt: '2750', mrb: '0.65', arm: '9.625', rsb: '41.25', unf: '220', unr: '450', bb: '60',
  rad: '165',
  wwlf: '10', wwrf: '10', wwlr: '10', wwrr: '10', bslf: '5', bsrf: '5', bslr: '5', bsrr: '5', hulr: '0', hurr: '0',
  tclf: '85', tcrf: '86.5', tclr: '84.75', tcrr: '87.25', tk: '1300',
  lf: '250', rf: '250', lr: '175', rr: '400',
  bar: '1.25', bid: '1', bpre: '0',
  blf: '1500', glf: '0.6875', brf: '1500', grf: '0.875', blr: '0', glr: '1', brr: '0', grr: '1',
  rbar: '0',
  ctor: '4000', cg: '16',
  adv: '1',
  fllf: '12', flrf: '12', fllr: '16', flrr: '16',
  pllf: '3.6875', plrf: '3.125', pllr: '1.4375', plrr: '0.0625',
  solf: '19.625', sorf: '20.4375', solr: '26.625', sorr: '24.75',
  hlf: '4.0407', hrf: '4.1546', hrr: '4.4777',
  ls: '57.8', rp: '48', cr: '51.84',
  tpi: '8', rnlf: '0', rnrf: '0', rnlr: '0', rnrr: '0',
}

export const defaultBaseline = (): Snapshot => ({
  name: DEFAULT_BASELINE_NAME,
  inputs: { ...DEFAULT_BASELINE_INPUTS },
  adj: { L: { ...ADJ0 }, R: { ...ADJ0 } },
  radj: { ...RADJ0 },
})
