/** Writes Rack & Reel's rigid model file (`.rrm`, read by `core/ModelLibrary.ts`) and collects geometry for it. */
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

export class Part {
  constructor(name, { uv = true, material = '', pivot = [0, 0, 0], parent } = {}) {
    Object.assign(this, { name, uv, material, pivot, parent, p: [], n: [], c: [], t: [], i: [] })
  }

  get vertices() { return this.p.length / 3 }

  vertex(p, n, c = 1, uv = [0, 0]) {
    const at = this.vertices
    const l = Math.hypot(...n) || 1
    this.p.push(...p)
    this.n.push(n[0] / l, n[1] / l, n[2] / l)
    if (typeof c === 'number') this.c.push(c, c, c)
    else this.c.push(...c)
    this.t.push(...uv)
    return at
  }

  tri(a, b, c) { this.i.push(a, b, c) }
}

export function writeRrm(file, parts) {
  const chunks = []
  const headers = []
  let offset = 0
  for (const part of parts) {
    const v = part.vertices
    const wide = v > 65535
    const head = Math.ceil((v * 15) / 4) * 4
    const bytes = head + v * 4 + (part.uv ? v * 8 : 0) + part.i.length * (wide ? 4 : 2)
    const data = Buffer.alloc(Math.ceil(bytes / 4) * 4)
    part.p.forEach((x, k) => data.writeFloatLE(x, k * 4))
    part.n.forEach((x, k) => data.writeInt8(Math.round(Math.max(-1, Math.min(1, x)) * 127), v * 12 + k))
    for (let k = 0; k < v; k++) {
      for (let j = 0; j < 3; j++) data[head + k * 4 + j] = Math.round(Math.max(0, Math.min(1, part.c[k * 3 + j])) * 255)
      data[head + k * 4 + 3] = 255
    }
    let at = head + v * 4
    if (part.uv) {
      part.t.forEach((x, k) => data.writeFloatLE(x, at + k * 4))
      at += v * 8
    }
    part.i.forEach((x, k) => (wide ? data.writeUInt32LE(x, at + k * 4) : data.writeUInt16LE(x, at + k * 2)))
    headers.push({ name: part.name, pivot: part.pivot, vertices: v, indices: part.i.length, wide, offset, bytes: data.length, uv: part.uv, material: part.material, parent: part.parent })
    chunks.push(data)
    offset += data.length
  }
  let header = JSON.stringify({ parts: headers })
  while (header.length % 4) header += ' '
  const top = Buffer.alloc(8)
  top.write('RRM1', 0, 'latin1')
  top.writeUInt32LE(header.length, 4)
  writeFileSync(file, gzipSync(Buffer.concat([top, Buffer.from(header), ...chunks]), { level: 9 }))
  return offset + 8 + header.length
}
