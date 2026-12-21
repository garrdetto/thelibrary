// Offline Multiplayer for the Android app: phones next to each other race with no internet, over Google Nearby
// Connections (Bluetooth, BLE and Wi-Fi Direct, P2P_STAR: one host, many guests). Only the app shows it; in a browser
// `isNativeApp()` is false, the menu tile stays hidden and nothing here loads the native plugin.
//
// The host advertises the race, runs the physics for every car (its own, the AI field and each guest's, driven by the
// guest's inputs) and the lap count, and sends every car's state about 30 times a second. A guest finds hosts,
// joins one, sends its throttle, brake and steering about 30 times a second, drives its own car ahead of the host's
// copy so the controls answer at once, eases that car onto the host's state, and draws every other car smoothed
// between the host's packets. Lobby, start, hold and results reuse the module's own multiplayer messages; this file
// adds the transport, the `i` (inputs) and `o` (car states) packets and the lobby screen.

const SERVICE_ID = 'thelibrary.shorttrack.offline.v1'
const NAME_TAG = 'STS1'
const SEND_HZ = 30
const INPUT_STALE_MS = 900
const SNAP_M = 5
const HIST_MS = 2500
const MAX_INFLIGHT = 2

/** True inside the Capacitor Android app (its native bridge defines `Capacitor.isNativePlatform`), false in a browser. */
export function isNativeApp() {
  try {
    const cap = globalThis.Capacitor
    return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform())
  } catch {
    return false
  }
}

// ---------- payloads: JSON, UTF-8, base64 (the plugin carries bytes as base64 strings) ----------
const enc = new TextEncoder(), dec = new TextDecoder()
export function encodePayload(msg) {
  const bytes = enc.encode(JSON.stringify(msg))
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
export function decodePayload(b64) {
  try {
    const bin = atob(b64), bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return JSON.parse(dec.decode(bytes))
  } catch {
    return null
  }
}

/** The advertised endpoint name carries the track, so a guest can load it before joining. */
export function endpointName(trackId, driver) {
  return [NAME_TAG, String(trackId).replace(/~/g, ''), String(driver || 'Driver').replace(/~/g, '').slice(0, 20)].join('~')
}
export function parseEndpointName(name) {
  const p = String(name || '').split('~')
  return p.length >= 3 && p[0] === NAME_TAG ? { track: p[1], driver: p.slice(2).join('~') || 'Driver' } : null
}

// ---------- car state packets ----------
const r2 = (v) => Math.round((+v || 0) * 100) / 100
const r3 = (v) => Math.round((+v || 0) * 1000) / 1000
/**
 * One car: [carId, x, y, angle, speed, lap, checkpoint, vx, vz, steer, flags, dmgF, dmgR, dmgL, dmgRt, bestLap, lastLap, q, qa].
 * `y` is the track-plane coordinate (the renderer's z), `lap` the line crossings, `checkpoint` the distance round the lap;
 * flags: 1 throttle, 2 brake, 4 visible, 8 finished. `q`/`qa` (guests' cars only) are the last input applied and how long ago (ms).
 */
export function packCar(c, q = 0, qa = 0) {
  const d = c.dmg || { f: 0, r: 0, l: 0, rt: 0 }
  const flags = (c.thr ? 1 : 0) | (c.brk ? 2 : 0) | (c.vis ? 4 : 0) | (c.fin ? 8 : 0)
  return [c.id, r2(c.x), r2(c.z), r3(c.h), r2(Math.hypot(c.vx, c.vz)), c.cross | 0, r2(c.sp), r2(c.vx), r2(c.vz), r2(c.steer), flags,
    Math.round(d.f), Math.round(d.r), Math.round(d.l), Math.round(d.rt), c.bestLap ?? null, c.lastLap ?? null, q, Math.round(qa)]
}
/** A packet entry as the module's own state record (`applyState` in render-three/main.js reads it). */
export function unpackCar(a) {
  if (!Array.isArray(a) || a.length < 11) return null
  const f = a[10] | 0
  return { i: String(a[0]), x: +a[1], z: +a[2], h: +a[3], sp: +a[6], c: a[5] | 0, vx: +a[7], vz: +a[8], st: +a[9], th: f & 1 ? 1 : 0, b: f & 2 ? 1 : 0, v: f & 4 ? 1 : 0, f: f & 8 ? 1 : 0,
    sl: 0, dm: [a[11], a[12], a[13], a[14]].map((v) => +v || 0), bl: a[15] ?? null, ll: a[16] ?? null, q: a[17] | 0, qa: +a[18] || 0, speed: +a[4] }
}

// ---------- the guest's own car: driven here at once, eased onto the host's copy ----------
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a))
/**
 * Keeps the guest's recent positions and the send time of each input. A host packet says which input it last applied
 * (`q`) and how long ago (`qa`): the guest's own position at send time + `qa` is where the host's copy should be, and the
 * difference is eased in over a few frames (or snapped past `SNAP_M`), moving the remembered path with it so the same
 * error is never counted twice.
 */
