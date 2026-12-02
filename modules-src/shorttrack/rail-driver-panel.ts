import type { RailDriver, RailMarks } from './next/sim/railDriver'
import { MARK_RANGE, railDriverMarks, railDriverSetMarks, railDriverTrying } from './next/sim/railDriver'

/**
 * The Test driver panel on the Setup Lab's track test: the driver's brake strength, braking point, throttle strength,
 * throttle timing, turn-in and apron hold as it drives them now. Moving one sets it for both turns and the driver learns on from there
 * (it times itself again and keeps trying changes around the new mark).
 */
export const DRIVER_CSS = `
#rtDrv{position:absolute;left:12px;top:var(--rt-top,108px);width:300px;padding:10px 12px;display:none;max-height:calc(100% - 190px);overflow:auto}
#wrap.lab.drv #rtDrv{display:block}
#wrap.lab.drv.ped #rtDrv{left:324px}
#rtDrv h3{margin:0 0 4px;font:900 12px "Arial Black",Impact,sans-serif;letter-spacing:.5px;color:var(--acc)}
#rtDrv label{display:grid;grid-template-columns:104px 1fr 70px;gap:6px;align-items:center;margin:6px 0 0}
#rtDrv input[type=range]{accent-color:var(--acc);width:100%}
#rtDrv output{font-variant-numeric:tabular-nums;text-align:right}
#rtDrv small{display:block;color:var(--dim);font-weight:600;font-size:11px;margin:0 0 2px 110px}
#rtDrv p{color:var(--dim);margin:8px 0 0;font-weight:600;font-size:11.5px}
#rtDrv #rtDrvNow{color:var(--fg,#e8eef6)}
@media (max-width:860px){#rtDrv,#wrap.lab.drv.ped #rtDrv{left:12px;top:auto;bottom:12px;max-height:46%}}
`

type Row = { k: keyof RailMarks; label: string; hint: string; step: number; fmt: (v: number) => string }
const ROWS: Row[] = [
  { k: 'brake', label: 'Brake strength', hint: 'Most brake pedal it uses', step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { k: 'brakeAt', label: 'Brake point', hint: 'Higher brakes later and harder', step: 0.1, fmt: (v) => `${v.toFixed(1)} m/s²` },
  { k: 'throttle', label: 'Throttle strength', hint: 'How fast it squeezes in the gas on exit', step: 0.05, fmt: (v) => `×${v.toFixed(2)}` },
  { k: 'throttleAt', label: 'Throttle timing', hint: 'Lower gets back to the gas sooner after the middle', step: 0.005, fmt: (v) => `${Math.round(v * 100)}% of turn` },
  { k: 'turnIn', label: 'Turn-in', hint: 'Higher leaves the wall earlier and cuts down sooner', step: 0.05, fmt: (v) => `×${v.toFixed(2)}` },
  { k: 'hold', label: 'Apron hold', hint: 'How long it hugs the apron past the middle', step: 0.01, fmt: (v) => `${Math.round(v * 100)}% of turn` },
]

export function mountDriverPanel(box: HTMLElement, driver: () => RailDriver | null): { update(): void } {
  box.innerHTML = `<h3>TEST DRIVER</h3>${ROWS.map((r) => {
    const [lo, hi] = MARK_RANGE[r.k]
    return `<label><span>${r.label}</span><input type="range" data-k="${r.k}" min="${lo}" max="${hi}" step="${r.step}" aria-label="${r.label}"><output id="rtDrv-${r.k}"></output></label><small>${r.hint}</small>`
  }).join('')}<p id="rtDrvNow"></p><p>It starts from its practice laps and keeps learning by lap time. Move a mark and it learns on from your setting.</p>`
  const inputs = [...box.querySelectorAll<HTMLInputElement>('input[type=range]')]
  let held: HTMLInputElement | null = null
  for (const el of inputs) {
    const row = ROWS.find((r) => r.k === el.dataset.k) as Row
    el.addEventListener('pointerdown', () => { held = el })
    el.addEventListener('input', () => {
      held = el
      const out = box.querySelector(`#rtDrv-${row.k}`)
      if (out) out.textContent = row.fmt(+el.value)
    })
    el.addEventListener('change', () => {
      held = null
      const d = driver()
      if (d) railDriverSetMarks(d, { [row.k]: +el.value })
    })
  }
  const now = box.querySelector('#rtDrvNow') as HTMLElement
  return {
    update() {
      const d = driver()
      if (!d) return
      const m = railDriverMarks(d)
      for (const el of inputs) {
        if (el === held) continue
        const row = ROWS.find((r) => r.k === el.dataset.k) as Row
        el.value = String(m[row.k])
        const out = box.querySelector(`#rtDrv-${row.k}`)
        if (out) out.textContent = row.fmt(m[row.k])
      }
      const trying = railDriverTrying(d), best = d.skill.best
      now.textContent = `${trying ? `Trying ${trying}` : Number.isFinite(best) ? 'Running its best marks' : 'Timing a lap on these marks'}${Number.isFinite(best) ? ` · best ${best.toFixed(3)} s` : ''} · ${d.skill.gains} gains in ${d.skill.laps} laps`
    },
  }
}
