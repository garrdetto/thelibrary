/**
 * Rack & Reel character creator check: heads out as a new guest and photographs every page of the creator.
 *
 *   node scripts/rackreel-creator.mjs <outDir> [quality]
 *
 * Run `node scripts/rackreel-dev.mjs` first.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const outDir = resolve(process.argv[2] ?? 'captures')
const quality = process.argv[3] ?? ''
mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
const errors = new Set()
page.on('pageerror', (e) => errors.add(String(e)))
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.add(m.text().slice(0, 300)) })
await page.goto(`http://127.0.0.1:3310/rackreel/index.html${quality ? `?quality=${quality}` : ''}`)
await page.getByRole('button', { name: /head out/i }).click({ timeout: 40000 })
await page.locator('.creator-card').waitFor({ timeout: 20000 })
await page.waitForTimeout(2500)
for (const tab of await page.locator('.creator-tab').allTextContents()) {
  await page.locator('.creator-tab', { hasText: tab }).click()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(outDir, `${tab.toLowerCase()}.jpg`), type: 'jpeg', quality: 88 })
}
await page.locator('.creator-tab', { hasText: 'Body' }).click()
for (let i = 0; i < 4; i++) {
  await page.getByRole('button', { name: 'Surprise me' }).click()
  await page.waitForTimeout(1800)
  await page.screenshot({ path: join(outDir, `someone-${i}.jpg`), type: 'jpeg', quality: 88 })
}
await page.locator('.creator-card button').last().click()
await page.waitForTimeout(3000)
await page.screenshot({ path: join(outDir, 'out.jpg'), type: 'jpeg', quality: 88 })
console.log([...errors].slice(0, 8).join('\n') || 'no errors')
await browser.close()
