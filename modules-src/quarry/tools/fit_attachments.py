#!/usr/bin/env python3
"""Fit hairstyle pieces onto each worker body and bake them in that body's model space.

Every piece is fitted to the actual head geometry of each body (no hand-tuned offsets):
  * landmarks (nose tip, chin, face width, hard-hat brim and crown) are measured from the body mesh;
  * hair is scaled to the skull and tucked under the hard hat; whatever would show through the hat or hang
    over the face is trimmed, and the rest is pushed out of the skin.
Output: web/data/models/<body>__<piece>.qmesh (+ textures), pivot = body origin, so the game draws each piece
with the body's own transform. Verification renders: <scratch>/fit_<body>__<piece>_<view>.png

usage: python3 tools/fit_attachments.py <scratch dir> body [body ...]
"""
import sys, json, math, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np, bpy, mathutils
from mathutils.bvhtree import BVHTree
import blender_export as be

PIECES = ["hair_short", "hair_mullet", "hair_long", "hair_ponytail"]
import os
if os.environ.get("ONLY"): PIECES = os.environ["ONLY"].split(",")
SCRATCH = pathlib.Path(sys.argv[1]); BODIES = sys.argv[2:]
KEEP = "KEEP_"

def clear_except_keep():
    for o in list(bpy.data.objects):
        if not o.name.startswith(KEEP): bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes):
        if m.users == 0: bpy.data.meshes.remove(m)

def load_body(name):
    be.clear()
    o, meta = be.prepare(name)
    o.name = KEEP + "body"; o.data.name = KEEP + "body"
    return o

