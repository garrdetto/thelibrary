import { child, childrenOf, documentElement, type XmlNode } from './xml'

export type BorderSide = { width: number; style: 'solid' | 'dashed' | 'dotted' | 'double'; color: string }
export type CellBorders = { left: BorderSide | null; right: BorderSide | null; top: BorderSide | null; bottom: BorderSide | null }
export type BaseFont = { name: string; size: number }
export type CellXf = {
  fill: string | null
  font: string | null
  bold: boolean
  italic: boolean
  underline: boolean
  doubleUnderline: boolean
  strike: boolean
  fontName: string | null
  fontSize: number | null
  numFmt: string
  align: string | null
  vertical: string | null
  wrap: boolean
  indent: number
  rotation: number
  border: CellBorders
  checkbox: boolean
}

const noBorders: CellBorders = { left: null, right: null, top: null, bottom: null }
const borderLooks: Record<string, Omit<BorderSide, 'color'>> = {
  thin: { width: 1, style: 'solid' }, hair: { width: 1, style: 'dotted' }, dotted: { width: 1, style: 'dotted' }, dashed: { width: 1, style: 'dashed' },
  dashDot: { width: 1, style: 'dashed' }, dashDotDot: { width: 1, style: 'dashed' }, medium: { width: 2, style: 'solid' }, mediumDashed: { width: 2, style: 'dashed' },
  mediumDashDot: { width: 2, style: 'dashed' }, mediumDashDotDot: { width: 2, style: 'dashed' }, slantDashDot: { width: 2, style: 'dashed' }, thick: { width: 3, style: 'solid' }, double: { width: 3, style: 'double' },
}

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

function borderSide(node: XmlNode | undefined, theme: string[]): BorderSide | null {
  const look = node?.attrs.style ? borderLooks[node.attrs.style] : undefined
  if (!node || !look) return null
  return { ...look, color: colorOf(child(node, 'color'), theme) ?? '#000000' }
}

function readFont(font: XmlNode | undefined, theme: string[]) {
  const underline = child(font, 'u')
  const size = Number(child(font, 'sz')?.attrs.val)
  return {
    color: colorOf(child(font, 'color'), theme), bold: on(child(font, 'b')), italic: on(child(font, 'i')), strike: on(child(font, 'strike')),
    underline: Boolean(underline) && underline?.attrs.val !== 'none', doubleUnderline: Boolean(underline?.attrs.val?.startsWith('double')),
    name: child(font, 'name')?.attrs.val ?? null, size: Number.isFinite(size) && size > 0 ? size : null,
  }
}

/** The workbook's Normal font (the first font in styles.xml): the sheet's default column widths and row heights are measured in it. */
export function readBaseFont(xml: string | null): BaseFont {
  const font = xml ? childrenOf(child(documentElement(xml), 'fonts'), 'font')[0] : undefined
  const read = readFont(font, [])
  return { name: read.name ?? 'Calibri', size: read.size ?? 11 }
}

export function readCellXfs(xml: string | null, theme: string[]): CellXf[] {
  if (!xml) return []
  const root = documentElement(xml)
  const formats = new Map<number, string>()
  for (const node of childrenOf(child(root, 'numFmts'), 'numFmt')) formats.set(Number(node.attrs.numFmtId), node.attrs.formatCode ?? 'General')
  const fills = childrenOf(child(root, 'fills'), 'fill').map(fill => fillColor(fill, theme))
  const fonts = childrenOf(child(root, 'fonts'), 'font').map(font => readFont(font, theme))
  const borders = childrenOf(child(root, 'borders'), 'border').map(border => ({
    left: borderSide(child(border, 'left') ?? child(border, 'start'), theme), right: borderSide(child(border, 'right') ?? child(border, 'end'), theme),
    top: borderSide(child(border, 'top'), theme), bottom: borderSide(child(border, 'bottom'), theme),
  }))
  return childrenOf(child(root, 'cellXfs'), 'xf').map(xf => {
    const font = fonts[Number(xf.attrs.fontId ?? 0)]
    const id = Number(xf.attrs.numFmtId ?? 0)
    const alignment = child(xf, 'alignment')?.attrs ?? {}
    return {
      fill: fills[Number(xf.attrs.fillId ?? 0)] ?? null, font: font?.color ?? null, bold: Boolean(font?.bold), italic: Boolean(font?.italic),
      underline: Boolean(font?.underline), doubleUnderline: Boolean(font?.doubleUnderline), strike: Boolean(font?.strike), fontName: font?.name ?? null, fontSize: font?.size ?? null,
      numFmt: formats.get(id) ?? builtinFormats[id] ?? 'General', align: alignment.horizontal ?? null, vertical: alignment.vertical ?? null,
      wrap: alignment.wrapText === '1' || alignment.wrapText === 'true', indent: Number(alignment.indent ?? 0) || 0, rotation: Number(alignment.textRotation ?? 0) || 0,
      border: borders[Number(xf.attrs.borderId ?? 0)] ?? noBorders,
      checkbox: Boolean(child(xf, 'extLst')?.children.some(ext => child(ext, 'xfComplement'))),
    }
  })
}

