import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import { bigTree } from '../fixtures/big-tree'

/**
 * Browser smoke test for the Explorer tab: serves the real React app with the 500-person fixture behind a fake
 * /api/genealogy, then checks there are no console errors, a pivot re-renders in under 100 ms, the keyboard path works,
 * and living people show no photo. Run with `tsx scripts/genealogy/smoke/run.ts`.
 */
const root = path.dirname(fileURLToPath(import.meta.url))
const snapshot = bigTree(500)
const server = await createServer({ root, configFile: false, logLevel: 'error', plugins: [react()], server: { port: 0, fs: { allow: [path.resolve(root, '../../..')] } } })
await server.listen()
const address = server.httpServer!.address()
const port = typeof address === 'object' && address ? address.port : 0
const browser = await chromium.launch()
const failures: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
  page.on('console', message => { if (message.type() === 'error') failures.push(message.text()) })
  page.on('pageerror', error => failures.push(error.message))

  const expandCalls: string[] = []
  await page.route('**/api/genealogy/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/genealogy/trees') return route.fulfill({ json: { trees: [snapshot.tree] } })
    if (url.pathname === '/api/genealogy/tree') return route.fulfill({ json: { snapshot } })
    if (url.pathname === '/api/genealogy/research-log') return route.fulfill({ json: { entries: [] } })
    if (url.pathname === '/api/genealogy/action') {
      const body = route.request().postDataJSON() as { action: string; personId?: string }
      if (body.action === 'expand') { expandCalls.push(body.personId!); return route.fulfill({ json: { queued: 3, jobs: snapshot.jobs } }) }
      if (body.action === 'find-online') return route.fulfill({ json: { matches: [], note: null, bridgeJobId: null, bridgeOnline: false } })
      return route.fulfill({ json: { snapshot } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found.' } })
  })
  await page.route('**/images/genealogy/no-photo.svg', route => route.fulfill({ path: path.resolve(root, '../../../public/images/genealogy/no-photo.svg') }))
  await page.goto(`http://localhost:${port}/#explorer`)
  const chart = page.getByRole('group', { name: /Family tree centred on/ })
  await chart.waitFor()
  const cards = await page.locator('.gn-card').count()
  assert.ok(cards > 10, `only ${cards} cards drawn`)
  assert.ok(cards < snapshot.persons.length, 'viewport culling should skip off-screen cards')

  for (const living of snapshot.persons.filter(person => person.living).slice(0, 20)) {
    const card = page.locator(`[data-person="${living.id}"]`)
    if (!await card.count()) continue
    assert.ok(!(await card.locator('image').getAttribute('href') ?? '').includes('/api/genealogy/photo'), 'living card shows a photo')
  }

  const target = page.locator('.gn-card:not(.is-root)').first()
  const targetId = await target.getAttribute('data-person')
  await target.click()
  await page.waitForFunction(() => document.documentElement.dataset.gnPivotMs)
  const pivotMs = Number(await page.evaluate(() => document.documentElement.dataset.gnPivotMs))
  assert.ok(pivotMs < 100, `pivot took ${pivotMs} ms`)
  assert.equal(await page.locator('.gn-card.is-root').getAttribute('data-person'), targetId)
  const targetPerson = snapshot.persons.find(person => person.id === targetId)!
  assert.ok(targetPerson && expandCalls.includes(targetId!))

  await chart.focus()
  const before = await chart.getAttribute('aria-activedescendant')
  let afterUp = before
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    await page.keyboard.press(key)
    afterUp = await chart.getAttribute('aria-activedescendant')
    if (afterUp !== before) break
  }
  assert.notEqual(afterUp, before, 'arrow keys should move focus to a relative')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(50)
  assert.equal(`gn-card-${await page.locator('.gn-card.is-root').getAttribute('data-person')}`, afterUp)
  await page.keyboard.press(' ')
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(root, 'explorer.png') })
  const treeSearch = page.getByRole('search', { name: 'Search for a person' })
  await treeSearch.getByLabel('Name').fill('Stoegbauer')
  await treeSearch.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByText('Already in this tree:').waitFor()
  assert.ok(await page.locator('.gn-start .gn-psearch-results li').count() > 0)
  const pickedName = await page.locator('.gn-start .gn-psearch-results li button').first().innerText()
  await page.locator('.gn-start .gn-psearch-results li button').first().click()
  assert.equal(await page.getByText('Already in this tree:').count(), 0)
  await page.getByText(/Showing the family of/).filter({ hasText: pickedName }).waitFor()
  for (const [tab, check] of [['related', 'Find person B'], ['relatives', 'Kinship type'], ['map', 'Map area'], ['timeline', 'Show what was happening']] as const) {
    await page.getByRole('tab', { name: tab === 'related' ? 'How related' : tab[0].toUpperCase() + tab.slice(1) }).click()
    await page.locator(`#gn-panel-${tab}`).waitFor()
    await page.getByText(check).or(page.getByLabel(check)).or(page.getByRole('group', { name: check })).or(page.getByRole('radiogroup', { name: check })).first().waitFor()
    if (tab === 'map') await page.locator('.gn-map-figure svg').waitFor()
    if (tab === 'related') {
      await page.getByRole('search', { name: 'Find person B' }).getByLabel('Last name *').fill('Weber')
      await page.getByRole('search', { name: 'Find person B' }).getByRole('button', { name: 'Find' }).click()
      await page.getByRole('search', { name: 'Find person B' }).locator('.gn-psearch-results li button').first().click()
      await page.getByRole('button', { name: 'Run' }).click()
      await page.locator('.gn-path-list li, .gn-empty').first().waitFor()
    }
    if (tab === 'relatives') {
      await page.getByRole('button', { name: 'Cousins' }).click()
      await page.locator('.gn-table tbody tr').first().click()
      await page.locator('.gn-table tbody tr th button').first().click()
      await page.locator('.gn-subtree svg').first().waitFor({ timeout: 8000 }).catch(error => { console.log('FAILURES', failures); throw error })
    }
    await page.screenshot({ path: path.join(root, `${tab}.png`) })
  }
  const start = await browser.newPage({ viewport: { width: 1200, height: 1000 } })
  start.on('console', message => { if (message.type() === 'error' && !/400|Bad Request/.test(message.text())) failures.push(message.text()) })

  start.on('pageerror', error => failures.push(error.message))
  let polls = 0
  let built = false
  const searches: Record<string, unknown>[] = []
  const jobId = '00000000-0000-4000-8000-0000000000aa'
  const candidate = (key: string, name: string, extra: Record<string, unknown>) => ({ key, name, given: name.split(' ')[0], middle: null, surname: 'Quillfeather', sex: 'F', birthYear: 1921, deathYear: 1990, living: false, possibleMinor: false, birthPlace: 'Marrowby, Ohio', deathPlace: null, confidence: 0.7, sourceCount: 1, sourceTypes: ['public-tree'], links: [], paths: ['wikitree'], hidden: false, ...extra })
  await start.route('**/api/genealogy/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/genealogy/trees') return route.fulfill({ json: { trees: built ? [snapshot.tree] : [] } })
    if (url.pathname === '/api/genealogy/tree') return route.fulfill({ json: { snapshot } })
    if (url.pathname === '/api/genealogy/research-log') return route.fulfill({ json: { entries: [] } })
    if (url.pathname === '/api/genealogy/bridge') {
      polls++
      return route.fulfill({ json: polls < 2 ? { status: 'running', candidates: [], online: true, researches: true, pausedUntil: null, error: null } : { status: 'done', online: true, researches: true, pausedUntil: null, error: null, candidates: [candidate(`bridge:${jobId}:0`, 'Mia Quillfeather', { birthYear: null, deathYear: null, living: true, possibleMinor: true, birthPlace: null, links: [], paths: ['bridge'] })] } })
    }
    if (url.pathname === '/api/genealogy/action') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      if (body.action === 'build-tree') { built = true; return route.fulfill({ json: { tree: snapshot.tree, personId: snapshot.tree.rootPersonId } }) }
      if (body.action === 'expand') return route.fulfill({ json: { queued: 3, jobs: snapshot.jobs } })
      if (body.action === 'find-online') searches.push(body)
      if (body.action === 'find-online') return route.fulfill({ json: { matches: [candidate('Quillfeather-1', 'Cora Quillfeather', {})], note: null, bridgeJobId: jobId, bridgeOnline: true } })
      return route.fulfill({ json: { snapshot } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found.' } })
  })
  await start.goto(`http://localhost:${port}/`)
  await start.route('**/images/genealogy/no-photo.svg', route => route.fulfill({ path: path.resolve(root, '../../../public/images/genealogy/no-photo.svg') }))
  const form = start.getByRole('search', { name: 'Search for a person' })
  await form.getByLabel('Name').waitFor()
  assert.equal(await form.locator('input').count(), 1, 'one box to fill in')
  await form.getByLabel('Name').fill('Cora Quillfeather, 14 Larch Lane')
  await form.getByRole('button', { name: 'Search', exact: true }).click()
  await start.locator('.gn-start .gn-error').waitFor({ timeout: 5000 })
  assert.match(await start.locator('.gn-start .gn-error').innerText(), /City level only/)
  await form.getByLabel('Name').fill('Cora Quillfeather, Marrowby Ohio 1921')
  await form.getByRole('button', { name: 'Search', exact: true }).click()
  await start.getByText('Cora Quillfeather').waitFor()
  await start.getByText('Your PC is searching the web').waitFor()
  await start.getByText('Mia Quillfeather').waitFor({ timeout: 12_000 })
  const minorCard = await start.locator('.gn-candidate', { hasText: 'Mia Quillfeather' }).innerText()
  assert.ok(minorCard.includes('Living') && !/\d{4}|Marrowby/.test(minorCard), minorCard)
  assert.deepEqual([searches[0].firstName, searches[0].lastName, searches[0].birthYear], ['Cora', 'Quillfeather', 1921])
  assert.deepEqual(searches[0].birthPlace, { city: 'Marrowby', county: null, state: 'Ohio', country: null })
  await start.screenshot({ path: path.join(root, 'start-search.png') })
  await start.getByRole('button', { name: 'Show the family tree of Cora Quillfeather' }).click()
  await start.getByRole('group', { name: /Family tree centred on/ }).waitFor({ timeout: 8000 })
  await start.getByText(/Click anyone to see their family tree/).waitFor()
  assert.equal(await start.locator('.gn-onebox input').count(), 1, 'the search box stays on top of the tree')
  await start.screenshot({ path: path.join(root, 'built-tree.png') })
  assert.deepEqual(failures, [])
  console.log(`ok: ${cards} cards drawn of ${snapshot.persons.length}, pivot ${pivotMs} ms, keyboard path works`)
} finally {
  await browser.close()
  await server.close()
}
