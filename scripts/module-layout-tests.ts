import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrangeModules, defaultModuleLayout, layoutPayload, normalizeModuleLayout } from '../src/lib/module-layout'

test('private modules start hidden and unreleased', () => {
  assert.ok(defaultModuleLayout.hidden.includes('homebuilder'))
  assert.ok(defaultModuleLayout.hidden.includes('railsetup'))
  assert.deepEqual(defaultModuleLayout.released, [])
})

test('layouts saved before releases existed keep private modules hidden', () => {
  const legacy = normalizeModuleLayout({ order: [], hidden: ['chess'] })
  assert.ok(legacy.hidden.includes('homebuilder'))
  assert.ok(legacy.hidden.includes('chess'))
})

test('the administrator can publish a private module and it stays published', () => {
  const published = normalizeModuleLayout({ ...layoutPayload(defaultModuleLayout), hidden: defaultModuleLayout.hidden.filter(id => id !== 'homebuilder'), released: ['homebuilder'] })
  assert.ok(!published.hidden.includes('homebuilder'))
  assert.ok(published.hidden.includes('railsetup'))
  assert.ok(arrangeModules(published).visible.some(item => item.id === 'homebuilder'))
  const stored = normalizeModuleLayout(JSON.parse(JSON.stringify(layoutPayload(published))))
  assert.ok(!stored.hidden.includes('homebuilder'))
  assert.deepEqual(stored.released, ['homebuilder'])
})

test('hiding a released module makes it private again', () => {
  const rehidden = normalizeModuleLayout({ order: [], hidden: ['homebuilder'], released: ['homebuilder'] })
  assert.ok(rehidden.hidden.includes('homebuilder'))
  assert.deepEqual(rehidden.released, [])
})

test('only private modules can be released', () => {
  const layout = normalizeModuleLayout({ order: [], hidden: [], released: ['chess'] })
  assert.deepEqual(layout.released, [])
})
