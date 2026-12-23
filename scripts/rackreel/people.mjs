/**
 * Builds Rack & Reel's people from MakeHuman's CC0 body, shape targets, skins, clothes and hair (makehumancommunity.org):
 *
 *   node scripts/rackreel/people.mjs <mpfb data dir> <packs dir> [body|pieces|names,of,pieces]
 *
 * `people/body.bin`      both bodies, every shape target the sliders use, the skeleton (joints measured from the mesh, so they follow any
 *                        shape) and which joints each vertex follows.
 * `people/<piece>.bin`   one garment, hairstyle, pair of eyes and so on: triangles, texture coordinates and, for every vertex, the three
 *                        body vertices it hangs on. The page refits each piece to the finished body.
 *
 * All files are gzipped; `modules-src/rackreel/people/PeopleData.ts` reads them. Textures come from `people-textures.mjs`.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { METRE, findAsset, pieces, readBinding, readObj, readTarget } from './makehuman.mjs'
import { PIECES } from './people-pieces.mjs'

const [data, packs, only = ''] = process.argv.slice(2)
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'modules', 'rackreel', 'people')
mkdirSync(OUT, { recursive: true })
const base = readObj(join(data, '3dobjs', 'base.obj'))
const COUNT = base.v.length
const target = (name) => readTarget(join(data, 'targets', `${name}.target.gz`))

/** The module's frame: metres, y up, facing +z, the person's right at +x (left-handed), feet left where the shape puts them. */
const FLIP = -1

function dense(rows, out = new Float64Array(COUNT * 3), k = 1) {
  for (const [i, x, y, z] of rows) { out[i * 3] += FLIP * x * k; out[i * 3 + 1] += y * k; out[i * 3 + 2] += z * k }
  return out
}
const minus = (a, b) => a.map((v, i) => v - b[i])
const plus = (...all) => all.reduce((a, b) => a.map((v, i) => v + b[i]))

const BODY = { m: 'male', f: 'female' }
const macro = (sex, age, muscle, weight) => dense(target(`macrodetails/universal-${sex}-${age}-${muscle}muscle-${weight}weight`))
const race = (sex, kind, age) => dense(target(`macrodetails/${kind}-${sex}-${age}`))

function bases() {
  const plain = new Float64Array(COUNT * 3)
  base.v.forEach(([x, y, z], i) => { plain[i * 3] = FLIP * x * METRE; plain[i * 3 + 1] = y * METRE; plain[i * 3 + 2] = z * METRE })
  const out = {}
  for (const [key, sex] of Object.entries(BODY)) {
    const ideal = dense(target(`macrodetails/proportions/${sex}-young-averagemuscle-averageweight-idealproportions`), undefined, 0.45)
    out[key] = plus(plain, race(sex, 'caucasian', 'young'), macro(sex, 'young', 'average', 'average'), ideal)
  }
  return out
}

