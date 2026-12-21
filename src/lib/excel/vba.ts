import * as CFB from 'cfb'

export type VbaModuleKind = 'standard' | 'class' | 'document'
export type VbaModule = { name: string; stream: string; kind: VbaModuleKind; header: string; code: string; offset: number }
export type VbaProject = { path: string; codePage: number; modules: VbaModule[]; bytes: Uint8Array }

type DirRecord = { id: number; data: Uint8Array }

export function decompress(bytes: Uint8Array, start = 0): Uint8Array {
  if (bytes[start] !== 1) throw new Error('The macro code is not in the expected compressed format.')
  const out: number[] = []
  let position = start + 1
  while (position < bytes.length) {
    const header = bytes[position] | (bytes[position + 1] << 8)
    const size = (header & 0x0fff) + 3
    const compressed = (header >> 15) & 1
    const chunkEnd = Math.min(position + size, bytes.length)
    position += 2
    const chunkStart = out.length
    if (!compressed) {
      for (let index = 0; index < 4096 && position < bytes.length; index++) out.push(bytes[position++])
      continue
    }
    while (position < chunkEnd) {
      const flags = bytes[position++]
      for (let bit = 0; bit < 8 && position < chunkEnd; bit++) {
        if (!((flags >> bit) & 1)) { out.push(bytes[position++]); continue }
        const token = bytes[position] | (bytes[position + 1] << 8)
        position += 2
        const difference = out.length - chunkStart
        const bitCount = Math.max(Math.ceil(Math.log2(difference)), 4)
        const lengthMask = 0xffff >> bitCount
        const length = (token & lengthMask) + 3
        const offset = (token >> (16 - bitCount)) + 1
        const from = out.length - offset
        for (let index = 0; index < length; index++) out.push(out[from + index])
      }
    }
  }
  return Uint8Array.from(out)
}

export function compress(data: Uint8Array): Uint8Array {
  const out: number[] = [1]
  for (let chunkStart = 0; chunkStart < data.length; chunkStart += 4096) {
    const chunkEnd = Math.min(chunkStart + 4096, data.length)
    const body: number[] = []
    let position = chunkStart
    while (position < chunkEnd) {
      const flagIndex = body.length
      body.push(0)
      let flags = 0
      for (let bit = 0; bit < 8 && position < chunkEnd; bit++) {
        const difference = position - chunkStart
        const bitCount = Math.max(Math.ceil(Math.log2(difference)), 4)
        const maxLength = (0xffff >> bitCount) + 3
        const maxOffset = 1 << (16 - bitCount)
        let bestLength = 0, bestOffset = 0
        for (let candidate = position - 1; candidate >= chunkStart && position - candidate <= maxOffset; candidate--) {
          let length = 0
          while (length < maxLength && position + length < chunkEnd && data[candidate + length] === data[position + length]) length++
          if (length > bestLength) { bestLength = length; bestOffset = position - candidate; if (length === maxLength) break }
        }
        if (bestLength >= 3) {
          const token = ((bestOffset - 1) << (16 - bitCount)) | (bestLength - 3)
          body.push(token & 0xff, token >> 8)
          flags |= 1 << bit
          position += bestLength
        } else {
          body.push(data[position++])
        }
      }
      body[flagIndex] = flags
    }
    if (body.length > 4096 && chunkEnd - chunkStart === 4096) {
      const header = 0x3000 | (4098 - 3)
      out.push(header & 0xff, header >> 8)
      for (let index = chunkStart; index < chunkEnd; index++) out.push(data[index])
    } else {
      const header = 0xb000 | (body.length + 2 - 3)
      out.push(header & 0xff, header >> 8, ...body)
    }
  }
  return Uint8Array.from(out)
}

const u16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8)
const u32 = (bytes: Uint8Array, at: number) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0

function parseDir(bytes: Uint8Array): DirRecord[] {
  const records: DirRecord[] = []
  let position = 0
  while (position + 6 <= bytes.length) {
    const id = u16(bytes, position)
    let size = u32(bytes, position + 2)
    if (id === 0x0009) size = 6
    records.push({ id, data: bytes.slice(position + 6, position + 6 + size) })
    position += 6 + size
  }
  return records
}

