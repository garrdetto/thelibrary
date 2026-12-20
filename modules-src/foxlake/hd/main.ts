/**
 * Life Sim HD (opened with ?hd=1): Montello drawn by the C++20 / WebGPU renderer in native/, built to WebAssembly.
 * This first stage is a free camera over Montello exactly as Life Sim plays it (the same map, World Editor edits and
 * Lake Montello level, packed by MontelloPack.ts). When the browser has no WebGPU, or the renderer can't start, the
 * regular Life Sim page starts instead.
 */
import { savedQuality, saveQuality } from '../../../engine/render/Quality';
import { loadMontello } from '../boot';
import { findMainStreet } from '../lake/Spawn';
import { HdEngine, TEXTURE_LAYERS, type HdQuality } from './Engine';
import { buildMontelloPack } from './MontelloPack';

const params = new URLSearchParams(location.search);
const TIERS: HdQuality[] = ['low', 'high', 'ultra'];
const TIER_LABELS: Record<HdQuality, string> = { low: 'Low', high: 'High', ultra: 'Ultra' };
/** Render scale per tier: Low draws at CSS pixels (1080p on a 1080p screen), High and Ultra follow devicePixelRatio. */
const PIXEL_RATIO: Record<HdQuality, number> = { low: 1, high: 1.5, ultra: 2 };
const MAX_WIDTH = 3840;
const MAX_HEIGHT = 2160;
const ASSET_ROOT = '/modules/foxlake-hd/textures/';

/** Every 3D module starts on its lowest setting; the player's saved choice or ?quality= raise it. */
function resolveTier(): HdQuality {
  const override = params.get('quality');
  if (override && (TIERS as string[]).includes(override)) return override as HdQuality;
  const saved = savedQuality();
  if (saved === 'medium') return 'high';
  return saved && (TIERS as string[]).includes(saved) ? (saved as HdQuality) : 'low';
}

let regular: () => void = () => {};

/** Starts the regular Life Sim page instead, with a note saying why. */
function fallBack(reason: string) {
  console.warn(`[lifesim-hd] ${reason}`);
  document.getElementById('hdRoot')?.remove();
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = false;
  const note = document.createElement('div');
  note.className = 'chip';
  note.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:70;max-width:min(560px,calc(100vw - 24px));text-align:center;pointer-events:none';
  note.textContent = `${reason} Opening the regular view.`;
  document.body.append(note);
  setTimeout(() => note.remove(), 9000);
  regular();
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) != null;
  } catch {
    return false;
  }
}

function buildUi(tier: HdQuality) {
  const root = document.createElement('div');
  root.id = 'hdRoot';
  root.innerHTML = `
    <canvas id="fp-canvas" tabindex="0" aria-label="Montello in HD" style="position:fixed;inset:0;width:100vw;height:100vh;display:block;outline:none;touch-action:none"></canvas>
    <div class="chip" id="hdPanel" style="position:fixed;left:12px;top:12px;z-index:20;padding:10px 12px;display:grid;gap:8px;min-width:220px">
      <strong style="font-size:15px">Life Sim HD</strong>
      <label style="display:flex;gap:8px;align-items:center">Graphics <select id="hdQuality" aria-label="Graphics" style="font:inherit;padding:2px 6px;border-radius:6px"></select></label>
      <label style="display:grid;gap:4px">Time of day <span id="hdHourText"></span><input id="hdHour" type="range" min="5" max="23" step="0.25" value="10.5" /></label>
      <span id="hdStats" style="color:var(--soft);font-size:12px;white-space:pre"></span>
      <a id="hdClassic" style="color:var(--bronze);font-size:12px">Open the regular view</a>
    </div>
    <div class="chip" id="hdHelp" style="position:fixed;right:12px;bottom:12px;z-index:20;padding:8px 12px;color:var(--soft);font-size:12px;max-width:min(360px,calc(100vw - 24px))">
      Click the view, then move with W A S D, rise and sink with E and Q, hold Shift to go faster. Drag or move the mouse to look. On touch screens drag to look and use two fingers to move.
    </div>
    `;
  document.body.append(root);
  const select = root.querySelector<HTMLSelectElement>('#hdQuality')!;
  for (const t of TIERS) select.add(new Option(TIER_LABELS[t], t, t === tier, t === tier));
  const plain = new URL(location.href);
  plain.searchParams.delete('hd');
  root.querySelector<HTMLAnchorElement>('#hdClassic')!.href = plain.toString();
  return root;
}

