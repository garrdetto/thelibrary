/**
 * Reads the people files `scripts/rackreel/people.mjs` writes: gzipped, a JSON header, then plain arrays. `body` holds both bodies, their
 * shape targets and the skeleton; every other file is one piece (a garment, a hairstyle, the eyes) hung on the body's vertices.
 */
export const PEOPLE_BASE = '/modules/rackreel/people/'

type Numbers = Float32Array | Uint16Array | Int16Array | Uint8Array
interface Blob { at: number; count: number; type: 'Float32Array' | 'Uint16Array' | 'Int16Array' | 'Uint8Array' }
const KINDS = { Float32Array, Uint16Array, Int16Array, Uint8Array }

export type Sex = 'm' | 'f'

export interface BodyData {
  vertices: number
  joints: { name: string; parent: number; around: Uint16Array }[]
  bases: Record<Sex, Float32Array>
  /** Metres per step, the vertices a shape moves and how far. */
  shapes: Map<string, { step: number; index: Uint16Array; move: Int16Array }>
  /** Four joints then four weights (of 255) per vertex. */
  skin: Uint8Array
  /** The drawn skin: a body vertex per drawn vertex, its texture coordinates, and triangles. */
  at: Uint16Array
  uv: Float32Array
  tris: Uint16Array
}

export interface PieceData {
  name: string
  /** Metres the whole texture square covers. */
  span: number
  /** Per axis: two body vertices and their distance on the average body, which stretch the piece's standing-off with the body. */
  scale: Record<'x' | 'y' | 'z', [number, number, number] | null>
  /** Points of the source mesh: three body vertices each, then three weights and an offset. */
  refs: Uint16Array
  hang: Float32Array
  skin: Uint8Array
  /** Drawn vertices: first a source point each, then vertices part way along an edge where the piece was cut. */
  at: Uint16Array
  cutAt: Uint16Array
  cutBy: Float32Array
  uv: Float32Array
  tris: Uint16Array
  /** One bit per body vertex this piece covers. */
  hides: Uint8Array | null
}

/** The header and arrays of an unzipped file. */
export function readPack(buffer: ArrayBuffer): { head: Record<string, unknown>; blob: (name: string) => Numbers | null } {
  const view = new DataView(buffer)
  if (view.getUint32(0, false) !== 0x52525031) throw new Error('Not a people file')
  const length = view.getUint32(4, true)
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as Record<string, unknown>
  const blobs = head.blobs as Record<string, Blob>
  const start = 8 + length
  return { head, blob: (name) => { const b = blobs[name]; return b ? new KINDS[b.type](buffer, start + b.at, b.count) : null } }
}

export function readBody(buffer: ArrayBuffer): BodyData {
  const { head, blob } = readPack(buffer)
  const around = blob('joints') as Uint16Array
  let at = 0
  const joints = (head.joints as { name: string; parent: number }[]).map((j) => {
    const own = around.subarray(at + 1, at + 1 + around[at])
    at += 1 + around[at]
    return { ...j, around: own }
  })
  const shapes = new Map(Object.entries(head.shapes as Record<string, number>).map(([name, step]) => [name, { step, index: blob(`${name}#i`) as Uint16Array, move: blob(`${name}#d`) as Int16Array }]))
  return { vertices: head.vertices as number, joints, bases: { m: blob('base:m') as Float32Array, f: blob('base:f') as Float32Array }, shapes, skin: blob('skin') as Uint8Array, at: blob('at') as Uint16Array, uv: blob('uv') as Float32Array, tris: blob('tris') as Uint16Array }
}

export function readPiece(name: string, buffer: ArrayBuffer): PieceData {
  const { head, blob } = readPack(buffer)
  return {
    name, span: head.span as number, scale: head.scale as PieceData['scale'], refs: blob('refs') as Uint16Array, hang: blob('hang') as Float32Array, skin: blob('skin') as Uint8Array,
    at: blob('at') as Uint16Array, cutAt: blob('cutAt') as Uint16Array, cutBy: blob('cutBy') as Float32Array, uv: blob('uv') as Float32Array, tris: blob('tris') as Uint16Array, hides: blob('hides') as Uint8Array | null,
  }
}

async function unzipped(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`${PEOPLE_BASE}${name}.bin`)
  if (!response.ok || !response.body) throw new Error(`Missing ${name}: ${response.status}`)
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

/** Every piece is read once and kept: people share them. */
export class PeopleLibrary {
  private readonly pieces = new Map<string, Promise<PieceData>>()

  private constructor(readonly body: BodyData) {}

  static async open(): Promise<PeopleLibrary> {
    return new PeopleLibrary(readBody(await unzipped('body')))
  }

  piece(name: string): Promise<PieceData> {
    let found = this.pieces.get(name)
    if (!found) {
      found = unzipped(name).then((buffer) => readPiece(name, buffer))
      found.catch(() => this.pieces.delete(name))
      this.pieces.set(name, found)
    }
    return found
  }
}
