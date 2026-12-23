"""Short Track Showdown: the wooded horizon, run with Blender as a module (pip install bpy numpy opencv-python):

    python3 scripts/blender/shorttrack/treeline.py --out public/modules/shorttrack/sky [--width 8192] [--samples 48]

Plants the module's own pines and oaks (assets-src/models/shorttrack/dells_woods.glb) on three rings of rolling hills
round the track and renders them once as a panorama strip with alpha, lit by the module's sun and hazed with distance.
The strip spans LAT_MIN to LAT_MAX degrees above eye level; modules-src/shorttrack/venue.js wraps it round the scene
with column 0 towards +x and columns running towards +z, the same way as the sky pictures.
"""

import argparse
import math
import os
import random
import sys
import tempfile

import bpy
import cv2
import numpy as np
from mathutils import Vector

LAT_MIN, LAT_MAX = -1.0, 10.25
SUN = (78.0, 64.0, 34.0)
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
RINGS = [(330, 460, 2600, 4, 9), (560, 860, 5200, 24, 26), (1300, 2100, 7000, 118, 95)]


def to_blender(x, y, z):
    return Vector((x, -z, y))


def hill(angle, base, swell):
    return base + swell * (0.5 + 0.5 * math.sin(angle * 3 + base) * math.cos(angle * 5 + 1.3) + 0.22 * math.sin(angle * 11 + base * 2))


def land(ring, r, t):
    return t if ring else min(1, max(0, (r - RINGS[0][0] + 60) / (RINGS[0][1] - RINGS[0][0] + 120)))


