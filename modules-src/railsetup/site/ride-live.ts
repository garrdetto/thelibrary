export type RideModel = {
  dzF: number
  dzR: number
  phiF: number
  phiR: number
  pose0: { phi: number }
  rest: { dzF: number; dzR: number; phi: number; hNow: number[] }
}

export const RIDE_POINTS: number[][] = [[18.52, 13.5], [18.52, -15.5], [-58.63, 16.5], [-58.63, -15.5]]

export function liveRideHeights(m: RideModel, tire: number[][], points: number[][] = RIDE_POINTS): number[] {
  const xF = (tire[0][0] + tire[1][0]) / 2, xR = (tire[2][0] + tire[3][0]) / 2
  const along = (f: number, r: number, x: number) => r + (f - r) * (x - xR) / (xF - xR)
  const rollF = m.phiF + m.pose0.phi - m.rest.phi, rollR = m.phiR + m.pose0.phi - m.rest.phi
  return m.rest.hNow.map((h, i) => {
    const [x, y] = points[i]
    return h + along(m.dzF, m.dzR, x) - along(m.rest.dzF, m.rest.dzR, x) + (i < 2 ? rollF : rollR) * y
  })
}

export function addLiveRideHeights(read: () => { model: RideModel | null; tire: number[][] | null }) {
  const stats = document.getElementById('stats-setup')
  const legend = document.getElementById('scale-leg')
  if (!stats || !legend) return
  const box = document.createElement('div')
  box.className = 'stat rs-ride4'
  box.id = 'ride4-s'
  box.innerHTML = '<p><abbr title="Frame height at each corner as the car sits right now, moved live by Lateral g, Long g, Banking and the Heave, Roll and Steer sliders, in inches.">Ride heights now</abbr></p><table><thead><tr><th>LF</th><th>RF</th><th>LR</th><th>RR</th></tr></thead><tbody><tr><td>—</td><td>—</td><td>—</td><td>—</td></tr></tbody></table>'
  stats.after(box)
  const place = () => {
    const stage = stats.offsetParent as HTMLElement | null
    if (!stage || stats.hidden) return
    box.style.bottom = `${stage.clientHeight - stats.offsetTop + 8}px`
  }
  new ResizeObserver(place).observe(stats)
  if (stats.offsetParent) new ResizeObserver(place).observe(stats.offsetParent)
  new MutationObserver(place).observe(stats, { attributes: true, attributeFilter: ['hidden'] })
  place()
  const cells = Array.from(box.querySelectorAll('tbody td'))
  const refresh = () => {
    const { model, tire } = read()
    if (!model || !tire || !model.rest?.hNow) return
    liveRideHeights(model, tire).forEach((h, i) => { if (cells[i]) cells[i].textContent = Number.isFinite(h) ? h.toFixed(3) : '—' })
  }
  new MutationObserver(refresh).observe(legend, { childList: true, characterData: true, subtree: true })
  const ride = document.getElementById('ride-s')
  if (ride) new MutationObserver(refresh).observe(ride, { childList: true, characterData: true, subtree: true })
  refresh()
}
