"""Short Track Showdown: the woods around Dells Raceway Park (white/red pines and red/bur oaks) as one glTF.

    blender -b --python scripts/blender/shorttrack/dells_woods.py -- <out.glb> [--preview <folder>]

for example

    blender -b --factory-startup --python scripts/blender/shorttrack/dells_woods.py -- assets-src/models/shorttrack/dells_woods.glb --preview .stcache/woods

Everything is generated here from one seed (`SEED`): no add-ons, no downloaded assets.

Textures (embedded in the GLB as PNG):
  * `foliage_pine.png`, `foliage_oak.png`: 1024 px RGBA sheets of four twig clusters each, rendered with Cycles from
    real needle and leaf geometry (orthographic camera, transparent film, flat light with a little ambient occlusion),
    then the colour is bled into the transparent area so mipmaps keep green edges.
  * `bark_pine.png`, `bark_oak.png`: 256 px tiling bark, drawn with numpy (plates and furrows from wrapped cell noise).
  * `foliage_far.png`: 1024 px RGBA sheet with a side view of each finished tree for the distant stand-ins.

Root nodes (y up, metres, base at the origin, identity transforms):
  * `Pine_A`, `Pine_B`, `Pine_C`, `Oak_A`, `Oak_B`, `Oak_C`: one mesh each, at most `BUDGET` triangles, two materials in
    this order: bark (`Bark_Pine` / `Bark_Oak`, opaque) and foliage (`Foliage_Pine` / `Foliage_Oak`, alpha MASK 0.5,
    double sided). Foliage is textured cards along the limbs with custom normals that point out of the crown and up.
  * `Far_Pine_A` ... `Far_Oak_C`: two crossed upright quads the size of that tree, material `Foliage_Far`.

`--preview <folder>` also writes the textures and the check renders (each tree from 30 m, the crowns from above, a
40-tree stand from 40 m, the far stand-ins beside the full trees) into that folder. They are drawn with Eevee the way
a game renderer draws the GLB: alpha clipped, double sided, lit by the stored normals from either side, no specular,
no shadows on the trees. Add `--reuse` to keep the foliage sheets already in that folder while shaping trees.

The script ends by reading the GLB back and printing node names, triangle counts, materials, alpha modes, texture
sizes and the file size; it exits with 1 if any of that breaks the layout above.
"""

import argparse
import json
import math
import os
import random
import shutil
import struct
import sys
import tempfile
import time
import zlib

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

SEED = 53965
BUDGET = 1300
SHEET = 1024
CELL_MARGIN = 10
BARK = 256
UP = Vector((0.0, 0.0, 1.0))


def lin(rgb):
    return tuple((c / 255 / 12.92) if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb)


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def scaled(c, k):
    return tuple(x * k for x in c)


def turn(v, angle):
    c, s = math.cos(angle), math.sin(angle)
    return Vector((v.x * c - v.y * s, v.x * s + v.y * c, v.z))


def node_tree(mat):
    if not mat.node_tree:
        mat.use_nodes = True
    return mat.node_tree


# ---------------------------------------------------------------------------------------------------------------------
# PNG in and out


