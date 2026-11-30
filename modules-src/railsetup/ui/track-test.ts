import type { Lab, Snapshot } from '../sim/lab'
import { DEFAULT_BASELINE_NAME } from '../site/baseline'
import { handlingDelta, railHandling, railVehicle } from '../sim/vehicle'
import type { RailHandling } from '../sim/vehicle'
import type { RailVehicle } from '../../shorttrack/next/sim/railCar'
import { LAB_TRACK } from '../../shorttrack/next/sim/config'

export const BASELINE_NAME = 'Test Drive Baseline'

/** Where the track test reads the setup: `lab` builds it (costly), `key` says cheaply whether it changed, `track` gives the corner radius and banking. */
export type TrackSource = { lab(): Lab; key(): string; track(): { rad: number; bank: number } }

/**
 * Test on track: opens Short Track Showdown's track test (`shorttrack.html?lab=1`) over the Lab, on a track with the
 * Lab's corner radius and banking, and hands it the current setup as a `RailVehicle`. The page stays loaded while
 * hidden, so going back to the setup and returning only sends the changed setup (nothing is rebuilt when the setup,
 * name and baseline are unchanged); a new radius or banking reloads it. `baseLab` builds the baseline (null: the page's
 * defaults).
 */
export class TrackTest {
  private readonly box: HTMLDivElement
  private readonly frame: HTMLIFrameElement
  private ready = false
  private src = ''
  private sent = ''
  private base: Snapshot | null = null
  private baseKey = ''
  private baseHandling: RailHandling | null = null
  private baseVehicle: RailVehicle | null = null

  constructor(
    private readonly source: TrackSource,
    private readonly baseLab: (base: Snapshot | null) => Lab,
    private readonly name: () => string,
    private readonly onClose: () => void,
    private readonly note: () => string = () => '',
  ) {
    this.box = document.createElement('div')
    this.box.id = 'tt-ov'
    this.box.hidden = true
    this.box.setAttribute('role', 'dialog')
    this.box.setAttribute('aria-label', 'Track test')
    this.frame = document.createElement('iframe')
    this.frame.title = 'Track test'
    this.frame.allow = 'fullscreen; gamepad'
    this.box.append(this.frame)
    document.body.append(this.box)
    addEventListener('message', (e) => {
      if (e.origin !== location.origin || e.source !== this.frame.contentWindow || !e.data) return
      if (e.data.type === 'rail-test-ready') {
        this.ready = true
        this.sent = ''
        this.send()
      } else if (e.data.type === 'rail-test-close') this.close()
    })
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.box.hidden) this.close() })
  }

  get open(): boolean {
    return !this.box.hidden
  }

  show() {
    const q = this.source.track()
    const src = `/modules/shorttrack.html?lab=1&rad=${encodeURIComponent(q.rad)}&bank=${encodeURIComponent(q.bank >= LAB_TRACK.minBank ? q.bank : LAB_TRACK.bank)}`
    if (src !== this.src) {
      this.src = src
      this.ready = false
      this.sent = ''
      this.frame.src = src
    }
    this.box.hidden = false
    document.documentElement.classList.add('tt-on')
    if (this.ready) this.send()
    this.frame.focus()
  }

  close() {
    if (this.box.hidden) return
    this.frame.contentWindow?.postMessage({ type: 'rail-test-leave' }, location.origin)
    this.box.hidden = true
    document.documentElement.classList.remove('tt-on')
    this.onClose()
  }

  /** The setup the test driver learns its marks on (null: the Default Baseline). */
  setBaseline(x: Snapshot | null) {
    this.base = x
    this.baseHandling = null
    if (this.open) this.send()
  }

  get baselineName(): string {
    return this.base ? BASELINE_NAME : DEFAULT_BASELINE_NAME
  }

  /**
   * The setup's handling per corner phase (balance points, + tighter), always measured from the Default Baseline, so a
   * saved Test Drive Baseline is a car like any other: tighter or looser than the Default Baseline, and the car the
   * driver learns its marks on.
   */
  handling(lab: Lab): RailHandling {
    const key = JSON.stringify(lab.rawHardpoints()) + (this.base ? JSON.stringify(this.base.inputs) + JSON.stringify(this.base.adj) + JSON.stringify(this.base.radj) : '') + lab.num('bank') + lab.mrFixedFlag
    if (!this.baseHandling || key !== this.baseKey) {
      const at = (x: Snapshot | null) => {
        const l = this.baseLab(x)
        Object.assign(l.inputs, { bank: lab.num('bank') })
        l.recompute()
        return l
      }
      const b = at(this.base)
      this.baseHandling = this.base ? railHandling(at(null)) : railHandling(b)
      this.baseVehicle = { ...railVehicle(b, this.baselineName), handling: handlingDelta(railHandling(b), this.baseHandling) }
      this.baseKey = key
    }
    return handlingDelta(railHandling(lab), this.baseHandling)
  }

  private send() {
    if (!this.ready || !this.frame.contentWindow) return
    const name = this.name(), note = this.note()
    const key = `${this.source.key()}|${name}|${note}|${this.base ? JSON.stringify(this.base) : ''}`
    if (key === this.sent) return
    const lab = this.source.lab()
    const vehicle = { ...railVehicle(lab, name), handling: this.handling(lab) }
    this.sent = key
    this.frame.contentWindow.postMessage({ type: 'rail-setup', vehicle, name, note, base: this.baseVehicle }, location.origin)
  }
}