/** Shape targets the page can add, by name. `m:` and `f:` belong to one body, the rest fit both. */
function shapes() {
  const out = {}
  for (const [key, sex] of Object.entries(BODY)) {
    const young = race(sex, 'caucasian', 'young'), even = macro(sex, 'young', 'average', 'average')
    out[`${key}:old`] = plus(minus(race(sex, 'caucasian', 'old'), young), minus(macro(sex, 'old', 'average', 'average'), even))
    for (const kind of ['african', 'asian']) out[`${key}:${kind}`] = minus(race(sex, kind, 'young'), young)
    for (const [name, muscle, weight] of [['heavy', 'average', 'max'], ['thin', 'average', 'min'], ['strong', 'max', 'average'], ['slight', 'min', 'average']]) out[`${key}:${name}`] = minus(macro(sex, 'young', muscle, weight), even)
    for (const [name, end] of [['tall', 'max'], ['short', 'min']]) out[`${key}:${name}`] = dense(target(`macrodetails/height/${sex}-young-averagemuscle-averageweight-${end}height`))
  }
  const both = (name, ...files) => { out[name] = files.map((f) => dense(target(f))).reduce((a, b) => plus(a, b)) }
  const sides = (name, file) => both(name, file.replace('/', '/l-'), file.replace('/', '/r-'))
  const pair = (name, file, up = 'incr', down = 'decr') => { both(`${name}+`, `${file}-${up}`); both(`${name}-`, `${file}-${down}`) }
  const pairs = (name, file, up = 'incr', down = 'decr') => { sides(`${name}+`, `${file}-${up}`); sides(`${name}-`, `${file}-${down}`) }
  for (const s of ['oval', 'round', 'rectangular', 'square', 'triangular', 'invertedtriangular', 'diamond']) both(`head-${s}`, `head/head-${s}`)
  pair('head-width', 'head/head-scale-horiz'); pair('head-length', 'head/head-scale-vert'); pair('head-fat', 'head/head-fat')
  pair('jaw', 'chin/chin-bones'); pair('jaw-width', 'chin/chin-width'); pair('chin', 'chin/chin-height'); pair('chin-out', 'chin/chin-prominent'); pair('chin-cleft', 'chin/chin-cleft'); pair('underbite', 'chin/chin-prognathism'); pair('double-chin', 'neck/neck-double')
  pair('nose-size', 'nose/nose-volume'); pair('nose-width', 'nose/nose-scale-horiz'); pair('nose-length', 'nose/nose-scale-vert'); pair('nose-out', 'nose/nose-scale-depth'); pair('nose-hump', 'nose/nose-hump'); pair('nose-tip', 'nose/nose-point', 'up', 'down'); pair('nose-bridge', 'nose/nose-width1'); pair('nostrils', 'nose/nose-flaring'); pair('nose-curve', 'nose/nose-curve', 'convex', 'concave')
  pair('brow', 'forehead/forehead-nubian'); pair('forehead', 'forehead/forehead-scale-vert'); pair('temples', 'forehead/forehead-temple'); pair('brow-height', 'eyebrows/eyebrows-trans', 'up', 'down'); pair('brow-angle', 'eyebrows/eyebrows-angle', 'up', 'down'); pair('brow-ridge', 'eyebrows/eyebrows-trans', 'forward', 'backward')
  pairs('eye-size', 'eyes/eye-scale'); pairs('eye-open', 'eyes/eye-height2'); pairs('eye-space', 'eyes/eye-trans', 'out', 'in'); pairs('eye-tilt', 'eyes/eye-corner1', 'up', 'down'); pairs('eye-fold', 'eyes/eye-eyefold', 'down', 'up'); pairs('eye-bags', 'eyes/eye-bag'); pairs('eye-deep', 'eyes/eye-push2', 'in', 'out'); pairs('epicanthus', 'eyes/eye-epicanthus', 'in', 'out')
  pairs('cheekbones', 'cheek/cheek-bones'); pairs('cheeks', 'cheek/cheek-volume'); pairs('cheek-hollow', 'cheek/cheek-inner')
  pair('mouth-width', 'mouth/mouth-scale-horiz'); pair('upper-lip', 'mouth/mouth-upperlip-volume'); pair('lower-lip', 'mouth/mouth-lowerlip-volume'); pair('mouth-corners', 'mouth/mouth-angles', 'up', 'down'); pair('cupids-bow', 'mouth/mouth-cupidsbow'); pair('laugh-lines', 'mouth/mouth-laugh-lines', 'in', 'out')
  pairs('ears', 'ears/ear-scale'); pairs('ears-out', 'ears/ear-wing'); pairs('lobes', 'ears/ear-lobe')
  pair('neck', 'neck/measure-neck-circ'); pair('neck-length', 'neck/neck-scale-vert')
  pair('shoulders', 'torso/measure-shoulder-dist'); pair('v-shape', 'torso/torso-vshape'); pair('chest', 'torso/torso-scale-depth'); pair('waist', 'torso/measure-waist-circ'); pair('hips', 'torso/measure-hips-circ'); pair('belly', 'stomach/stomach-pregnant'); pair('torso-length', 'torso/torso-scale-vert')
  pair('leg-length', 'legs/upperlegs-height'); pair('shin-length', 'legs/lowerlegs-height')
  pairs('arms', 'arms/upperarm-muscle'); pairs('forearms', 'arms/lowerarm-muscle'); pairs('legs', 'legs/upperleg-muscle'); pairs('hands', 'hands/hand-scale')
  both('smile', 'mouth/mouth-angles-up', 'mouth/mouth-scale-horiz-incr')
  return out
}

