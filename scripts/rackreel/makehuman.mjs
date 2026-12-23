/** Readers for the MakeHuman data the people are built from: the base mesh, shape targets, garments bound to the base mesh, and packs. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

/** MakeHuman works in decimetres. */
export const METRE = 0.1

/** Positions, texture coordinates and faces ([vertex, uv] per corner) of a Wavefront file, with the group each face is in. */
export function readObj(path) {
  const v = [], vt = [], faces = []
  let group = ''
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const p = line.trim().split(/\s+/)
    if (p[0] === 'v') v.push([+p[1], +p[2], +p[3]])
    else if (p[0] === 'vt') vt.push([+p[1], +p[2]])
    else if (p[0] === 'g') group = p[1]
    else if (p[0] === 'f') faces.push({ group, corners: p.slice(1).map((c) => { const [a, b] = c.split('/'); return [a - 1, b ? b - 1 : -1] }) })
  }
  return { v, vt, faces }
}

/** A shape target: [vertex, dx, dy, dz] rows, metres. */
export function readTarget(path) {
  const rows = []
  for (const line of gunzipSync(readFileSync(path)).toString('utf8').split('\n')) {
    if (!line || line[0] === '#') continue
    const p = line.trim().split(/\s+/)
    if (p.length >= 4) rows.push([+p[0], p[1] * METRE, p[2] * METRE, p[3] * METRE])
  }
  return rows
}

/** How a garment hangs on the base mesh: per vertex three base vertices, their weights and an offset measured in units the body itself sets. */
export function readBinding(path) {
  const text = readFileSync(path, 'utf8')
  const out = { scale: {}, refs: [], hides: new Set(), obj: '', licence: (/^#.*licen[cs]e:?\s+(.*)$/im.exec(text) ?? [])[1] ?? '' }
  let mode = ''
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line[0] === '#') continue
    const p = line.split(/\s+/)
    if (p[0] === 'obj_file') out.obj = p.slice(1).join(' ')
    else if (/^[xyz]_scale$/.test(p[0])) out.scale[p[0][0]] = [+p[1], +p[2], +p[3]]
    else if (p[0] === 'verts') mode = 'verts'
    else if (p[0] === 'delete_verts') mode = 'hides'
    else if (mode === 'verts' && /^-?\d/.test(p[0])) {
      if (p.length === 1) out.refs.push({ at: [+p[0], +p[0], +p[0]], w: [1, 0, 0], off: [0, 0, 0] })
      else out.refs.push({ at: [+p[0], +p[1], +p[2]], w: [+p[3], +p[4], +p[5]], off: [+p[6] || 0, +p[7] || 0, +p[8] || 0] })
    } else if (mode === 'hides' && /^\d/.test(p[0])) {
      for (let i = 0; i < p.length; i++) {
        if (p[i + 1] === '-') { for (let k = +p[i]; k <= +p[i + 2]; k++) out.hides.add(k); i += 2 } else out.hides.add(+p[i])
      }
    }
  }
  return out
}

/** Finds an asset by folder name in any pack and refuses it unless its pack, and its own header when it has one, say CC0. */
export function findAsset(packs, kind, name) {
  for (const pack of readdirSync(packs)) {
    const dir = join(packs, pack, kind, name)
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue
    const list = join(packs, pack, 'packs', `${pack}.json`)
    const entry = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8'))[name] : null
    if (entry && !/^cc-?0$/i.test(entry.license ?? 'CC0')) throw new Error(`${name} is ${entry.license}, not CC0`)
    const clo = readdirSync(dir).find((f) => f.endsWith('.mhclo'))
    if (clo) {
      const { licence } = readBinding(join(dir, clo))
      if (licence && !/cc-?0/i.test(licence)) throw new Error(`${name} names another licence: ${licence}`)
    }
    return dir
  }
  throw new Error(`no asset ${kind}/${name}`)
}

/** Vertices joined by faces, biggest first. */
export function pieces(obj) {
  const root = obj.v.map((_, i) => i)
  const find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i }
  for (const f of obj.faces) for (const c of f.corners) root[find(c[0])] = find(f.corners[0][0])
  const out = new Map()
  obj.faces.forEach((f, i) => { const r = find(f.corners[0][0]); if (!out.has(r)) out.set(r, []); out.get(r).push(i) })
  return [...out.values()].sort((a, b) => b.length - a.length)
}
