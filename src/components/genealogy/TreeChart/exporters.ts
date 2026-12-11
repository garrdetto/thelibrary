import { exportGedcom } from '../../../lib/genealogy/gedcom'
import type { Layout } from '../../../lib/genealogy/layout'
import type { TreeSnapshot } from '../../../lib/genealogy/types'

const CHART_STYLE = `
.gn-card-box{fill:#fff;stroke:#c9c2b4;stroke-width:1.5}
.is-root .gn-card-box{stroke:#7a5b2e;stroke-width:3}
.is-living .gn-card-box{fill:#f4f2ee}
.gn-card-name{font:600 15px system-ui,sans-serif;fill:#1d1b18}
.gn-card-name.small{font-size:12px}
.gn-card-sub{font:12px system-ui,sans-serif;fill:#5d574d}
.gn-card-rel{font:italic 12px system-ui,sans-serif;fill:#7a5b2e}
.gn-card-known{font:11px system-ui,sans-serif;fill:#3f3a33}
.gn-card-known.private{fill:#8b857a;font-style:italic}
.gn-card-badge{fill:#e6e0d4}.gn-card-badge.high{fill:#d6ead3}.gn-card-badge.low{fill:#f2dcd6}
.gn-card-badge-text{font:600 10px system-ui,sans-serif;fill:#1d1b18}
.gn-card-dot{fill:#c9b48f}.gn-card-dot-label{font:600 20px system-ui,sans-serif;fill:#1d1b18}
.gn-link-line{fill:none;stroke:#9c9384;stroke-width:2}
.gn-link-line.is-candidate{stroke-dasharray:8 6}
`

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const safeName = (name: string) => name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'family-tree'

async function inlineImages(svg: SVGSVGElement) {
  const cache = new Map<string, string>()
  for (const image of svg.querySelectorAll('image')) {
    const href = image.getAttribute('href')
    if (!href || href.startsWith('data:')) continue
    if (!cache.has(href)) {
      try {
        const blob = await fetch(href, { credentials: 'same-origin' }).then(response => response.ok ? response.blob() : Promise.reject(new Error('missing')))
        cache.set(href, await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(blob) }))
      } catch {
        cache.set(href, '')
      }
    }
    const data = cache.get(href)
    if (data) image.setAttribute('href', data)
    else image.remove()
  }
}

/** Copies the chart with the whole tree in view (not just the visible part) and its styles inlined. */
async function standaloneSvg(source: SVGSVGElement, layout: Layout) {
  const { minX, maxX, minY, maxY } = layout.bounds
  const pad = 40
  const width = Math.ceil(maxX - minX + pad * 2)
  const height = Math.ceil(maxY - minY + pad * 2)
  const svg = source.cloneNode(true) as SVGSVGElement
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  svg.setAttribute('viewBox', `${minX - pad} ${minY - pad} ${width} ${height}`)
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  for (const attr of ['class', 'tabindex', 'role', 'aria-activedescendant']) svg.removeAttribute(attr)
  const viewport = svg.querySelector('.gn-viewport') as SVGGElement | null
  viewport?.removeAttribute('style')
  for (const slot of svg.querySelectorAll<SVGGElement>('.gn-card-slot')) {
    const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(slot.style.transform)
    slot.removeAttribute('style')
    if (match) slot.setAttribute('transform', `translate(${match[1]} ${match[2]})`)
  }
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = CHART_STYLE
  svg.prepend(style)
  const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  background.setAttribute('x', String(minX - pad))
  background.setAttribute('y', String(minY - pad))
  background.setAttribute('width', String(width))
  background.setAttribute('height', String(height))
  background.setAttribute('fill', '#faf8f4')
  svg.insertBefore(background, style.nextSibling)
  await inlineImages(svg)
  return { svg, width, height }
}

/**
 * The export runs on a full-size copy of the chart, so the caller must render every card first (pass `renderAll`), or
 * cards outside the viewport would be missing from the file.
 */
export async function exportSvg(source: SVGSVGElement, layout: Layout, treeName: string) {
  const { svg } = await standaloneSvg(source, layout)
  download(`${safeName(treeName)}.svg`, new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }))
}

const MAX_CANVAS = 16_000

export async function exportPng(source: SVGSVGElement, layout: Layout, treeName: string, scale: 2 | 4) {
  const { svg, width, height } = await standaloneSvg(source, layout)
  const factor = Math.min(scale, MAX_CANVAS / width, MAX_CANVAS / height)
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('The chart could not be drawn as a picture.')); image.src = url })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * factor)
    canvas.height = Math.round(height * factor)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser cannot draw pictures.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('The picture is too large for this browser. Try 2x.')
    download(`${safeName(treeName)}@${scale}x.png`, blob)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function exportGedcomFile(snapshot: TreeSnapshot, includeLiving: boolean) {
  download(`${safeName(snapshot.tree.name)}.ged`, new Blob([exportGedcom(snapshot, { includeLiving })], { type: 'text/plain;charset=utf-8' }))
}
