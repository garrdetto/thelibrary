"""Short Track Showdown: tiling close-up detail maps modelled in Blender (pip install bpy numpy opencv-python):

    python3 scripts/blender/shorttrack/surfaces.py --out public/modules/shorttrack/surfaces [--only asphalt] [--size 1024]

Each surface is real geometry on a square tile that repeats at its edges (crushed stone in binder, pored concrete,
grass blades, dry clods), rendered from straight above with Cycles as albedo with ambient occlusion and as normals.
The maps are packed the way Babylon's detail map reads them: red albedo around 0.5, green normal y, blue roughness
(flat: these surfaces never shine), alpha normal x. next/render/surface.ts lists the tile sizes in metres (TILES).
"""

import argparse
import math
import os
import sys
import tempfile

import bpy
import cv2
import numpy as np

TILES = {"asphalt": 1.6, "concrete": 2.0, "grass": 1.2, "dirt": 2.2}
CONTRAST = {"asphalt": 0.15, "concrete": 0.075, "grass": 0.19, "dirt": 0.14}
ICO = None


def ico():
    t = (1 + 5 ** 0.5) / 2
    v = np.array([[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]], float)
    f = np.array([[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]])
    return v / np.linalg.norm(v[0]), f


def mesh(name, verts, faces, shade, smooth=False):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts.tolist(), [], faces.tolist())
    layer = data.color_attributes.new("shade", "FLOAT_COLOR", "POINT")
    colours = np.ones((len(verts), 4), np.float32)
    colours[:, :3] = shade[:, None]
    layer.data.foreach_set("color", colours.ravel())
    if smooth:
        data.shade_smooth()
    return data


def stones(rng, tile, count, low, high, sink, tone, spread, flat=0.75):
    v, f = ico()
    n = len(v)
    size = low + (high - low) * rng.random(count) ** 2.4
    pos = np.stack([rng.uniform(0, tile, count), rng.uniform(0, tile, count), size * (rng.random(count) * sink - sink * 0.55)], 1)
    q = rng.normal(size=(count, 4))
    q /= np.linalg.norm(q, axis=1)[:, None]
    w, x, y, z = q.T
    r = np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], 1).reshape(-1, 3, 3)
    shape = v[None] * rng.uniform(0.62, 1.15, (count, n, 1)) * rng.uniform(0.7, 1.2, (count, 1, 3))
    p = np.einsum("cij,cnj->cni", r, shape) * size[:, None, None]
    p[:, :, 2] *= flat
    p += pos[:, None]
    shade = np.repeat(np.clip(rng.normal(tone, spread, count), 0.05, 0.95), n)
    return p.reshape(-1, 3), (f[None] + (np.arange(count) * n)[:, None, None]).reshape(-1, 3), shade


def ground(rng, tile, cells, height, tone, octaves, spread):
    field = np.zeros((cells, cells), np.float32)
    for freq, amp in octaves:
        g = rng.random((freq, freq)).astype(np.float32)
        big = cv2.resize(np.tile(g, (3, 3)), (cells * 3, cells * 3), interpolation=cv2.INTER_CUBIC)
        field += amp * (big[cells : 2 * cells, cells : 2 * cells] - 0.5)
    lin = np.arange(cells + 1) / cells * tile
    yy, xx = np.meshgrid(lin, lin, indexing="ij")
    wrapped = np.pad(field, ((0, 1), (0, 1)), mode="wrap")
    verts = np.stack([xx, yy, wrapped * height], -1).reshape(-1, 3)
    i = np.arange(cells)
    a = (i[:, None] * (cells + 1) + i[None]).ravel()
    faces = np.stack([a, a + 1, a + cells + 2, a + cells + 1], 1)
    return verts, faces, np.clip(tone + spread * wrapped.ravel(), 0.03, 0.97)


def blades(rng, tile, count):
    base = np.stack([rng.uniform(0, tile, count), rng.uniform(0, tile, count), np.zeros(count)], 1)
    yaw, lean = rng.uniform(0, 2 * math.pi, count), rng.uniform(0.25, 1.15, count)
    tall, wide = rng.uniform(0.028, 0.062, count), rng.uniform(0.0016, 0.0032, count)
    d = np.stack([np.cos(yaw), np.sin(yaw), np.zeros(count)], 1)
    s = np.stack([-np.sin(yaw), np.cos(yaw), np.zeros(count)], 1)
    rows = []
    for t, k in [(0, 1), (0.35, 0.95), (0.7, 0.7), (1, 0.06)]:
        bend = lean * t
        mid = base + d * (tall * np.sin(bend) * t)[:, None] + np.array([0, 0, 1]) * (tall * np.cos(bend * 0.8) * t)[:, None]
        rows += [mid - s * (wide * k)[:, None], mid + s * (wide * k)[:, None]]
    verts = np.stack(rows, 1)
    face = np.array([[0, 1, 3, 2], [2, 3, 5, 4], [4, 5, 7, 6]])
    tone = np.where(rng.random(count) < 0.09, rng.uniform(0.62, 0.85, count), rng.normal(0.46, 0.09, count))
    along = np.array([0.45, 0.45, 0.8, 0.8, 1, 1, 1.12, 1.12])
    return verts.reshape(-1, 3), (face[None] + (np.arange(count) * 8)[:, None, None]).reshape(-1, 4), np.clip(tone[:, None] * along[None], 0.04, 0.95).ravel()