export function ownCarSync() {
  const hist = [], sent = new Map()
  let corr = null, crossOff = 0
  function at(t) {
    if (!hist.length) return null
    if (t >= hist[hist.length - 1].t) return hist[hist.length - 1]
    for (let i = hist.length - 2; i >= 0; i--) {
      if (hist[i].t <= t) {
        const A = hist[i], B = hist[i + 1], u = (t - A.t) / (B.t - A.t || 1)
        return { x: A.x + (B.x - A.x) * u, z: A.z + (B.z - A.z) * u, h: A.h + wrapA(B.h - A.h) * u }
      }
    }
    return hist[0]
  }
  const shift = (dx, dz, dh) => { for (const p of hist) { p.x += dx; p.z += dz; p.h += dh } }
  return {
    get pending() { return corr },
    sent(seq, now) {
      sent.set(seq, now)
      if (sent.size > 120) sent.delete(sent.keys().next().value)
    },
    /** Once a frame: ease in what is left of the correction, then remember where the car is. */
    frame(me, dt, now) {
      if (corr) {
        const k = 1 - Math.exp(-dt * 8), c = corr
        const dx = c.x * k, dz = c.z * k, dh = c.h * k, dvx = c.vx * k, dvz = c.vz * k
        me.x += dx; me.z += dz; me.h += dh; me.vx += dvx; me.vz += dvz
        shift(dx, dz, dh)
        c.x -= dx; c.z -= dz; c.h -= dh; c.vx -= dvx; c.vz -= dvz
        if (Math.abs(c.x) + Math.abs(c.z) + Math.abs(c.h) < 0.005) corr = null
      }
      hist.push({ t: now, x: me.x, z: me.z, h: me.h })
      while (hist.length && now - hist[0].t > HIST_MS) hist.shift()
    },
    /** A host state `s` (from `unpackCar`) for this car: position, laps, finish and damage follow the host. */
    host(me, s, now) {
      const sentAt = sent.get(s.q)
      const ref = sentAt != null ? at(sentAt + s.qa) : null
      const ex = s.x - (ref ? ref.x : me.x), ez = s.z - (ref ? ref.z : me.z), eh = wrapA(s.h - (ref ? ref.h : me.h))
      if (!ref || Math.hypot(ex, ez) > SNAP_M) {
        Object.assign(me, { x: me.x + ex, z: me.z + ez, h: me.h + eh, vx: s.vx, vz: s.vz })
        shift(ex, ez, eh)
        corr = null
      } else {
        corr = { x: ex, z: ez, h: eh, vx: (s.vx - me.vx) * 0.5, vz: (s.vz - me.vz) * 0.5 }
      }
      if (s.c !== me.cross) {
        crossOff ||= now
        if (s.c > me.cross || now - crossOff > 600) { me.cross = s.c; crossOff = 0 }
      } else crossOff = 0
      me.fin = !!s.f
      if (s.bl != null) me.bestLap = s.bl
      if (s.ll != null) me.lastLap = s.ll
      if (me.dmg) [me.dmg.f, me.dmg.r, me.dmg.l, me.dmg.rt] = s.dm.map((v) => Math.max(0, Math.min(100, v)))
    },
    reset() { hist.length = 0; sent.clear(); corr = null; crossOff = 0 },
  }
}

