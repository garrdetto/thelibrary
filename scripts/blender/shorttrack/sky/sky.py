"""Short Track Showdown: the day and night sky panoramas, run with Blender as a module (pip install bpy numpy opencv-python):

    python3 scripts/blender/shorttrack/sky/sky.py --out public/modules/shorttrack/sky [--width 4096] [--only day]

Blender's multiple-scattering sky gives the clear atmosphere for the module's sun, `clouds.c` (built here with gcc)
marches volumetric cumulus and cirrus through it, and the night adds stars. The equirect covers the zenith down to
V_BOTTOM; colours are stored as sqrt(radiance / PEAK) so 8 bits hold the bright clouds. next/render/panorama.ts reads them.
"""

import argparse
import math
import os
import subprocess
import sys
import tempfile

import bpy
import cv2
import numpy as np

SUN = np.array([78.0, 64.0, 34.0])
V_BOTTOM = 0.52
PEAK = {"day": 4.0, "night": 0.5}


def clear_sky(width):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    world = bpy.data.worlds.new("sky")
    scene.world = world
    world.use_nodes = True
    tree = world.node_tree
    sky = tree.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "MULTIPLE_SCATTERING"
    sky.sun_disc = False
    sky.sun_elevation = math.asin(SUN[1] / np.linalg.norm(SUN))
    sky.sun_rotation = 0
    sky.altitude = 250
    sky.air_density = 1.0
    sky.aerosol_density = 0.7
    sky.ozone_density = 1.4
    background = next(n for n in tree.nodes if n.type == "BACKGROUND")
    tree.links.new(sky.outputs[0], background.inputs[0])
    camera = bpy.data.cameras.new("pano")
    camera.type = "PANO"
    camera.panorama_type = "EQUIRECTANGULAR"
    rig = bpy.data.objects.new("pano", camera)
    rig.rotation_euler = (math.pi / 2, 0, 0)
    scene.collection.objects.link(rig)
    scene.camera = rig
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 1
    scene.render.resolution_x = width
    scene.render.resolution_y = width // 2
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_mode = "RGB"
    path = os.path.join(tempfile.gettempdir(), "clear-sky.exr")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = "Non-Color"
    pixels = np.empty(width * (width // 2) * image.channels, np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(width // 2, width, image.channels)[::-1, :, :3]
    brightest = int(np.argmax(cv2.GaussianBlur(pixels[: width // 4], (0, 0), 6).sum(2).max(0)))
    return np.roll(pixels, -brightest, axis=1).copy()


def stars(width, height, directions_y):
    rng = np.random.default_rng(5)
    layer = np.zeros((height, width, 3), np.float32)
    count = 5200
    y = np.arccos(rng.uniform(0.02, 1, count)) / math.pi / V_BOTTOM * height
    x = rng.uniform(0, width, count)
    power = rng.pareto(1.6, count) * 0.02 + 0.015
    tint = np.stack([rng.uniform(0.75, 1, count), rng.uniform(0.82, 1, count), np.ones(count)], 1)
    for i in range(count):
        stretch = 1 / max(0.08, math.sin(y[i] / height * V_BOTTOM * math.pi))
        value = (tint[i] * min(power[i], 0.6)).tolist()
        cv2.ellipse(layer, ((float(x[i]), float(y[i])), (1.2 * stretch, 1.2), 0), value, -1, cv2.LINE_AA)
    return cv2.GaussianBlur(layer, (0, 0), 0.6) * np.clip(directions_y * 5, 0, 1)[:, None, None]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--width", type=int, default=4096)
    parser.add_argument("--only", default="day,night")
    options = parser.parse_args(sys.argv[1:])
    here = os.path.dirname(os.path.abspath(__file__))
    work = tempfile.mkdtemp()
    tool = os.path.join(work, "clouds")
    subprocess.run(["gcc", "-O3", "-march=native", "-ffast-math", os.path.join(here, "clouds.c"), "-o", tool, "-lm", "-lpthread"], check=True)
    os.makedirs(options.out, exist_ok=True)
    width, height = options.width, round(options.width / 2 * V_BOTTOM)
    sun = SUN / np.linalg.norm(SUN)
    clear = clear_sky(1024)
    azimuth = math.atan2(sun[2], sun[0]) / (2 * math.pi) * width
    v = (np.arange(height) + 0.5) / height * V_BOTTOM
    up = np.cos(v * math.pi)
    u = (np.arange(width) + 0.5 - azimuth) / width % 1.0
    map_x = np.tile((u * 1024).astype(np.float32), (height, 1))
    map_y = np.tile(np.clip(v * 512 - 0.5, 0, 253).astype(np.float32)[:, None], (1, width))
    padded = np.concatenate([clear, clear[:, :2]], 1)
    day = cv2.remap(padded, map_x, map_y, cv2.INTER_LINEAR)
    scale = 1.0 / float(day[: height // 2].mean())
    day *= scale * 0.62
    for name in options.only.split(","):
        if name == "day":
            base, night, amount = day, 0, 1.25
        else:
            glow = np.exp(-np.clip(up, 0, 1) * 7)[:, None, None]
            base = np.array([0.0035, 0.0058, 0.0145], np.float32) * (1 - 0.35 * np.clip(up, 0, 1))[:, None, None] + glow * np.array([0.030, 0.022, 0.018], np.float32)
            base = np.broadcast_to(base, (height, width, 3)).copy() + stars(width, height, up)
            night, amount = 1, 0.8
        source, target = os.path.join(work, "in.raw"), os.path.join(work, "out.raw")
        base.astype(np.float32).tofile(source)
        subprocess.run([tool, str(width), str(height), str(V_BOTTOM), *(str(c) for c in sun), str(night), str(amount), source, target], check=True)
        sky = np.fromfile(target, np.float32).reshape(height, width, 3)
        horizon = int(height * 0.488 / V_BOTTOM)
        band = cv2.blur(np.concatenate([sky[horizon : horizon + 1]] * 3, 1), (width // 12, 1))[:, width : 2 * width]
        blend = np.clip((np.arange(height) - height * 0.462 / V_BOTTOM) / (height * 0.03), 0, 1)[:, None, None]
        sky = sky * (1 - blend) + band * blend
        noise = np.random.default_rng(3).uniform(-0.5, 0.5, sky.shape)
        coded = np.clip(np.sqrt(np.clip(sky / PEAK[name], 0, 1)) * 255 + noise, 0, 255).astype(np.uint8)
        cv2.imwrite(os.path.join(options.out, f"{name}.webp"), coded[:, :, ::-1], [cv2.IMWRITE_WEBP_QUALITY, 90])
        small = cv2.resize(coded, (width // 2, height // 2), interpolation=cv2.INTER_AREA)
        cv2.imwrite(os.path.join(options.out, f"{name}-low.webp"), small[:, :, ::-1], [cv2.IMWRITE_WEBP_QUALITY, 88])
        print(name, sky.mean((0, 1)), np.percentile(sky, 99))


main()
