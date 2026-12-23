"""Renders the lake country's leaf cards in Blender: fir boughs from scanned saplings, and maple, oak and birch sprays, bracken fronds and
meadow grass modelled or scanned leaf by leaf. Each kind becomes four views, straight on, as unlit colour with alpha and as a normal map.

  blender -b --factory-startup -P scripts/rackreel/plant_cards.py -- <scans dir> <out dir> <kind> [cell pixels]

`plants.mjs` packs the views into the atlases the module loads.
"""
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector

SCANS, OUT, KIND = sys.argv[sys.argv.index('--') + 1:][:3]
rest = sys.argv[sys.argv.index('--') + 4:]
CELL = int(rest[0]) if rest else 2048

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rnd = random.Random(KIND)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


class Builder:
    def __init__(self):
        self.v, self.f, self.c = [], [], []

    def grid(self, rows, color):
        """Rows of points, each row the same length; `color(i, j)` in linear light."""
        at = len(self.v)
        n = len(rows[0])
        for i, row in enumerate(rows):
            for j, p in enumerate(row):
                self.v.append(p)
                self.c.append(color(i, j))
        for i in range(len(rows) - 1):
            for j in range(n - 1):
                a = at + i * n + j
                self.f.append((a, a + 1, a + n + 1, a + n))

    def tube(self, points, radii, color):
        rows = []
        for k, p in enumerate(points):
            d = (points[min(k + 1, len(points) - 1)] - points[max(k - 1, 0)]).normalized()
            side = d.cross(Vector((0, 1, 0)))
            side = side.normalized() if side.length > 1e-4 else Vector((1, 0, 0))
            up = side.cross(d)
            rows.append([p + (side * math.cos(a) + up * math.sin(a)) * radii[k] for a in [j / 8 * math.tau for j in range(9)]])
        self.grid(rows, lambda i, j: color)

    def object(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([tuple(v) for v in self.v], [], self.f)
        layer = mesh.color_attributes.new('tone', 'FLOAT_COLOR', 'POINT')
        for i, c in enumerate(self.c):
            layer.data[i].color = (*c, 1)
        mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        obj.data.materials.append(mat)
        return obj


MAPLE = [(0, 0), (0.17, -0.03), (0.4, 0.03), (0.28, 0.16), (0.42, 0.24), (0.52, 0.27), (0.46, 0.36), (0.62, 0.5), (0.46, 0.5), (0.43, 0.585), (0.3, 0.55), (0.17, 0.5), (0.2, 0.62), (0.25, 0.72), (0.16, 0.73), (0.15, 0.84), (0.09, 0.86), (0, 1.06)]
MAPLE_VEINS = [((0, 0), (0, 1)), ((0, 0), (0.56, 0.47)), ((0, 0), (0.36, 0.03)), ((0, 0), (-0.56, 0.47)), ((0, 0), (-0.36, 0.03)), ((0, 0.45), (0.22, 0.7)), ((0, 0.45), (-0.22, 0.7)), ((0.27, 0.23), (0.48, 0.28)), ((-0.27, 0.23), (-0.48, 0.28)), ((0.32, 0.27), (0.41, 0.56)), ((-0.32, 0.27), (-0.41, 0.56))]


def vein_distance(x, y, veins):
    best = 9
    for (ax, ay), (bx, by) in veins:
        dx, dy = bx - ax, by - ay
        t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
        best = min(best, math.hypot(x - ax - dx * t, y - ay - dy * t) / (1.25 - 0.8 * t))
    return best


def leaf_tone():
    """Leaves are near white and take their colour from the tree; each has its own age, warmth and spots."""
    v = rnd.uniform(0.44, 0.86)
    warm = rnd.uniform(-1, 1)
    return (v * (1 + 0.16 * warm), v * (1 - 0.06 * warm), v * (0.8 - 0.22 * warm))


def shade(tone, x, y, edge, veins, blotch):
    k = 1 - 0.13 * edge ** 6 + 0.06 * math.sin(x * 23 + blotch) * math.sin(y * 19 + blotch * 2)
    d = vein_distance(x, y, veins)
    line = max(0, 1 - d / 0.016)
    furrow = max(0, 1 - abs(d - 0.03) / 0.022)
    c = mix(tuple(t * k * (1 - 0.14 * furrow) for t in tone), tuple(min(1, t * 1.5 + 0.06) for t in tone), line * 0.7)
    return mix(c, (0.16, 0.09, 0.04), 0.55 * max(0, edge - 0.86) / 0.14 * (0.5 + 0.5 * math.sin(blotch * 7 + x * 9)))


def maple_leaf(b, place, size):
    outline = MAPLE + [(-x, y) for x, y in reversed(MAPLE[1:-1])] + [MAPLE[0]]
    fine = []
    for i in range(len(outline) - 1):
        (ax, ay), (bx, by) = outline[i], outline[i + 1]
        for k in range(4):
            t = k / 4
            fine.append((ax + (bx - ax) * t, ay + (by - ay) * t))
    fine.append(outline[-1])
    tone, blotch, cup = leaf_tone(), rnd.uniform(0, 9), rnd.uniform(0.05, 0.4)
    rings = 16
    rows, local = [], []
    for r in range(rings + 1):
        k = (r / rings) ** 0.8
        flat = [((x) * k, 0.34 + (y - 0.34) * k) for x, y in fine]
        local.append([(x, y, k) for x, y in flat])
        rows.append([place @ Vector((x * size, y * size, size * (cup * (x * x + (y - 0.34) ** 2) - 0.05 * max(0, 1 - vein_distance(x, y, MAPLE_VEINS) / 0.07)))) for x, y in flat])
    b.grid(rows, lambda i, j: shade(tone, local[i][j][0], local[i][j][1], local[i][j][2], MAPLE_VEINS, blotch))


def strip_leaf(b, place, size, width, veins, tone=None, rows_n=72, cols=18):
    tone = tone or leaf_tone()
    blotch, cup, curl = rnd.uniform(0, 9), rnd.uniform(-0.1, 0.5), rnd.uniform(-0.1, 0.35)
    rows, local = [], []
    for i in range(rows_n + 1):
        y = i / rows_n
        w = width(y)
        flat = [((j / cols * 2 - 1) * w, y, abs(j / cols * 2 - 1)) for j in range(cols + 1)]
        local.append(flat)
        rows.append([place @ Vector((x * size, py * size, size * (cup * x * x * 2 - curl * py * py - 0.03 * max(0, 1 - vein_distance(x, py, veins) / 0.05)))) for x, py, _ in flat])
    b.grid(rows, lambda i, j: shade(tone, local[i][j][0], local[i][j][1], local[i][j][2], veins, blotch))


def oak_width(y):
    if y <= 0 or y >= 1:
        return 0.002
    body = 0.36 * math.sin(math.pi * min(1, y ** 0.75)) ** 0.7
    saw = ((y * 4.2 + 0.1) % 1)
    lobe = saw ** 0.7 if saw < 0.72 else 1 - (saw - 0.72) / 0.28
    return max(0.012, body * (0.3 + 0.7 * lobe))


def birch_width(y):
    if y <= 0 or y >= 1:
        return 0.002
    body = 0.36 * (math.sin(math.pi * y ** 0.62)) ** 0.85
    return max(0.004, body * (0.94 + 0.06 * (1 - (y * 17) % 1)))


OAK_VEINS = [((0, 0), (0, 0.98))] + [((0, 0.08 + k * 0.2), (s * 0.3, 0.2 + k * 0.215)) for k in range(4) for s in (-1, 1)]
BIRCH_VEINS = [((0, 0), (0, 0.98))] + [((0, 0.06 + k * 0.12), (s * 0.3 * (1 - k * 0.1), 0.22 + k * 0.125)) for k in range(6) for s in (-1, 1)]
BARK = (0.085, 0.055, 0.036)


def spray(kind):
    """A branch end seen from its best side: a stem from the bottom centre, side twigs, and leaves turned to the light."""
    b = Builder()
    size = {'maple': 0.155, 'oak': 0.19, 'birch': 0.105}[kind]
    twigs = {'maple': 9, 'oak': 9, 'birch': 13}[kind]
    per = {'maple': 6, 'oak': 6, 'birch': 8}[kind]
    lean = rnd.uniform(-0.1, 0.1)
    stem = [Vector((lean * t * t + 0.02 * math.sin(t * 7 + lean * 40), 0, 0.88 * t)) for t in [i / 12 for i in range(13)]]
    b.tube(stem, [0.009 * (1 - 0.8 * i / 12) for i in range(13)], BARK)
    ends = []
    for k in range(twigs):
        t = 0.16 + 0.84 * k / (twigs - 1)
        base = stem[min(12, int(t * 12))]
        side = 1 if k % 2 else -1
        reach = (0.44 * (1 - 0.62 * t) + 0.05) * rnd.uniform(0.8, 1.1)
        angle = side * rnd.uniform(0.75, 1.25) * (1 - 0.7 * t)
        pts = [base + Vector((math.sin(angle) * reach * s, rnd.uniform(-0.03, 0.03) * s, math.cos(angle) * reach * s * 0.75 - 0.1 * s * s)) for s in [i / 6 for i in range(7)]]
        b.tube(pts, [0.0042 * (1 - 0.7 * i / 6) for i in range(7)], BARK)
        ends += [(pts, side, m) for m in range(per)]
    for pts, side, m in ends:
        s = 0.18 + 0.82 * (m + rnd.random() * 0.6) / per
        at = pts[min(6, int(s * 6))]
        turn = rnd.uniform(-1.2, 1.2) + math.pi * rnd.choice((0.72, 0.9, 1.1, 1.28, 0.2, -0.2))
        tip = Matrix.Rotation(rnd.uniform(-0.75, 0.75), 4, 'X') @ Matrix.Rotation(rnd.uniform(-0.75, 0.75), 4, 'Z')
        stalk = Vector((math.sin(turn), 0, math.cos(turn))) * size * 0.35
        depth = rnd.uniform(-0.07, 0.07)
        place = Matrix.Translation(at + stalk + Vector((0, depth, 0))) @ tip @ Matrix.Rotation(turn, 4, 'Y') @ Matrix.Rotation(math.pi / 2, 4, 'X')
        b.tube([at, at + stalk * 0.5, at + stalk + Vector((0, depth, 0))], [0.0016, 0.0013, 0.0012], (0.2, 0.08, 0.04))
        real = size * rnd.uniform(0.72, 1.12)
        if kind == 'maple':
            maple_leaf(b, place, real)
        elif kind == 'oak':
            strip_leaf(b, place, real, oak_width, OAK_VEINS)
        else:
            strip_leaf(b, place, real, birch_width, BIRCH_VEINS, rows_n=60)
    return b.object(kind)


def frond():
    """One bracken frond, bronze at the tips the way October leaves it."""
    b = Builder()
    bend = rnd.uniform(-0.08, 0.08)
    age = rnd.uniform(0.15, 0.8)
    spine = [Vector((bend * t * t, 0, 0.97 * t)) for t in [i / 24 for i in range(25)]]
    b.tube(spine, [0.006 * (1 - 0.85 * i / 24) for i in range(25)], (0.16, 0.13, 0.045))
    for k in range(6, 24, 2):
        t = k / 24
        length = 0.5 * (1 - t) ** 0.75 * rnd.uniform(0.86, 1.08) + 0.02
        for side in (-1, 1):
            rise = 0.32 + 0.55 * t + rnd.uniform(-0.07, 0.07)
            along = Vector((side * math.cos(rise), 0, math.sin(rise)))
            base = spine[k]
            leaflets = max(3, int(length * 34))
            b.tube([base, base + along * length], [0.0018, 0.0006], (0.2, 0.15, 0.05))
            for j in range(leaflets):
                u = (j + 0.6) / leaflets
                for s in (-1, 1):
                    leaf = 0.058 * (1 - u) ** 0.6 * min(1, length * 5) + 0.008
                    turn = math.atan2(along.x, along.z) + s * 1.15
                    old = min(1, max(0, age * 0.7 + u * 0.35 + rnd.uniform(-0.25, 0.25)))
                    tone = mix((0.105, 0.17, 0.035), (0.36, 0.17, 0.045), old)
                    tone = tuple(c * rnd.uniform(0.8, 1.15) for c in tone)
                    place = Matrix.Translation(base + along * length * u + Vector((0, rnd.uniform(-0.004, 0.004), 0))) @ Matrix.Rotation(rnd.uniform(-0.3, 0.3), 4, 'Z') @ Matrix.Rotation(turn, 4, 'Y') @ Matrix.Rotation(math.pi / 2, 4, 'X')
                    strip_leaf(b, place, leaf, lambda y: 0.004 + 0.17 * math.sin(math.pi * min(1, y * 0.9 + 0.1)) ** 0.7, [((0, 0), (0, 1))], tone, 8, 4)
    return b.object('frond')


def scanned(name, pick):
    bpy.ops.import_scene.gltf(filepath=os.path.join(SCANS, name, name + '.gltf'))
    meshes = sorted((o for o in scene.objects if o.type == 'MESH'), key=lambda o: o.name)
    chosen = [o for o in meshes if pick(o.name)]
    for o in meshes:
        o.location = (0, 0, 0)
        if o not in chosen:
            bpy.data.objects.remove(o)
    return chosen


def views():
    """(object, turn about its stem) of the four cards."""
    if KIND == 'fir':
        a, b, c = scanned('fir_sapling', lambda n: True)
        return [(a, 0.0), (b, 0.6), (c, 0.0), (a, 1.7)]
    if KIND == 'grass':
        chosen = scanned('grass_medium_02', lambda n: n[-1] in 'cde')
        c, d, e = chosen
        return [(e, 0.0), (d, 0.0), (e, 1.6), (c, 0.4)]
    if KIND == 'frond':
        return [(frond(), 0.0) for _ in range(4)]
    return [(spray(KIND), 0.0) for _ in range(4)]


def rewire(material, normals):
    """Shows the material's own colour, darkened only where leaves crowd together, or its normal toward the camera."""
    tree = material.node_tree
    nodes, links = tree.nodes, tree.links
    source = next((n for n in nodes if n.type == 'TEX_IMAGE' and n.image and 'diff' in n.image.name), None)
    for n in [n for n in nodes if n.name.startswith('card-') or n.type == 'OUTPUT_MATERIAL']:
        nodes.remove(n)

    def add(kind, name):
        n = nodes.new(kind)
        n.name = 'card-' + name
        return n
    out, glow = add('ShaderNodeOutputMaterial', 'out'), add('ShaderNodeEmission', 'glow')
    links.new(glow.outputs[0], out.inputs['Surface'])
    if normals:
        geo, turn = add('ShaderNodeNewGeometry', 'geo'), add('ShaderNodeVectorTransform', 'turn')
        turn.vector_type, turn.convert_from, turn.convert_to = 'NORMAL', 'WORLD', 'CAMERA'
        half = add('ShaderNodeVectorMath', 'half')
        half.operation = 'MULTIPLY_ADD'
        half.inputs[1].default_value = (0.5, 0.5, -0.5)
        half.inputs[2].default_value = (0.5, 0.5, 0.5)
        links.new(geo.outputs['Normal'], turn.inputs[0])
        links.new(turn.outputs[0], half.inputs[0])
        links.new(half.outputs[0], glow.inputs[0])
        return
    ao = add('ShaderNodeAmbientOcclusion', 'ao')
    ao.samples = 8
    ao.inputs['Distance'].default_value = 0.06
    lift = add('ShaderNodeMapRange', 'lift')
    lift.inputs['To Min'].default_value = 0.42
    links.new(ao.outputs['AO'], lift.inputs['Value'])
    dim = add('ShaderNodeVectorMath', 'dim')
    dim.operation = 'SCALE'
    links.new(lift.outputs[0], dim.inputs['Scale'])
    if source:
        links.new(source.outputs[0], dim.inputs[0])
    else:
        tone = add('ShaderNodeVertexColor', 'tone')
        tone.layer_name = 'tone'
        links.new(tone.outputs[0], dim.inputs[0])
    links.new(dim.outputs[0], glow.inputs[0])


prefs = bpy.context.preferences.addons['cycles'].preferences if 'cycles' in bpy.context.preferences.addons else None
scene.render.engine = 'CYCLES'
if prefs:
    for kind in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == kind
                scene.cycles.device = 'GPU'
                print('RENDERING ON', kind)
                break
        except TypeError:
            continue
scene.cycles.use_denoising = False
scene.render.film_transparent = True
scene.cycles.max_bounces = 1
scene.cycles.filter_width = 1.1
scene.render.resolution_x = scene.render.resolution_y = CELL
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.display_settings.display_device = 'sRGB'
cam = bpy.data.objects.new('card-camera', bpy.data.cameras.new('card-camera'))
scene.collection.objects.link(cam)
scene.camera = cam
cam.data.type = 'ORTHO'
cam.rotation_euler = (math.pi / 2, 0, 0)

os.makedirs(OUT, exist_ok=True)
cards = views()
for obj, _ in cards:
    obj.hide_render = True
for index, (obj, turn) in enumerate(cards):
    obj.hide_render = False
    obj.rotation_mode = 'XYZ'
    obj.rotation_euler = (obj.rotation_euler.x, 0, turn)
    bpy.context.view_layer.update()
    pts = [obj.matrix_world @ v.co for v in obj.data.vertices]
    low, high = min(p.z for p in pts), max(p.z for p in pts)
    span = max(high - low, 2 * max(abs(p.x - obj.location.x) for p in pts)) * 1.02
    cam.data.ortho_scale = span
    cam.location = (obj.location.x, -20, max(0, low) + span / 2 if KIND == 'grass' else low + span / 2)
    print('CARD', KIND, index, 'span', round(span, 3))
    for normals in (False, True):
        for m in obj.data.materials:
            m.use_nodes = True
            rewire(m, normals)
        scene.view_settings.view_transform = 'Raw' if normals else 'Standard'
        scene.cycles.samples = 24 if not normals else 16
        scene.render.filepath = os.path.join(OUT, f'{KIND}-{index}-{"normal" if normals else "color"}.png')
        bpy.ops.render.render(write_still=True)
    obj.hide_render = True
