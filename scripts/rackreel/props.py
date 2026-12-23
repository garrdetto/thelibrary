"""Turns scanned rocks, a fallen trunk and a stump into Rack & Reel models: each is thinned to a triangle budget with its texture layout kept,
stood on the ground, and written as `.rrm` with a baked ground shade. The scans' own colour and normal maps carry the fine detail.

  blender -b --factory-startup -P scripts/rackreel/props.py -- <scans dir> <models dir>
"""
import gzip
import json
import math
import os
import struct
import sys

import bpy

SCANS, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
# model: (scan, object suffix, triangles, longest side in metres, how deep it sits)
PROPS = {
    'rock-a': ('rock_moss_set_01', 'rock01', 1500, 2.5, 0.12),
    'rock-b': ('rock_moss_set_01', 'rock03', 1200, 1.7, 0.1),
    'rock-c': ('rock_moss_set_01', 'rock04', 1400, 1.9, 0.12),
    'rock-d': ('rock_moss_set_01', 'rock05', 1500, 2.4, 0.12),
    'log-a': ('dead_tree_trunk_02', '', 2600, 5.2, 0.12),
    'stump-a': ('tree_stump_01', '', 2200, 1.3, 0.05),
}


def write(path, part, positions, normals, colors, uvs, indices):
    n = len(positions)
    wide = n > 65535
    head = math.ceil(n * 15 / 4) * 4
    data = bytearray(head)
    for i, p in enumerate(positions):
        struct.pack_into('<3f', data, i * 12, *p)
        struct.pack_into('<3b', data, n * 12 + i * 3, *(max(-127, min(127, round(c * 127))) for c in normals[i]))
    for c in colors:
        data += bytes((*(max(0, min(255, round(v * 255))) for v in c), 255))
    for uv in uvs:
        data += struct.pack('<2f', *uv)
    data += struct.pack(f'<{len(indices)}{"I" if wide else "H"}', *indices)
    while len(data) % 4:
        data += b'\0'
    header = json.dumps({'parts': [{'name': part, 'pivot': [0, 0, 0], 'vertices': n, 'indices': len(indices), 'wide': wide, 'offset': 0, 'bytes': len(data), 'uv': True, 'material': 'scan'}]})
    header += ' ' * (-len(header) % 4)
    with open(path, 'wb') as f:
        f.write(gzip.compress(b'RRM1' + struct.pack('<I', len(header)) + header.encode() + data, 9, mtime=0))


for name, (scan, suffix, budget, size, sink) in PROPS.items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(SCANS, scan, scan + '.gltf'))
    obj = next(o for o in bpy.context.scene.objects if o.type == 'MESH' and o.name.endswith(suffix))
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    before = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    mod = obj.modifiers.new('thin', 'DECIMATE')
    mod.ratio = min(1, budget / before)
    bpy.ops.object.modifier_apply(modifier='thin')
    mesh = obj.data
    mesh.calc_loop_triangles()
    turn = obj.matrix_world.to_3x3()
    world = [obj.matrix_world @ v.co for v in mesh.vertices]
    low = [min(p[k] for p in world) for k in range(3)]
    high = [max(p[k] for p in world) for k in range(3)]
    scale = size / max(high[k] - low[k] for k in range(3))
    mid = [(low[k] + high[k]) / 2 for k in range(3)]
    tall = (high[2] - low[2]) * scale
    uv = mesh.uv_layers.active.data
    seen, positions, normals, colors, uvs, indices = {}, [], [], [], [], []
    for tri in mesh.loop_triangles:
        for loop, vert in zip(tri.loops, tri.vertices):
            t = uv[loop].uv
            normal = (turn @ mesh.corner_normals[loop].vector).normalized()
            key = (vert, round(t.x, 5), round(t.y, 5), round(normal.x, 2), round(normal.y, 2), round(normal.z, 2))
            if key not in seen:
                seen[key] = len(positions)
                p = world[vert]
                y = (p.z - low[2]) * scale - sink * tall
                positions.append(((p.x - mid[0]) * scale, y, (p.y - mid[1]) * scale))
                normals.append((normal.x, normal.z, normal.y))
                shade = min(1, 0.5 + 0.5 * max(0, y) / (0.3 * tall)) * (0.8 + 0.2 * max(0, normal.z))
                colors.append((shade, shade, shade))
                uvs.append((t.x, 1 - t.y))
            indices.append(seen[key])
    write(os.path.join(OUT, name + '.rrm'), {'l': 'log', 's': 'log'}.get(name[0], 'rock'), positions, normals, colors, uvs, indices)
    print('PROP', name, len(indices) // 3, 'triangles', len(positions), 'vertices, height', round(tall, 2))
