#!/usr/bin/env python3
"""Blender (bpy) pipeline: Meshy GLB -> game .qmesh (3 LODs) + BC-compressed PBR textures + models.json.
Engine axes: Y up, model forward = +Z, metres. Blender (x,y,z) -> engine (x, z, -y)."""
import bpy, bmesh, json, math, struct, sys, pathlib
import numpy as np, mathutils, etcpak
ROOT = pathlib.Path(__file__).resolve().parent.parent
import os
# Meshy sources: assets/meshy_raw in the working tree, assets-src/meshy in the site repository (QUARRY_RAW overrides)
RAW = pathlib.Path(os.environ.get("QUARRY_RAW") or next((p for p in (ROOT / "assets/meshy_raw", ROOT / "assets-src/meshy") if p.exists()), ROOT / "assets/meshy_raw"))
OUT = ROOT / "web/data/models"

# name: (target size metres, which dimension, kind)  kind: vehicle|part|prop|character
SPEC = {
  "excavator_house": (5.2, "len", "vehicle"), "excavator_boom": (5.7, "pin", "part"),
  "excavator_stick": (2.9, "pin", "part"),    "excavator_bucket": (1.45, "len", "bucket"),
  "haul_truck": (9.8, "len", "vehicle"),      "bulldozer": (6.6, "len", "vehicle"),
  "wheel_loader": (8.6, "len", "vehicle"),    "drill_rig": (8.0, "len", "vehicle"),
  "worker": (1.80, "height", "character"),    "wheelbarrow": (1.50, "len", "vehicle"),
  "shovel": (1.20, "max", "prop"),            "pickaxe": (0.90, "max", "prop"),
  "boulder": (2.2, "max", "prop"),            "site_office": (6.05, "len", "vehicle"),
  "fuel_tank": (2.8, "len", "vehicle"),
  # rim facilities
  "wash_bay": (16.0, "len", "vehicle"),       "dispatch_kiosk": (3.4, "len", "vehicle"),
  "light_pole": (11.0, "height", "vehicle"),  "wheel_stop": (1.8, "max", "vehicle"),
  # crew in orange coveralls; player character-editor attachments (neutral grey, tinted in game)
  "worker_orange": (1.80, "height", "character"), "worker_orange_f": (1.72, "height", "character"),
  "hair_short": (0.24, "max", "character"),     "hair_mullet": (0.30, "max", "character"),
  "hair_long": (0.40, "max", "character"),      "hair_ponytail": (0.36, "max", "character"),
}
LODS = [1.0, 0.3, 0.08]

def clear():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes): bpy.data.meshes.remove(m)
    for i in list(bpy.data.images): bpy.data.images.remove(i)
    for m in list(bpy.data.materials): bpy.data.materials.remove(m)

def verts_world(o):
    a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)

def end_point(v, axis, sign):
    """Centre of the pin boss at one end of a long part: verts in the last 3% along `axis`."""
    lo, hi = v[:, axis].min(), v[:, axis].max(); span = hi - lo
    sel = v[v[:, axis] >= hi - 0.03 * span] if sign > 0 else v[v[:, axis] <= lo + 0.03 * span]
    c = (sel.min(0) + sel.max(0)) / 2; c[axis] = hi if sign > 0 else lo
    return mathutils.Vector(c)

