// The Garage keeps a driver's paint on their library account (/api/shorttrack-paint, D1 shorttrack_garages): each
// vehicle's livery, the vehicle last used and the kept schemes. The browser's copy is the working copy, so the
// Garage opens at once and works signed out; when the page loads, whichever copy was changed last is used, and every
// change after that is sent a moment later.
// `o`: { store, signedIn(), snapshot() -> { last, liveries, saved }, adopt(garage, first), status(text, bad) }.
// `adopt` gets `first` true when this browser has never been in step with the account; it returns true when it kept
// something of this browser's beside the account's copy, which is then sent back.
export const SAVED_MAX = 12;
const KEY = 'sts_garage_at';
const QUIET_MS = 2500;
const RETRY_MS = 20000;

export function initGarageSync(o) {
  let timer = 0, dirty = false, adopting = false, sending = null;
  const stamp = () => Number(o.store.get(KEY, 0)) || 0;
  const body = () => JSON.stringify({ action: 'garage', garage: { ...o.snapshot(), at: stamp() || Date.now() } });

  /** Sends the working copy now. Resolves true when the account has it. */
  function push() {
    clearTimeout(timer);
    if (!o.signedIn()) { o.status('Kept on this device. Sign in on the library to keep it on your account.'); return Promise.resolve(false); }
    if (sending) return sending.then(() => (dirty ? push() : true));
    dirty = false;
    sending = fetch('/api/shorttrack-paint', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: body() })
      .then(r => { if (!r.ok) throw new Error(String(r.status)); o.status('Saved to your account.'); return true; })
      .catch(() => { dirty = true; timer = setTimeout(push, RETRY_MS); o.status('The library could not be reached. Your paint is kept on this device and is saved when it is back.', true); return false; })
      .finally(() => { sending = null; });
    return sending;
  }

  /** Marks the working copy changed; it is sent once the driver stops changing it. */
  function touch() {
    if (adopting) return;
    o.store.set(KEY, Date.now()); dirty = true;
    clearTimeout(timer); timer = setTimeout(push, QUIET_MS);
  }

  /** Reads the account's copy once the driver is known: the newer of the two copies wins. */
  async function load() {
    if (!o.signedIn()) return;
    try {
      const r = await fetch('/api/shorttrack-paint?garage=1', { credentials: 'same-origin' });
      if (!r.ok) return;
      const garage = (await r.json()).garage;
      if (garage && typeof garage === 'object' && Number(garage.at) > stamp()) {
        const first = !stamp();
        let added = false;
        adopting = true;
        try { added = o.adopt(garage, first) === true; } finally { adopting = false; }
        o.store.set(KEY, Number(garage.at)); dirty = false; clearTimeout(timer);
        o.status('Your paint is saved on your account.');
        if (added) touch();
      } else if (!garage || stamp() > Number(garage.at || 0)) {
        if (!stamp()) o.store.set(KEY, Date.now());
        void push();
      } else o.status('Your paint is saved on your account.');
    } catch { /* the working copy stays; the next change tries again */ }
  }

  /** Last chance as the page goes away: a change still waiting is sent with the page's closing request. */
  function flush() {
    if (!dirty || !o.signedIn()) return;
    clearTimeout(timer); dirty = false;
    try { void fetch('/api/shorttrack-paint', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: body() }).catch(() => {}); } catch { /* closing */ }
  }
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

  return { touch, push, load };
}
