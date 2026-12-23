/**
 * The page's handle on the Life Sim HD renderer: the C++20 / WebGPU engine built to WebAssembly from native/.
 * Everything is synchronous except device creation, which finishes from the browser's event loop (see start()).
 */
import createLifeSimHd from './wasm/lifesim_hd.mjs';
import type { LifeSimHdWasm } from './wasm/lifesim_hd.mjs';
import wasmUrl from './wasm/lifesim_hd.wasm?url';
import type { MontelloPack } from './MontelloPack';

export type HdQuality = 'low' | 'high' | 'ultra';

/** Prop slots the page can fill with the site's own models (PropKind in native/src/world/Props.h). */
export const MODEL_SLOTS = { sedan: 9, coupe: 10, truck: 11, shrub: 12 } as const;

/** Texture layers in the order of TexLayer in native/src/render/Materials.h. */
export const TEXTURE_LAYERS = ['asphalt', 'concrete', 'grass', 'dirt', 'rock', 'brick', 'siding', 'shingle', 'stucco', 'wood', 'bark', 'leaves'] as const;

const ENGINE_VERSION = 1;
const QUALITY_LEVEL: Record<HdQuality, number> = { low: 0, high: 1, ultra: 2 };
const TEXTURE_FORMATS = ['none', 'RGBA8', 'BC7', 'ASTC', 'ETC2'];

export type HdStats = {
  draws: number;
  triangles: number;
  chunksDrawn: number;
  instances: number;
  gpuMeshes: number;
  gpuMB: number;
  pendingJobs: number;
  chunksReady: [number, number, number];
  chunkCount: number;
  textureFormat: string;
  propsReady: boolean;
};

export class HdEngine {
  private constructor(private readonly wasm: LifeSimHdWasm) {}

  static async load(): Promise<HdEngine> {
    const wasm = await createLifeSimHd({
      locateFile: (path) => (path.endsWith('.wasm') ? wasmUrl : path),
      printErr: (text) => console.warn(`[lifesim-hd] ${text}`),
    });
    if (wasm._fp_version() !== ENGINE_VERSION) throw new Error('The HD renderer and the page are out of step. Reload the page.');
    return new HdEngine(wasm);
  }