/** Joints: name, parent, the body vertices whose middle is the pivot, and how the reference pose turns it (see `Skeletons.ts`). */
const cubes = {}
for (const f of base.faces) if (f.group.startsWith('joint-')) for (const [i] of f.corners) (cubes[f.group.slice(6)] ??= new Set()).add(i)
const cube = (...names) => names.flatMap((n) => { if (!cubes[n]) throw new Error(`no joint cube ${n}`); return [...cubes[n]] })
const JOINTS = [
  ['hips', null, cube('spine-4')], ['torso', 'hips', cube('spine-3', 'spine-2')], ['spine1', 'torso', cube('spine-2', 'spine-1')], ['spine2', 'spine1', cube('spine-1', 'spine-1', 'neck')], ['neck', 'spine2', cube('neck')], ['head', 'neck', cube('head')],
]
const SIDES = [['R', 'l'], ['L', 'r']]
for (const [S, s] of SIDES) JOINTS.push([`shoulder${S}`, 'spine2', cube(`${s}-clavicle`)], [`upperArm${S}`, `shoulder${S}`, cube(`${s}-shoulder`)], [`foreArm${S}`, `upperArm${S}`, cube(`${s}-elbow`)], [`hand${S}`, `foreArm${S}`, cube(`${s}-hand`)])
for (const [S, s] of SIDES) JOINTS.push([`thigh${S}`, 'hips', cube(`${s}-upper-leg`)], [`shin${S}`, `thigh${S}`, cube(`${s}-knee`)], [`foot${S}`, `shin${S}`, cube(`${s}-ankle`)], [`toe${S}`, `foot${S}`, cube(`${s}-toe-2-1`, `${s}-toe-3-1`)])
JOINTS.push(['jaw', 'head', cube('mouth')])
for (const [S, s] of SIDES) JOINTS.push([`eye${S}`, 'head', cube(`${s}-eye`)], [`lidUp${S}`, 'head', cube(`${s}-eye`)], [`lidLow${S}`, 'head', cube(`${s}-eye`)])
for (const [S, s] of SIDES) for (let f = 1; f <= 5; f++) for (let k = 1; k <= 3; k++) JOINTS.push([`finger${f}${k}${S}`, k === 1 ? `hand${S}` : `finger${f}${k - 1}${S}`, cube(`${s}-finger-${f}-${k}`)])
const jointAt = new Map(JOINTS.map(([name], i) => [name, i]))

/** MakeHuman's 163 bones folded into ours: each bone's weight goes to one or two joints. */
function follows(bone) {
  const [stem, side] = bone.split('.')
  const S = side === 'L' ? 'R' : 'L'
  if (/^(root|pelvis|spine05)/.test(stem)) return [['hips', 1]]
  if (stem === 'spine04') return [['hips', 0.5], ['torso', 0.5]]
  if (stem === 'spine03') return [['torso', 1]]
  if (stem === 'spine02') return [['torso', 0.25], ['spine1', 0.75]]
  if (stem === 'spine01') return [['spine1', 0.25], ['spine2', 0.75]]
  if (stem === 'breast') return [['spine1', 0.5], ['spine2', 0.5]]
  if (/^neck0[12]/.test(stem)) return [['neck', 1]]
  if (stem === 'neck03') return [['neck', 0.5], ['head', 0.5]]
  if (/^(jaw|tongue|special04|oris06|oris07)/.test(stem)) return [['jaw', 1]]
  if (/^oris0[12]$/.test(stem)) return [['jaw', 1]]
  if (stem === 'eye') return [[`eye${S}`, 1]]
  if (stem === 'orbicularis03') return [[`lidUp${S}`, 1]]
  if (stem === 'orbicularis04') return [[`lidLow${S}`, 1]]
  if (stem === 'clavicle') return [[`shoulder${S}`, 1]]
  if (stem === 'shoulder01') return [[`shoulder${S}`, 0.7], [`upperArm${S}`, 0.3]]
  if (stem.startsWith('upperarm')) return [[`upperArm${S}`, 1]]
  if (stem === 'lowerarm01') return [[`foreArm${S}`, 1]]
  if (stem === 'lowerarm02') return [[`foreArm${S}`, 0.8], [`hand${S}`, 0.2]]
  if (/^(wrist|metacarpal)/.test(stem)) return [[`hand${S}`, 1]]
  const finger = /^finger(\d)-(\d)$/.exec(stem)
  if (finger) return [[`finger${finger[1]}${finger[2]}${S}`, 1]]
  if (stem.startsWith('upperleg')) return [[`thigh${S}`, 1]]
  if (stem.startsWith('lowerleg')) return [[`shin${S}`, 1]]
  if (stem === 'foot') return [[`foot${S}`, 1]]
  if (stem.startsWith('toe')) return [[`toe${S}`, 1]]
  return [['head', 1]]
}

