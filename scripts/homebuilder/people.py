"""Converts one Microsoft Rocketbox person (MIT licence) and its movements into Home Builder's person file, with Blender.

  blender -b --factory-startup --python scripts/homebuilder/people.py -- <source dir> <avatar.fbx> <f|m> <out dir> [--sheet]

Writes <out>/person.bin and <out>/{body,head,hair}-{color,normal}.png; --sheet also renders the person in a few poses.

person.bin, little-endian, in the engine's frame (metres, y up, the person facing +z, feet on y = 0):
  u32 magic 'HBP1', u32 bones, u32 parts, u32 clips, u32 roles, then the bone index of each role (ROLES, u32),
  bones:  i32 parent, f32 rest translation[3] (from the parent), f32 inverse bind matrix[12] (three rows)
  parts:  u32 vertices, u32 indices (one pair per part: body, head, hair)
  clips:  u32 frames, f32 frames per second, f32 stride (metres a loop covers), u32 loops
  per part: vertices (position f32x3, normal f32x3, uv f32x2, bones u8x4, weights u8x4), then indices u32
  per clip, per frame: pelvis position f32x3 (travel removed), then one rotation per bone (i16x4 x y z w, from its parent)
"""
import math
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector

ROLES = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'L Clavicle', 'L UpperArm', 'L Forearm', 'L Hand', 'R Clavicle',
         'R UpperArm', 'R Forearm', 'R Hand', 'L Thigh', 'L Calf', 'L Foot', 'L Toe0', 'R Thigh', 'R Calf', 'R Foot', 'R Toe0']
CLIPS = [('idle_breathe_01', True), ('walk_neutral_01', True), ('run_slow_01', True), ('turn_left_90', False), ('turn_right_90', False),
         ('idle_look_around_01', False)]
PARTS = ['body', 'head', 'opacity']
TO_ENGINE = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))


