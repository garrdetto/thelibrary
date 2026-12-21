// Bootstrap: native-resolution canvas (4K on 4K displays), WebGPU device with BC textures, then start the engine.
(async () => {
  const params = new URLSearchParams(location.search);
  const canvas = document.getElementById('canvas');
  const err = (m) => { const e = document.getElementById('err'); e.style.display = 'grid'; e.textContent = m; document.getElementById('loading')?.remove(); };
  const loader = window.quarryLoader;
  // the administrator's Control center settings (admin console → Module settings → Control center, /api/module-tuning):
  // the closed message for players, and graphics limits; ?tuning=off shows an administrator the module as built
  const tune = await (async () => {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 2500);
    try {
      const r = await fetch('/api/module-tuning?module=quarry', { credentials: 'same-origin', cache: 'no-store', signal: ctl.signal });
      if (!r.ok) return { admin: false, values: {} };
      const d = await r.json();
      return { admin: d.admin === true, values: d.admin === true && params.get('tuning') === 'off' ? {} : (d.values || {}) };
    } catch (e) { return { admin: false, values: {} }; } finally { clearTimeout(timer); }
  })();
  const tv = tune.values;
  if (tv['access.enabled'] === false || tv['access.adminOnly'] === true) {
    const message = typeof tv['access.message'] === 'string' && tv['access.message'] ? tv['access.message'] : 'This module is closed for maintenance. Check back soon.';
    if (!tune.admin) return err(message);
    const tag = document.createElement('div');
    tag.setAttribute('role', 'status');
    tag.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:9999;padding:6px 14px;border-radius:999px;background:rgba(20,22,30,.88);color:#ffd27a;font:600 13px/1.4 system-ui,sans-serif;pointer-events:none';
    tag.textContent = 'Closed to players: ' + message;
    document.body.appendChild(tag);
  }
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
    if (document.hidden && !bgWorker && window.Module?._qc_bg_tick && window.QOpts?.get('keepWorking') !== false) {
      try {
        bgWorker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 250)'], { type: 'text/javascript' })));
        bgWorker.onmessage = () => { if (document.hidden) { window.Module._qc_bg_tick(); window.QSite?.flushBricks?.(); } };
      } catch (e) { bgWorker = null; }
    } else if (!document.hidden && bgWorker) { bgWorker.terminate(); bgWorker = null; }
  };
  document.addEventListener('visibilitychange', bgSync);
  const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown', 'Home', 'End']);
  addEventListener('keydown', (e) => {
    if (SCROLL_KEYS.has(e.code) && !e.target.closest?.('input, textarea, select, [contenteditable], #mbody')) e.preventDefault();
  }, true);

  const hud = document.getElementById('hud');
  // graphics: the Low preset unless the player changed it (saved per browser); ?quality=low|medium|high|ultra and
  // ?tex=2k&shadow=1024&scale=0.5 override it
  let gfx = {}; try { gfx = JSON.parse(localStorage.getItem('quarry.gfx') || '{}'); } catch (e) {}
  const QUALITY = { low: { scale: 0.5, shadow: 1024, tex: '2k' }, medium: { scale: 0.75, shadow: 2048, tex: '2k' },
                    high: { scale: 1, shadow: 2048, tex: '4k' }, ultra: { scale: 1, shadow: 4096, tex: '4k' } };
  const ORDER = ['low', 'medium', 'high', 'ultra'];
  const tier = (v, d) => ORDER.includes(v) ? v : d;
  const startTier = tier(tv['graphics.default'], 'low'), maxTier = tier(tv['graphics.max'], 'ultra');
  const top = QUALITY[maxTier];
  const hasSaved = () => { try { return !!localStorage.getItem('quarry.gfx'); } catch (e) { return false; } };
  const name = (t) => t[0].toUpperCase() + t.slice(1);
  window.QLimits = {
    locked: tv['graphics.locked'] === true,
    presets: ORDER.slice(0, ORDER.indexOf(maxTier) + 1).map(name),
    scaleMax: Math.min(top.scale, typeof tv['graphics.scaleMax'] === 'number' ? tv['graphics.scaleMax'] : 1),
    shadowMax: Math.min(top.shadow, +tv['graphics.shadowCap'] || 4096),
    texMax: top.tex === '2k' || tv['graphics.texCap'] === '2k' ? '2k' : '4k',
    clamp(g) {
      if (this.locked || !hasSaved()) Object.assign(g, QUALITY[startTier], { preset: name(startTier) });
      g.scale = Math.min(g.scale ?? QUALITY[startTier].scale, this.scaleMax);
      g.shadow = Math.min(g.shadow ?? QUALITY[startTier].shadow, this.shadowMax);
      if (this.texMax === '2k') g.tex = '2k';
      if (g.preset && g.preset !== 'Custom' && !this.presets.includes(g.preset)) g.preset = 'Custom';
      return g;
    },
  };
  window.QLimits.clamp(gfx);
  const forced = QUALITY[(params.get('quality') || '').toLowerCase()];
  if (forced) gfx = { ...forced };
  window.Module = {
    canvas,
    ultra: (params.get('tex') || gfx.tex || '2k') !== '2k',
    shadowRes: +(params.get('shadow') || gfx.shadow || 1024),
    renderScale: +(params.get('scale') || gfx.scale || 0.5),
    debugView: +(params.get('debug') || 0),
    offscreen: params.has('offscreen'),
    qProgress: (url, s) => loader?.file(s),
    onHud: (json) => {
      const s = JSON.parse(json); window.quarryStats = s;
      hud.textContent = `${s.fps.toFixed(0)} fps  ${s.res}  ${(s.tris / 1e6).toFixed(2)}M tris  ${s.draws} draws`;
      window.ui?.hud(s);
      if (loader?.engine(s)) { window.QSite?.connect(); pruneCache(); }
    },
    onPanel: (json) => window.ui?.panel(JSON.parse(json)),
    onMapInfo: (json) => window.ui?.mapInfo(json),
    print: (t) => console.log(t), printErr: (t) => console.error(t),
  };
  // data files above the host's per-file cap ship as byte-exact parts listed in data/parts.json;
  // qGet fetches the parts in parallel, stitches them and checks size and SHA-256 against the manifest.
  // Every data file is kept on this computer (Cache Storage, keyed by its content hash from data/versions.json),
  // so later visits read it from disk and download only the files that changed. ?nocache skips the store.
  let partsIndex = null, versions = null, store = null;
  const CACHE_NAME = 'quarry-data-v1';
  const useCache = !params.has('nocache') && 'caches' in window;
  const getBuf = (u) => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' HTTP ' + r.status); return r.arrayBuffer(); })
    .then(b => { loader?.bytes(b.byteLength, false); return b; });
  const openStore = () => store ??= (useCache ? caches.open(CACHE_NAME).catch(() => null) : Promise.resolve(null));
  const dataBase = (url) => url.slice(0, url.indexOf('data/') + 5);
  const loadVersions = (url) => versions ??= fetch(dataBase(url) + 'versions.json', { cache: 'no-cache' })
    .then(r => r.ok ? r.json() : null).then(j => j?.files || null).catch(() => null);
  if (useCache) navigator.storage?.persist?.().catch(() => {});
  const keep = async (key, load) => {
    const c = await openStore();
    if (c) {
      const hit = await c.match(key).catch(() => null);
      if (hit) { const b = await hit.arrayBuffer(); loader?.bytes(b.byteLength, true); return b; }
    }
    const b = await load();
    if (c) c.put(key, new Response(b.slice(0), { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {});
    return b;
  };
  // after start-up, drop stored files that a newer version replaced
  let pruned = false;
  const pruneCache = () => {
    if (pruned || !useCache) return; pruned = true;
    setTimeout(async () => {
      const c = await openStore(), v = await versions, parts = await partsIndex;
      if (!c || !v) return;
      for (const req of await c.keys()) {
        const u = new URL(req.url), rel = u.pathname.slice(u.pathname.indexOf('/data/') + 6), want = v[rel] || parts?.[rel]?.sha256;
        if (u.searchParams.get('v') !== want) c.delete(req).catch(() => {});
      }
    }, 8000);
  };
  Module.qGet = async (url) => {
    const i = url.indexOf('data/');
    if (i < 0) return getBuf(url);
    const rel = url.slice(i + 5).split('?')[0], clean = url.split('?')[0];
    partsIndex ??= fetch(url.slice(0, i) + 'data/parts.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : {}).catch(() => ({}));
    const entry = (await partsIndex)[rel];
    if (!entry) {
      const v = useCache ? (await loadVersions(url))?.[rel] : null;
      return v ? keep(`${clean}?v=${v}`, () => getBuf(url)) : getBuf(url);
    }
    return useCache ? keep(`${clean}?v=${entry.sha256}`, () => stitch(url, entry)) : stitch(url, entry);
  };
  const stitch = async (url, entry) => {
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
    Module.qTuneText = QSite.profile.tuneText || '';
    window.QTheme?.(QSite.profile.tuning);
    window.QOpts?.applyPage();
    Module.qSaveProgress = QSite.saveProgress;
  }
  window.quarryCmd = (c) => Module.ccall('qc_command', null, ['string'], [c]);
  const s = document.createElement('script'); s.src = 'quarry.js'; document.body.appendChild(s);
})();
