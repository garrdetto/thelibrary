import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextSetupName } from '../site/setup-name'
import { snapshotSchema } from '../sim/files'

test('a free name is kept as typed', () => {
  assert.equal(nextSetupName('Softer RF', ['Default Baseline']), 'Softer RF')
})

test('a saved name gets a number, and a numbered one is raised until it is free', () => {
  assert.equal(nextSetupName('Softer RF', ['Softer RF']), 'Softer RF 2')
  assert.equal(nextSetupName('Softer RF', ['Softer RF', 'Softer RF 2', 'softer rf 3']), 'Softer RF 4')
  assert.equal(nextSetupName('Softer RF 2', ['Softer RF 2']), 'Softer RF 3')
  assert.equal(nextSetupName('  ', []), 'Setup')
})

test('numbered names stay within the account limit of 60 characters', () => {
  const long = 'x'.repeat(60)
  const next = nextSetupName(long, [long])
  assert.equal(next.length, 60)
  assert.ok(next.endsWith(' 2'))
})

test('a setup keeps the note of what was changed', () => {
  const s = snapshotSchema.parse({ name: 'A', inputs: {}, note: '  Two rounds out of the RF  ' })
  assert.equal(s.note, 'Two rounds out of the RF')
})
