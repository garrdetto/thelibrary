# Bakes Life Sim's forest floor in Blender: last year's oak, maple and aspen leaves, pine needles, twigs and acorns lying on
# scanned soil (Poly Haven "dirt", CC0, modules-src/quarry/assets-src/polyhaven), looked at from straight above. Whatever crosses one edge
# of the tile comes back in at the other, so it repeats without a seam.
#
#   blender -b --factory-startup -P scripts/lifesim-surfaces/forest_floor.py -- <repo> <out folder> [pixels]
#
# Writes four 16-bit linear pictures (colour, normal, height, ao) that scripts/lifesim-surfaces.mjs packs for the web.
import math
import sys

import bpy
import numpy as np

repo, out, *rest = sys.argv[sys.argv.index('--') + 1:]
PIXELS = int(rest[0]) if rest else 4096
TILE = 2.0
rng = np.random.default_rng(53949)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def outline(kind):
    """Half a leaf's edge as (along 0..1, out), mirrored later."""
    t = np.linspace(0, 1, 34)
    if kind == 'oak':
        lobes = 0.17 * np.sin(np.pi * t) ** 0.7 + 0.16 * np.sin(np.pi * t) ** 0.5 * (0.5 + 0.5 * np.sin(t * 2 * np.pi * 4.5 - 1.2)) * (0.55 + 0.6 * t)
        return t, lobes * np.clip((1 - t) * 9, 0, 1)
    if kind == 'maple':
        points = np.array([[0, 0], [.1, .2], [.12, .36], [.2, .28], [.27, .3], [.36, .52], [.42, .44], [.5, .5], [.52, .33], [.56, .2], [.66, .24], [.76, .17], [.8, .2], [.87, .08], [1, 0]])
        return points[:, 0], points[:, 1]
    return t, 0.43 * np.sin(np.pi * t ** 0.72) ** 0.85 * (1 + 0.05 * np.sin(t * 60))


def leaf_mesh(kind, size, rand):
    """One curled leaf: vertices, faces, and how near each vertex is to a vein."""
    along, half = outline(kind)
    cols = np.array([-1, -0.66, -0.33, 0, 0.33, 0.66, 1])
    xs = along[:, None].repeat(7, 1) - 0.5
    ys = half[:, None] * cols[None]
    curl, fold, wave = rand.uniform(0.05, 0.6), rand.uniform(-0.15, 0.4), rand.uniform(0, 6.28)
    zs = curl * (xs ** 2) * 0.5 + fold * np.abs(ys) * 0.55 + 0.03 * np.sin(xs * 9 + wave) * np.abs(cols[None]) + 0.02 * np.sin(ys * 17 + wave)
    vein = np.clip(1 - np.abs(cols[None]) * 3, 0, 1).repeat(len(along), 0)
    side = 0.5 + 0.5 * np.cos((xs * 9 - np.abs(ys) * 7) * 2 * np.pi)
    vein = np.maximum(vein, np.clip(side - 0.86, 0, 1) * 4)
    v = np.stack([xs, ys, zs], -1).reshape(-1, 3) * size
    n = 7
    faces = [(i * n + j, (i + 1) * n + j, (i + 1) * n + j + 1, i * n + j + 1) for i in range(len(along) - 1) for j in range(n - 1)]
    return v, np.array(faces), vein.reshape(-1)


def rod_mesh(length, radius, bend, rand, sides=5, rings=7):
    t = np.linspace(-0.5, 0.5, rings)
    path = np.stack([t * length, bend * length * (t ** 2) + rand.normal(0, abs(bend) * length * 0.12, rings), np.zeros(rings)], -1)
    a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    taper = 1 - 0.5 * (t + 0.5)
    v = np.concatenate([p + np.stack([np.zeros(sides), np.cos(a) * radius * k, np.sin(a) * radius * k], -1) for p, k in zip(path, taper)])
    faces = [(i * sides + j, (i + 1) * sides + j, (i + 1) * sides + (j + 1) % sides, i * sides + (j + 1) % sides) for i in range(rings - 1) for j in range(sides)]
    return v, np.array(faces), np.zeros(len(v))


verts, faces, colours, count = [], [], [], 0