/** Keyboard, mouse and touch free-fly camera. Yaw 0 looks toward -z (native/src/render/Renderer.h Camera). */
class FlyCamera {
  x = 0;
  y = 1.7;
  z = 0;
  yaw = 0;
  pitch = -0.05;
  /** Ground height under the camera (it never goes below eye height over it). */
  ground: (x: number, z: number) => number = () => 0;
  private keys = new Set<string>();
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private touches = new Map<number, { x: number; y: number }>();
  private touchMove = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('click', () => {
      canvas.focus();
      if (matchMedia('(pointer: fine)').matches) void canvas.requestPointerLock?.();
    });
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === canvas) this.look(e.movementX, e.movementY);
      else if (this.dragging) {
        this.look(e.clientX - this.lastX, e.clientY - this.lastY);
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    addEventListener('mouseup', () => (this.dragging = false));
    canvas.addEventListener('touchstart', (e) => this.onTouch(e), { passive: false });
    canvas.addEventListener('touchmove', (e) => this.onTouch(e), { passive: false });
    canvas.addEventListener('touchend', (e) => this.onTouch(e), { passive: false });
    canvas.addEventListener('touchcancel', (e) => this.onTouch(e), { passive: false });
  }

  private look(dx: number, dy: number) {
    this.yaw -= dx * 0.0025;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - dy * 0.0025));
  }

  private onTouch(e: TouchEvent) {
    e.preventDefault();
    const seen = new Set<number>();
    for (const t of Array.from(e.touches)) {
      seen.add(t.identifier);
      const last = this.touches.get(t.identifier);
      if (last && e.touches.length === 1) this.look((t.clientX - last.x) * 1.5, (t.clientY - last.y) * 1.5);
      if (last && e.touches.length >= 2) this.touchMove += (last.y - t.clientY) * 0.05;
      this.touches.set(t.identifier, { x: t.clientX, y: t.clientY });
    }
    for (const id of [...this.touches.keys()]) if (!seen.has(id)) this.touches.delete(id);
  }

  update(dt: number) {
    const k = this.keys;
    const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? 40 : 10) * dt;
    let forward = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const side = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const rise = (k.has('KeyE') || k.has('Space') ? 1 : 0) - (k.has('KeyQ') || k.has('ControlLeft') ? 1 : 0);
    if (this.touchMove) {
      forward += Math.max(-3, Math.min(3, this.touchMove));
      this.touchMove *= 0.8;
      if (Math.abs(this.touchMove) < 0.01) this.touchMove = 0;
    }
    const cp = Math.cos(this.pitch);
    const fx = -Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = -Math.cos(this.yaw) * cp;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    this.x += (fx * forward + rx * side) * speed;
    this.y += (fy * forward + rise) * speed;
    this.z += (fz * forward + rz * side) * speed;
    const floor = this.ground(this.x, this.z) + 0.6;
    this.y = Math.max(floor, Math.min(floor + 600, this.y));
  }
}