const influence = Array.from({ length: COUNT }, () => new Map())
{
  const { weights } = JSON.parse(readFileSync(join(data, 'rigs', 'standard', 'weights.default.json'), 'utf8'))
  for (const [bone, rows] of Object.entries(weights)) for (const [joint, share] of follows(bone)) for (const [i, w] of rows) if (w > 0) influence[i].set(jointAt.get(joint), (influence[i].get(jointAt.get(joint)) ?? 0) + w * share)
  const head = jointAt.get('head')
  for (const m of influence) if (!m.size) m.set(head, 1)
}

/** Four joints and four weights that add up to 255. */
function packSkin(mix) {
  const top = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4)
  const total = top.reduce((s, [, w]) => s + w, 0) || 1
  const out = [0, 0, 0, 0, 0, 0, 0, 0]
  let left = 255
  top.forEach(([j, w], k) => { out[k] = j; out[4 + k] = k === top.length - 1 ? left : Math.min(left, Math.round((w / total) * 255)); left -= out[4 + k] })
  return out
}

class File {
  constructor(head) { this.head = { ...head, blobs: {} }; this.blobs = []; this.size = 0 }
  add(name, array, extra = {}) {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    this.head.blobs[name] = { at: this.size, count: array.length, type: array.constructor.name, ...extra }
    const pad = (4 - (bytes.length % 4)) % 4
    this.blobs.push(bytes, Buffer.alloc(pad))
    this.size += bytes.length + pad
  }
  save(name) {
    let json = Buffer.from(JSON.stringify(this.head))
    json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)])
    const start = Buffer.alloc(8)
    start.write('RRP1', 0, 'latin1')
    start.writeUInt32LE(json.length, 4)
    const packed = gzipSync(Buffer.concat([start, json, ...this.blobs]), { level: 9 })
    writeFileSync(join(OUT, `${name}.bin`), packed)
    console.log(name.padEnd(18), `${Math.round(packed.length / 1024)} KB`)
  }
}

const shaped = bases()

/** Triangles of some faces with a vertex for each (point, uv) pair. Turned round because the frame is mirrored. */
function mesh(faces, vt) {
  const seen = new Map(), at = [], uv = [], tris = []
  const id = ([v, t]) => { const key = `${v}/${t}`; let i = seen.get(key); if (i === undefined) { seen.set(key, (i = at.length)); at.push(v); uv.push(t < 0 ? 0 : vt[t][0], t < 0 ? 0 : 1 - vt[t][1]) } return i }
  for (const f of faces) { const c = f.corners.map(id); for (let k = 1; k < c.length - 1; k++) tris.push(c[0], c[k + 1], c[k]) }
  return { at, uv, tris }
}

/** Where the body is never bare in the module: the trunk below the collarbones and the hips to mid thigh. Not drawn, and not in the skins. */
export function bare(i) {
  const y = base.v[i][1], x = Math.abs(base.v[i][0]), z = base.v[i][2]
  const arm = influence[i].size && [...influence[i]].reduce((s, [j, w]) => s + (/^(upperArm|foreArm|hand|finger)/.test(JOINTS[j][0]) ? w : 0), 0) > 0.5
  if (arm) return true
  if (y > (z > 0 ? 4.55 : 3.9)) return true
  return y < -0.95 && x > 0.1
}

