import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { readBody, readPiece } from '../people/PeopleData'
import { bakeBody, fitPiece, frameBody, isHidden, measureJoints } from '../people/Shape'
import { BODIES, CUTS, DEFAULT_PERSON, PERSON_SLIDERS, TONES, normalizePerson, packPerson, personFrom, samePerson, shapeWeights, skinOf, sliderOf, unpackPerson } from '../shared/PersonLook'
import type { PersonLook } from '../shared/PersonLook'
import { rotate } from '../systems/ArmReach'

const DIR = join(process.cwd(), 'public/modules/rackreel/people')
const open = (name: string): ArrayBuffer => {
  const b = gunzipSync(readFileSync(join(DIR, `${name}.bin`)))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}
const body = readBody(open('body'))

test('a look survives the wire, and nonsense becomes the default', () => {
  const look: PersonLook = { ...DEFAULT_PERSON, body: 'f', tone: 'dark', cut: 'braid-1', brows: '12', age: 0.7, jaw: -1, smile: 1 }
  const packed = packPerson(look)
  assert.match(packed, /^[a-z0-9]+$/)
  assert.ok(samePerson(unpackPerson(packed), look))
  assert.ok(samePerson(normalizePerson({ body: 'x', jaw: 'wide', age: Number.NaN }), DEFAULT_PERSON))
  assert.ok(samePerson(unpackPerson(''), DEFAULT_PERSON))
})

test('every slider and tone names shapes and skins that were built', () => {
  const files = new Set(readdirSync(DIR))
  for (const key of PERSON_SLIDERS) for (const [shape] of [...sliderOf(key).less, ...sliderOf(key).more]) assert.ok(body.shapes.has(shape) || (body.shapes.has(`m:${shape}`) && body.shapes.has(`f:${shape}`)), `${key}: ${shape}`)
  for (const { id: sex } of BODIES) for (const { id: tone } of TONES) for (const age of [0, 0.5, 1]) assert.ok(files.has(`skin-${skinOf({ ...DEFAULT_PERSON, body: sex, tone, age })}-2k.webp`), `${sex} ${tone} ${age}`)
  for (const { id } of CUTS) if (id !== 'buzz') assert.ok(files.has(`hair-${id}.bin`) && files.has(`strands-hair-${id}-1k.webp`), id)
})

test('an older painted look maps to a person without changing its sliders', () => {
  const p = personFrom({ face: 'elder', hair: 'silver', beard: 'silver', style: 'long', jaw: 0.5, chin: -0.3, nose: 0, brow: 0, cheeks: 0, height: 0.4, build: -0.6, shoulders: 0.9 })
  assert.deepEqual([p.hue, p.whiskers, p.cut, p.jaw, p.chin, p.height, p.weight, p.shoulders, p.age], ['grey', 'long', 'long-1', 0.5, -0.3, 0.4, -0.6, 0.9, 1])
})

for (const sex of ['m', 'f'] as const) for (const extreme of [0, 1, -1]) test(`body ${sex} at ${extreme}: believable size, joints in order, arms that hang`, () => {
  const look = { ...DEFAULT_PERSON, body: sex, ...Object.fromEntries(PERSON_SLIDERS.map((k) => [k, extreme])) } as PersonLook
  const at = bakeBody(body, sex, shapeWeights(look))
  let low = Infinity
  let high = -Infinity
  for (const i of body.at) { low = Math.min(low, at[i * 3 + 1]); high = Math.max(high, at[i * 3 + 1]) }
  assert.ok(high - low > 1.4 && high - low < 2.15, `${(high - low).toFixed(2)} m tall`)
  const joints = measureJoints(body, at)
  const index = (name: string) => body.joints.findIndex((j) => j.name === name)
  const y = (name: string) => joints[index(name)][1]
  assert.ok(y('head') > y('neck') && y('neck') > y('spine2') && y('spine2') > y('hips') && y('hips') > y('shinL') && y('shinL') > y('footL'))
  const frame = frameBody(body, joints)
  for (const side of ['L', 'R'] as const) {
    const out = side === 'L' ? 1 : -1
    const { elbow, palm } = frame.arms[side]
    assert.ok(elbow[1] < -0.2 && palm[1] < -0.25, `arm ${side} hangs: ${elbow} / ${palm}`)
    assert.equal(Math.sign(elbow[0]), out, 'the right hand is at +x')
    const axis = frame.curl[index(`finger31${side}`)]!
    const bent = rotate([axis[0] * 0.383, axis[1] * 0.383, axis[2] * 0.383, 0.924], frame.rest[index(`finger32${side}`)])
    assert.equal(Math.sign(bent[0]), -out, `finger ${side} curls toward the body: ${bent}`)
  }
})

test('garments stay near the skin they cover on every build', () => {
  for (const [name, sex] of [['jeans', 'm'], ['longsleeve', 'm'], ['tee-fitted', 'f'], ['jeans-fitted', 'f']] as const) {
    const piece = readPiece(name, open(name))
    for (const weight of [-1, 0, 1]) {
      const at = bakeBody(body, sex, shapeWeights({ ...DEFAULT_PERSON, body: sex, weight }))
      const fitted = fitPiece(piece, at)
      assert.equal(fitted.positions.length / 3, piece.uv.length / 2)
      assert.ok(fitted.positions.every(Number.isFinite))
      let far = 0
      for (let i = 0; i < piece.at.length; i++) {
        const r = piece.refs[piece.at[i] * 3] * 3
        far = Math.max(far, Math.hypot(fitted.positions[i * 3] - at[r], fitted.positions[i * 3 + 1] - at[r + 1], fitted.positions[i * 3 + 2] - at[r + 2]))
      }
      assert.ok(far < 0.2, `${name} hangs ${far.toFixed(2)} m off at weight ${weight}`)
    }
    assert.ok(piece.hides && [...body.at].some((i) => isHidden(piece.hides!, i)))
  }
})