  /** Starts device creation on the #fp-canvas canvas; resolves once the renderer is ready, rejects if WebGPU fails. */
  async start(width: number, height: number): Promise<void> {
    if (this.wasm._fp_init(width, height) !== 1) throw new Error(this.message() || 'WebGPU could not start.');
    for (;;) {
      const state = this.wasm._fp_state();
      if (state === 1) return;
      if (state >= 2) throw new Error(this.message() || 'WebGPU could not start.');
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }

  /** 0 starting, 1 ready, 2 failed, 3 device lost. */
  state(): number {
    return this.wasm._fp_state();
  }

  message(): string {
    const at = this.wasm._fp_message();
    const heap = this.wasm.HEAPU8;
    let end = at;
    while (end < heap.length && heap[end] !== 0) end++;
    return new TextDecoder().decode(heap.subarray(at, end));
  }

  resize(width: number, height: number) {
    this.wasm._fp_resize(width, height);
  }

  setQuality(quality: HdQuality) {
    this.wasm._fp_set_quality(QUALITY_LEVEL[quality]);
  }

  setCamera(x: number, y: number, z: number, yaw: number, pitch: number, fovY: number) {
    this.wasm._fp_set_camera(x, y, z, yaw, pitch, fovY);
  }

  /** Ground height under a point (town frame). */
  groundAt(x: number, z: number): number {
    return this.wasm._fp_ground_at(x, z);
  }

  setHour(hour: number) {
    this.wasm._fp_set_hour(hour);
  }

  frame(timeMs: number) {
    this.wasm._fp_frame(timeMs);
  }

  /**
   * Hands Montello to the engine (see MontelloPack.ts), which then streams it in tile by tile. The engine keeps the
   * grids; the rest is copied and freed here. Returns where the pack says to start: x, y, z (town frame) and yaw.
   */
  loadMontello(pack: MontelloPack): { x: number; y: number; z: number; yaw: number } {
    const copy = (a: ArrayBufferView) => this.copyIn(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    const header = copy(pack.header);
    const ground = copy(pack.ground);
    const water = copy(pack.water);
    const surface = copy(pack.surface);
    const roads = copy(pack.roads);
    const buildings = copy(pack.buildings);
    const trees = copy(pack.trees);
    try {
      if (this.wasm._fp_montello_load(header, ground, water, surface, roads, buildings, trees) !== 1) {
        throw new Error(this.message() || 'The Montello map was refused.');
      }
    } finally {
      for (const p of [header, roads, buildings, trees]) this.wasm._fp_free(p);
    }
    const at = this.wasm._fp_spawn() >>> 2;
    const f = this.wasm.HEAPF32;
    return { x: f[at], y: f[at + 1], z: f[at + 2], yaw: f[at + 3] };
  }

  /** One KTX2 texture set (Basis Universal); the engine transcodes it to the best format this GPU takes. */
  uploadTexture(layer: number, detail: boolean, ktx2: Uint8Array): boolean {
    const at = this.copyIn(ktx2);
    try {
      return this.wasm._fp_texture_upload(layer, detail ? 1 : 0, at, ktx2.length) === 1;
    } finally {
      this.wasm._fp_free(at);
    }
  }

  /** Byte ranges of the images embedded in a .glb, so the page can decode them with the browser's image decoders. */
  glbImages(glb: Uint8Array): Array<[number, number]> {
    const at = this.copyIn(glb);
    try {
      const list = this.wasm._fp_glb_images(at, glb.length) >>> 2;
      const u32 = this.wasm.HEAPU32;
      const count = u32[list];
      const out: Array<[number, number]> = [];
      for (let i = 0; i < count; i++) out.push([u32[list + 1 + i * 2], u32[list + 2 + i * 2]]);
      return out;
    } finally {
      this.wasm._fp_free(at);
    }
  }

  /** A glTF binary (meshopt or Draco compressed) for one prop slot, with its images already decoded to RGBA. */
  uploadModel(slot: number, glb: Uint8Array, images: ImageData[]): boolean {
    let size = 4;
    for (const image of images) size += 8 + image.data.length;
    const packed = new Uint8Array(size);
    const view = new DataView(packed.buffer);
    view.setUint32(0, images.length, true);
    let at = 4;
    for (const image of images) {
      view.setUint32(at, image.width, true);
      view.setUint32(at + 4, image.height, true);
      packed.set(image.data, at + 8);
      at += 8 + image.data.length;
    }
    const glbAt = this.copyIn(glb);
    const imagesAt = this.copyIn(packed);
    try {
      return this.wasm._fp_model_upload(slot, glbAt, glb.length, imagesAt, packed.length) === 1;
    } finally {
      this.wasm._fp_free(glbAt);
      this.wasm._fp_free(imagesAt);
    }
  }

  stats(): HdStats {
    const at = this.wasm._fp_stats() >>> 2;
    const f = this.wasm.HEAPF32;
    return {
      draws: f[at],
      triangles: f[at + 1],
      chunksDrawn: f[at + 2],
      instances: f[at + 3],
      gpuMeshes: f[at + 4],
      gpuMB: f[at + 5],
      pendingJobs: f[at + 6],
      chunksReady: [f[at + 8], f[at + 9], f[at + 10]],
      textureFormat: TEXTURE_FORMATS[f[at + 12]] ?? 'none',
      propsReady: f[at + 13] > 0,
      chunkCount: f[at + 14],
    };
  }

  private copyIn(bytes: Uint8Array): number {
    const at = this.wasm._fp_alloc(bytes.length);
    this.wasm.HEAPU8.set(bytes, at);
    return at;
  }
}