// ---------- Nearby Connections transport ----------
function createTransport(onEvent) {
  let plugin = null, ready = null
  const handles = []
  const conns = new Map()
  let inflight = 0

  async function load() {
    if (!isNativeApp()) throw new Error('Offline Multiplayer works in the Android app')
    const mod = await import('@capacitor-trancee/nearby-connections')
    plugin = mod.NearbyConnections
    const on = async (ev, fn) => handles.push(await plugin.addListener(ev, fn))
    await on('onEndpointFound', (e) => onEvent('found', e))
    await on('onEndpointLost', (e) => onEvent('lost', e))
    await on('onEndpointInitiated', (e) => { plugin.acceptConnection({ endpointID: e.endpointID }).catch(() => onEvent('failed', e)) })
    await on('onEndpointConnected', (e) => onEvent('connected', e))
    await on('onEndpointRejected', (e) => onEvent('failed', e))
    await on('onEndpointFailed', (e) => onEvent('failed', e))
    await on('onEndpointDisconnected', (e) => {
      const c = conns.get(e.endpointID)
      if (c) c._closed()
      onEvent('disconnected', e)
    })
    await on('onPayloadReceived', (e) => {
      const c = conns.get(e.endpointID)
      if (!c || e.payloadType !== 'bytes') return
      const msg = decodePayload(e.payload)
      if (msg) c._data(msg)
    })
  }

  return {
    /** Loads the plugin, asks for the Bluetooth, nearby Wi-Fi and location permissions this Android version needs, and sets P2P_STAR. */
    async ready(name) {
      ready ??= load().catch((e) => { ready = null; throw e })
      await ready
      const st = await plugin.requestPermissions()
      if (st && Object.values(st).every((v) => v === 'denied')) throw new Error('permission')
      await plugin.initialize({ endpointName: name, serviceID: SERVICE_ID, strategy: 'star', lowPower: false, autoConnect: false })
    },
    advertise: (name) => plugin.startAdvertising({ endpointName: name, connectionType: 'balanced' }),
    discover: () => plugin.startDiscovery({ lowPower: false }),
    stopDiscovery: () => plugin ? plugin.stopDiscovery().catch(() => {}) : Promise.resolve(),
    request: (endpointID, name) => plugin.requestConnection({ endpointID, endpointName: name }),
    /** A PeerJS-shaped connection, so the module's host and guest message code runs over it unchanged. */
    conn(endpointID) {
      const ls = { data: [], close: [] }
      const c = {
        peer: endpointID, open: true,
        on(ev, fn) { (ls[ev] ||= []).push(fn); return c },
        send(msg) {
          if (!c.open || !plugin) return
          plugin.sendPayload({ endpointID, payload: encodePayload(msg) }).catch(() => {})
        },
        close() {
          if (!c.open) return
          plugin && plugin.disconnect({ endpointID }).catch(() => {})
          c._closed()
        },
        _data(msg) { for (const fn of ls.data) fn(msg) },
        _closed() {
          if (!c.open && !conns.has(endpointID)) return
          c.open = false
          conns.delete(endpointID)
          for (const fn of ls.close) fn()
        },
      }
      conns.set(endpointID, c)
      return c
    },
    /** One payload to many guests in a single call; skipped while earlier ones are still queued, so a slow radio drops frames instead of falling behind. */
    broadcast(ids, msg) {
      if (!plugin || !ids.length || inflight >= MAX_INFLIGHT) return false
      inflight++
      let done = false
      const settle = () => { if (!done) { done = true; inflight-- } }
      setTimeout(settle, 250)
      plugin.sendPayload({ endpointIDs: ids, payload: encodePayload(msg) }).then(settle, settle)
      return true
    },
    async stop() {
      for (const c of [...conns.values()]) c.close()
      conns.clear()
      inflight = 0
      if (!plugin) return
      await plugin.stopAdvertising().catch(() => {})
      await plugin.stopDiscovery().catch(() => {})
      await plugin.reset().catch(() => {})
    },
  }
}

// ---------- lobby screen ----------
const CSS = `#scrOffline .ohint{font-size:12.5px;color:var(--dim);margin:6px 0 10px}#scrOffline .olist{display:flex;flex-direction:column;gap:8px;margin:6px 0 10px}
#scrOffline .olist .tile{min-height:0;padding:12px 14px}#scrOffline .ostat{font-size:13px;font-weight:700;color:var(--acc);margin:8px 0}
#scrOffline .oroster div{padding:5px 0;border-bottom:1px solid var(--line);font-size:14px}#scrOffline .oroster div:last-child{border:0}`