def place(shape, x, y, z, yaw, tilt, colour, vein_colour):
    global count
    v, f, vein = shape
    cy, sy, ct, st = math.cos(yaw), math.sin(yaw), math.cos(tilt[0]), math.sin(tilt[0])
    r = v @ np.array([[1, 0, 0], [0, ct, st], [0, -st, ct]])
    c2, s2 = math.cos(tilt[1]), math.sin(tilt[1])
    r = r @ np.array([[c2, 0, -s2], [0, 1, 0], [s2, 0, c2]])
    r = r @ np.array([[cy, sy, 0], [-sy, cy, 0], [0, 0, 1]])
    r[:, 2] += z - min(0, r[:, 2].min() * 0.6)
    tint = colour[None] * (1 - vein[:, None]) + vein_colour[None] * vein[:, None]
    reach = np.abs(v).max()
    for dx in (-TILE, 0, TILE):
        for dy in (-TILE, 0, TILE):
            if not (-reach < x + dx < TILE + reach and -reach < y + dy < TILE + reach):
                continue
            verts.append(r + np.array([x + dx, y + dy, 0]))
            faces.append(f + count)
            colours.append(np.concatenate([tint, np.ones((len(tint), 1))], 1))
            count += len(v)


browns = np.array([[.27, .17, .095], [.24, .145, .078], [.32, .22, .13], [.21, .13, .075], [.35, .26, .165], [.27, .15, .078], [.26, .19, .125]])
for i in range(1500):
    kind = rng.choice(['oak', 'maple', 'aspen'], p=[.5, .26, .24])
    size = {'oak': rng.uniform(.09, .15), 'maple': rng.uniform(.08, .13), 'aspen': rng.uniform(.05, .08)}[kind]
    c = browns[rng.integers(len(browns))] * rng.uniform(.72, 1.22)
    place(leaf_mesh(kind, size, rng), rng.uniform(0, TILE), rng.uniform(0, TILE), .002 + .022 * (i / 1500) ** 1.2, rng.uniform(0, 6.283), rng.normal(0, .16, 2), c, c * rng.uniform(1.15, 1.5))
for i in range(9000):
    c = np.array([.36, .19, .08]) * rng.uniform(.55, 1.4)
    place(rod_mesh(rng.uniform(.05, .11), .0006, rng.uniform(-.5, .5), rng, 3, 5), rng.uniform(0, TILE), rng.uniform(0, TILE), rng.uniform(.002, .03), rng.uniform(0, 6.283), rng.normal(0, .1, 2), c, c)
for i in range(130):
    c = np.array([.17, .125, .09]) * rng.uniform(.6, 1.6)
    place(rod_mesh(rng.uniform(.06, .38), rng.uniform(.0015, .0055), rng.uniform(-.35, .35), rng, 7, 12), rng.uniform(0, TILE), rng.uniform(0, TILE), rng.uniform(.008, .03), rng.uniform(0, 6.283), rng.normal(0, .04, 2), c, c)

v = np.concatenate(verts)
f = np.concatenate([np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]) for q in faces])
mesh = bpy.data.meshes.new('litter')
mesh.vertices.add(len(v))
mesh.vertices.foreach_set('co', v.astype(np.float32).ravel())
mesh.loops.add(len(f) * 3)
mesh.loops.foreach_set('vertex_index', f.astype(np.int32).ravel())
mesh.polygons.add(len(f))
mesh.polygons.foreach_set('loop_start', np.arange(0, len(f) * 3, 3, dtype=np.int32))
mesh.update(calc_edges=True)
mesh.polygons.foreach_set('use_smooth', np.ones(len(f), dtype=bool))
layer = mesh.color_attributes.new('tint', 'FLOAT_COLOR', 'POINT')
layer.data.foreach_set('color', np.concatenate(colours).astype(np.float32).ravel())
litter = bpy.data.objects.new('litter', mesh)
scene.collection.objects.link(litter)

grid = 700
gx, gy = np.meshgrid(np.linspace(-.25, TILE + .25, grid), np.linspace(-.25, TILE + .25, grid))
image = bpy.data.images.load(f'{repo}/modules-src/quarry/assets-src/polyhaven/dirt_disp.jpg')
image.colorspace_settings.name = 'Non-Color'
px = np.empty(image.size[0] * image.size[1] * 4, dtype=np.float32)
image.pixels.foreach_get(px)
disp = px.reshape(image.size[1], image.size[0], 4)[..., 0]
u, w = np.mod(gx / TILE, 1), np.mod(gy / TILE, 1)
gz = (disp[(w * (disp.shape[0] - 1)).astype(int), (u * (disp.shape[1] - 1)).astype(int)] - .5) * .03
soil_mesh = bpy.data.meshes.new('soil')
cells = [(j * grid + i, j * grid + i + 1, (j + 1) * grid + i + 1, (j + 1) * grid + i) for j in range(grid - 1) for i in range(grid - 1)]
soil_mesh.from_pydata(np.stack([gx, gy, gz], -1).reshape(-1, 3).tolist(), [], cells)
soil_mesh.polygons.foreach_set('use_smooth', np.ones(len(cells), dtype=bool))
soil = bpy.data.objects.new('soil', soil_mesh)
scene.collection.objects.link(soil)