function writeDir(records: DirRecord[]) {
  const total = records.reduce((sum, record) => sum + 6 + record.data.length, 0)
  const out = new Uint8Array(total)
  let position = 0
  for (const record of records) {
    const size = record.id === 0x0009 ? 4 : record.data.length
    out[position] = record.id & 0xff; out[position + 1] = record.id >> 8
    out[position + 2] = size & 0xff; out[position + 3] = (size >> 8) & 0xff; out[position + 4] = (size >> 16) & 0xff; out[position + 5] = (size >>> 24) & 0xff
    out.set(record.data, position + 6)
    position += 6 + record.data.length
  }
  return out
}

const codePageLabels: Record<number, string> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 10000: 'macintosh', 65001: 'utf-8' }

export function decodeMbcs(bytes: Uint8Array, codePage: number) {
  try { return new TextDecoder(codePageLabels[codePage] ?? 'windows-1252').decode(bytes) } catch { return new TextDecoder('windows-1252').decode(bytes) }
}

const cp1252High = '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178'

export function encodeMbcs(text: string, codePage: number) {
  if (codePage === 65001) return new TextEncoder().encode(text)
  const out: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) ?? 63
    if (code < 0x80) { out.push(code); continue }
    if (codePage !== 1252) throw new Error(`This workbook's macros use code page ${codePage}; only plain ASCII text can be written back. Remove the special characters and try again.`)
    if (code >= 0xa0 && code <= 0xff) { out.push(code); continue }
    const high = cp1252High.indexOf(char)
    out.push(high >= 0 ? 0x80 + high : 63)
  }
  return Uint8Array.from(out)
}

function utf16(text: string) {
  const out = new Uint8Array(text.length * 2)
  for (let index = 0; index < text.length; index++) { const code = text.charCodeAt(index); out[index * 2] = code & 0xff; out[index * 2 + 1] = code >> 8 }
  return out
}

function container(bytes: Uint8Array) {
  return CFB.read(bytes, { type: 'buffer' })
}

