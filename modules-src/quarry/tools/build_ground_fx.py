#!/usr/bin/env python3
"""Blender (bpy) generator for Quarry Works ground effects.

1. Tread stamps: for each tyre / track pattern a high-poly soil surface is simulated pass by pass
   (sink, lug phase, lateral wobble, ironing, berms, loose clods as real geometry) and baked onto a
   low-poly quad (Cycles, selected-to-active) in three depth states: light (1 pass), medium (3) and
   heavy (8). Every stamp tiles along travel (V) and is flat at both side margins (U). The same heights,
   resampled to 4 cm texels, are written as C++ tables to engine/src/imprint_stamps.inc, which the
   engine's imprint map stamps from (only when every pattern was built; --inc '' skips it).
2. Debris: seeded families of dirt clods, clod clusters, angular / rounded rocks, rubble slabs and
   spill-pile caps, each variant with 3 LODs, one clean UV map, COLOR_0 (cavity tint) and a custom
   `_QFX` vertex attribute (cavity, up, moisture, variant id), with packed ORM textures, as GLB.

Run:  blender -b -P tools/build_ground_fx.py -- [--res 256] [--only stamps|debris|all] [--gpu]
Blender is Z up; the glTF exporter writes Y up, metres, like blender_export.py.
"""
import bpy, bmesh, json, math, struct, sys, zlib, pathlib, argparse, time
import numpy as np
import mathutils
from mathutils import Vector, Matrix, Euler, noise

ROOT = pathlib.Path(__file__).resolve().parent.parent
RANGE = 0.1          # metres either side of 0.5 in the height stamps, the same as imprint::RANGE
MAX_DEPTH = 0.08     # deepest a rut may ever get, however many passes; override with --max-depth
MARGIN = 0.25        # flat ground beyond the tread on each side of a stamp (berms live inside it)
LOD_RATIOS = [1.0, 0.3, 0.08]

PATTERNS = {
    "haul_chevron": dict(kind="tyre", width=0.80, pitch=0.36, lug=0.016, machines=["haul_truck", "dump_truck"]),
    "skid_bar":     dict(kind="tyre", width=0.30, pitch=0.11, lug=0.012, machines=["skid_loader"]),
    "loader_block": dict(kind="tyre", width=0.62, pitch=0.24, lug=0.018, machines=["wheel_loader", "backhoe"]),
    "track_single": dict(kind="track", width=0.56, pitch=0.203, lug=0.026, machines=["bulldozer", "drill_rig"]),
    "track_triple": dict(kind="track", width=0.60, pitch=0.19, lug=0.014, machines=["excavator"]),
}
SINK_INF = {"tyre": 0.088, "track": 0.062}       # final rut depth after many passes (tracks spread the load)
WALL = {"tyre": 0.045, "track": 0.022}           # rut wall run-out; tracks cut crisp walls
STATES = {
    "light":  dict(passes=1, blur=0.003, wobble=0.0,   berm=0.62, grain=0.0035, clods=110, comp=0.25, rough=0.93, churn=0.75, loose=0.6),
    "medium": dict(passes=3, blur=0.007, wobble=0.014, berm=0.52, grain=0.0020, clods=40,  comp=0.62, rough=0.72, churn=0.40, loose=0.3),
    "heavy":  dict(passes=8, blur=0.012, wobble=0.028, berm=0.46, grain=0.0007, clods=10,  comp=1.00, rough=0.40, churn=0.12, loose=0.1),
}
DEBRIS = {
    "clod":         dict(mat="soil", size=(0.10, 0.28), density=1600),
    "clod_cluster": dict(mat="soil", size=(0.25, 0.55), density=1500),
    "rock_angular": dict(mat="rock", size=(0.20, 0.70), density=2600),
    "rock_rounded": dict(mat="rock", size=(0.20, 0.60), density=2600),
    "rubble_slab":  dict(mat="rock", size=(0.35, 0.90), density=2600),
    "spill_pile":   dict(mat="soil", size=(2.00, 2.00), density=1500),
}


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="build_ground_fx.py")
    p.add_argument("--out", default=str(ROOT / "assets-src/groundfx"))
    p.add_argument("--only", choices=["stamps", "debris", "all"], default="all")
    p.add_argument("--res", type=int, default=256, help="stamp texels across; along travel is twice this")
    p.add_argument("--patterns", default="", help="comma list, default all")
    p.add_argument("--samples", type=int, default=16)
    p.add_argument("--variants", type=int, default=8)
    p.add_argument("--tex", type=int, default=1024, help="debris texture size")
    p.add_argument("--seed", type=int, default=7)
    p.add_argument("--max-depth", type=float, default=MAX_DEPTH, help="hard rut depth limit in metres (< 0.1)")
    p.add_argument("--gpu", action="store_true")
    p.add_argument("--no-preview", action="store_true")
    p.add_argument("--inc", default=str(ROOT / "engine/src/imprint_stamps.inc"),
                   help="engine stamp tables, written when every pattern is built; empty to skip")
    return p.parse_args(argv)


# ---------------------------------------------------------------- image helpers (no PIL in Blender)