def build(name, tile):
    rng = np.random.default_rng({"asphalt": 3, "concrete": 5, "grass": 7, "dirt": 9}[name])
    if name == "asphalt":
        return [(*ground(rng, tile, 320, 0.0022, 0.20, [(9, 0.6), (40, 0.5), (160, 0.4)], 0.05), True), (*stones(rng, tile, 30000, 0.0032, 0.0088, 0.75, 0.42, 0.13, 0.62), False)]
    if name == "concrete":
        parts = [(*ground(rng, tile, 512, 0.0012, 0.52, [(5, 0.12), (22, 0.16), (90, 0.3), (256, 0.4)], 0.16), True)]
        return parts + [(*stones(rng, tile, 5200, 0.0016, 0.0052, 0.5, 0.40, 0.12, 0.3), False)]
    if name == "grass":
        return [(*ground(rng, tile, 200, 0.004, 0.10, [(12, 0.6), (60, 0.4)], 0.04), True), (*blades(rng, tile, 62000), False)]
    return [(*ground(rng, tile, 512, 0.012, 0.50, [(6, 0.5), (24, 0.35), (80, 0.25), (240, 0.18)], 0.13), True), (*stones(rng, tile, 7500, 0.002, 0.014, 0.8, 0.50, 0.10, 0.7), False)]


def emission(name, use_normal, distance):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    out, emit = tree.nodes.new("ShaderNodeOutputMaterial"), tree.nodes.new("ShaderNodeEmission")
    tree.links.new(emit.outputs[0], out.inputs[0])
    if use_normal:
        geo, scale, add = tree.nodes.new("ShaderNodeNewGeometry"), tree.nodes.new("ShaderNodeVectorMath"), tree.nodes.new("ShaderNodeVectorMath")
        scale.operation, add.operation = "SCALE", "ADD"
        scale.inputs["Scale"].default_value = 0.5
        add.inputs[1].default_value = (0.5, 0.5, 0.5)
        tree.links.new(geo.outputs["Normal"], scale.inputs[0])
        tree.links.new(scale.outputs[0], add.inputs[0])
        tree.links.new(add.outputs[0], emit.inputs[0])
    else:
        shade, ao, mix = tree.nodes.new("ShaderNodeAttribute"), tree.nodes.new("ShaderNodeAmbientOcclusion"), tree.nodes.new("ShaderNodeVectorMath")
        shade.attribute_name = "shade"
        ao.inputs["Distance"].default_value = distance
        ao.samples = 8
        mix.operation = "MULTIPLY"
        tree.links.new(shade.outputs["Color"], mix.inputs[0])
        tree.links.new(ao.outputs["Color"], mix.inputs[1])
        tree.links.new(mix.outputs[0], emit.inputs[0])
    return mat


def render(size, samples, material):
    scene = bpy.context.scene
    scene.view_layers[0].material_override = material
    scene.cycles.samples = samples
    path = os.path.join(tempfile.gettempdir(), "tile.exr")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(path, check_existing=False)
    image.colorspace_settings.name = "Non-Color"
    pixels = np.empty(size * size * image.channels, np.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    return pixels.reshape(size, size, -1)[::-1, :, :3]


def make(name, size, out):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene, tile = bpy.context.scene, TILES[name]
    for index, (verts, faces, shade, smooth) in enumerate(build(name, tile)):
        data = mesh(f"{name}{index}", verts, faces, shade.astype(np.float32), smooth)
        for ox in (-1, 0, 1):
            for oy in (-1, 0, 1):
                obj = bpy.data.objects.new(f"{name}{index}{ox}{oy}", data)
                obj.location = (ox * tile, oy * tile, 0)
                scene.collection.objects.link(obj)
    camera = bpy.data.cameras.new("top")
    camera.type = "ORTHO"
    camera.ortho_scale = tile
    rig = bpy.data.objects.new("top", camera)
    rig.location = (tile / 2, tile / 2, 1)
    scene.collection.objects.link(rig)
    scene.camera = rig
    scene.render.engine = "CYCLES"
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_mode = "RGB"
    scene.cycles.use_denoising = False
    albedo = render(size, 24, emission("albedo", False, 0.03 if name == "grass" else 0.012))[:, :, 1]
    normal = render(size, 24, emission("normal", True, 0)) * 2 - 1
    normal[:, :, 2] = np.maximum(normal[:, :, 2], 0.25)
    normal /= np.linalg.norm(normal, axis=2)[:, :, None]
    flat = albedo - (cv2.GaussianBlur(np.tile(albedo, (3, 3)), (0, 0), size / 5)[size : 2 * size, size : 2 * size] - albedo.mean()) * 0.6
    red = np.clip(0.5 + (flat - flat.mean()) / flat.std() * CONTRAST[name], 0.04, 0.98)
    red += 0.5 - red.mean()
    packed = np.stack([np.full_like(red, 0.5), normal[:, :, 1] * 0.5 + 0.5, red, normal[:, :, 0] * 0.5 + 0.5], 2)
    os.makedirs(out, exist_ok=True)
    coded = np.clip(packed * 255 + 0.5, 0, 255)
    coded[:, :, 3] = np.clip(np.round((coded[:, :, 3] - 128) / 8) * 8 + 128, 0, 255)
    cv2.imwrite(os.path.join(out, f"{name}.webp"), coded.astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 74])
    cv2.imwrite(os.path.join(tempfile.gettempdir(), f"preview-{name}.png"), np.hstack([np.repeat(red[:, :, None], 3, 2), normal[:, :, ::-1] * 0.5 + 0.5]) * 255)
    print(name, "albedo", red.min(), red.max(), "normal", np.abs(normal[:, :, :2]).mean())


parser = argparse.ArgumentParser()
parser.add_argument("--out", required=True)
parser.add_argument("--only", default=",".join(TILES))
parser.add_argument("--size", type=int, default=1024)
options = parser.parse_args(sys.argv[1:])
for surface in options.only.split(","):
    make(surface, options.size, options.out)