def hazed(material):
    tree = material.node_tree
    out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    source = out.inputs["Surface"].links[0].from_socket
    camera, scale, power, mix, haze = (tree.nodes.new(t) for t in ("ShaderNodeCameraData", "ShaderNodeMath", "ShaderNodeMath", "ShaderNodeMixShader", "ShaderNodeEmission"))
    scale.operation, scale.inputs[1].default_value = "DIVIDE", -5200
    power.operation, power.inputs[0].default_value = "POWER", math.e
    haze.inputs["Color"].default_value = (0.50, 0.68, 0.90, 1)
    haze.inputs["Strength"].default_value = 0.8
    tree.links.new(camera.outputs["View Distance"], scale.inputs[0])
    tree.links.new(scale.outputs[0], power.inputs[1])
    tree.links.new(power.outputs[0], mix.inputs[0])
    tree.links.new(haze.outputs[0], mix.inputs[1])
    tree.links.new(source, mix.inputs[2])
    clear, opaque = tree.nodes.new("ShaderNodeBsdfTransparent"), next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if opaque and opaque.inputs["Alpha"].is_linked:
        cut = tree.nodes.new("ShaderNodeMixShader")
        tree.links.new(opaque.inputs["Alpha"].links[0].from_socket, cut.inputs[0])
        tree.links.new(clear.outputs[0], cut.inputs[1])
        tree.links.new(mix.outputs[0], cut.inputs[2])
        tree.links.new(cut.outputs[0], out.inputs["Surface"])
    else:
        tree.links.new(mix.outputs[0], out.inputs["Surface"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--width", type=int, default=8192)
    parser.add_argument("--samples", type=int, default=48)
    options = parser.parse_args(sys.argv[1:])
    random.seed(11)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, "assets-src/models/shorttrack/dells_woods.glb"))
    trees = {}
    for root in [o for o in scene.objects if o.parent is None]:
        parts = [o for o in [root, *root.children_recursive] if o.type == "MESH"]
        if not root.name.startswith("Far_") and parts:
            trees[root.name] = [(o.data, o.matrix_world.copy()) for o in parts]
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj)
    kinds = [k for k in sorted(trees)]
    near = {}
    for name in kinds:
        group = bpy.data.collections.new(name)
        for data, matrix in trees[name]:
            o = bpy.data.objects.new(name, data)
            o.matrix_world = matrix
            group.objects.link(o)
        near[name] = group
    soil = bpy.data.materials.new("soil")
    soil.use_nodes = True
    next(n for n in soil.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (0.045, 0.075, 0.022, 1)
    for ring, (r0, r1, count, base, swell) in enumerate(RINGS):
        steps, rows, verts, faces = 720, 10 if ring else 24, [], []
        for j in range(rows + 1):
            for i in range(steps):
                a, t = i / steps * 2 * math.pi, j / rows
                r = (r0 - 60 if ring else 12) + (r1 + 60 - (r0 if ring else 72)) * t
                verts.append(to_blender(math.cos(a) * r, hill(a, base, swell) * land(ring, r, t) - 2.5 * (1 - land(ring, r, t)), math.sin(a) * r))
        for j in range(rows):
            for i in range(steps):
                k, n = j * steps, (i + 1) % steps
                faces.append((k + i, k + n, k + steps + n, k + steps + i))
        data = bpy.data.meshes.new(f"land{ring}")
        data.from_pydata([tuple(v) for v in verts], [], faces)
        data.materials.append(soil)
        data.shade_smooth()
        scene.collection.objects.link(bpy.data.objects.new(f"land{ring}", data))
        for _ in range(count):
            a, t = random.uniform(0, 2 * math.pi), random.random() ** 1.4
            grove = math.sin(a * 23 + ring) + math.sin(a * 9 + 2) * 0.8 + math.sin(t * 7 + a * 31)
            if ring < 1 and grove < -0.9:
                continue
            r, reach = r0 + (r1 - r0) * t, (r1 + 60 - (r0 - 60))
            u = (r - r0 + 60) / reach
            o = bpy.data.objects.new("tree", None)
            o.instance_type, o.instance_collection = "COLLECTION", near[kinds[(3 if grove > 0.4 else 0) + random.randrange(3)]]
            o.location = to_blender(math.cos(a) * r, hill(a, base, swell) * u - 2.5 * (1 - u) - 0.4, math.sin(a) * r)
            size = random.uniform(0.75, 1.25) * (1 + ring * 0.45)
            o.scale, o.rotation_euler = (size, size, size * random.uniform(0.9, 1.15)), (0, 0, random.uniform(0, 6.28))
            scene.collection.objects.link(o)
    for material in bpy.data.materials:
        if material.use_nodes and any(n.type == "OUTPUT_MATERIAL" and n.inputs["Surface"].is_linked for n in material.node_tree.nodes):
            hazed(material)
    light = bpy.data.lights.new("sun", "SUN")
    light.energy, light.color, light.angle = 7.5, (1, 0.88, 0.72), 0.02
    lamp = bpy.data.objects.new("sun", light)
    lamp.rotation_euler = to_blender(*SUN).to_track_quat("Z", "Y").to_euler()
    scene.collection.objects.link(lamp)
    world = bpy.data.worlds.new("world")
    scene.world = world
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value, background.inputs[1].default_value = (0.52, 0.68, 0.95, 1), 0.9
    camera = bpy.data.cameras.new("pano")
    camera.type, camera.panorama_type = "PANO", "EQUIRECTANGULAR"
    camera.latitude_min, camera.latitude_max = math.radians(LAT_MIN), math.radians(LAT_MAX)
    camera.longitude_min, camera.longitude_max = -math.pi, math.pi
    camera.clip_end = 5000
    rig = bpy.data.objects.new("pano", camera)
    rig.location, rig.rotation_euler = (0, 0, 7), (math.pi / 2, 0, math.pi / 2)
    scene.collection.objects.link(rig)
    scene.camera = rig
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.max_bounces, scene.cycles.transparent_max_bounces = options.samples, 2, 24
    scene.cycles.use_denoising = False
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = options.width, round(options.width * (LAT_MAX - LAT_MIN) / 360)
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"
    scene.render.filepath = os.path.join(tempfile.gettempdir(), "treeline.png")
    bpy.ops.render.render(write_still=True)
    strip = cv2.imread(scene.render.filepath, -1)
    height, width = 256, options.width
    strip = cv2.resize(strip, (width, height), interpolation=cv2.INTER_AREA)
    solid, spread = strip[:, :, 3:4] > 40, strip[:, :, :3].astype(np.float32) * (strip[:, :, 3:4] > 40)
    weight = solid.astype(np.float32)
    blur, total = cv2.blur(spread, (31, 31)), cv2.blur(weight, (31, 31))
    fill = blur / np.maximum(total[:, :, None] if total.ndim == 2 else total, 1e-3)
    strip[:, :, :3] = np.where(solid, strip[:, :, :3], np.clip(fill, 0, 255).astype(np.uint8))
    os.makedirs(options.out, exist_ok=True)
    cv2.imwrite(os.path.join(options.out, "treeline.webp"), strip, [cv2.IMWRITE_WEBP_QUALITY, 86])
    cv2.imwrite(os.path.join(options.out, "treeline-low.webp"), cv2.resize(strip, (width // 2, height // 2), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 86])


main()