function buildScreen(root) {
  const style = document.createElement('style')
  style.textContent = CSS
  document.head.appendChild(style)
  const el = document.createElement('div')
  el.id = 'scrOffline'
  el.className = 'scr panel hidden'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-labelledby', 'offTitle')
  el.innerHTML = `<h2 id="offTitle">Offline Multiplayer</h2>
<div data-off="choose"><p>Race phones that are right next to you, with no internet. Turn on Bluetooth and Wi-Fi on every phone; Airplane Mode is fine.</p>
  <button class="tile wide" data-offact="host"><b>HOST RACE</b><span>Pick the track and settings; nearby phones can then join</span></button>
  <button class="tile wide" data-offact="join"><b>JOIN RACE</b><span>Find a race hosted on a phone nearby</span></button></div>
<div data-off="join" class="hidden"><label class="f">Nearby races</label><div class="olist" id="offHosts" aria-live="polite"></div></div>
<div data-off="lobby" class="hidden"><p id="offSum"></p><label class="f" id="offRosterL">Drivers</label><div class="oroster" id="offRoster" aria-live="polite"></div></div>
<p class="ostat" id="offStatus" role="status" aria-live="polite"></p>
<p class="ohint" id="offHint"></p>
<div class="nav"><button class="btn navb" data-offact="back" id="offBack">&larr; BACK</button><button class="btn pri navb hidden" data-offact="start" id="offStart">START RACE &rarr;</button></div>`
  root.appendChild(el)
  return el
}

/**
 * Wires Offline Multiplayer into the module. `h` is the renderer's side: its network state (`NET`), cars, race,
 * screens and message handlers. Returns the object render-three/main.js calls from its lobby, loop and messages.
 */
