"""Short Track Showdown: the trackside kit and the spectators, run with Blender as a module (pip install bpy):

    python3 scripts/blender/shorttrack/venue.py --out assets-src/models/shorttrack [--only kit]

`venue_kit.glb` has one root node per piece (`Prop_<name>`), standing on its origin with its front towards the track
(three's +z). `fans_kit.glb` has the spectators: `Fan_<pose>_<lod>` with one mesh per colour slot. The module
(modules-src/shorttrack/venue.js) finds slots by material name: `tint` takes the instance's colour, `glass` and `lamp`
take the module's own materials, everything else keeps its colour. Ambient occlusion is baked into vertex colours.
"""

import math
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

COLOURS = {
    "steel": ((0.42, 0.44, 0.47), 0.55, 0.5), "dark": ((0.035, 0.038, 0.043), 0.8, 0.0), "white": ((0.72, 0.72, 0.70), 0.75, 0.0),
    "wall": ((0.50, 0.51, 0.51), 0.9, 0.0), "roof": ((0.10, 0.12, 0.15), 0.8, 0.1), "tint": ((1, 1, 1), 0.72, 0.0), "rubber": ((0.02, 0.02, 0.021), 1.0, 0.0),
    "chrome": ((0.62, 0.64, 0.67), 0.35, 0.8), "yellow": ((0.75, 0.50, 0.03), 0.75, 0.0), "red": ((0.52, 0.03, 0.03), 0.7, 0.0), "alu": ((0.58, 0.60, 0.62), 0.6, 0.4),
    "glass": ((0.05, 0.08, 0.11), 0.1, 0.0), "lamp": ((1, 1, 1), 0.5, 0.0), "wood": ((0.23, 0.14, 0.075), 0.95, 0.0),
    "shirt": ((1, 1, 1), 0.95, 0.0), "skin": ((1, 1, 1), 0.95, 0.0), "legs": ((1, 1, 1), 0.95, 0.0), "cap": ((1, 1, 1), 0.95, 0.0),
}


