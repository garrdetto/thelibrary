import { MAX_EDIT_CELLS, writeCells, type CellPatch } from './cells'
import { styleIndexAt } from './layout'
import { areaCells, type Area } from './refs'
import { applySplices, child, childrenOf, documentElement, escapeXml, localName, openTag, setAttr, type Splice, type XmlNode } from './xml'
import { findSheet, partText, readRels, relsPath, type Parts, type Workbook } from './workbook'

export type BorderLine = { style: 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted' | 'double'; color: string }
export type BorderSet = Partial<Record<'left' | 'right' | 'top' | 'bottom', BorderLine | null>>
export type FormatPatch = {
  clear?: boolean
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean
  color?: string | null; fontName?: string; fontSize?: number
  fill?: string | null
  numFmt?: string
  align?: string | null; vertical?: string | null; wrap?: boolean; indent?: number; rotation?: number
  border?: BorderSet
  checkbox?: boolean
}

const argb = (hex: string) => `FF${hex.replace('#', '').toUpperCase().padStart(6, '0').slice(-6)}`
const fontOrder = ['b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme']
const builtin: Record<string, number> = { General: 0, '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, '0.00E+00': 11, '@': 49 }
const checkboxExt = '<extLst><ext xmlns:xfpb="http://schemas.microsoft.com/office/spreadsheetml/2022/featurepropertybag" uri="{C7286773-470A-42A8-94C5-96B5CB345126}"><xfpb:xfComplement i="0"/></ext></extLst>'
const checkboxBag = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<FeaturePropertyBags xmlns="http://schemas.microsoft.com/office/spreadsheetml/2022/featurepropertybag"><bag type="Checkbox"/><bag type="XFControls"><bagId k="CellControl">0</bagId></bag><bag type="XFComplement"><bagId k="XFControls">1</bagId></bag><bag type="XFComplements" extRef="XFComplementsMapperExtRef"><a k="MappedFeaturePropertyBags"><bagId>2</bagId></a></bag></FeaturePropertyBags>'

class Section {
  readonly items: string[]
  private readonly known: Map<string, number>
  readonly before: number
  constructor(readonly node: XmlNode | undefined, readonly name: string, item: string, xml: string) {
    this.items = childrenOf(node, item).map(child => xml.slice(child.start, child.end))
    this.before = this.items.length
    this.known = new Map()
    this.items.forEach((text, index) => { if (!this.known.has(text)) this.known.set(text, index) })
  }
  add(text: string) {
    const at = this.known.get(text)
    if (at !== undefined) return at
    this.items.push(text)
    this.known.set(text, this.items.length - 1)
    return this.items.length - 1
  }
}

/** Adds fonts, fills, borders, number formats and cell formats to styles.xml, reusing any that already match. */
export class StyleWriter {
  private readonly xml: string
  private readonly path: string
  private readonly root: XmlNode
  private readonly fonts: Section
  private readonly fills: Section
  private readonly borders: Section
  private readonly xfs: Section
  private readonly formats = new Map<string, number>()
  private readonly newFormats: [number, string][] = []
  private readonly cache = new Map<string, number>()
  private usesCheckbox = false

  constructor(private readonly parts: Parts, private readonly workbook: Workbook) {
    const path = readRels(parts, workbook.workbookPath).find(rel => rel.type === 'styles')?.path
    const xml = path ? partText(parts, path) : null
    if (!path || !xml) throw new Error('This workbook has no style sheet to hold formats.')
    this.path = path
    this.xml = xml
    this.root = documentElement(xml)
    this.fonts = new Section(child(this.root, 'fonts'), 'fonts', 'font', xml)
    this.fills = new Section(child(this.root, 'fills'), 'fills', 'fill', xml)
    this.borders = new Section(child(this.root, 'borders'), 'borders', 'border', xml)
    this.xfs = new Section(child(this.root, 'cellXfs'), 'cellXfs', 'xf', xml)
    for (const node of childrenOf(child(this.root, 'numFmts'), 'numFmt')) this.formats.set(node.attrs.formatCode ?? '', Number(node.attrs.numFmtId))
  }

  private font(index: number, patch: FormatPatch) {
    const raw = this.fonts.items[index] ?? '<font/>'
    const node = documentElement(raw)
    const pieces = new Map(node.children.map(item => [localName(item.name), raw.slice(item.start, item.end)]))
    const flag = (name: string, on: boolean | undefined) => { if (on === true) pieces.set(name, `<${name}/>`); else if (on === false) pieces.delete(name) }
    flag('b', patch.bold)
    flag('i', patch.italic)
    flag('u', patch.underline)
    flag('strike', patch.strike)
    if (patch.color) pieces.set('color', `<color rgb="${argb(patch.color)}"/>`)
    else if (patch.color === null) pieces.delete('color')
    if (patch.fontSize) pieces.set('sz', `<sz val="${patch.fontSize}"/>`)
    if (patch.fontName) { pieces.set('name', `<name val="${escapeXml(patch.fontName)}"/>`); pieces.delete('scheme'); pieces.delete('family'); pieces.delete('charset') }
    return this.fonts.add(`<font>${[...pieces].sort((a, b) => fontOrder.indexOf(a[0]) - fontOrder.indexOf(b[0])).map(([, text]) => text).join('')}</font>`)
  }

  private border(index: number, patch: BorderSet) {
    const raw = this.borders.items[index] ?? '<border><left/><right/><top/><bottom/><diagonal/></border>'
    const node = documentElement(raw)
    const side = (name: 'left' | 'right' | 'top' | 'bottom') => {
      const next = patch[name]
      if (next) return `<${name} style="${next.style}"><color rgb="${argb(next.color)}"/></${name}>`
      const existing = child(node, name)
      return next === null || !existing ? `<${name}/>` : raw.slice(existing.start, existing.end)
    }
    const diagonal = child(node, 'diagonal')
    return this.borders.add(`${openTag(raw, node).replace(/\s*\/>$/, '>')}${side('left')}${side('right')}${side('top')}${side('bottom')}${diagonal ? raw.slice(diagonal.start, diagonal.end) : '<diagonal/>'}</border>`)
  }

  private numFmt(code: string) {
    if (builtin[code] !== undefined) return builtin[code]
    const known = this.formats.get(code)
    if (known !== undefined) return known
    const id = Math.max(163, ...this.formats.values()) + 1
    this.formats.set(code, id)
    this.newFormats.push([id, code])
    return id
  }

  /** The index of a cell format that is `base` with the patch applied. */
  style(base: number, patch: FormatPatch): number {
    const key = `${base}|${JSON.stringify(patch)}`
    const cached = this.cache.get(key)
    if (cached !== undefined) return cached
    const raw = patch.clear ? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' : this.xfs.items[base] ?? this.xfs.items[0] ?? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    const node = documentElement(raw)
    const attrs = { ...node.attrs }
    if ([patch.bold, patch.italic, patch.underline, patch.strike, patch.color, patch.fontName, patch.fontSize].some(item => item !== undefined)) { attrs.fontId = String(this.font(Number(attrs.fontId ?? 0), patch)); attrs.applyFont = '1' }
    if (patch.fill !== undefined) { attrs.fillId = patch.fill === null ? '0' : String(this.fills.add(`<fill><patternFill patternType="solid"><fgColor rgb="${argb(patch.fill)}"/><bgColor indexed="64"/></patternFill></fill>`)); attrs.applyFill = '1' }
    if (patch.border) { attrs.borderId = String(this.border(Number(attrs.borderId ?? 0), patch.border)); attrs.applyBorder = '1' }
    if (patch.numFmt !== undefined) { attrs.numFmtId = String(this.numFmt(patch.numFmt)); attrs.applyNumberFormat = '1' }
    const alignment: Record<string, string> = { ...(child(node, 'alignment')?.attrs ?? {}) }
    const set = (name: string, value: string | null | undefined) => { if (value === undefined) return; if (value === null) delete alignment[name]; else alignment[name] = value }
    set('horizontal', patch.align)
    set('vertical', patch.vertical)
    set('wrapText', patch.wrap === undefined ? undefined : patch.wrap ? '1' : null)
    set('indent', patch.indent === undefined ? undefined : patch.indent ? String(patch.indent) : null)
    set('textRotation', patch.rotation === undefined ? undefined : patch.rotation ? String(patch.rotation) : null)
    if (patch.indent && (!alignment.horizontal || alignment.horizontal === 'general')) alignment.horizontal = 'left'
    const hasAlignment = Object.keys(alignment).length > 0
    if (hasAlignment) attrs.applyAlignment = '1'
    const protection = child(node, 'protection'), ext = child(node, 'extLst')
    let extText = ext ? raw.slice(ext.start, ext.end) : ''
    if (patch.checkbox === true && !/xfComplement/.test(extText)) { extText = this.checkboxText(); this.usesCheckbox = true }
    else if (patch.checkbox === false && /xfComplement/.test(extText)) extText = ''
    const inner = `${hasAlignment ? `<alignment${attrText(alignment)}/>` : ''}${protection ? raw.slice(protection.start, protection.end) : ''}${extText}`
    const index = this.xfs.add(`<xf${attrText(attrs)}${inner ? `>${inner}</xf>` : '/>'}`)
    this.cache.set(key, index)
    return index
  }

  private checkboxText() {
    const existing = this.xfs.items.find(item => /xfComplement/.test(item))
    if (existing) { const node = child(documentElement(existing), 'extLst')!; return existing.slice(node.start, node.end) }
    if (readRels(this.parts, this.workbook.workbookPath).some(rel => rel.type === 'FeaturePropertyBag')) throw new Error('This workbook already uses another kind of cell control. Add the first checkbox in Excel, then more can be added here.')
    return checkboxExt
  }

  commit() {
    const splices: Splice[] = []
    let front = ''
    for (const section of [this.fonts, this.fills, this.borders, this.xfs]) {
      if (section.items.length === section.before) continue
      if (!section.node) { front += `<${section.name} count="${section.items.length}">${section.items.join('')}</${section.name}>`; continue }
      const open = setAttr(openTag(this.xml, section.node).replace(/\s*\/>$/, '>'), 'count', String(section.items.length))
      splices.push({ start: section.node.start, end: section.node.end, text: `${open}${section.items.join('')}</${section.node.name}>` })
    }
    if (front) throw new Error('This workbook’s style sheet is incomplete. Open and save it once in Excel first.')
    if (this.newFormats.length) {
      const node = child(this.root, 'numFmts')
      const text = this.newFormats.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${escapeXml(code)}"/>`).join('')
      if (node) splices.push({ start: node.start, end: node.end, text: `<numFmts count="${childrenOf(node, 'numFmt').length + this.newFormats.length}">${node.innerStart === node.end ? '' : this.xml.slice(node.innerStart, node.innerEnd)}${text}</numFmts>` })
      else splices.push({ start: this.root.innerStart, end: this.root.innerStart, text: `<numFmts count="${this.newFormats.length}">${text}</numFmts>` })
    }
    if (splices.length) this.parts.set(this.path, applySplices(this.xml, splices))
    if (this.usesCheckbox) addCheckboxPart(this.parts, this.workbook)
  }
}

const attrText = (attrs: Record<string, string>) => Object.entries(attrs).filter(([name]) => !name.startsWith('xmlns')).map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join('')

function addCheckboxPart(parts: Parts, workbook: Workbook) {
  if (readRels(parts, workbook.workbookPath).some(rel => rel.type === 'FeaturePropertyBag')) return
  parts.set('xl/featurePropertyBag/featurePropertyBag.xml', checkboxBag)
  addRelationship(parts, workbook.workbookPath, 'http://schemas.microsoft.com/office/2022/11/relationships/FeaturePropertyBag', '/xl/featurePropertyBag/featurePropertyBag.xml')
  addContentType(parts, '/xl/featurePropertyBag/featurePropertyBag.xml', 'application/vnd.ms-excel.featurepropertybag+xml')
}

export function addRelationship(parts: Parts, owner: string, type: string, target: string) {
  const path = relsPath(owner)
  const xml = partText(parts, path) ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
  const used = new Set([...xml.matchAll(/\bId="([^"]+)"/g)].map(match => match[1]))
  let number = 1
  while (used.has(`rId${number}`)) number++
  const entry = `<Relationship Id="rId${number}" Type="${type}" Target="${escapeXml(target)}"/>`
  parts.set(path, /<Relationships\b[^>]*\/>/.test(xml) ? xml.replace(/<Relationships\b([^>]*)\/>/, (_, attrs: string) => `<Relationships${attrs}>${entry}</Relationships>`) : xml.replace('</Relationships>', `${entry}</Relationships>`))
  return `rId${number}`
}

export function addContentType(parts: Parts, partName: string, type: string) {
  const xml = partText(parts, '[Content_Types].xml') ?? ''
  if (!xml.includes(`PartName="${partName}"`)) parts.set('[Content_Types].xml', xml.replace('</Types>', `<Override PartName="${partName}" ContentType="${type}"/></Types>`))
}

export function checkSize(area: Area) {
  if (areaCells(area) > MAX_EDIT_CELLS) throw new Error(`Select up to ${MAX_EDIT_CELLS.toLocaleString('en-US')} cells at once.`)
}

/** Applies a format to every cell of an area. A function may give each cell its own patch (borders, bands); null leaves that cell alone. */
export function applyFormat(workbook: Workbook, sheetName: string, area: Area, format: FormatPatch | ((row: number, col: number) => FormatPatch | null)): Parts {
  const sheet = findSheet(workbook, sheetName)
  if (!sheet) throw new Error(`There is no sheet named ${sheetName}.`)
  checkSize(area)
  const parts = new Map(workbook.parts)
  const writer = new StyleWriter(parts, workbook)
  const patches: CellPatch[] = []
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const patch = typeof format === 'function' ? format(row, col) : format
    if (!patch) continue
    const before = styleIndexAt(sheet, row, col)
    const style = writer.style(before, patch)
    if (style !== before) patches.push({ row, col, style })
  }
  if (!patches.length) return workbook.parts
  writer.commit()
  return writeCells(workbook, sheet.name, patches, parts)
}

export type BorderPreset = 'all' | 'outside' | 'inside' | 'none' | 'top' | 'bottom' | 'left' | 'right'

export function borderPreset(area: Area, preset: BorderPreset, line: BorderLine) {
  return (row: number, col: number): FormatPatch => {
    const edge = { top: row === area.r1, bottom: row === area.r2, left: col === area.c1, right: col === area.c2 }
    if (preset === 'none') return { border: { left: null, right: null, top: null, bottom: null } }
    if (preset === 'all') return { border: { left: line, right: line, top: line, bottom: line } }
    const border: BorderSet = {}
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      const wanted = preset === 'outside' ? edge[side] : preset === 'inside' ? !edge[side] : preset === side && edge[side]
      if (wanted) border[side] = line
    }
    return { border }
  }
}

/** A header row and light banding, as plain cell formats that keep working when the cells are copied. */
export function bandedLook(area: Area, color: string) {
  const mix = (share: number) => `#${[1, 3, 5].map(at => Math.round(parseInt(color.slice(at, at + 2), 16) * share + 255 * (1 - share)).toString(16).padStart(2, '0')).join('')}`
  const line: BorderLine = { style: 'thin', color: mix(0.45) }
  return (row: number): FormatPatch => row === area.r1
    ? { bold: true, color: '#FFFFFF', fill: color, vertical: 'center', border: { bottom: line, top: line } }
    : { fill: (row - area.r1) % 2 ? null : mix(0.12), border: { bottom: line } }
}


/** A number format with one decimal place more or fewer. */
export function shiftDecimals(code: string, step: 1 | -1) {
  if (code === 'General' || code === '@') return step > 0 ? '0.0' : '0'
  return code.split(';').map(part => part.replace(/([0#])(\.([0#?]+))?(?![0#,.?])/, (_, digit: string, _dot: string | undefined, decimals = '') => {
    const next = step > 0 ? `${decimals}0` : decimals.slice(0, -1)
    return `${digit}${next ? `.${next}` : ''}`
  })).join(';')
}
