// The Garage's AI paint shop: the driver describes a paint scheme in words and /api/shorttrack-paint has it painted.
// The request goes to the owner's PC (the PC bridge: Claude Code writes the art direction, ChatGPT paints it on the
// vehicle's paint layout, shared/SkinLayout.ts) and comes back as a paint sheet the livery painters wrap on the body;
// while it is made the page asks how it is going every few seconds. When the PC can't take it, the site's own
// designer answers with a scheme of shapes (shared/PaintScheme.ts) instead.
// `opts`: { $, signedIn(), enabled(), layout(), applyScheme(scheme), applySkin(skin) }.
import { SCHEME_LIMITS, sanitizeScheme } from './shared/PaintScheme';
import { cleanSkinRef } from './shared/SkinLayout';

const POLL_MS = 3000;
const GIVE_UP_MS = 9 * 60000;
const TYPICAL_MS = 80000;
const HEX = /^#[0-9a-f]{6}$/i;

/** A finished paint sheet as the server describes it: where it is kept, its name and the colours that go with it. */
export function cleanSkinResult(raw) {
  const ref = cleanSkinRef(raw);
  if (!ref || !raw || typeof raw !== 'object') return null;
  const col = (v, f) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : f), n = raw.num && typeof raw.num === 'object' ? raw.num : {};
  const primary = col(raw.primary, '#888888');
  return { ...ref, primary, secondary: col(raw.secondary, '#ffffff'), accent: col(raw.accent, '#111111'),
    num: { fill: col(n.fill, '#ffffff'), outline: col(n.outline, '#111111'), accent: col(n.accent, col(raw.accent, '#111111')), slant: n.slant === true } };
}

export function initPaintDesigner(opts) {
  const { $ } = opts, input = $('gAiPrompt'), go = $('gAiGo'), note = $('gAiNote'), bar = $('gAiBar'), fill = bar.firstElementChild;
  let busy = false, run = 0;
  input.maxLength = SCHEME_LIMITS.prompt;
  const say = (text, bad) => { note.textContent = text; note.classList.toggle('bad', !!bad); };
  const progress = share => {
    bar.classList.toggle('hidden', share == null);
    if (share == null) return;
    const pct = Math.round(Math.max(0, Math.min(1, share)) * 100);
    fill.style.width = pct + '%'; bar.setAttribute('aria-valuenow', String(pct));
  };

  function refresh() {
    const ok = opts.signedIn(), on = opts.enabled();
    input.disabled = busy || !ok || !on;
    go.disabled = busy || !ok || !on;
    if (busy) return;
    if (!ok) say('Sign in on the library to use the AI paint shop.');
    else if (!on) say('This car keeps its own paint scheme.');
    else if (!note.textContent || note.dataset.idle === '1') { say('Describe any paint scheme. It is painted on your vehicle’s own layout, with room left for the race number.'); note.dataset.idle = '1'; }
  }

  function finish(data) {
    if (data.skin) {
      const skin = cleanSkinResult(data.skin);
      if (!skin) return say('That paint came back empty. Try describing it another way.', true);
      opts.applySkin(skin); say(data.message || `Painted: ${skin.name}.`);
    } else if (data.scheme) {
      const scheme = sanitizeScheme(data.scheme);
      if (!scheme) return say('That design came back empty. Try describing it another way.', true);
      opts.applyScheme(scheme); say(data.message || `Painted: ${scheme.name}.`);
    } else say(data.error || data.message || 'The paint shop could not finish that. Try again.', true);
  }

  async function wait(job, mine) {
    const started = Date.now();
    let misses = 0;
    while (mine === run) {
      await new Promise(next => setTimeout(next, POLL_MS));
      if (mine !== run) return;
      const waited = Date.now() - started;
      if (waited > GIVE_UP_MS) return say('The paint shop is taking too long. Try again in a little while.', true);
      let r, data;
      try { r = await fetch(`/api/shorttrack-paint?job=${job}`, { credentials: 'same-origin' }); data = await r.json(); }
      catch { if (++misses > 5) return say('The paint shop could not be reached. Check your connection and try again.', true); continue; }
      misses = 0;
      if (!r.ok) return say(data.error || 'That paint job was lost. Try again.', true);
      if (data.status === 'queued') { progress(0.04); say(data.ahead ? `In line at the paint shop: ${data.ahead} ahead of you.` : 'In line at the paint shop…'); }
      else if (data.status === 'running') { progress(0.08 + 0.87 * (1 - Math.exp(-waited / TYPICAL_MS))); say(`Painting your ${opts.layout() === 'truck' ? 'truck' : 'car'}… about a minute. You can keep working on the number.`); }
      else if (data.status === 'refused') return say(data.message || 'The AI paint shop only paints vehicles.', true);
      else return finish(data);
    }
  }

  async function generate() {
    const prompt = input.value.trim();
    if (busy || !prompt || !opts.signedIn() || !opts.enabled()) return;
    const mine = ++run;
    busy = true; note.dataset.idle = '0'; refresh(); say('Sending it to the paint shop…'); go.textContent = 'Painting…'; progress(0.02);
    try {
      const r = await fetch('/api/shorttrack-paint', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, layout: opts.layout() }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) say(data.error || 'The paint shop could not finish that. Try again.', true);
      else if (data.refused) say(data.message || 'The AI paint shop only paints vehicles.', true);
      else if (data.pending && data.pending.job) await wait(data.pending.job, mine);
      else finish(data);
    } catch { say('The paint shop could not be reached. Check your connection and try again.', true); }
    if (mine !== run) return;
    busy = false; go.textContent = 'Paint it'; progress(null); refresh();
  }

  go.addEventListener('click', generate);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); generate(); } });
  return { refresh, busy: () => busy };
}
