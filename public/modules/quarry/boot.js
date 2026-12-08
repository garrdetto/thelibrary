// Bootstrap: native-resolution canvas (4K on 4K displays), WebGPU device with BC textures, then start the engine.
(async () => {
  const params = new URLSearchParams(location.search);
  const canvas = document.getElementById('canvas');
  const err = (m) => { const e = document.getElementById('err'); e.style.display = 'grid'; e.textContent = m; };
  if (!navigator.gpu) return err('This learning module needs WebGPU (Chrome/Edge 113+, Firefox 141+, Safari 26+).');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return err('No WebGPU adapter available.');
  const want = ['texture-compression-bc', 'float32-filterable', 'rg11b10ufloat-renderable'];
  const requiredFeatures = want.filter(f => adapter.features.has(f));
  if (!requiredFeatures.includes('texture-compression-bc'))
    return err('This GPU/browser lacks BC texture compression (desktop GPUs have it).');
  // Canvas at full native pixel resolution. ?res=4k forces a 3840x2160 back buffer regardless of the display.
  const force = params.get('res');
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    let w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (force === '4k') { w = 3840; h = 2160; }
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  };
  resize(); addEventListener('resize', resize);

  const takeFocus = () => { try { window.focus(); canvas.focus({ preventScroll: true }); } catch (e) {} };
  takeFocus();
  addEventListener('pointerdown', (e) => { if (!e.target.closest?.('input, textarea, select, [contenteditable]')) takeFocus(); }, true);

  // a hidden tab gets no animation frames: a worker timer keeps digging, helpers and hauling going (no rendering)
  let bgWorker = null;
  const bgSync = () => {
    if (document.hidden && !bgWorker && window.Module?._qc_bg_tick) {
      try {
        bgWorker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 250)'], { type: 'text/javascript' })));
        bgWorker.onmessage = () => { if (document.hidden) window.Module._qc_bg_tick(); };
      } catch (e) { bgWorker = null; }
    } else if (!document.hidden && bgWorker) { bgWorker.terminate(); bgWorker = null; }
  };
  document.addEventListener('visibilitychange', bgSync);
  const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown', 'Home', 'End']);
  addEventListener('keydown', (e) => {
    if (SCROLL_KEYS.has(e.code) && !e.target.closest?.('input, textarea, select, [contenteditable], #mbody')) e.preventDefault();
  }, true);

  const hud = document.getElementById('hud');
  let total = 0, done = 0;
  // graphics settings saved from the pause menu; URL parameters (?tex=2k&shadow=2048&scale=0.75) override them
  // graphics: the Medium preset unless the player changed it (saved per browser); ?quality=low|medium|high|ultra overrides
  let gfx = {}; try { gfx = JSON.parse(localStorage.getItem('quarry.gfx') || '{}'); } catch (e) {}
  const QUALITY = { low: { scale: 0.5, shadow: 1024, tex: '2k' }, medium: { scale: 0.75, shadow: 2048, tex: '2k' },
                    high: { scale: 1, shadow: 2048, tex: '4k' }, ultra: { scale: 1, shadow: 4096, tex: '4k' } };
  const forced = QUALITY[(params.get('quality') || '').toLowerCase()];
  if (forced) gfx = { ...forced };
  window.Module = {
    canvas,
    ultra: (params.get('tex') || gfx.tex || '2k') !== '2k',
    shadowRes: +(params.get('shadow') || gfx.shadow || 2048),
    renderScale: +(params.get('scale') || gfx.scale || 0.75),
    debugView: +(params.get('debug') || 0),
    offscreen: params.has('offscreen'),
    qProgress: (url, s) => {
      if (s === 0) total++; else done++;
      const f = document.getElementById('lfill');   // gone once the loading screen is removed; late loads still count
      if (f) f.style.width = (100 * done / Math.max(total, 1)) + '%';
    },
    onHud: (json) => {
      const s = JSON.parse(json); window.quarryStats = s;
      hud.textContent = `${s.fps.toFixed(0)} fps  ${s.res}  ${(s.tris / 1e6).toFixed(2)}M tris  ${s.draws} draws`;
      window.ui?.hud(s);
      const l = document.getElementById('loading'); if (l && s.ready && s.meshed && !l.dataset.gone) { l.dataset.gone = 1; l.style.opacity = 0; setTimeout(() => l.remove(), 700); window.QSite?.connect(); }
    },
    onPanel: (json) => window.ui?.panel(JSON.parse(json)),
    onMapInfo: (json) => window.ui?.mapInfo(json),
    print: (t) => console.log(t), printErr: (t) => console.error(t),
  };
  // data files above the host's per-file cap ship as byte-exact parts listed in data/parts.json;
  // qGet fetches the parts in parallel, stitches them and checks size and SHA-256 against the manifest
  let partsIndex = null;
  const getBuf = (u) => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' HTTP ' + r.status); return r.arrayBuffer(); });
  Module.qGet = async (url) => {
    const i = url.indexOf('data/');
    if (i < 0) return getBuf(url);
    partsIndex ??= fetch(url.slice(0, i) + 'data/parts.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
    const entry = (await partsIndex)[url.slice(i + 5).split('?')[0]];
    if (!entry) return getBuf(url);
    const pieces = await Promise.all(Array.from({ length: entry.parts }, (_, n) => getBuf(url + '.p' + n)));
    const whole = new Uint8Array(entry.size);
    let off = 0;
    for (const b of pieces) { whole.set(new Uint8Array(b), off); off += b.byteLength; }
    if (off !== entry.size) throw new Error(url + ': stitched ' + off + ' of ' + entry.size + ' bytes');
    const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', whole))].map(b => b.toString(16).padStart(2, '0')).join('');
    if (hex !== entry.sha256) throw new Error(url + ': checksum mismatch');
    return whole.buffer;
  };
  if (window.QSite?.onSite) {
    await QSite.loadProfile();
    Module.qNet = true;
    Module.qProfile = QSite.profile;
    Module.qSaveProgress = QSite.saveProgress;
  }
  window.quarryCmd = (c) => Module.ccall('qc_command', null, ['string'], [c]);
  const s = document.createElement('script'); s.src = 'quarry.js'; document.body.appendChild(s);
})();