function body() {
  const file = new File({ vertices: COUNT, joints: JOINTS.map(([name, parent]) => ({ name, parent: parent ? jointAt.get(parent) : -1 })), shapes: {} })
  for (const key of Object.keys(BODY)) file.add(`base:${key}`, Float32Array.from(shaped[key]))
  file.add('joints', Uint16Array.from(JOINTS.flatMap(([, , at]) => [at.length, ...at])))
  file.add('skin', Uint8Array.from(influence.flatMap(packSkin)))
  const faces = base.faces.filter((f) => f.group === 'body' && f.corners.every(([i]) => bare(i)))
  const m = mesh(faces, base.vt)
  file.add('at', Uint16Array.from(m.at)); file.add('uv', Float32Array.from(m.uv)); file.add('tris', Uint16Array.from(m.tris))
  const drawn = new Set(base.faces.filter((f) => f.group === 'body').flatMap((f) => f.corners.map((c) => c[0])))
  for (const [name, delta] of Object.entries(shapes())) {
    const index = []
    let most = 0
    for (let i = 0; i < COUNT; i++) { const l = Math.max(Math.abs(delta[i * 3]), Math.abs(delta[i * 3 + 1]), Math.abs(delta[i * 3 + 2])); if (l > 2e-5) { index.push(i); most = Math.max(most, l) } }
    const move = Int16Array.from(index.flatMap((i) => [0, 1, 2].map((k) => Math.round((delta[i * 3 + k] / most) * 32767))))
    file.head.shapes[name] = most / 32767
    file.add(`${name}#i`, Uint16Array.from(index)); file.add(`${name}#d`, move)
  }
  console.log('body triangles', m.tris.length / 3, 'vertices', m.at.length, 'of', drawn.size, 'shapes', Object.keys(file.head.shapes).length)
  file.save('body')
}

/** The garment's points on a body, as the page works them out. */
export function hang(refs, scale, p) {
  const k = ['x', 'y', 'z'].map((axis, a) => { const s = scale[axis]; return s ? Math.abs(p[s[0] * 3 + a] - p[s[1] * 3 + a]) / s[2] : METRE })
  return refs.map(({ at, w, off }) => [0, 1, 2].map((a) => at.reduce((s, i, n) => s + p[i * 3 + a] * w[n], 0) + off[a] * k[a] * (a === 0 ? FLIP : 1)))
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

const bodyFaces = base.faces.filter((f) => f.group === 'body' || f.group === 'helper-tights')
const nearby = new Map()
for (const f of bodyFaces) for (const [i] of f.corners) for (const [j] of f.corners) if (i !== j) (nearby.get(i) ?? nearby.set(i, new Set()).get(i)).add(j)

/** Body vertices this piece hides: a ray out along the skin meets it. The rim is left alone, so nothing shows through at a cuff or a hem. */
function covered(points, tris, sex, reach, rim) {
  const p = shaped[sex], normals = new Float64Array(COUNT * 3)
  const at = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
  for (const f of bodyFaces) { const c = f.corners.map((x) => at(x[0])); const n = cross(sub(c[2], c[0]), sub(c[1], c[0])); for (const [i] of f.corners) for (let k = 0; k < 3; k++) normals[i * 3 + k] += n[k] }
  const cell = 0.03, grid = new Map()
  const key = (y, z) => Math.floor(y / cell) * 1000 + Math.floor(z / cell)
  for (let t = 0; t < tris.length; t += 3) {
    const c = [points[tris[t]], points[tris[t + 1]], points[tris[t + 2]]]
    for (let y = Math.floor(Math.min(...c.map((q) => q[1])) / cell); y <= Math.max(...c.map((q) => q[1])) / cell; y++) for (let z = Math.floor(Math.min(...c.map((q) => q[2])) / cell); z <= Math.max(...c.map((q) => q[2])) / cell; z++) { const k = y * 1000 + z; (grid.get(k) ?? grid.set(k, []).get(k)).push(c) }
  }
  const hit = new Set()
  for (const i of nearby.keys()) {
    const n = [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]], l = Math.hypot(...n) || 1
    const d = n.map((v) => v / l), o = at(i).map((v, k) => v - d[k] * 0.012)
    const cells = new Set()
    for (let s = 0; s <= reach + 0.012; s += cell / 3) cells.add(key(o[1] + d[1] * s, o[2] + d[2] * s))
    search: for (const k of cells) for (const [a, b, c] of grid.get(k) ?? []) {
      const e1 = sub(b, a), e2 = sub(c, a), q = cross(d, e2), det = dot(e1, q)
      if (Math.abs(det) < 1e-12) continue
      const t0 = sub(o, a), u = dot(t0, q) / det
      if (u < -1e-3 || u > 1.001) continue
      const r = cross(t0, e1), v = dot(d, r) / det
      if (v < -1e-3 || u + v > 1.001) continue
      const s = dot(e2, r) / det
      if (s > 0 && s < reach + 0.012) { hit.add(i); break search }
    }
  }
  for (let ring = 0; ring < rim; ring++) for (const i of [...hit].filter((i) => [...nearby.get(i)].some((j) => !hit.has(j)))) hit.delete(i)
  return hit
}

