import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { packRows } from '../modules-src/homebuilder/client/capture/Capture'
import { finishes } from '../modules-src/homebuilder/client/editor/finishes'
import { CommandType, EventType, PROTOCOL_VERSION, drainEvents, readObjectRecord, writeObjectRecord } from '../modules-src/homebuilder/client/wasm/Protocol'
import { exportText } from '../modules-src/homebuilder/client/save/ProjectStore'
import {
  MAX_NAME_BYTES,
  MAX_OBJECTS,
  MAX_PROJECT_BYTES,
  PROJECT_ENVELOPE_BYTES,
  PROJECT_FILE_KIND,
  PROJECT_SCHEMA_VERSION,
  parseProjectFile,
  projectFile,
} from '../modules-src/homebuilder/shared/project'

const root = resolve(import.meta.dirname, '..')
const native = (path: string) => readFileSync(join(root, 'modules-src/homebuilder/native', path), 'utf8')

function cppEnum(source: string, name: string): Record<string, number> {
  const body = source.match(new RegExp(`enum class ${name} : \\w+ \\{([^}]*)\\}`))?.[1]
  assert.ok(body, `enum ${name} not found`)
  return Object.fromEntries([...body.matchAll(/(\w+) = (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}

test('command and event numbers match native/src/core/Protocol.h', () => {
  const header = native('src/core/Protocol.h')
  assert.deepEqual(cppEnum(header, 'CommandType'), { ...CommandType })
  assert.deepEqual(cppEnum(header, 'EventType'), { ...EventType })
  assert.equal(Number(header.match(/kProtocolVersion = (\d+)/)?.[1]), PROTOCOL_VERSION)
})

test('finish keys and order match the C++ finish table', () => {
  const source = native('src/doc/Document.cpp')
  const keys = [...source.matchAll(/\{"([a-z-]+)", "[^"]+", \{\{/g)].map((match) => match[1])
  assert.deepEqual(keys, finishes.map((finish) => finish.key))
})

test('object records round-trip through the 40-byte layout', () => {
  const view = new DataView(new ArrayBuffer(40))
  const object = { id: 7, kind: 1, finish: 3, position: [1.5, 0, -2.25] as [number, number, number], yaw: 90, size: [2, 2.7, 0.15] as [number, number, number] }
  writeObjectRecord(view, 0, object)
  const back = readObjectRecord(view, 0)
  assert.equal(back.id, 7)
  assert.equal(back.finish, 3)
  assert.deepEqual(back.position, [1.5, 0, -2.25])
  assert.equal(back.yaw, 90)
  assert.ok(Math.abs(back.size[2] - 0.15) < 1e-6)
})

test('event decoder stops at truncated records and clears the buffer', () => {
  const heap = new Uint8Array(256)
  const view = new DataView(heap.buffer)
  view.setUint32(4, 200, true)
  view.setUint16(16, EventType.Created, true)
  view.setUint16(18, 8, true)
  view.setUint32(20, 11, true)
  view.setUint32(24, 42, true)
  view.setUint16(28, EventType.DocChanged, true)
  view.setUint16(30, 200, true)
  view.setUint32(0, 16, true)
  const events = drainEvents(heap, 0)
  assert.deepEqual(events, [{ type: 'created', tag: 11, id: 42 }])
  assert.equal(view.getUint32(0, true), 0)
})

const sample = {
  schema: 1,
  units: 'm',
  name: 'Test',
  lot: { width: 30, depth: 24 },
  nextId: 3,
  objects: [
    { id: 1, kind: 'block', position: [0, 0, 0], yaw: 0, size: [1, 1, 1], finish: 'drywall-white' },
    { id: 2, kind: 'block', name: 'Shed', position: [2, 0, 1], yaw: 45, size: [2, 2.4, 3], finish: 'siding-grey' },
  ],
}

test('project files: wrapped, bare, newer and damaged', () => {
  const wrapped = parseProjectFile(JSON.stringify(projectFile(sample as never)))
  assert.ok(wrapped.ok)
  assert.equal(JSON.parse(JSON.stringify(projectFile(sample as never))).kind, PROJECT_FILE_KIND)
  assert.ok(parseProjectFile(JSON.stringify(sample)).ok)
  const newer = parseProjectFile(JSON.stringify({ ...sample, schema: PROJECT_SCHEMA_VERSION + 1 }))
  assert.ok(!newer.ok && newer.message.includes('newer'))
  assert.ok(!parseProjectFile('{').ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...sample, objects: [{ ...sample.objects[0], position: [0, 0] }] })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...sample, units: 'ft' })).ok)
})

test('capture rows drop padding, swap BGRA and force opaque alpha', () => {
  const width = 2
  const height = 2
  const bytesPerRow = 256
  const source = new Uint8Array(bytesPerRow * height)
  source.set([10, 20, 30, 0, 40, 50, 60, 7], 0)
  source.set([1, 2, 3, 4, 5, 6, 7, 8], bytesPerRow)
  const bgra = packRows(source, width, height, bytesPerRow, true)
  assert.deepEqual([...bgra], [30, 20, 10, 255, 60, 50, 40, 255, 3, 2, 1, 255, 7, 6, 5, 255])
  const rgba = packRows(source, width, height, bytesPerRow, false)
  assert.deepEqual([...rgba], [10, 20, 30, 255, 40, 50, 60, 255, 1, 2, 3, 255, 5, 6, 7, 255])
})

test('document limits match native/src/doc/Document.h', () => {
  const header = native('src/doc/Document.h')
  const constant = (name: string) => Number(header.match(new RegExp(`constexpr size_t ${name} = (\\d+);`))?.[1])
  assert.equal(constant('kMaxObjects'), MAX_OBJECTS)
  assert.equal(constant('kMaxDocumentBytes'), MAX_PROJECT_BYTES)
  assert.equal(constant('kMaxNameBytes'), MAX_NAME_BYTES)
  // A D1 value holds at most 2,000,000 bytes; the save request and export file add at most the envelope.
  assert.ok(MAX_PROJECT_BYTES + PROJECT_ENVELOPE_BYTES <= 2_000_000)
})

test('a worst-case full document exports compactly and imports again', () => {
  const quotes = '"'.repeat(MAX_NAME_BYTES)
  const document = {
    schema: PROJECT_SCHEMA_VERSION,
    units: 'm' as const,
    name: quotes,
    lot: { width: 399.99997, depth: 399.99997 },
    nextId: 4_294_967_294,
    objects: Array.from({ length: MAX_OBJECTS }, (_, i) => ({
      id: 4_294_967_293 - i,
      kind: 'block' as const,
      name: quotes,
      position: [-1.1754944e-38, -19.876543, 1.1754944e-38] as [number, number, number],
      yaw: 1.1754944e-38,
      size: [12.345679, 59.876543, 0.050000004] as [number, number, number],
      finish: 'roof-charcoal',
    })),
  }
  const text = exportText(document)
  assert.ok(Buffer.byteLength(text) <= MAX_PROJECT_BYTES + PROJECT_ENVELOPE_BYTES, `${Buffer.byteLength(text)} bytes`)
  assert.ok(Buffer.byteLength(JSON.stringify(document)) <= MAX_PROJECT_BYTES)
  const back = parseProjectFile(text)
  assert.ok(back.ok)
  assert.deepEqual(back.document, document)
  // One object over the cap, and names the engine would not accept, are refused.
  assert.ok(!parseProjectFile(JSON.stringify({ ...document, objects: [...document.objects, document.objects[0]] })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...document, name: 'é'.repeat(41) })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...document, name: 'tab\there' })).ok)
})
