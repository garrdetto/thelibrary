/*
  TikTok studio layer for the Route Video Generator (engine.html).
  engine.html is the owner's file, unchanged except for the script tag that loads this one, so a newer engine can be dropped in.
  With ?studio=1 this takes over the clock: a hook over a sped-up preview, a flash, then the route, at an exact length,
  and exports it frame by frame with WebCodecs. The admin page and the PC worker both drive window.MapTracer.
*/
"use strict";
if (new URLSearchParams(location.search).get("studio") === "1") {
  const HOOK = 5, FLASH_IN = 0.22, BLUE_NOTE = [0, 3, 5, 7, 10];
  const engine = { draw, hud, camAt, headAt, fillCounties, buildScene }, engineGenerate = generate;
  let project = null, solved = null, clockT = 0, running = false, token = 0, exporting = false, wantStart = null, lastFrame = 0, teaser = null, teasing = false, painting = false, renderScale = 1;
  const watchers = new Set();
  const tell = (kind, detail) => { for (const fn of watchers) try { fn(kind, detail) } catch {} };

  document.body.classList.add("embed");
  setPlaying(false);
  generate = async () => {};
  const fontReady = new FontFace("TikTok Sans", "url(/map-tracer/tiktok-sans.woff2)", { weight: "300 900" }).load().then(face => { document.fonts.add(face) }).catch(() => {});

  stateShape = async (st, signal) => {
    if (st === "WI") return stateFromTopo(WI_TOPO, "55");
    if (!atlas) {
      const response = await fetch("/map-tracer/counties-10m.json", { signal });
      if (!response.ok) throw Error("The map boundary file could not be loaded.");
      atlas = await response.json();
    }
    return stateFromTopo(atlas, STATES[st][0]);
  };
  online = async () => true;
  fillCounties = () => {
    engine.fillCounties();
    if (wantStart !== null && [...$("start").options].some(option => option.value === wantStart)) $("start").value = wantStart;
  };
  buildScene = (d, rows, sol) => { solved = { search: project ? project.search : "", rows, sol, total: d.rows.length }; return engine.buildScene(d, rows, sol) };
  camAt = (m, now) => teasing ? { x: 0, y: 0, k: 1 } : painting ? MapLook.camera(engine.camAt(m, now)) : engine.camAt(m, now);
  headAt = (m, now) => m === teaser ? engine.headAt(m.real, m.real.T[0] + clamp((now - m.T[0]) / (m.end - m.T[0]), 0, 1) * (m.real.end - m.real.T[0])) : engine.headAt(m, now);
  hud = (m, now, c, seen, hi, started, x, y, ...rest) => {
    MapLook.particles();
    MapLook.rider(x, y, started && now < m.end + 1);
    if (teasing) return;
    MapLook.hudOn(true); engine.hud(m, now, c, seen, hi, started, x, y, ...rest); MapLook.hudOn(false);
    MapLook.finish(now - m.end - 0.1);
  };
  const setTransform = ctx.setTransform;
  ctx.setTransform = (a, b, c, d, e, f) => setTransform.call(ctx, a * renderScale, b * renderScale, c * renderScale, d * renderScale, e * renderScale, f * renderScale);
  new MutationObserver(() => tell("status", { text: $("status").textContent, error: $("status").classList.contains("err") })).observe($("status"), { childList: true, characterData: true, subtree: true });

  const total = () => movie ? HOOK + movie.dur : 0;

  /** The movie whose whole length, hook included, is exactly `seconds`. */
  function fitMovie(seconds) {
    const plain = buildMovie(scene, 1), run = plain.end - CFG.intro, want = Math.max(5, seconds - HOOK - CFG.intro - CFG.outro);
    movie = buildMovie(scene, run / want);
    const T = new Float64Array(movie.T.length).fill(-1e3);
    T[0] = 0.25;
    teaser = { ...movie, real: movie, T, end: 4.6, dur: HOOK };
    thinLabels();
  }

  /** Keeps labels readable: at most about 8 new ones a second, or none. A hidden stop still shows its dot. */
  function thinLabels() {
    const gap = project.labels === "all" ? 0 : project.labels === "off" ? Infinity : 0.125;
    let last = -Infinity;
    movie.labels.forEach((label, i) => {
      if (movie.T[i] - last >= gap && gap !== Infinity) last = movie.T[i];
      else movie.labels[i] = { txt: "", w: NaN, ox: NaN, oy: NaN, side: 0 };
    });
  }

  /* ── The hook, in the look of TikTok's own text tool ── */
  const hookFont = size => `700 ${size}px "TikTok Sans", Inter, system-ui, sans-serif`;
  function hookLines(text) {
    const longest = 860;
    for (let size = 92; size >= 44; size -= 4) {
      ctx.font = hookFont(size);
      const lines = [];
      let wide = false;
      for (const part of text.split("\n")) {
        let line = "";
        for (const word of part.split(/\s+/).filter(Boolean)) {
          const next = line ? `${line} ${word}` : word;
          if (ctx.measureText(next).width > longest && line) { lines.push(line); line = word } else line = next;
          if (ctx.measureText(word).width > longest) wide = true;
        }
        if (line) lines.push(line);
      }
      if (!wide && lines.length <= (size > 64 ? 4 : 7) || size === 44) return { size, lines };
    }
  }
  function boxPath(widths, cx, top, lineH, pad, radius) {
    const path = new Path2D(), half = widths.map(w => w / 2 + pad);
    for (let i = 1; i < half.length; i++) if (Math.abs(half[i] - half[i - 1]) < radius * 2) half[i] = half[i - 1] = Math.max(half[i], half[i - 1]);
    for (let i = half.length - 1; i > 0; i--) if (Math.abs(half[i] - half[i - 1]) < radius * 2) half[i - 1] = half[i] = Math.max(half[i], half[i - 1]);
    const points = [];
    half.forEach((h, i) => { points.push([cx + h, top + i * lineH], [cx + h, top + (i + 1) * lineH]) });
    for (let i = half.length - 1; i >= 0; i--) points.push([cx - half[i], top + (i + 1) * lineH], [cx - half[i], top + i * lineH]);
    const corners = points.filter((p, i) => { const q = points[(i + points.length - 1) % points.length]; return p[0] !== q[0] || p[1] !== q[1] })
      .filter((p, i, all) => { const a = all[(i + all.length - 1) % all.length], b = all[(i + 1) % all.length]; return !((a[0] === p[0] && p[0] === b[0]) || (a[1] === p[1] && p[1] === b[1])) });
    const first = corners[0], last = corners[corners.length - 1];
    path.moveTo((first[0] + last[0]) / 2, (first[1] + last[1]) / 2);
    corners.forEach((p, i) => { const next = corners[(i + 1) % corners.length]; path.arcTo(p[0], p[1], next[0], next[1], radius) });
    path.closePath();
    return path;
  }
  function drawHook(now) {
    const { text, style, position } = project.hook;
    if (!text.trim()) return;
    const { size, lines } = hookLines(text.trim()), lineH = size * 1.34, pad = size * 0.42;
    ctx.font = hookFont(size);
    const widths = lines.map(line => ctx.measureText(line).width), height = lines.length * lineH;
    const cy = position === "top" ? 520 : 860;
    const look = MapLook.look, pose = MapLook.hookPose(now, height), outU = clamp((now - (HOOK - FLASH_IN)) / FLASH_IN, 0, 1);
    const scale = pose.scale * (1 + outU * outU * 1.6);
    ctx.save();
    ctx.globalAlpha = pose.alpha * (1 - outU);
    ctx.translate(W / 2 + pose.x, cy + pose.y); ctx.scale(scale, scale); ctx.rotate(pose.turn);
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
    const boxes = { box: ["#FFFFFF", "#000000"], dark: ["rgba(0,0,0,.86)", "#FFFFFF"], red: ["#EA403F", "#FFFFFF"], accent: [accent, "#000000"] };
    const box = boxes[style] && [look.hookBox || boxes[style][0], look.hookText || boxes[style][1]];
    if (box) { ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 30 * renderScale; ctx.fillStyle = box[0]; ctx.fill(boxPath(widths, 0, -height / 2, lineH, pad, size * 0.26)); ctx.shadowBlur = 0 }
    let order = 0;
    lines.forEach((line, i) => {
      ctx.fillStyle = box ? box[1] : look.hookText || "#FFFFFF"; ctx.strokeStyle = look.hookBox || "#000"; ctx.lineWidth = size * 0.2;
      order += MapLook.hookWords(line, -height / 2 + lineH * (i + 0.5) + size * 0.04, widths[i], now, order, (words, x, y) => { if (!box) ctx.strokeText(words, x, y); ctx.fillText(words, x, y) });
    });
    ctx.restore();
  }

  /** Paints any moment of the finished video. Depends only on the time, so the preview and the export match. */
  function compose(now) {
    if (!movie || !project) { engine.draw(0); return }
    MapLook.begin(now); painting = true;
    try { paintMap(now) } finally { painting = false; MapLook.end() }
    MapLook.overAll();
    if (now < HOOK) { ctx.fillStyle = "rgba(0,0,0,.34)"; ctx.fillRect(0, 0, W, H); drawHook(now) }
    MapLook.cut(now - HOOK);
  }
  function paintMap(now) {
    if (now < HOOK) {
      const real = movie;
      teasing = true; movie = teaser;
      try { engine.draw(project.hook.preview ? now : 0) } finally { teasing = false; movie = real }
    } else engine.draw(Math.min(now - HOOK, movie.dur));
  }

  /* A still picture is only repainted twice a second, and not at all while the page is hidden. */
  let shown = [];
  frame = ts => {
    const dt = clamp((ts - lastFrame) / 1000, 0, 0.1); lastFrame = ts;
    if (!exporting) {
      if (running && movie) { clockT += dt; if (clockT >= total()) clockT = 0 }
      const moved = running || shown[0] !== clockT || shown[1] !== movie || shown[2] !== project;
      if (innerWidth && (moved || ts - shown[3] > 500)) { compose(clockT); shown = [clockT, movie, project, ts] }
      if (running) tell("time", { time: clockT, total: total() });
    }
    requestAnimationFrame(frame);
  };

  function dress() {
    const { theme: name, accent: colour, cta, title } = project;
    const base = THEMES[name] || THEMES.cyan;
    THEMES.custom = ["Custom", /^#[0-9a-f]{6}$/i.test(colour || "") ? colour : base[1], MapLook.palette(base[2], project.look)];
    CFG.cta = cta.trim() || " "; CFG.ctaSize = 72;
    ctx.font = font(800, 72);
    const width = ctx.measureText(CFG.cta).width + CFG.cta.length * 3;
    if (width > 960) CFG.ctaSize = Math.floor(72 * 960 / width);
    setTheme("custom");
    MapLook.dress(project.look, project.sound.kind === "beat" ? (MOODS[project.sound.mood] || MOODS.hype).bpm : 120);
    $("title").value = title;
  }

  /** Loads a project. `route` is a saved route ({ rows, sol }); without one the engine finds the places and solves the roads. */
  async function apply(next, route) {
    const mine = ++token, before = project;
    project = next;
    await fontReady;
    if (!route && next.preset && !(before && before.search === next.search && solved)) {
      const saved = await fetch(`/map-tracer/routes/${next.preset}.json`).then(response => response.ok ? response.json() : null).catch(() => null);
      if (mine !== token) return false;
      if (saved && saved.search === next.search) {
        SETS[parseQuery(next.search).key] = saved.rows;
        if (!next.maxStops && (next.startCounty === "rule" || next.startCounty === "auto")) route = saved;
      }
    }
    if (mine !== token) return false;
    const samePlaces = before && solved && movie && before.search === next.search && before.maxStops === next.maxStops && before.startCounty === next.startCounty;
    if (!samePlaces) {
      movie = null; scene = null; solved = null;
      wantStart = next.startCounty === "rule" ? null : next.startCounty === "auto" ? "" : next.startCounty;
      $("q").value = next.search;
      $("max").value = Math.max(0, STOPS.indexOf(next.maxStops || Infinity));
      if (route) {
        const q = parseQuery(next.search), signal = new AbortController().signal, reg = await getRegion(q, signal);
        if (mine !== token) return false;
        data = { q, reg, rows: route.rows, source: "saved with this map" };
        engine.fillCounties();
        scene = buildScene(data, route.rows, route.sol);
        solved.total = route.total || route.rows.length;
        say(`${num(route.rows.length)} places. Route: ${num(route.sol.km * 0.621371)} miles by road.`);
      } else {
        $("status").classList.remove("err");
        await engineGenerate();
        if (mine !== token) return false;
        if (!scene || !movie) throw Error($("status").textContent || "That map could not be built.");
      }
    }
    dress();
    fitMovie(next.seconds);
    if (clockT > total()) clockT = 0;
    tell("ready", state());
    return true;
  }

  const state = () => ({ ready: Boolean(movie), time: clockT, total: total(), running, stops: scene ? scene.n : 0, found: solved ? solved.total : 0, miles: scene ? Math.round(scene.km * 0.621371) : 0, first: scene ? scene.county[0] : "", counties: [...$("start").options].filter(option => option.value).map(option => option.value), status: $("status").textContent });

  /* ── Sound ── */
  const MOODS = {
    hype: { bpm: 140, root: 41.2, chords: [0, 0, -4, -2], kick: [0, 6, 10], clap: [4, 12], hats: 2, bass: "square" },
    bounce: { bpm: 112, root: 49, chords: [0, 5, -3, -5], kick: [0, 4, 8, 12], clap: [4, 12], hats: 2, bass: "triangle" },
    tension: { bpm: 92, root: 36.7, chords: [0, 1, 0, -4], kick: [0, 3, 8], clap: [8], hats: 4, bass: "sawtooth" },
    chill: { bpm: 84, root: 43.65, chords: [0, -4, -7, -2], kick: [0, 7, 10], clap: [4, 12], hats: 2, bass: "sine" },
  };
  async function renderAudio(trackBytes) {
    const { kind, mood, musicVolume, effectsVolume, trackStart } = project.sound, length = total(), rate = 48000;
    if (kind === "none") return null;
    const audio = new OfflineAudioContext(2, Math.ceil(length * rate), rate), master = audio.createDynamicsCompressor();
    master.threshold.value = -10; master.ratio.value = 8; master.attack.value = 0.003; master.release.value = 0.12;
    const out = audio.createGain(); out.gain.value = 0.9; master.connect(out).connect(audio.destination);
    out.gain.setValueAtTime(0.9, Math.max(0, length - 1.6)); out.gain.linearRampToValueAtTime(0, length);
    const music = audio.createGain(), effects = audio.createGain();
    music.gain.value = musicVolume; effects.gain.value = effectsVolume; music.connect(master); effects.connect(master);
    const noise = audio.createBuffer(1, rate, rate), samples = noise.getChannelData(0);
    for (let i = 0; i < rate; i++) samples[i] = hash(i) * 2 - 1;
    const tone = (to, type, from, till, at, long, gain) => { const o = audio.createOscillator(), g = audio.createGain(); o.type = type; o.frequency.setValueAtTime(from, at); if (till !== from) o.frequency.exponentialRampToValueAtTime(till, at + long); g.gain.setValueAtTime(gain, at); g.gain.exponentialRampToValueAtTime(0.0008, at + long); o.connect(g).connect(to); o.start(at); o.stop(at + long + 0.02) };
    const hiss = (to, type, freq, till, at, long, gain, swell) => { const s = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain(); s.buffer = noise; s.loop = true; f.type = type; f.Q.value = 0.9; f.frequency.setValueAtTime(freq, at); f.frequency.exponentialRampToValueAtTime(till, at + long); g.gain.setValueAtTime(swell ? 0.0008 : gain, at); g.gain.exponentialRampToValueAtTime(swell ? gain : 0.0008, at + long); s.connect(f).connect(g).connect(to); s.start(at); s.stop(at + long + 0.02) };

    tone(effects, "sine", 420, 760, 0.06, 0.12, 0.3);
    hiss(effects, "bandpass", 300, 6500, HOOK - 1.5, 1.5, 0.4, true);
    tone(effects, "sine", 130, 32, HOOK, 1.1, 0.95);
    hiss(effects, "lowpass", 9000, 240, HOOK, 0.9, 0.5);
    const T = movie.T, scale = MOODS[mood] || MOODS.hype;
    for (let i = 0, last = -1; i < T.length; i++) {
      if (T[i] - last < 0.085) continue;
      last = T[i];
      const step = Math.floor(i / T.length * 15), pitch = 440 * 2 ** ((BLUE_NOTE[step % 5] + 12 * Math.floor(step / 5)) / 12);
      tone(effects, "triangle", pitch, pitch * 1.02, HOOK + T[i], 0.09, 0.13);
    }
    tone(effects, "sine", 880, 880, HOOK + movie.end + 0.05, 1.2, 0.25); tone(effects, "sine", 1318, 1318, HOOK + movie.end + 0.13, 1.4, 0.22);

    if (kind === "track") {
      if (!trackBytes) throw Error("The chosen track could not be loaded.");
      const buffer = await audio.decodeAudioData(trackBytes.slice(0)), source = audio.createBufferSource(), from = Math.min(trackStart, Math.max(0, buffer.duration - 5));
      source.buffer = buffer; source.loop = true; source.connect(music); source.start(0, from);
    } else if (kind === "beat") {
      const beat = 60 / scale.bpm, bar = beat * 4, sixteenth = beat / 4;
      for (let at = 0, n = 0; at < length; at += bar, n++) {
        const quiet = at + 0.01 < HOOK, chord = scale.root * 2 ** (scale.chords[n % 4] / 12), start = at;
        for (const [k, ratio] of [[0, 4], [1, 4 * 2 ** (3 / 12)], [2, 4 * 2 ** (7 / 12)]]) tone(music, "triangle", chord * ratio, chord * ratio, start + k * 0.012, bar * 0.98, quiet ? 0.09 : 0.075);
        for (let q = 0; q < 16; q++) {
          const when = start + q * sixteenth;
          if (when >= length - 0.1 || when < HOOK - 0.01) continue;
          if (scale.kick.includes(q)) { tone(music, "sine", 150, 44, when, 0.26, 0.85); tone(music, scale.bass, chord, chord, when, beat * 0.85, scale.bass === "sine" ? 0.42 : 0.2) }
          if (scale.clap.includes(q)) hiss(music, "bandpass", 1900, 1200, when, 0.15, 0.55);
          if (q % scale.hats === 0) hiss(music, "highpass", 8200, 7600, when, q % 4 === 2 ? 0.07 : 0.03, 0.15);
        }
      }
    }
    const mixed = await audio.startRendering(), parts = [...Array(mixed.numberOfChannels)].map((_, channel) => mixed.getChannelData(channel));
    let peak = 0;
    for (const part of parts) for (let i = 0; i < part.length; i++) { const level = Math.abs(part[i]); if (level > peak) peak = level }
    if (peak > 0.89) for (const part of parts) for (let i = 0; i < part.length; i++) part[i] *= 0.89 / peak;
    return mixed;
  }

  /** A browser file that takes the video as it is encoded, so a long 4K export never has to fit in memory. */
  async function scratchFile() {
    try {
      const folder = await navigator.storage.getDirectory(), name = `map-tracer-${Date.now()}.mp4`;
      for await (const old of folder.keys()) if (old.startsWith("map-tracer-")) await folder.removeEntry(old).catch(() => {});
      const handle = await folder.getFileHandle(name, { create: true });
      return { stream: await handle.createWritable(), file: () => handle.getFile() };
    } catch { return null }
  }

  let stopExport = false;
  /**
   * Renders the whole video at full quality, and a light 720p copy for watching on the site when `watch` is set.
   * Resolves with { video, watch, cover, info }, or rejects when it is stopped.
   */
  async function exportVideo({ trackBytes = null, watch = false } = {}) {
    if (!movie || exporting) throw Error(exporting ? "A video is already being made." : "Load a map first.");
    exporting = true; stopExport = false;
    const canvas = $("c"), { fps, width, mbps } = project, length = total(), frames = Math.round(length * fps), started = performance.now(), outputs = [];
    try {
      const bunny = await import("/map-tracer/mediabunny.min.mjs");
      renderScale = width / W; canvas.width = width; canvas.height = width * 16 / 9;
      if (project.hook.text) await document.fonts.load(hookFont(80));
      tell("progress", { step: "sound", done: 0 });
      const sound = await renderAudio(trackBytes);
      const audioCodec = !sound ? null : await bunny.canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48000, quality: new bunny.Quality({ bitrate: 256000 }) }) ? "aac" : "opus";
      const make = async (source, target, bitrate, size) => {
        const inMemory = target instanceof bunny.BufferTarget, output = new bunny.Output({ format: new bunny.Mp4OutputFormat({ fastStart: inMemory ? "in-memory" : false }), target });
        const fits = quality => bunny.canEncodeVideo("avc", { width: size, height: size * 16 / 9, frameRate: fps, quality });
        const steady = new bunny.Quality({ bitrate, bitrateMode: "constant" }), loose = new bunny.Quality({ bitrate, bitrateMode: "variable" });
        const quality = !inMemory && await fits(steady) ? steady : loose, config = { codec: "avc", quality, keyFrameInterval: 2, latencyMode: "quality" };
        if (!await fits(quality)) throw Error(`This browser cannot encode ${size}×${size * 16 / 9} H.264 video. Use Chrome or Edge, or pick 1080p.`);
        const video = new bunny.CanvasSource(source, config);
        output.addVideoTrack(video, { frameRate: fps });
        let audio = null;
        if (sound) { audio = new bunny.AudioBufferSource({ codec: audioCodec, quality: new bunny.Quality({ bitrate: inMemory ? 128000 : 256000 }) }); output.addAudioTrack(audio) }
        outputs.push(output);
        await output.start();
        return { output, video, audio };
      };
      const scratch = await scratchFile(), full = await make(canvas, scratch ? new bunny.StreamTarget(scratch.stream, { chunked: true }) : new bunny.BufferTarget(), mbps * 1e6, width);
      const small = document.createElement("canvas"); small.width = 720; small.height = 1280;
      const smallCtx = small.getContext("2d", { alpha: false }); smallCtx.imageSmoothingQuality = "high";
      const light = watch ? await make(small, new bunny.BufferTarget(), Math.min(2.4e6, 400e6 / length), 720) : null;
      if (sound) await Promise.all([full.audio.add(sound), light && light.audio.add(sound)]);
      let cover = null;
      const coverAt = Math.min(frames - 1, Math.round(1.6 * fps));
      for (let i = 0; i < frames; i++) {
        if (stopExport) throw new DOMException("The export was stopped.", "AbortError");
        compose(i / fps);
        const jobs = [full.video.add(i / fps, 1 / fps)];
        if (light || i === coverAt) smallCtx.drawImage(canvas, 0, 0, 720, 1280);
        if (i === coverAt) cover = await new Promise(done => small.toBlob(done, "image/jpeg", 0.86));
        if (light) jobs.push(light.video.add(i / fps, 1 / fps));
        await Promise.all(jobs);
        if (i % 30 === 0) {
          const done = i / frames, spent = (performance.now() - started) / 1000;
          tell("progress", { step: "video", done, left: done > 0.01 ? spent / done * (1 - done) : null });
          await new Promise(next => { const channel = new MessageChannel(); channel.port1.onmessage = () => { channel.port1.close(); next() }; channel.port2.postMessage(0) });
        }
      }
      tell("progress", { step: "saving", done: 1 });
      await full.output.finalize();
      if (light) await light.output.finalize();
      const video = scratch ? await scratch.file() : new Blob([full.output.target.buffer], { type: "video/mp4" });
      return { video, watch: light ? new Blob([light.output.target.buffer], { type: "video/mp4" }) : null, cover, info: { seconds: +length.toFixed(2), width, height: width * 16 / 9, fps, bytes: video.size, mbps: +(video.size * 8 / length / 1e6).toFixed(1), audio: audioCodec, stops: scene.n } };
    } catch (error) {
      for (const output of outputs) await output.cancel().catch(() => {});
      throw error;
    } finally {
      renderScale = 1; canvas.width = W; canvas.height = H; exporting = false; lastFrame = performance.now();
    }
  }

  window.MapTracer = {
    apply, exportVideo, state,
    stop: () => { stopExport = true },
    play: () => { running = true }, pause: () => { running = false },
    seek: value => { clockT = clamp(value, 0, total()); tell("time", { time: clockT, total: total() }) },
    /** The solved places and roads, to save with the project so it never has to be looked up again. */
    route: () => solved && { rows: solved.rows, sol: { order: Array.from(solved.sol.order), spacing: Array.from(solved.sol.spacing), geo: solved.sol.geo, si: Array.from(solved.sol.si), km: solved.sol.km, gaps: solved.sol.gaps }, total: solved.total },
    builtIn: search => { try { return Boolean(SETS[parseQuery(search).key]) } catch { return false } },
    parse: search => { const q = parseQuery(search); return { title: q.title, place: q.place, known: Boolean(q.st) } },
    watch: fn => { watchers.add(fn); return () => watchers.delete(fn) },
    sound: async trackBytes => renderAudio(trackBytes),
  };
  window.dispatchEvent(new Event("map-tracer-ready"));
}
