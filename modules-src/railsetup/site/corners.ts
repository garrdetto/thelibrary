import { pageNum } from './page'
import type { RailPage } from './page'

export type Corners = [lf: number, rf: number, lr: number, rr: number]
export type Scales = { wt: number; ls: number; rp: number; cr: number }

const CORNERS = ['LF', 'RF', 'LR', 'RR'] as const

/** The scaled corner weights the original's `scaleLoads` gets from Weight, Left %, Rear % and Cross %. */
export function cornersFromScales(s: Scales): Corners {
  const L = s.wt * s.ls / 100, F = s.wt * (1 - s.rp / 100), X = s.wt * s.cr / 100
  const lf = (L + F - X) / 2, rf = F - lf, lr = L - lf
  return [lf, rf, lr, s.wt - lf - rf - lr]
}

/** Weight, Left %, Rear % and Cross % (RF + LR over the total) from four scale readings, or null if one isn't a weight. */
export function scalesFromCorners(c: readonly number[]): Scales | null {
  if (c.length !== 4 || !c.every(x => Number.isFinite(x) && x > 0)) return null
  const [lf, rf, lr, rr] = c, wt = lf + rf + lr + rr
  return { wt, ls: (lf + lr) / wt * 100, rp: (lr + rr) / wt * 100, cr: (rf + lr) / wt * 100 }
}

const box = (id: string) => document.getElementById(id) as HTMLInputElement | null
const short = (x: number, places: number) => String(+x.toFixed(places))

/** Lets the Weight list take any total from the corner weights (and from setups saved with one) by adding it as an option. */
function openWeightList(sel: HTMLSelectElement) {
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
  if (!desc?.get || !desc.set) return
  const get = desc.get, set = desc.set
  Object.defineProperty(sel, 'value', {
    configurable: true,
    get() { return get.call(this) },
    set(v: unknown) {
      const s = String(v), n = Number(s)
      if (s !== '' && Number.isFinite(n) && n > 0 && ![...sel.options].some(o => o.value === s)) {
        const o = document.createElement('option')
        o.value = s
        o.textContent = n.toLocaleString('en-US')
        const after = [...sel.options].find(x => Number(x.value) > n)
        sel.insertBefore(o, after ?? null)
      }
      set.call(this, v)
    },
  })
}

/** The car's corner weights as it sits: the scaled ones plus what rounds and bar preload moved on each corner (the model's `dStatic`). */
export function cornersOnCar(scaled: Corners, moved: readonly number[]): Corners {
  return [scaled[0] + (moved[0] || 0), scaled[1] + (moved[1] || 0), scaled[2] + (moved[2] || 0), scaled[3] + (moved[3] || 0)]
}

/**
 * Adds LF, RF, LR and RR corner weights to Scales. Typing the four scale readings sets Weight, Left %, Rear % and
 * Cross % from them; changing those (or loading a setup) updates the corner weights. Rounds and bar preload move the
 * weights on the car (the numbers on the 3D model) without changing the scale readings, so the car as it sits is shown
 * too: in Advanced mode, where the springs set cross, Cross % and the corner weights are the car's own; in Standard
 * mode a second row and a figure beside Cross % give them next to the readings.
 */
export function addCornerWeights(p: RailPage) {
  const wt = document.getElementById('wt') as HTMLSelectElement | null
  const crRow = box('cr')?.closest('.row')
  const legend = document.getElementById('scale-leg')
  if (!wt || !crRow || !legend) return
  openWeightList(wt)

  const table = document.createElement('table')
  table.className = 'k rs-corners'
  table.innerHTML = '<thead><tr><th></th>' + CORNERS.map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody><tr><td>Corner weights, lb</td>'
    + CORNERS.map(c => `<td><input type="number" id="cw-${c.toLowerCase()}" aria-label="${c} corner weight, lb" min="1" step="1"></td>`).join('') + '</tr><tr id="cw-car" hidden><td>On the car now, lb</td>'
    + CORNERS.map(c => `<td id="cw-car-${c.toLowerCase()}"></td>`).join('') + '</tr></tbody>'
  const note = document.createElement('p')
  note.className = 'note'
  note.id = 'cw-note'
  crRow.after(table, note)
  const inputs = CORNERS.map(c => box(`cw-${c.toLowerCase()}`) as HTMLInputElement)
  const carRow = table.querySelector('#cw-car') as HTMLTableRowElement
  const carCells = CORNERS.map(c => table.querySelector(`#cw-car-${c.toLowerCase()}`) as HTMLTableCellElement)
  const crBox = box('cr') as HTMLInputElement, crNow = crRow.querySelector('span')
  let scaledCross = NaN

  const advanced = () => (document.getElementById('adv') as HTMLInputElement | HTMLSelectElement | null)?.value === '1'
  const refresh = () => {
    const adv = advanced(), m = p.model
    const s = { wt: pageNum(p, 'wt'), ls: pageNum(p, 'ls'), rp: pageNum(p, 'rp'), cr: pageNum(p, 'cr') }
    const cross = m && Number.isFinite(m.cross) ? m.cross * 100 : s.cr
    const moved = !!m && m.dStatic.some(x => Math.abs(x) >= 0.5)
    if (adv && m) {
      scaledCross = cross - (m.dStatic[1] + m.dStatic[2]) / m.W * 100
      if (crBox !== document.activeElement && Math.abs(Number(crBox.value) - cross) > 0.004) crBox.value = cross.toFixed(2)
    }
    const scaled = cornersFromScales(adv && m ? { ...s, cr: scaledCross } : s)
    const car = m ? cornersOnCar(scaled, m.dStatic) : scaled
    const c = adv ? car : scaled
    inputs.forEach((e, i) => {
      e.readOnly = adv
      if (e !== document.activeElement) e.value = Number.isFinite(c[i]) ? String(Math.round(c[i])) : ''
    })
    carRow.hidden = adv || !moved
    carCells.forEach((e, i) => { e.textContent = Number.isFinite(car[i]) ? String(Math.round(car[i])) : '' })
    if (crNow) crNow.textContent = !adv && moved ? `${cross.toFixed(1)} on the car` : ''
    note.textContent = adv
      ? 'The springs set the cross in Advanced mode. Cross and these corner weights are the car as it sits, rounds and bar preload included: the same numbers as on the 3D model.'
      : moved
        ? 'Type your four scale readings: Weight, Left, Rear and Cross (RF + LR over the total) are worked out from them. Rounds and bar preload have moved the car since: the second row and the figure beside Cross are the car as it sits now, as on the 3D model.'
        : 'Type your four scale readings: Weight, Left, Rear and Cross (RF + LR over the total) are worked out from them.'
  }
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('#m-std') || !advanced() || !Number.isFinite(scaledCross)) return
    crBox.value = scaledCross.toFixed(2)
  }, true)

  const apply = () => {
    if (advanced()) return
    const s = scalesFromCorners(inputs.map(e => (e.value === '' ? NaN : Number(e.value))))
    if (!s) return
    wt.value = short(s.wt, 2)
    for (const id of ['ls', 'rp', 'cr'] as const) {
      const e = box(id)
      if (e) e.value = short(s[id], 4)
    }
    box('cr')?.dispatchEvent(new Event('input', { bubbles: true }))
  }
  for (const e of inputs) {
    e.addEventListener('input', apply)
    e.addEventListener('change', refresh)
  }

  new MutationObserver(refresh).observe(legend, { childList: true, characterData: true, subtree: true })
  refresh()
}