function hourText(hour: number) {
  const h = Math.floor(hour) % 24;
  const m = Math.round((hour - Math.floor(hour)) * 60);
  const suffix = h < 12 ? 'AM' : 'PM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${suffix}`;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Texture sets stream in after the first frame; the renderer draws tinted stand-ins until each arrives. */
function streamTextures(engine: HdEngine) {
  for (const [layer, name] of TEXTURE_LAYERS.entries()) {
    for (const detail of [false, true]) {
      void fetchBytes(`${ASSET_ROOT}${name}-${detail ? 'detail' : 'albedo'}.ktx2`)
        .then((bytes) => {
          if (!engine.uploadTexture(layer, detail, bytes)) console.warn(`[lifesim-hd] ${name}: ${engine.message()}`);
        })
        .catch((e) => console.warn('[lifesim-hd] texture unavailable:', e));
    }
  }
}

/** `?at=<x>,<z>`: a Montello map point to start at (as on the regular page). */
function startAt(): { x: number; z: number } | null {
  const parts = (params.get('at') ?? '').split(',');
  if (parts.length !== 2) return null;
  const [x, z] = parts.map((v) => (v.trim() ? Number(v) : NaN));
  return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
}

async function main() {
  if (!(await hasWebGpu())) return fallBack('The HD view needs WebGPU, which this browser does not offer.');
  const loadText = document.getElementById('load-text');
  if (loadText) loadText.textContent = 'Loading Montello in HD…';
  let tier = resolveTier();
  const root = buildUi(tier);
  const canvas = root.querySelector<HTMLCanvasElement>('#fp-canvas')!;
  const size = () => {
    const ratio = Math.min(devicePixelRatio || 1, PIXEL_RATIO[tier]);
    const w = Math.max(1, Math.min(MAX_WIDTH, Math.round(canvas.clientWidth * ratio)));
    const h = Math.max(1, Math.min(MAX_HEIGHT, Math.round(canvas.clientHeight * ratio)));
    canvas.width = w;
    canvas.height = h;
    return [w, h] as const;
  };
  let engine: HdEngine;
  let spawn: { x: number; y: number; z: number; yaw: number };
  try {
    const [loaded, { land }] = await Promise.all([HdEngine.load(), loadMontello()]);
    engine = loaded;
    const [w, h] = size();
    engine.setQuality(tier);
    await engine.start(w, h);
    // Start on Main Street's kerb like the regular page, or at ?at= (map metres); town frame turns z.
    const at = startAt();
    const street = findMainStreet(land);
    const start = at ? { x: at.x, z: -at.z, yaw: 0 } : { x: street.x, z: -street.z, yaw: -street.heading };
    spawn = engine.loadMontello(buildMontelloPack(land, { spawn: start }));
  } catch (e) {
    return fallBack(`The HD renderer could not start (${(e as Error).message}).`);
  }
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = true;
  streamTextures(engine);

  new ResizeObserver(() => {
    const [w, h] = size();
    engine.resize(w, h);
  }).observe(canvas);

  const select = root.querySelector<HTMLSelectElement>('#hdQuality')!;
  select.addEventListener('change', () => {
    tier = select.value as HdQuality;
    saveQuality(tier);
    const [w, h] = size();
    engine.setQuality(tier);
    engine.resize(w, h);
  });
  const hour = root.querySelector<HTMLInputElement>('#hdHour')!;
  const hourLabel = root.querySelector<HTMLElement>('#hdHourText')!;
  const setHour = () => {
    engine.setHour(Number(hour.value));
    hourLabel.textContent = hourText(Number(hour.value));
  };
  hour.addEventListener('input', setHour);
  setHour();

  const camera = new FlyCamera(canvas);
  camera.ground = (x, z) => engine.groundAt(x, z);
  camera.x = spawn.x;
  camera.y = spawn.y + 1.7;
  camera.z = spawn.z;
  camera.yaw = spawn.yaw;
  const statsEl = root.querySelector<HTMLElement>('#hdStats')!;
  let last = performance.now();
  let frames = 0;
  let fpsAt = last;
  let fps = 0;
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    camera.update(dt);
    engine.setCamera(camera.x, camera.y, camera.z, camera.yaw, camera.pitch, (55 * Math.PI) / 180);
    engine.frame(now);
    if (engine.state() >= 2) {
      statsEl.textContent = '';
      const lost = document.createElement('div');
      lost.className = 'chip';
      lost.style.cssText = 'position:fixed;z-index:70;left:50%;top:50%;transform:translate(-50%,-50%);padding:14px 18px;display:grid;gap:10px;text-align:center';
      lost.textContent = `The graphics device stopped (${engine.message() || 'unknown reason'}).`;
      const again = document.createElement('button');
      again.textContent = 'Reload';
      again.className = 'rr-btn';
      again.onclick = () => location.reload();
      lost.append(again);
      root.append(lost);
      return;
    }
    frames++;
    if (now - fpsAt > 500) {
      fps = (frames * 1000) / (now - fpsAt);
      frames = 0;
      fpsAt = now;
      const s = engine.stats();
      const ready = s.chunksReady[2];
      statsEl.textContent =
        `${fps.toFixed(0)} fps · ${canvas.width}×${canvas.height}\n` +
        `${s.draws} draws · ${(s.triangles / 1e6).toFixed(2)} M triangles\n` +
        `${s.instances} instanced props · ${s.gpuMB.toFixed(0)} MB on the GPU\n` +
        (ready < s.chunkCount ? `loading ${ready} of ${s.chunkCount} areas` : `textures ${s.textureFormat}`);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/** Entry from index.ts; `fallback` starts the regular Life Sim page. */
export function startHd(fallback: () => void): void {
  regular = fallback;
  main().catch((e: unknown) => fallBack(`The HD view stopped (${(e as Error).message}).`));
}