def prepare(name):
    size, dim, kind = SPEC[name]
    clear(); bpy.ops.import_scene.gltf(filepath=str(RAW / f"{name}.glb"))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    for p in list(bpy.data.objects):
        if p is not o and p.type != "MESH": bpy.data.objects.remove(p)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    meta = {"kind": kind}
    v = verts_world(o)
    if kind == "part":
        # long axis = X. boom: base at +X end, tip at -X; stick: base at -X, tip at +X
        base = end_point(v, 0, +1 if name == "excavator_boom" else -1)
        tip = end_point(v, 0, -1 if name == "excavator_boom" else +1)
        s = size / (tip - base).length
        o.data.transform(mathutils.Matrix.Translation(-base))
        d = (tip - base); ang = math.atan2(d.z, d.x)
        o.data.transform(mathutils.Matrix.Rotation(ang, 4, "Y"))   # tip now along +X (Blender)
        o.data.transform(mathutils.Matrix.Scale(s, 4))
        if name == "excavator_boom" and verts_world(o)[:, 2].mean() < 0:   # boom must arch upward
            o.data.transform(mathutils.Matrix.Rotation(math.pi, 4, "X"))
        meta["pin_length"] = size
    else:
        if kind != "character":
            o.data.transform(mathutils.Matrix.Rotation(math.radians(90), 4, "Z"))  # front -X -> -Y (engine +Z)
        v = verts_world(o); ext = v.max(0) - v.min(0)
        ref = {"len": ext[1], "height": ext[2], "max": ext.max()}.get(dim, ext.max())
        s = size / ref
        o.data.transform(mathutils.Matrix.Scale(s, 4)); v = verts_world(o)
        lo, hi = v.min(0), v.max(0)
        if kind == "bucket":   # pivot = top centre (mounting bosses)
            piv = mathutils.Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2] - 0.08 * (hi[2] - lo[2])))
        else:                  # standing on the ground, centred
            piv = mathutils.Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]))
        o.data.transform(mathutils.Matrix.Translation(-piv))
    v = verts_world(o)
    lo, hi = v.min(0), v.max(0)
    meta["aabb"] = [float(lo[0]), float(lo[2]), float(-hi[1]), float(hi[0]), float(hi[2]), float(-lo[1])]
    meta["tris"] = len(o.data.polygons)
    return o, meta

def extract(o):
    """Triangulated, de-duplicated vertex stream: pos3 nrm3 tan4 uv2 (engine axes)."""
    me = o.data
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.to_mesh(me); bm.free()
    me.calc_tangents(uvmap=me.uv_layers.active.name)
    n = len(me.loops)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    vi = np.empty(n, np.int32); me.loops.foreach_get("vertex_index", vi)
    nr = np.empty(n * 3, np.float32); me.loops.foreach_get("normal", nr); nr = nr.reshape(-1, 3)
    tg = np.empty(n * 3, np.float32); me.loops.foreach_get("tangent", tg); tg = tg.reshape(-1, 3)
    bs = np.empty(n, np.float32); me.loops.foreach_get("bitangent_sign", bs)
    uv = np.empty(n * 2, np.float32); me.uv_layers.active.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
    p = co[vi]
    conv = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)    # blender -> engine axes
    # handedness flips with the axis swap? (x,z,-y) is a proper rotation, so bitangent sign is kept
    verts = np.hstack([conv(p), conv(nr), conv(tg), bs[:, None], np.stack([uv[:, 0], 1 - uv[:, 1]], 1)]).astype(np.float32)
    q = np.round(verts * 4096).astype(np.int64)
    _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    return verts[first], inv.astype(np.uint32).reshape(-1)

def lods(o):
    out = []
    for r in LODS:
        c = o.copy(); c.data = o.data.copy(); bpy.context.collection.objects.link(c)
        if r < 1.0:
            m = c.modifiers.new("dec", "DECIMATE"); m.ratio = r; m.use_collapse_triangulate = True
            bpy.context.view_layer.objects.active = c; bpy.ops.object.modifier_apply(modifier="dec")
        out.append(extract(c)); bpy.data.objects.remove(c)
    return out

def find_images(o):
    mat = o.data.materials[0]; nodes = mat.node_tree.nodes
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    def up(sock):
        stack = [l.from_node for l in sock.links]
        while stack:
            n = stack.pop()
            if n.type == "TEX_IMAGE": return n.image
            for i in n.inputs: stack += [l.from_node for l in i.links]
    return up(bsdf.inputs["Base Color"]), up(bsdf.inputs["Roughness"]) or up(bsdf.inputs["Metallic"]), up(bsdf.inputs["Normal"])

def img_np(im):
    w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a)
    return (np.clip(a.reshape(h, w, 4)[::-1], 0, 1) * 255 + 0.5).astype(np.uint8)   # top-left origin

