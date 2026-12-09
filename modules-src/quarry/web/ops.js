// Operations panes for the left dock: the processing plant (stockpile, products, sales, plant units), the company
// (start, join, members, leave) and core logs from Surveying. The server sends the plant and company state
// (net.js → window.QOps); nothing here is trusted by the server.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const RAW = ['Topsoil', 'Fill dirt', 'Limestone', 'Granite', 'Gravel', 'Blasted rock', 'Marble', 'Copper ore'];
  const MAT_COL = ['#6f7a45', '#8c7050', '#c9c3b3', '#7d7d86', '#a39b8d', '#9a8f7c', '#eeebe4', '#3f8a63'];
  const money = (v) => '$' + Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: v >= 1000 ? 0 : 2, minimumFractionDigits: v >= 1000 ? 0 : 2 });
  const m3 = (v) => `${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 1 })} m³`;
  const onSite = () => !!window.QSite?.onSite;
  const level = (s) => (window.ui?.levels?.() || [])[s] || 1;
  let plant = null, shared = false, company = null, list = null, browsing = false;
  const cores = [];

  // ---------------------------------------------------------------- plant pane
  function renderPlant() {
    const body = $('plantBody'), sum = $('plantSum');
    if (!body) return;
    if (!onSite()) { body.innerHTML = '<p class="dim">The processing plant runs on the library site, where loads you tip in the deposit go on your stockpile.</p>'; sum.textContent = ''; return; }
    if (!plant) { body.innerHTML = '<p class="dim">Connecting to the plant…</p>'; return; }
    sum.textContent = money(plant.bank);
    const raw = plant.raw.map((v, i) => [i, v]).filter(([, v]) => v > 0.005);
    const stock = raw.reduce((a, [, v]) => a + v, 0);
    const value = plant.products.reduce((a, p) => a + p.m3 * p.price, 0);
    const owner = !shared || company?.owner === company?.you;
    const conv = level(9);
    const nextUnit = plant.units.find(u => !u.owned);
    body.innerHTML = `
      <div class="op-kpis">
        <div><small>${shared ? 'Company bank' : 'Bank'}</small><b>${money(plant.bank)}</b></div>
        <div><small>Plant</small><b>${plant.rate.toFixed(1)}<i> m³/min</i></b><em class="${stock > 0 ? 'run' : ''}">${stock > 0 ? 'Running' : 'Idle: tip loads in the deposit'}</em></div>
      </div>
      <h4>Stockpile <span>${m3(stock)}</span></h4>
      ${raw.length ? `<div class="op-raw">${raw.map(([i, v]) => `<div><i style="background:${MAT_COL[i]}"></i>${RAW[i]}<span>${m3(v)}</span></div>`).join('')}</div>` : '<p class="dim">Empty. Wheel or haul spoil to the deposit yard.</p>'}
      <h4>Ready to sell <span>${money(value)}</span></h4>
      ${plant.products.length ? `<div class="op-raw">${plant.products.map(p => `<div>${esc(p.name)}<span>${m3(p.m3)} · ${money(p.price)}/m³</span></div>`).join('')}</div>` : '<p class="dim">Nothing yet.</p>'}
      <button class="op-btn primary" data-op="sell" ${value > 0 ? '' : 'disabled'}>Sell everything for ${money(value)}</button>
      <h4>Plant units</h4>
      <div class="op-units">${plant.units.map(u => {
        const lockedLv = conv < u.level, poor = plant.bank < u.cost;
        const state = u.owned ? '<em class="own">Installed</em>'
          : !owner ? '<em>Owner buys</em>'
          : `<button class="op-btn" data-buy="${u.id}" ${lockedLv || poor ? 'disabled' : ''} title="${lockedLv ? `Needs Conveyors ${u.level}` : poor ? 'Not enough in the bank' : 'Install'}">${money(u.cost)}</button>`;
        return `<div class="${u.owned ? 'own' : lockedLv ? 'lock' : ''}"><b>${esc(u.name)}</b><small>${esc(u.does)} · Conveyors ${u.level}</small>${state}</div>`;
      }).join('')}</div>
      ${nextUnit ? `<p class="dim">Next: ${esc(nextUnit.name)} at Conveyors ${nextUnit.level} (you are ${conv}).</p>` : ''}
      <details class="op-prices"><summary>Today's prices</summary>${plant.prices.map(p => `<div>${esc(p.name)}<span>${money(p.price)}/m³</span></div>`).join('')}</details>
      <p class="dim">Lifetime sales ${money(plant.earned)} · processed ${m3(plant.processed)}</p>`;
  }

  // ---------------------------------------------------------------- company pane
  function renderCompany() {
    const body = $('companyBody'), sum = $('companySum');
    if (!body) return;
    if (!onSite()) { body.innerHTML = '<p class="dim">Companies work on the library site.</p>'; sum.textContent = ''; return; }
    const signed = window.QSite?.profile?.signedIn;
    if (company) {
      sum.textContent = `[${company.tag}]`;
      const isOwner = company.owner === company.you;
      const on = company.members.filter(m => m.online).length;
      body.innerHTML = `
        <div class="op-co"><b>${esc(company.name)}</b><span class="tag">${esc(company.tag)}</span></div>
        <p class="dim">${company.members.length} of 12 workers · ${on} on site. Everyone's loads go on one stockpile and every sale goes to the company bank. Type <kbd>/c</kbd> in chat to talk to the company.</p>
        <div class="op-members">${company.members.map(m => `<div><i class="${m.online ? 'on' : ''}"></i><b>${esc(m.name)}</b>${m.role === 'owner' ? '<em>owner</em>' : ''}<span>${m3(m.contributed)}</span>${isOwner && m.key !== company.you ? `<button class="op-x" data-kick="${esc(m.key)}" title="Remove from company">×</button>` : ''}</div>`).join('')}</div>
        <div class="op-row"><button class="op-btn" data-op="list">All companies</button><button class="op-btn danger" data-op="leave">Leave</button></div>
        ${browsing ? listHtml() : ''}`;
      return;
    }
    sum.textContent = '';
    body.innerHTML = !signed
      ? '<p class="dim">Sign in to the library to start or join a company. Guests work on their own stockpile for this visit only.</p>' + `<button class="op-btn" data-op="list">All companies</button>` + (browsing ? listHtml() : '')
      : `<p class="dim">Team up: a company shares one stockpile, plant and bank, has its own chat channel, and its tag shows over your head.</p>
        <form class="op-form" data-form="create"><input name="name" maxlength="24" placeholder="Company name" required><input name="tag" maxlength="4" placeholder="TAG" required class="tagin"><button class="op-btn primary">Start</button></form>
        <form class="op-form" data-form="join"><input name="tag" maxlength="4" placeholder="Company tag" required class="tagin wide"><button class="op-btn">Join</button></form>
        <button class="op-btn" data-op="list">Browse companies</button>${browsing ? listHtml() : ''}`;
  }
  const listHtml = () => !list ? '<p class="dim">Loading…</p>' : !list.length ? '<p class="dim">No companies yet. Start the first one.</p>'
    : `<div class="op-list"><div class="hd"><span>#</span><span>Company</span><span>Crew</span><span>Sales</span></div>${list.map((c, i) => `<div><span>${i + 1}</span><span><b>${esc(c.name)}</b> <i class="tag">${esc(c.tag)}</i></span><span>${c.members}</span><span>${money(c.earned)}</span></div>`).join('')}</div>`;

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-op],[data-buy],[data-kick]');
    if (!t || !t.closest('#pPlant, #pCompany')) return;
    e.preventDefault();
    const S = window.QSite;
    if (t.dataset.buy) S?.buy(t.dataset.buy, level(9));
    else if (t.dataset.kick) { if (confirm('Remove this worker from the company?')) S?.company('kick', { key: t.dataset.kick }); }
    else if (t.dataset.op === 'sell') S?.sell();
    else if (t.dataset.op === 'leave') { if (confirm(company && company.members.length === 1 ? 'You are the last worker: leaving closes the company and its bank. Leave?' : 'Leave the company? Your loads will go to your own stockpile.')) S?.company('leave'); }
    else if (t.dataset.op === 'list') { browsing = !browsing; if (browsing) S?.company('list'); renderCompany(); }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    if (f.dataset.form === 'create') window.QSite?.company('create', { name: String(d.name || ''), tag: String(d.tag || '') });
    else window.QSite?.company('join', { tag: String(d.tag || '') });
  });

  // ---------------------------------------------------------------- core logs
  function showCore(ev) {
    const card = $('coreCard');
    if (!card) return;
    const layers = ev.l.filter(l => l[1] > l[0]);
    const depth = Math.max(1, ...layers.map(l => l[1]));
    const best = layers.find(l => l[2] === 7) ? 7 : layers.find(l => l[2] === 6) ? 6 : -1;
    cores.push({ x: ev.x, z: ev.z, best });
    if (cores.length > 40) cores.shift();
    const name = (m) => m === 255 ? 'Void (dug or tunnelled)' : RAW[m] || '?';
    const col = (m) => m === 255 ? 'repeating-linear-gradient(45deg,#111 0 4px,#222 4px 8px)' : MAT_COL[m];
    card.innerHTML = `<div class="ph2"><b>Core log</b><span>${ev.x.toFixed(0)}, ${ev.z.toFixed(0)} · surface ${ev.top.toFixed(1)} m</span><button class="op-x" data-close aria-label="Close">×</button></div>
      <div class="core">
        <div class="col">${layers.map(l => `<i style="height:${((l[1] - l[0]) / depth * 100).toFixed(2)}%;background:${col(l[2])}" class="${l[2] === 7 ? 'ore' : l[2] === 6 ? 'mar' : ''}" title="${name(l[2])}"></i>`).join('')}</div>
        <div class="tbl">${layers.filter(l => l[1] - l[0] >= 0.5 || l[2] >= 6).map(l => `<div class="${l[2] === 7 ? 'ore' : l[2] === 6 ? 'mar' : ''}"><span>${l[0].toFixed(1)}–${l[1].toFixed(1)} m</span>${name(l[2])}</div>`).join('')}</div>
      </div>
      <p class="dim">${best === 7 ? 'Copper ore! Dig down or drive a tunnel to it, and haul it to the deposit: the plant pays the most for it.' : best === 6 ? 'Marble: worth cutting into blocks once the block saw is in.' : 'Nothing valuable under this spot. Try another.'}</p>`;
    card.style.display = 'block';
  }
  document.addEventListener('click', (e) => { if (e.target.closest('#coreCard [data-close]')) $('coreCard').style.display = 'none'; });

  window.QOps = {
    plant(v, sh, note) { plant = v; shared = !!sh; renderPlant(); if (note) window.ui?.toast?.(note, 'info'); },
    company(c) { company = c; renderCompany(); renderPlant(); },
    companies(l) { list = l; renderCompany(); },
    core: showCore,
    cores: () => cores,
    inCompany: () => !!company,
    // minimap: core sites (gold = ore, white = marble, grey = nothing)
    mapMarks(ctx, scr) {
      for (const c of cores) {
        const [sx, sy] = scr(c.x, c.z);
        ctx.beginPath(); ctx.arc(sx, sy, c.best >= 0 ? 4 : 2.6, 0, 2 * Math.PI);
        ctx.fillStyle = c.best === 7 ? '#ffc53a' : c.best === 6 ? '#f4f2ee' : '#8a8a8a'; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = '#000c'; ctx.stroke();
      }
    },
  };
  addEventListener('DOMContentLoaded', () => { renderPlant(); renderCompany(); });
  if (document.readyState !== 'loading') { renderPlant(); renderCompany(); }
})();
