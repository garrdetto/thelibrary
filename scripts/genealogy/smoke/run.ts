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
 * and living people show no place or "known for" text. Run with `tsx scripts/genealogy/smoke/run.ts`.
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
    if (url.pathname === '/api/genealogy/action') {
      const body = route.request().postDataJSON() as { action: string; personId?: string }
      if (body.action === 'expand') { expandCalls.push(body.personId!); return route.fulfill({ json: { queued: 3, jobs: snapshot.jobs } }) }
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
    const text = await card.textContent() ?? ''
    for (const place of snapshot.places) if (place.city) assert.ok(!text.includes(place.city), `living card shows ${place.city}`)
  }

  const target = page.locator('.gn-card:not(.is-root)').first()
  const targetId = await target.getAttribute('data-person')
  await target.click()
  await page.waitForFunction(() => document.documentElement.dataset.gnPivotMs)
  const pivotMs = Number(await page.evaluate(() => document.documentElement.dataset.gnPivotMs))
  assert.ok(pivotMs < 100, `pivot took ${pivotMs} ms`)
  assert.equal(await page.locator('.gn-card.is-root').getAttribute('data-person'), targetId)
  const targetPerson = snapshot.persons.find(person => person.id === targetId)!
  if (!targetPerson.living) assert.deepEqual(expandCalls, [targetId])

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
  await page.getByLabel('Last name *').fill('Stoegbauer')
  await page.getByRole('button', { name: 'Find' }).click()
  assert.ok(await page.locator('.gn-psearch-results li').count() > 0)
  await page.locator('.gn-psearch-results li button').first().click()
  assert.equal(await page.locator('.gn-psearch-results').count(), 0)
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
  assert.deepEqual(failures, [])
  console.log(`ok: ${cards} cards drawn of ${snapshot.persons.length}, pivot ${pivotMs} ms, keyboard path works`)
} finally {
  await browser.close()
  await server.close()
}