def write_png(path, a):
    """a: HxW or HxWxC (C 1..4), uint8 or uint16, row 0 = top of the image."""
    a = np.ascontiguousarray(a)
    if a.ndim == 2:
        a = a[..., None]
    h, w, c = a.shape
    depth = 16 if a.dtype == np.uint16 else 8
    rows = (a.astype(">u2") if depth == 16 else a.astype(np.uint8)).view(np.uint8).reshape(h, -1)
    raw = np.concatenate([np.zeros((h, 1), np.uint8), rows], 1).tobytes()

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    hdr = struct.pack(">IIBBBBB", w, h, depth, {1: 0, 2: 4, 3: 2, 4: 6}[c], 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", hdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def u8(x):
    return np.clip(np.rint(np.asarray(x) * 255.0), 0, 255).astype(np.uint8)


def u16(x):
    return np.clip(np.rint(np.asarray(x) * 65535.0), 0, 65535).astype(np.uint16)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def frac(x):
    return x - np.floor(x)


def blur(a, sigma_px):
    """Periodic gaussian blur (FFT), so stamps stay tileable."""
    if sigma_px <= 0.05:
        return a
    fy = np.fft.fftfreq(a.shape[0])[:, None]
    fx = np.fft.rfftfreq(a.shape[1])[None, :]
    g = np.exp(-2.0 * (math.pi * sigma_px) ** 2 * (fx * fx + fy * fy))
    return np.fft.irfft2(np.fft.rfft2(a) * g, a.shape)


def fft_noise(shape, sigma_px, rng):
    n = blur(rng.standard_normal(shape), sigma_px)
    return n / (n.std() + 1e-9)


# ---------------------------------------------------------------- scene helpers

def reset_scene():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.images):
        for item in list(coll):
            coll.remove(item)


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mesh_from_grid(name, xs, ys, z):
    """Quad grid mesh, z[j, i] at (xs[i], ys[j]); fast path for ~0.5 M vertices."""
    ny, nx = z.shape
    gx, gy = np.meshgrid(xs, ys)
    co = np.stack([gx, gy, z], -1).reshape(-1).astype(np.float32)
    idx = np.arange(ny * nx, dtype=np.int32).reshape(ny, nx)
    quads = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1)
    me = bpy.data.meshes.new(name)
    me.vertices.add(ny * nx)
    me.vertices.foreach_set("co", co)
    me.loops.add(quads.size)
    me.loops.foreach_set("vertex_index", quads)
    me.polygons.add(quads.size // 4)
    me.polygons.foreach_set("loop_start", np.arange(0, quads.size, 4, dtype=np.int32))
    me.update(calc_edges=True)
    return me


def set_point_color(me, name, rgba):
    attr = me.color_attributes.get(name) or me.color_attributes.new(name, "FLOAT_COLOR", "POINT")
    attr.data.foreach_set("color", np.ascontiguousarray(rgba, np.float32).reshape(-1))
    return attr


def setup_cycles(args):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    if args.gpu:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
            try:
                prefs.compute_device_type = kind
                prefs.get_devices()
            except Exception:
                continue
            gpus = [d for d in prefs.devices if d.type == kind]
            if gpus:
                for d in prefs.devices:
                    d.use = d.type == kind
                sc.cycles.device = "GPU"
                break
    sc.cycles.samples = args.samples
    sc.cycles.use_denoising = False
    if sc.world is None:
        sc.world = bpy.data.worlds.new("World")
    sc.world.light_settings.distance = 0.12
    sc.render.bake.margin = 2


# ---------------------------------------------------------------- tread stamps

def lug_mask(name, u, v, pitch, hw, aa):
    """1 where a lug presses deeper, negative where soil squeezes up between shoes; u across, v along (m)."""
    au = np.abs(u)
    un = au / hw

    def band(ph, a, b):
        return smooth(a - aa, a + aa, ph) * (1.0 - smooth(b - aa, b + aa, ph))

    if name == "haul_chevron":
        ph = frac(v / pitch + un * 0.45)
        return band(ph, 0.0, 0.42) * np.where(un > 0.12, 1.0, 0.3)
    if name == "skid_bar":
        left = band(frac(v / pitch + un * 0.12), 0.0, 0.45) * (u < 0.1 * hw)
        right = band(frac(v / pitch + 0.5 + un * 0.12), 0.0, 0.45) * (u > -0.1 * hw)
        return np.maximum(left, right)
    if name == "loader_block":
        row = np.floor(v / pitch)
        col = (u / hw + 1.0) * 1.5 + 0.5 * np.mod(row, 2)
        return band(frac(col), 0.09, 0.91) * band(frac(v / pitch), 0.10, 0.76)
    if name == "track_single":
        ph = frac(v / pitch)
        return band(ph, 0.0, 0.11) - 0.35 * band(ph, 0.47, 0.53)
    if name == "track_triple":
        ph = frac(v / pitch)
        bars = band(ph, 0.0, 0.06) + 0.85 * band(ph, 0.33, 0.39) + 0.85 * band(ph, 0.66, 0.72)
        hole = np.minimum(np.hypot(au - 0.45 * hw, (ph - 0.5) * pitch) / 0.035, 1.0)
        return bars - 0.5 * (1.0 - smooth(0.6, 1.0, hole))
    raise KeyError(name)


def cap_depth(h, max_depth):
    """Soft floor: depths past 75 % of the limit ease into it and never pass it, so lugs flatten instead of clipping."""
    knee = 0.75 * max_depth
    d = -h
    over = np.maximum(d - knee, 0.0)
    return np.where(d > knee, -(knee + (max_depth - knee) * np.tanh(over / (max_depth - knee))), h)


def simulate_stamp(name, pat, st, rng, res, max_depth):
    """High-poly soil surface after st['passes'] passes. Returns grid coords, height and attribute fields."""
    hw = pat["width"] * 0.5
    width = pat["width"] + 2 * MARGIN
    gu, gv = 2 * res, 4 * res
    px = width / gu
    length = gv * px
    pitch = length / max(1, round(length / pat["pitch"]))
    u = -width / 2 + np.arange(gu + 1) * px
    v = np.arange(gv) * px
    U, V = np.meshgrid(u, v)
    kind = pat["kind"]
    wall = WALL[kind] * (1.0 + st["loose"])
    aa = px / pitch
    passes = st["passes"]
    tau = 2.6
    h = np.zeros_like(U)
    for k in range(passes):
        du = rng.normal(0.0, st["wobble"]) if k else 0.0
        dv = rng.uniform(0.0, length) if k else 0.0
        target = SINK_INF[kind] * (1.0 - math.exp(-(k + 1) / tau))
        lug_amp = pat["lug"] * math.exp(-k / 3.5)
        uu = U - du
        prof = 1.0 - smooth(hw - wall, hw + 0.3 * wall, np.abs(uu))
        crown = 0.9 + 0.1 * np.minimum(np.abs(uu) / hw, 1.0) if kind == "tyre" else 1.0
        contact = -(target * crown + lug_amp * lug_mask(name, uu, np.mod(V + dv, length), pitch, hw, aa)) * prof
        h = np.where(prof > 1e-3, np.minimum(h, contact), h)
        if k:
            h += (blur(h, 0.01 / px) - h) * 0.45 * prof
    depth = SINK_INF[kind] * (1.0 - math.exp(-passes / tau))
    bw = (0.06 + 0.1 * hw) * (1.0 + 0.15 * math.log(passes))
    t = (np.abs(U) - hw) / bw
    berm_mask = np.where((t > 0) & (t < 1), np.sin(np.clip(t, 0, 1) * math.pi) ** 0.8, 0.0)
    lump = 0.6 + 0.8 * (0.5 + 0.5 * np.clip(fft_noise(U.shape, 0.08 / px, rng) * 0.5, -1, 1))
    h = np.where(berm_mask > 0, np.maximum(h, st["berm"] * depth * berm_mask * lump), h)
    h = blur(h, st["blur"] / px)
    rut = 1.0 - smooth(hw - wall * 0.5, hw + wall, np.abs(U))
    comp = st["comp"] * rut * (0.85 + 0.15 * np.clip(fft_noise(U.shape, 0.15 / px, rng), -1, 1))
    grain = fft_noise(U.shape, 0.6, rng) * 0.6 + fft_noise(U.shape, 2.5, rng) * 0.4
    fade = 1.0 - smooth(width / 2 - 0.08, width / 2 - 0.02, np.abs(U))
    h += st["grain"] * grain * (1.0 - 0.8 * comp) * fade
    h = cap_depth(np.minimum(h, RANGE * 0.98), max_depth)
    churn = np.clip(st["churn"] * rut + 0.85 * berm_mask, 0, 1)
    rough = np.clip(0.9 - (0.9 - st["rough"]) * rut + 0.05 * berm_mask + 0.03 * fft_noise(U.shape, 3.0, rng), 0.05, 1.0)
    return dict(u=u, v=v, px=px, width=width, length=length, pitch=pitch, hw=hw, h=h, comp=comp,
                churn=churn, berm=berm_mask, rough=rough, depth=depth, bw=bw)


def build_highpoly(f, st, rng):
    """Grid with a periodic apron along V (seamless AO / normals at the tile ends) plus clod geometry."""
    gv = f["h"].shape[0]
    apron = max(4, gv // 10)
    rows = np.arange(-apron, gv + apron + 1)
    take = np.mod(rows, gv)
    ys = rows * f["px"]
    me = mesh_from_grid("soil_hp", f["u"], ys, f["h"][take])
    fx = np.stack([f["rough"][take], f["comp"][take], f["churn"][take], f["berm"][take]], -1)
    set_point_color(me, "fx", fx)
    grid = link(bpy.data.objects.new("soil_hp", me))

    bm = bmesh.new()
    layer = bm.verts.layers.float_color.new("fx")
    count = int(st["clods"] * f["width"] * f["length"])
    hw, bw, L = f["hw"], f["bw"], f["length"]
    for _ in range(count):
        near_edge = rng.random() < 0.6
        side = 1.0 if rng.random() < 0.5 else -1.0
        uc = side * (hw + rng.uniform(-0.03, bw)) if near_edge else rng.uniform(-hw, hw) * 0.95
        vc = rng.uniform(0.0, L)
        r = rng.uniform(0.006, 0.026) * (1.0 + st["loose"] * 0.5)
        iu = int(np.clip(round((uc - f["u"][0]) / f["px"]), 0, len(f["u"]) - 1))
        iv = int(round(vc / f["px"])) % gv
        zc = f["h"][iv, iu] + r * 0.25
        berm = float(f["berm"][iv, iu])
        for shift in (0.0, -L, L):
            if shift and not (vc + shift > -apron * f["px"] - 0.05 and vc + shift < L + apron * f["px"] + 0.05):
                continue
            mat = Matrix.Translation((uc, vc + shift, zc)) @ Euler(rng.uniform(0, math.tau, 3)).to_matrix().to_4x4()
            mat = mat @ Matrix.Diagonal((r * rng.uniform(0.8, 1.3), r * rng.uniform(0.7, 1.1), r * rng.uniform(0.45, 0.7), 1.0))
            geom = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=mat)
            off = Vector(rng.uniform(-50, 50, 3))
            centre = Vector((uc, vc + shift, zc))
            for vert in geom["verts"]:
                d = vert.co - centre
                vert.co = centre + d * (1.0 + 0.3 * noise.noise(d.normalized() * 2.2 + off))
                vert[layer] = (0.96, 0.0, 1.0, berm)
    clods = None
    if bm.verts:
        cm = bpy.data.meshes.new("clods_hp")
        bm.to_mesh(cm)
        clods = link(bpy.data.objects.new("clods_hp", cm))
    bm.free()
    return [o for o in (grid, clods) if o]


def highpoly_material():
    mat = bpy.data.materials.new("stamp_hp")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    xyz = nt.nodes.new("ShaderNodeSeparateXYZ")
    rng_ = nt.nodes.new("ShaderNodeMapRange")
    rng_.inputs["From Min"].default_value = -RANGE
    rng_.inputs["From Max"].default_value = RANGE
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "fx"
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    comb = nt.nodes.new("ShaderNodeCombineColor")
    nt.links.new(geo.outputs["Position"], xyz.inputs[0])
    nt.links.new(xyz.outputs["Z"], rng_.inputs["Value"])
    nt.links.new(attr.outputs["Color"], sep.inputs[0])
    nt.links.new(comb.outputs[0], emit.inputs["Color"])
    nt.links.new(emit.outputs[0], out.inputs["Surface"])
    passes = {
        "A": [rng_.outputs["Result"], sep.outputs[0], sep.outputs[1]],   # height01, rough, compaction
        "B": [sep.outputs[2], attr.outputs["Alpha"], None],              # churn, berm
    }

    def select(which):
        for i, src in enumerate(passes[which]):
            for l in list(comb.inputs[i].links):
                nt.links.remove(l)
            if src is None:
                comb.inputs[i].default_value = 0.0
            else:
                nt.links.new(src, comb.inputs[i])

    return mat, select


def lowpoly(f):
    w, L = f["width"], f["length"]
    me = bpy.data.meshes.new("stamp_lp")
    me.from_pydata([(-w / 2, 0, 0), (w / 2, 0, 0), (w / 2, L, 0), (-w / 2, L, 0)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="UVMap")
    for loop, (x, y) in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        loop.uv = (x, y)
    obj = link(bpy.data.objects.new("stamp_lp", me))
    mat = bpy.data.materials.new("stamp_lp")
    mat.use_nodes = True
    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
    mat.node_tree.nodes.active = tex
    me.materials.append(mat)
    return obj, tex


def bake(kind, low, highs, tex, w, h, **extra):
    img = bpy.data.images.new(f"bake_{kind}", w, h, alpha=True, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    tex.image = img
    bpy.ops.object.select_all(action="DESELECT")
    for o in highs:
        o.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=0.12, max_ray_distance=0.4,
                        margin=2, use_clear=True, target="IMAGE_TEXTURES", **extra)
    a = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return np.flipud(a.reshape(h, w, 4))


def shade_preview(height01, normal_rgb, comp, churn):
    n = normal_rgb * 2.0 - 1.0
    ldir = np.array([-0.45, 0.55, 0.70])
    lam = np.clip((n * (ldir / np.linalg.norm(ldir))).sum(-1), 0, 1)[..., None]
    dirt = np.array([0.42, 0.31, 0.22])
    packed = np.array([0.30, 0.22, 0.16])
    loose = np.array([0.52, 0.41, 0.30])
    base = dirt + (packed - dirt) * comp[..., None] + (loose - dirt) * (0.5 * churn[..., None])
    return np.clip(base * (0.25 + 0.95 * lam), 0, 1)


def build_stamps(args, out):
    sdir = out / "stamps"
    sdir.mkdir(parents=True, exist_ok=True)
    names = [n for n in (args.patterns.split(",") if args.patterns else PATTERNS) if n]
    res = args.res
    max_depth = min(args.max_depth, RANGE * 0.98)
    manifest = {"range_m": RANGE, "max_depth_m": max_depth, "height_zero": 0.5, "res": [res, 2 * res],
                "max_depth_rule": "the engine clamps accumulated imprint depth to max_depth_m as well",
                "axes": "U across the tread (left to right), V along travel; PNG row 0 is the far end (V = 1). Tiles along V.",
                "normal": "tangent space, OpenGL (+G = +V)", "orm": "R ambient occlusion, G roughness, B metal",
                "mask": "R compaction, G churn (loose soil), B berm, A rut coverage",
                "states": {k: {"passes": s["passes"], "compaction": s["comp"]} for k, s in STATES.items()},
                "patterns": {}}
    previews = []
    tables = {}
    for pi, name in enumerate(names):
        pat = PATTERNS[name]
        row = []
        entry = None
        for si, (sname, st) in enumerate(STATES.items()):
            t0 = time.time()
            reset_scene()
            setup_cycles(args)
            rng = np.random.default_rng(args.seed * 7919 + pi * 131 + si)
            f = simulate_stamp(name, pat, st, rng, res, max_depth)
            highs = build_highpoly(f, st, rng)
            mat, select = highpoly_material()
            for o in highs:
                o.data.materials.append(mat)
            low, tex = lowpoly(f)
            W, H = res, 2 * res
            select("A")
            A = bake("EMIT", low, highs, tex, W, H)
            select("B")
            B = bake("EMIT", low, highs, tex, W, H)
            N = bake("NORMAL", low, highs, tex, W, H, normal_space="TANGENT")
            O = bake("AO", low, highs, tex, W, H)
            A[..., 0] = np.maximum(A[..., 0], 0.5 - max_depth / (2 * RANGE))
            hm = (A[..., 0] - 0.5) * 2 * RANGE
            cover = smooth(-0.0015, -0.006, hm)
            stem = f"{name}_{sname}"
            write_png(sdir / f"{stem}_height.png", u16(A[..., 0]))
            write_png(sdir / f"{stem}_normal.png", u8(N[..., :3]))
            write_png(sdir / f"{stem}_orm.png", u8(np.stack([O[..., 0], A[..., 1], np.zeros_like(hm)], -1)))
            write_png(sdir / f"{stem}_mask.png", u8(np.stack([A[..., 2], B[..., 0], B[..., 1], cover], -1)))
            row.append(shade_preview(A[..., 0], N[..., :3], A[..., 2], B[..., 0]))
            tab = tables.setdefault(name, {"tread": pat["width"], "width": f["width"], "length": f["length"], "data": {}})
            tab["data"][sname] = engine_table(hm, f)
            if entry is None:
                entry = {"kind": pat["kind"], "machines": pat["machines"], "tread_width_m": pat["width"],
                         "stamp_width_m": round(f["width"], 4), "stamp_length_m": round(f["length"], 4),
                         "lug_pitch_m": round(f["pitch"], 4), "texel_m": round(f["width"] / res, 5), "states": {}}
            entry["states"][sname] = {"depth_m": round(float(-hm.min()), 4), "berm_m": round(float(hm.max()), 4),
                                      "files": {k: f"stamps/{stem}_{k}.png" for k in ("height", "normal", "orm", "mask")}}
            print(f"[stamp] {stem}: depth {entry['states'][sname]['depth_m']} m, {time.time() - t0:.1f}s", flush=True)
        manifest["patterns"][name] = entry
        previews.append(row)
    (sdir / "stamps.json").write_text(json.dumps(manifest, indent=2))
    if args.inc and list(tables) == list(PATTERNS):
        write_engine_tables(args.inc, tables, max_depth)
        print(f"[stamp] engine tables -> {args.inc}", flush=True)
    if not args.no_preview and previews:
        gap = 6
        th, tw = previews[0][0].shape[:2]
        sheet = np.full((len(previews) * (th + gap) + gap, 3 * (tw + gap) + gap, 3), 0.08)
        for r, row in enumerate(previews):
            for c, tile in enumerate(row):
                y, x = gap + r * (th + gap), gap + c * (tw + gap)
                sheet[y:y + th, x:x + tw] = tile
        write_png(out / "stamps_preview.png", u8(sheet ** (1 / 2.2)))


TABLE_TEXEL = 0.04    # engine stamp tables: 4 cm cells, read with 2x2 supersampling per 12.5 cm imprint texel
TABLE_BLUR = 0.025


def engine_table(hm, f):
    """Baked height (row 0 = V 1) -> prefiltered, tileable uint8 table, row 0 = V 0, encoded like imprint (128 +- RANGE)."""
    hv = np.flipud(hm)
    px = f["width"] / hv.shape[1]
    hv = blur(hv, TABLE_BLUR / px)
    tw, th = max(4, round(f["width"] / TABLE_TEXEL)), max(4, round(f["length"] / TABLE_TEXEL))
    us = (np.arange(tw) + 0.5) / tw * hv.shape[1] - 0.5
    vs = (np.arange(th) + 0.5) / th * hv.shape[0] - 0.5
    u0 = np.clip(np.floor(us).astype(int), 0, hv.shape[1] - 2)
    fu = np.clip(us - u0, 0, 1)
    v0 = np.floor(vs).astype(int)
    fv = vs - v0
    rows = hv[np.mod(v0, hv.shape[0])] * (1 - fv)[:, None] + hv[np.mod(v0 + 1, hv.shape[0])] * fv[:, None]
    out = rows[:, u0] * (1 - fu) + rows[:, u0 + 1] * fu
    return np.clip(np.rint(128 + out / RANGE * 127), 0, 255).astype(np.uint8)


def write_engine_tables(path, tables, max_depth):
    lines = ["// Generated by tools/build_ground_fx.py (Blender): tread stamp tables for imprint.cpp. Do not edit.",
             "// Each table: height rows along travel (row 0 = start, tiles along travel), 128 = undisturbed, +-RANGE.",
             "#pragma once", "#include <cstdint>", "", "namespace imprint::stamps {",
             f"constexpr float kMaxDepth = {max_depth:.4f}f;",
             f"constexpr float kTableTexel = {TABLE_TEXEL:.4f}f;", ""]
    for name, info in tables.items():
        for state, data in info["data"].items():
            flat = data.reshape(-1)
            body = ",\n".join(",".join(str(int(x)) for x in flat[i:i + 40]) for i in range(0, flat.size, 40))
            lines.append(f"inline constexpr uint8_t k_{name}_{state}[] = {{\n{body}}};")
    lines += ["", "struct Table { const char* name; float tread, width, length; int w, h; const uint8_t* state[3]; };",
              "inline constexpr Table kTables[] = {"]
    for name, info in tables.items():
        h, w = next(iter(info["data"].values())).shape
        refs = ", ".join(f"k_{name}_{st}" for st in STATES)
        lines.append(f'    {{"{name}", {info["tread"]:.4f}f, {info["width"]:.4f}f, {info["length"]:.4f}f, {w}, {h}, {{{refs}}}}},')
    lines += ["};", "}", ""]
    pathlib.Path(path).write_text("\n".join(lines), newline="\n")


# ---------------------------------------------------------------- debris textures

def tile_textures(kind, size, rng):
    """Tileable albedo (sRGB), normal (OpenGL) and ORM for 'soil' or 'rock'."""
    s = (size, size)
    k = size / 1024.0
    if kind == "soil":
        h = 0.5 * fft_noise(s, 40 * k, rng) + 0.3 * fft_noise(s, 10 * k, rng) + 0.2 * fft_noise(s, 2.5 * k, rng)
        for r, amt in ((7 * k, 0.004), (3 * k, 0.012)):
            imp = (rng.random(s) < amt) * rng.uniform(0.5, 1.5, s)
            h += 3.0 * blur(imp, r) * (2 * math.pi * r * r)
        h = (h - h.mean()) / (h.std() + 1e-9)
        tone = fft_noise(s, 60 * k, rng)
        base = np.array([0.478, 0.373, 0.275]) + np.array([-0.10, -0.08, -0.06]) * np.clip(tone, -1.5, 1.5)[..., None]
        pebble = smooth(1.2, 2.2, h)[..., None]
        alb = base * (1 - 0.6 * pebble) + np.array([0.52, 0.47, 0.40]) * 0.6 * pebble
        alb *= (0.9 + 0.1 * np.clip(h, -2, 2) / 2)[..., None]
        rough = 0.88 + 0.06 * np.clip(fft_noise(s, 8 * k, rng), -1, 1) - 0.12 * pebble[..., 0]
        strength = 3.0
    else:
        warp = fft_noise(s, 80 * k, rng) * 18 * k
        yy = np.arange(size)[:, None] + warp
        strata = np.sin(yy / size * math.tau * 9) * 0.35
        crack_n = fft_noise(s, 14 * k, rng)
        crack = 1.0 - smooth(0.0, 0.12, np.abs(crack_n))
        h = strata + 0.45 * fft_noise(s, 24 * k, rng) + 0.25 * fft_noise(s, 4 * k, rng) - 1.4 * crack
        tone = fft_noise(s, 50 * k, rng)
        alb = np.array([0.69, 0.66, 0.60]) + np.array([-0.08, -0.08, -0.07]) * np.clip(tone, -1.5, 1.5)[..., None]
        alb = alb * (1 - 0.45 * crack[..., None]) + np.array([0.05, 0.03, 0.0]) * smooth(0.8, 1.8, tone)[..., None]
        rough = 0.68 + 0.08 * np.clip(fft_noise(s, 6 * k, rng), -1, 1) + 0.15 * crack
        strength = 2.2
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * 0.5
    n = np.stack([-dx * strength * 0.05, -dy * strength * 0.05, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    ao = np.clip(1.0 - np.maximum(blur(h, 6 * k) - h, 0) * 0.35, 0.3, 1.0)
    orm = np.stack([ao, np.clip(rough, 0.05, 1), np.zeros_like(h)], -1)
    return np.clip(alb, 0, 1), n * 0.5 + 0.5, orm


def gltf_output_group():
    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng is None:
        ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        ng.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        ng.nodes.new("NodeGroupInput")
    return ng


def debris_material(kind, tdir, args, rng):
    alb, nrm, orm = tile_textures(kind, args.tex, rng)
    files = {}
    for tag, data in (("albedo", alb), ("normal", nrm), ("orm", orm)):
        p = tdir / f"{kind}_{tag}.png"
        write_png(p, u8(data))
        files[tag] = p
    mat = bpy.data.materials.new(f"debris_{kind}")
    mat.use_nodes = True
    mat.use_backface_culling = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    def image(tag, color):
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(str(files[tag]))
        node.image.colorspace_settings.name = "sRGB" if color else "Non-Color"
        return node

    nt.links.new(image("albedo", True).outputs["Color"], bsdf.inputs["Base Color"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(image("normal", False).outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(image("orm", False).outputs["Color"], sep.inputs[0])
    nt.links.new(sep.outputs[1], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs[2], bsdf.inputs["Metallic"])
    grp = nt.nodes.new("ShaderNodeGroup")
    grp.node_tree = gltf_output_group()
    nt.links.new(sep.outputs[0], grp.inputs["Occlusion"])
    return mat


# ---------------------------------------------------------------- debris meshes

def fbm(p, octaves=4):
    total, amp, freq = 0.0, 1.0, 1.0
    for _ in range(octaves):
        total += amp * noise.noise(p * freq, noise_basis="PERLIN_ORIGINAL")
        amp *= 0.5
        freq *= 2.03
    return total


def add_lump(bm, rng, centre, radii, subdiv=3, bump=0.28, flatten=0.7):
    rot = Euler(rng.uniform(0, math.tau, 3)).to_matrix()
    geom = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    off = Vector(rng.uniform(-100, 100, 3))
    for vert in geom["verts"]:
        d = vert.co.normalized()
        r = 1.0 + bump * fbm(d * 1.6 + off) + 0.1 * abs(noise.noise(d * 4.5 + off))
        p = Vector((d.x * radii[0], d.y * radii[1], d.z * radii[2])) * r
        p = rot @ p
        if p.z < -flatten * radii[2]:
            p.z = -flatten * radii[2] + (p.z + flatten * radii[2]) * 0.25
        vert.co = Vector(centre) + p


def hull_rock(bm, rng, radii, points, cuts, noise_amp, strata):
    pts = []
    for _ in range(points):
        d = Vector(rng.normal(size=3)).normalized()
        d *= rng.uniform(0.72, 1.0)
        pts.append(bm.verts.new((d.x * radii[0], d.y * radii[1], d.z * radii[2])))
    res = bmesh.ops.convex_hull(bm, input=pts)
    dead = list({g for g in res["geom_interior"] + res["geom_unused"] if isinstance(g, bmesh.types.BMVert)})
    if dead:
        bmesh.ops.delete(bm, geom=dead, context="VERTS")
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    if cuts:
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.normal_update()
    off = Vector(rng.uniform(-100, 100, 3))
    phase = rng.uniform(0, math.tau)
    for vert in bm.verts:
        p = vert.co
        disp = noise_amp * fbm(p * 3.0 + off, 3) + strata * math.sin(p.z * 55.0 + phase + 2.0 * noise.noise(p * 2 + off))
        vert.co = p + vert.normal * disp


def build_debris_mesh(family, rng, size):
    bm = bmesh.new()
    s = size * 0.5
    if family == "clod":
        add_lump(bm, rng, (0, 0, 0), (s * rng.uniform(0.85, 1.15), s * rng.uniform(0.6, 0.95), s * rng.uniform(0.45, 0.75)))
    elif family == "clod_cluster":
        for _ in range(int(rng.integers(3, 7))):
            r = s * rng.uniform(0.35, 0.6)
            c = (rng.uniform(-1, 1) * s * 0.55, rng.uniform(-1, 1) * s * 0.4, rng.uniform(-0.2, 0.3) * s * 0.4)
            add_lump(bm, rng, c, (r * rng.uniform(0.8, 1.2), r * rng.uniform(0.7, 1.0), r * rng.uniform(0.5, 0.8)), subdiv=2, bump=0.3)
    elif family == "rock_angular":
        hull_rock(bm, rng, (s, s * rng.uniform(0.55, 0.9), s * rng.uniform(0.45, 0.8)), int(rng.integers(14, 26)), 3, 0.012 * size, 0.0015 * size)
    elif family == "rock_rounded":
        add_lump(bm, rng, (0, 0, 0), (s, s * rng.uniform(0.6, 0.9), s * rng.uniform(0.45, 0.7)), subdiv=4, bump=0.1, flatten=0.85)
        planes = [Vector(rng.normal(size=3)).normalized() for _ in range(int(rng.integers(3, 6)))]
        for vert in bm.verts:
            for n in planes:
                cut = s * 0.62
                d = vert.co.dot(n)
                if d > cut:
                    vert.co -= n * (d - cut) * 0.85
    elif family == "rubble_slab":
        hull_rock(bm, rng, (s, s * rng.uniform(0.5, 0.8), s * rng.uniform(0.18, 0.32)), int(rng.integers(16, 24)), 2, 0.008 * size, 0.004 * size)
    bm.normal_update()
    centre = sum((v.co for v in bm.verts), Vector()) / max(1, len(bm.verts))
    for vert in bm.verts:
        vert.co -= centre
    volume = abs(bm.calc_volume(signed=False))
    me = bpy.data.meshes.new(family)
    bm.to_mesh(me)
    bm.free()
    return me, volume


def build_pile_mesh(rng):
    """Spill pile cap, about 1 m base radius at the origin, merged from 1 to 3 dump cones on an elongated,
    lobed footprint; the engine scales xz by footprint and y by height."""
    rings, segs = 40, 96
    repose = math.radians(rng.uniform(31, 38))
    slope = math.tan(repose)
    aspect = rng.uniform(1.0, 1.4)
    yaw = rng.uniform(0, math.tau)
    cones = [(Vector(rng.uniform(-0.15, 0.15, 2)), 1.0)]
    for _ in range(int(rng.integers(0, 3))):
        cones.append((Vector(rng.uniform(-0.45, 0.45, 2)), rng.uniform(0.35, 0.65)))
    k = np.arange(2, 8)
    amp = rng.uniform(0.04, 0.12, k.size) / k
    ph = rng.uniform(0, math.tau, k.size)
    scarp_at = rng.uniform(0, math.tau)
    off = Vector(rng.uniform(-100, 100, 3))
    rot = Matrix.Rotation(yaw, 2)

    def height(p, t, a):
        z = -1.0
        for c, r in cones:
            d = (p - c).length / r
            z = max(z, slope * r * (0.9 - d * d / 0.4 if d < 0.2 else 1.0 - d))
        z = max(min(z, slope * (1.0 - t)), -0.04)
        ang = (a - scarp_at + math.pi) % math.tau - math.pi
        z -= 0.05 * slope * smooth(0.35, 0.6, t) * (1 - smooth(0.6, 0.75, t)) * math.exp(-(ang / 0.5) ** 2)
        return z + 0.025 * slope * fbm(Vector((p.x * 3, p.y * 3, z * 3)) + off, 4) * min(1.0, t * 4)

    def place(p, z):
        q = rot @ Vector((p.x * aspect, p.y))
        return (q.x, q.y, z)

    verts = [place(Vector((0, 0)), height(Vector((0, 0)), 0.0, 0.0))]
    radius = np.linspace(0, 1.08, rings + 1)[1:]
    ring_area = np.pi * np.diff(np.concatenate([[0.0], radius ** 2])) / segs * aspect
    volume = 0.0
    for ri, r in enumerate(radius):
        for j in range(segs):
            a = j / segs * math.tau
            lobe = 1.0 + float((amp * np.sin(k * a + ph)).sum())
            p = Vector((math.cos(a), math.sin(a))) * r * lobe
            z = height(p, r, a)
            volume += max(z, 0.0) * ring_area[ri] * lobe * lobe
            verts.append(place(p, z))
    faces = [(0, 1 + j, 1 + (j + 1) % segs) for j in range(segs)]
    for i in range(rings - 1):
        a0, b0 = 1 + i * segs, 1 + (i + 1) * segs
        for j in range(segs):
            j1 = (j + 1) % segs
            faces.append((a0 + j, b0 + j, b0 + j1, a0 + j1))
    me = bpy.data.meshes.new("spill_pile")
    me.from_pydata(verts, [], faces)
    me.update()
    uv = me.uv_layers.new(name="UVMap")
    co = np.array(verts)
    li = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", li)
    uvs = co[li][:, :2] * 0.4 + rng.uniform(0, 1, 2)
    uv.data.foreach_set("uv", uvs.astype(np.float32).ravel())
    return me, volume, math.degrees(repose)


def vertex_data(me, variant, count, rng):
    """COLOR_0 'Col' = cavity tint for any glTF viewer; '_QFX' = cavity, up, moisture, variant for the engine."""
    n = len(me.vertices)
    co = np.empty(n * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    nrm = np.empty(n * 3, np.float32)
    try:
        me.vertex_normals.foreach_get("vector", nrm)
    except AttributeError:
        me.vertices.foreach_get("normal", nrm)
    nrm = nrm.reshape(-1, 3)
    ed = np.empty(len(me.edges) * 2, np.int32)
    me.edges.foreach_get("vertices", ed)
    ed = ed.reshape(-1, 2)
    acc = np.zeros_like(co)
    cnt = np.zeros(n)
    np.add.at(acc, ed[:, 0], co[ed[:, 1]])
    np.add.at(acc, ed[:, 1], co[ed[:, 0]])
    np.add.at(cnt, ed.ravel(), 1)
    mean = acc / np.maximum(cnt, 1)[:, None]
    elen = np.linalg.norm(co[ed[:, 0]] - co[ed[:, 1]], axis=1).mean() + 1e-9
    convex = ((co - mean) * nrm).sum(1) / elen
    scale = np.percentile(np.abs(convex), 95) + 1e-9
    cav = np.clip(0.5 + 0.5 * convex / scale, 0, 1)
    sm = np.zeros(n)
    np.add.at(sm, ed[:, 0], cav[ed[:, 1]])
    np.add.at(sm, ed[:, 1], cav[ed[:, 0]])
    cav = 0.5 * cav + 0.5 * sm / np.maximum(cnt, 1)
    up = 0.5 + 0.5 * nrm[:, 2]
    off = Vector(rng.uniform(-100, 100, 3))
    span = max(float(np.ptp(co, 0).max()), 1e-3)
    wet = np.array([0.5 + 0.5 * noise.noise(Vector(p / span * 1.7) + off) for p in co])
    qfx = np.stack([cav, up, np.clip(wet, 0, 1), np.full(n, (variant + 0.5) / count)], -1)
    set_point_color(me, "_QFX", qfx)
    tint = 0.55 + 0.45 * cav
    col = set_point_color(me, "Col", np.stack([tint, tint, tint, np.ones(n)], -1))
    me.color_attributes.active_color = col
    try:
        me.color_attributes.render_color_index = me.color_attributes.find("Col")
    except AttributeError:
        pass


def smart_uv(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")


def make_lods(obj):
    lods = [obj]
    dg = bpy.context.evaluated_depsgraph_get()
    for i, ratio in enumerate(LOD_RATIOS[1:], 1):
        mod = obj.modifiers.new("lod", "DECIMATE")
        mod.ratio = ratio
        dg.update()
        me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        obj.modifiers.remove(mod)
        me.name = obj.name.replace("_LOD0", f"_LOD{i}")
        lo = link(bpy.data.objects.new(me.name, me))
        lo.update_tag()
        lods.append(lo)
    return lods


def gltf_export(path, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    want = dict(filepath=str(path), export_format="GLB", use_selection=True, export_apply=True,
                export_texcoord=True, export_normals=True, export_tangents=True, export_attributes=True,
                export_extras=True, export_yup=True, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
                export_image_format="AUTO", export_materials="EXPORT", export_colors=True)
    bpy.ops.export_scene.gltf(**{k: v for k, v in want.items() if k in props})


def tri_count(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def build_debris(args, out):
    ddir = out / "debris"
    tdir = ddir / "textures"
    tdir.mkdir(parents=True, exist_ok=True)
    reset_scene()
    rng = np.random.default_rng(args.seed)
    mats = {k: debris_material(k, tdir, args, rng) for k in ("soil", "rock")}
    manifest = {"lod_ratios": LOD_RATIOS, "units": "metres, Y up, pivot at the centroid (spill_pile: base centre)",
                "attributes": {"COLOR_0": "cavity tint (any viewer)", "_QFX": "R cavity, G up-facing, B moisture, A variant id"},
                "families": {}}
    every = []
    for fi, (family, spec) in enumerate(DEBRIS.items()):
        objs, variants = [], []
        for i in range(args.variants):
            vr = np.random.default_rng(args.seed * 1_000_003 + fi * 1009 + i)
            size = float(vr.uniform(*spec["size"]))
            if family == "spill_pile":
                me, volume, repose = build_pile_mesh(vr)
            else:
                me, volume = build_debris_mesh(family, vr, size)
                repose = None
            name = f"{family}_{i:02d}_LOD0"
            me.name = name
            obj = link(bpy.data.objects.new(name, me))
            me.materials.append(mats[spec["mat"]])
            if family != "spill_pile":
                smart_uv(obj)
            if family in ("rock_angular", "rubble_slab"):
                me.shade_smooth()
                try:
                    me.set_sharp_from_angle(angle=math.radians(38))
                except AttributeError:
                    pass
            else:
                me.shade_smooth()
            vertex_data(me, i, args.variants, vr)
            lods = make_lods(obj)
            dims = np.ptp(np.array([v.co[:] for v in me.vertices]), 0)
            info = {"name": f"{family}_{i:02d}", "volume_m3": round(volume, 5),
                    "mass_kg": round(volume * spec["density"], 2), "size_m": [round(float(x), 4) for x in dims],
                    "tris": [tri_count(o.data) for o in lods]}
            if repose:
                info["repose_deg"] = round(repose, 1)
            for o in lods:
                o["qfx_family"] = family
                o["qfx_volume_m3"] = info["volume_m3"]
            variants.append(info)
            objs.extend(lods)
        gltf_export(ddir / f"debris_{family}.glb", objs)
        manifest["families"][family] = {"material": spec["mat"], "density_kg_m3": spec["density"],
                                        "file": f"debris/debris_{family}.glb", "variants": variants}
        every.append([o for o in objs if o.name.endswith("_LOD0")])
        print(f"[debris] {family}: {len(variants)} variants, LOD0 tris {[v['tris'][0] for v in variants]}", flush=True)
    (ddir / "debris.json").write_text(json.dumps(manifest, indent=2))
    if not args.no_preview:
        render_debris_preview(every, out / "debris_preview.png", args)


def render_debris_preview(rows, path, args):
    sc = bpy.context.scene
    setup_cycles(args)
    sc.cycles.samples = max(16, args.samples)
    for o in bpy.context.scene.objects:
        o.hide_render = o.type == "MESH" and not o.name.endswith("_LOD0")
    for r, objs in enumerate(rows):
        for c, o in enumerate(objs):
            if o.name.startswith("spill_pile"):
                o.scale = (0.45, 0.45, 0.45)
            o.location = (c * 1.05, -r * 1.05, 0.0)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    link(cam)
    cols = max(len(r) for r in rows)
    centre = Vector(((cols - 1) * 1.05 / 2, -(len(rows) - 1) * 1.05 / 2, 0))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = max(cols, len(rows)) * 1.1
    cam.location = centre + Vector((0, -6.0, 6.5))
    cam.rotation_euler = (math.atan2(6.0, 6.5), 0, 0)
    sc.camera = cam
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(40), math.radians(15), math.radians(-30))
    link(sun)
    sc.world.use_nodes = True
    bg = sc.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.35, 0.38, 0.42, 1)
        bg.inputs["Strength"].default_value = 0.6
    sc.render.resolution_x, sc.render.resolution_y = 1600, 1000
    sc.render.filepath = str(path)
    sc.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)


def main():
    args = parse_args()
    out = pathlib.Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    if args.only in ("stamps", "all"):
        build_stamps(args, out)
    if args.only in ("debris", "all"):
        build_debris(args, out)
    print(f"[ground-fx] done in {time.time() - t0:.1f}s -> {out}", flush=True)


if __name__ == "__main__":
    main()