function entryPath(cfb: CFB.CFB$Container, path: string) {
  const wanted = path.toLowerCase()
  const index = cfb.FullPaths.findIndex(full => full.toLowerCase().replace(/^[^/]*\//, '') === wanted)
  return index >= 0 ? { index, full: cfb.FullPaths[index], entry: cfb.FileIndex[index] } : null
}

function streamBytes(cfb: CFB.CFB$Container, path: string) {
  const found = entryPath(cfb, path)
  return found ? Uint8Array.from(found.entry.content as ArrayLike<number>) : null
}

type ModuleRecords = { name: string; stream: string; offset: number; kind: VbaModuleKind; first: number; last: number }

function moduleRecords(records: DirRecord[], codePage: number) {
  const modules: ModuleRecords[] = []
  let current: Partial<ModuleRecords> | null = null
  records.forEach((record, index) => {
    if (record.id === 0x0019) current = { name: decodeMbcs(record.data, codePage), first: index, kind: 'standard', offset: 0 }
    if (!current) return
    if (record.id === 0x0047) current.name = new TextDecoder('utf-16le').decode(record.data)
    if (record.id === 0x001a) current.stream = decodeMbcs(record.data, codePage)
    if (record.id === 0x0032) current.stream = new TextDecoder('utf-16le').decode(record.data)
    if (record.id === 0x0031) current.offset = u32(record.data, 0)
    if (record.id === 0x0022) current.kind = 'class'
    if (record.id === 0x002b) { modules.push({ ...current, stream: current.stream ?? current.name, last: index } as ModuleRecords); current = null }
  })
  return modules
}

function splitHeader(source: string) {
  const lines = source.split(/\r\n|\n|\r/)
  let index = 0
  while (index < lines.length && /^Attribute\s+VB_/i.test(lines[index])) index++
  return { header: lines.slice(0, index).join('\r\n'), code: lines.slice(index).join('\r\n').replace(/(\r\n)+$/, '') }
}

function projectText(cfb: CFB.CFB$Container, codePage: number) {
  const bytes = streamBytes(cfb, 'PROJECT')
  return bytes ? decodeMbcs(bytes, codePage) : ''
}

export function readVbaProject(bytes: Uint8Array, path = 'xl/vbaProject.bin'): VbaProject {
  const cfb = container(bytes)
  const dirBytes = streamBytes(cfb, 'VBA/dir')
  if (!dirBytes) throw new Error('The macro project has no module directory.')
  const records = parseDir(decompress(dirBytes))
  const codePageRecord = records.find(record => record.id === 0x0003)
  const codePage = codePageRecord ? u16(codePageRecord.data, 0) : 1252
  const project = projectText(cfb, codePage)
  const documents = new Set([...project.matchAll(/^Document=([^/\r\n]+)/gm)].map(match => match[1].toLowerCase()))
  const modules = moduleRecords(records, codePage).map(record => {
    const stream = streamBytes(cfb, `VBA/${record.stream}`)
    const source = stream ? decodeMbcs(decompress(stream, record.offset), codePage) : ''
    const { header, code } = splitHeader(source)
    const kind: VbaModuleKind = documents.has(record.name.toLowerCase()) ? 'document' : record.kind
    return { name: record.name, stream: record.stream, kind, header, code, offset: record.offset }
  })
  return { path, codePage, modules, bytes }
}

export type VbaChange = { kind: 'update'; name: string; code: string } | { kind: 'add'; name: string; code: string } | { kind: 'remove'; name: string; force?: boolean }

export const validModuleName = (name: string) => /^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(name)

function invalidateCaches(cfb: CFB.CFB$Container) {
  const performance = entryPath(cfb, 'VBA/_VBA_PROJECT')
  if (performance) performance.entry.content = Uint8Array.from([0xcc, 0x61, 0xff, 0xff, 0x00, 0x00, 0x00]) as unknown as CFB.CFB$Blob
  for (const full of [...cfb.FullPaths]) if (/\/VBA\/__SRP_\d+$/i.test(full)) CFB.utils.cfb_del(cfb, full)
}

export function writeVbaProject(project: VbaProject, changes: VbaChange[]): Uint8Array {
  if (!changes.length) return project.bytes
  const cfb = container(project.bytes)
  const dirEntry = entryPath(cfb, 'VBA/dir')
  if (!dirEntry) throw new Error('The macro project has no module directory.')
  let records = parseDir(decompress(Uint8Array.from(dirEntry.entry.content as ArrayLike<number>)))
  const codePage = project.codePage
  const root = dirEntry.full.slice(0, dirEntry.full.toLowerCase().lastIndexOf('vba/dir'))
  let projectStream = projectText(cfb, codePage)
  let wm = streamBytes(cfb, 'PROJECTwm')
  const setStream = (name: string, data: Uint8Array) => {
    const found = entryPath(cfb, `VBA/${name}`)
    if (found) found.entry.content = data as unknown as CFB.CFB$Blob
    else CFB.utils.cfb_add(cfb, `${root}VBA/${name}`, data)
  }
  for (const change of changes) {
    const modules = moduleRecords(records, codePage)
    const existing = modules.find(module => module.name.toLowerCase() === change.name.toLowerCase())
    if (change.kind === 'update') {
      if (!existing) throw new Error(`There is no module named ${change.name}.`)
      const current = project.modules.find(module => module.name.toLowerCase() === change.name.toLowerCase())
      const header = current?.header || `Attribute VB_Name = "${existing.name}"`
      setStream(existing.stream, compress(encodeMbcs(`${header}\r\n${change.code.replace(/\r?\n/g, '\r\n')}\r\n`, codePage)))
      const offsetIndex = records.findIndex((record, index) => index >= existing.first && index <= existing.last && record.id === 0x0031)
      if (offsetIndex >= 0) records[offsetIndex] = { id: 0x0031, data: new Uint8Array(4) }
      continue
    }
    if (change.kind === 'add') {
      if (!validModuleName(change.name)) throw new Error('A module name starts with a letter and uses only letters, numbers and _ (up to 31).')
      if (existing) throw new Error(`A module named ${change.name} already exists.`)
      const name = encodeMbcs(change.name, codePage)
      const cookie = new Uint8Array([0xff, 0xff])
      const added: DirRecord[] = [
        { id: 0x0019, data: name }, { id: 0x0047, data: utf16(change.name) }, { id: 0x001a, data: name }, { id: 0x0032, data: utf16(change.name) },
        { id: 0x001c, data: new Uint8Array(0) }, { id: 0x0048, data: new Uint8Array(0) }, { id: 0x0031, data: new Uint8Array(4) },
        { id: 0x001e, data: new Uint8Array(4) }, { id: 0x002c, data: cookie }, { id: 0x0021, data: new Uint8Array(0) }, { id: 0x002b, data: new Uint8Array(0) },
      ]
      const end = records.findIndex((record, index) => record.id === 0x0010 && index > (modules.at(-1)?.last ?? 0))
      records.splice(end < 0 ? records.length : end, 0, ...added)
      const count = records.find(record => record.id === 0x000f)
      if (count) { const value = u16(count.data, 0) + 1; count.data = new Uint8Array([value & 0xff, value >> 8]) }
      setStream(change.name, compress(encodeMbcs(`Attribute VB_Name = "${change.name}"\r\n${change.code.replace(/\r?\n/g, '\r\n')}\r\n`, codePage)))
      const lines = projectStream.split('\r\n')
      const after = lines.reduce((last, line, index) => /^(Module|Document|Class|BaseClass|Package)=/.test(line) ? index : last, 0)
      lines.splice(after + 1, 0, `Module=${change.name}`)
      projectStream = lines.join('\r\n')
      if (wm && wm.length >= 2) {
        const entry = new Uint8Array([...name, 0, ...utf16(change.name), 0, 0])
        wm = new Uint8Array([...wm.slice(0, wm.length - 2), ...entry, 0, 0])
      }
      continue
    }
    if (!existing) throw new Error(`There is no module named ${change.name}.`)
    const kind = project.modules.find(module => module.name.toLowerCase() === change.name.toLowerCase())?.kind
    if (kind === 'document' && !change.force) throw new Error(`${change.name} belongs to a sheet or the workbook and can't be removed; clear its code instead.`)
    records = [...records.slice(0, existing.first), ...records.slice(existing.last + 1)]
    const count = records.find(record => record.id === 0x000f)
    if (count) { const value = Math.max(0, u16(count.data, 0) - 1); count.data = new Uint8Array([value & 0xff, value >> 8]) }
    const found = entryPath(cfb, `VBA/${existing.stream}`)
    if (found) CFB.utils.cfb_del(cfb, found.full)
    projectStream = projectStream.split('\r\n').filter(line => !new RegExp(`^(Module|Class|Document)=${existing.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/&H[0-9A-F]+)?$`, 'i').test(line)).join('\r\n')
    if (wm) wm = removeWmEntry(wm, existing.name, codePage)
  }
  dirEntry.entry.content = compress(writeDir(records)) as unknown as CFB.CFB$Blob
  const projectEntry = entryPath(cfb, 'PROJECT')
  if (projectEntry) projectEntry.entry.content = encodeMbcs(projectStream, codePage) as unknown as CFB.CFB$Blob
  const wmEntry = entryPath(cfb, 'PROJECTwm')
  if (wmEntry && wm) wmEntry.entry.content = wm as unknown as CFB.CFB$Blob
  invalidateCaches(cfb)
  CFB.utils.cfb_gc(cfb)
  const written = CFB.write(cfb, { type: 'array', fileType: 'cfb' }) as ArrayLike<number>
  return Uint8Array.from(written)
}

function removeWmEntry(wm: Uint8Array, name: string, codePage: number) {
  const out: number[] = []
  let position = 0
  while (position < wm.length - 1) {
    if (wm[position] === 0 && wm[position + 1] === 0) break
    let end = position
    while (end < wm.length && wm[end] !== 0) end++
    const mbcs = decodeMbcs(wm.slice(position, end), codePage)
    let wide = end + 1
    while (wide + 1 < wm.length && !(wm[wide] === 0 && wm[wide + 1] === 0)) wide += 2
    const next = wide + 2
    if (mbcs.toLowerCase() !== name.toLowerCase()) out.push(...wm.slice(position, next))
    position = next
  }
  out.push(0, 0)
  return Uint8Array.from(out)
}

export function exportModule(module: VbaModule) {
  const extension = module.kind === 'standard' ? 'bas' : 'cls'
  const header = module.kind === 'standard' ? `Attribute VB_Name = "${module.name}"` : `VERSION 1.0 CLASS\r\nBEGIN\r\n  MultiUse = -1  'True\r\nEND\r\n${module.header}`
  return { fileName: `${module.name}.${extension}`, text: `${header}\r\n${module.code}\r\n` }
}
