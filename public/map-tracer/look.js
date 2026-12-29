/*
  Colours, line styles, motion and effects for the TikTok studio (settings: src/lib/tiktok/look.ts).
  Loaded before studio.js, which calls it at fixed points of a frame. Everything depends only on the time, so the preview and the export match.
*/
"use strict";
window.MapLook = (() => {
  const plain = { colours: null, lineMode: "single", line2: null, lineWidth: 1, glow: 1, neon: false, rider: "", motion: "none", particles: "none", particleColour: null, particleEmoji: "", particleAmount: 0.4, finish: "none", hookMove: "pop", hookBox: null, hookText: null, transition: "flash", transitionColour: "#FFFFFF", grain: 0, scanlines: 0, vignette: 0 };
  const canvas = $("c"), proto = CanvasRenderingContext2D.prototype;
  const fillOf = Object.getOwnPropertyDescriptor(proto, "fillStyle"), strokeOf = Object.getOwnPropertyDescriptor(proto, "strokeStyle"), strokeNow = proto.stroke;
  const three = colour => [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
  const css = (c, a = 1) => `rgba(${c.map(Math.round).join()},${a})`;
  const blend = (a, b, u) => a.map((v, i) => lerp(v, b[i], u));
  let look = plain, painting = false, inHud = false, now = 0, bpm = 120, line2 = [255, 255, 255], accentStroke = "", washes = new Map();

  /* ── Palette ── */
  /** Call before setTheme with the look that is about to be used. */
  function palette(base, next) {
    const c = next && next.colours;
    if (!c) return base;
    const land = three(c.land), line = three(c.border);
    return { bg: c.background, land: c.land, inner: c.counties, edge: c.border, dot: c.stops, base: blend(land, three(c.background), 0.3), pill: css(three(c.label), 0.94), hole: c.background, canopy: c.panel || undefined,
      hud: null, dim: css(blend(three(c.text), three(c.panel || c.background), 0.25)), loc: c.text, track: css(line, 0.35), credit: css(blend(three(c.text), three(c.panel || c.background), 0.35)), mini: c.land, miniEdge: c.border,
      panel: "#141923", line: "#1F2735", field: "#38465E", btn: "#06090E", uiDim: "#93A0B5", ui: null };
  }
  const sprite = (w, h, paint) => { const c = document.createElement("canvas"); c.width = w; c.height = h; paint(c.getContext("2d"), w, h); return c };
  /** Call after setTheme: rebuilds the parts the engine only draws once. */
  function dress(next, beats) {
    look = { ...plain, ...next }; bpm = beats; line2 = look.line2 ? three(look.line2) : [255, 255, 255]; washes.clear();
    const veil = three(look.colours ? look.colours.background : "#0B0E14"), g = overlay.getContext("2d");
    g.clearRect(0, 0, 1, H);
    for (const [from, to, stops] of [[0, 440, [[0, 0.96], [0.72, 0.86], [1, 0]]], [1290, H, [[0, 0], [0.17, 0.88], [1, 0.96]]]]) {
      const fade = g.createLinearGradient(0, from, 0, to);
      for (const [at, a] of stops) fade.addColorStop(at, css(veil, a));
      g.fillStyle = fade; g.fillRect(0, from, 1, to - from);
    }
    if (look.glow !== 1 || look.lineMode !== "single") {
      const tint = look.lineMode === "single" ? rgb : blend(rgb, [255, 255, 255], 0.5);
      sprites.glow = sprite(300, 300, g => { const l = g.createRadialGradient(150, 150, 0, 150, 150, 150); for (const [at, a] of [[0, 0.75], [0.12, 0.42], [0.35, 0.14], [1, 0]]) l.addColorStop(at, css(tint, Math.min(1, a * look.glow))); g.fillStyle = l; g.fillRect(0, 0, 300, 300) });
    }
    if (look.colours) {
      const w = 1080, h = 300, words = fn => sprite(w, h, g => { g.font = font(800, CFG.ctaSize); g.letterSpacing = "3px"; g.textAlign = "center"; g.textBaseline = "middle"; fn(g) });
      sprites.cta = { w, h,
        glow: words(g => { g.fillStyle = css(rgb, 0.45 * Math.min(1, look.glow)); g.shadowColor = accent; for (const b of [70, 34, 14]) { g.shadowBlur = b * Math.min(1.4, look.glow); if (look.glow > 0) g.fillText(CFG.cta, w / 2, h / 2) } }),
        text: words(g => { g.fillStyle = look.colours.text; g.fillText(CFG.cta, w / 2, h / 2) }) };
    }
  }

  /* ── Line colours: the engine paints in one accent, so its accent is swapped as it is set ── */
  function colourAt(u) {
    if (look.lineMode === "rainbow") { const h = ((u - now * 0.18) % 1 + 1) % 1 * 6, f = n => { const k = (n + h * 2) % 12; return 255 * (0.58 - 0.42 * Math.max(-1, Math.min(k - 3, 9 - k, 1))) }; return [f(0), f(8), f(4)] }
    return blend(rgb, line2, 0.5 - 0.5 * Math.cos(look.lineMode === "cycle" ? now * 1.3 : 2 * Math.PI * (u - now * 0.08)));
  }
  function wash(alpha, faded) {
    const at = ctx.getTransform(), scale = canvas.width / W, shade = c => css(faded === null ? c : blend(pal.base, c, faded), alpha);
    if (look.lineMode === "cycle") return shade(colourAt(0));
    if (at.e || at.f) return shade(colourAt((at.e / scale - 60 + at.f / scale - 420) / 1920));
    const key = `${alpha}|${faded}`;
    if (!washes.has(key)) { const g = ctx.createLinearGradient(60, 420, 1020, 1380); for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, shade(colourAt(i / 12))); washes.set(key, g) }
    return washes.get(key);
  }
  function repaint(value, stroke) {
    if (stroke) accentStroke = "";
    if (typeof value !== "string") return value;
    if (value === "#fff" && look.colours) return inHud ? look.colours.text : look.colours.labelText;
    let alpha = 1, faded = null;
    if (value.startsWith("rgb(")) {
      const parts = value.slice(4, -1).split(",").map(Number), i = rgb.map((v, n) => Math.abs(v - pal.base[n])).reduce((best, v, n, all) => v > all[best] ? n : best, 0);
      faded = rgb[i] === pal.base[i] ? 1 : clamp((parts[i] - pal.base[i]) / (rgb[i] - pal.base[i]), 0, 1);
    } else if (value.startsWith(`rgba(${rgb.join()},`)) alpha = parseFloat(value.slice(value.lastIndexOf(",") + 1));
    else if (value !== accent) return value;
    if (stroke) accentStroke = faded === null ? "accent" : "route";
    if (ctx.globalCompositeOperation === "lighter") alpha = Math.min(1, alpha * look.glow);
    if (look.lineMode !== "single") return wash(+alpha.toFixed(3), faded === null ? null : +faded.toFixed(2));
    return faded === null && value !== accent ? css(rgb, alpha) : value;
  }
  Object.defineProperty(ctx, "fillStyle", { configurable: true, get() { return fillOf.get.call(ctx) }, set(value) { fillOf.set.call(ctx, painting ? repaint(value, false) : value) } });
  Object.defineProperty(ctx, "strokeStyle", { configurable: true, get() { return strokeOf.get.call(ctx) }, set(value) { strokeOf.set.call(ctx, painting ? repaint(value, true) : value) } });
  ctx.stroke = (...args) => {
    if (!painting || inHud || !accentStroke || (look.lineWidth === 1 && !look.neon)) return strokeNow.apply(ctx, args);
    const at = ctx.getTransform(), wide = ctx.lineWidth;
    if (!at.e && !at.f) ctx.lineWidth = wide * look.lineWidth;
    strokeNow.apply(ctx, args);
    if (look.neon && accentStroke === "route") {
      const before = ctx.strokeStyle;
      strokeOf.set.call(ctx, "rgba(255,255,255,.85)"); ctx.lineWidth = Math.max(1, wide * look.lineWidth * 0.34);
      strokeNow.apply(ctx, args); strokeOf.set.call(ctx, before);
    }
    ctx.lineWidth = wide;
  };

  const begin = time => { now = time; washes.clear(); painting = Boolean(look.colours) || look.lineMode !== "single" || look.lineWidth !== 1 || look.glow !== 1 || look.neon };
  const end = () => { painting = false; inHud = false };
  const camera = cam => {
    if (look.motion === "sway") return { x: cam.x + Math.sin(now * 0.8) * 26 / cam.k, y: cam.y + Math.sin(now * 0.55 + 1) * 20 / cam.k, k: cam.k * (1 + 0.012 * Math.sin(now * 0.6)) };
    if (look.motion === "beat") { const phase = now * bpm / 60 % 1; return { ...cam, k: cam.k * (1 + 0.045 * Math.exp(-phase * 6)) } }
    if (look.motion === "shake") return { x: cam.x + (Math.sin(now * 13) + Math.sin(now * 21.7)) * 4 / cam.k, y: cam.y + (Math.sin(now * 15.3 + 2) + Math.sin(now * 19.1)) * 4 / cam.k, k: cam.k };
    return cam;
  };

  /* ── Things on top of the map ── */
  const emojiArt = new Map();
  const emoji = text => { if (!emojiArt.has(text)) emojiArt.set(text, sprite(192, 192, g => { g.font = '140px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 96, 104) })); return emojiArt.get(text) };
  const party = ["#FF3B5C", "#FFD21F", "#2ED9FF", "#7CFF4F", "#C44BFF", "#FF8A1F"];
  const wrap = (v, size) => (v % size + size) % size;
  function particles() {
    const kind = look.particles, n = Math.round((kind === "emoji" ? 6 : 24) + look.particleAmount * (kind === "emoji" ? 34 : 170));
    if (kind === "none" || !look.particleAmount) return;
    const tint = look.particleColour || { snow: "#FFFFFF", rain: "#9CC9FF", embers: "#FF8A3C", stars: "#FFFFFF", bubbles: "#BFEFFF" }[kind];
    ctx.save();
    for (let i = 0; i < n; i++) {
      const a = hash(i + 0.13), b = hash(i + 0.37), c = hash(i + 0.61), d = hash(i + 0.83);
      if (kind === "stars") { ctx.globalAlpha = 0.15 + 0.75 * (0.5 + 0.5 * Math.sin(now * (1.5 + c * 3) + d * 6.3)) ** 2; ctx.fillStyle = tint; const x = a * W, y = b * H, r = 2 + c * 5; ctx.beginPath(); ctx.moveTo(x, y - r * 2); ctx.quadraticCurveTo(x, y, x + r * 2, y); ctx.quadraticCurveTo(x, y, x, y + r * 2); ctx.quadraticCurveTo(x, y, x - r * 2, y); ctx.quadraticCurveTo(x, y, x, y - r * 2); ctx.fill(); continue }
      const up = kind === "embers" || kind === "bubbles", speed = { snow: 90, rain: 1500, embers: 130, bubbles: 100, confetti: 210, emoji: 170 }[kind] * (0.6 + c * 0.8);
      const y = wrap(b * (H + 200) + (up ? -1 : 1) * speed * now, H + 200) - 100, x = wrap(a * W + (kind === "rain" ? y * 0.08 : Math.sin(now * (0.6 + d) + d * 9) * 40), W);
      ctx.globalAlpha = 0.45 + d * 0.5; ctx.fillStyle = tint;
      if (kind === "rain") { ctx.globalAlpha *= 0.6; ctx.fillRect(x, y, 2.5, 46 + c * 40) }
      else if (kind === "confetti") { ctx.save(); ctx.translate(x, y); ctx.rotate(now * (1 + c * 4) + d * 6); ctx.scale(1, Math.cos(now * (3 + d * 5) + a * 6)); ctx.fillStyle = look.particleColour && i % 2 ? look.particleColour : party[i % party.length]; ctx.fillRect(-9, -6, 18, 12); ctx.restore() }
      else if (kind === "emoji") { ctx.save(); ctx.globalAlpha = 0.92; ctx.translate(x, y); ctx.rotate(Math.sin(now * (1 + c) + d * 6) * 0.35); const r = 38 + c * 34; ctx.drawImage(emoji(look.particleEmoji), -r, -r, r * 2, r * 2); ctx.restore() }
      else if (kind === "bubbles") { ctx.strokeStyle = tint; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 8 + c * 22, 0, 6.2832); ctx.stroke(); ctx.beginPath(); ctx.arc(x - 3 - c * 7, y - 3 - c * 7, 2 + c * 3, 0, 6.2832); ctx.fill() }
      else { const flicker = kind === "embers" ? 0.6 + 0.4 * Math.sin(now * 9 + d * 20) : 1; ctx.globalAlpha *= flicker; ctx.beginPath(); ctx.arc(x, y, kind === "snow" ? 2.5 + c * 6 : 2 + c * 4, 0, 6.2832); ctx.fill() }
    }
    ctx.restore();
  }
  function rider(x, y, shown) {
    if (!look.rider || !shown) return;
    const r = 66 + 4 * Math.sin(now * 9);
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = 18 * canvas.width / W; ctx.drawImage(emoji(look.rider), x - r, y - r + 3 * Math.sin(now * 14), r * 2, r * 2); ctx.restore();
  }
  /** `since` is the seconds after the last stop. */
  function finish(since) {
    if (look.finish === "none" || since < 0) return;
    ctx.save();
    if (look.finish === "confetti") for (let i = 0; i < 240; i++) {
      const side = i % 2 ? 1 : -1, power = 700 + hash(i + 0.2) * 1100, angle = -Math.PI / 2 - side * (0.15 + hash(i + 0.4) * 0.75), drag = 1 - Math.exp(-since * 1.7);
      const x = W / 2 + side * 520 + Math.cos(angle) * power * drag * 0.62, y = 1500 + Math.sin(angle) * power * drag * 0.9 + 260 * since * since * 0.55;
      if (y > H + 20) continue;
      ctx.save(); ctx.translate(x, y); ctx.rotate(since * (2 + hash(i) * 7)); ctx.scale(1, Math.cos(since * (4 + hash(i + 0.7) * 8))); ctx.fillStyle = party[i % party.length]; ctx.fillRect(-11, -7, 22, 14); ctx.restore();
    } else if (look.finish === "fireworks") for (let burst = 0; burst < 9; burst++) {
      const age = since - burst * 0.42;
      if (age < 0 || age > 1.6) continue;
      const cx = 160 + hash(burst + 0.3) * 760, cy = 520 + hash(burst + 0.6) * 620, spread = 330 * (1 - Math.exp(-age * 3)), fade = (1 - age / 1.6) ** 1.5;
      ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.lineWidth = 5; ctx.globalAlpha = fade; ctx.strokeStyle = burst % 3 ? party[burst % party.length] : accent;
      ctx.beginPath();
      for (let i = 0; i < 40; i++) { const a = i / 40 * 6.2832, d = spread * (0.55 + 0.45 * hash(burst * 50 + i)), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d + 90 * age * age; ctx.moveTo(x, y); ctx.lineTo(x - Math.cos(a) * 26 * fade, y - Math.sin(a) * 26 * fade) }
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ── The whole picture ── */
  let noise = null, screen = null;
  function overAll() {
    if (look.vignette > 0) { const g = ctx.createRadialGradient(W / 2, H / 2, 560, W / 2, H / 2, 1180); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${0.9 * look.vignette})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H) }
    if (look.scanlines > 0) {
      screen ??= sprite(4, 6, g => { g.fillStyle = "#000"; g.fillRect(0, 0, 4, 3) });
      ctx.save(); ctx.globalAlpha = 0.42 * look.scanlines; ctx.fillStyle = ctx.createPattern(screen, "repeat"); ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.07 * look.scanlines; ctx.fillStyle = "#fff"; ctx.fillRect(0, wrap(now * 420, H + 300) - 300, W, 220); ctx.restore();
    }
    if (look.grain > 0) {
      noise ??= sprite(256, 256, g => { const d = g.createImageData(256, 256); let s = 7; for (let i = 0; i < d.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const v = s >> 16 & 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255 } g.putImageData(d, 0, 0) });
      const step = Math.floor(now * 24), dx = Math.floor(hash(step) * 256), dy = Math.floor(hash(step + 0.5) * 256);
      ctx.save(); ctx.globalAlpha = 0.24 * look.grain; ctx.globalCompositeOperation = "overlay"; ctx.translate(-dx * 2, -dy * 2); ctx.scale(2, 2); ctx.fillStyle = ctx.createPattern(noise, "repeat"); ctx.fillRect(0, 0, W / 2 + 256, H / 2 + 256); ctx.restore();
    }
  }
  /** `at` is the time from the cut: below 0 is still the opening, above 0 is the map. */
  function cut(at) {
    const kind = look.transition, colour = look.transitionColour;
    ctx.save(); ctx.fillStyle = colour;
    if (kind === "wipe" && Math.abs(at) < 0.34) { const lean = 260, edge = at < 0 ? lerp(-lean, W, 1 + at / 0.34) : lerp(-lean, W + lean, at / 0.34); ctx.beginPath(); if (at < 0) { ctx.moveTo(0, 0); ctx.lineTo(edge + lean, 0); ctx.lineTo(edge, H); ctx.lineTo(0, H) } else { ctx.moveTo(edge, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(edge - lean, H) } ctx.fill() }
    else if (kind === "iris" && Math.abs(at) < 0.42) { ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(W / 2, 890, 1420 * (Math.abs(at) / 0.42) ** 1.6, 0, 6.2832, true); ctx.fill("evenodd") }
    else if (kind === "glitch" && Math.abs(at) < 0.38) {
      const force = 1 - Math.abs(at) / 0.38, step = Math.floor((at + 1) * 30), scale = canvas.width / W;
      for (let i = 0; i < 16; i++) { const y = Math.floor(hash(step * 17 + i) * (H - 160)), h = 30 + Math.floor(hash(step * 13 + i + 0.4) * 130); ctx.drawImage(canvas, 0, y * scale, canvas.width, h * scale, (hash(step * 7 + i + 0.8) - 0.5) * 420 * force, y, W, h) }
      ctx.globalAlpha = 0.75 * force ** 3; ctx.fillRect(0, 0, W, H);
    } else if (kind === "flash") { const u = at < 0 ? clamp(1 + at / 0.22, 0, 1) ** 2 : (1 - clamp(at / 0.5, 0, 1)) ** 2; if (u > 0) { ctx.globalAlpha = u; ctx.fillRect(0, 0, W, H) } }
    ctx.restore();
  }

  /* ── The opening text ── */
  const cluster = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  const letters = text => cluster ? [...cluster.segment(text)].map(part => part.segment) : Array.from(text);
  /** Moves the canvas for this moment and returns how to paint each line of words. */
  function hookPose(time, height) {
    const move = look.hookMove, u = clamp((time - 0.05) / 0.28, 0, 1), pulse = 1 + 0.012 * Math.sin(time * 5.2);
    let scale = pulse, x = 0, y = 0, turn = Math.sin(time * 2.1) * 0.006, alpha = Math.min(1, u * 2);
    if (move === "pop" || move === "wave" || move === "glitch" || move === "shake") scale *= Math.max(0.01, back(u));
    if (move === "slam") { const v = clamp((time - 0.05) / 0.2, 0, 1); scale *= lerp(3.4, 1, v * v * v); const after = time - 0.25; if (after > 0 && after < 0.45) { x = Math.sin(after * 70) * 22 * (1 - after / 0.45); y = Math.cos(after * 61) * 16 * (1 - after / 0.45) } }
    if (move === "bounce") { let v = clamp((time - 0.05) / 0.9, 0, 1); const n = 7.5625, d = 2.75; v = v < 1 / d ? n * v * v : v < 2 / d ? n * (v -= 1.5 / d) * v + 0.75 : v < 2.5 / d ? n * (v -= 2.25 / d) * v + 0.9375 : n * (v -= 2.625 / d) * v + 0.984375; y = -(1000 + height) * (1 - v) }
    if (move === "slide") x = -1300 * (1 - clamp((time - 0.05) / 0.45, 0, 1)) ** 3;
    if (move === "fade") alpha = smooth(0, 0.8, time);
    if (move === "shake") { x = Math.sin(time * 38) * 5; turn = Math.sin(time * 31) * 0.014 }
    return { scale, x, y, turn, alpha };
  }
  function hookWords(line, y, width, time, order, paint) {
    const move = look.hookMove;
    if (move === "type" || move === "wave") {
      ctx.textAlign = "left";
      let before = "";
      const parts = letters(line);
      for (const [i, part] of parts.entries()) {
        const shown = move === "wave" || time > 0.35 + (order + i) * Math.min(0.055, 2.4 / Math.max(1, order + parts.length));
        if (shown) paint(part, -width / 2 + ctx.measureText(before).width, y + (move === "wave" ? Math.sin(time * 6 - i * 0.55) * 11 : 0));
        before += part;
      }
      ctx.textAlign = "center";
      return parts.length;
    }
    if (move === "glitch") { const step = Math.floor(time * 14), hit = time < 0.6 || hash(step) > 0.72; if (hit) { const fill = ctx.fillStyle, alpha = ctx.globalAlpha; ctx.globalAlpha = alpha * 0.8; for (const [colour, side] of [["#00E5FF", -1], ["#FF2B6B", 1]]) { ctx.fillStyle = colour; ctx.fillText(line, side * (6 + hash(step + 0.3) * 12), y + side * 3) } ctx.fillStyle = fill; ctx.globalAlpha = alpha; paint(line, (hash(step + 0.6) - 0.5) * 14, y); return 0 } }
    paint(line, 0, y);
    return 0;
  }

  return { dress, palette, begin, end, camera, particles, rider, finish, overAll, cut, hookPose, hookWords, hudOn: on => { inHud = on }, get look() { return look } };
})();