def import_piece(name):
    """Import a piece without touching the kept body: join its meshes, apply transforms (Blender: Z up, front -Y)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(be.RAW / f"{name}.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    for p in new:
        if p is not o and p.name in bpy.data.objects and p.type != "MESH": bpy.data.objects.remove(p)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    o.name = "piece"
    return o

def V(o): return be.verts_world(o)

def landmarks(v):
    head = v[(np.abs(v[:, 0]) < 0.17) & (v[:, 2] > 1.30)]
    top = head[:, 2].max()
    def slab(z0, z1): return head[(head[:, 2] >= z0) & (head[:, 2] < z1)]
    def width(z): s = slab(z - 0.008, z + 0.008); return s[:, 0].max() - s[:, 0].min() if len(s) else 0
    def front(z):
        s = slab(z - 0.006, z + 0.006); s = s[np.abs(s[:, 0]) < 0.02]
        return s[:, 1].min() if len(s) else np.nan
    zs = np.arange(1.40, top, 0.005)
    W = np.array([width(z) for z in zs])
    # hard hat: from the crown down, the widest band is the brim; its underside is where the hat ends
    hz = zs[zs > top - 0.22]; hw = np.array([width(z) for z in hz])
    brimZ = hz[np.argmax(hw)]
    under = [z for z in hz if z < brimZ and width(z) < hw.max() * 0.9]
    hatBottom = (max(under) if under else brimZ - 0.02) + 0.004
    # face: below the hat. nose tip = most forward midline point; chin = where the face narrows into the neck
    fz = np.arange(hatBottom - 0.16, hatBottom - 0.01, 0.004)
    fy = np.array([front(z) for z in fz])
    ok = ~np.isnan(fy)
    noseZ = fz[ok][np.argmin(fy[ok])]; noseY = np.nanmin(fy)
    faceW = width(noseZ - 0.02)
    cz = [z for z in zs if z < noseZ - 0.03 and width(z) <= faceW * 1.08]
    chinZ = min(cz) if cz else noseZ - 0.08
    templeW = width(hatBottom - 0.015)
    s = slab(hatBottom - 0.03, hatBottom); headCy = 0.5 * (s[:, 1].min() + s[:, 1].max()) if len(s) else 0.0
    return dict(top=float(top), brimZ=float(brimZ), hatBottom=float(hatBottom), noseZ=float(noseZ), noseY=float(noseY),
                faceW=float(faceW), chinZ=float(chinZ), templeW=float(templeW), headCy=float(headCy), front=front)

def inside_flags(bvh, pts):
    out = np.zeros(len(pts), bool); dist = np.zeros(len(pts)); near = np.zeros_like(pts); nrm = np.zeros_like(pts)
    for i, p in enumerate(pts):
        loc, n, idx, d = bvh.find_nearest(mathutils.Vector(p))
        if loc is None: continue
        near[i] = loc; nrm[i] = n; dist[i] = d
        out[i] = (mathutils.Vector(p) - loc).dot(n) < -0.0005
    return out, near, nrm

def set_verts(o, v):
    o.data.vertices.foreach_set("co", v.astype(np.float32).ravel()); o.data.update()

def delete_faces(o, mask):
    import bmesh
    bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
    kill = [f for f, m in zip(bm.faces, mask) if m]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    bm.to_mesh(o.data); bm.free(); o.data.update()
    return len(kill)

def fit_hair(o, L, bvh, kind):
    v = V(o)
    w = v[:, 0].max() - v[:, 0].min()
    s = L["templeW"] * 1.10 / w
    v = v * s
    v[:, 0] -= 0.5 * (v[:, 0].max() + v[:, 0].min())
    v[:, 2] += (L["top"] - 0.025) - v[:, 2].max()                       # crown tucked inside the hard hat
    v[:, 1] += L["headCy"] - 0.5 * (v[:, 1].min() + v[:, 1].max())
    set_verts(o, v)
    # trim: everything at or above the hat's underside is hidden by (or would poke through) the hat;
    # strands hanging in front of the face are cut back to the hairline
    polys = o.data.polygons
    cen = np.array([p.center[:] for p in polys])
    above = cen[:, 2] > L["hatBottom"] - 0.002
    face = np.zeros(len(cen), bool)
    for i, c in enumerate(cen):
        if abs(c[0]) < L["faceW"] * 0.56 and L["chinZ"] - 0.01 < c[2] < L["hatBottom"]:
            fy = L["front"](c[2])
            if not np.isnan(fy) and c[1] < fy + 0.06: face[i] = True
    # nothing may hang in front of the face plane between the temples (fringes across the eyes / forehead)
    fringe = (np.abs(cen[:, 0]) < L["templeW"] * 0.45) & (cen[:, 1] < L["noseY"] + 0.05) & (cen[:, 2] < L["hatBottom"])
    removed = delete_faces(o, above | face | fringe)
    v = V(o)
    ins, near, nrm = inside_flags(bvh, v)
    v[ins] = near[ins] + nrm[ins] * 0.0015
    set_verts(o, v)
    return dict(scale=float(s), removed=int(removed), pushed=int(ins.sum()), left=len(o.data.polygons),
                bottom=float(v[:, 2].min()) if len(v) else 0.0)

def render(body, piece, out):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"; sc.cycles.samples = 24; sc.cycles.device = "CPU"
    sc.render.resolution_x = 360; sc.render.resolution_y = 360
    if sc.world is None: sc.world = bpy.data.worlds.new("w")
    sc.world.use_nodes = True; sc.world.node_tree.nodes["Background"].inputs[1].default_value = 1.2
    if "sun" not in bpy.data.objects:
        l = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sc.collection.objects.link(l)
        l.rotation_euler = (math.radians(50), 0, math.radians(-30)); l.data.energy = 3.5
    head = mathutils.Vector((0, 0, 1.6))
    paths = []
    for tag, az in (("front", 0), ("three", 40), ("side", 90), ("back", 180)):
        cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera = cam
        cam.data.lens = 85
        a = math.radians(az)
        cam.location = head + mathutils.Vector((math.sin(a), -math.cos(a), 0.06)) * 1.0
        cam.rotation_euler = (head - cam.location).to_track_quat("-Z", "Y").to_euler()
        p = out / f"fit_{body}__{piece}_{tag}.png"; sc.render.filepath = str(p); bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(cam); paths.append(p)
    return paths

def main():
    manifest_path = be.OUT / "models.json"; manifest = json.loads(manifest_path.read_text())
    report = {}
    for body in BODIES:
        b = load_body(body)
        bv = V(b); bvh = BVHTree.FromPolygons([tuple(x) for x in bv], [tuple(p.vertices) for p in b.data.polygons])
        L = landmarks(bv)
        print(body, {k: round(x, 3) for k, x in L.items() if k != "front"}, flush=True)
        report[body] = {"landmarks": {k: x for k, x in L.items() if k != "front"}}
        for piece in PIECES:
            clear_except_keep()
            o = import_piece(piece)
            r = fit_hair(o, L, bvh, piece)
            print(" ", piece, r, flush=True); report[body][piece] = r
            render(body, piece, SCRATCH)
            v = V(o); lo, hi = v.min(0), v.max(0)
            meta = {"kind": "character", "tris": len(o.data.polygons),
                    "aabb": [float(lo[0]), float(lo[2]), float(-hi[1]), float(hi[0]), float(hi[2]), float(-lo[1])]}
            name = f"{body}__{piece}"
            be.write_mesh(name, o, meta); be.write_textures(name, o)
            manifest[name] = meta; manifest_path.write_text(json.dumps(manifest, indent=1))
    (SCRATCH / "fit_report.json").write_text(json.dumps(report, indent=1))

main()