def mips(img, normal=False):
    L = [img]
    while min(L[-1].shape[:2]) > 4:
        a = L[-1].astype(np.float32); a = 0.25 * (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2])
        if normal:
            v = a[..., :3] / 127.5 - 1; v /= np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-4); a[..., :3] = (v + 1) * 127.5
        L.append(np.clip(a + 0.5, 0, 255).astype(np.uint8))
    return L

def write_qtx(path, fmt, img, normal=False):
    L = mips(img, normal); h, w = img.shape[:2]
    f = {1: lambda r, w, h: etcpak.compress_bc7(r, w, h, None), 2: etcpak.compress_bc5, 3: etcpak.compress_bc1}[fmt]
    blobs = [f(np.ascontiguousarray(l).tobytes(), l.shape[1], l.shape[0]) for l in L]
    path.write_bytes(struct.pack("<4s5I", b"QTX1", fmt, w, h, 1, len(L)) + b"".join(blobs))

def split_house(o, cut=1.30, axis_x=0.32):
    """Bisect the excavator into undercarriage (tracks) and the slewing upper structure, both centred on the
    swing bearing, so the upper can rotate 360 degrees on the tracks."""
    o.data.transform(mathutils.Matrix.Translation((-axis_x, 0, 0)))
    parts = {}
    for name, keep_above in (("excavator_tracks", False), ("excavator_upper", True)):
        c = o.copy(); c.data = o.data.copy(); bpy.context.collection.objects.link(c)
        bm = bmesh.new(); bm.from_mesh(c.data)
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, cut), plane_no=(0, 0, 1),
                               clear_inner=keep_above, clear_outer=not keep_above)
        bm.to_mesh(c.data); bm.free()
        v = verts_world(c); lo, hi = v.min(0), v.max(0)
        parts[name] = (c, {"kind": "vehicle", "tris": len(c.data.polygons),
                           "aabb": [float(lo[0]), float(lo[2]), float(-hi[1]), float(hi[0]), float(hi[2]), float(-lo[1])]})
    return parts


def uv_region(o, img_shape, keep):
    """Texels mapped onto triangles whose centroid (world: x, y, z up) passes keep(c)."""
    h, w = img_shape[:2]
    me = o.data; me.calc_loop_triangles()
    co = verts_world(o)
    uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers.active.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
    region = np.zeros((h, w), bool)
    for t in me.loop_triangles:
        if not keep(co[list(t.vertices)].mean(0)): continue
        p = uv[list(t.loops)] * [w, h]; p[:, 1] = h - p[:, 1]
        x0, y0 = np.floor(p.min(0)).astype(int); x1, y1 = np.ceil(p.max(0)).astype(int)
        x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, w - 1), min(y1, h - 1)
        if x1 < x0 or y1 < y0: continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = p
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-9: continue
        l1 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / d
        l2 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / d
        inside = (l1 >= -0.02) & (l2 >= -0.02) & (1 - l1 - l2 >= -0.02)
        region[y0:y1 + 1, x0:x1 + 1] |= inside
    return region

def grow(m, ok, n):
    """Dilate mask m by n texels, only through texels where ok is true."""
    for _ in range(n):
        g = m.copy()
        g[1:] |= m[:-1]; g[:-1] |= m[1:]; g[:, 1:] |= m[:, :-1]; g[:, :-1] |= m[:, 1:]
        m = g & ok
    return m

# albedo alpha encodes recolour masks: skin 255, vest 153, reflective trim 77, everything else 0
A_SKIN, A_VEST, A_TRIM = 255, 153, 77