def material(name, what, ground):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    new = lambda kind: t.nodes.new(kind)
    glow, end = new('ShaderNodeEmission'), new('ShaderNodeOutputMaterial')
    t.links.new(glow.outputs[0], end.inputs[0])
    place_ = new('ShaderNodeNewGeometry')

    def picture(file, data):
        scale = new('ShaderNodeVectorMath')
        scale.operation = 'SCALE'
        scale.inputs[3].default_value = 1 / TILE
        t.links.new(place_.outputs['Position'], scale.inputs[0])
        node = new('ShaderNodeTexImage')
        node.image = bpy.data.images.load(f'{repo}/modules-src/quarry/assets-src/polyhaven/{file}.jpg', check_existing=True)
        node.image.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
        t.links.new(scale.outputs[0], node.inputs[0])
        return node

    if what == 'colour':
        if ground:
            t.links.new(picture('dirt_diff', False).outputs[0], glow.inputs[0])
        else:
            tint = new('ShaderNodeVertexColor')
            tint.layer_name = 'tint'
            noise = new('ShaderNodeTexNoise')
            noise.inputs['Scale'].default_value = 90
            noise.inputs['Detail'].default_value = 6
            ramp = new('ShaderNodeMapRange')
            ramp.inputs[1].default_value, ramp.inputs[2].default_value = .3, .7
            ramp.inputs[3].default_value, ramp.inputs[4].default_value = .72, 1.25
            t.links.new(place_.outputs['Position'], noise.inputs['Vector'])
            t.links.new(noise.outputs[0], ramp.inputs[0])
            mul = new('ShaderNodeVectorMath')
            mul.operation = 'SCALE'
            t.links.new(tint.outputs[0], mul.inputs[0])
            t.links.new(ramp.outputs[0], mul.inputs[3])
            t.links.new(mul.outputs[0], glow.inputs[0])
    elif what == 'normal':
        half = new('ShaderNodeVectorMath')
        half.operation = 'MULTIPLY_ADD'
        half.inputs[1].default_value = half.inputs[2].default_value = (.5, .5, .5)
        t.links.new(place_.outputs['Normal'], half.inputs[0])
        if ground:
            bump = new('ShaderNodeBump')
            bump.inputs['Distance'].default_value = .02
            t.links.new(picture('dirt_disp', True).outputs[0], bump.inputs['Height'])
            t.links.new(bump.outputs[0], half.inputs[0])
        t.links.new(half.outputs[0], glow.inputs[0])
    elif what == 'height':
        split, span = new('ShaderNodeSeparateXYZ'), new('ShaderNodeMapRange')
        span.inputs[1].default_value, span.inputs[2].default_value = -.02, .08
        t.links.new(place_.outputs['Position'], split.inputs[0])
        t.links.new(split.outputs[2], span.inputs[0])
        t.links.new(span.outputs[0], glow.inputs[0])
    else:
        ao = new('ShaderNodeAmbientOcclusion')
        ao.samples = 8
        ao.inputs['Distance'].default_value = .06
        t.links.new(ao.outputs['Color'], glow.inputs[0])
    return m


camera = bpy.data.objects.new('above', bpy.data.cameras.new('above'))
camera.data.type = 'ORTHO'
camera.data.ortho_scale = TILE
camera.location = (TILE / 2, TILE / 2, 3)
scene.collection.objects.link(camera)
scene.camera = camera
scene.render.engine = 'CYCLES'
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 1
scene.cycles.filter_width = 1.0
scene.render.resolution_x = scene.render.resolution_y = PIXELS
scene.render.threads_mode = 'FIXED'
scene.render.threads = 12
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.image_settings.color_depth = '16'
scene.view_settings.view_transform = 'Raw'
for what, samples in (('colour', 12), ('normal', 12), ('height', 6), ('ao', 14)):
    scene.cycles.samples = samples
    for thing, ground in ((litter, False), (soil, True)):
        thing.data.materials.clear()
        thing.data.materials.append(material(f'{what}-{ground}', what, ground))
    scene.render.filepath = f'{out}/{what}.png'
    bpy.ops.render.render(write_still=True)
    print('baked', what, flush=True)
