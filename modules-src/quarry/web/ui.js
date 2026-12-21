// HUD: prompts, gauges, XP drops, toasts, on-screen controls, minimap, pause menu (graphics, skills, guides,
// goals, achievements, unlocks, crew, controls, appearance) and the first-play character editor.
(() => {
  const $ = (id) => document.getElementById(id);
  const SK = ['Hand Digging','Excavation','Hauling','Loading','Grading','Drilling','Blasting','Road Building','Rail Haulage','Conveyors','Surveying','Safety','Tunnelling'];
  // rendered skill icons (icons.js: the HD scenes or the classic badges, whichever set is in use); emoji only standalone
  // without icons.js
  const EMOJI = ['⛏️', '🏗️', '🚚', '🚜', '📐', '🔩', '💥', '🛣️', '🛤️', '⚙️', '🧭', '🦺', '🚇'];
  const skIcon = (i) => window.QIcons?.skill?.[i] || EMOJI[i];
  const iconSpan = (i) => `<span class="ski">${skIcon(i)}</span>`;
  if (window.QIcons) for (const [pane, key] of [['pSkills', 'skills'], ['pPlant', 'plant'], ['pCompany', 'company'], ['pKeys', 'keys'], ['pCrew', 'crew'], ['chat', 'chat'], ['optBtn', 'options']]) {
    const pi = document.querySelector(`#${pane} .pi`); if (pi && QIcons.ui[key]) pi.innerHTML = QIcons.ui[key];
  }
  const OPT = (k, d) => window.QOpts ? QOpts.get(k) : d;
  // skills panel groups (indices into SK)
  const GROUPS = [['Groundwork', [0, 1, 4, 7]], ['Haul & load', [2, 3, 8, 9]], ['Rock & site', [5, 6, 10, 11, 12]]];
  // owner settings from the site (admin console → Quarry Works → Settings); null standalone, where the defaults apply
  const TUNE = () => window.QSite?.profile?.tuning || null;
  const SKID = ['hand', 'exc', 'haul', 'load', 'grade', 'drill', 'blast', 'roads', 'rail', 'conv', 'survey', 'safety', 'tunnel'];
  // same formula as engine/src/progression.cpp buildTable()
  const xpFor = (l) => { const c = TUNE()?.xp?.curve || { linear: 60, coef: 7, power: 2.47 }; return Math.floor(c.linear * (l - 1) + c.coef * Math.pow(l - 1, c.power)); };
  const XP_BASE = { hand_dig: 3, exc_bucket: 1.4, exc_load: 0.6, tip_dump: 2, tip_offsite: 0.6, haul_auto: 1, loader_bucket: 1.2, loader_truck: 0.8, grade: 1.2, drill_hole: 30,
    hole_charged: 15, blast_rock: 0.9, blast_clear: 25, lift: 12, plot: 60, core: 8, core_ore: 30, core_marble: 15, tunnel_round: 9, arch_tunnel: 25, plant_output: 4 };
  const xpMul = (s, manual = true) => { const t = TUNE()?.xp; return (manual ? (t?.manual ?? 5) : (t?.auto ?? 1)) * (t?.global ?? 1) * (t?.skills?.[SKID[s]] ?? 1); };
  const xpv = (id, s, manual = true) => { const v = (TUNE()?.xp?.sources?.[id] ?? XP_BASE[id]) * xpMul(s, manual); return v >= 10 ? fmt(v) : String(Math.round(v * 10) / 10); };
  const work = (id, def) => TUNE()?.work?.[id] ?? def;
  const pc = (v) => `${Math.round(v * 1000) / 10}%`;
  const GATE_NAME = { a_helper: 'First Helper', '2nd_helper': 'Second Helper', '3rd_helper': 'Third Helper', skid_loader: 'Skid Loader & Dump Truck', tunnel: 'Tunnelling',
    haul_truck: 'Haul Truck', excavator: 'Excavator', wheel_loader: 'Wheel Loader', bulldozer: 'Bulldozer', drill_rig: 'Drill Rig', blasting: 'Blasting', laser_level: 'Laser Level' };
  const gName = (id) => GATE_NAME[id] || String(id || '').replace(/_/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const reqOf = (g) => g.req || [{ s: g.s, l: g.l, ok: g.ok }];
  const reqText = (g, only) => reqOf(g).filter(r => !only || !r.ok).map(r => `${r.s} ${r.l}`).join(' + ');
  const gateAt = (id, fallback) => { const g = (panelData?.gates || []).find(x => x.n === id); return g ? reqText(g) : fallback; };
  const unitAt = (id, def) => TUNE()?.economy?.units?.[id]?.level ?? def;
  window.QTheme = (t) => {
    if (!t?.ui?.colors) return;
    const r = document.documentElement.style;
    for (const [k, v] of Object.entries(t.ui.colors)) if (/^#[0-9a-f]{6}$/i.test(v)) r.setProperty('--q-' + k.replace('_', '-'), v);
    const p = t.ui.colors.panel || '#000000';
    r.setProperty('--q-panel-rgb', [1, 3, 5].map(i => parseInt(p.slice(i, i + 2), 16)).join(', '));
    r.setProperty('--q-panel-a', String(t.ui.panelAlpha ?? 0.75));
    window.QOpts?.applyPage();
  };
  const mapCol = (k, def) => TUNE()?.ui?.colors?.[k] || def;
  const fmt = (n) => Math.round(n).toLocaleString();
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let last = null, panelData = null;
  // collapsible panes (left dock and chat): open or closed, remembered per browser
  const paneState = (() => { try { return JSON.parse(localStorage.getItem('quarry.panes') || '{}'); } catch (e) { return {}; } })();
  // a closed pane folds to the left into an icon tab; its name (and summary) shows as the tab's tooltip
  const paneTip = (el) => { const ph = el.querySelector('.ph'); if (!ph) return; ph.title = el.classList.contains('closed') ? `${ph.querySelector('.pt')?.textContent || ''}${ph.querySelector('.ps')?.textContent ? ' · ' + ph.querySelector('.ps').textContent : ''} (click to open)` : ''; };
  const setPane = (el, open) => {
    el.classList.toggle('closed', !open);
    el.querySelector('.ph')?.setAttribute('aria-expanded', open ? 'true' : 'false');
    paneTip(el);
    paneState[el.id] = open;
    try { localStorage.setItem('quarry.panes', JSON.stringify(paneState)); } catch (e) {}
    if (el.id === 'chat') document.body.classList.toggle('chat-closed', !open);
    if (el.id === 'chat' && open) { unread = 0; renderChatSum(); scrollChat(); }
  };
  const togglePane = (id) => { const el = $(id); if (el) setPane(el, el.classList.contains('closed')); };


  // ------------------------------------------------------------------ toasts / xp drops
  const IMPORTANT = ['level', 'unlock', 'warn', 'blast', 'ach', 'goal'];
  const toast = (m, kind) => {
    const mode = OPT('toasts', 'all');
    if (mode === 'off' || (mode === 'important' && !IMPORTANT.includes(kind))) return;
    const d = document.createElement('div'); d.className = 'toast ' + (kind || ''); d.textContent = m;
    $('toasts').appendChild(d); setTimeout(() => d.remove(), 6000);
    while ($('toasts').children.length > 5) $('toasts').firstChild.remove();
  };
  const drop = (ev) => {
    if (!OPT('xpDrops', true)) return;
    const d = document.createElement('div'); d.className = 'drop' + (ev.m ? ' m' : '');
    d.innerHTML = `+${ev.v >= 100 ? ev.v.toFixed(0) : ev.v.toFixed(1)} <b>${SK[ev.s]}</b>${ev.m ? ' <small>Manual ×5</small>' : ' <small>Auto</small>'}${ev.w ? `<br><small>${esc(ev.w)}</small>` : ''}`;
    $('xp').appendChild(d); setTimeout(() => d.remove(), 2200);
    while ($('xp').children.length > 6) $('xp').firstChild.remove();
  };
  const bar = (f) => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, f * 100)).toFixed(1)}%"></i></div>`;

  // ------------------------------------------------------------------ on-screen controls (bottom left)
  // Each entry: [keys, label]. Keys are KeyboardEvent.code names, or labels for mouse / ranges.
  const K = (code, cap) => ({ code, cap: cap || code.replace(/^Key|^Digit/, '') });
  const W = K('KeyW'), A = K('KeyA'), S = K('KeyS'), D = K('KeyD'), SPACE = K('Space', 'Space'), E = K('KeyE'), Z = K('KeyZ');
  const MOUSE = { code: 'Mouse0', cap: 'Click' }, RMB = { code: 'Mouse2', cap: 'Right-click' };
  const ARROWS = { kb: [[null, K('ArrowUp', '↑'), null], [K('ArrowLeft', '←'), K('ArrowDown', '↓'), K('ArrowRight', '→')]], off: [0, 0],
    legend: [['← →', 'Turn Camera'], ['↑ ↓', 'Tilt Camera']] };
  // A control entry is either [keys, label] for single keys, or a keyboard cluster { kb: rows, off: per-row stagger
  // (in key widths), legend: [[caps, label]...] } that draws a group of related keys where they sit on the keyboard.
  const WASD = (legend) => ({ kb: [[null, W, null], [A, S, D]], off: [0, 0], legend });
  const CONTROLS = {
    foot: (s) => [
      [[MOUSE], 'Walk to the spot'], [[RMB], 'Actions at the spot'], ARROWS,
      WASD([['W A S D', 'Walk']]), [[K('ShiftLeft', 'Shift')], 'Run'], [[SPACE], 'Jump'], [[E], 'Use / operate'],
      [[K('KeyF')], s.digging ? 'Stop digging' : 'Dig right in front'], [[K('KeyH')], 'Wheel the barrow to the deposit'],
      ...(s.blastOk ? [[[K('KeyB')], 'Charge blast hole'], [[K('KeyX')], 'Fire shot (40 m clear)']] : []),
      [[K('Digit1'), { code: 'Digit5', cap: '5' }], 'Hand tools'],
    ],
    kiosk: () => [ARROWS, [[E], 'Bring out machine'], [[K('KeyQ')], 'Next machine'], [[K('KeyR')], 'Return idle machines'], WASD([['W A S D', 'Walk']])],
    truck: () => [ARROWS, WASD([['W', 'Throttle'], ['S', 'Brake / reverse'], ['A D', 'Steer']]), [[SPACE], 'Brake'],
      [[K('KeyG')], 'Tip load (stopped)'], [[K('KeyP')], 'Autopilot'], [[Z], 'Recover'], [[E], 'Exit cab']],
    exc: () => [ARROWS, 
      WASD([['W S', 'Tracks Forward / Back'], ['A D', 'Pivot']]),
      { kb: [[K('KeyY'), K('KeyU'), K('KeyI'), K('KeyO')], [K('KeyH'), K('KeyJ'), K('KeyK'), K('KeyL')]], off: [0, 0.3],
        legend: [['I K', 'Boom raise / lower'], ['U O', 'Stick'], ['J L', 'Swing'], ['Y H', 'Bucket curl / dump']] },
      [[SPACE], 'Brake'], [[Z], 'Recover'], [[E], 'Exit cab'],
    ],
    dozer: (s) => [ARROWS, WASD([['W S', 'Forward / reverse'], ['A D', 'Steer']]),
      { kb: [s.laser ? [K('KeyR'), K('KeyT')] : [K('KeyR')], [K('KeyF')]], off: [0, 0.3],
        legend: [['R F', 'Blade raise / lower'], ...(s.laser ? [['T', 'Set laser grade']] : [])] },
      [[SPACE], 'Brake'], [[Z], 'Recover'], [[E], 'Exit cab']],
    loader: () => [ARROWS, WASD([['W', 'Throttle'], ['S', 'Brake / reverse'], ['A D', 'Steer']]),
      { kb: [[K('KeyR')], [K('KeyF'), K('KeyG')]], off: [0, 0.3], legend: [['R F', 'Bucket raise / lower'], ['G', 'Dump / load truck']] },
      [[SPACE], 'Brake'], [[Z], 'Recover'], [[E], 'Exit cab']],
    drill: (s) => [ARROWS, WASD([['W S', 'Tram Forward / Back'], ['A D', 'Pivot']]), [[K('KeyF')], s.drilling ? 'Drilling…' : 'Drill 6 m hole'],
      [[SPACE], 'Brake'], [[Z], 'Recover'], [[E], 'Exit cab']],
  };
  const cap = (k, live) => `<kbd ${live ? `data-code="${k.code}"` : ''} class="${k.cap.length > 2 ? 'wide' : ''}${live && held.has(k.code) ? ' on' : ''}">${k.cap}</kbd>`;
  const SMALL = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'or', 'and', 'by', 'for', 'with', 'm', 's']);
  const title = (t) => String(t).replace(/[A-Za-z][a-z']*/g, (w, i) => i && SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1));
  const controlsHtml = (list, live) => list.map((e) => {
    if (Array.isArray(e)) return `<div class="kr"><span class="kc">${e[0].map(k => cap(k, live)).join('')}</span><span class="kl">${title(e[1])}</span></div>`;
    const rows = e.kb.map((r, i) => `<div class="kbr" style="margin-left:${(e.off[i] || 0) * 25}px">${r.map(k => k ? cap(k, live) : '<i class="gap"></i>').join('')}</div>`).join('');
    const leg = e.legend.map(([c, l]) => `<div><b>${c}</b> ${title(l)}</div>`).join('');
    return `<div class="kr kbc"><span class="kc"><span class="kb">${rows}</span></span><span class="kl leg">${leg}</span></div>`;
  }).join('');
  const held = new Set();
  let keysSig = '';
  const renderKeys = (s) => {
    const list = (CONTROLS[s.kind] || CONTROLS.foot)(s);
    const sig = s.kind + JSON.stringify(list.map(r => Array.isArray(r) ? r[1] : r.legend));
    if (sig === keysSig) return;
    keysSig = sig;
    $('keys').innerHTML = controlsHtml(list, true) +
      `<div class="kr dim"><span class="kc"><kbd data-code="Escape" class="wide">Esc</kbd><kbd data-code="Tab" class="wide">Tab</kbd></span><span class="kl">Menu · Skills</span></div>` +
      `<div class="kr dim"><span class="kc"><kbd data-code="KeyM">M</kbd><kbd data-code="KeyN">N</kbd></span><span class="kl">Map Zoom · North Up</span></div>` +
      `<div class="kr dim"><span class="kc"><kbd data-code="KeyV">V</kbd><kbd data-code="KeyC">C</kbd></span><span class="kl">Free Camera · Crew Panel</span></div>` +
      `<div class="kr dim"><span class="kc"><kbd data-code="Enter" class="wide">Enter</kbd></span><span class="kl">Chat</span></div>`;
    $('keySum').textContent = ({ foot: 'On Foot', kiosk: 'Dispatch', truck: 'Haul Truck', exc: 'Excavator', dozer: 'Bulldozer', loader: 'Wheel Loader', drill: 'Drill Rig' })[s.kind] || '';
  };
  const lightKey = (code, on) => {
    if (on) held.add(code); else held.delete(code);
    for (const el of document.querySelectorAll(`#keys kbd[data-code="${code}"]`)) el.classList.toggle('on', on);
  };
  addEventListener('keydown', (e) => lightKey(e.code, true));
  addEventListener('keyup', (e) => lightKey(e.code, false));
  addEventListener('mousedown', (e) => { lightKey('Mouse' + e.button, true); lightKey('Mouse', true); });
  addEventListener('mouseup', (e) => { lightKey('Mouse' + e.button, false); lightKey('Mouse', false); });
  addEventListener('blur', () => { for (const c of [...held]) lightKey(c, false); });

  // ------------------------------------------------------------------ minimap (bottom right)
  const map = { info: null, base: document.createElement('canvas'), ver: -1, zoom: OPT('mapZoom', 1.6), northUp: OPT('mapNorth', false), prev: null, cur: null, view: null, target: null };
  map.base.width = map.base.height = 256;
  const walkTo = (x, z) => { map.target = { x, z, at: performance.now() }; quarryCmd(`act walk ${x.toFixed(2)} 200 ${z.toFixed(2)}`); };
  const ZOOMS = [1.0, 1.6, 2.6, 4.0];
  const MACH = { 0: [5.2, 9.6], 1: [3.4, 6.0], 2: [4.0, 5.6], 3: [3.0, 8.2], 4: [2.8, 7.0] };   // footprint w x l (m) by kind
  const updateBase = (v) => {
    if (v === map.ver || !Module._qc_minimap || !map.info) return;
    map.ver = v;
    const n = map.info?.n || 512, ptr = Module._qc_minimap();
    if (map.base.width !== n) map.base.width = map.base.height = n;
    const img = new ImageData(new Uint8ClampedArray(Module.HEAPU8.buffer, ptr, n * n * 4).slice(), n, n);
    map.base.getContext('2d').putImageData(img, 0, 0);
  };
  const lerpA = (a, b, t) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
  const drawMap = () => {
    requestAnimationFrame(drawMap);
    const cv = $('minimap'); if (!cv || !map.cur || !map.info || !OPT('map', true)) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), size = cv.clientWidth;
    if (cv.width !== Math.round(size * dpr)) { cv.width = cv.height = Math.round(size * dpr); }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // interpolate the 10 Hz snapshots for smooth motion
    const P = map.prev || map.cur, C = map.cur;
    const t = Math.min(1, (performance.now() - C.at) / 100);
    const me = [P.me[0] + (C.me[0] - P.me[0]) * t, P.me[1] + (C.me[1] - P.me[1]) * t, lerpA(P.me[2], C.me[2], t)];
    const h = map.northUp ? Math.PI : lerpA(P.cam, C.cam, t);      // view heading: forward = (sin h, cos h)
    const z = map.zoom, cx = size / 2, cy = size / 2;
    const ch = Math.cos(h), sh = Math.sin(h);
    // world -> screen: right = (-cos h, sin h), up = forward
    const scr = (x, wz) => { const dx = x - me[0], dz = wz - me[1]; return [cx + (-ch * dx + sh * dz) * z, cy + (-sh * dx - ch * dz) * z]; };
    const inf = map.info;
    map.view = { me, ch, sh, z, cx, cy, size };
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath(); ctx.roundRect(0, 0, size, size, 12); ctx.clip();
    ctx.fillStyle = '#3d3a33'; ctx.fillRect(0, 0, size, size);
    // terrain relief, in world space under the view transform
    ctx.save();
    ctx.setTransform(dpr * z * -ch, dpr * z * -sh, dpr * z * sh, dpr * z * -ch, dpr * cx, dpr * cy);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(map.base, inf.x0 - me[0], inf.z0 - me[1]);
    // no fixed road overlay: ramps and haul roads are wherever players cut them, and the relief above (rebuilt
    // from the live terrain every ~0.35 s) shows them, with hachures on ground too steep to drive
    // stockpile yard and equipment lot outlines
    ctx.beginPath(); ctx.arc(inf.yard.c[0] - me[0], inf.yard.c[1] - me[1], inf.yard.r, 0, 2 * Math.PI);
    ctx.setLineDash([2, 1.5]); ctx.strokeStyle = 'rgba(255,214,120,.9)'; ctx.lineWidth = 0.6; ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); inf.lot.forEach(([x, wz], i) => i ? ctx.lineTo(x - me[0], wz - me[1]) : ctx.moveTo(x - me[0], wz - me[1])); ctx.closePath();
    ctx.fillStyle = 'rgba(40,40,44,.35)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 0.5; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    for (const [x, wz] of inf.stalls) { ctx.beginPath(); ctx.arc(x - me[0], wz - me[1], 0.5, 0, 2 * Math.PI); ctx.fill(); }
    // machines: oriented footprints
    for (const [x, wz, yaw, k, flag] of C.m) {
      const [w, l] = MACH[k] || [3, 6];
      ctx.save(); ctx.translate(x - me[0], wz - me[1]); ctx.rotate(-yaw);   // model +z = forward (sin yaw, cos yaw)
      // you, yours, crew, another worker's, free to take out
      ctx.fillStyle = flag === 1 ? '#fff1a8' : flag === 0 ? '#f2b43a' : flag === 2 ? '#e8742e' : flag === 4 ? '#b9bec6' : '#7aa6d8';
      ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 0.45;
      ctx.beginPath(); ctx.rect(-w / 2, -l / 2, w, l); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(-w / 2, l / 2 - l * 0.28, w, l * 0.28);   // cab / front end
      ctx.restore();
    }
    ctx.restore();
    // crew on foot
    for (const [x, wz] of C.c) { const [sx, sy] = scr(x, wz); ctx.beginPath(); ctx.arc(sx, sy, 2.6, 0, 2 * Math.PI); ctx.fillStyle = mapCol('map_core', '#ff8a2a'); ctx.fill(); ctx.strokeStyle = '#000a'; ctx.lineWidth = 1; ctx.stroke(); }
    // other workers on site (shared quarry), with their names
    for (const [x, wz, who] of C.p || []) {
      const [sx, sy] = scr(x, wz);
      ctx.beginPath(); ctx.arc(sx, sy, 4, 0, 2 * Math.PI); ctx.fillStyle = mapCol('map_you', '#35e05a'); ctx.fill(); ctx.strokeStyle = '#000d'; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.font = '700 10px "Saira Semi Condensed", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.85)';
      ctx.strokeText(who, sx, sy - 8); ctx.fillStyle = '#ffffff'; ctx.fillText(who, sx, sy - 8);
    }
    // labels (always upright)
    ctx.font = '600 10px "Saira Semi Condensed", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const label = (x, wz, txt, col) => {
      const [sx, sy] = scr(x, wz); if (sx < -40 || sy < -10 || sx > size + 40 || sy > size + 10) return;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(txt, sx, sy); ctx.fillStyle = col; ctx.fillText(txt, sx, sy);
    };
    if (z >= 1.5) for (const b of inf.yard.bays) label(b.p[0], b.p[1], b.n, '#ffe1a0');
    else label(inf.yard.c[0], inf.yard.c[1], 'Stockpile Yard', '#ffe1a0');
    const lc = inf.lot.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    label(lc[0], lc[1], 'Equipment Lot', '#f4f4f4');
    const ICON = { wash: '≋', kiosk: '◆', office: '▣', fuel: '⛽', bay: '▼', plant: '⚙' };
    for (const p of inf.poi) {
      label(p.p[0], p.p[1], ICON[p.k] || '•', '#bfe3ff');
      if (z >= 1.5) {   // name under the icon when zoomed in
        const [sx, sy] = scr(p.p[0], p.p[1]);
        ctx.font = '500 9px "Saira Semi Condensed", sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.7)';
        ctx.strokeText(p.n, sx, sy + 10); ctx.fillStyle = '#d8ecff'; ctx.fillText(p.n, sx, sy + 10);
        ctx.font = '600 10px "Saira Semi Condensed", sans-serif';
      }
    }
    window.QOps?.mapMarks?.(ctx, scr);
    // where a minimap click sent the worker: a pulsing ring until they get there
    const tg = map.target;
    if (tg && (Math.hypot(tg.x - me[0], tg.z - me[1]) < 1.6 || performance.now() - tg.at > 120000)) map.target = null;
    else if (tg) {
      const [tx, ty] = scr(tg.x, tg.z), ph = ((performance.now() - tg.at) % 1200) / 1200;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tx, ty); ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(255,214,120,.55)'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(tx, ty, 4 + ph * 9, 0, 2 * Math.PI); ctx.strokeStyle = `rgba(255,214,120,${(1 - ph).toFixed(2)})`; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(tx, ty, 3.2, 0, 2 * Math.PI); ctx.fillStyle = '#ffd678'; ctx.fill(); ctx.strokeStyle = '#000c'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    // player arrow
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(h - me[2]);   // heading a appears on screen as (sin(h-a), -cos(h-a))
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.5); ctx.lineTo(-6, 7); ctx.closePath();
    ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.4; ctx.stroke(); ctx.restore();
    ctx.restore();
    // frame, compass, scale bar
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.roundRect(1.5, 1.5, size - 3, size - 3, 11); ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.beginPath(); ctx.roundRect(3.5, 3.5, size - 7, size - 7, 9); ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(232,181,74,.9)'; ctx.lineCap = 'round';
    for (const [x0, y0, dx, dy] of [[7, 7, 1, 1], [size - 7, 7, -1, 1], [7, size - 7, 1, -1], [size - 7, size - 7, -1, -1]]) {
      ctx.beginPath(); ctx.moveTo(x0, y0 + dy * 14); ctx.lineTo(x0, y0); ctx.lineTo(x0 + dx * 14, y0); ctx.stroke();
    }
    ctx.lineCap = 'butt';
    const north = scr(me[0], me[1] - 1000); const ang = Math.atan2(north[1] - cy, north[0] - cx);
    const r = size / 2 - 13, nx = cx + Math.cos(ang) * r, ny = cy + Math.sin(ang) * r;
    ctx.beginPath(); ctx.arc(nx, ny, 9, 0, 2 * Math.PI); ctx.fillStyle = 'rgba(12,14,18,.8)'; ctx.fill();
    ctx.fillStyle = '#ff6a4a'; ctx.font = '700 11px "Saira Semi Condensed", sans-serif'; ctx.fillText('N', nx, ny + 0.5);
    let len = 10; for (const c of [10, 20, 25, 50, 100]) if (c * z <= size * 0.32) len = c;
    ctx.fillStyle = 'rgba(12,14,18,.72)'; ctx.fillRect(10, size - 24, len * z + 34, 16);
    ctx.fillStyle = '#fff'; ctx.fillRect(14, size - 14, len * z, 2); ctx.fillRect(14, size - 18, 1.5, 6); ctx.fillRect(14 + len * z - 1.5, size - 18, 1.5, 6);
    ctx.textAlign = 'left'; ctx.font = '600 10px "Saira Semi Condensed", sans-serif'; ctx.fillText(`${len} m`, 18 + len * z, size - 15);
  };
  requestAnimationFrame(drawMap);
  // click the minimap to walk there (screen -> world is the inverse of scr above)
  const mapEl = $('minimap');
  if (mapEl) {
    mapEl.title = 'Click to walk here';
    mapEl.addEventListener('contextmenu', (e) => e.preventDefault());
    mapEl.addEventListener('click', (e) => {
      const v = map.view, inf = map.info;
      if (!v || !inf || menuOpen || $('editor').style.display === 'block') return;
      if (last?.veh) { toast('Leave the machine first (E), then click the map to walk there.', 'warn'); return; }
      const r = mapEl.getBoundingClientRect();
      const a = (e.clientX - r.left - mapEl.clientLeft - v.cx) / v.z, b = (e.clientY - r.top - mapEl.clientTop - v.cy) / v.z;
      const n = inf.n || 512, clamp = (q, lo) => Math.max(lo + 2, Math.min(lo + n - 2, q));
      const x = clamp(v.me[0] - v.ch * a - v.sh * b, inf.x0), z = clamp(v.me[1] + v.sh * a - v.ch * b, inf.z0);
      walkTo(x, z);
      $('canvas').focus({ preventScroll: true });
    });
  }

  // ------------------------------------------------------------------ settings (graphics)
  const PRESETS = {
    Low: { scale: 0.5, shadow: 1024, tex: '2k' }, Medium: { scale: 0.75, shadow: 2048, tex: '2k' },
    High: { scale: 1, shadow: 2048, tex: '4k' }, Ultra: { scale: 1, shadow: 4096, tex: '4k' },
  };
  // every visitor starts on the Low preset; Graphics changes it (saved per browser)
  const gfx = Object.assign({ preset: 'Low', scale: 0.5, shadow: 1024, tex: '2k', fps: false }, (() => { try { return JSON.parse(localStorage.getItem('quarry.gfx') || '{}'); } catch (e) { return {}; } })());
  // what this page load was started with (boot.js reads the saved settings; URL parameters override them)
  const gfxBoot = () => ({ shadow: window.Module.shadowRes, tex: window.Module.ultra ? '4k' : '2k' });
  const saveGfx = () => { try { localStorage.setItem('quarry.gfx', JSON.stringify(gfx)); } catch (e) {} };
  // the administrator's graphics limits (boot.js reads them from the Control center before the engine starts)
  const limitGfx = () => { window.QLimits?.clamp(gfx); };
  const applyLive = () => { limitGfx(); const q = new URLSearchParams(location.search); if (!q.has('scale') && !q.has('quality')) quarryCmd(`scale ${gfx.scale}`); $('hud').style.display = gfx.fps ? '' : 'none'; };

  // ------------------------------------------------------------------ appearance
  const SKIN = ['#f5ccb0', '#e6b594', '#d19975', '#b5805c', '#946647', '#734d33', '#593b29', '#402b1f'];
  const HAIRC = [[0.06, 0.05, 0.045], [0.23, 0.15, 0.09], [0.40, 0.26, 0.15], [0.50, 0.22, 0.10], [0.76, 0.38, 0.16], [0.78, 0.64, 0.40], [0.93, 0.86, 0.66], [0.62, 0.62, 0.60]]
    .map(c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`);
  const HAIRC_N = ['Black', 'Dark brown', 'Brown', 'Auburn', 'Ginger', 'Dirty blond', 'Platinum', 'Grey'];
  const STYLES = ['None', 'Short', 'Mullet', 'Long', 'Ponytail'];
  // the look is kept in the signed-in account on the site (this browser when standalone); read once the profile is in
  let look = null;
  const LOOK_VERSION = 2;
  const savedLook = () => { const v = window.QSite?.store.get('look'); return v && v.s && (v.v || 1) >= LOOK_VERSION ? v : null; };
  const sendLook = (l) => quarryCmd(`appearance ${l.s} ${l.h} ${l.c}`);
  const lookEditor = (l, onChange) => `
    <h3>Skin Tone</h3><div class="sw">${SKIN.map((c, i) => `<button class="${l.s === i + 1 ? 'sel' : ''}" style="background:${c}" data-k="s" data-v="${i + 1}" title="Tone ${i + 1}"></button>`).join('')}</div>
    <h3>Hairstyle <small>(Worn Under the Hard Hat)</small></h3><div class="opts">${STYLES.map((n, i) => `<button class="${l.h === i ? 'sel' : ''}" data-k="h" data-v="${i}">${n}</button>`).join('')}</div>
    <h3>Hair Colour</h3><div class="sw">${HAIRC.map((c, i) => `<button class="${l.c === i ? 'sel' : ''}" style="background:${c}" data-k="c" data-v="${i}" title="${HAIRC_N[i]}"></button>`).join('')}</div>
    <h3>Turn</h3><div class="opts"><button data-spin="-0.6">⟲ Left</button><button data-spin="0.6">Right ⟳</button></div>`;
  const wireLook = (root, l, rerender) => {
    root.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { l[b.dataset.k] = +b.dataset.v; sendLook(l); rerender(); });
    root.querySelectorAll('[data-spin]').forEach(b => b.onclick = () => quarryCmd(`spin ${b.dataset.spin}`));
  };
  const openEditor = (first) => {
    const l = Object.assign({ s: 3, h: 2, c: 1 }, look || {});
    sendLook(l); quarryCmd('editlook 1'); quarryCmd('pause 1'); document.exitPointerLock?.();
    const ed = $('editor'); ed.style.display = 'block';
    const render = () => {
      ed.innerHTML = `<h2>${first ? 'Welcome to the quarry' : 'Appearance'}</h2><p class="sub">${first ? 'Set up your worker before your first shift. You can change this any time from the menu (Esc → Appearance).' : 'Changes show on your worker right away.'}</p>
        ${lookEditor(l)}<div class="go"><button class="primary" id="edDone">${first ? 'Start shift' : 'Done'}</button></div>`;
      wireLook(ed, l, render);
      $('edDone').onclick = () => {
        l.v = LOOK_VERSION; look = l; window.QSite?.store.set('look', l);
        ed.style.display = 'none'; quarryCmd('editlook 0');
        if (first) quarryCmd('pause 0'); else openMenu('Appearance');
      };
    };
    render();
  };

  // ------------------------------------------------------------------ outfits (vest + reflective trim)
  // Schemes are set in the site's admin console (Quarry outfits); standalone they come from admin.html's copy in this
  // browser (quarry.outfits) or data/outfits.json.
  // They unlock by OVERALL level = average of all 13 skill levels x multiplier (1.3).
  const outfits = { data: null, sel: null, unlockedSeen: null };
  const overall = (lv) => lv.reduce((a, b) => a + b, 0) / lv.length * (outfits.data?.multiplier || 1.3);
  const vestOk = (v, o) => o >= v.level;
  const trimOk = (t, v, o) => {
    if (v.lockTrim) return t.id === v.lockTrim;                 // locked scheme: its own trim, whatever the trim's level
    return o >= t.level && (!t.onlyWith.length || t.onlyWith.includes(v.id));
  };
  const hex = (c) => c.replace('#', '');
  const loadOutfits = async () => {
    let d = window.QSite?.onSite ? window.QSite.profile.outfits : null;
    if (!d && !window.QSite?.onSite) try { d = JSON.parse(localStorage.getItem('quarry.outfits')); } catch (e) {}
    if (!d) { try { d = await (await fetch('data/outfits.json', { cache: 'no-store' })).json(); } catch (e) {} }
    if (!d || !d.vests?.length || !d.trims?.length)
      d = { multiplier: 1.3, vests: [{ id: 'safety-yellow', name: 'Safety Yellow', color: '#ccf21a', level: 0, lockTrim: null }],
            trims: [{ id: 'silver', name: 'Silver reflective', color: '#c8cbcf', level: 0, onlyWith: [] }] };
    d.trims.forEach(t => t.onlyWith = t.onlyWith || []);
    outfits.data = d;
    outfits.sel = window.QSite?.store.get('outfit') || null;
  };
  // keep the selection valid for the player's current overall level and the current schemes; send it to the engine
  const applyOutfit = (o) => {
    const d = outfits.data; if (!d) return;
    const byLevel = (a, b) => a.level - b.level;
    let v = d.vests.find(x => x.id === outfits.sel?.vest && vestOk(x, o)) || [...d.vests].sort(byLevel).find(x => vestOk(x, o)) || d.vests[0];
    const trims = d.trims.filter(t => trimOk(t, v, o));
    let t = trims.find(x => x.id === outfits.sel?.trim) || trims.sort(byLevel)[0] || d.trims[0];
    outfits.sel = { vest: v.id, trim: t.id };
    quarryCmd(`outfit ${hex(v.color)} ${hex(t.color)}`);
  };
  const vestSvg = (v, t, size) => `<svg width="${size}" height="${size}" viewBox="0 0 46 46"><path d="M12 6 L18 6 L23 15 L28 6 L34 6 L40 12 L37 42 L9 42 L6 12 Z" fill="${v}" stroke="#0008"/>
    <rect x="8" y="27" width="30" height="4" fill="${t}"/><rect x="8" y="34" width="30" height="4" fill="${t}"/><rect x="14" y="7" width="4" height="20" fill="${t}"/><rect x="28" y="7" width="4" height="20" fill="${t}"/></svg>`;

  // ------------------------------------------------------------------ skill guides (accurate to the simulation rules)
  const guides = () => [
    { s: 0, how: 'On foot, press <kbd>F</kbd> (or click) on open ground to peg out a 5 × 5 m plot, then stay within 6 m. Each cycle digs one 1 × 1 m cell, one 0.5 m lift at a time. The edge cells stop at 1.5 m and the middle goes to 2.5 m, which leaves benched sides and a stepped way out.',
      xp: `${xpv('hand_dig', 0)} XP per m³ dug.`, speed: `Dig speed = tool speed × (1 + ${pc(work('level_bonus', 0.015))} per Hand Digging level).`,
      notes: ['Shovel and spade: topsoil, dirt, gravel and rubble only.', 'Pick & Mattock breaks limestone by hand; the Pneumatic Jackhammer breaks granite.', 'Finishing a full lift before going deeper earns Safety XP.', `Every machine builds on hand work. The skid loader and dump truck come first, at ${gateAt('skid_loader', 'Hand Digging 10 + Hauling 8 + Safety 4')}; each bigger machine needs several skills (see Unlocks).`] },
    { s: 1, how: 'Walk up to an excavator and press <kbd>E</kbd>. Dig with the boom, stick and bucket, swing over a truck bed and open the bucket to load it.',
      xp: `${xpv('exc_bucket', 1)} XP per m³ in the bucket. Dumping into a truck also gives Loading XP (${xpv('exc_load', 3)} per m³).`, speed: `Hydraulic speed +${pc(work('exc_skill', 0.004))} per Excavation level.`,
      notes: ['From Excavation 25 you can rip solid limestone at 60% speed. Below that, drill and blast it.', 'Granite is always too hard for the bucket. Drill and blast it.', 'Material dropped beside the truck becomes a spill pile on the ground.'] },
    { s: 2, how: 'Drive a haul truck: get it loaded, climb the ramp road to the stockpile yard at the top, stop and tip with <kbd>G</kbd>. Each material goes to its own bay (topsoil, fill dirt, gravel, rock).',
      xp: `${xpv('tip_dump', 2)} XP per m³ tipped in the yard, ${xpv('tip_offsite', 2)} anywhere else. Autopilot loads earn ${xpv('haul_auto', 2, false)} XP per m³ (no manual bonus).`, speed: 'Faster, smoother driving means more loads an hour.',
      notes: ['Take it slow on the ramp. A loaded truck is top-heavy.', '<kbd>Z</kbd> recovers a stuck or tipped truck.', 'Park in the equipment lot when you are done. Your machines are yours alone.'] },
    { s: 3, how: 'Drive the wheel loader into loose material with the bucket low to fill it. Raise it above 2.8 m over a truck bed and press <kbd>G</kbd> to load the truck.',
      xp: `${xpv('loader_bucket', 3)} XP per m³ scooped, plus ${xpv('loader_truck', 3)} XP per m³ loaded into a truck.`, speed: '',
      notes: ['The skid loader tipping into your dump truck trains Loading, which the haul truck, wheel loader and excavator all need.', 'The loader only handles loose material: topsoil, dirt, gravel and blasted rubble.', 'Dumping with <kbd>G</kbd> anywhere but a truck bed leaves a pile on the ground.'] },
    { s: 4, how: 'Drive the dozer with the blade set by <kbd>R</kbd>/<kbd>F</kbd>. It cuts high ground and fills low ground at the blade height as you move.',
      xp: `${xpv('grade', 4)} XP per m³ cut or filled.`, speed: '',
      notes: [`At ${gateAt('laser_level', 'Grading 25 + Surveying 15')} the laser level unlocks. <kbd>T</kbd> locks a target grade and the blade then holds close to it.`, 'When the blade carries too much, it drops a windrow ahead of the machine.'] },
    { s: 5, how: 'Drive the drill rig to the bench and press <kbd>F</kbd> to drill a 6 m blast hole. Keep holes at least 2.5 m apart.',
      xp: `${xpv('drill_hole', 5)} XP per hole.`, speed: `Each hole takes ${work('drill_time', 14)} s ÷ (1 + 2% per Drilling level).`,
      notes: [`Blasting unlocks at ${gateAt('blasting', 'Drilling 12 + Safety 25 + Surveying 12')}.`] },
    { s: 6, how: 'On foot at one of your holes, press <kbd>B</kbd> to charge it. Walk at least 40 m away, then fire the shot with <kbd>X</kbd>.',
      xp: `${xpv('hole_charged', 6)} XP per charged hole and ${xpv('blast_rock', 6)} XP per m³ of rock broken. A safe firing also gives ${xpv('blast_clear', 11)} Safety XP.`, speed: '',
      notes: ['Firing from closer than 40 m is refused.', 'Blasted rock becomes rubble that machines can dig and load.'] },
    { s: 11, how: 'Earned by working safely: finish each lift before digging deeper, complete plots with benched sides and exit steps, and clear the blast zone before firing.',
      xp: `${xpv('lift', 11)} XP per finished lift, ${xpv('plot', 11)} XP per completed plot, ${xpv('blast_clear', 11)} XP per safe firing.`, speed: '', notes: [] },
    { s: 7, how: 'Not trainable by players yet. The road crew keeps the haul road graded and earns this skill for themselves.', xp: '', speed: '', notes: [] },
    { s: 10, how: `Right-click the ground and choose <b>Take a core sample</b>. Your worker drills a core and logs every layer down to ${work('core_depth', 36)} m: soil, limestone, granite, and the valuable ones, marble and copper ore.`,
      xp: `${xpv('core', 10)} XP per core, ${xpv('core_ore', 10)} more when it finds copper ore and ${xpv('core_marble', 10)} for marble.`, speed: '',
      notes: ['Marble lenses sit in the limestone 9 to 30 m down. Copper veins run below 14 m, richest in granite.', 'Cores show on the minimap: gold for ore, white for marble, grey for nothing worth chasing.', 'Tunnels and dug ground show in the log as voids.'] },
    { s: 12, how: `From ${gateAt('tunnel', 'Hand Digging 22 + Safety 10')}, right-click a rock face and choose <b>Drive a tunnel into this face</b>, or right-click open ground and choose <b>Drive a decline down from here</b> (1 in 4). Your worker works the face with pick and shovel and the spoil goes into the barrows like any other dig. Every ${work('arch_every', 2)} m of new roof needs a steel support arch (<kbd>G</kbd> or right-click → Set a support arch) before the face may advance.`,
      xp: `${xpv('tunnel_round', 12)} XP per m³ brought down at the face, ${xpv('arch_tunnel', 12)} XP per arch set, and Safety XP for every arch.`, speed: `Each round takes ${work('round_time', 1.6)} s ÷ tool speed ÷ (1 + ${pc(work('level_bonus', 0.015))} per Tunnelling level), half as long again in limestone and twice as long in granite or ore.`,
      notes: ['Use a core sample first: tunnel to the copper ore or marble instead of digging the whole hill out.', 'Every other arch carries a mine lamp, and your headlamp lights the face. Underground the sky light fades out.', 'Helpers follow you in through the portal with their barrows. The skid loader and dump truck stay outside.', 'Arches and lamps are shared: everyone sees them and they stay when you leave.'] },
    { s: 8, how: 'Not available yet: rail haulage is still being built.', xp: '', speed: '', notes: [] },
    { s: 9, how: 'Everything you tip in the deposit goes on your stockpile (your company\'s if you are in one). The processing plant beside the yard crushes, screens and sorts it into products that sell at the day\'s market price. Open the <b>Plant</b> pane to watch it, sell the output and buy new plant units.',
      xp: `${xpv('plant_output', 9, false)} XP per m³ the plant processes, shared between the crew on site, plus XP for every sale.`, speed: 'The cone crusher and the second line each speed the plant up.',
      notes: [`Cone crusher at Conveyors ${unitAt('cone', 8)}, screen deck ${unitAt('screen', 15)}, wash plant ${unitAt('wash', 22)}, block saw ${unitAt('saw', 30)}, flotation cells ${unitAt('flotation', 45)}, second line ${unitAt('line2', 60)}.`, 'Copper ore and marble are worth far more once the flotation cells and block saw are in.', 'In a company only the owner buys plant units; everyone\'s loads and sales go to the shared bank.'] },
  ];
  const MILESTONES = [2, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 99];

  // ------------------------------------------------------------------ general guide (every machine and method)
  const LOT = 'Machines are parked in the Equipment Lot beside the site office. Walk to the Dispatch Station (◆ on the minimap) and press <kbd>E</kbd> to bring one out (<kbd>Q</kbd> picks the next machine), or walk up to a free machine in the lot and press <kbd>E</kbd> or right-click it → Operate. It stays yours while you use it; press <kbd>R</kbd> at the Dispatch Station to return it to the lot.';
  const machineGuide = () => [
    { id: 'hand', n: 'Shovel & Wheelbarrow', icon: 0, gates: [],
      what: 'Your first tools. Each shovel stroke takes a slice off the ground in front of you and goes into your wheelbarrow; wheel full barrows to the deposit in the stockpile yard.',
      where: 'Every worker starts with a round-point shovel and a wheelbarrow. The barrow stays wherever you left it: press <kbd>F</kbd> or right-click the ground → Dig Here and your worker fetches it first. Better hand tools unlock with Hand Digging (see Hand Equipment below).',
      controls: [[[MOUSE], 'Walk to the spot'], [[RMB], 'Actions at the spot'], [[K('KeyF')], 'Dig right in front'], [[K('KeyH')], 'Wheel the barrow to the deposit'], [[K('Digit1'), { code: 'Digit5', cap: '5' }], 'Hand tools']] },
    { id: 'helpers', n: 'Helpers', icon: 0, gates: ['a_helper', '2nd_helper', '3rd_helper'],
      what: 'Up to three helpers push their own barrows to your dig, take every other shovel load and wheel full barrows to the deposit for you.',
      where: 'The first helper arrives on their own when you reach the level shown. Hire the second and third by right-clicking the ground → Hire a Helper.',
      controls: [[[RMB], 'Hire a helper'], [[K('KeyC')], 'Show the crew list']] },
    { id: 'skid', n: 'Skid Loader & Dump Truck', icon: 3, gates: ['skid_loader'],
      what: 'The first machines. The skid loader takes your shovel loads straight into its bucket and tips them into the dump truck, which carries full loads to the deposit. This trains Loading, which the bigger machines need.',
      where: 'You don\'t fetch these. Once unlocked, the skid loader drives to your dig and parks beside you, and the dump truck parks behind the dig. They work alongside you automatically.',
      controls: [[[K('KeyF')], 'Dig: the spoil goes into the skid loader'], [[K('KeyC')], 'Crew list shows what they are doing']] },
    { id: 'tunnel', n: 'Tunnelling', icon: 12, gates: ['tunnel'],
      what: 'Drive tunnels into rock faces or declines down from open ground to reach marble and copper ore without digging the whole hill out.',
      where: 'Right-click a rock face → Drive a Tunnel Into This Face, or right-click open ground → Drive a Decline Down From Here. Every 2 m of new roof needs a support arch before the face can advance.',
      controls: [[[RMB], 'Start or carry on a drive'], [[K('KeyG')], 'Set a support arch'], [[K('KeyH')], 'Wheel the barrow out']] },
    { id: 'haul_truck', n: 'Haul Truck', icon: 2, gates: ['haul_truck'], lot: true,
      what: 'Carries big loads from the excavator or wheel loader to the stockpile yard and tips them in the right bay (topsoil, fill dirt, gravel or rock).',
      where: LOT, controls: CONTROLS.truck() },
    { id: 'wheel_loader', n: 'Wheel Loader', icon: 3, gates: ['wheel_loader'], lot: true,
      what: 'Scoops loose material (topsoil, dirt, gravel and blasted rubble) and loads it into haul trucks.',
      where: LOT, controls: CONTROLS.loader() },
    { id: 'excavator', n: 'Excavator', icon: 1, gates: ['excavator'], lot: true,
      what: 'Digs with its boom, stick and bucket and loads trucks. From Excavation 25 it can rip solid limestone; granite always needs drilling and blasting.',
      where: LOT, controls: CONTROLS.exc() },
    { id: 'bulldozer', n: 'Bulldozer', icon: 4, gates: ['bulldozer'], lot: true,
      what: 'Cuts high ground and fills low ground at the blade height as it moves. Trains Grading.',
      where: LOT, controls: CONTROLS.dozer({ laser: true }) },
    { id: 'drill_rig', n: 'Drill Rig', icon: 5, gates: ['drill_rig'], lot: true,
      what: 'Drills 6 m blast holes into rock. Keep holes at least 2.5 m apart. Trains Drilling.',
      where: LOT, controls: CONTROLS.drill({}) },
    { id: 'blasting', n: 'Blasting', icon: 6, gates: ['blasting'],
      what: 'Charges the holes you drilled and fires the shot, breaking solid rock into rubble that machines can dig and load.',
      where: 'On foot, at a hole you drilled with the drill rig. Walk at least 40 m away before firing.',
      controls: [[[K('KeyB')], 'Charge the blast hole'], [[K('KeyX')], 'Fire the shot (40 m clear)']] },
    { id: 'laser_level', n: 'Laser Level', icon: 4, gates: ['laser_level'],
      what: 'Locks a target grade so the bulldozer blade holds close to it for flat, even ground.',
      where: 'Built into the bulldozer once unlocked. Take a bulldozer out from the Equipment Lot and press <kbd>T</kbd> to set the grade.',
      controls: [[[K('KeyT')], 'Set the laser grade'], [[K('KeyR'), K('KeyF')], 'Blade raise / lower']] },
  ];
  let guideMachine = null;
  const machineReqs = (d, m) => m.gates.map((id) => { const g = d.gates.find((x) => x.n === id); return g ? { id, ok: g.ok, req: reqOf(g) } : null; }).filter(Boolean);
  const machineOk = (d, m) => machineReqs(d, m).every((g) => g.ok);
  const skillLevel = (d, name) => d.skills.find((k) => k.n === name)?.l ?? 0;
  const statusBadge = (ok) => `<span class="mst ${ok ? 'ok' : ''}">${ok ? 'Unlocked' : 'Locked'}</span>`;
  const renderGuide = (B, d) => {
    const list = machineGuide();
    const m = list.find((x) => x.id === guideMachine);
    if (!m) {
      B.innerHTML = `<h2>General Guide <small>Machines, Levels & Controls</small></h2>
        <p class="sub">The levels you need before you can use each machine and method. Click any of them to see what you need, where to get it and its controls.</p>
        <div class="mg">${list.map((x) => {
          const rq = machineReqs(d, x);
          const line = rq.length ? rq.map((g) => (rq.length > 1 ? `${gName(g.id)}: ` : '') + g.req.map((r) => `${r.s} ${r.l}`).join(' + ')).join('<br>') : 'Available from the start';
          return `<button class="mgc" data-m="${x.id}">${iconSpan(x.icon)}<span><b>${x.n}</b><span class="rq">${line}</span></span>${statusBadge(machineOk(d, x))}</button>`;
        }).join('')}</div>
        <h2 style="margin-top:22px">Hand Equipment</h2>
        <table class="mgt">${d.tools.map((t) => `<tr class="${t.ok ? 'ok' : ''}"><td>${t.ok ? '✔' : '🔒'}</td><td><b>${esc(t.n)}</b></td><td>${t.s} ${t.l}</td><td class="dim">${esc(t.p)}</td></tr>`).join('')}</table>
        <p class="dim">Equip unlocked hand tools from the Unlocks tab or with the number keys.</p>`;
      B.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => { guideMachine = b.dataset.m; renderMenu(); B.scrollTop = 0; });
      return;
    }
    const rq = machineReqs(d, m);
    const need = rq.length ? rq.map((g) => `<div>${rq.length > 1 ? `<b>${gName(g.id)}</b>` : ''}${g.req.map((r) => `<div class="${r.ok ? 'ok' : ''}">${r.ok ? '✔' : '○'} ${r.s} Level ${r.l} <small class="dim">(You: ${skillLevel(d, r.s)})</small></div>`).join('')}</div>`).join('')
      : '<div class="ok">✔ Nothing: every worker starts with these.</div>';
    const kiosk = map.info?.poi?.find((p) => p.k === 'kiosk');
    B.innerHTML = `<div class="mgd"><button class="back" id="mgBack">← All Machines</button>
      <h2>${iconSpan(m.icon)}${m.n}${statusBadge(machineOk(d, m))}</h2>
      <p>${m.what}</p>
      <h3>What You Need</h3><div class="rql">${need}</div>
      <h3>Where to Get It</h3><p>${m.where}</p>
      ${m.lot && kiosk ? '<button class="primary" id="mgWalk">Walk to the Dispatch Station</button>' : ''}
      <h3>Controls</h3><div class="ctl">${controlsHtml(m.controls, false)}</div></div>`;
    $('mgBack').onclick = () => { guideMachine = null; renderMenu(); };
    if ($('mgWalk')) $('mgWalk').onclick = () => {
      closeMenu();
      if (last?.veh) toast('Leave the machine first (E), then walk to the Dispatch Station.', 'warn');
      else {
        const me = map.cur?.me || kiosk.p, dx = me[0] - kiosk.p[0], dz = me[1] - kiosk.p[1], l = Math.hypot(dx, dz) || 1;
        walkTo(kiosk.p[0] + dx / l * 3, kiosk.p[1] + dz / l * 3);
      }
    };
  };

  // ------------------------------------------------------------------ pause menu
  const TABS = ['Skills', 'General Guide', 'Skill Guides', 'Goals', 'Achievements', 'Unlocks', 'Outfit', 'Crew', 'Controls', 'Appearance', 'Graphics', 'Options'];
  let menuOpen = false, menuAt = 0, tab = 'Skills', guideSkill = 0, ignoreUnlock = false;
  const openMenu = (t) => {
    if (t) tab = t;
    menuOpen = true; menuAt = performance.now(); $('menu').style.display = 'grid';
    quarryCmd('pause 1'); quarryCmd('panel');
    if (document.pointerLockElement) { ignoreUnlock = true; document.exitPointerLock(); }
    renderMenu();
  };
  const closeMenu = () => {
    menuOpen = false; $('menu').style.display = 'none'; quarryCmd('pause 0');
  };
  const reloadNeeded = () => gfx.shadow !== gfxBoot().shadow || gfx.tex !== gfxBoot().tex;
  const renderMenu = () => {
    if (!menuOpen) return;
    const d = panelData;
    $('mtabs').innerHTML = TABS.map(t => `<button class="${t === tab ? 'sel' : ''}" data-tab="${t}">${t}</button>`).join('') +
      `<div class="grow"></div><button class="primary" id="resume">Resume <small>Esc</small></button>`;
    $('mtabs').querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; renderMenu(); });
    $('resume').onclick = closeMenu;
    const B = $('mbody');
    const need = !d && ['Skills', 'General Guide', 'Goals', 'Achievements', 'Unlocks', 'Crew', 'Skill Guides'].includes(tab);
    if (need) { B.innerHTML = '<p class="sub">Loading…</p>'; return; }
    if (tab === 'Skills') {
      B.innerHTML = `<h2>Skills <small>Total Level ${d.total}</small></h2><div class="grid2">` + d.skills.map((k, i) => {
        const f = k.l >= 99 ? 1 : (k.xp - k.cur) / Math.max(1, k.next - k.cur);
        return `<div class="sk ${k.live ? '' : 'off'}" data-g="${i}"><div>${iconSpan(i)}<b>${k.n}</b> ${k.live ? '' : '<small class="dim">(Coming Online)</small>'}<br><small class="dim">${k.d}</small></div><div class="lv">${k.l}</div>
          <div><div class="pb"><i style="width:${(f * 100).toFixed(1)}%"></i></div><small class="dim">${fmt(k.xp)} XP${k.l < 99 ? ' · ' + fmt(k.next - k.xp) + ' to Level ' + (k.l + 1) : ' · MAX'}</small></div></div>`;
      }).join('') + `</div><p class="sub">Click a skill for its guide. Manual work earns ×${xpMul(0) / xpMul(0, false) || 5} the XP of machines on autopilot. Leaderboards rank players only (the crew earns 3× XP and never appears on highscores).</p>`;
      B.querySelectorAll('[data-g]').forEach(el => el.onclick = () => { guideSkill = +el.dataset.g; tab = 'Skill Guides'; renderMenu(); });
    } else if (tab === 'General Guide') {
      renderGuide(B, d);
    } else if (tab === 'Skill Guides') {
      const GUIDES = guides(), g = GUIDES.find(x => x.s === guideSkill) || GUIDES[0], k = d.skills[g.s];
      const unl = [
        ...d.gates.flatMap(x => reqOf(x).filter(r => r.s === SK[g.s]).map(r => { const other = reqOf(x).filter(o => o !== r).map(o => `${o.s} ${o.l}`).join(' + '); return { l: r.l, t: `Unlocks ${gName(x.n)}${other ? ` <small class="dim">With ${other}</small>` : ''}`, ok: x.ok }; })),
        ...d.tools.filter(x => x.s === SK[g.s]).map(x => ({ l: x.l, t: `${x.n}: ${x.p}`, ok: x.ok })),
        ...d.cos.filter(x => x.s === SK[g.s]).map(x => ({ l: x.l, t: `${x.type ? 'Outfit' : 'Vehicle Skin'}: ${x.n}`, ok: x.ok })),
        ...(g.s === 1 ? [{ l: 25, t: 'Rip solid limestone with the bucket', ok: k.l >= 25 }] : []),
      ].sort((a, b) => a.l - b.l);
      B.innerHTML = `<div class="guide"><div class="glist">${GUIDES.map(x => `<button class="${x.s === g.s ? 'sel' : ''} ${d.skills[x.s].live ? '' : 'off'}" data-s="${x.s}"><em class="gn">${iconSpan(x.s)}${SK[x.s]}</em><span>${d.skills[x.s].l}</span></button>`).join('')}</div>
        <div class="gbody"><h2>${iconSpan(g.s)}${SK[g.s]} <small>Level ${k.l} · ${fmt(k.xp)} XP</small></h2>
        <h3>How to Train</h3><p>${g.how}</p>${g.xp ? `<h3>Experience</h3><p>${g.xp}</p>` : ''}${g.speed ? `<p class="dim">${g.speed}</p>` : ''}
        ${g.notes.length ? `<h3>Tips</h3><ul>${g.notes.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}
        ${unl.length ? `<h3>Unlocks</h3><table class="ut">${unl.map(u => `<tr class="${u.ok ? 'ok' : ''}"><td>${u.ok ? '✔' : u.l}</td><td>${u.t}</td></tr>`).join('')}</table>` : ''}
        <h3>XP Required</h3><table class="xt"><tr>${MILESTONES.map(l => `<th>${l}</th>`).join('')}</tr><tr>${MILESTONES.map(l => `<td class="${k.l >= l ? 'ok' : ''}">${xpFor(l) >= 1000 ? (xpFor(l) / 1000).toFixed(xpFor(l) >= 100000 ? 0 : 1) + 'k' : xpFor(l)}</td>`).join('')}</tr></table>
        ${(() => { const c = TUNE()?.xp?.curve; return !c || (c.linear === 60 && c.coef === 7 && c.power === 2.47); })() ? `<p class="dim">Pacing: about half an hour of hands-on work reaches level 10, a long weekend reaches 30, and level 99 is roughly a hundred hours in one skill. There is no wall at the top. Better tools and per-level speed bonuses keep the climb steady.</p>` : ''}</div></div>`;
      B.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { guideSkill = +b.dataset.s; renderMenu(); });
    } else if (tab === 'Goals') {
      B.innerHTML = `<h2>Daily Goals <small>New Set Every Day</small></h2>` + d.goals.map(g => `<div class="goal ${g.done ? 'ok' : ''}"><div>${g.done ? '✔' : '○'} ${esc(g.d)}</div>
        <div class="pb"><i style="width:${(100 * Math.min(1, g.p / g.t)).toFixed(1)}%"></i></div><small class="dim">${Math.floor(g.p)} / ${g.t}${g.done ? ' · Bonus XP Paid' : ''}</small></div>`).join('') +
        `<p class="sub">Each completed goal pays a bonus of 15% of the XP for your next level in that skill (minimum 250 XP).</p>
         <h2 style="margin-top:22px">Next Milestones</h2>` +
        d.skills.filter(k => k.live && k.l < 99).sort((a, b) => (a.next - a.xp) - (b.next - b.xp)).slice(0, 5)
          .map(k => `<div class="it">${k.n} → Level ${k.l + 1} <small class="dim">${fmt(k.next - k.xp)} XP to go</small></div>`).join('') +
        [...d.gates, ...d.tools].filter(x => !x.ok).slice(0, 4).map(x => `<div class="it">🔒 ${gName(x.n)} <small class="dim">Needs ${x.req ? reqText(x, true) : `${x.s} ${x.l}`}</small></div>`).join('');
    } else if (tab === 'Achievements') {
      const got = d.ach.filter(a => a.ok).length;
      B.innerHTML = `<h2>Achievements <small>${got} / ${d.ach.length}</small></h2><div class="grid2">` +
        d.ach.map(a => `<div class="ach ${a.ok ? 'ok' : ''}"><span>${a.ok ? '🏆' : '🔒'}</span><div><b>${esc(a.n)}</b><br><small class="dim">${esc(a.d)}</small></div></div>`).join('') + '</div>';
    } else if (tab === 'Unlocks') {
      const gates = d.gates.map(g => `<div class="it ${g.ok ? '' : 'no'}">${g.ok ? '🔓' : '🔒'} ${gName(g.n)}<br><small class="dim">${reqOf(g).map(r => `${r.ok ? '✔' : '○'} ${r.s} ${r.l}`).join(' · ')}</small></div>`).join('');
      const tools = d.tools.map((t, i) => `<div class="it ${t.ok ? '' : 'no'}">${t.n} ${t.eq ? '<span class="eq">Equipped</span>' : t.ok ? `<button data-cmd="tool ${i}">Equip</button>` : ''}<br><small class="dim">${t.s} ${t.l} · ${t.p}</small></div>`).join('');
      const cos = d.cos.map((c, i) => `<div class="it ${c.ok ? '' : 'no'}">${c.type ? 'Outfit' : 'Vehicle Skin'}: ${c.n} ${c.eq ? '<span class="eq">In Use</span>' : c.ok ? `<button data-cmd="cosmetic ${i}">Use</button>` : ''}<br><small class="dim">${c.s} ${c.l}</small></div>`).join('');
      B.innerHTML = `<div class="cols3"><div><h2>Machines & Methods</h2>${gates}</div><div><h2>Hand Equipment</h2>${tools}</div><div><h2>Vehicle Skins</h2>${cos}<p class="dim">Clothing colours unlock by overall level: see the Outfit tab.</p></div></div>`;
      B.querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => { quarryCmd(b.dataset.cmd); quarryCmd('panel'); });
    } else if (tab === 'Crew') {
      B.innerHTML = `<h2>Crew <small>Work at 1/4 of a Player's Rate</small></h2>` + d.crew.map(c => `<div class="it"><b>${esc(c.n)}</b>, ${esc(c.r)} <small class="dim">Total Level ${c.tot}</small><br><small class="dim">${esc(c.t)}</small></div>`).join('');
    } else if (tab === 'Controls') {
      const sec = (t, k) => `<div><h3>${t}</h3>${controlsHtml(CONTROLS[k]({ blastOk: true, laser: true }), false)}</div>`;
      B.innerHTML = `<h2>Controls</h2><div class="cols3 ctl">${sec('On Foot', 'foot')}${sec('Dispatch Station', 'kiosk')}${sec('Haul Truck', 'truck')}${sec('Excavator', 'exc')}${sec('Bulldozer', 'dozer')}${sec('Wheel Loader', 'loader')}${sec('Drill Rig', 'drill')}
        <div><h3>General</h3><div class="kr"><span class="kc"><kbd class="wide">Esc</kbd></span><span class="kl">Menu / pause</span></div><div class="kr"><span class="kc"><kbd class="wide">Tab</kbd></span><span class="kl">Skills</span></div>
        <div class="kr"><span class="kc"><kbd>M</kbd></span><span class="kl">Minimap zoom</span></div><div class="kr"><span class="kc"><kbd>N</kbd></span><span class="kl">Minimap north-up / heading-up</span></div>
        <div class="kr"><span class="kc"><kbd>V</kbd></span><span class="kl">Free camera</span></div><div class="kr"><span class="kc"><kbd>C</kbd></span><span class="kl">Show / hide crew list</span></div><div class="kr"><span class="kc"><kbd>🖱</kbd></span><span class="kl">Look · Mouse Wheel Zooms</span></div></div></div>`;
    } else if (tab === 'Outfit') {
      const d = outfits.data, o = overall(last?.lv || Array(SK.length).fill(1));
      if (!d) { B.innerHTML = '<p class="sub">Loading…</p>'; return; }
      const v = d.vests.find(x => x.id === outfits.sel?.vest) || d.vests[0], tr = d.trims.find(x => x.id === outfits.sel?.trim) || d.trims[0];
      B.innerHTML = `<div class="outfit"><div class="opv">${vestSvg(v.color, tr.color, 150)}<div><b>${esc(v.name)}</b><br><span class="dim">${esc(tr.name)} trim</span></div></div><div>
        <h2>Outfit <small>Overall Level ${o.toFixed(1)}</small></h2>
        <p class="sub">Your overall level is the average of all 13 skill levels × ${d.multiplier}. Colours unlock as it rises, and changing outfit is optional. Some schemes come with their own trim and can't be mixed.</p>
        <h3>Vest</h3><div class="ofl">${d.vests.map(x => { const ok = vestOk(x, o); const lt = x.lockTrim && d.trims.find(t => t.id === x.lockTrim);
          return `<button class="${x.id === v.id ? 'sel' : ''} ${ok ? '' : 'lock'}" ${ok ? `data-vest="${esc(x.id)}"` : 'disabled'}>${vestSvg(x.color, lt ? lt.color : tr.color, 46)}<span>${esc(x.name)}</span><small>${ok ? (lt ? 'Fixed Trim' : '&nbsp;') : '🔒 Overall ' + x.level}</small></button>`; }).join('')}</div>
        <h3>Reflective trim ${v.lockTrim ? '<small>Fixed for This Vest</small>' : ''}</h3><div class="ofl">${d.trims.map(x => { const ok = trimOk(x, v, o);
          const why = v.lockTrim ? 'Not With This Vest' : o < x.level ? '🔒 Overall ' + x.level : 'Not With This Vest';
          return `<button class="${x.id === tr.id ? 'sel' : ''} ${ok ? '' : 'lock'}" ${ok ? `data-trim="${esc(x.id)}"` : 'disabled'}>${vestSvg(v.color, x.color, 46)}<span>${esc(x.name)}</span><small>${ok ? '&nbsp;' : why}</small></button>`; }).join('')}</div></div></div>`;
      const pick = () => { window.QSite?.store.set('outfit', outfits.sel); applyOutfit(o); renderMenu(); };
      B.querySelectorAll('[data-vest]').forEach(b => b.onclick = () => { outfits.sel = { vest: b.dataset.vest, trim: outfits.sel?.trim }; pick(); });
      B.querySelectorAll('[data-trim]').forEach(b => b.onclick = () => { outfits.sel = { vest: outfits.sel.vest, trim: b.dataset.trim }; pick(); });
    } else if (tab === 'Appearance') {
      B.innerHTML = `<h2>Appearance</h2><p class="sub">Opens the editor with the camera on your worker's face.</p><button class="primary" id="openEd">Edit Face & Hair</button>`;
      $('openEd').onclick = () => { menuOpen = false; $('menu').style.display = 'none'; openEditor(false); };
    } else if (tab === 'Options') {
      if (window.QOpts) QOpts.render(B); else B.innerHTML = '<p class="sub">Options are not available.</p>';
    } else if (tab === 'Graphics') {
      const rs = window.quarryStats?.res || '';
      const L = window.QLimits;
      limitGfx();
      if (L?.locked) {
        B.innerHTML = `<h2>Graphics</h2><p class="sub">Graphics are set for everyone by the library: ${gfx.preset} preset, ${Math.round(gfx.scale * 100)}% resolution${rs ? ` · ${rs}` : ''}.</p>
          <h3>Overlay</h3><div class="opts"><button class="${gfx.fps ? 'sel' : ''}" id="gFps">Frame-Rate Counter ${gfx.fps ? 'On' : 'Off'}</button></div>`;
        $('gFps').onclick = () => { gfx.fps = !gfx.fps; saveGfx(); applyLive(); renderMenu(); };
        return;
      }
      B.innerHTML = `<h2>Graphics</h2>
        <h3>Quality Preset</h3><div class="opts">${Object.keys(PRESETS).filter(p => !L || L.presets.includes(p)).map(p => `<button class="${gfx.preset === p ? 'sel' : ''}" data-p="${p}">${p}</button>`).join('')}<button class="${gfx.preset === 'Custom' ? 'sel' : ''}" disabled>Custom</button></div>
        <h3>Render Resolution <small>${Math.round(gfx.scale * 100)}% · ${rs}</small></h3>
        <input type="range" id="gScale" min="0.4" max="${L?.scaleMax ?? 1}" step="0.05" value="${gfx.scale}"><p class="dim">Applies instantly. Lower it if the frame rate drops; the image is upscaled to your screen.</p>
        <h3>Shadow Quality</h3><div class="opts">${[[1024, 'Low (1K)'], [2048, 'High (2K)'], [4096, 'Ultra (4K)']].filter(([v]) => v <= (L?.shadowMax ?? 4096)).map(([v, n]) => `<button class="${gfx.shadow === v ? 'sel' : ''}" data-sh="${v}">${n}</button>`).join('')}</div>
        <h3>Texture Quality</h3><div class="opts">${[['2k', '2K (Less Video Memory)'], ['4k', '4K Scans']].filter(([v]) => v === '2k' || L?.texMax !== '2k').map(([v, n]) => `<button class="${gfx.tex === v ? 'sel' : ''}" data-tx="${v}">${n}</button>`).join('')}</div>
        <h3>Overlay</h3><div class="opts"><button class="${gfx.fps ? 'sel' : ''}" id="gFps">Frame-Rate Counter ${gfx.fps ? 'On' : 'Off'}</button></div>
        ${reloadNeeded() ? `<div class="reload"><span>Shadow and texture quality apply when the page reloads. Your progress is saved first.</span><button class="primary" id="gReload">Apply & Reload</button></div>` : ''}`;
      B.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { Object.assign(gfx, PRESETS[b.dataset.p], { preset: b.dataset.p }); saveGfx(); applyLive(); renderMenu(); });
      $('gScale').oninput = (e) => { gfx.scale = +e.target.value; gfx.preset = 'Custom'; saveGfx(); applyLive(); };
      $('gScale').onchange = () => renderMenu();
      B.querySelectorAll('[data-sh]').forEach(b => b.onclick = () => { gfx.shadow = +b.dataset.sh; gfx.preset = 'Custom'; saveGfx(); renderMenu(); });
      B.querySelectorAll('[data-tx]').forEach(b => b.onclick = () => { gfx.tex = b.dataset.tx; gfx.preset = 'Custom'; saveGfx(); renderMenu(); });
      $('gFps').onclick = () => { gfx.fps = !gfx.fps; saveGfx(); applyLive(); renderMenu(); };
      if ($('gReload')) $('gReload').onclick = () => { quarryCmd('save'); setTimeout(() => location.reload(), 150); };
    }
  };
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement) return;
    if (ignoreUnlock) { ignoreUnlock = false; return; }
    // Esc while the mouse is captured: the browser releases the pointer and swallows the key, so open the menu here
    if (!menuOpen && $('editor').style.display !== 'block' && last && last.kind) openMenu();
  });

  // ------------------------------------------------------------------ mouse: click to walk, right-click for actions
  const cv = $('canvas');
  const ctxEl = document.createElement('div');
  ctxEl.id = 'ctx'; document.body.appendChild(ctxEl);
  const hideCtx = () => { ctxEl.style.display = 'none'; };
  let ctxAt = [0, 0];
  const blocked = () => menuOpen || $('editor').style.display === 'block';
  const ndc = (e) => {
    const r = cv.getBoundingClientRect();
    return `${(((e.clientX - r.left) / r.width) * 2 - 1).toFixed(4)} ${(1 - ((e.clientY - r.top) / r.height) * 2).toFixed(4)} ${(r.width / r.height).toFixed(4)}`;
  };
  cv.addEventListener('mousedown', (e) => {
    hideCtx();
    if (e.button === 0) map.target = null;
    if (e.button === 0 && !blocked() && OPT('clickWalk', true)) quarryCmd(`goto ${ndc(e)}`);
  });
  cv.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (blocked()) return;
    ctxAt = [e.clientX, e.clientY];
    quarryCmd(`ctx ${ndc(e)}`);
  });
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && ctxEl.style.display === 'block') { hideCtx(); e.stopImmediatePropagation(); } }, true);
  const showCtx = (d) => {
    if (!d.o || !d.o.length) { hideCtx(); return; }
    ctxEl.innerHTML = d.o.map(o => o.id === '!' ? `<div class="off">${esc(o.t)}</div>` : `<button data-id="${esc(o.id)}">${esc(o.t)}</button>`).join('');
    ctxEl.style.display = 'block';
    const w = ctxEl.offsetWidth, h = ctxEl.offsetHeight;
    ctxEl.style.left = Math.min(ctxAt[0], innerWidth - w - 8) + 'px';
    ctxEl.style.top = Math.min(ctxAt[1], innerHeight - h - 8) + 'px';
    ctxEl.querySelectorAll('button').forEach(b => b.onclick = () => { hideCtx(); quarryCmd(`act ${b.dataset.id} ${d.p.join(' ')}`); });
  };

  // ------------------------------------------------------------------ skills panel (left dock)
  let skillsSig = '', crewHtml = '', skillPoll = 0;
  const skillFrac = (i) => {
    const k = panelData?.skills?.[i];
    if (!k) return null;
    return k.l >= 99 ? 1 : Math.max(0, Math.min(1, (k.xp - k.cur) / Math.max(1, k.next - k.cur)));
  };
  const renderSkills = (lv, o, total) => {
    if (!$('pSkills').classList.contains('closed') && performance.now() - skillPoll > 2500 && !menuOpen) { skillPoll = performance.now(); quarryCmd('panel'); }
    const fr = SK.map((_, i) => skillFrac(i));
    const sig = lv.join(',') + '|' + fr.map(f => f == null ? '-' : f.toFixed(3)).join(',') + '|' + total;
    $('skSum').textContent = `Overall ${o.toFixed(1)}`;
    if (sig === skillsSig) return;
    skillsSig = sig;
    const live = (i) => panelData?.skills?.[i] ? panelData.skills[i].live : i !== 8;
    $('skillsBody').innerHTML = GROUPS.map(([g, list]) => `<div class="skg">${g}</div><div class="skl">${list.map(i => {
      const k = panelData?.skills?.[i];
      const tip = k ? `${SK[i]} · Level ${lv[i]} · ${fmt(k.xp)} XP${lv[i] < 99 ? ' · ' + fmt(k.next - k.xp) + ' to Level ' + (lv[i] + 1) : ''}` : `${SK[i]} · Level ${lv[i]}`;
      return `<button class="skc ${live(i) ? '' : 'off'}" data-sk="${i}" title="${esc(tip)}${live(i) ? '' : ' (Coming Online)'}"><span class="ic">${skIcon(i)}</span><span class="nm">${SK[i]}</span><span class="lv2">${lv[i]}</span>
        <span class="xb"><i style="width:${((fr[i] ?? 0) * 100).toFixed(1)}%"></i></span></button>`;
    }).join('')}</div>`).join('') + `<div class="skt"><span>OVERALL <b>${o.toFixed(1)}</b></span><span>TOTAL <b>${total}</b></span></div>`;
    $('skillsBody').querySelectorAll('[data-sk]').forEach(b => b.onclick = () => { guideSkill = +b.dataset.sk; openMenu('Skill Guides'); });
  };

  // ------------------------------------------------------------------ site chat (bottom left)
  let unread = 0;
  const chatLog = $('chatLog'), chatIn = $('chatIn');
  const atBottom = () => chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 24;
  const scrollChat = () => { chatLog.scrollTop = chatLog.scrollHeight; };
  const renderChatSum = () => {
    const n = window.QSite?.status?.() === 'online' ? netCount : 0;
    $('chatSum').innerHTML = (unread && $('chat').classList.contains('closed') ? `<span class="unread">${unread}</span> ` : '') + (n ? `${n} On Site` : '');
  };
  const hhmm = (t) => { const d = new Date(t || Date.now()); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const addChat = (html, cls) => {
    const stick = atBottom();
    const d = document.createElement('div'); if (cls) d.className = cls; d.innerHTML = html;
    chatLog.appendChild(d);
    while (chatLog.children.length > 120) chatLog.firstChild.remove();
    if (stick) scrollChat();
  };
  const chatLine = (m) => {
    const mine = m.name && m.name === window.QSite?.myName?.();
    if (m.company) addChat(`<time>${hhmm(m.at)}</time><i class="co">CO</i>${m.name ? `<b>${esc(m.name)}</b>: ` : ''}${esc(m.text)}`, 'cl' + (mine ? ' me' : '') + (m.name ? '' : ' sys'));
    else addChat(`<time>${hhmm(m.at)}</time><b>${esc(m.name)}</b>: ${esc(m.text)}`, mine ? 'me' : '');
    if ($('chat').classList.contains('closed')) { unread++; renderChatSum(); }
  };
  addChat(window.QSite?.onSite ? 'Joining the shared quarry…' : 'Chat works when the module is opened on the library.', 'sys');
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = chatIn.value.trim();
    if (!t) { chatIn.blur(); $('canvas').focus({ preventScroll: true }); return; }
    const co = /^\/c(o|ompany)?\s+/i.exec(t);
    if (co) {
      if (!window.QOps?.inCompany?.()) addChat('You are not in a company. Open the Company pane to start or join one.', 'sys');
      else if (window.QSite?.companyChat?.(t.slice(co[0].length))) chatIn.value = '/c ';
      else addChat('Not connected to the site right now. Your message was not sent.', 'sys');
      return;
    }
    if (window.QSite?.sendChat?.(t)) chatIn.value = '';
    else addChat('Not connected to the site right now. Your message was not sent.', 'sys');
  });
  const typing = (e) => !!e.target?.closest?.('input, textarea, select, [contenteditable]');
  // while typing, keys belong to the text box: stop them before the engine (document) and the HUD see them
  for (const type of ['keydown', 'keyup']) addEventListener(type, (e) => {
    if (!typing(e)) return;
    e.stopPropagation();
    if (type === 'keydown' && e.code === 'Escape' && e.target === chatIn) { chatIn.blur(); $('canvas').focus({ preventScroll: true }); }
  }, true);
  addEventListener('keydown', (e) => {
    if (typing(e) || menuOpen || $('editor').style.display === 'block') return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Slash') {
      e.preventDefault();
      if ($('chat').classList.contains('closed')) setPane($('chat'), true);
      chatIn.focus();
    }
  });
  let netCount = 0;

  for (const id of ['pSkills', 'pPlant', 'pCompany', 'pKeys', 'pCrew', 'chat']) {
    const el = $(id); if (!el) continue;
    if (id in paneState) setPane(el, paneState[id]);
    el.querySelector('.ph').addEventListener('click', () => togglePane(id));
    el.querySelector('.ph').addEventListener('mouseenter', () => paneTip(el));
    el.querySelector('.ph').addEventListener('focus', () => paneTip(el));
    paneTip(el);
  }
  $('optBtn')?.addEventListener('click', () => openMenu('Options'));
  $('guideBtn')?.addEventListener('click', () => { guideMachine = null; openMenu('General Guide'); });
  window.QIcons?.onChange(() => { skillsSig = ''; if (last?.lv) renderSkills(last.lv, overall(last.lv), last.total); renderMenu(); });
  window.QOpts?.onChange((k) => {
    if (k === 'mapZoom' || k === '*') map.zoom = OPT('mapZoom', 1.6);
    if (k === 'mapNorth' || k === '*') map.northUp = OPT('mapNorth', false);
    if (k === 'compactSkills' || k === '*') skillsSig = '';
  });

  // ------------------------------------------------------------------ name tags over other workers' heads
  const tagEls = new Map();
  const drawTags = () => {
    requestAnimationFrame(drawTags);
    const root = $('tags');
    if (!root || !window.Module?._qc_tags || !started) return;
    const hide = menuOpen || $('editor').style.display === 'block' || !OPT('tags', true);
    const ts = OPT('tagScale', 1);
    let list = [];
    if (!hide) try { list = JSON.parse(Module.ccall('qc_tags', 'string', ['number'], [innerWidth / Math.max(1, innerHeight)])); } catch (e) { list = []; }
    const seen = new Set();
    for (const [nx, ny, dist, name] of list) {
      if (Math.abs(nx) > 1.15 || Math.abs(ny) > 1.15) continue;
      seen.add(name);
      let el = tagEls.get(name);
      if (!el) { el = document.createElement('div'); el.textContent = name; root.appendChild(el); tagEls.set(name, el); }
      const x = (nx * 0.5 + 0.5) * innerWidth, y = (0.5 - ny * 0.5) * innerHeight;
      el.style.left = x.toFixed(1) + 'px'; el.style.top = y.toFixed(1) + 'px';
      el.style.fontSize = (Math.max(13, Math.min(21, 22 - dist / 14)) * ts).toFixed(1) + 'px';
      el.style.opacity = dist > 250 ? Math.max(0.35, 1 - (dist - 250) / 150).toFixed(2) : '1';
    }
    for (const [name, el] of tagEls) if (!seen.has(name)) { el.remove(); tagEls.delete(name); }
  };
  requestAnimationFrame(drawTags);

  // ------------------------------------------------------------------ hud hook
  let started = false, netLine = '', netState = '';
  window.ui = {
    toast,
    levels: () => last?.lv || null,
    // shared world link: "connecting", "online" (with the number of workers on site) or "offline"
    netStatus(state, n) {
      const signed = window.QSite?.profile.signedIn;
      netLine = state === 'online' ? ` · Shared Quarry: ${n} On Site` : state === 'connecting' ? ' · Joining the Shared Quarry…' : ' · Offline: Working Alone Until the Link Is Back';
      const was = netState; netState = state; netCount = state === 'online' ? n : 0; renderChatSum();
      if (state === 'online' && was !== 'online') addChat(`Connected to the shared quarry · ${n} on site. Press Enter to chat.`, 'sys');
      else if (state === 'offline' && was === 'online') addChat('Link to the site lost. Reconnecting…', 'sys');
      if (state === 'online' && !signed && !this._guestNote) { this._guestNote = 1; toast('You are a guest: sign in to the library to keep your levels and machines.', 'info'); }
    },
    hud(s) {
      if (!s.prompt && s.mode === 'loading') { $('status').textContent = 'Building collision…'; return; }
      if (!started && s.kind) {
        started = true;
        quarryCmd('mapinfo'); applyLive(); window.QOpts?.applyEngine();
        loadOutfits().then(() => applyOutfit(overall(s.lv)));
        // automated captures (?offscreen) skip the first-play editor unless they ask for it with ?firstplay
        const q = location.search;
        look = savedLook();
        if (look) sendLook(look); else if (!q.includes('offscreen') || q.includes('firstplay')) openEditor(true);
      }
      last = s;
      $('status').textContent = s.mode + (s.online === 0 ? ' · No Players Online (Crew on Maintenance)' : '') + netLine;
      const p = $('prompt'); p.style.display = s.prompt ? 'block' : 'none'; p.textContent = s.prompt || '';
      const pb = $('plotbar'); pb.style.display = s.plot ? 'block' : 'none'; if (s.plot) pb.firstChild.style.width = (s.plot.p * 100).toFixed(1) + '%';
      const g = $('gauges');
      if (s.veh) {
        g.style.display = 'block';
        g.innerHTML = `<div class="big">${Math.abs(s.veh.kmh).toFixed(0)} <small>km/h</small></div>` +
          `Gear ${s.veh.gear < 0 ? 'R' : s.veh.gear} · ${s.veh.rpm.toFixed(0)} RPM<br>Load ${s.veh.load.toFixed(1)} / ${s.veh.cap.toFixed(1)} m³${bar(s.veh.load / s.veh.cap)}`;
      } else g.style.display = 'none';
      if (s.kind) renderKeys(s);
      if (s.map) { updateBase(s.map.v); map.prev = map.cur; map.cur = Object.assign(s.map, { at: performance.now() }); }
      if (s.lv) {
        const o = overall(s.lv);
        renderSkills(s.lv, o, s.total);
        // announce outfit colours that this level-up made available
        if (outfits.data) {
          const now = [...outfits.data.vests.filter(v => vestOk(v, o)).map(v => v.name + ' vest'), ...outfits.data.trims.filter(t => o >= t.level).map(t => t.name + ' trim')];
          if (outfits.unlockedSeen) for (const n of now) if (!outfits.unlockedSeen.includes(n)) toast(`New outfit colour: ${n} (Esc → Outfit)`, 'unlock');
          outfits.unlockedSeen = now;
        }
      }
      if (s.crewTasks) {
        const html = s.crewTasks.length ? s.crewTasks.map(t => `<div class="cr">${esc(t)}</div>`).join('') : '<div class="cr dim">No crew on site yet.</div>';
        if (html !== crewHtml) { crewHtml = html; $('crewList').innerHTML = html; $('crewSum').textContent = String(s.crewTasks.length); }
      }
      const b = $('blast'); b.style.display = s.blast > 0 ? 'block' : 'none'; if (s.blast > 0) b.textContent = `⚠ BLAST IN ${Math.ceil(s.blast)} s`;
      for (const ev of s.ev || []) {
        if (ev.t === 'dlv') { window.QSite?.deliver?.(ev.m, ev.v); continue; }
        if (ev.t === 'core') { window.QOps?.core?.(ev); continue; }
        if (ev.t === 'xp') drop(ev);
        else if (ev.t === 'level') toast(`Level up! ${SK[ev.s]} is now level ${ev.l}`, 'level');
        else toast(ev.m, ev.t);
      }
      if (menuOpen && (window._pt = (window._pt || 0) + 1) % 10 === 0) quarryCmd('panel');
    },
    panel(d) {
      const first = !panelData; panelData = d;
      // live tabs refresh without losing the slider being dragged
      if (menuOpen && !['Graphics', 'Appearance', 'Outfit', 'Options'].includes(tab)) renderMenu();
      else if (menuOpen && first) renderMenu();
    },
    mapInfo(json) { map.info = JSON.parse(json); },
    openMenu, closeMenu, openEditor,
    context(json) { showCtx(JSON.parse(json)); },
    chatLine,
    chatHistory(list) {
      if (chatLog.dataset.history) return;
      chatLog.dataset.history = 1;
      for (const m of list.slice(-30)) addChat(`<time>${hhmm(m.at)}</time><b>${esc(m.name)}</b>: ${esc(m.text)}`, m.name === window.QSite?.myName?.() ? 'me' : '');
    },
  };
  addEventListener('keydown', (e) => {
    if ($('editor').style.display === 'block' || typing(e)) return;
    if (e.code === 'Tab') { e.preventDefault(); if (menuOpen && tab === 'Skills') closeMenu(); else openMenu('Skills'); }
    else if (e.code === 'Escape') { if (performance.now() - menuAt < 400) return; if (menuOpen) closeMenu(); else openMenu(); }
    else if (menuOpen) return;
    else if (e.code === 'KeyC') togglePane('pCrew');
    else if (e.code === 'KeyM') map.zoom = ZOOMS[(ZOOMS.indexOf(map.zoom) + 1) % ZOOMS.length];
    else if (e.code === 'KeyN') map.northUp = !map.northUp;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) map.target = null;
  });
})();
