export type XmlNode = {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
  start: number
  end: number
  innerStart: number
  innerEnd: number
}

const entityMap: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function unescapeXml(value: string) {
  if (!value.includes('&')) return value
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, code: string) => {
    if (code[0] !== '#') return entityMap[code]
    const point = code[1] === 'x' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
    return Number.isFinite(point) ? String.fromCodePoint(point) : ''
  })
}

export function escapeXml(value: string) {
  return value.replace(/[&<>"]/g, char => char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : '&quot;')
}

export function escapeText(value: string) {
  return value.replace(/[&<>]/g, char => char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;')
}

const attrPattern = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function readAttrs(raw: string) {
  const attrs: Record<string, string> = {}
  attrPattern.lastIndex = 0
  for (let match = attrPattern.exec(raw); match; match = attrPattern.exec(raw)) attrs[match[1]] = unescapeXml(match[2] ?? match[3] ?? '')
  return attrs
}

export function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '', start: 0, end: source.length, innerStart: 0, innerEnd: source.length }
  const stack: XmlNode[] = [root]
  let index = 0
  const length = source.length
  while (index < length) {
    const open = source.indexOf('<', index)
    if (open < 0) break
    if (open > index) {
      const top = stack[stack.length - 1]
      top.text += unescapeXml(source.slice(index, open))
    }
    const next = source.charCodeAt(open + 1)
    if (next === 63) { index = source.indexOf('?>', open) + 2; continue }
    if (next === 33) {
      if (source.startsWith('<!--', open)) { index = source.indexOf('-->', open) + 3; continue }
      if (source.startsWith('<![CDATA[', open)) {
        const close = source.indexOf(']]>', open)
        stack[stack.length - 1].text += source.slice(open + 9, close)
        index = close + 3
        continue
      }
      index = source.indexOf('>', open) + 1
      continue
    }
    const close = source.indexOf('>', open)
    if (close < 0) break
    if (next === 47) {
      const name = source.slice(open + 2, close).trim()
      for (let depth = stack.length - 1; depth > 0; depth--) {
        if (stack[depth].name !== name) continue
        const node = stack[depth]
        node.innerEnd = open
        node.end = close + 1
        stack.length = depth
        break
      }
      index = close + 1
      continue
    }
    const selfClosing = source.charCodeAt(close - 1) === 47
    const body = source.slice(open + 1, selfClosing ? close - 1 : close)
    const space = body.search(/\s/)
    const name = space < 0 ? body : body.slice(0, space)
    const node: XmlNode = { name, attrs: space < 0 ? {} : readAttrs(body.slice(space)), children: [], text: '', start: open, end: close + 1, innerStart: close + 1, innerEnd: close + 1 }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
    index = close + 1
  }
  return root
}

export const localName = (name: string) => name.slice(name.indexOf(':') + 1)

export function child(node: XmlNode | undefined, name: string) {
  return node?.children.find(item => localName(item.name) === name)
}

export function childrenOf(node: XmlNode | undefined, name: string) {
  return node ? node.children.filter(item => localName(item.name) === name) : []
}

export function deepText(node: XmlNode | undefined, name = 't'): string {
  if (!node) return ''
  if (localName(node.name) === name) return node.text
  return node.children.map(item => deepText(item, name)).join('')
}

export function findAll(node: XmlNode, name: string, found: XmlNode[] = []) {
  for (const item of node.children) {
    if (localName(item.name) === name) found.push(item)
    findAll(item, name, found)
  }
  return found
}

export function documentElement(source: string) {
  return parseXml(source).children[0]
}

export type Splice = { start: number; end: number; text: string }

export function applySplices(source: string, splices: Splice[]) {
  const ordered = [...splices].sort((a, b) => a.start - b.start || a.end - b.end)
  const pieces: string[] = []
  let position = 0
  for (const splice of ordered) {
    if (splice.start < position) continue
    pieces.push(source.slice(position, splice.start), splice.text)
    position = splice.end
  }
  pieces.push(source.slice(position))
  return pieces.join('')
}

export function setAttr(tag: string, name: string, value: string | null) {
  const pattern = new RegExp(`\\s${name.replace(/[.:]/g, '\\$&')}\\s*=\\s*(?:"[^"]*"|'[^']*')`)
  if (value === null) return tag.replace(pattern, '')
  if (pattern.test(tag)) return tag.replace(pattern, ` ${name}="${escapeXml(value)}"`)
  return tag.replace(/^(<[^\s/>]+)/, `$1 ${name}="${escapeXml(value)}"`)
}

export function openTag(source: string, node: XmlNode) {
  return source.slice(node.start, node.innerStart === node.end ? node.end : node.innerStart)
}
