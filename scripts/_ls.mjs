import { chromium } from 'playwright'
const out = process.argv[2]
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] })
const p = await b.newPage({ viewport: { width: 1000, height: 700 } }); const errs = []
p.on('pageerror', (e) => errs.push('PE ' + e.message.slice(0, 200))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)) }); p.on('response', (r) => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url().slice(-90)) })
await p.goto('http://127.0.0.1:3310/foxlake/index.html'); await p.waitForTimeout(40000)
console.log(await p.evaluate(() => Object.keys(window).filter((k) => /rack|fox|game|life|__/i.test(k)).join()))
await p.screenshot({ path: `${out}/ls.jpg`, type: 'jpeg' }); console.log([...new Set(errs)].slice(0, 12).join('\n')); await b.close()