export function initOfflineMultiplayer(h) {
  const native = isNativeApp()
  const q = new URLSearchParams(location.search)
  const st = { view: 'choose', hosts: new Map(), joining: null, autoJoin: q.get('ojoin') || '', seq: 0, own: ownCarSync(), sendT: 0, ctl: new Map() }
  const OFF = { screenId: 'scrOffline', native, wantHost: native && q.get('offline') === 'host' }
  if (q.has('ojoin') || q.has('offline')) {
    const clean = new URLSearchParams(location.search)
    clean.delete('ojoin')
    clean.delete('offline')
    history.replaceState(null, '', location.pathname + (clean.toString() ? '?' + clean : ''))
  }
  const tile = document.getElementById('offlineTile')
  if (tile) tile.classList.toggle('hidden', !native)
  if (!native) {
    return Object.assign(OFF, { open() {}, stop() {}, renderLobby() {}, tick() {}, hostInput() {}, clientWorld() {}, adoptRemoteCars() {}, ctlFor: () => null, followTrack() {}, hostFlowParams() {}, hosting: () => false })
  }
  const el = buildScreen(document.getElementById('menus'))
  const $ = (id) => document.getElementById(id)
  const status = (m) => { $('offStatus').textContent = m || '' }
  const hint = (m) => { $('offHint').textContent = m || '' }
  const myName = () => endpointName(h.trackId, h.myLv().name)

  const tr = createTransport((ev, e) => {
    if (ev === 'found') {
      const info = parseEndpointName(e.endpointName)
      if (!info) return
      st.hosts.set(e.endpointID, { id: e.endpointID, name: e.endpointName, ...info })
      if (st.autoJoin && e.endpointName === st.autoJoin) { st.autoJoin = ''; join(e.endpointID) }
      renderHosts()
    } else if (ev === 'lost') {
      st.hosts.delete(e.endpointID)
      renderHosts()
    } else if (ev === 'connected') {
      if (h.NET.host && h.NET.offline) hostConnected(e.endpointID)
      else if (st.joining === e.endpointID) guestConnected(e.endpointID)
    } else if (ev === 'failed') {
      if (!h.NET.host && st.joining === e.endpointID) {
        st.joining = null
        status('Could not join that race. Move the phones closer and try again.')
        tr.discover().catch(() => {})
      }
    }
  })

  function show(view) {
    st.view = view
    for (const s of el.querySelectorAll('[data-off]')) s.classList.toggle('hidden', s.dataset.off !== view)
    $('offStart').classList.toggle('hidden', !(view === 'lobby' && h.NET.host))
    $('offBack').innerHTML = view === 'lobby' ? '&larr; LEAVE' : '&larr; BACK'
    h.showScreen(OFF.screenId)
  }
  function permissionHint(err) {
    const m = String((err && err.message) || err || '')
    if (/permission|denied|8034|MISSING_PERMISSION/i.test(m)) return 'Allow Nearby devices and Location for this app in Android Settings, then try again.'
    if (/bluetooth|radio|8007|STATUS_RADIO_ERROR/i.test(m)) return 'Turn on Bluetooth (and Wi-Fi), then try again.'
    return 'Check that Bluetooth, Wi-Fi and Location are on, then try again.'
  }

  // ----- host -----
  OFF.hosting = () => OFF.wantHost
  /** Called by `startHost(true)` once the track and setup screens are done: advertise and open the lobby. */
  OFF.startHost = async () => {
    h.NET.offline = true
    h.NET.code = 'NEARBY'
    st.view = 'lobby'
    h.goLobby()
    show('lobby')
    status('Opening the race to nearby phones...')
    try {
      await tr.ready(myName())
      if (!h.NET.offline || !h.NET.host) return
      await tr.advertise(myName())
      if (!h.NET.offline || !h.NET.host) { tr.stop(); return }
      status('Nearby phones can join now.')
      hint('Keep this screen open until everyone has joined.')
    } catch (e) {
      status('Nearby phones could not be reached.')
      hint(permissionHint(e))
    }
  }
  function hostConnected(id) {
    const conn = tr.conn(id)
    h.NET.conns.set(id, conn)
    conn.on('data', (d) => h.hostRecv(conn, d))
    conn.on('close', () => { st.ctl.delete(id); h.dropPlayer(id) })
    conn.send({ t: 'welcome', id })
  }
  OFF.hostInput = (id, d) => {
    const thr = d.th ? 1 : 0, brk = d.b ? 1 : 0, steer = Math.max(-1, Math.min(1, +d.s || 0))
    const prev = st.ctl.get(id)
    if (prev && (d.q | 0) <= prev.q) return
    st.ctl.set(id, { thr, brk, steer, q: d.q | 0, at: performance.now() })
  }
  /** Right after the grid is built on the host: each guest's car is driven here, from that guest's inputs. */
  OFF.adoptRemoteCars = () => {
    for (const c of h.cars.values()) if (!c.ai && c.id !== h.NET.myId) Object.assign(c, { local: true, isPlayer: true, netCtl: true })
  }
  OFF.ctlFor = (c) => {
    const k = st.ctl.get(c.id)
    if (!k || performance.now() - k.at > INPUT_STALE_MS) return { thr: 0, brk: 0, steer: 0 }
    return { thr: k.thr, brk: k.brk, steer: k.steer }
  }

  // ----- guest -----
  function renderHosts() {
    if (st.view !== 'join') return
    const list = [...st.hosts.values()]
    $('offHosts').innerHTML = list.length
      ? list.map((x) => `<button class="tile" data-offhost="${h.esc(x.id)}"><b>${h.esc(x.driver)}</b><span>${h.esc(h.trackName(x.track))}${x.track === h.trackId ? '' : ' · loads that track first'}</span></button>`).join('')
      : ''
    if (!st.joining) status(list.length ? 'Pick a race to join.' : 'Looking for races nearby...')
  }
  async function startJoin() {
    st.hosts.clear()
    show('join')
    renderHosts()
    hint('Ask the host to open the race from the host phone first.')
    try {
      await tr.ready(myName())
      await tr.discover()
    } catch (e) {
      status('Nearby phones could not be reached.')
      hint(permissionHint(e))
    }
  }
  function join(id) {
    const x = st.hosts.get(id)
    if (!x || st.joining) return
    if (x.track !== h.trackId) {
      tr.stop().finally(() => {
        const p = new URLSearchParams(location.search)
        p.set('track', x.track)
        p.set('ojoin', x.name)
        p.delete('room')
        p.delete('offline')
        location.search = p.toString()
      })
      status(`Loading ${h.trackName(x.track)}...`)
      return
    }
    st.joining = id
    status(`Joining ${x.driver}...`)
    tr.stopDiscovery().then(() => tr.request(id, myName())).catch(() => {
      st.joining = null
      status('Could not join that race. Try again.')
      tr.discover().catch(() => {})
    })
  }
  function guestConnected(id) {
    h.resetNet()
    Object.assign(h.NET, { online: true, offline: true, host: false, code: 'NEARBY' })
    const conn = tr.conn(id)
    h.NET.hc = conn
    st.joining = null
    conn.on('data', (d) => {
      if (d && d.t === 'welcome') { h.NET.myId = String(d.id); conn.send(h.hello()); return }
      h.clientRecv(d)
    })
    conn.on('close', () => { if (h.NET.hc === conn) { h.toast('Lost the connection to the host'); h.leaveAll() } })
    status('Joined. Waiting for the host...')
    show('lobby')
  }
  /** The host's lobby is on another track: load it and join again by the same name. */
  OFF.followTrack = (track) => {
    const x = h.NET.hc ? st.hosts.get(h.NET.hc.peer) : null
    const p = new URLSearchParams(location.search)
    p.set('track', track)
    if (x) p.set('ojoin', x.name)
    p.delete('offline')
    tr.stop().finally(() => { location.search = p.toString() })
  }

  // ----- lobby -----
  OFF.renderLobby = () => {
    if (st.view !== 'lobby') return
    const N = h.NET
    $('offRosterL').textContent = `Drivers (${N.players.size}/${h.maxCars})`
    $('offRoster').innerHTML = [...N.players.values()].map((p) => `<div><b style="display:inline-block;min-width:30px;padding:0 4px;margin-right:6px;border-radius:3px;text-align:center;background:${h.esc(p.lv.primary)};color:${h.esc(p.lv.numColor)};${h.chipFont(p.lv)}">${h.esc(p.lv.number)}</b>${h.esc(p.lv.name)}${p.id === 'host' ? ' <span style="color:var(--dim)">(host)</span>' : ''}${p.rd ? '' : ' <span class="lobload">loading…</span>'}</div>`).join('')
    $('offSum').textContent = h.summary()
    if (!N.host && h.mode() === 'lobby') status(N.racing ? 'A race is running. You join the next one.' : 'Waiting for the host to start the race.')
  }

  // ----- the loop: inputs out, states out, the guest's own car eased onto the host's -----
  OFF.tick = (dt) => {
    const N = h.NET, now = performance.now(), me = h.player()
    if (!N.host && me) st.own.frame(me, dt, now)
    st.sendT += dt
    if (st.sendT < 1 / SEND_HZ) return
    st.sendT = 0
    if (N.host) {
      const ids = [...N.conns.keys()]
      if (!ids.length) return
      const cs = []
      h.cars.forEach((c) => {
        const k = c.netCtl ? st.ctl.get(c.id) : null
        cs.push(packCar(c, k ? k.q : 0, k ? now - k.at : 0))
      })
      tr.broadcast(ids, { t: 'o', c: cs, r: h.raceState() })
    } else if (me && N.hc && N.hc.open) {
      const k = h.controls()
      st.seq++
      st.own.sent(st.seq, now)
      N.hc.send({ t: 'i', q: st.seq, th: k.thr ? 1 : 0, b: k.brk ? 1 : 0, s: +(+k.steer || 0).toFixed(2) })
    }
  }
  OFF.clientWorld = (d) => {
    if (!Array.isArray(d.c)) return
    const me = h.player(), now = performance.now()
    for (const a of d.c) {
      const s = unpackCar(a)
      if (!s) continue
      if (me && s.i === me.id) { st.own.host(me, s, now); continue }
      h.applyState(s)
    }
    if (d.r) h.clientRecv({ t: 'w', c: [], r: d.r })
  }
  // ----- screens and menu -----
  OFF.open = () => {
    OFF.wantHost = false
    status('')
    hint('')
    h.setMode('multi')
    show('choose')
  }
  /** The track screen carries this through its reload, so the host flow stays offline. */
  OFF.hostFlowParams = (p) => { if (OFF.wantHost) p.set('offline', 'host'); else p.delete('offline') }
  OFF.stop = () => {
    st.ctl.clear(); st.own.reset(); st.joining = null
    return tr.stop().catch(() => {})
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-offact],[data-offhost]')
    if (!b) return
    if (b.dataset.offhost) { join(b.dataset.offhost); return }
    switch (b.dataset.offact) {
      case 'host': OFF.wantHost = true; h.hostFlow(); break
      case 'join': startJoin(); break
      case 'start': h.pressStart(); break
      case 'back':
        if (st.view === 'lobby') { h.leaveAll(); break }
        if (st.view === 'join') { tr.stop(); show('choose'); break }
        OFF.wantHost = false
        h.menu()
        break
    }
  })
  if (st.autoJoin) setTimeout(startJoin, 200)
  return OFF
}