const namedColors: Record<string, string> = { black: '#000000', blue: '#0000FF', cyan: '#00FFFF', green: '#00FF00', magenta: '#FF00FF', red: '#FF0000', white: '#FFFFFF', yellow: '#FFFF00' }

/** The colour a number format gives a value ([Red], [Blue], [Color10]…), or null. */
export function numberColor(value: number, code: string): string | null {
  if (!code || code === 'General') return null
  const match = /\[(black|blue|cyan|green|magenta|red|white|yellow|color\s*(\d+))\]/i.exec(section(code, value).code)
  if (!match) return null
  if (match[2]) { const hex = indexed[Number(match[2]) + 7]; return hex ? `#${hex}` : null }
  return namedColors[match[1].toLowerCase()] ?? null
}

function section(code: string, value: number) {
  const parts = code.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)
  if (value < 0 && parts[1] !== undefined) return { code: parts[1], negative: true }
  if (value === 0 && parts[2] !== undefined) return { code: parts[2], negative: false }
  return { code: parts[0], negative: false }
}

const isDateCode = (code: string) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/^[#0.,%E+\-\s]*$/.test(code)

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pad = (value: number, size: number) => String(value).padStart(size, '0')

function formatDate(value: number, code: string, date1904: boolean) {
  const tokens = code.match(/"[^"]*"|\\.|\[h+\]|\[m+\]|\[s+\]|y+|m+|d+|h+|s+|AM\/PM|A\/P|\.0+|_.|\*.|./gi) ?? []
  const fraction = tokens.find(token => /^\.0+$/.test(token))?.length ?? 1
  const step = 10 ** (fraction - 1)
  const serial = !date1904 && value >= 1 && value < 60 ? value + 1 : value
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)
  const totalMs = Math.round(serial * 86_400_000 / (1000 / step)) * (1000 / step)
  const date = new Date(epoch + totalMs)
  const twelve = tokens.some(token => /^(AM\/PM|A\/P)$/i.test(token))
  const kinds = tokens.map(token => /^m+$/i.test(token) ? 'm' : /^h+$/i.test(token) || /^\[h+\]$/i.test(token) ? 'h' : /^s+$/i.test(token) || /^\[s+\]$/i.test(token) ? 's' : /^[yd]+$/i.test(token) ? 'date' : 'other')
  const minuteAt = (index: number) => {
    for (let back = index - 1; back >= 0; back--) { if (kinds[back] === 'h') return true; if (kinds[back] !== 'other') break }
    for (let ahead = index + 1; ahead < tokens.length; ahead++) { if (kinds[ahead] === 's') return true; if (kinds[ahead] !== 'other') break }
    return false
  }
  const elapsed = (unit: number) => Math.floor(Math.abs(value) * 86_400 / unit + 1e-9)
  const hours = date.getUTCHours()
  return tokens.map((token, index) => {
    const lower = token.toLowerCase()
    if (token.startsWith('"')) return token.slice(1, -1)
    if (token.startsWith('\\')) return token.slice(1)
    if (token.startsWith('_')) return ' '
    if (token.startsWith('*')) return ' '
    if (/^\[h+\]$/.test(lower)) return pad(elapsed(3600), lower.length - 2)
    if (/^\[m+\]$/.test(lower)) return pad(elapsed(60), lower.length - 2)
    if (/^\[s+\]$/.test(lower)) return pad(elapsed(1), lower.length - 2)
    if (/^y+$/.test(lower)) return lower.length <= 2 ? pad(date.getUTCFullYear() % 100, 2) : String(date.getUTCFullYear())
    if (/^m+$/.test(lower)) {
      if (lower.length <= 2 && minuteAt(index)) return pad(date.getUTCMinutes(), lower.length)
      const month = date.getUTCMonth()
      return lower.length === 1 ? String(month + 1) : lower.length === 2 ? pad(month + 1, 2) : lower.length === 3 ? monthNames[month].slice(0, 3) : lower.length === 5 ? monthNames[month][0] : monthNames[month]
    }
    if (/^d+$/.test(lower)) return lower.length <= 2 ? pad(date.getUTCDate(), lower.length) : lower.length === 3 ? dayNames[date.getUTCDay()].slice(0, 3) : dayNames[date.getUTCDay()]
    if (/^h+$/.test(lower)) { const shown = twelve ? (hours % 12 || 12) : hours; return pad(shown, Math.min(2, lower.length)) }
    if (/^s+$/.test(lower)) return pad(date.getUTCSeconds(), Math.min(2, lower.length))
    if (/^\.0+$/.test(token)) return `.${pad(Math.floor(date.getUTCMilliseconds() / (1000 / step)), token.length - 1)}`
    if (lower === 'am/pm') return hours < 12 ? 'AM' : 'PM'
    if (lower === 'a/p') return hours < 12 ? (token[0] === 'a' ? 'a' : 'A') : (token[0] === 'a' ? 'p' : 'P')
    return token
  }).join('')
}