def body_masks(o, img, outfit):
    """Albedo alpha = recolour masks so the game can set skin tone (all worker bodies) and, for the player body,
    vest and reflective-trim colours. Geometry picks the region (head/neck for skin; torso for the vest), colour
    then separates what is inside it. Stubble and shaded skin stay in the skin mask, so the face takes one tone.
    Prints the mean linear luminance of each class: the shader keeps shading relative to it."""
    rgb = img[..., :3].astype(np.float32) / 255
    mx, mn = rgb.max(-1), rgb.min(-1); sat = (mx - mn) / np.maximum(mx, 1e-4)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    hat = (mx > 0.70) & (sat < 0.22)                                   # white / reflective
    orange = (sat > 0.52) & (g < r * 0.72)                             # hi-vis orange, lit or shaded
    grey = sat < 0.09                                                  # reflective tape, grey cloth (skin is never this neutral)
    dark = mx < 0.13                                                   # collar, eyes, deep shadow
    cool = b > r * 1.08                                                # blue denim / grey-blue cloth
    skin_ok = ~hat & ~orange & ~grey & ~dark & ~cool
    head = uv_region(o, img.shape, lambda c: c[2] > 1.40 and abs(c[0]) < 0.25)
    skin = grow(head & skin_ok, skin_ok, 10)   # also covers the UV-island padding (sampled by mip levels)
    alpha = np.where(skin, A_SKIN, 0).astype(np.uint8)
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    lum = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    print("skin mask: %.1f%% of texels, mean linear luminance %.3f" % (100 * skin.mean(), float(lum[skin].mean())), flush=True)
    if outfit:
        # hi-vis orange appears only on the vest; the hat, gloves and boots are other colours
        vest = orange & ~skin
        # silver tape: light neutral texels touching the vest, then the whole stripe they belong to
        headhands = uv_region(o, img.shape, lambda c: c[2] > 1.56 and abs(c[0]) < 0.25 or abs(c[0]) > 0.55)   # above the chin, or hands
        hatpad = grow(headhands, mx > 0.90, 60)                          # white hat / cuffs incl. their UV padding
        tape = (sat < 0.16) & (mx > 0.38) & (mx < 0.90) & ~headhands & ~hatpad
        near = grow(vest, np.ones_like(vest), 4)
        trim = grow(tape & near, tape, 48) & ~skin & ~vest
        alpha[vest] = A_VEST; alpha[trim] = A_TRIM
        print("vest mask: %.1f%%, luminance %.3f; trim mask: %.1f%%, luminance %.3f" %
              (100 * vest.mean(), float(lum[vest].mean()), 100 * trim.mean(), float(lum[trim].mean())), flush=True)
    out = img.copy(); out[..., 3] = alpha
    return out

def write_mesh(name, o, meta):
    data = lods(o)
    with open(OUT / f"{name}.qmesh", "wb") as f:
        f.write(struct.pack("<4sII", b"QMSH", 1, len(data)))
        f.write(struct.pack("<6f", *meta["aabb"]))
        for vtx, idx in data: f.write(struct.pack("<II", len(vtx), len(idx)))
        for vtx, idx in data: f.write(vtx.tobytes()); f.write(idx.tobytes())
    meta["lod_tris"] = [len(i) // 3 for _, i in data]

def write_textures(name, o):
    base, mr, nrm = find_images(o)
    write_qtx(OUT / f"{name}_albedo.qtx", 1, img_np(base))
    m = img_np(mr); arm = np.dstack([np.full(m.shape[:2], 255, np.uint8), m[..., 1], m[..., 2], m[..., 3]])
    write_qtx(OUT / f"{name}_arm.qtx", 3, arm)
    write_qtx(OUT / f"{name}_normal.qtx", 2, img_np(nrm), normal=True)

def export_split(manifest):
    o, _ = prepare("excavator_house")
    for name, (c, meta) in split_house(o).items():
        write_mesh(name, c, meta); write_textures(name, o)
        manifest[name] = meta; print(name, meta, flush=True)

def export(name):
    o, meta = prepare(name)
    data = lods(o)
    with open(OUT / f"{name}.qmesh", "wb") as f:
        f.write(struct.pack("<4sII", b"QMSH", 1, len(data)))
        f.write(struct.pack("<6f", *meta["aabb"]))
        for vtx, idx in data: f.write(struct.pack("<II", len(vtx), len(idx)))
        for vtx, idx in data: f.write(vtx.tobytes()); f.write(idx.tobytes())
    base, mr, nrm = find_images(o)
    alb = img_np(base)
    if name in ("worker", "worker_orange", "worker_orange_f"): alb = body_masks(o, alb, outfit=name == "worker")
    write_qtx(OUT / f"{name}_albedo.qtx", 1, alb)
    m = img_np(mr); arm = np.dstack([np.full(m.shape[:2], 255, np.uint8), m[..., 1], m[..., 2], m[..., 3]])
    write_qtx(OUT / f"{name}_arm.qtx", 3, arm)
    write_qtx(OUT / f"{name}_normal.qtx", 2, img_np(nrm), normal=True)
    meta["lod_tris"] = [len(i) // 3 for _, i in data]
    print(name, meta, flush=True)
    return meta

# ---------------------------------------------------------------- skinned people (Meshy rig + library clips)
# <body>_rigged.glb -> <body>.qmesh version 2 (vertex: pos3 nrm3 tan4 uv2 + joints u8x4 + weights unorm8x4)
# <body>__<clip>.glb -> <body>.qanim: skeleton (parents, names, inverse bind) and clips (per joint local rotation +
# translation, 30 Hz, engine axes, metres). Ground speed of walk / run is measured and removed (in place).
CLIP_FILES = ["idle", "idle_b", "look_around", "chat", "drink", "wave", "walking", "running",
              "pick_swing", "shovel_toss", "gather", "inspect", "sit"]
C_ENG = mathutils.Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))   # blender -> engine axes

