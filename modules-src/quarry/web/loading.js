// Loading screen: progress across the start-up phases (engine, data files, terrain, collision), how much came from
// this computer versus the network, who is on site, rotating tips and drifting dust. boot.js reports into it.
(() => {
  const $ = (id) => document.getElementById(id);
  const root = $('loading');
  if (!root) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lsk = $('lskills');
  const iconSet = (() => { try { return localStorage.getItem('quarry.iconset'); } catch (e) { return null; } })();
  const iconSrc = (set, i) => set === 'classic' ? `img/skill-${i}.webp` : `img/skill-hd-${i}.webp`;
  if (lsk) lsk.innerHTML = Array.from({ length: 13 }, (_, i) => `<img src="${iconSrc(iconSet, i)}" alt="" draggable="false">`).join('');
  const strip = lsk ? [...lsk.children] : null;
  const hd = root.querySelector('.lbg i');
  if (hd) { const full = new Image(); full.onload = () => { hd.style.backgroundImage = `url(${full.src})`; hd.classList.add('on'); }; full.src = 'img/loading-bg.webp'; }
  const TIPS = [
    'Click the ground to walk there. Right-click a spot for everything you can do there.',
    'Press F to dig the cell right in front of your worker.',
    'Your first helper turns up with a wheelbarrow once your Hand Digging comes along.',
    'Hands-on work earns five times the XP of anything left on autopilot.',
    'Finish each lift before you dig deeper. It earns Safety XP.',
    'Machines unlock as your skills grow: the Unlocks tab lists what comes next.',
    'Press Enter to chat with everyone working the site.',
    'Files stay on this computer after your first visit, so later starts are much quicker.',
    'Arrow keys swing the camera. The mouse wheel zooms.',
    'Machines you leave out return to the lot an hour after you sign off.',
  ];
  const mb = (n) => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + ' MB';
  const st = { total: 0, done: 0, net: 0, disk: 0, diskFiles: 0, netFiles: 0, shown: 0, target: 0, finished: false, started: performance.now() };

  let tip = Math.floor(Math.random() * TIPS.length);
  const showTip = () => {
    const w = $('ltipw'); if (!w) return;
    w.style.opacity = 0;
    setTimeout(() => { $('ltip').textContent = TIPS[tip]; tip = (tip + 1) % TIPS.length; w.style.opacity = 1; }, 380);
  };
  $('ltip').textContent = TIPS[tip]; tip = (tip + 1) % TIPS.length;
  const tipTimer = setInterval(showTip, 6000);

  const paint = () => {
    const pct = Math.round(st.shown * 100);
    $('lfill').style.width = (st.shown * 100).toFixed(1) + '%';
    $('lpct').textContent = pct + '%';
    if (strip) strip.forEach((el, i) => el.classList.toggle('lit', pct >= (i + 1) * 100 / 14));
    const c = $('lcache');
    if (st.diskFiles || st.netFiles) {
      c.textContent = st.diskFiles && !st.netFiles ? `Loaded from this computer · ${mb(st.disk)}`
        : st.diskFiles ? `${mb(st.disk)} from this computer · ${mb(st.net)} downloaded` : `${mb(st.net)} downloaded · kept for next time`;
      c.classList.toggle('on', st.diskFiles > 0);
    }
  };
  const tick = () => {
    if (st.finished) return;
    st.shown += (st.target - st.shown) * 0.12;
    paint();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // phases: data files 0–80 %, terrain mesh 80–92 %, collision 92–100 %
  const setPhase = (text, target) => { const el = $('ltext'); if (!el) return; el.textContent = text; st.target = Math.max(st.target, Math.min(1, target)); };
  setPhase('Starting the engine…', 0.02);

  fetch('/api/quarry?action=status', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => {
    if (j && typeof j.online === 'number') $('lsite').textContent = j.online ? `${j.online} worker${j.online === 1 ? '' : 's'} on site now` : 'The site is quiet: be the first on shift';
  }).catch(() => {});

  // drifting dust and embers over the pit
  const cv = $('lfx'), cx = cv.getContext('2d');
  const motes = Array.from({ length: reduced ? 0 : 90 }, () => ({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 2.2, s: 0.01 + Math.random() * 0.035, d: Math.random() * 6.28, a: 0.15 + Math.random() * 0.5, ember: Math.random() < 0.18 }));
  const dust = (t) => {
    if (st.finished) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.clearRect(0, 0, w, h);
    for (const m of motes) {
      m.y -= m.s / 60; m.x += Math.sin(t / 1800 + m.d) * 0.00025;
      if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
      cx.beginPath(); cx.arc(m.x * w, m.y * h, m.r, 0, 6.283);
      cx.fillStyle = m.ember ? `rgba(255,${150 + (m.r * 30 | 0)},70,${m.a})` : `rgba(230,205,170,${m.a * 0.55})`;
      cx.fill();
    }
    requestAnimationFrame(dust);
  };
  requestAnimationFrame(dust);

  window.quarryLoader = {
    file(s) {
      if (s === 0) st.total++; else st.done++;
      const f = st.done / Math.max(st.total, 1);
      setPhase(f < 0.35 ? 'Bringing in the fleet and the crew…' : f < 0.75 ? 'Laying down rock, soil and sky…' : 'Unpacking the last textures…', 0.04 + 0.76 * f);
    },
    bytes(n, fromDisk) {
      if (fromDisk) { st.disk += n; st.diskFiles++; } else { st.net += n; st.netFiles++; }
    },
    // called with every HUD update; true once, when the world is ready and the screen starts to fade
    engine(s) {
      if (st.finished) return false;
      if (!s.ready) return false;
      if (!s.meshed) { setPhase('Shaping the open land…', 0.86); return false; }
      if (!s.physics) { setPhase('Building collision…', 0.95); return false; }
      st.finished = true; st.shown = st.target = 1; paint();
      $('ltext').textContent = 'Clocking in…';
      clearInterval(tipTimer);
      setTimeout(() => { root.classList.add('gone'); setTimeout(() => root.remove(), 900); }, 250);
      return true;
    },
  };
})();