class Shape:
    """Collects faces per material. x is right, y is back (the front faces -y), z is up, in metres."""

    def __init__(self):
        self.verts, self.faces, self.mats, self.smooth, self.uvs = [], [], [], [], []

    def add(self, verts, faces, mat, smooth=False, uv=None):
        base = len(self.verts)
        self.verts += [tuple(v) for v in verts]
        for f in faces:
            self.faces.append([base + i for i in f])
            self.mats.append(mat)
            self.smooth.append(smooth)
            self.uvs.append([uv[i] for i in f] if uv else [(0, 0)] * len(f))
        return self

    def box(self, centre, size, mat, turn=0.0, pitch=0.0, taper=1.0):
        x, y, z = (s / 2 for s in size)
        pts = np.array([(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x * taper, -y * taper, z), (x * taper, -y * taper, z), (x * taper, y * taper, z), (-x * taper, y * taper, z)])
        cp, sp, ct, st = math.cos(pitch), math.sin(pitch), math.cos(turn), math.sin(turn)
        pts = pts @ np.array([[1, 0, 0], [0, cp, sp], [0, -sp, cp]]) @ np.array([[ct, st, 0], [-st, ct, 0], [0, 0, 1]])
        return self.add(pts + np.array(centre), [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat)

    def rod(self, a, b, radius, mat, sides=6, end=None, caps=True):
        a, b = np.array(a, float), np.array(b, float)
        d = (b - a) / np.linalg.norm(b - a)
        side = np.cross(d, (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0))
        side /= np.linalg.norm(side)
        up = np.cross(d, side)
        ring = [(math.cos(2 * math.pi * i / sides), math.sin(2 * math.pi * i / sides)) for i in range(sides)]
        end = radius if end is None else end
        pts = [a + radius * (c * side + s * up) for c, s in ring] + [b + end * (c * side + s * up) for c, s in ring]
        self.add(pts, [(i, (i + 1) % sides, sides + (i + 1) % sides, sides + i) for i in range(sides)], mat, sides > 5)
        if caps:
            self.add(pts, [tuple(range(sides))[::-1], tuple(range(sides, 2 * sides))], mat)
        return self

    def wheel(self, x, y, radius, width, sides=18):
        s = 1 if x > 0 else -1
        self.rod((x - s * width, y, radius), (x, y, radius), radius, "rubber", sides)
        self.rod((x - s * 0.01, y, radius), (x + s * 0.012, y, radius), radius * 0.56, "chrome", sides)
        return self.rod((x, y, radius), (x + s * 0.05, y, radius), radius * 0.2, "chrome", 8, radius * 0.14)

    def object(self, name):
        data = bpy.data.meshes.new(name)
        data.from_pydata(self.verts, [], self.faces)
        slots = sorted(set(self.mats))
        for slot in slots:
            colour, rough, metal = COLOURS[slot]
            data.materials.append(common.material(slot, colour, rough, metal))
        data.polygons.foreach_set("material_index", [slots.index(m) for m in self.mats])
        data.polygons.foreach_set("use_smooth", self.smooth)
        layer = data.uv_layers.new(name="uv")
        layer.data.foreach_set("uv", [c for face in self.uvs for uv in face for c in uv])
        data.validate()
        obj = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(obj)
        common.select_only([obj], obj)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        return obj


def light_tower():
    s, top, bays = Shape(), 43.0, 11
    s.box((0, 0, 0.4), (3.4, 3.4, 0.8), "wall")
    half = lambda z: 1.15 - 0.72 * z / top
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    for cx, cy in corners:
        s.rod((cx * half(0), cy * half(0), 0.6), (cx * half(top), cy * half(top), top), 0.13, "steel", 6, 0.08)
    for b in range(bays):
        z0, z1 = 0.8 + (top - 0.8) * b / bays, 0.8 + (top - 0.8) * (b + 1) / bays
        for i in range(4):
            (ax, ay), (bx, by) = corners[i], corners[(i + 1) % 4]
            p, q = half(z0), half(z1)
            if b % 2 == i % 2:
                ax, ay, bx, by = bx, by, ax, ay
            s.rod((ax * p, ay * p, z0), (bx * q, by * q, z1), 0.045, "steel", 4, caps=False)
            s.rod((corners[i][0] * q, corners[i][1] * q, z1), (corners[(i + 1) % 4][0] * q, corners[(i + 1) % 4][1] * q, z1), 0.045, "steel", 4, caps=False)
    s.box((0, 0.1, top + 0.1), (9.6, 1.3, 0.12), "steel")
    for x in (-4.7, 4.7):
        s.rod((x, 0.7, top), (x, 0.7, top + 1.1), 0.03, "steel", 4)
    s.rod((-4.7, 0.7, top + 1.1), (4.7, 0.7, top + 1.1), 0.03, "steel", 4)
    for row in range(4):
        z = top + 1.0 + row * 1.12
        s.box((0, -0.05, z), (9.2, 0.14, 0.16), "steel")
        for col in range(7):
            x, tilt = (col - 3) * 1.28, math.radians(33)
            f = np.array([0, -math.cos(tilt), -math.sin(tilt)])
            back, face = np.array([x, -0.15, z]), np.array([x, -0.15, z]) + f * 0.42
            s.rod(back, face, 0.2, "steel", 10, 0.5, caps=False)
            u, v = np.array([1.0, 0, 0]), np.cross(f, [1.0, 0, 0])
            ring = [face - f * 0.03 + 0.47 * (math.cos(a) * u + math.sin(a) * v) for a in np.arange(10) * 2 * math.pi / 10]
            s.add(ring, [tuple(range(10))], "lamp", uv=[(0.5 + 0.5 * math.cos(a), 0.5 + 0.5 * math.sin(a)) for a in np.arange(10) * 2 * math.pi / 10])
    for x in (-4.5, -1.5, 1.5, 4.5):
        s.rod((x, 0.05, top), (x, 0.05, top + 4.7), 0.07, "steel", 5)
    return s


def hauler():
    s = Shape()
    s.box((0, 0.1, 2.75), (2.6, 14.6, 2.9), "tint")
    s.box((0, 0.1, 4.23), (2.5, 14.4, 0.06), "white")
    s.box((0, 0.1, 1.22), (2.62, 14.62, 0.16), "alu")
    s.box((0, 0.1, 4.16), (2.64, 14.64, 0.10), "alu")
    s.box((0, 1.6, 0.86), (2.5, 6.4, 0.56), "tint")
    for y in (-6.0, -2.6, 0.8, 4.2):
        s.box((0, y, 2.7), (2.63, 0.05, 2.8), "alu")
    for side in (-1, 1):
        s.box((side * 1.31, -0.6, 2.2), (0.04, 1.0, 2.0), "white")
        s.box((side * 1.315, 3.6, 3.0), (0.03, 5.2, 0.7), "white")
        s.box((side * 1.315, 3.6, 2.45), (0.03, 5.2, 0.12), "yellow")
        for y in (5.1, 6.3):
            s.wheel(side * 1.28, y, 0.5, 0.55)
        for y in (-9.4, -8.1):
            s.wheel(side * 1.22, y, 0.5, 0.5)
        s.wheel(side * 1.2, -12.2, 0.5, 0.34)
        s.rod((side * 0.92, -9.3, 1.2), (side * 0.92, -9.3, 4.05), 0.085, "chrome", 8)
        s.rod((side * 1.05, -10.7, 0.75), (side * 1.05, -9.8, 0.75), 0.3, "chrome", 12)
        s.box((side * 1.36, -11.1, 2.55), (0.12, 0.22, 0.5), "dark")
        s.box((side * 0.82, -13.42, 1.15), (0.42, 0.06, 0.26), "white")
    s.box((0, 7.42, 2.7), (2.3, 0.04, 2.5), "alu")
    for x in (-1.1, 1.1):
        s.box((x, 7.45, 1.0), (0.2, 0.04, 0.12), "red")
    s.box((0, -9.8, 0.78), (0.9, 7.4, 0.3), "dark")
    s.box((0, -9.95, 2.35), (2.36, 1.9, 2.6), "tint")
    s.box((0, -9.7, 3.85), (2.3, 1.6, 0.6), "tint", taper=0.86)
    s.box((0, -12.1, 1.55), (1.75, 2.6, 1.25), "tint", taper=0.93)
    s.box((0, -10.92, 2.95), (2.1, 0.08, 0.85), "glass", pitch=0.18)
    for side in (-1, 1):
        s.box((side * 1.19, -10.3, 2.9), (0.03, 0.75, 0.75), "glass")
    s.box((0, -13.42, 1.5), (1.15, 0.05, 1.0), "chrome")
    s.box((0, -13.5, 0.7), (2.3, 0.2, 0.42), "chrome")
    s.box((0, -12.2, 1.0), (2.3, 1.2, 0.2), "tint")
    return s


def suite():
    """One 6 m bay of the press box: raked glass front, mullions, overhanging roof, siding behind."""
    s, w = Shape(), 6.0
    s.box((0, 3.4, 4.3), (w, 0.2, 8.6), "wall")
    s.box((0, 0, 0.15), (w, 7, 0.3), "wall")
    s.box((0, 0, 4.4), (w, 7, 0.3), "wall")
    s.box((0, -0.5, 8.75), (w, 9.4, 0.32), "roof")
    s.box((0, -5.2, 8.7), (w, 0.12, 0.6), "tint")
    for z0 in (0.3, 4.55):
        s.box((0, -3.45, z0 + 0.5), (w, 0.16, 1.0), "tint")
        s.add([(-w / 2, -3.45, z0 + 1.0), (w / 2, -3.45, z0 + 1.0), (w / 2, -4.0, z0 + 3.75), (-w / 2, -4.0, z0 + 3.75)], [(0, 1, 2, 3)], "glass")
        for x in (-3, -1, 1, 3):
            s.rod((x, -3.48, z0 + 1.0), (x, -4.04, z0 + 3.78), 0.05, "alu", 4)
        s.box((0, -3.9, z0 + 3.92), (w, 0.35, 0.34), "alu")
    s.rod((-3, 2.6, -14), (-3, 2.6, 0), 0.22, "steel", 8)
    s.rod((-3, -2.4, -9), (-3, -2.4, 0), 0.2, "steel", 8)
    s.rod((-3, 2.6, -12), (-3, -2.4, -0.2), 0.09, "steel", 5)
    for x in (-2, 2):
        s.box((x, 1.5, 9.2), (1.5, 1.5, 0.75), "alu")
    return s


def garage():
    s = Shape()
    s.box((0, 0.1, 2.2), (5.33, 8.8, 4.4), "wall")
    s.add([(-2.75, -5.0, 4.3), (2.75, -5.0, 4.3), (2.75, 0, 5.5), (-2.75, 0, 5.5), (2.75, 5.0, 4.3), (-2.75, 5.0, 4.3)], [(0, 1, 2, 3), (3, 2, 4, 5)], "roof")
    s.add([(-2.75, -5.0, 4.18), (2.75, -5.0, 4.18), (2.75, 5.0, 4.18), (-2.75, 5.0, 4.18)], [(0, 3, 2, 1)], "white")
    for x in (-2.7, 2.7):
        s.add([(x, -4.9, 4.3), (x, 4.9, 4.3), (x, 0, 5.45)], [(0, 1, 2)], "wall")
    s.box((0, -4.34, 1.65), (4.2, 0.1, 3.3), "dark")
    for i in range(8):
        s.box((0, -4.41, 0.25 + i * 0.41), (4.0, 0.06, 0.36), "alu" if i > 2 else "white")
    s.box((0, -4.42, 3.75), (4.4, 0.08, 0.5), "tint")
    s.rod((2.2, -4.5, 3.4), (2.2, -4.9, 3.3), 0.05, "dark", 6, 0.14)
    return s


def flag_stand():
    s = Shape()
    for x in (-1.2, 1.2):
        s.rod((x, 0.9, -3.0), (x, 0.9, 7.6), 0.08, "steel", 8)
        s.rod((x, -0.9, 4.2), (x, -0.9, 7.6), 0.06, "steel", 8)
        s.rod((x, 0.9, 2.0), (x, -0.9, 4.2), 0.06, "steel", 6)
        for z in (4.8, 5.3):
            s.rod((x, 0.9, z), (x, -0.9, z), 0.03, "yellow", 6)
    for z in (4.8, 5.3):
        s.rod((-1.2, -0.9, z), (1.2, -0.9, z), 0.03, "yellow", 6)
    s.box((0, 0, 4.2), (2.6, 2.0, 0.1), "alu")
    s.box((0, -0.92, 4.5), (2.5, 0.03, 0.55), "tint")
    s.box((0, 0, 7.66), (3.0, 2.5, 0.12), "tint", pitch=0.1)
    for i in range(18):
        s.rod((-0.28, 1.1, -2.6 + i * 0.38), (0.28, 1.1, -2.6 + i * 0.38), 0.02, "steel", 4)
    for x in (-0.28, 0.28):
        s.rod((x, 1.1, -3), (x, 1.1, 4.4), 0.025, "steel", 4)
    return s


def fence_post():
    s = Shape()
    pts = [(0, 0, 0), (0, 0, 3.7), (0, -0.16, 4.15), (0, -0.5, 4.55), (0, -0.95, 4.8)]
    for a, b in zip(pts, pts[1:]):
        s.rod(a, b, 0.06, "steel", 6, caps=False)
    s.box((0, 0, 0.04), (0.3, 0.3, 0.08), "steel")
    return s


def pit_wagon():
    s = Shape()
    s.box((0, 0, 0.78), (2.2, 1.05, 1.0), "tint")
    s.box((0, 0, 1.31), (2.26, 1.1, 0.06), "alu")
    for i in range(4):
        s.box((-0.8 + i * 0.53, -0.54, 0.8), (0.48, 0.03, 0.8), "white" if i % 2 else "tint")
        s.box((-0.8 + i * 0.53, -0.57, 1.05), (0.3, 0.02, 0.03), "chrome")
    for x in (-0.9, 0.9):
        for y in (-0.42, 0.42):
            s.rod((x, y - 0.05, 0.15), (x, y + 0.05, 0.15), 0.15, "rubber", 10)
        s.rod((x, 0.4, 1.3), (x, 0.4, 2.9), 0.03, "chrome", 6)
    s.box((0, 0, 2.95), (2.7, 2.1, 0.06), "tint", pitch=-0.12)
    s.box((0.35, 0.35, 1.75), (0.8, 0.05, 0.5), "dark")
    for k, (x, y) in enumerate([(1.75, 0), (2.4, 0.1), (1.75, 0.75)]):
        for j in range(3 if k < 2 else 2):
            s.rod((x, y, j * 0.28), (x, y, j * 0.28 + 0.26), 0.33, "rubber", 14)
            s.rod((x, y, j * 0.28 + 0.1), (x, y, j * 0.28 + 0.265), 0.19, "tint", 10)
    s.rod((-1.6, 0, 0), (-1.6, 0, 0.9), 0.28, "red", 12)
    s.rod((-1.6, 0, 0.9), (-1.6, 0, 1.05), 0.28, "red", 12, 0.05)
    return s


def ball(centre, radius, seg=12, rings=8):
    pts, faces = [], []
    for r in range(rings + 1):
        th = math.pi * r / rings
        for c in range(seg):
            ph = 2 * math.pi * c / seg
            pts.append((centre[0] + radius[0] * math.sin(th) * math.cos(ph), centre[1] + radius[1] * math.sin(th) * math.sin(ph), centre[2] + radius[2] * math.cos(th)))
    for r in range(rings):
        for c in range(seg):
            a, b = r * seg + c, r * seg + (c + 1) % seg
            faces.append((a, a + seg, b + seg, b))
    return pts, faces


def organic(name, slot, limbs, balls, budget, voxel):
    """Limbs and balls melted into one smooth skin, then reduced to the budget."""
    s = Shape()
    for a, b, ra, rb in limbs:
        s.rod(a, b, ra, slot, 12, rb)
        s.add(*ball(a, (ra,) * 3), slot)
        s.add(*ball(b, (rb,) * 3), slot)
    for centre, radius in balls:
        s.add(*ball(centre, radius), slot)
    obj = s.object(name)
    remesh = obj.modifiers.new("melt", "REMESH")
    remesh.mode, remesh.voxel_size = "VOXEL", voxel
    soften = obj.modifiers.new("soften", "SMOOTH")
    soften.factor, soften.iterations = 0.5, 4
    common.select_only([obj], obj)
    bpy.ops.object.modifier_apply(modifier="melt")
    bpy.ops.object.modifier_apply(modifier="soften")
    common.decimate(obj, budget)
    for uv in list(obj.data.uv_layers):
        obj.data.uv_layers.remove(uv)
    obj.data.materials.clear()
    obj.data.materials.append(common.material(slot, *COLOURS[slot]))
    obj.data.shade_smooth()
    return obj


def fan(pose, lod):
    """Seated 0.43 m up on the bench (standing for `stand`); the front is -y."""
    stand = pose == "stand"
    hip = 0.92 if stand else 0.52
    lean = {"sit": 0.02, "lean": 0.17, "cheer": 0.0, "stand": 0.0}[pose]
    shoulder, neck = (0, -lean, hip + 0.47), (0, -lean * 1.1, hip + 0.55)
    head = (0, -lean * 1.25 - 0.02, hip + 0.72)
    arms = []
    for side in (-1, 1):
        sh = (side * 0.185, -lean, hip + 0.43)
        if pose == "sit":
            arms.append((sh, (side * 0.25, -0.10 - lean, hip + 0.17), (side * 0.13, -0.33, hip + 0.10)))
        elif pose == "lean":
            arms.append((sh, (side * 0.23, -0.32, hip + 0.16), (side * 0.05, -0.42, hip + 0.33)))
        elif pose == "cheer" and side > 0:
            arms.append((sh, (0.25, -0.12, hip + 0.18), (0.12, -0.32, hip + 0.14)))
        else:
            arms.append((sh, (side * 0.31, -0.06, hip + 0.66), (side * 0.27, -0.12, hip + 0.93)))
    fine = lod == 0
    voxel = 0.016 if fine else 0.024
    mid = lambda a, b, t: tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
    shirt = organic(f"shirt_{pose}{lod}", "shirt", [((0, 0.01, hip + 0.02), (0, -lean * 0.5, hip + 0.25), 0.145, 0.15), ((-0.12, -lean, hip + 0.40), (0.12, -lean, hip + 0.40), 0.10, 0.10)] + [(a, mid(a, b, 0.8), 0.072, 0.062) for a, b, _ in arms],
                    [((0, -lean * 0.6, hip + 0.28), (0.175, 0.118, 0.21))], 220 if fine else 44, voxel)
    skin = organic(f"skin_{pose}{lod}", "skin", [(shoulder, neck, 0.055, 0.055)] + [(mid(a, b, 0.75), b, 0.045, 0.043) for a, b, _ in arms] + [(b, c, 0.042, 0.03) for _, b, c in arms],
                   [(head, (0.078, 0.098, 0.118)), ((head[0], head[1] - 0.098, head[2] - 0.012), (0.016, 0.024, 0.026)), ((head[0], head[1] - 0.03, head[2] - 0.075), (0.052, 0.065, 0.05))] + [(c, (0.035, 0.045, 0.045)) for _, _, c in arms], 300 if fine else 60, 0.012 if fine else 0.02)
    legs = []
    for side in (-1, 1):
        if stand:
            legs += [((side * 0.09, 0, hip), (side * 0.11, -0.02, 0.5), 0.09, 0.065), ((side * 0.11, -0.02, 0.5), (side * 0.12, 0.02, 0.08), 0.06, 0.045), ((side * 0.12, 0.03, 0.05), (side * 0.13, -0.15, 0.04), 0.045, 0.04)]
        else:
            legs += [((side * 0.09, 0, hip), (side * 0.13, -0.42, hip + 0.01), 0.09, 0.07), ((side * 0.13, -0.42, hip), (side * 0.13, -0.38, 0.09), 0.064, 0.046), ((side * 0.13, -0.36, 0.05), (side * 0.14, -0.54, 0.04), 0.045, 0.04)]
    pants = organic(f"legs_{pose}{lod}", "legs", legs, [], 170 if fine else 40, voxel)
    top = (head[0], head[1] + 0.008, head[2] + 0.028)
    cap = organic(f"cap_{pose}{lod}", "cap", [], [(top, (0.09, 0.108, 0.104)), ((head[0], head[1] - 0.115, head[2] + 0.055), (0.066, 0.075, 0.013))], 90 if fine else 22, 0.012)
    root = bpy.data.objects.new(f"Fan_{pose}_{lod}", None)
    bpy.context.scene.collection.objects.link(root)
    for obj in (shirt, skin, pants, cap):
        obj.parent = root
    return [shirt, skin, pants, cap]


def main():
    options = common.args(__doc__, {"out": "assets-src/models/shorttrack", "only": "kit,fans"})
    for part in options.only.split(","):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        if part == "kit":
            pieces = {"Prop_tower": light_tower, "Prop_hauler": hauler, "Prop_suite": suite, "Prop_garage": garage, "Prop_flagstand": flag_stand, "Prop_post": fence_post, "Prop_wagon": pit_wagon}
            objects = [make().object(name) for name, make in pieces.items()]
            for obj in objects:
                others = [o for o in objects if o is not obj]
                for o in others:
                    o.hide_render = True
                obj.hide_render = False
                common.try_bake([obj], distance=0.9, floor=0.4)
                print(obj.name, common.triangle_count(obj))
            common.export(os.path.join(options.out, "venue_kit.glb"))
        else:
            for pose in ("sit", "lean", "cheer", "stand"):
                for lod in (0, 1):
                    objects = fan(pose, lod)
                    for o in bpy.data.objects:
                        o.hide_render = o not in objects
                    common.try_bake(objects, distance=0.35, floor=0.35)
                    print(pose, lod, [common.triangle_count(o) for o in objects])
            common.export(os.path.join(options.out, "fans_kit.glb"))


main()
