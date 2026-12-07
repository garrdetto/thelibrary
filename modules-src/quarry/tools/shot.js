// Headless screenshot harness: node tools/shot.js out.png [w h] [query] [camera cmd] [waitMs]
const { chromium } = require('playwright');
(async () => {
  const [out = 'shot.png', w = '1600', h = '900', q = '', cam = '', wait = '6000'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader',
                                           '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
  const logs = [];
  p.on('console', m => logs.push(m.type() + ': ' + m.text()));
  p.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  await p.goto((process.env.QBASE || 'http://localhost:8080/') + 'index.html' + (q ? q + '&offscreen' : '?offscreen'));
  const t0 = Date.now();
  await p.waitForFunction(() => window.quarryStats && window.quarryStats.ready && window.quarryStats.meshed && window.quarryStats.physics, null, { timeout: 600000, polling: 1000 })
    .catch(e => logs.push('TIMEOUT waiting for ready'));
  logs.push('ready after ' + (Date.now() - t0) + ' ms');
  // commands separated by '|'; "wait N" waits N rendered frames; "ms N" waits wall-clock ms
  for (const c of (cam ? cam.split('|') : [])) {
    const sn = c.trim().match(/^snap (\S+)$/);   // "snap file.png": screenshot mid-run
    if (sn) { await p.waitForTimeout(400); await p.screenshot({ path: sn[1] }); continue; }
    const js = c.trim().match(/^js (.+)$/);   // "js <expr>": run page JavaScript (open menus etc.)
    if (js) { await p.evaluate(js[1]); continue; }
    const m = c.trim().match(/^(wait|ms) (\d+)$/);
    if (m && m[1] === 'wait') { const n = (await p.evaluate(() => Module.blitCount | 0)) + +m[2]; await p.waitForFunction(n => (Module.blitCount | 0) >= n, n, { timeout: 900000, polling: 300 }).catch(() => logs.push('TIMEOUT wait')); }
    else if (m) await p.waitForTimeout(+m[2]);
    else await p.evaluate(c => window.quarryCmd(c), c.trim());
  }
  // wait for N more GPU frames to be read back (TAA needs a few to converge)
  const need = (await p.evaluate(() => Module.blitCount | 0)) + (+wait);
  await p.waitForFunction(n => (Module.blitCount | 0) >= n, need, { timeout: 900000, polling: 500 }).catch(() => logs.push('TIMEOUT frames'));
  await p.screenshot({ path: out });
  logs.push('stats ' + JSON.stringify(await p.evaluate(() => window.quarryStats)) + ' blits ' + await p.evaluate(() => Module.blitCount));
  console.log(logs.filter((l, i, a) => a.indexOf(l) === i).slice(0, 600).join('\n'));
  await b.close();
})();