/** Averages a value over neighbouring points `passes` times, so a cut along it runs in a clean line. */
function even(m, side, passes) {
  const around = new Map()
  for (let t = 0; t < m.tris.length; t += 3) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (a !== b) { const i = m.at[m.tris[t + a]]; (around.get(i) ?? around.set(i, new Set()).get(i)).add(m.at[m.tris[t + b]]) }
  let value = new Map(m.at.map((v, id) => [v, side[id]]))
  for (let n = 0; n < passes; n++) value = new Map([...value].map(([v, own]) => { const all = [...(around.get(v) ?? [])]; return [v, all.length ? own * 0.4 + 0.6 * all.reduce((s, i) => s + value.get(i), 0) / all.length : own] }))
  return m.at.map((v) => value.get(v))
}

/** Cuts triangles where `side` changes sign, keeping the positive part; new vertices lie part way along an edge of the piece. */
function trim(m, side) {
  const cuts = [], seen = new Map(), tris = []
  const between = (a, b) => {
    const key = a < b ? `${a}/${b}` : `${b}/${a}`
    if (!seen.has(key)) { const t = side[a] / (side[a] - side[b]); seen.set(key, m.at.length); side.push(0); m.at.push(-1 - cuts.length); cuts.push([a, b, t]); m.uv.push(m.uv[a * 2] + (m.uv[b * 2] - m.uv[a * 2]) * t, m.uv[a * 2 + 1] + (m.uv[b * 2 + 1] - m.uv[a * 2 + 1]) * t) }
    return seen.get(key)
  }
  for (let t = 0; t < m.tris.length; t += 3) {
    const poly = []
    for (let k = 0; k < 3; k++) { const a = m.tris[t + k], b = m.tris[t + ((k + 1) % 3)]; if (side[a] >= 0) poly.push(a); if ((side[a] > 0 && side[b] < 0) || (side[a] < 0 && side[b] > 0)) poly.push(between(a, b)) }
    for (let k = 1; k < poly.length - 1; k++) tris.push(poly[0], poly[k], poly[k + 1])
  }
  return { ...m, tris, cuts: [...(m.cuts ?? []), ...cuts] }
}