def open_fbx(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.fbx_import(filepath=str(path))
    return next(o for o in bpy.data.objects if o.type == 'ARMATURE')


def turn(matrix):
    return TO_ENGINE @ matrix.to_3x3().normalized() @ TO_ENGINE.transposed()


def place(vector):
    return TO_ENGINE @ Vector(vector)


def sample(path, names):
    """Per frame: the pelvis position and each bone's rotation from its parent, in the engine's frame."""
    armature = open_fbx(path)
    scene = bpy.context.scene
    first, last = (int(v) for v in armature.animation_data.action.frame_range)
    frames = []
    for frame in range(first, last + 1):
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        world = {}
        for name in names:
            bone = armature.pose.bones.get(name)
            if bone:
                world[name] = armature.matrix_world @ bone.matrix
        frames.append((place(world[names[0]].translation), {name: turn(m) for name, m in world.items()}))
    return frames, scene.render.fps


def main():
    args = sys.argv[sys.argv.index('--') + 1:]
    source, avatar, gender, out = Path(args[0]), args[1], args[2], Path(args[3])
    out.mkdir(parents=True, exist_ok=True)

    moves = {}
    armature = open_fbx(source / avatar)
    order = [b.name for b in armature.data.bones]
    face = {b.name for b in armature.data.bones if b.parent and 'Bip01 Head' in [p.name for p in b.parent_recursive]}
    names = [n for n in order if n not in face]
    parents = {b.name: (b.parent.name if b.parent else None) for b in armature.data.bones}
    for clip, _ in CLIPS:
        moves[clip] = sample(source / f'{gender}_{clip}.max.fbx', names)

    armature = open_fbx(source / avatar)
    bpy.context.view_layer.update()
    rest = {n: armature.matrix_world @ armature.data.bones[n].matrix_local for n in names}
    rest_turn = {n: turn(rest[n]) for n in names}
    rest_place = {n: place(rest[n].translation) for n in names}
    index = {n: i for i, n in enumerate(names)}
    mesh_object = next(o for o in bpy.data.objects if o.type == 'MESH')
    mesh = mesh_object.data
    groups = {g.index: g.name for g in mesh_object.vertex_groups}

    def owner(name):
        while name in face:
            name = parents[name]
        return index[name]

    materials = [next(i for i, m in enumerate(mesh.materials) if m.name.lower().endswith(part)) if any(m.name.lower().endswith(part) for m in mesh.materials) else -1 for part in PARTS]
    uv = mesh.uv_layers.active.data
    normals = mesh.corner_normals
    mesh.calc_loop_triangles()
    parts = [([], [], {}) for _ in PARTS]
    turn_mesh = (TO_ENGINE @ mesh_object.matrix_world.to_3x3().inverted().transposed())
    for triangle in mesh.loop_triangles:
        if triangle.material_index not in materials:
            continue
        vertices, indices, seen = parts[materials.index(triangle.material_index)]
        for loop in triangle.loops:
            v = mesh.loops[loop].vertex_index
            n = (turn_mesh @ Vector(normals[loop].vector)).normalized()
            t = uv[loop].uv
            key = (v, round(n.x, 3), round(n.y, 3), round(n.z, 3), round(t.x, 5), round(t.y, 5))
            if key not in seen:
                weights = {}
                for g in mesh.vertices[v].groups:
                    bone = owner(groups[g.group])
                    weights[bone] = weights.get(bone, 0) + g.weight
                top = sorted(weights.items(), key=lambda item: -item[1])[:4]
                total = sum(w for _, w in top) or 1
                shares = [round(w / total * 255) for _, w in top]
                shares[0] += 255 - sum(shares)
                joints = [b for b, _ in top] + [0] * (4 - len(top))
                shares += [0] * (4 - len(shares))
                p = place(mesh_object.matrix_world @ mesh.vertices[v].co)
                seen[key] = len(vertices)
                vertices.append(struct.pack('<8f4B4B', *p, *n, t.x, 1 - t.y, *joints, *shares))
            indices.append(seen[key])

    floor = min(struct.unpack_from('<f', v, 4)[0] for part in parts for v in part[0])
    hip = rest_place[names[0]].y - floor
    header = struct.pack('<IIIII', 0x31504248, len(names), len(PARTS), len(CLIPS), len(ROLES))
    header += b''.join(struct.pack('<I', index[f'Bip01 {role}']) for role in ROLES)
    for n in names:
        parent = parents[n]
        offset = rest_turn[parent].transposed() @ (rest_place[n] - rest_place[parent]) if parent else rest_place[n]
        inverse = rest_turn[n].transposed()
        move = -(inverse @ rest_place[n])
        rows = [value for r in range(3) for value in (*inverse[r], move[r])]
        header += struct.pack('<i3f12f', index[parent] if parent else -1, *offset, *rows)
    for vertices, indices, _ in parts:
        header += struct.pack('<II', len(vertices), len(indices))

    body = b''.join(b''.join(vertices) + struct.pack(f'<{len(indices)}I', *indices) for vertices, indices, _ in parts)
    standing = moves['idle_breathe_01'][0][0][0].y
    clip_info = b''
    poses = {}
    for clip, loops in CLIPS:
        frames, fps = moves[clip]
        travel = frames[-1][0] - frames[0][0]
        travel.y = 0
        if not loops:
            travel = Vector((0, 0, 0))
        scale = hip / standing
        clip_info += struct.pack('<IffI', len(frames), fps, travel.length * scale, 1 if loops else 0)
        poses[clip] = []
        previous = [None] * len(names)
        for i, (pelvis, turns) in enumerate(frames):
            t = i / max(len(frames) - 1, 1)
            at = (pelvis - travel * t) * scale
            body += struct.pack('<3f', *at)
            pose = {}
            for b, n in enumerate(names):
                parent = parents[n]
                full = turns.get(n)
                if full is None:
                    q = (rest_turn[parent].transposed() @ rest_turn[n]).to_quaternion() if parent else rest_turn[n].to_quaternion()
                else:
                    q = ((turns[parent].transposed() @ full) if parent else full).to_quaternion()
                if previous[b] and previous[b].dot(q) < 0:
                    q = -q
                previous[b] = q.copy()
                body += struct.pack('<4h', *(max(-32767, min(32767, round(v * 32767))) for v in (q.x, q.y, q.z, q.w)))
                pose[n] = q
            poses[clip].append((at, pose))
    (out / 'person.bin').write_bytes(header + clip_info + body)

    stem = avatar.replace('.fbx', '')
    prefix = mesh.materials[materials[0]].name.lower().removesuffix('_body')
    for part, name in zip(PARTS, ['body', 'head', 'hair']):
        for kind in ['color', 'normal']:
            path = source / f'{prefix}_{part}_{kind}.tga'
            if not path.exists():
                continue
            image = bpy.data.images.load(str(path))
            image.pixels[0]
            image.file_format = 'PNG'
            image.save(filepath=str(out / f'{name}-{kind}.png'))
    print('PERSON', stem, 'bones', len(names), 'hip', round(hip, 3), 'floor', round(floor, 3), 'vertices', [len(p[0]) for p in parts], 'bytes', (out / 'person.bin').stat().st_size)

    if '--sheet' in args:
        render(armature, mesh_object, names, parents, rest_turn, rest_place, poses, out)


def render(armature, mesh_object, names, parents, rest_turn, rest_place, poses, out):
    """Poses the person exactly as the engine will and renders it, to check the conversion."""
    scene = bpy.context.scene
    armature.animation_data_clear()
    for material in mesh_object.data.materials:
        part = next(p for p in PARTS if material.name.lower().endswith(p))
        name = 'hair' if part == 'opacity' else part
        material.use_nodes = True
        tree = material.node_tree
        tree.nodes.clear()
        shader = tree.nodes.new('ShaderNodeBsdfPrincipled')
        shader.inputs['Roughness'].default_value = 0.9
        shader.inputs['Specular IOR Level'].default_value = 0.0
        image = tree.nodes.new('ShaderNodeTexImage')
        image.image = bpy.data.images.load(str(out / f'{name}-color.png'))
        tree.links.new(image.outputs['Color'], shader.inputs['Base Color'])
        if name == 'hair':
            tree.links.new(image.outputs['Alpha'], shader.inputs['Alpha'])
        tree.links.new(shader.outputs[0], tree.nodes.new('ShaderNodeOutputMaterial').inputs[0])
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    scene.collection.objects.link(camera)
    camera.location = (2.4, -4.2, 1.25)
    camera.rotation_euler = (math.radians(87), 0, math.radians(30))
    camera.data.lens = 60
    scene.camera = camera
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3
    sun.rotation_euler = (math.radians(45), 0, math.radians(35))
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new('w')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[0].default_value = (0.8, 0.85, 0.9, 1)
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 260
    scene.render.resolution_y = 420
    back = TO_ENGINE.transposed()
    for shot, (clip, share) in enumerate([('idle_breathe_01', 0), ('walk_neutral_01', 0.0), ('walk_neutral_01', 0.3), ('walk_neutral_01', 0.6), ('run_slow_01', 0.3)]):
        frames = poses[clip]
        at, pose = frames[int(share * (len(frames) - 1))]
        turns, places = {}, {}
        for n in names:
            parent = parents[n]
            local = pose[n].to_matrix()
            turns[n] = turns[parent] @ local if parent else local
            places[n] = places[parent] + turns[parent] @ (rest_turn[parent].transposed() @ (rest_place[n] - rest_place[parent])) if parent else at
        inverse = armature.matrix_world.inverted()
        size = armature.matrix_world.to_scale().x
        for n in names:
            world = (back @ turns[n] @ TO_ENGINE).to_4x4()
            world.translation = back @ places[n]
            armature.pose.bones[n].matrix = inverse @ (world @ Matrix.Scale(size, 4))
            bpy.context.view_layer.update()
        scene.render.filepath = str(out / f'shot-{shot}.png')
        bpy.ops.render.render(write_still=True)


main()
