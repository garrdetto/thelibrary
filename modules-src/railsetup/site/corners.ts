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

/**
 * Adds LF, RF, LR and RR corner weights to Scales. Typing the four scale readings sets Weight, Left %, Rear % and
 * Cross % from them; changing those (or loading a setup) updates the corner weights. In Advanced mode the springs set
 * cross, so the corner weights only show the result.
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
    + CORNERS.map(c => `<td><input type="number" id="cw-${c.toLowerCase()}" aria-label="${c} corner weight, lb" min="1" step="1"></td>`).join('') + '</tr></tbody>'
  const note = document.createElement('p')
  note.className = 'note'
  note.id = 'cw-note'
  crRow.after(table, note)
  const inputs = CORNERS.map(c => box(`cw-${c.toLowerCase()}`) as HTMLInputElement)

  const advanced = () => (document.getElementById('adv') as HTMLInputElement | HTMLSelectElement | null)?.value === '1'
  const refresh = () => {
    const adv = advanced()
    const c = cornersFromScales({ wt: pageNum(p, 'wt'), ls: pageNum(p, 'ls'), rp: pageNum(p, 'rp'), cr: pageNum(p, 'cr') })
    inputs.forEach((e, i) => {
      e.readOnly = adv
      if (e !== document.activeElement) e.value = Number.isFinite(c[i]) ? String(Math.round(c[i])) : ''
    })
    note.textContent = adv
      ? 'The springs set the cross in Advanced mode; these are the scaled weights they give.'
      : 'Type your four scale readings: Weight, Left, Rear and Cross (RF + LR over the total) are worked out from them.'
  }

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
