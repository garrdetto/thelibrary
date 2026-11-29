import { ADJ0, RADJ0 } from '../sim/inputs'
import type { Snapshot } from '../sim/lab'

export const DEFAULT_BASELINE_NAME = 'Default Baseline'

/**
 * Midwest ASA Super Late Model starting setup, soft front springs with front bump springs (sources and reasoning in
 * docs/agents/modules/railsetup.md, "Default Baseline"). Every page input, as the page holds it (strings). Advanced
 * mode: the springs, free lengths, preloads and shock lengths set the ride heights and cross; `hlf`, `hrf`, `hrr`
 * and `cr` are what that solve gives (tests/baseline.test.ts checks them). The front kinematics stay as modelled; the
 * rear end's moves are `DEFAULT_BASELINE_REAR`.
 */
export const DEFAULT_BASELINE_INPUTS: Record<string, string> = {
  g: '0', gx: '0', bank: '0',
  wt: '2750', mrb: '0.65', arm: '9.625', rsb: '41.25', unf: '220', unr: '450', bb: '60',
  rad: '165',
  wwlf: '10', wwrf: '10', wwlr: '10', wwrr: '10', bslf: '5', bsrf: '5', bslr: '5', bsrr: '5', hulr: '0', hurr: '0',
  tclf: '85', tcrf: '86.5', tclr: '84.5', tcrr: '87.75', tk: '1300',
  lf: '250', rf: '250', lr: '175', rr: '400',
  bar: '1.25', bid: '1', bpre: '0',
  blf: '1500', glf: '0.5', brf: '1500', grf: '0.875', blr: '0', glr: '1', brr: '0', grr: '1',
  rbar: '0',
  ctor: '4000', cg: '16',
  adv: '1',
  fllf: '12', flrf: '12', fllr: '16', flrr: '16',
  pllf: '3.6875', plrf: '3.125', pllr: '1.4375', plrr: '0.0625',
  solf: '19.625', sorf: '20.4375', solr: '26.625', sorr: '24.75',
  hlf: '4.0979', hrf: '4.1652', hrr: '4.5714',
  ls: '57.8', rp: '48', cr: '52.14',
  tpi: '8', rnlf: '0', rnrf: '0', rnlr: '0', rnrr: '0',
}

/**
 * Rear end moves from the CAD mounts (in, + up): the track bar comes down to 10 in on the axle and 11 in on the frame
 * (rear roll center about 10.9 in) and the 3rd link's axle end goes up 1 1/2 in, which turns the CAD's squat on throttle
 * into about 50 % anti-squat (forward bite).
 */
export const DEFAULT_BASELINE_REAR = { TBa: -1, TBc: -2, ULa: 1.5 }

export const defaultBaseline = (): Snapshot => ({
  name: DEFAULT_BASELINE_NAME,
  inputs: { ...DEFAULT_BASELINE_INPUTS },
  adj: { L: { ...ADJ0 }, R: { ...ADJ0 } },
  radj: { ...RADJ0, ...DEFAULT_BASELINE_REAR },
})