def import_clean(path):
    clear()
    for a in list(bpy.data.actions): bpy.data.actions.remove(a)
    bpy.ops.import_scene.gltf(filepath=str(path))
    for o in list(bpy.data.objects):
        if o.type == "MESH" and o.name.startswith("Icosphere"): bpy.data.objects.remove(o)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    return arm, [o for o in bpy.data.objects if o.type == "MESH"]

def joint_order(arm):
    out = []
    def walk(b):
        out.append(b.name)
        for c in b.children: walk(c)
    for b in arm.data.bones:
        if b.parent is None: walk(b)
    return out

def unscaled(m):
    """World bone matrix with the armature's uniform scale taken out (rotation + translation in metres)."""
    m = m.copy(); k = m.to_3x3().col[0].length
    for i in range(3):
        for j in range(3): m[i][j] /= k
    return m

def extract_skinned(o, names):
    me = o.data
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.to_mesh(me); bm.free()
    verts, _ = None, None
    gi = {g.index: names.index(g.name) for g in o.vertex_groups if g.name in names}
    nv = len(me.vertices)
    J = np.zeros((nv, 4), np.uint8); W = np.zeros((nv, 4), np.float32)
    for v in me.vertices:
        ws = sorted(((g.weight, gi[g.group]) for g in v.groups if g.group in gi and g.weight > 1e-4), reverse=True)[:4]
        if not ws: ws = [(1.0, 0)]
        t = sum(w for w, _ in ws)
        for k, (w, j) in enumerate(ws): J[v.index, k] = j; W[v.index, k] = w / t
    Wq = np.round(W * 255).astype(np.int32); Wq[:, 0] += 255 - Wq.sum(1)      # weights sum to exactly 255
    me.calc_tangents(uvmap=me.uv_layers.active.name)
    n = len(me.loops)
    co = np.empty(nv * 3, np.float32); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    vi = np.empty(n, np.int32); me.loops.foreach_get("vertex_index", vi)
    nr = np.empty(n * 3, np.float32); me.loops.foreach_get("normal", nr); nr = nr.reshape(-1, 3)
    tg = np.empty(n * 3, np.float32); me.loops.foreach_get("tangent", tg); tg = tg.reshape(-1, 3)
    bs = np.empty(n, np.float32); me.loops.foreach_get("bitangent_sign", bs)
    uv = np.empty(n * 2, np.float32); me.uv_layers.active.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
    conv = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)
    f = np.hstack([conv(co[vi]), conv(nr), conv(tg), bs[:, None], np.stack([uv[:, 0], 1 - uv[:, 1]], 1)]).astype(np.float32)
    jw = np.hstack([J[vi], Wq[vi].astype(np.uint8)])
    key = np.hstack([np.round(f * 4096).astype(np.int64), jw.astype(np.int64)])
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    rec = np.zeros(len(first), dtype=[("f", np.float32, 12), ("jw", np.uint8, 8)])
    rec["f"] = f[first]; rec["jw"] = jw[first]
    return rec, inv.astype(np.uint32).reshape(-1)