function piece(name, spec) {
  const dir = findAsset(packs, spec.kind ?? 'clothes', spec.from)
  const clo = readBinding(join(dir, readdirSync(dir).find((f) => f.endsWith('.mhclo'))))
  const obj = readObj(join(dir, clo.obj))
  let refs = clo.refs
  const sets = pieces(obj)
  const extent = (set) => { const ys = set.flatMap((i) => obj.faces[i].corners.map((c) => obj.v[c[0]][1])); return [Math.min(...ys), Math.max(...ys)] }
  const kept = sets.filter((set, i) => !spec.keep || spec.keep({ faces: set.length, rank: i, low: extent(set)[0], high: extent(set)[1] }))
  let m = mesh(kept.flat().map((i) => obj.faces[i]), obj.vt)
  const sex = spec.sex ?? 'm'
  let points = hang(refs, clo.scale, shaped[sex])
  if (spec.cut) {
    const where = (id) => {
      const mix = new Map()
      const { at, w } = refs[m.at[id]]
      at.forEach((i, n) => { for (const [j, v] of influence[i]) mix.set(JOINTS[j][0], (mix.get(JOINTS[j][0]) ?? 0) + v * w[n]) })
      return { p: points[m.at[id]], joint: (re) => [...mix].reduce((s, [j, v]) => s + (re.test(j) ? v : 0), 0) }
    }
    const joints = Object.fromEntries(JOINTS.map(([n, , at]) => [n, [0, 1, 2].map((k) => at.reduce((s, i) => s + shaped[sex][i * 3 + k], 0) / at.length)]))
    m = trim(m, even(m, m.at.map((_, id) => spec.cut(where(id), joints)), spec.even ?? 0))
  }
  // Only what is still drawn.
  const used = [...new Set(m.tris)]
  const cutsUsed = (m.cuts ?? [])
  const need = new Set(used)
  for (let i = m.at.length - 1; i >= 0; i--) if (need.has(i) && m.at[i] < 0) { const [a, b] = cutsUsed[-1 - m.at[i]]; need.add(a); need.add(b) }
  const order = [...need].sort((a, b) => (m.at[a] < 0) - (m.at[b] < 0) || a - b), slot = new Map(order.map((id, i) => [id, i]))
  const whole = order.filter((id) => m.at[id] >= 0)
  const source = [...new Set(whole.map((id) => m.at[id]))], place = new Map(source.map((id, i) => [id, i]))
  const all = order.map((id) => { if (m.at[id] >= 0) return points[m.at[id]]; const [a, b, t] = cutsUsed[-1 - m.at[id]]; const pa = m.at[a] >= 0 ? points[m.at[a]] : null, pb = m.at[b] >= 0 ? points[m.at[b]] : null; return pa && pb ? pa.map((v, k) => v + (pb[k] - v) * t) : [0, 0, 0] })
  const tris = m.tris.map((i) => slot.get(i))
  let area = 0, uvArea = 0
  const uv = order.flatMap((id) => [m.uv[id * 2], m.uv[id * 2 + 1]])
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]]
    area += Math.hypot(...cross(sub(all[b], all[a]), sub(all[c], all[a])))
    uvArea += Math.abs((uv[b * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[c * 2] - uv[a * 2]) * (uv[b * 2 + 1] - uv[a * 2 + 1]))
  }
  const hides = spec.hides ? covered(all, tris, sex, spec.hides, spec.rim ?? 2) : new Set()
  const file = new File({ span: Math.sqrt(area / uvArea), scale: clo.scale, sources: source.length, cuts: order.length - whole.length })
  file.add('refs', Uint16Array.from(source.flatMap((i) => refs[i].at)))
  file.add('hang', Float32Array.from(source.flatMap((i) => [...refs[i].w, refs[i].off[0] * FLIP, refs[i].off[1], refs[i].off[2]])))
  file.add('at', Uint16Array.from(whole.map((id) => place.get(m.at[id]))))
  file.add('cutAt', Uint16Array.from(order.slice(whole.length).flatMap((id) => { const [a, b] = cutsUsed[-1 - m.at[id]]; return [slot.get(a), slot.get(b)] })))
  file.add('cutBy', Float32Array.from(order.slice(whole.length).map((id) => cutsUsed[-1 - m.at[id]][2])))
  file.add('uv', Float32Array.from(uv)); file.add('tris', Uint16Array.from(tris))
  const skin = source.map((i) => { const mix = new Map(); refs[i].at.forEach((b, n) => { for (const [j, v] of influence[b]) mix.set(j, Math.max(0, (mix.get(j) ?? 0) + v * refs[i].w[n])) }); if (spec.stiff) return packSkin(new Map([[jointAt.get(spec.stiff), 1]])); return packSkin(mix) })
  file.add('skin', Uint8Array.from(skin.flat()))
  const bits = new Uint8Array(Math.ceil(COUNT / 8))
  for (const i of hides) bits[i >> 3] |= 1 << (i & 7)
  if (hides.size) file.add('hides', bits)
  process.stdout.write(`${String(tris.length / 3).padStart(6)} triangles, ${String(order.length).padStart(5)} vertices, hides ${String(hides.size).padStart(5)}, ${file.head.span.toFixed(2)} m across  `)
  file.save(name)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = !only || only === 'pieces' ? Object.keys(PIECES) : only.split(',').filter((n) => n !== 'body')
  if (!only || only.split(',').includes('body')) body()
  for (const name of names) { try { piece(name, PIECES[name]) } catch (error) { console.log(name, 'FAILED', error.stack.split('\n').slice(0, 3).join(' ')); process.exitCode = 1 } }
}
