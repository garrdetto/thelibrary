// Player options (pause menu → Options, or the gear in the dock): interface, HUD, minimap, name tags, chat, camera
// and controls. Saved per browser in quarry.opts. Page options apply through classes and CSS variables on <html>;
// camera options go to the engine as "opt <name> <value>" commands. ui.js reads the rest through QOpts.get.
(() => {
  const KEY = 'quarry.opts';
  const GROUPS = [
    ['Interface', [
      { k: 'uiScale', d: 1, t: 'range', min: 0.8, max: 1.3, step: 0.05, l: 'Interface size', f: (v) => `${Math.round(v * 100)}%` },
      { k: 'panelAlpha', d: 0, t: 'range', min: 0, max: 1, step: 0.05, l: 'Panel opacity', f: (v) => v ? `${Math.round(v * 100)}%` : 'site default', note: 'All the way left uses the site\'s setting.' },
      { k: 'iconSet', d: 'site', t: 'choice', l: 'Skill icons', o: [['site', 'Site default'], ['hd', 'HD scenes'], ['classic', 'Classic badges']], when: () => iconChoiceAllowed() },
      { k: 'compactSkills', d: false, t: 'bool', l: 'Compact skills pane', note: 'Icons and levels only, four to a row.' },
      { k: 'paneAnim', d: true, t: 'bool', l: 'Animate panes sliding open and shut' },
      { k: 'status', d: true, t: 'bool', l: 'Status line at the top of the dock' },
      { k: 'reduceMotion', d: false, t: 'bool', l: 'Reduce motion', note: 'Stops sliding and fading animations on the page.' },
    ]],
    ['On screen', [
      { k: 'xpDrops', d: true, t: 'bool', l: 'XP drops' },
      { k: 'toasts', d: 'all', t: 'choice', l: 'Messages', o: [['all', 'All'], ['important', 'Level-ups, unlocks & warnings'], ['off', 'None']] },
      { k: 'prompts', d: true, t: 'bool', l: 'Action prompts and the plot progress bar' },
      { k: 'gauges', d: true, t: 'bool', l: 'Machine gauges (speed, gear, load)' },
      { k: 'cross', d: true, t: 'bool', l: 'Centre dot' },
      { k: 'tags', d: true, t: 'bool', l: 'Names over other workers' },
      { k: 'tagScale', d: 1, t: 'range', min: 0.7, max: 1.6, step: 0.05, l: 'Name size', f: (v) => `${Math.round(v * 100)}%`, when: () => get('tags') },
    ]],
    ['Minimap', [
      { k: 'map', d: true, t: 'bool', l: 'Show the minimap' },
      { k: 'mapSize', d: 260, t: 'range', min: 180, max: 380, step: 10, l: 'Size', f: (v) => `${v} px`, when: () => get('map') },
      { k: 'mapNorth', d: false, t: 'bool', l: 'North up (N switches)', when: () => get('map') },
      { k: 'mapZoom', d: 1.6, t: 'choice', l: 'Starting zoom (M cycles)', o: [[1, 'Wide'], [1.6, 'Normal'], [2.6, 'Close'], [4, 'Closest']], when: () => get('map') },
    ]],
    ['Site chat', [
      { k: 'chat', d: true, t: 'bool', l: 'Show site chat' },
      { k: 'chatTime', d: true, t: 'bool', l: 'Times on messages', when: () => get('chat') },
      { k: 'chatSys', d: true, t: 'bool', l: 'Site notices (joining, connection)', when: () => get('chat') },
      { k: 'chatSize', d: 14, t: 'range', min: 12, max: 18, step: 1, l: 'Text size', f: (v) => `${v} px`, when: () => get('chat') },
      { k: 'chatWidth', d: 50, t: 'range', min: 28, max: 70, step: 2, l: 'Width', f: (v) => `${v}% of the screen`, when: () => get('chat') },
      { k: 'chatLines', d: 8, t: 'range', min: 4, max: 14, step: 1, l: 'Lines shown', f: (v) => `${v}`, when: () => get('chat') },
    ]],
    ['Camera', [
      { k: 'camTurn', d: 1, t: 'range', min: 0.25, max: 3, step: 0.05, l: 'Turn speed (← →)', f: (v) => `×${v.toFixed(2)}`, cmd: 'turn' },
      { k: 'camTilt', d: 1, t: 'range', min: 0.25, max: 3, step: 0.05, l: 'Tilt speed (↑ ↓)', f: (v) => `×${v.toFixed(2)}`, cmd: 'tilt' },
      { k: 'invTurn', d: false, t: 'bool', l: 'Invert turning', cmd: 'invturn' },
      { k: 'invTilt', d: false, t: 'bool', l: 'Invert tilting', cmd: 'invtilt' },
      { k: 'camZoom', d: 1, t: 'range', min: 0.25, max: 3, step: 0.05, l: 'Wheel zoom speed', f: (v) => `×${v.toFixed(2)}`, cmd: 'zoom' },
      { k: 'camMax', d: 40, t: 'range', min: 10, max: 60, step: 1, l: 'Farthest zoom', f: (v) => `${v} m`, cmd: 'maxdist' },
      { k: 'fov', d: 55, t: 'range', min: 40, max: 85, step: 1, l: 'Field of view', f: (v) => `${v}°`, cmd: 'fov' },
      { k: 'shake', d: 1, t: 'range', min: 0, max: 1, step: 0.05, l: 'Camera shake (blasts)', f: (v) => v ? `${Math.round(v * 100)}%` : 'off', cmd: 'shake' },
    ]],
    ['Controls', [
      { k: 'clickWalk', d: true, t: 'bool', l: 'Click the ground to walk there' },
      { k: 'keepWorking', d: true, t: 'bool', l: 'Keep working while the tab is hidden', note: 'Digging, helpers and hauling carry on in the background.' },
    ]],
  ];
  const ALL = GROUPS.flatMap(([, list]) => list);
  const DEF = Object.fromEntries(ALL.map(o => [o.k, o.d]));
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } })();
  const opts = Object.assign({}, DEF, saved);
  const subs = [];
  const get = (k) => opts[k];
  const save = () => {
    const diff = Object.fromEntries(Object.entries(opts).filter(([k, v]) => DEF[k] !== v));
    try { localStorage.setItem(KEY, JSON.stringify(diff)); } catch (e) {}
  };
  const tuning = () => window.QSite?.profile?.tuning || null;
  const iconChoiceAllowed = () => tuning()?.ui?.iconChoice !== false;
  const iconSet = () => {
    const site = tuning()?.ui?.iconSet === 'classic' ? 'classic' : 'hd';
    return iconChoiceAllowed() && opts.iconSet !== 'site' ? opts.iconSet : site;
  };
  const engineReady = () => !!window.quarryCmd && typeof window.Module?._qc_command === 'function';
  const sendEngine = (o) => { if (o.cmd && engineReady()) try { quarryCmd(`opt ${o.cmd} ${typeof opts[o.k] === 'boolean' ? +opts[o.k] : opts[o.k]}`); } catch (e) {} };
  const applyPage = () => {
    const r = document.documentElement, st = r.style, c = r.classList;
    st.setProperty('--q-ui-zoom', String(opts.uiScale));
    if (opts.panelAlpha > 0) st.setProperty('--q-panel-a', String(opts.panelAlpha));
    else st.setProperty('--q-panel-a', String(tuning()?.ui?.panelAlpha ?? 0.75));
    st.setProperty('--q-map', opts.mapSize + 'px');
    st.setProperty('--q-chat-w', opts.chatWidth + 'vw');
    st.setProperty('--q-chat-fs', opts.chatSize + 'px');
    st.setProperty('--q-chat-lines', String(opts.chatLines));
    c.toggle('q-compact-skills', !!opts.compactSkills);
    c.toggle('q-no-anim', !opts.paneAnim || !!opts.reduceMotion);
    c.toggle('q-reduce-motion', !!opts.reduceMotion);
    c.toggle('q-no-status', !opts.status);
    c.toggle('q-no-xp', !opts.xpDrops);
    c.toggle('q-no-prompts', !opts.prompts);
    c.toggle('q-no-gauges', !opts.gauges);
    c.toggle('q-no-cross', !opts.cross);
    c.toggle('q-no-tags', !opts.tags);
    c.toggle('q-no-map', !opts.map);
    c.toggle('q-no-chat', !opts.chat);
    c.toggle('q-no-chat-time', !opts.chatTime);
    c.toggle('q-no-chat-sys', !opts.chatSys);
    window.QIcons?.use(iconSet());
    try { localStorage.setItem('quarry.iconset', iconSet()); } catch (e) {}
  };
  const applyEngine = () => { for (const o of ALL) sendEngine(o); };
  const set = (k, v) => {
    const o = ALL.find(x => x.k === k); if (!o) return;
    opts[k] = v; save(); applyPage(); sendEngine(o);
    for (const f of subs) try { f(k, v); } catch (e) {}
  };
  const reset = () => {
    for (const o of ALL) opts[o.k] = o.d;
    save(); applyPage(); applyEngine();
    for (const f of subs) try { f('*'); } catch (e) {}
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const changed = () => ALL.some(o => opts[o.k] !== o.d);
  const control = (o) => {
    const v = opts[o.k], note = o.note ? `<small class="dim">${esc(o.note)}</small>` : '';
    const mark = v !== o.d ? `<button class="oreset" data-reset="${o.k}" title="Back to ${esc(o.f ? o.f(o.d) : String(o.d))}" aria-label="Reset ${esc(o.l)}">↺</button>` : '';
    if (o.t === 'bool') return `<label class="orow obool"><input type="checkbox" data-k="${o.k}" ${v ? 'checked' : ''}><span>${esc(o.l)}${note}</span>${mark}</label>`;
    if (o.t === 'choice') return `<div class="orow"><span>${esc(o.l)}${note}</span><div class="opts">${o.o.map(([val, n]) => `<button class="${String(v) === String(val) ? 'sel' : ''}" data-k="${o.k}" data-v="${val}">${esc(n)}</button>`).join('')}</div>${mark}</div>`;
    return `<div class="orow orange"><span>${esc(o.l)} <b data-out="${o.k}">${esc(o.f ? o.f(v) : v)}</b>${note}</span><input type="range" data-k="${o.k}" min="${o.min}" max="${o.max}" step="${o.step}" value="${v}" aria-label="${esc(o.l)}">${mark}</div>`;
  };
  const render = (B) => {
    B.innerHTML = `<h2>Options <small>saved in this browser</small></h2><div class="ocols">${GROUPS.map(([g, list]) =>
      `<section class="ogrp"><h3>${g}</h3>${list.filter(o => !o.when || o.when()).map(control).join('')}</section>`).join('')}</div>
      <div class="ofoot"><button id="oResetAll" ${changed() ? '' : 'disabled'}>Reset every option</button><span class="dim">Graphics quality has its own tab.</span></div>`;
    const rerender = () => { const y = B.scrollTop; render(B); B.scrollTop = y; };
    B.querySelectorAll('input[type=checkbox][data-k]').forEach(el => el.onchange = () => { set(el.dataset.k, el.checked); rerender(); });
    B.querySelectorAll('button[data-k]').forEach(el => el.onclick = () => {
      const o = ALL.find(x => x.k === el.dataset.k);
      set(o.k, typeof o.d === 'number' ? +el.dataset.v : el.dataset.v); rerender();
    });
    B.querySelectorAll('input[type=range][data-k]').forEach(el => {
      const o = ALL.find(x => x.k === el.dataset.k), out = B.querySelector(`[data-out="${o.k}"]`);
      el.oninput = () => { set(o.k, +el.value); if (out) out.textContent = o.f ? o.f(+el.value) : el.value; };
      el.onchange = rerender;
    });
    B.querySelectorAll('[data-reset]').forEach(el => el.onclick = (e) => { e.preventDefault(); const o = ALL.find(x => x.k === el.dataset.reset); set(o.k, o.d); rerender(); });
    const ra = B.querySelector('#oResetAll'); if (ra) ra.onclick = () => { reset(); rerender(); };
  };
  window.QOpts = { get, set, reset, render, applyPage, applyEngine, iconSet, onChange: (f) => subs.push(f), defaults: DEF };
  applyPage();
})();
