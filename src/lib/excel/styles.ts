import { child, childrenOf, documentElement, type XmlNode } from './xml'

export type CellXf = { fill: string | null; font: string | null; bold: boolean; italic: boolean; underline: boolean; strike: boolean; numFmt: string; align: string | null }

const indexed = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333']

const builtinFormats: Record<number, string> = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@' }

export function readTheme(xml: string | null) {
  if (!xml) return []
  const scheme = child(child(documentElement(xml), 'themeElements'), 'clrScheme')
  const value = (name: string) => {
    const node = child(scheme, name)
    const color = node?.children[0]
    return color ? (color.attrs.lastClr ?? color.attrs.val ?? '000000').slice(-6).toUpperCase() : '000000'
  }
  return ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map(value)
}

function applyTint(hex: string, tint: number) {
  if (!tint) return hex
  const rgb = [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
  const max = Math.max(...rgb), min = Math.min(...rgb)
  let h = 0, s = 0
  let l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    h = max === rgb[0] ? (rgb[1] - rgb[2]) / d + (rgb[1] < rgb[2] ? 6 : 0) : max === rgb[1] ? (rgb[2] - rgb[0]) / d + 2 : (rgb[0] - rgb[1]) / d + 4
    h /= 6
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint
  const hue = (p: number, q: number, t: number) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p }
  const out = s === 0 ? [l, l, l] : (() => { const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)] })()
  return out.map(value => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}

export function colorOf(node: XmlNode | undefined, theme: string[]): string | null {
  if (!node || node.attrs.auto === '1') return null
  const tint = Number(node.attrs.tint ?? 0)
  if (node.attrs.rgb && /^[0-9a-fA-F]{6,8}$/.test(node.attrs.rgb)) return `#${applyTint(node.attrs.rgb.slice(-6).toUpperCase(), tint)}`
  if (node.attrs.theme !== undefined && theme[Number(node.attrs.theme)]) return `#${applyTint(theme[Number(node.attrs.theme)], tint)}`
  if (node.attrs.indexed !== undefined) {
    const index = Number(node.attrs.indexed)
    if (index === 64 || index === 65) return null
    return indexed[index] ? `#${applyTint(indexed[index], tint)}` : null
  }
  return null
}

export function fillColor(fill: XmlNode | undefined, theme: string[], dxf = false) {
  const pattern = child(fill, 'patternFill')
  if (pattern) {
    if (!dxf && (!pattern.attrs.patternType || pattern.attrs.patternType === 'none')) return null
    return dxf ? colorOf(child(pattern, 'bgColor'), theme) ?? colorOf(child(pattern, 'fgColor'), theme) : colorOf(child(pattern, 'fgColor'), theme) ?? colorOf(child(pattern, 'bgColor'), theme)
  }
  const gradient = child(fill, 'gradientFill')
  return gradient ? colorOf(child(childrenOf(gradient, 'stop')[0], 'color'), theme) : null
}

const on = (node: XmlNode | undefined) => Boolean(node) && node?.attrs.val !== '0' && node?.attrs.val !== 'false'

export function readCellXfs(xml: string | null, theme: string[]): CellXf[] {
  if (!xml) return []
  const root = documentElement(xml)
  const formats = new Map<number, string>()
  for (const node of childrenOf(child(root, 'numFmts'), 'numFmt')) formats.set(Number(node.attrs.numFmtId), node.attrs.formatCode ?? 'General')
  const fills = childrenOf(child(root, 'fills'), 'fill').map(fill => fillColor(fill, theme))
  const fonts = childrenOf(child(root, 'fonts'), 'font').map(font => ({ color: colorOf(child(font, 'color'), theme), bold: on(child(font, 'b')), italic: on(child(font, 'i')), underline: Boolean(child(font, 'u')) && child(font, 'u')?.attrs.val !== 'none', strike: on(child(font, 'strike')) }))
  return childrenOf(child(root, 'cellXfs'), 'xf').map(xf => {
    const font = fonts[Number(xf.attrs.fontId ?? 0)]
    const id = Number(xf.attrs.numFmtId ?? 0)
    const color = font?.color && font.color !== '#000000' ? font.color : null
    return { fill: fills[Number(xf.attrs.fillId ?? 0)] ?? null, font: color, bold: Boolean(font?.bold), italic: Boolean(font?.italic), underline: Boolean(font?.underline), strike: Boolean(font?.strike), numFmt: formats.get(id) ?? builtinFormats[id] ?? 'General', align: child(xf, 'alignment')?.attrs.horizontal ?? null }
  })
}

function section(code: string, value: number) {
  const parts = code.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)
  if (value < 0 && parts[1] !== undefined) return { code: parts[1], negative: true }
  if (value === 0 && parts[2] !== undefined) return { code: parts[2], negative: false }
  return { code: parts[0], negative: false }
}

const isDateCode = (code: string) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/^[#0.,%E+\-\s]*$/.test(code)

/** A readable rendering of a number in its cell's format: thousands, decimals, percents, currency text, scientific and dates. */
export function formatNumber(value: number, code: string, date1904: boolean): string {
  if (!code || code === 'General') return Math.abs(value) >= 1e15 || (Math.abs(value) < 1e-6 && value !== 0) ? value.toExponential(4) : String(+value.toPrecision(11))
  if (code === '@') return String(value)
  const picked = section(code, value)
  const raw = picked.code
  const clean = raw.replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, '"$1"').replace(/\[[^\]]*\]/g, '')
  if (isDateCode(clean)) {
    if (value < 0 || value > 2_958_465) return String(value)
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)
    const date = new Date(epoch + Math.round(value * 86_400_000))
    const iso = date.toISOString()
    const hasTime = /[hs]/i.test(clean), hasDate = /[dy]/i.test(clean) || /m{3,}/i.test(clean)
    if (hasDate && hasTime) return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
    if (hasTime) return /s/i.test(clean) ? iso.slice(11, 19) : iso.slice(11, 16)
    if (/mmm/i.test(clean) && !/d/i.test(clean)) return date.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    return iso.slice(0, 10)
  }
  const literal = (text: string) => text.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace(/_.|\*./g, '')
  const numberPart = /[#0?][#0?,.]*(?:E[+-]0+)?%?/i.exec(clean)
  if (!numberPart) return literal(clean)
  const pattern = numberPart[0]
  const percent = clean.includes('%')
  const decimals = (/\.([0#?]+)/.exec(pattern.replace(/E[+-]0+/i, ''))?.[1] ?? '').length
  const grouping = /#,#|0,0|,0/.test(pattern)
  const scientific = /E[+-]/i.test(clean)
  let shown = Math.abs(value) * (percent ? 100 : 1)
  const sign = value < 0 && !picked.negative ? '-' : ''
  let text: string
  if (scientific) text = shown.toExponential(decimals).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2')
  else {
    shown = Number(shown.toFixed(decimals))
    text = shown.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouping })
  }
  const prefix = literal(clean.slice(0, numberPart.index)).replace(/%/g, '')
  const suffix = literal(clean.slice(numberPart.index + pattern.length)).replace(/%/g, '')
  return `${sign}${prefix}${text}${percent ? '%' : ''}${suffix}`.trim()
}
