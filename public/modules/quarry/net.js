// Site link for the library: the signed-in account's profile (progress, look, outfit) through /api/quarry, and the
// shared world through the /api/quarry WebSocket (the QuarryWorld server). Standalone (opened outside the site, or
// with ?solo) everything stays local and the world is single-player.
(() => {
  const params = new URLSearchParams(location.search);
  const onSite = !params.has('solo') && (location.pathname.includes('/modules/quarry') || params.has('site'));
  const api = '/api/quarry';
  const profile = { signedIn: false, name: '', progress: '', look: null, outfit: null, outfits: null, tuning: null, tuneText: '' };
  const pending = {};
  let saveTimer = 0;

  const guestKey = () => {
    try {
      let k = localStorage.getItem('tl-quarry-guest');
      if (!k || !/^[A-Za-z0-9]{12,64}$/.test(k)) {
        k = Array.from(crypto.getRandomValues(new Uint8Array(18)), b => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62]).join('');
        localStorage.setItem('tl-quarry-guest', k);
      }
      return k;
    } catch (e) { return 'guest' + Math.random().toString(36).slice(2, 14); }
  };

  async function loadProfile() {
    if (!onSite) return profile;
    try {
      const r = await fetch(api + '?action=profile', { credentials: 'same-origin', cache: 'no-store' });
      if (r.ok) Object.assign(profile, await r.json());
    } catch (e) {}
    return profile;
  }

  const flush = async () => {
    saveTimer = 0;
    if (!profile.signedIn || !Object.keys(pending).length) return;
    const body = { action: 'save', ...pending };
    for (const k of Object.keys(pending)) delete pending[k];
    try {
      await fetch(api, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) {}
  };
  const queue = (key, value) => {
    profile[key] = value;
    if (!profile.signedIn) return;
    pending[key] = value;
    if (!saveTimer) saveTimer = setTimeout(flush, 4000);
  };
  addEventListener('pagehide', () => {
    if (!profile.signedIn || !Object.keys(pending).length) return;
    navigator.sendBeacon?.(api + '?action=save', new Blob([JSON.stringify({ action: 'save', ...pending })], { type: 'application/json' }));
  });

  // look / outfit choice: the account's profile on the site, this browser standalone
  const store = {
    get(key) {
      if (onSite) return profile[key] ?? null;
      try { return JSON.parse(localStorage.getItem('quarry.' + key)); } catch (e) { return null; }
    },
    set(key, value) {
      if (onSite) queue(key, value);
      else try { localStorage.setItem('quarry.' + key, JSON.stringify(value)); } catch (e) {}
    },
  };

  // ---- shared world ----
  const ids = new Map();        // account key -> index in the engine (0 = this player)
  const names = new Map();
  let owned = new Set();
  let ws = null, me = '', retry = 1000, stateTimer = 0, brickTimer = 0, status = 'offline';
  const idx = (key) => {
    if (key === me) return 0;
    if (!ids.has(key)) { if (ids.size >= 250) return -1; ids.set(key, ids.size + 1); }
    return ids.get(key);
  };
  const apply = (text) => { if (text) Module.ccall('qc_net_apply', null, ['string'], [text]); };

  async function inflate(buf) {
    const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  async function deflate(bytes) {
    const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return await new Response(s).arrayBuffer();
  }
  const putBricks = (bytes) => {
    const rec = 1028;
    const n = Math.floor(bytes.length / rec);
    if (!n) return;
    const p = Module._malloc(n * rec);
    Module.HEAPU8.set(bytes.subarray(0, n * rec), p);
    Module.ccall('qc_bricks_put', null, ['number', 'number'], [p, n]);
    Module._free(p);
  };

  function roster(msg) {
    const lines = [];
    if (msg.host !== undefined) lines.push('H ' + (msg.host === me ? 1 : 0));
    for (const a of msg.accounts || []) {
      if (a.key === me) continue;
      const i = idx(a.key);
      if (i < 0) continue;
      names.set(a.key, a.name);
      const shown = (a.tag ? `[${a.tag}] ` : '') + a.name;
      lines.push(`A ${i} ${a.online ? 1 : 0} ${Math.max(0, Math.round(a.offline || 0))} ${String(shown).replace(/\s+/g, '_').slice(0, 40)}`);
    }
    if (msg.owners) {
      // the server lists every owned machine; anything that dropped off the list was handed back
      const now = new Set(Object.keys(msg.owners));
      for (const m of owned) if (!now.has(m)) lines.push(`O ${m} -1`);
      owned = now;
      for (const [m, key] of Object.entries(msg.owners)) lines.push(`O ${m} ${key ? idx(key) : -1}`);
    }
    apply(lines.join('\n'));
  }

  function onMessage(ev) {
    if (typeof ev.data !== 'string') {
      inflate(ev.data).then(putBricks).catch(() => {});
      return;
    }
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.t === 'hello') {
      me = msg.you; status = 'online';
      roster(msg);
      apply(msg.restore || '');
      window.ui?.chatHistory?.(Array.isArray(msg.chat) ? msg.chat : []);
      window.ui?.netStatus?.('online', msg.accounts?.filter(a => a.online).length || 1);
    } else if (msg.t === 'roster' || msg.t === 'owners') {
      roster(msg);
      if (msg.t === 'roster') window.ui?.netStatus?.('online', msg.accounts?.filter(a => a.online).length || 1);
    } else if (msg.t === 's') {
      const i = idx(msg.from);
      if (i <= 0) return;
      apply(msg.d.split('\n').map(l => (l[0] === 'P' || l[0] === 'L') ? `S ${i} ${l}` : l).join('\n'));
    } else if (msg.t === 'left') {
      const i = ids.get(msg.key);
      if (i) apply('X ' + i);
    } else if (msg.t === 'c') {
      window.ui?.chatLine?.({ name: msg.name, text: msg.text, at: msg.at, member: msg.member });
    } else if (msg.t === 'note') {
      window.ui?.toast?.(msg.text, 'info');
    } else if (msg.t === 'pl') {
      if (msg.xp > 0) window.quarryCmd?.(`plantxp ${msg.xp.toFixed(3)}`);
      window.QOps?.plant(msg.plant, msg.shared, msg.note);
    } else if (msg.t === 'co') {
      window.QOps?.company(msg.company);
    } else if (msg.t === 'cos') {
      window.QOps?.companies(msg.list || []);
    } else if (msg.t === 'cc') {
      window.ui?.chatLine?.({ name: msg.name, text: msg.text, at: msg.at, company: true });
    }
  }

  function sendState() {
    if (!ws || ws.readyState !== 1) return;
    const d = Module.ccall('qc_net_state', 'string', [], []);
    ws.send(JSON.stringify({ t: 's', d }));
  }
  // terrain edits go out in order, at most BRICK_RATE a second (the server allows 1,500), and a backlog drains as fast as
  // that allows, so a hidden tab or a closing page doesn't leave edits behind
  const BRICK_RATE = 1200;
  let brickHold = '', brickBusy = false, brickTokens = BRICK_RATE, brickAt = performance.now();
  async function sendBricks(rounds = 1) {
    if (brickBusy) return;
    brickBusy = true;
    try {
      for (let r = 0; r < rounds; r++) {
        if (!ws || ws.readyState !== 1 || ws.bufferedAmount > 4e6) return;
        const now = performance.now();
        brickTokens = Math.min(BRICK_RATE * 2, brickTokens + (now - brickAt) / 1000 * BRICK_RATE);
        brickAt = now;
        if (brickHold) { ws.send(brickHold); brickHold = ''; continue; }
        const want = Math.min(256, Math.floor(brickTokens));
        if (want < 1) return;
        const n = Module.ccall('qc_bricks_take', 'number', ['number'], [want]);
        if (!n) return;
        brickTokens -= n;
        const p = Module.ccall('qc_bricks_buf', 'number', [], []);
        const bytes = Module.HEAPU8.slice(p, p + n * 1028);
        // compressed, then base64 in a text frame: some proxies drop binary frames sent by the browser
        const z = new Uint8Array(await deflate(bytes));
        let bin = '';
        for (let i = 0; i < z.length; i += 0x8000) bin += String.fromCharCode.apply(null, z.subarray(i, i + 0x8000));
        const msg = JSON.stringify({ t: 'b', d: btoa(bin) });
        if (ws && ws.readyState === 1) ws.send(msg);
        else { brickHold = msg; return; }
      }
    } finally { brickBusy = false; }
  }
  const flushBricks = () => { sendBricks(8).catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushBricks(); });
  addEventListener('pagehide', flushBricks);

  function connect() {
    if (!onSite) return;
    const u = new URL(api, location.href);
    u.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (!profile.signedIn) u.searchParams.set('guest', guestKey());
    status = 'connecting';
    window.ui?.netStatus?.('connecting', 0);
    ws = new WebSocket(u);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { retry = 1000; };
    ws.onmessage = onMessage;
    ws.onclose = () => {
      ws = null; status = 'offline';
      // carry on alone until the link is back: run the crew here and drop the other players' avatars
      apply(['H 1', ...[...ids.values()].map(i => 'X ' + i)].join('\n'));
      window.ui?.netStatus?.('offline', 0);
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 30000);
    };
    if (!stateTimer) stateTimer = setInterval(sendState, 100);
    if (!brickTimer) brickTimer = setInterval(() => { sendBricks(3).catch(() => {}); }, 200);
  }

  // site chat: one line of text to everyone on site; false when the link is down
  function sendChat(text) {
    const t = String(text || '').trim().slice(0, 200);
    if (!t || !ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify({ t: 'c', text: t }));
    return true;
  }

  const send = (msg) => { if (!ws || ws.readyState !== 1) return false; ws.send(JSON.stringify(msg)); return true; };
  // a load tipped in the deposit (from the engine's events); kept and resent if the link is down for a moment
  const unsent = [];
  function deliver(m, v) {
    if (!onSite || !(v > 0)) return;
    unsent.push({ t: 'd', m, v: Math.min(40, v) });
    while (unsent.length && send(unsent[0])) unsent.shift();
    if (unsent.length > 200) unsent.splice(0, unsent.length - 200);
  }
  setInterval(() => { while (unsent.length && send(unsent[0])) unsent.shift(); }, 3000);

  window.QSite = {
    onSite, profile, store, loadProfile, connect, sendChat, deliver, flushBricks,
    sell: () => send({ t: 'sell' }),
    buy: (u, lvl) => send({ t: 'buy', u, lvl }),
    company: (op, args = {}) => send({ t: 'co', op, ...args }),
    companyChat: (text) => { const t = String(text || '').trim().slice(0, 200); return !!t && send({ t: 'cc', text: t }); },
    myName: () => profile.signedIn ? profile.name : (me ? names.get(me) || '' : ''),
    saveProgress: (text) => queue('progress', text),
    status: () => status,
  };
})();
