// Browser-side helpers for the C++ engine: streaming GPU textures and file fetches straight from JS,
// so hundreds of MB of 4K texture data never pass through WebAssembly memory.
addToLibrary({
  qjs_load_qtx__deps: ['$WebGPU', '$UTF8ToString', '$getWasmTableEntry'],
  qjs_load_qtx: (urlPtr, devicePtr, srgb, cb, user) => {
    const url = UTF8ToString(urlPtr);
    const device = WebGPU.getJsObject(devicePtr);
    Module.qProgress?.(url, 0);
    Module.qGet(url)
    .then(buf => {
      const h = new Uint32Array(buf, 0, 6);
      const fmt = h[1], w = h[2], hh = h[3], layers = h[4], mips = h[5];
      const F = {1: srgb ? 'bc7-rgba-unorm-srgb' : 'bc7-rgba-unorm', 2: 'bc5-rg-unorm', 3: 'bc1-rgba-unorm', 10: 'rgb9e5ufloat'}[fmt];
      const tex = device.createTexture({ size: [w, hh, layers], format: F, mipLevelCount: mips, label: url,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      let off = 24;
      for (let m = 0; m < mips; m++) {
        const mw = Math.max(1, w >> m), mh = Math.max(1, hh >> m);
        let bpr, rows, cw, ch;
        if (fmt === 10) { bpr = mw * 4; rows = mh; cw = mw; ch = mh; }
        else { const bw = Math.ceil(mw / 4), bh = Math.ceil(mh / 4); bpr = bw * (fmt === 3 ? 8 : 16); rows = bh; cw = bw * 4; ch = bh * 4; }
        for (let l = 0; l < layers; l++) {
          device.queue.writeTexture({ texture: tex, mipLevel: m, origin: [0, 0, l] }, buf,
            { offset: off, bytesPerRow: bpr, rowsPerImage: rows }, [cw, ch, 1]);
          off += bpr * rows;
        }
      }
      Module.qProgress?.(url, 1);
      getWasmTableEntry(cb)(WebGPU.importJsTexture(tex), w, hh, layers, mips, user);
    }).catch(e => { console.error(e); Module.qProgress?.(url, -1); getWasmTableEntry(cb)(0, 0, 0, 0, 0, user); });
  },
  qjs_fetch__deps: ['$UTF8ToString', '$getWasmTableEntry', 'malloc'],
  qjs_fetch: (urlPtr, cb, user) => {
    const url = UTF8ToString(urlPtr);
    Module.qProgress?.(url, 0);
    Module.qGet(url)
    .then(buf => {
      const p = _malloc(buf.byteLength); HEAPU8.set(new Uint8Array(buf), p);
      Module.qProgress?.(url, 1);
      getWasmTableEntry(cb)(p, buf.byteLength, user);
    }).catch(e => { console.error(e); Module.qProgress?.(url, -1); getWasmTableEntry(cb)(0, 0, user); });
  },
  qjs_hud__deps: ['$UTF8ToString'],
  qjs_hud: (jsonPtr) => { Module.onHud?.(UTF8ToString(jsonPtr)); },
  qjs_canvas_size: (wPtr, hPtr) => {
    const c = Module.canvas; HEAP32[wPtr >> 2] = c.width; HEAP32[hPtr >> 2] = c.height;
  },
  qjs_render_size: (wPtr, hPtr) => {
    const s = Module.renderSize?.() || [Module.canvas.width, Module.canvas.height];
    HEAP32[wPtr >> 2] = s[0]; HEAP32[hPtr >> 2] = s[1];
  },
  qjs_now: () => performance.now(),
  qjs_hook_errors__deps: ['$WebGPU'],
  qjs_hook_errors: (devicePtr) => {
    const d = WebGPU.getJsObject(devicePtr);
    let n = 0;
    d.addEventListener('uncapturederror', e => { if (n++ < 12) console.error('WebGPU validation: ' + e.error.message); });
  },
  // offscreen mode (headless capture / photo mode): show read-back pixels on a 2D canvas
  qjs_blit: (ptr, w, h, bpr) => {
    const c = Module.canvas;
    const ctx = Module.ctx2d || (Module.ctx2d = c.getContext('2d'));
    const img = new ImageData(w, h);
    for (let y = 0; y < h; y++) img.data.set(HEAPU8.subarray(ptr + y * bpr, ptr + y * bpr + w * 4), y * w * 4);
    ctx.putImageData(img, 0, 0);
    Module.blitCount = (Module.blitCount | 0) + 1;
  },
});