/** A readable rendering of a number in its cell's format: thousands, decimals, percents, currency text, scientific and dates. */
export function formatNumber(value: number, code: string, date1904: boolean): string {
  if (!code || code === 'General') return Math.abs(value) >= 1e15 || (Math.abs(value) < 1e-6 && value !== 0) ? value.toExponential(4) : String(+value.toPrecision(11))
  if (code === '@') return String(value)
  const picked = section(code, value)
  const raw = picked.code
  if (/^general$/i.test(raw.replace(/\[[^\]]*\]/g, '').trim())) return formatNumber(picked.negative ? Math.abs(value) : value, 'General', date1904)
  const withCurrency = raw.replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, '"$1"')
  const clean = withCurrency.replace(/\[[^\]]*\]/g, '')
  if (isDateCode(clean)) {
    if (value < 0 || value > 2_958_465) return '#'.repeat(8)
    return formatDate(value, withCurrency.replace(/\[(?![hms]+\])[^\]]*\]/gi, ''), date1904)
  }
  const literal = (text: string) => text.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace(/_./g, ' ').replace(/\*./g, ' ')
  const numberPart = /[#0?][#0?,.]*(?:E[+-]0+)?%?/i.exec(clean)
  if (!numberPart) return literal(clean).trim()
  const pattern = numberPart[0].replace(/%$/, '')
  const percent = clean.includes('%')
  const decimals = (/\.([0#?]+)/.exec(pattern.replace(/E[+-]0+/i, ''))?.[1] ?? '').length
  const grouping = /[#0?],[#0?]/.test(pattern)
  const scale = (/,+$/.exec(pattern.replace(/E[+-]0+/i, ''))?.[0].length ?? 0)
  const scientific = /E[+-]/i.test(clean)
  let shown = Math.abs(value) * (percent ? 100 : 1) / 1000 ** scale
  const sign = value < 0 && !picked.negative ? '-' : ''
  let text: string
  if (scientific) text = shown.toExponential(decimals).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2')
  else {
    shown = Number(shown.toFixed(decimals))
    text = shown.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouping })
    const integerPattern = pattern.split('.')[0]
    if (!integerPattern.includes('0') && Math.trunc(shown) === 0) text = text.replace(/^0/, '')
    if (decimals && !/\.[0-9#?]*0/.test(pattern)) text = text.replace(/\.?0+$/, '')
  }
  const prefix = literal(clean.slice(0, numberPart.index)).replace(/%/g, '')
  const suffix = literal(clean.slice(numberPart.index + numberPart[0].length)).replace(/%/g, '')
  return `${sign}${prefix}${text}${percent ? '%' : ''}${suffix}`.replace(/\s+/g, ' ').trim()
}