def export_skinned(name):
    size = SPEC[name][0]
    arm, meshes = import_clean(RAW / f"{name}_rigged.glb")
    arm.data.pose_position = "REST"
    o = meshes[0]
    for m in list(o.modifiers): o.modifiers.remove(m)
    o.parent = None
    o.data.transform(o.matrix_world); o.matrix_world = mathutils.Matrix.Identity(4)
    v = verts_world(o); ext = v.max(0) - v.min(0); s = size / ext[2]
    o.data.transform(mathutils.Matrix.Scale(s, 4)); v = verts_world(o); lo, hi = v.min(0), v.max(0)
    piv = mathutils.Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]))
    o.data.transform(mathutils.Matrix.Translation(-piv))
    NB = C_ENG @ mathutils.Matrix.Translation(-piv) @ mathutils.Matrix.Scale(s, 4)    # blender world -> engine model
    names = joint_order(arm)
    bones = arm.data.bones
    parents = [names.index(bones[n].parent.name) if bones[n].parent else -1 for n in names]
    bind = [unscaled(NB @ arm.matrix_world @ bones[n].matrix_local) for n in names]
    v = verts_world(o); lo, hi = v.min(0), v.max(0)
    meta = {"kind": "character", "skinned": True, "joints": len(names), "tris": len(o.data.polygons),
            "aabb": [float(lo[0]), float(lo[2]) - 0.0, float(-hi[1]), float(hi[0]), float(hi[2]), float(-lo[1])]}
    data = []
    for r in LODS:
        c = o.copy(); c.data = o.data.copy(); bpy.context.collection.objects.link(c)
        if r < 1.0:
            m = c.modifiers.new("dec", "DECIMATE"); m.ratio = r; m.use_collapse_triangulate = True
            bpy.context.view_layer.objects.active = c; bpy.ops.object.modifier_apply(modifier="dec")
        data.append(extract_skinned(c, names)); bpy.data.objects.remove(c)
    # people sweep their arms and legs well outside the rest box: pad it for culling
    a = meta["aabb"]; pad = [-0.5, 0, -0.6, 0.5, 0.15, 0.6]
    meta["aabb"] = [a[i] + pad[i] for i in range(6)]
    with open(OUT / f"{name}.qmesh", "wb") as f:
        f.write(struct.pack("<4sII", b"QMSH", 2, len(data)))
        f.write(struct.pack("<6f", *meta["aabb"]))
        for vtx, idx in data: f.write(struct.pack("<II", len(vtx), len(idx)))
        for vtx, idx in data: f.write(vtx.tobytes()); f.write(idx.tobytes())
    meta["lod_tris"] = [len(i) // 3 for _, i in data]
    base, mr, nrm = find_images(o)
    alb = body_masks(o, img_np(base), outfit=name == "worker")
    write_qtx(OUT / f"{name}_albedo.qtx", 1, alb)
    mm = img_np(mr); armt = np.dstack([np.full(mm.shape[:2], 255, np.uint8), mm[..., 1], mm[..., 2], mm[..., 3]])
    write_qtx(OUT / f"{name}_arm.qtx", 3, armt)
    write_qtx(OUT / f"{name}_normal.qtx", 2, img_np(nrm), normal=True)
    # ---- clips ----
    clips = []
    hips0 = bind[0].to_translation()
    for clip in CLIP_FILES:
        path = RAW / f"{name}__{clip}.glb"
        if not path.exists(): continue
        carm, _ = import_clean(path)
        act = carm.animation_data.action
        f0, f1 = act.frame_range; fps = bpy.context.scene.render.fps
        dur = (f1 - f0) / fps; n = max(2, int(round(dur * 30)) + 1)
        R = np.zeros((n, len(names), 4), np.float32); T = np.zeros((n, len(names), 3), np.float32)
        feet = np.zeros((n, 2, 3), np.float32)
        for k in range(n):
            fr = f0 + (f1 - f0) * k / (n - 1)
            bpy.context.scene.frame_set(int(fr), subframe=fr - int(fr))
            G = [unscaled(NB @ carm.matrix_world @ carm.pose.bones[nm].matrix) for nm in names]
            for j, nm in enumerate(names):
                L = G[j] if parents[j] < 0 else G[parents[j]].inverted() @ G[j]
                q = L.to_quaternion(); t = L.to_translation()
                R[k, j] = (q.x, q.y, q.z, q.w); T[k, j] = t
            for s_, ft in enumerate(("LeftFoot", "RightFoot")): feet[k, s_] = G[names.index(ft)].to_translation()
        for k in range(1, n):   # keep quaternions on one hemisphere for blending
            flip = (R[k] * R[k - 1]).sum(-1) < 0; R[k][flip] *= -1
        # root: remove horizontal travel (in place), measure it as the clip's ground speed
        travel = T[-1, 0, [0, 2]] - T[0, 0, [0, 2]]
        speed = float(np.linalg.norm(travel) / max(dur, 1e-3))
        if speed < 0.2 and clip in ("walking", "running"):
            # in-place gait: a planted foot slides backward (-Z) at the ground speed; measure it while it is lowest
            dt = dur / (n - 1); vs = []
            for s_ in range(2):
                y = feet[:, s_, 1]; lowest = y < y.min() + 0.03
                vz = np.gradient(feet[:, s_, 2], dt)
                vs += list(-vz[lowest])
            speed = float(np.median(vs))
        for k in range(n):
            T[k, 0, [0, 2]] -= T[0, 0, [0, 2]] + travel * (k / (n - 1))
            T[k, 0, [0, 2]] += (hips0.x, hips0.z)
        cyc = float(np.abs((R[0] * R[-1]).sum(-1)).min())   # 1 = end pose matches the start pose
        clips.append((clip, n, speed, 1 if cyc > 0.995 else 0, R, T))
        print(f"  clip {clip}: {n} frames, {dur:.2f} s, ground speed {speed:.2f} m/s, cyclic {cyc:.4f}", flush=True)
    with open(OUT / f"{name}.qanim", "wb") as f:
        f.write(struct.pack("<4sIII", b"QANM", 1, len(names), len(clips)))
        for j, nm in enumerate(names):
            f.write(struct.pack("<16si", nm.encode()[:15].ljust(16, b"\0"), parents[j]))
            ib = bind[j].inverted()
            f.write(struct.pack("<16f", *[ib[r][c] for c in range(4) for r in range(4)]))   # column-major
        for clip, n, speed, cyc, R, T in clips:
            f.write(struct.pack("<16sIfIf", clip.encode()[:15].ljust(16, b"\0"), n, 30.0, cyc, speed))
            f.write(np.concatenate([R, T], -1).astype(np.float32).tobytes())
    meta["clips"] = [c[0] for c in clips]
    print(name, {k: meta[k] for k in ("joints", "lod_tris", "clips")}, flush=True)
    return meta

if __name__ == "__main__":
    if "skinned" in sys.argv:
        OUT.mkdir(parents=True, exist_ok=True)
        mf = OUT / "models.json"; manifest = json.loads(mf.read_text()) if mf.exists() else {}
        bodies = [a for a in sys.argv[1:] if a in SPEC] or ["worker", "worker_orange", "worker_orange_f"]
        for n in bodies:
            manifest[n] = export_skinned(n); mf.write_text(json.dumps(manifest, indent=1))
        sys.path.insert(0, str(ROOT / "tools"))
        import rig_fingers
        for n in bodies: rig_fingers.rig(OUT, n)
        sys.exit(0)
    OUT.mkdir(parents=True, exist_ok=True)
    names = [a for a in sys.argv[1:] if a in SPEC] or list(SPEC)
    mf = OUT / "models.json"; manifest = json.loads(mf.read_text()) if mf.exists() else {}
    if "split" in sys.argv: export_split(manifest); mf.write_text(json.dumps(manifest, indent=1)); sys.exit(0)
    for n in names: manifest[n] = export(n); mf.write_text(json.dumps(manifest, indent=1))