def write_png(path, pixels):
    """Writes rows-bottom-first float pixels (h, w, 3 or 4), already sRGB encoded, as an 8-bit PNG."""
    data = np.clip(np.rint(pixels[::-1] * 255.0), 0, 255).astype(np.uint8)
    h, w, ch = data.shape
    rows = data.reshape(h, w * ch).astype(np.int16)
    left = np.zeros_like(rows)
    left[:, ch:] = rows[:, :-ch]
    above = np.zeros_like(rows)
    above[1:] = rows[:-1]
    corner = np.zeros_like(rows)
    corner[1:, ch:] = rows[:-1, :-ch]
    estimate = left + above - corner
    da, db, dc = np.abs(estimate - left), np.abs(estimate - above), np.abs(estimate - corner)
    paeth = np.where((da <= db) & (da <= dc), left, np.where(db <= dc, above, corner))
    options = [rows, rows - left, rows - above, rows - (left + above) // 2, rows - paeth]
    filtered = np.stack([(o & 255).astype(np.uint8) for o in options])
    cost = np.abs(filtered.astype(np.int8).astype(np.int32)).sum(axis=2)
    best = cost.argmin(axis=0)
    packed = np.empty((h, w * ch + 1), np.uint8)
    packed[:, 0] = best
    packed[:, 1:] = filtered[best, np.arange(h)]

    def chunk(tag, body):
        return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", w, h, 8, 6 if ch == 4 else 2, 0, 0, 0)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(packed.tobytes(), 9)) + chunk(b"IEND", b""))


def read_pixels(path):
    image = bpy.data.images.load(path)
    w, h = image.size
    flat = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(flat)
    bpy.data.images.remove(image)
    return flat.reshape(h, w, 4)


def bleed(pixels, solid=0.25, passes=64):
    """Spreads the colour of covered pixels into the transparent area (no dark fringes in mipmaps)."""
    rgb = pixels[..., :3].copy()
    known = pixels[..., 3] > solid
    fallback = rgb[known].mean(axis=0) if known.any() else np.zeros(3, np.float32)
    rgb[~known] = 0.0
    for _ in range(passes):
        if known.all():
            break
        total = np.zeros_like(rgb)
        count = np.zeros(known.shape, np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx or dy:
                    total += np.roll(rgb, (dy, dx), axis=(0, 1))
                    count += np.roll(known, (dy, dx), axis=(0, 1))
        fresh = ~known & (count > 0)
        rgb[fresh] = total[fresh] / count[fresh][:, None]
        known |= fresh
    rgb[~known] = fallback
    out = pixels.copy()
    out[..., :3] = rgb
    return out


def firm_alpha(pixels, low, high):
    out = pixels.copy()
    out[..., 3] = np.clip((pixels[..., 3] - low) / (high - low), 0.0, 1.0)
    return out


def cutout_view(pixels, back=(0.62, 0.72, 0.86)):
    """The sheet as an alpha-tested renderer shows it, over a sky colour: for looking at, not for the GLB."""
    keep = (pixels[..., 3:4] >= 0.5).astype(np.float32)
    return pixels[..., :3] * keep + np.array(back, np.float32) * (1 - keep)


# ---------------------------------------------------------------------------------------------------------------------
# Twig clusters built from needle and leaf geometry, for the foliage sheets


class Soup:
    """Vertex-coloured quads for one twig cluster, in metres, growing from its pivot at the origin."""

    def __init__(self):
        self.verts = []
        self.faces = []
        self.colors = []

    def quad(self, points, colors):
        n = len(self.verts)
        self.verts.extend((p.x, p.y, p.z) for p in points)
        self.colors.extend(colors)
        self.faces.append((n, n + 1, n + 2, n + 3))

    def ribbon(self, points, w0, w1, color):
        """A twig: a strip along the points, facing the camera."""
        last = len(points) - 1
        rail = []
        for i, p in enumerate(points):
            d = points[min(i + 1, last)] - points[max(i - 1, 0)]
            d.z = 0.0
            d.normalize()
            half = Vector((-d.y, d.x, 0.0)) * ((w0 + (w1 - w0) * i / last) / 2)
            rail.append((p - half, p + half))
        for a, b in zip(rail, rail[1:]):
            self.quad((a[0], a[1], b[1], b[0]), (color,) * 4)

    def bounds(self):
        xs = [v[0] for v in self.verts]
        ys = [v[1] for v in self.verts]
        return min(xs), min(ys), max(xs), max(ys)


def wander(rng, start, direction, length, steps, wobble, pull=None, pull_gain=0.0):
    """A polyline that drifts a little and can lean toward `pull`."""
    points = [start.copy()]
    d = direction.normalized()
    for _ in range(steps):
        d = turn(d, rng.uniform(-wobble, wobble))
        if pull is not None:
            d = (d + pull * pull_gain).normalized()
        points.append(points[-1] + d * (length / steps))
    return points


def along(points, s):
    """Point and unit tangent at fraction s of a polyline of equal steps."""
    x = min(max(s, 0.0), 1.0) * (len(points) - 1)
    i = min(int(x), len(points) - 2)
    tangent = (points[i + 1] - points[i]).normalized()
    return points[i].lerp(points[i + 1], x - i), tangent


PINE_DARK, PINE_MID, PINE_LIGHT, PINE_NEW = lin((15, 33, 24)), lin((30, 58, 39)), lin((54, 86, 54)), lin((78, 104, 58))
PINE_TWIG = lin((72, 56, 46))
OAK_DARK, OAK_MID, OAK_LIGHT, OAK_SUN = lin((36, 60, 30)), lin((56, 84, 40)), lin((78, 106, 50)), lin((102, 126, 62))
OAK_TWIG = lin((66, 58, 50))


def needles(soup, rng, a, b, length, per_metre, width):
    """A brush of needles around the shoot a-b, swept toward its tip."""
    axis = b - a
    span = axis.length
    axis.normalize()
    side = Vector((-axis.y, axis.x, 0.0)).normalized()
    shade = rng.uniform(0.66, 1.18) * (1.0 + 1.5 * min(max((a.z + b.z) / 2, -0.12), 0.12))
    warm = rng.random()
    base_color = scaled(mix(PINE_DARK, PINE_MID, 0.35 + 0.3 * warm), shade)
    tip_color = scaled(mix(mix(PINE_MID, PINE_LIGHT, 0.55 + 0.45 * warm), PINE_NEW, 0.25 * rng.random()), shade)
    count = max(6, int(span * per_metre))
    for i in range(count):
        s = (i + rng.random()) / count
        root = a.lerp(b, s)
        roll = rng.uniform(0.0, 2 * math.pi)
        spread = math.radians(rng.uniform(30.0, 62.0)) * (1.0 - 0.45 * s * s)
        d = axis * math.cos(spread) + (side * math.cos(roll) + UP * math.sin(roll)) * math.sin(spread)
        d.z *= 0.6
        tip = root + d * (length * rng.uniform(0.7, 1.12) * (0.8 + 0.3 * s))
        flat = Vector((d.x, d.y, 0.0))
        if flat.length < 1e-4:
            flat = side.copy()
        flat.normalize()
        half = Vector((-flat.y, flat.x, 0.0)) * (width / 2)
        k = rng.uniform(0.86, 1.14) * (0.8 + 0.32 * s)
        soup.quad((root - half, root + half, tip + half * 0.4, tip - half * 0.4), (scaled(base_color, k), scaled(base_color, k), scaled(tip_color, k), scaled(tip_color, k)))


def pine_cluster(rng, kind):
    """`fan`: a bough from above. `side`: a bough from the side, plumes on +x. `tuft`: a head of long-needled shoots."""
    soup = Soup()
    long_needles = kind == "tuft"
    needle = dict(length=0.155 if long_needles else 0.125, per_metre=580 if long_needles else 540, width=0.0095 if long_needles else 0.009)

    def shoot(start, direction, length, depth):
        pts = wander(rng, start, direction, length, 3, 0.12)
        soup.ribbon(pts, 0.007, 0.004, PINE_TWIG)
        needles(soup, rng, pts[0].lerp(pts[1], 0.3), pts[-1], **needle)
        if depth and length > 0.2:
            s = rng.uniform(0.25, 0.6)
            p, t = along(pts, s)
            shoot(p, turn(t, rng.choice((-1, 1)) * math.radians(rng.uniform(30, 50))), length * rng.uniform(0.55, 0.8), depth - 1)

    def branchlet(start, direction, length, pull, gain):
        pts = wander(rng, start, direction, length, 5, 0.1, pull, gain)
        level = rng.uniform(-0.09, 0.09)
        for i, p in enumerate(pts):
            p.z += level * i / 5 + rng.uniform(-0.02, 0.02)
        soup.ribbon(pts, 0.011 + 0.008 * length, 0.005, PINE_TWIG)
        side = rng.choice((-1, 1))
        s = rng.uniform(0.22, 0.34)
        while s < 0.97:
            p, t = along(pts, s)
            p = p + Vector((0.0, 0.0, rng.uniform(-0.04, 0.04)))
            reach = rng.uniform(0.16, 0.3) * (1.15 - 0.4 * s)
            shoot(p, turn(t, side * math.radians(rng.uniform(32, 55))), reach, 1 if reach > 0.22 else 0)
            side = -side
            s += rng.uniform(0.075, 0.125) / max(length, 0.3)
        tip_from = max(0.0, 1.0 - 0.34 / max(length, 0.34))
        p, _ = along(pts, tip_from)
        needles(soup, rng, p, pts[-1], **needle)

    origin = Vector((0.0, 0.0, 0.0))
    forward = Vector((0.0, 1.0, 0.0))
    if kind == "fan":
        stem = wander(rng, origin, forward, 2.25, 7, 0.07)
        soup.ribbon(stem, 0.036, 0.012, PINE_TWIG)
        side = rng.choice((-1, 1))
        s = 0.1
        while s < 0.93:
            p, t = along(stem, s)
            reach = (0.34 + 0.72 * math.sin(math.pi * (0.16 + 0.8 * s))) * rng.uniform(0.7, 1.1)
            branchlet(p, turn(t, side * math.radians(64 - 30 * s + rng.uniform(-8, 8))), reach, forward, 0.1)
            side = -side
            s += rng.uniform(0.04, 0.065)
        branchlet(stem[-2], (stem[-1] - stem[-2]), 0.5, forward, 0.0)
    elif kind == "side":
        stem = wander(rng, origin, forward, 2.6, 7, 0.05)
        soup.ribbon(stem, 0.05, 0.014, PINE_TWIG)
        lift = Vector((1.0, 0.0, 0.0))
        s = 0.08
        while s < 0.95:
            p, t = along(stem, s)
            reach = rng.uniform(0.45, 0.95) * (0.62 + 0.38 * math.sin(math.pi * min(1.0, s * 1.15)))
            branchlet(p, turn(t, -math.radians(rng.uniform(38, 60))), reach, lift, 0.16)
            if rng.random() < 0.3:
                branchlet(p, turn(t, math.radians(rng.uniform(50, 75))), rng.uniform(0.22, 0.4), forward, 0.05)
            s += rng.uniform(0.05, 0.085)
        branchlet(stem[-2], (stem[-1] - stem[-2]), 0.45, lift, 0.1)
    else:
        stem = wander(rng, origin, forward, 0.5, 3, 0.08)
        soup.ribbon(stem, 0.04, 0.02, PINE_TWIG)
        arms = 8
        for i in range(arms):
            angle = math.radians(-82 + 164 * (i + rng.uniform(0.2, 0.8)) / arms)
            p, _ = along(stem, rng.uniform(0.45, 1.0))
            reach = rng.uniform(0.55, 0.98) * (1.0 - 0.25 * abs(angle) / 1.4)
            pts = wander(rng, p, turn(forward, angle), reach, 4, 0.08, forward, 0.22)
            soup.ribbon(pts, 0.016, 0.007, PINE_TWIG)
            q, t = along(pts, 0.62)
            needles(soup, rng, q, pts[-1] + t * 0.05, **needle)
            for _ in range(rng.randint(2, 3)):
                q, t = along(pts, rng.uniform(0.35, 0.9))
                q = q + Vector((0.0, 0.0, rng.uniform(-0.05, 0.05)))
                shoot(q, turn(t, rng.choice((-1, 1)) * math.radians(rng.uniform(28, 55))), rng.uniform(0.24, 0.4), 0)
    return soup


def oak_leaf(soup, rng, base, direction, normal, length, color):
    """A lobed leaf as a ribbon about its midrib: rounded lobes, widest past the middle."""
    side = normal.cross(direction).normalized()
    steps = 16
    lobes = rng.uniform(3.2, 4.0)
    phase_left, phase_right = rng.uniform(0.0, 0.5), rng.uniform(0.0, 0.5)
    cup = rng.uniform(-0.12, 0.28)
    curl = rng.uniform(-0.05, 0.1) * length
    stalk = 0.1 * length
    rib = scaled(mix(color, OAK_SUN, 0.35), 1.08)
    rows = []
    for i in range(steps + 1):
        t = i / steps
        envelope = math.sin(math.pi * t ** 0.78) ** 0.85
        wl = 0.29 * length * envelope * (0.45 + 0.55 * abs(math.sin(math.pi * (t * lobes + phase_left))) ** 0.7)
        wr = 0.29 * length * envelope * (0.45 + 0.55 * abs(math.sin(math.pi * (t * lobes + phase_right))) ** 0.7)
        mid = base + direction * (stalk + t * length) + normal * (curl * math.sin(math.pi * t))
        rows.append((mid - side * wl + normal * (cup * wl), mid, mid + side * wr + normal * (cup * wr)))
    for a, b in zip(rows, rows[1:]):
        soup.quad((a[0], a[1], b[1], b[0]), (color, rib, rib, color))
        soup.quad((a[1], a[2], b[2], b[1]), (rib, color, color, rib))
    soup.ribbon([base, base + direction * stalk * 1.2], 0.006, 0.005, OAK_TWIG)


def oak_cluster(rng, kind):
    """`round`, `open`: clumps seen end on, pivot in the middle. `branch`, `spray`: leafy branches growing from the pivot."""
    soup = Soup()
    phases = [rng.uniform(0.0, 2 * math.pi) for _ in range(6)]
    holes = [(rng.uniform(-0.8, 0.8), rng.uniform(-0.8, 0.8) + (0.0 if kind in ("round", "open") else 1.2), rng.uniform(0.14, 0.3)) for _ in range({"round": 5, "open": 10, "branch": 6, "spray": 7}[kind])]

    def lump(angle):
        return 0.8 + 0.1 * math.sin(3 * angle + phases[0]) + 0.07 * math.sin(5 * angle + phases[1]) + 0.05 * math.sin(8 * angle + phases[2])

    def inside(x, y):
        if any((x - hx) ** 2 + (y - hy) ** 2 < hr * hr for hx, hy, hr in holes):
            return False
        if kind in ("round", "open"):
            return math.hypot(x, y) < 1.3 * lump(math.atan2(y, x))
        tall, wide = (2.5, 0.95) if kind == "branch" else (2.4, 0.7)
        if not 0.12 < y < tall:
            return False
        t = y / tall
        edge = wide * math.sin(math.pi * t ** 0.62) ** 0.7 * (0.85 + 0.15 * math.sin(9 * t + phases[3])) + 0.05
        lean = 0.12 * math.sin(2.2 * t + phases[4])
        return abs(x - lean) < edge

    spacing = {"round": 0.15, "open": 0.19, "branch": 0.16, "spray": 0.2}[kind]
    points = []
    for _ in range(14000):
        x, y = rng.uniform(-1.4, 1.4), rng.uniform(-1.4, 2.6)
        if inside(x, y) and all((x - px) ** 2 + (y - py) ** 2 >= spacing * spacing for px, py in points):
            points.append((x, y))
    points.sort(key=lambda p: math.hypot(p[0], p[1]))
    placed = [(0.0, 0.0)]
    reach = max(math.hypot(x, y) for x, y in points)
    for x, y in points:
        own = math.hypot(x, y)
        nearer = [q for q in placed if math.hypot(q[0], q[1]) < own - 0.04] or [(0.0, 0.0)]
        px, py = min(nearer, key=lambda q: math.hypot(q[0] - x, q[1] - y) * (1.6 - 0.6 * ((x - q[0]) * x + (y - q[1]) * y) / (math.hypot(x - q[0], y - q[1]) * own + 1e-6)))
        placed.append((x, y))
        depth = rng.uniform(-0.09, 0.09)
        start = Vector((px, py, -0.06))
        end = Vector((x, y, depth - 0.03))
        middle = start.lerp(end, 0.5) + Vector((rng.uniform(-0.04, 0.04), rng.uniform(-0.04, 0.04), 0.0))
        thick = 0.006 + 0.026 * (1.0 - own / reach) ** 1.5
        soup.ribbon([start, middle, end], thick + 0.006, thick, OAK_TWIG)
        grow = (end - start)
        grow.z = 0.0
        grow = grow.normalized() if grow.length > 1e-4 else Vector((0.0, 1.0, 0.0))
        tone = rng.random()
        for _ in range(rng.randint(5, 9)):
            heading = turn(grow, math.radians(rng.triangular(-150, 150, 0)))
            pitch = math.radians(rng.uniform(-22, 30))
            direction = (heading * math.cos(pitch) + UP * math.sin(pitch)).normalized()
            roll = math.radians(rng.uniform(-38, 38))
            flat_side = Vector((-heading.y, heading.x, 0.0))
            normal = (UP * math.cos(pitch) - heading * math.sin(pitch)) * math.cos(roll) + flat_side * math.sin(roll)
            r = 0.6 * tone + 0.4 * rng.random()
            color = mix(OAK_DARK, OAK_MID, r / 0.7) if r < 0.7 else mix(OAK_MID, OAK_LIGHT, (r - 0.7) / 0.3)
            color = scaled(color, rng.uniform(0.86, 1.1) * (0.84 + 0.3 * tone))
            root = Vector((x, y, depth)) + Vector((rng.uniform(-0.03, 0.03), rng.uniform(-0.03, 0.03), rng.uniform(-0.03, 0.03)))
            oak_leaf(soup, rng, root, direction, normal.normalized(), rng.uniform(0.12, 0.175), color)
    return soup


class Cell:
    """Where one cluster sits in a sheet (uv rectangle), how big it is in metres and where its pivot is."""

    def __init__(self, u0, v0, u1, v1, width, height, pivot_u, pivot_v):
        self.u0, self.v0, self.u1, self.v1 = u0, v0, u1, v1
        self.width, self.height = width, height
        self.pivot_u, self.pivot_v = pivot_u, pivot_v


def render_scene(name, size_x, size_y, samples):
    scene = bpy.data.scenes.new(name)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.seed = SEED % 9973
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = size_x, size_y
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    return scene


def render_to(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=scene.name)


def discard(scene):
    for obj in list(scene.collection.all_objects):
        data = obj.data
        bpy.data.objects.remove(obj)
        if data and data.users == 0:
            (bpy.data.meshes if isinstance(data, bpy.types.Mesh) else bpy.data.cameras if isinstance(data, bpy.types.Camera) else bpy.data.lights).remove(data)
    world = scene.world
    bpy.data.scenes.remove(scene)
    if world and world.users == 0:
        bpy.data.worlds.remove(world)


def flat_material(distance, floor):
    """Vertex colour as emission, darkened where neighbours are close and a little where the surface turns away."""
    mat = bpy.data.materials.new("woods_flat")
    tree = node_tree(mat)
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    emit = tree.nodes.new("ShaderNodeEmission")
    color = tree.nodes.new("ShaderNodeAttribute")
    color.attribute_name = "tint"
    occlusion = tree.nodes.new("ShaderNodeAmbientOcclusion")
    occlusion.samples = 8
    occlusion.inputs["Distance"].default_value = distance
    geometry = tree.nodes.new("ShaderNodeNewGeometry")
    facing = tree.nodes.new("ShaderNodeVectorMath")
    facing.operation = "DOT_PRODUCT"
    facing.inputs[1].default_value = (0.0, 0.0, 1.0)
    tree.links.new(geometry.outputs["Normal"], facing.inputs[0])
    turned = tree.nodes.new("ShaderNodeMapRange")
    turned.inputs["From Min"].default_value, turned.inputs["From Max"].default_value = 0.35, 1.0
    turned.inputs["To Min"].default_value, turned.inputs["To Max"].default_value = 0.8, 1.0
    tree.links.new(facing.outputs["Value"], turned.inputs["Value"])
    covered = tree.nodes.new("ShaderNodeMapRange")
    covered.inputs["To Min"].default_value, covered.inputs["To Max"].default_value = floor, 1.0
    tree.links.new(occlusion.outputs["AO"], covered.inputs["Value"])
    shade = tree.nodes.new("ShaderNodeMath")
    shade.operation = "MULTIPLY"
    tree.links.new(turned.outputs["Result"], shade.inputs[0])
    tree.links.new(covered.outputs["Result"], shade.inputs[1])
    tinted = tree.nodes.new("ShaderNodeVectorMath")
    tinted.operation = "SCALE"
    tree.links.new(color.outputs["Color"], tinted.inputs[0])
    tree.links.new(shade.outputs["Value"], tinted.inputs["Scale"])
    tree.links.new(tinted.outputs["Vector"], emit.inputs["Color"])
    tree.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return mat


def foliage_sheet(name, clusters, path, low, high, distance, floor):
    """Fits four clusters into the quarters of one square sheet, renders it from above and returns their cells."""
    scene = render_scene(name, SHEET, SHEET, 48)
    scene.render.film_transparent = True
    inset = CELL_MARGIN / (SHEET / 2)
    verts, faces, colors, cells = [], [], [], []
    for index, soup in enumerate(clusters):
        x0, y0, x1, y1 = soup.bounds()
        ox, oy = index % 2, index // 2
        sx, sy = (1 - 2 * inset) / (x1 - x0), (1 - 2 * inset) / (y1 - y0)
        sz = (sx + sy) / 2
        base = len(verts)
        verts.extend((ox + inset + (x - x0) * sx, oy + inset + (y - y0) * sy, z * sz) for x, y, z in soup.verts)
        faces.extend(tuple(base + i for i in face) for face in soup.faces)
        colors.extend(soup.colors)
        cells.append(Cell((ox + inset) / 2, (oy + inset) / 2, (ox + 1 - inset) / 2, (oy + 1 - inset) / 2, x1 - x0, y1 - y0, -x0 / (x1 - x0), -y0 / (y1 - y0)))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    tint = mesh.color_attributes.new("tint", "FLOAT_COLOR", "POINT")
    tint.data.foreach_set("color", np.array([(*c, 1.0) for c in colors], np.float32).ravel())
    mat = flat_material(distance, floor)
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    camera = bpy.data.objects.new(name + "_cam", bpy.data.cameras.new(name + "_cam"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 2.0
    camera.location = (1.0, 1.0, 5.0)
    scene.collection.objects.link(camera)
    scene.camera = camera
    raw = path[:-4] + "_raw.png"
    render_to(scene, raw)
    pixels = read_pixels(raw)
    os.remove(raw)
    discard(scene)
    bpy.data.materials.remove(mat)
    pixels = firm_alpha(bleed(pixels), low, high)
    write_png(path, pixels)
    return cells, pixels


# ---------------------------------------------------------------------------------------------------------------------
# Bark, drawn with numpy so it tiles


def wrapped_noise(rng, size, fx, fy):
    lattice = rng.random((fy, fx)).astype(np.float32)
    x = np.arange(size, dtype=np.float32) / size * fx
    y = np.arange(size, dtype=np.float32) / size * fy
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    tx, ty = x - x0, y - y0
    tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
    a = lattice[np.ix_(y0 % fy, x0 % fx)]
    b = lattice[np.ix_(y0 % fy, (x0 + 1) % fx)]
    c = lattice[np.ix_((y0 + 1) % fy, x0 % fx)]
    d = lattice[np.ix_((y0 + 1) % fy, (x0 + 1) % fx)]
    return (a * (1 - tx) + b * tx) * (1 - ty)[:, None] + (c * (1 - tx) + d * tx) * ty[:, None]


def wrapped_fbm(rng, size, fx, fy, octaves):
    total = np.zeros((size, size), np.float32)
    weight = 0.0
    for o in range(octaves):
        total += wrapped_noise(rng, size, fx * 2 ** o, fy * 2 ** o) * 0.5 ** o
        weight += 0.5 ** o
    return total / weight


def wrapped_cells(rng, size, nx, ny, warp_x, warp_y):
    """Distance to the nearest and second nearest of a jittered, wrapped grid of points, and a random value per cell."""
    points = rng.random((ny, nx, 2)).astype(np.float32) * 0.9 + 0.05
    values = rng.random((ny, nx)).astype(np.float32)
    gx = (np.arange(size, dtype=np.float32) + 0.5)[None, :] / size * nx + warp_x
    gy = (np.arange(size, dtype=np.float32) + 0.5)[:, None] / size * ny + warp_y
    ix, iy = np.floor(gx).astype(int), np.floor(gy).astype(int)
    first = np.full((size, size), 9.0, np.float32)
    second = np.full((size, size), 9.0, np.float32)
    value = np.zeros((size, size), np.float32)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            cx, cy = ix + dx, iy + dy
            p = points[cy % ny, cx % nx]
            dist = np.hypot(gx - (cx + p[..., 0]), gy - (cy + p[..., 1]))
            closer = dist < first
            second = np.where(closer, first, np.minimum(second, dist))
            value = np.where(closer, values[cy % ny, cx % nx], value)
            first = np.where(closer, dist, first)
    return first, second, value


def smooth(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def bark_texture(kind, path):
    rng = np.random.default_rng(SEED + (11 if kind == "pine" else 23))
    size = BARK

    def spread(field):
        return (field - field.min()) / (field.max() - field.min())

    fine = smooth(0.2, 0.8, spread(wrapped_fbm(rng, size, 20, 32, 3)))
    grain = smooth(0.15, 0.85, spread(wrapped_fbm(rng, size, 40, 5, 3)))
    drift = wrapped_fbm(rng, size, 3, 3, 2) - 0.5
    if kind == "pine":
        first, second, value = wrapped_cells(rng, size, 7, 3, drift * 0.8, (wrapped_fbm(rng, size, 4, 2, 2) - 0.5) * 0.5)
        edge = second - first
        flakes_first, flakes_second, flake_value = wrapped_cells(rng, size, 15, 12, drift * 1.5, drift * 0.6)
        flake = smooth(0.0, 0.07, flakes_second - flakes_first)
        red = np.array((120, 84, 68), np.float32) / 255
        grey = np.array((112, 100, 92), np.float32) / 255
        crack = np.array((46, 34, 30), np.float32) / 255
        tone = (value * 0.7 + flake_value * 0.3)[..., None]
        color = red * (1 - tone) + grey * tone
        color = color * (0.62 + 0.5 * fine[..., None]) * (0.8 + 0.2 * flake[..., None]) * (0.86 + 0.2 * grain[..., None]) * (0.84 + 0.16 * smooth(0.0, 0.5, edge)[..., None])
        color = crack + (color - crack) * smooth(0.012, 0.085, edge + (fine - 0.5) * 0.03)[..., None]
    else:
        first, second, value = wrapped_cells(rng, size, 10, 3, drift * 1.4, (wrapped_fbm(rng, size, 5, 2, 2) - 0.5) * 0.3)
        edge = second - first
        cross_first, cross_second, _ = wrapped_cells(rng, size, 6, 14, drift * 1.2, drift * 0.8)
        cross = smooth(0.0, 0.05, cross_second - cross_first)
        top = np.array((108, 104, 96), np.float32) / 255
        brown = np.array((94, 84, 72), np.float32) / 255
        furrow = np.array((38, 35, 33), np.float32) / 255
        tone = (value * 0.6)[..., None]
        color = top * (1 - tone) + brown * tone
        color = color * (0.6 + 0.52 * fine[..., None]) * (0.8 + 0.2 * cross[..., None]) * (0.84 + 0.22 * grain[..., None]) * (0.8 + 0.2 * smooth(0.0, 0.45, edge)[..., None])
        color = furrow + (color - furrow) * smooth(0.03, 0.15, edge + (fine - 0.5) * 0.05)[..., None]
    write_png(path, np.clip(color, 0.0, 1.0))




# ---------------------------------------------------------------------------------------------------------------------
# Trees: bark tubes and foliage cards in one mesh


def square_to(v_axis, hint):
    """A unit vector at right angles to v_axis, as near to hint as it can be."""
    u = hint - v_axis * hint.dot(v_axis)
    if u.length < 1e-5:
        u = v_axis.orthogonal()
    return u.normalized()


def about(vector, axis, angle):
    return Matrix.Rotation(angle, 3, axis) @ vector


def random_unit(rng):
    z = rng.uniform(-1.0, 1.0)
    a = rng.uniform(0.0, 2 * math.pi)
    r = math.sqrt(1.0 - z * z)
    return Vector((r * math.cos(a), r * math.sin(a), z))


def ramp(t, stops):
    for (t0, v0), (t1, v1) in zip(stops, stops[1:]):
        if t <= t1:
            return v0 + (v1 - v0) * max(0.0, t - t0) / (t1 - t0)
    return stops[-1][1]


class Tree:
    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.lobe = self.bm.verts.layers.float_vector.new("lobe")
        self.leafy = self.bm.verts.layers.int.new("leafy")
        self.bark_triangles = 0
        self.leaf_quads = 0
        self.limit = 0

    def tube(self, points, radii, sides, around=1, per_metre=0.75, flare=0.0, phase=0.0):
        """Bark: a tube through the points; a zero radius at the end closes it to a tip."""
        bm, uv = self.bm, self.uv
        last = len(points) - 1
        normal = None
        rings = []
        run = 0.0
        for i, p in enumerate(points):
            tangent = (points[min(i + 1, last)] - points[max(i - 1, 0)]).normalized()
            if normal is None:
                normal = square_to(tangent, Vector((1.0, 0.0, 0.0)) if abs(tangent.x) < 0.9 else Vector((0.0, 1.0, 0.0)))
            else:
                normal = square_to(tangent, normal)
            binormal = tangent.cross(normal)
            if i:
                run += (p - points[i - 1]).length
            if radii[i] <= 0.0:
                rings.append(([bm.verts.new(p)], run))
                continue
            ring = []
            for k in range(sides):
                a = 2 * math.pi * k / sides + phase
                r = radii[i] * (1.0 + (flare * math.sin(k * 2.4 + 7.0 * phase) if i == 0 else 0.0))
                ring.append(bm.verts.new(p + (normal * math.cos(a) + binormal * math.sin(a)) * r))
            rings.append((ring, run))
        for (a, va), (b, vb) in zip(rings, rings[1:]):
            for k in range(sides):
                k2 = (k + 1) % sides
                u0, u1 = k / sides * around, (k + 1) / sides * around
                if len(b) == 1:
                    face = bm.faces.new((a[k], a[k2], b[0]))
                    uvs = ((u0, va), (u1, va), ((u0 + u1) / 2, vb))
                else:
                    face = bm.faces.new((a[k], a[k2], b[k2], b[k]))
                    uvs = ((u0, va), (u1, va), (u1, vb), (u0, vb))
                face.material_index = 0
                face.smooth = True
                for loop, st in zip(face.loops, uvs):
                    loop[uv].uv = (st[0], st[1] * per_metre)
                self.bark_triangles += len(face.verts) - 2

    def card(self, cell, pivot, u_axis, v_axis, width, height, lobe, flip=False, fold=None, angle=0.0, at=0.5, sag=None):
        """Foliage: the cluster in `cell` with its pivot at `pivot`, u across and v along its growth.

        `arch` folds it across (the far part turns toward `sag`), `ridge` folds it along the stem (both halves do).
        """
        quads = 2 if fold else 1
        if self.leaf_quads + quads > self.limit:
            return False
        pivot_u = 1.0 - cell.pivot_u if flip else cell.pivot_u
        u_from, u_to = (cell.u1, cell.u0) if flip else (cell.u0, cell.u1)
        left, right = -pivot_u * width, (1.0 - pivot_u) * width
        down, top = -cell.pivot_v * height, (1.0 - cell.pivot_v) * height
        normal = u_axis.cross(v_axis).normalized()
        toward = normal if normal.dot(sag or -UP) >= 0.0 else -normal

        def st(x, y):
            return (u_from + (u_to - u_from) * (x - left) / width, cell.v0 + (cell.v1 - cell.v0) * (y - down) / height)

        def at_uv(x, y):
            return pivot + u_axis * x + v_axis * y

        if fold == "arch":
            middle = down + (top - down) * at
            bent = v_axis * math.cos(angle) + toward * math.sin(angle)
            a0, a1, b0, b1 = at_uv(left, down), at_uv(right, down), at_uv(left, middle), at_uv(right, middle)
            c0, c1 = b0 + bent * (top - middle), b1 + bent * (top - middle)
            faces = [((a0, a1, b1, b0), (st(left, down), st(right, down), st(right, middle), st(left, middle))), ((b0, b1, c1, c0), (st(left, middle), st(right, middle), st(right, top), st(left, top)))]
        elif fold == "ridge":
            low = -u_axis * math.cos(angle) + toward * math.sin(angle)
            high = u_axis * math.cos(angle) + toward * math.sin(angle)
            a, b = pivot + v_axis * down, pivot + v_axis * top
            faces = [((a + low * -left, a, b, b + low * -left), (st(left, down), st(0.0, down), st(0.0, top), st(left, top))), ((a, a + high * right, b + high * right, b), (st(0.0, down), st(right, down), st(right, top), st(0.0, top)))]
        else:
            faces = [((at_uv(left, down), at_uv(right, down), at_uv(right, top), at_uv(left, top)), (st(left, down), st(right, down), st(right, top), st(left, top)))]
        for corners, uvs in faces:
            verts = [self.bm.verts.new(p) for p in corners]
            for v in verts:
                v[self.lobe] = lobe
                v[self.leafy] = 1
            face = self.bm.faces.new(verts)
            face.material_index = 1
            face.smooth = True
            for loop, uv in zip(face.loops, uvs):
                loop[self.uv].uv = uv
            self.leaf_quads += 1
        return True

    def finish(self, materials, centre, radii, weights):
        """The mesh object; foliage normals point out of the crown and out of their own bough, lifted toward up."""
        bm = self.bm
        bm.verts.ensure_lookup_table()
        tags = [(v[self.leafy], Vector(v[self.lobe])) for v in bm.verts]
        bm.verts.layers.float_vector.remove(self.lobe)
        bm.verts.layers.int.remove(self.leafy)
        mesh = bpy.data.meshes.new(self.name)
        bm.to_mesh(mesh)
        bm.free()
        for mat in materials:
            mesh.materials.append(mat)
        normals = []
        for vertex, (leafy, lobe) in zip(mesh.vertices, tags):
            if not leafy:
                normals.append(vertex.normal.copy())
                continue
            p = vertex.co
            away = Vector(((p.x - centre.x) / radii[0] ** 2, (p.y - centre.y) / radii[1] ** 2, (p.z - centre.z) / radii[2] ** 2))
            local = p - lobe
            n = (away.normalized() if away.length > 1e-6 else UP) * weights[0] + (local.normalized() if local.length > 1e-6 else UP) * weights[1] + UP * weights[2]
            normals.append(n.normalized() if n.length > 1e-6 else UP.copy())
        mesh.normals_split_custom_set_from_vertices(normals)
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def pine(name, rng, cells, materials, height, crown_from, reach, girth, lean, flag, red=False, extra=0):
    """A white pine (layered boughs, wind-flagged top) or, with `red`, a red pine (high oval crown of tufts)."""
    fans, side, tuft = (cells[0], cells[1]), cells[2], cells[3]
    tree = Tree(name)
    lean_to, wind = rng.uniform(0.0, 2 * math.pi), rng.uniform(0.0, 2 * math.pi)
    lean_dir = Vector((math.cos(lean_to), math.sin(lean_to), 0.0))
    kink = (rng.uniform(0.0, 6.0), rng.uniform(0.0, 6.0))
    crown_z = crown_from * height

    def axis(z):
        t = max(z, 0.0) / height
        sway = Vector((math.sin(t * 5.1 + kink[0]), math.sin(t * 4.3 + kink[1]), 0.0)) * (0.12 * t)
        return lean_dir * (lean * t ** 1.7) + sway + Vector((0.0, 0.0, z))

    def radius(z):
        if z < crown_z:
            return girth * (1.0 - 0.26 * max(z - 1.5, 0.0) / (crown_z - 1.5))
        return max(0.035, girth * 0.74 * (1.0 - (z - crown_z) / (height - crown_z)) ** 0.9)

    levels = [-0.35, 0.3, 1.5, crown_z * 0.55, crown_z] + [crown_z + (height - crown_z) * f for f in (0.3, 0.55, 0.78, 0.93, 1.0)]
    tree.tube([axis(z) for z in levels], [girth * 1.6, girth * 1.18, girth] + [radius(z) for z in levels[3:-1]] + [0.0], 6, around=2, flare=0.14, phase=rng.uniform(0.0, 1.0))
    for _ in range(rng.randint(2, 4)):
        z = rng.uniform(crown_z * 0.5, crown_z * 0.98)
        az = rng.uniform(0.0, 2 * math.pi)
        d = Vector((math.cos(az), math.sin(az), rng.uniform(-0.35, 0.05))).normalized()
        tree.tube([axis(z), axis(z) + d * rng.uniform(0.7, 1.6)], [0.05, 0.0], 3)

    limbs = []
    z = crown_z + rng.uniform(0.0, 0.5)
    while z < height - 0.9:
        t = (z - crown_z) / (height - crown_z)
        count = rng.choice((2, 3, 3, 4)) if t < 0.75 else rng.choice((2, 2, 3))
        first = rng.uniform(0.0, 2 * math.pi)
        for k in range(count):
            az = first + 2 * math.pi * k / count + rng.uniform(-0.45, 0.45)
            shape = ramp(t, ((0.0, 0.78), (0.3, 1.0), (0.6, 0.84), (0.85, 0.5), (1.0, 0.24))) if red else ramp(t, ((0.0, 0.7), (0.18, 1.0), (0.5, 0.86), (0.8, 0.52), (1.0, 0.2)))
            length = reach * shape * (1.0 + flag * math.cos(az - wind) * (0.15 + 0.6 * t)) * rng.uniform(0.7, 1.12)
            if length < 0.7 or rng.random() < 0.08:
                continue
            limbs.append({"z": z + rng.uniform(-0.2, 0.2), "az": az, "length": length, "t": t})
        z += rng.uniform(0.85, 1.3) * (1.0 - 0.3 * t)
    room = (400 - tree.bark_triangles) // 9
    while len(limbs) > room:
        limbs.remove(rng.choice([limb for limb in limbs if limb["t"] < 0.8]))
    for limb in limbs:
        az, length, t = limb["az"], limb["length"], limb["t"]
        out = Vector((math.cos(az), math.sin(az), 0.0))
        rise0 = math.radians((6 + 30 * t if red else -12 + 40 * t) + rng.uniform(-8, 8))
        rise1 = rise0 + math.radians(rng.uniform(20, 40) if red else rng.uniform(8, 24))
        d0, d1 = out * math.cos(rise0) + UP * math.sin(rise0), out * math.cos(rise1) + UP * math.sin(rise1)
        p0 = axis(limb["z"])
        p1 = p0 + d0 * (length * 0.55)
        p2 = p1 + d1 * (length * 0.45)
        tree.tube([p0, p1, p2], [min(radius(limb["z"]) * 0.55, 0.03 + 0.024 * length), 0.02 + 0.012 * length, 0.0], 3)
        limb.update(out=out, across=Vector((-out.y, out.x, 0.0)), p0=p0, p1=p1, p2=p2, d1=d1, lobe=p1.lerp(p2, 0.3) - UP * 0.7)
    tree.limit = min(450, (BUDGET - tree.bark_triangles) // 2)

    def on(limb, s):
        return limb["p0"].lerp(limb["p1"], s / 0.55) if s <= 0.55 else limb["p1"].lerp(limb["p2"], (s - 0.55) / 0.45)

    def fan(limb):
        start = on(limb, 0.3 if limb["length"] > 2.0 else 0.15)
        chord = limb["p2"] + limb["d1"] * 0.45 - start
        v = chord.normalized()
        cell = rng.choice(fans)
        u = square_to(v, about(limb["across"], limb["out"], rng.uniform(-0.25, 0.25)))
        tree.card(cell, start, u, v, chord.length * cell.width / cell.height * rng.uniform(1.05, 1.3), chord.length, limb["lobe"], flip=rng.random() < 0.5, fold="arch", angle=rng.uniform(0.08, 0.36), at=0.52)

    def flank(limb, roll):
        start = on(limb, 0.22)
        chord = limb["p2"] + limb["d1"] * 0.3 - start
        v = chord.normalized()
        u = about(square_to(v, UP), v, roll)
        tree.card(side, start, u, v, min(max(chord.length * side.width / side.height * rng.uniform(1.0, 1.3), 1.2), 2.4), chord.length, limb["lobe"])

    def crest(limb, s, size):
        v = (UP + limb["out"] * rng.uniform(0.1, 0.5) + limb["across"] * rng.uniform(-0.2, 0.2)).normalized()
        u = square_to(v, about(limb["across"], UP, rng.uniform(-0.5, 0.5)))
        tall = size * rng.uniform(0.9, 1.15)
        tree.card(tuft, on(limb, s) - v * tall * 0.28, u, v, tall * tuft.width / tuft.height, tall, limb["lobe"], flip=rng.random() < 0.5)

    def bough(limb, sign, low, high):
        start = on(limb, rng.uniform(low, high))
        v = (about(limb["out"], UP, sign * rng.uniform(0.7, 1.15)) + UP * rng.uniform(-0.22, 0.12)).normalized()
        cell = rng.choice(fans)
        u = about(square_to(v, v.cross(UP)), v, rng.uniform(-0.6, 0.6))
        long = min(2.5, limb["length"] * rng.uniform(0.38, 0.55) + 0.6)
        tree.card(cell, start, u, v, long * cell.width / cell.height * rng.uniform(1.0, 1.25), long, limb["lobe"], flip=rng.random() < 0.5, fold="arch", angle=rng.uniform(0.15, 0.55), at=0.5)

    def head(limb, cards=2, back=0.5):
        v = (limb["d1"] + UP * 0.35).normalized()
        turn_by = rng.uniform(0.0, math.pi)
        tall = min(2.6, 1.3 + 0.4 * limb["length"]) * rng.uniform(0.9, 1.1)
        for k in range(cards):
            u = about(square_to(v, limb["across"]), v, turn_by + k * math.pi / cards)
            tree.card(tuft, limb["p2"] - v * tall * back, u, v, tall * tuft.width / tuft.height * rng.uniform(0.85, 1.0), tall, limb["p2"], flip=rng.random() < 0.5)

    long_first = sorted(limbs, key=lambda limb: -limb["length"])
    if red:
        steps = [
            lambda limb: head(limb, 3),
            fan,
            lambda limb: crest(limb, rng.uniform(0.55, 0.8), 1.7),
            lambda limb: flank(limb, rng.uniform(-0.3, 0.3)),
            lambda limb: bough(limb, 1, 0.4, 0.72),
            lambda limb: bough(limb, -1, 0.4, 0.72),
            lambda limb: crest(limb, rng.uniform(0.3, 0.5), 1.5),
        ]
    else:
        steps = [
            fan,
            lambda limb: flank(limb, rng.uniform(-0.3, 0.3)),
            lambda limb: crest(limb, rng.uniform(0.7, 0.9), 1.4 + 0.22 * limb["length"]),
            lambda limb: bough(limb, 1, 0.4, 0.72),
            lambda limb: bough(limb, -1, 0.4, 0.72),
            lambda limb: flank(limb, rng.choice((-1, 1)) * rng.uniform(0.6, 0.95)),
            lambda limb: crest(limb, rng.uniform(0.42, 0.62), 1.2 + 0.18 * limb["length"]),
            lambda limb: bough(limb, 1, 0.7, 0.92),
            lambda limb: bough(limb, -1, 0.26, 0.45),
        ]
    for drop in (0.0, 1.5):
        top = axis(height - drop)
        tip = {"p2": top, "d1": (top - axis(height - drop - 1.5)).normalized(), "across": Vector((-math.sin(wind), math.cos(wind), 0.0)), "length": 2.4, "lobe": axis(height - 1.6)}
        head(tip, 2, 0.62)
    steps += [lambda limb: crest(limb, rng.uniform(0.5, 0.9), 1.2 + 0.2 * limb["length"]), lambda limb: bough(limb, rng.choice((-1, 1)), 0.35, 0.85)] * extra
    for number, step in enumerate(steps):
        for limb in long_first:
            if limb["length"] > 1.5 or number < 2:
                step(limb)
    middle = axis((crown_z + height) / 2)
    return tree.finish(materials, middle, (reach, reach, (height - crown_z) / 2 + 1.0), (0.35, 0.45, 0.45)), tree


def oak(name, rng, cells, materials, height, width, girth, fork, bottom, clumps, limbs):
    """A red or bur oak: a thick bole, heavy limbs grown to reach every leaf clump, a wide lumpy crown."""
    tree = Tree(name)
    centre = Vector((0.0, 0.0, (height + bottom) / 2))
    rx, rz = width / 2, (height - bottom) / 2
    phases = [rng.uniform(0.0, 2 * math.pi) for _ in range(3)]
    squash = rng.uniform(0.86, 1.0)
    squash_to = rng.uniform(0.0, math.pi)
    directions = []
    for _ in range(6000):
        az = rng.uniform(0.0, 2 * math.pi)
        up = rng.uniform(math.sin(math.radians(-48)), 1.0)
        flat = math.sqrt(1.0 - up * up)
        d = Vector((flat * math.cos(az), flat * math.sin(az), up))
        if all(d.angle(other) > 0.62 for other in directions):
            directions.append(d)
        if len(directions) >= clumps:
            break
    targets = []
    for d in directions:
        az = math.atan2(d.y, d.x)
        lump = 0.9 + 0.07 * math.sin(3 * az + phases[0]) + 0.06 * math.sin(2 * az + 4 * d.z + phases[1])
        wide = rx * (1.0 - (1.0 - squash) * abs(math.cos(az - squash_to)))
        fill = rng.uniform(0.7, 0.86) * lump
        targets.append(centre + Vector((d.x * wide, d.y * wide, d.z * rz)) * fill)

    crotch = Vector((0.0, 0.0, fork))
    first = rng.uniform(0.0, 2 * math.pi)
    aims = [(target - crotch).normalized() for target in targets]
    headings = [Vector((target.x, target.y, 0.0)).normalized() for target in targets]
    inner = [i for i, target in enumerate(targets) if math.hypot(target.x, target.y) < 0.34 * rx] or [max(range(len(targets)), key=lambda i: targets[i].z)]
    seeds = [Vector((math.cos(first + k * 2 * math.pi / limbs), math.sin(first + k * 2 * math.pi / limbs), 0.0)) for k in range(limbs)]
    for _ in range(4):
        sides = [[] for _ in seeds]
        for index, heading in enumerate(headings):
            if index not in inner:
                sides[max(range(limbs), key=lambda k: heading.dot(seeds[k]))].append(index)
        seeds = [sum((headings[i] for i in group), Vector()).normalized() if group else seed for seed, group in zip(seeds, sides)]
    groups = [inner] + [group for group in sides if group]
    twigs = sum(len(group) - 1 for group in groups)
    twig_sides = 4 if 105 + (len(groups) - 1) * 35 + twigs * 12 <= 400 else 3
    spots = []
    for number, group in enumerate(groups):
        mean = sum((aims[i] for i in group), Vector()).normalized()
        end = targets[max(group, key=lambda i: targets[i].z if number == 0 else math.hypot(targets[i].x, targets[i].y) + 0.25 * targets[i].z)]
        start = crotch.copy() if number == 0 else crotch + Vector((mean.x, mean.y, 0.0)).normalized() * (girth * 0.3) - UP * rng.uniform(0.15, 0.9)
        chord = end - start
        flat = Vector((chord.x, chord.y, 0.0))
        if flat.length > 1.2:
            control = start + flat * rng.uniform(0.55, 0.72) + UP * (chord.z * rng.uniform(0.2, 0.36))
        else:
            control = start + UP * (chord.z * 0.5) + Vector((rng.uniform(-0.9, 0.9), rng.uniform(-0.9, 0.9), 0.0))
        points = []
        for i in range(5):
            s = i / 4
            p = start * (1 - s) ** 2 + control * (2 * s * (1 - s)) + end * s ** 2
            if 0 < i < 4:
                p = p + square_to(chord.normalized(), random_unit(rng)) * (chord.length * rng.uniform(0.03, 0.07))
            points.append(p)
        points = [points[0]] + [a * 0.22 + b * 0.56 + c * 0.22 for a, b, c in zip(points, points[1:], points[2:])] + [points[4]]
        for i in range(1, 4):
            points[i].z = max(points[i].z, points[i - 1].z + 0.25 * (points[i] - points[i - 1]).length)
        if number == 0:
            thick = girth * 0.62
            bole = [Vector((0.0, 0.0, z)) for z in (-0.35, 0.3, 1.3, fork - 1.0)]
            tree.tube(bole + points, [girth * 1.62, girth * 1.2, girth, girth * 0.94, girth * 0.9, thick * 0.94, thick * 0.66, thick * 0.4, 0.0], 7, around=3, flare=0.16, phase=rng.uniform(0.0, 1.0))
        else:
            thick = girth * (0.58 if len(group) > 3 else 0.47)
            tree.tube(points, [thick, thick * 0.72, thick * 0.5, thick * 0.3, 0.0], 5, around=2)
        grow = (points[4] - points[3]).normalized()
        spots.append((end, grow, 1.0))
        for index in group:
            target = targets[index]
            if target is end:
                continue
            best = min(range(2, 10), key=lambda k: (along(points, k / 10)[0] - target).length)
            near = along(points, best / 10)[0]
            s = max(0.12, best / 10 - 0.38 * (target - near).length / chord.length)
            root, _ = along(points, s)
            reach = target - root
            elbow = root.lerp(target, 0.5) + UP * (0.1 * reach.length) + square_to(reach.normalized(), random_unit(rng)) * (reach.length * rng.uniform(0.05, 0.12))
            stem = thick * (1.0 - 0.72 * s) * 0.6
            tree.tube([root, elbow, target], [stem, stem * 0.6, 0.0], twig_sides)
            spots.append((target, (target - elbow).normalized(), 1.0))
            if reach.length > 3.4:
                spots.append((root.lerp(elbow, 0.9), (elbow - root).normalized(), 0.72))
        middle, tangent = along(points, 0.62)
        if all((middle - spot[0]).length > 2.3 for spot in spots):
            spots.append((middle, tangent, 0.7))
    tree.limit = min(450, (BUDGET - tree.bark_triangles) // 2)

    branch, spray, rounds = cells[2], cells[3], (cells[0], cells[1])
    scale = width / 12.0
    spots = [(point, grow, size * rng.uniform(1.4, 2.0) * scale) for point, grow, size in spots]

    def stems(spot, count):
        point, grow, size = spot
        for k in range(count):
            v = (grow + random_unit(rng) * 0.3).normalized()
            u = about(square_to(v, UP), v, k * math.pi / 2 + rng.uniform(-0.5, 0.5))
            cell = branch if k % 2 == 0 else spray
            tall = size * rng.uniform(2.0, 2.4)
            tree.card(cell, point - v * tall * 0.55, u, v, tall * cell.width / cell.height * rng.uniform(1.0, 1.2), tall, point, flip=rng.random() < 0.5)

    def shell(spot, index):
        point, grow, size = spot
        out = (point - centre).normalized()
        t1 = square_to(out, UP)
        t2 = out.cross(t1)
        d = ((out, t1, -t1, (out + t2).normalized(), (out - t2 * 0.6 + t1 * 0.5).normalized(), t2, (out - t1 * 0.7).normalized(), -t2, (out + t1 * 0.8 + t2 * 0.4).normalized())[index % 9] + random_unit(rng) * 0.45).normalized()
        normal = (d + random_unit(rng) * 0.6).normalized()
        u = about(normal.orthogonal().normalized(), normal, rng.uniform(0.0, 2 * math.pi))
        v = normal.cross(u)
        cell = rng.choice(rounds)
        across = size * rng.uniform(0.98, 1.36)
        folded = index % 3 == 1
        tree.card(cell, point + d * size * rng.uniform(0.35, 0.6), u, v, across, across * cell.height / cell.width, point, flip=rng.random() < 0.5, fold="ridge" if folded else None, angle=rng.uniform(0.3, 0.55), sag=-d)

    def skirt(spot):
        point, grow, size = spot
        if point.z > centre.z:
            return
        v = (-UP + random_unit(rng) * 0.3).normalized()
        u = about(square_to(v, (point - centre).cross(UP)), v, rng.uniform(-0.6, 0.6))
        tall = size * rng.uniform(1.3, 1.7)
        tree.card(spray, point + UP * size * 0.25, u, v, tall * spray.width / spray.height * 1.2, tall, point, flip=rng.random() < 0.5)

    for spot in spots:
        stems(spot, 2)
    index = 0
    while tree.leaf_quads < tree.limit and index < 11:
        for spot in spots:
            shell(spot, index)
        if index == 2:
            for spot in spots:
                skirt(spot)
        index += 1
    return tree.finish(materials, centre, (rx, rx, rz), (0.35, 0.55, 0.38)), tree


# ---------------------------------------------------------------------------------------------------------------------
# Materials, far stand-ins, export


def principled(mat):
    tree = node_tree(mat)
    shader = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if shader is None:
        shader = tree.nodes.new("ShaderNodeBsdfPrincipled")
        tree.links.new(shader.outputs["BSDF"], tree.nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
    return tree, shader


def textured(name, path, cutout):
    """Bark (opaque, single sided) or foliage (alpha clipped at 0.5, double sided) as glTF reads it."""
    image = bpy.data.images.load(path)
    image.name = os.path.splitext(os.path.basename(path))[0]
    mat = bpy.data.materials.new(name)
    tree, shader = principled(mat)
    shader.inputs["Roughness"].default_value = 1.0
    shader.inputs["Metallic"].default_value = 0.0
    picture = tree.nodes.new("ShaderNodeTexImage")
    picture.image = image
    tree.links.new(picture.outputs["Color"], shader.inputs["Base Color"])
    mat.use_backface_culling = not cutout
    if cutout:
        clip = tree.nodes.new("ShaderNodeMath")
        clip.operation = "ROUND"
        tree.links.new(picture.outputs["Alpha"], clip.inputs[0])
        tree.links.new(clip.outputs["Value"], shader.inputs["Alpha"])
        mat.surface_render_method = "DITHERED"
        mat.use_transparent_shadow = True
    return mat


def far_shade(image):
    """For the far sheet: the texture as emission, lighter where the stored normal looks up."""
    mat = bpy.data.materials.new("woods_far_shade")
    tree = node_tree(mat)
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    picture = tree.nodes.new("ShaderNodeTexImage")
    picture.image = image
    stored = tree.nodes.new("ShaderNodeAttribute")
    stored.attribute_name = "woods_normal"
    parts = tree.nodes.new("ShaderNodeSeparateXYZ")
    tree.links.new(stored.outputs["Vector"], parts.inputs[0])
    lift = tree.nodes.new("ShaderNodeMapRange")
    lift.inputs["From Min"].default_value, lift.inputs["From Max"].default_value = 0.0, 1.0
    lift.inputs["To Min"].default_value, lift.inputs["To Max"].default_value = 0.72, 1.24
    tree.links.new(parts.outputs["Z"], lift.inputs["Value"])
    lit = tree.nodes.new("ShaderNodeVectorMath")
    lit.operation = "SCALE"
    tree.links.new(picture.outputs["Color"], lit.inputs[0])
    tree.links.new(lift.outputs["Result"], lit.inputs["Scale"])
    emit = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(lit.outputs["Vector"], emit.inputs["Color"])
    clip = tree.nodes.new("ShaderNodeMath")
    clip.operation = "ROUND"
    tree.links.new(picture.outputs["Alpha"], clip.inputs[0])
    clear = tree.nodes.new("ShaderNodeBsdfTransparent")
    blend = tree.nodes.new("ShaderNodeMixShader")
    tree.links.new(clip.outputs["Value"], blend.inputs["Fac"])
    tree.links.new(clear.outputs["BSDF"], blend.inputs[1])
    tree.links.new(emit.outputs["Emission"], blend.inputs[2])
    tree.links.new(blend.outputs["Shader"], out.inputs["Surface"])
    return mat


def far_sheet(trees, path):
    """Renders a side view of every tree (pines above, oaks below) into one sheet; returns (cell, half width, top) each."""
    pad = 8
    spans = []
    for obj in trees:
        xs = [abs(v.co.x) for v in obj.data.vertices]
        spans.append((max(xs) + 0.05, max(v.co.z for v in obj.data.vertices) + 0.05))
    rows = [list(range(len(trees) // 2, len(trees))), list(range(len(trees) // 2))]
    scale = min([(SHEET - 2 * pad * len(row)) / sum(2 * spans[i][0] for i in row) for row in rows] + [(SHEET - 2 * pad * len(rows)) / sum(max(spans[i][1] for i in row) for row in rows)])
    scene = render_scene("foliage_far", SHEET, SHEET, 32)
    scene.render.film_transparent = True
    scene.cycles.transparent_max_bounces = 48
    shades = {}
    placed = {}
    y = pad
    for row in rows:
        slot = SHEET / len(row)
        for column, i in enumerate(row):
            half, top = spans[i]
            x = slot * column + (slot - 2 * half * scale) / 2
            box = (int(round(x)), int(round(y)), int(round(x + 2 * half * scale)), int(round(y + top * scale)))
            placed[i] = box
            copy = trees[i].copy()
            copy.data = trees[i].data.copy()
            corners = np.empty(len(copy.data.loops) * 3, np.float32)
            copy.data.corner_normals.foreach_get("vector", corners)
            copy.data.attributes.new("woods_normal", "FLOAT_VECTOR", "CORNER").data.foreach_set("vector", corners)
            for index, mat in enumerate(copy.data.materials):
                image = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
                if image.name not in shades:
                    shades[image.name] = far_shade(image)
                copy.data.materials[index] = shades[image.name]
            copy.location = ((box[0] + box[2]) / 2 / scale, 0.0, box[1] / scale)
            scene.collection.objects.link(copy)
        y += max(spans[i][1] for i in row) * scale + 2 * pad
    camera = bpy.data.objects.new("far_cam", bpy.data.cameras.new("far_cam"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = SHEET / scale
    camera.data.clip_end = 500.0
    camera.location = (SHEET / scale / 2, -200.0, SHEET / scale / 2)
    camera.rotation_euler = (math.pi / 2, 0.0, 0.0)
    scene.collection.objects.link(camera)
    scene.camera = camera
    raw = path[:-4] + "_raw.png"
    render_to(scene, raw)
    rendered = read_pixels(raw)
    os.remove(raw)
    discard(scene)
    for mat in shades.values():
        bpy.data.materials.remove(mat)
    pixels = np.zeros_like(rendered)
    result = []
    for i in range(len(trees)):
        x0, y0, x1, y1 = placed[i]
        pixels[y0:y1, x0:x1] = rendered[y0:y1, x0:x1]
        result.append((Cell(x0 / SHEET, y0 / SHEET, x1 / SHEET, y1 / SHEET, 2 * spans[i][0], spans[i][1], 0.5, 0.0), spans[i][0], spans[i][1]))
    pixels = firm_alpha(bleed(pixels), 0.25, 0.75)
    write_png(path, pixels)
    return result, pixels


def far_tree(name, cell, half, top, material):
    """Two crossed upright quads with the tree's side view, lit like a soft upright volume."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    normals = []
    for across, mirrored in ((Vector((1.0, 0.0, 0.0)), False), (Vector((0.0, 1.0, 0.0)), True)):
        u0, u1 = (cell.u1, cell.u0) if mirrored else (cell.u0, cell.u1)
        corners = ((-half, 0.0, u0, cell.v0), (half, 0.0, u1, cell.v0), (half, top, u1, cell.v1), (-half, top, u0, cell.v1))
        face = bm.faces.new([bm.verts.new(across * x + UP * z) for x, z, _, _ in corners])
        face.material_index = 0
        face.smooth = True
        for loop, (x, _, u, v) in zip(face.loops, corners):
            loop[uv].uv = (u, v)
            normals.append((across * (0.5 if x > 0 else -0.5) + UP * 0.87).normalized())
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material)
    mesh.normals_split_custom_set_from_vertices(normals)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def export(path, objects):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    common.select_only(objects, objects[0])
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_vertex_color="NONE",
        export_all_vertex_colors=False,
        export_attributes=False,
        export_extras=False,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_draco_mesh_compression_enable=False,
    )


def read_back(path, names):
    """Parses the GLB and prints what a loader will find; returns the problems against the contract."""
    with open(path, "rb") as handle:
        data = handle.read()
    json_length = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + json_length])
    blob = data[20 + json_length + 8:]
    problems = []
    images = []
    for image in doc.get("images", []):
        view = doc["bufferViews"][image["bufferView"]]
        start = view.get("byteOffset", 0)
        png = blob[start:start + view["byteLength"]]
        width, height = struct.unpack_from(">II", png, 16)
        images.append((image.get("name", "?"), image.get("mimeType"), width, height, png[25], len(png)))
    print(f"[woods] {os.path.basename(path)}: {len(data) / 1e6:.2f} MB, generator {doc['asset'].get('generator')}, extensions {doc.get('extensionsUsed', [])}")
    print("[woods] textures:")
    for name, mime, width, height, kind, size in images:
        print(f"[woods]   {name}: {width}x{height} {'RGBA' if kind == 6 else 'RGB'} {mime} {size / 1e3:.0f} kB")
        if mime != "image/png" or max(width, height) > (BARK if name.startswith("bark") else SHEET):
            problems.append(f"texture {name}")
    print("[woods] materials:")
    for mat in doc["materials"]:
        pbr = mat.get("pbrMetallicRoughness", {})
        source = doc["textures"][pbr["baseColorTexture"]["index"]]["source"]
        print(f"[woods]   {mat['name']}: alphaMode {mat.get('alphaMode', 'OPAQUE')} cutoff {mat.get('alphaCutoff', '-')} doubleSided {mat.get('doubleSided', False)} roughness {pbr.get('roughnessFactor', 1.0)} metallic {pbr.get('metallicFactor', 1.0)} texture {images[source][0]}")
        leafy = mat["name"].startswith("Foliage")
        if (mat.get("alphaMode", "OPAQUE"), mat.get("doubleSided", False)) != (("MASK", True) if leafy else ("OPAQUE", False)) or (leafy and mat.get("alphaCutoff", 0.5) != 0.5):
            problems.append(f"material {mat['name']}")
        if pbr.get("roughnessFactor", 1.0) != 1.0 or pbr.get("metallicFactor", 1.0) != 0.0:
            problems.append(f"material {mat['name']} is not rough and non-metal")
    print("[woods] nodes:")
    roots = [doc["nodes"][i] for i in doc["scenes"][doc.get("scene", 0)]["nodes"]]
    if sorted(node["name"] for node in roots) != sorted(names):
        problems.append(f"root nodes {[node['name'] for node in roots]}")
    for node in roots:
        mesh = doc["meshes"][node["mesh"]]
        parts = []
        low, high = [1e9] * 3, [-1e9] * 3
        for primitive in mesh["primitives"]:
            parts.append((doc["materials"][primitive["material"]]["name"], doc["accessors"][primitive["indices"]]["count"] // 3))
            position = doc["accessors"][primitive["attributes"]["POSITION"]]
            low = [min(a, b) for a, b in zip(low, position["min"])]
            high = [max(a, b) for a, b in zip(high, position["max"])]
            if sorted(primitive["attributes"]) != ["NORMAL", "POSITION", "TEXCOORD_0"]:
                problems.append(f"{node['name']} attributes {sorted(primitive['attributes'])}")
        total = sum(count for _, count in parts)
        print(f"[woods]   {node['name']}: {total} triangles ({', '.join(f'{name} {count}' for name, count in parts)}), height {high[1]:.1f} m, width {max(high[0] - low[0], high[2] - low[2]):.1f} m, base y {low[1]:.2f}")
        if any(key in node for key in ("translation", "rotation", "scale", "matrix", "children")):
            problems.append(f"{node['name']} has a transform or children")
        if node["name"].startswith("Far_"):
            if [name for name, _ in parts] != ["Foliage_Far"] or total > 6:
                problems.append(f"{node['name']} parts {parts}")
        else:
            kind = node["name"].split("_")[0]
            if [name for name, _ in parts] != [f"Bark_{kind}", f"Foliage_{kind}"] or total > BUDGET:
                problems.append(f"{node['name']} parts {parts}")
    for key in ("animations", "cameras", "skins"):
        if doc.get(key):
            problems.append(key)
    if "KHR_lights_punctual" in doc.get("extensionsUsed", []):
        problems.append("lights")
    print(f"[woods] contract: {'ok' if not problems else 'PROBLEMS ' + '; '.join(problems)}")
    return problems


# ---------------------------------------------------------------------------------------------------------------------
# Check renders


def light_both_sides(mat):
    """Preview only: undo the back-face normal flip so a card is lit by its stored normal from either side."""
    tree, shader = principled(mat)
    shader.inputs["Specular IOR Level"].default_value = 0.0
    geometry = tree.nodes.new("ShaderNodeNewGeometry")
    sign = tree.nodes.new("ShaderNodeMath")
    sign.operation = "MULTIPLY_ADD"
    sign.inputs[1].default_value, sign.inputs[2].default_value = -2.0, 1.0
    tree.links.new(geometry.outputs["Backfacing"], sign.inputs[0])
    front = tree.nodes.new("ShaderNodeVectorMath")
    front.operation = "SCALE"
    tree.links.new(geometry.outputs["Normal"], front.inputs[0])
    tree.links.new(sign.outputs["Value"], front.inputs["Scale"])
    tree.links.new(front.outputs["Vector"], shader.inputs["Normal"])


def previews(folder, trees, fars):
    scene = bpy.data.scenes.new("woods_preview")
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 32
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    world = bpy.data.worlds.new("woods_sky")
    tree = node_tree(world)
    background = next(n for n in tree.nodes if n.type == "BACKGROUND")
    seen = tree.nodes.new("ShaderNodeLightPath")
    sky = tree.nodes.new("ShaderNodeMix")
    sky.data_type = "RGBA"
    sky.inputs["A"].default_value = (*scaled(lin((214, 226, 244)), 0.5), 1.0)
    sky.inputs["B"].default_value = (*lin((150, 184, 232)), 1.0)
    tree.links.new(seen.outputs["Is Camera Ray"], sky.inputs["Factor"])
    tree.links.new(sky.outputs["Result"], background.inputs["Color"])
    background.inputs["Strength"].default_value = 1.0
    scene.world = world
    for mat in {slot.material for obj in trees + fars for slot in obj.material_slots}:
        if mat.name.startswith("Foliage"):
            light_both_sides(mat)
        else:
            principled(mat)[1].inputs["Specular IOR Level"].default_value = 0.0

    grass = bpy.data.materials.new("woods_grass")
    _, shader = principled(grass)
    shader.inputs["Base Color"].default_value = (*lin((88, 104, 60)), 1.0)
    shader.inputs["Roughness"].default_value = 1.0
    shader.inputs["Specular IOR Level"].default_value = 0.0
    mesh = bpy.data.meshes.new("woods_ground")
    mesh.from_pydata([(-400, -400, 0), (400, -400, 0), (400, 400, 0), (-400, 400, 0)], [], [(0, 1, 2, 3)])
    mesh.materials.append(grass)
    ground = bpy.data.objects.new("woods_ground", mesh)
    land = bpy.data.collections.new("woods_land")
    stand = bpy.data.collections.new("woods_stand")
    scene.collection.children.link(land)
    scene.collection.children.link(stand)
    land.objects.link(ground)

    def sun(name, shadows, receivers):
        lamp = bpy.data.objects.new(name, bpy.data.lights.new(name, "SUN"))
        lamp.data.energy = 4.6
        lamp.data.color = (1.0, 0.96, 0.9)
        lamp.data.angle = math.radians(2.0)
        lamp.data.use_shadow = shadows
        lamp.rotation_euler = Vector((0.5, 0.55, -0.67)).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(lamp)
        lamp.light_linking.receiver_collection = receivers
        return lamp

    sun("woods_sun_ground", True, land)
    sun("woods_sun_trees", False, stand)
    camera = bpy.data.objects.new("woods_cam", bpy.data.cameras.new("woods_cam"))
    camera.data.clip_end = 1000.0
    camera.data.sensor_fit = "VERTICAL"
    scene.collection.objects.link(camera)
    scene.camera = camera

    def stand_of(items):
        for obj in list(stand.objects):
            bpy.data.objects.remove(obj)
        for source, location, yaw, size in items:
            copy = source.copy()
            copy.location = location
            copy.rotation_euler = (0.0, 0.0, yaw)
            copy.scale = (size, size, size)
            stand.objects.link(copy)

    def shoot(name, eye, target, fov, size):
        camera.data.type = "PERSP"
        camera.data.angle_y = math.radians(fov)
        camera.location = eye
        camera.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
        scene.render.resolution_x, scene.render.resolution_y = size
        render_to(scene, os.path.join(folder, name + ".png"))

    for obj in trees:
        top = max(v.co.z for v in obj.data.vertices)
        half = max(max(abs(v.co.x), abs(v.co.y)) for v in obj.data.vertices)
        high, low = math.atan2(top + 1.0 - 1.7, 30.0), math.atan2(1.7 + 0.6, 30.0)
        fov = max(math.degrees(high + low), 2 * math.degrees(math.atan2(half + 1.5, 30.0)) * 768 / 640)
        pitch = (high - low) / 2
        stand_of([(obj, (0.0, 0.0, 0.0), 0.0, 1.0)])
        shoot("tree_" + obj.name, (0.0, -30.0, 1.7), (0.0, -30.0 + math.cos(pitch), 1.7 + math.sin(pitch)), fov, (640, 768))

    stand_of([(obj, ((i % 3 - 1) * 17.0, (0.5 - i // 3) * 17.0, 0.0), 0.0, 1.0) for i, obj in enumerate(trees)])
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 36.0
    camera.location = (0.0, 0.0, 120.0)
    camera.rotation_euler = (0.0, 0.0, 0.0)
    scene.render.resolution_x, scene.render.resolution_y = 768, 512
    render_to(scene, os.path.join(folder, "tops.png"))

    rng = random.Random(SEED + 77)
    spots = []
    while len(spots) < 40:
        x, y = rng.uniform(-19.0, 19.0), rng.uniform(0.0, 26.0)
        if all((x - px) ** 2 + (y - py) ** 2 > 3.3 ** 2 for px, py in spots):
            spots.append((x, y))
    stand_of([(trees[rng.randrange(len(trees))], (x, y, 0.0), rng.uniform(0.0, 2 * math.pi), rng.uniform(0.88, 1.08)) for x, y in spots])
    shoot("woods", (0.0, -40.0, 1.7), (0.0, 0.0, 10.5), 46.0, (768, 576))

    for label, start, gap, back in (("pines", 0, 11.0, 78.0), ("oaks", len(trees) // 2, 17.0, 112.0)):
        row = []
        for i in range(len(trees) // 2):
            row.append((trees[start + i], ((2 * i - 2.5) * gap, 0.0, 0.0), 0.0, 1.0))
            row.append((fars[start + i], ((2 * i - 1.5) * gap, 0.0, 0.0), 0.0, 1.0))
        stand_of(row)
        shoot("far_" + label, (0.0, -back, 1.7), (0.0, 0.0, 9.5), 2 * math.degrees(math.atan2(3.3 * gap * 400 / 768, back)), (768, 400))
    stand_of([])


# ---------------------------------------------------------------------------------------------------------------------


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out", help="the GLB to write")
    parser.add_argument("--preview", default="", help="folder for the textures and check renders")
    parser.add_argument("--reuse", action="store_true", help="keep the foliage sheets already in the preview folder (quicker while shaping trees)")
    return parser.parse_args(argv)


def main():
    options = parse_args()
    started = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    work = os.path.abspath(options.preview) if options.preview else tempfile.mkdtemp(prefix="dells_woods_")
    os.makedirs(work, exist_ok=True)
    paths = {name: os.path.join(work, name + ".png") for name in ("bark_pine", "bark_oak", "foliage_pine", "foliage_oak", "foliage_far")}
    bark_texture("pine", paths["bark_pine"])
    bark_texture("oak", paths["bark_oak"])
    kept = os.path.join(work, "cells.json")
    if options.reuse and os.path.exists(kept):
        with open(kept, encoding="utf-8") as handle:
            pine_cells, oak_cells = ([Cell(*values) for values in group] for group in json.load(handle))
    else:
        rng = random.Random(SEED)
        pine_cells, pixels = foliage_sheet("foliage_pine", [pine_cluster(rng, kind) for kind in ("fan", "fan", "side", "tuft")], paths["foliage_pine"], 0.1, 0.6, 0.1, 0.34)
        if options.preview:
            write_png(os.path.join(work, "view_foliage_pine.png"), cutout_view(pixels))
        oak_cells, pixels = foliage_sheet("foliage_oak", [oak_cluster(rng, kind) for kind in ("round", "open", "branch", "spray")], paths["foliage_oak"], 0.2, 0.8, 0.07, 0.42)
        if options.preview:
            write_png(os.path.join(work, "view_foliage_oak.png"), cutout_view(pixels))
            with open(kept, "w", encoding="utf-8") as handle:
                json.dump([[[c.u0, c.v0, c.u1, c.v1, c.width, c.height, c.pivot_u, c.pivot_v] for c in group] for group in (pine_cells, oak_cells)], handle)
    print(f"[woods] textures {time.time() - started:.0f}s")

    pine_mats = [textured("Bark_Pine", paths["bark_pine"], False), textured("Foliage_Pine", paths["foliage_pine"], True)]
    oak_mats = [textured("Bark_Oak", paths["bark_oak"], False), textured("Foliage_Oak", paths["foliage_oak"], True)]
    built = [
        pine("Pine_A", random.Random(SEED + 1), pine_cells, pine_mats, height=22.0, crown_from=0.4, reach=4.1, girth=0.34, lean=0.5, flag=0.35),
        pine("Pine_B", random.Random(SEED + 2), pine_cells, pine_mats, height=18.5, crown_from=0.44, reach=3.7, girth=0.29, lean=0.9, flag=0.55, extra=1),
        pine("Pine_C", random.Random(SEED + 3), pine_cells, pine_mats, height=20.5, crown_from=0.56, reach=3.6, girth=0.3, lean=0.3, flag=0.15, red=True),
        oak("Oak_A", random.Random(SEED + 4), oak_cells, oak_mats, height=16.0, width=13.0, girth=0.5, fork=3.3, bottom=4.6, clumps=22, limbs=4),
        oak("Oak_B", random.Random(SEED + 5), oak_cells, oak_mats, height=14.0, width=11.5, girth=0.44, fork=2.7, bottom=4.0, clumps=20, limbs=3),
        oak("Oak_C", random.Random(SEED + 6), oak_cells, oak_mats, height=17.0, width=12.0, girth=0.47, fork=4.2, bottom=5.4, clumps=22, limbs=4),
    ]
    trees = [obj for obj, _ in built]
    for obj, tree in built:
        leaves = [obj.data.vertices[i].co.z for poly in obj.data.polygons if poly.material_index == 1 for i in poly.vertices]
        print(f"[woods] {obj.name}: bark {tree.bark_triangles} triangles, foliage {tree.leaf_quads} cards from {min(leaves):.1f} m up")
    spans, pixels = far_sheet(trees, paths["foliage_far"])
    if options.preview:
        write_png(os.path.join(work, "view_foliage_far.png"), cutout_view(pixels))
    far_mat = textured("Foliage_Far", paths["foliage_far"], True)
    fars = [far_tree("Far_" + obj.name, cell, half, top, far_mat) for obj, (cell, half, top) in zip(trees, spans)]
    print(f"[woods] trees {time.time() - started:.0f}s")

    out = os.path.abspath(options.out)
    export(out, trees + fars)
    problems = read_back(out, [obj.name for obj in trees + fars])
    if options.preview:
        previews(work, trees, fars)
    else:
        shutil.rmtree(work, ignore_errors=True)
    print(f"[woods] done in {time.time() - started:.0f}s")
    if problems:
        sys.exit(1)


if __name__ == "__main__":
    main()
