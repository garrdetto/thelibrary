"""The rigged deer and bear (`deer.rrs`, `bear.rrs`): Meshy's meshes kept whole and weighted to a quadruped skeleton of 27
joints, in two parts: `near` (smoothed one level) and `far` (as modelled). Joint heights and depths below are read off the side
view; each leg's own place comes from slicing the mesh at the joint's height, so a leg modelled mid-step keeps its true bend.
`systems/AnimalGait.ts` poses them."""

RIG_TREE = [
    ('body', None), ('loin', 'body'), ('pelvis', 'loin'), ('tail1', 'pelvis'), ('tail2', 'tail1'),
    ('chest', 'body'), ('neck1', 'chest'), ('neck2', 'neck1'), ('head', 'neck2'), ('earL', 'head'), ('earR', 'head'),
]
RIG_LEGS = {'F': ('scapula', 'upper', 'fore', 'cannon', 'hoof'), 'B': ('thigh', 'shin', 'hock', 'toe')}
RIG_PARENT = {'F': 'chest', 'B': 'pelvis'}

ANIMAL_RIGS = {
    'deer': {
        'trunk': {'body': (-0.1, 1.08), 'loin': (-0.22, 1.13), 'pelvis': (-0.42, 1.14), 'tail1': (-0.7, 1.17), 'tail2': (-0.775, 0.98),
                  'chest': (0.1, 1.09), 'neck1': (0.5, 1.09), 'neck2': (0.64, 1.28), 'head': (0.755, 1.49)},
        'ends': {'tail2': (-0.74, 0.74), 'head': (1.1, 1.42)},
        'ear': ((0.735, 1.6), 0.055, (0.72, 1.74), 0.15),
        'F': {'x': 0.13, 'fixed': {'scapula': (0.34, 1.16), 'upper': (0.48, 0.93), 'fore': (0.37, 0.77)}, 'slices': {'cannon': 0.42, 'hoof': 0.1}, 'tip': 0.075},
        'B': {'x': 0.12, 'fixed': {'thigh': (-0.5, 1.02), 'shin': (-0.36, 0.79)}, 'slices': {'hock': 0.56, 'toe': 0.1}, 'tip': 0.075},
    },
    'bear': {
        'trunk': {'body': (-0.1, 0.84), 'loin': (-0.2, 0.88), 'pelvis': (-0.4, 0.88), 'tail1': (-0.72, 0.84), 'tail2': (-0.78, 0.8),
                  'chest': (0.1, 0.86), 'neck1': (0.55, 0.9), 'neck2': (0.68, 0.93), 'head': (0.83, 0.94)},
        'ends': {'tail2': (-0.81, 0.74), 'head': (1.2, 0.8)},
        'ear': ((0.875, 1.05), 0.1, (0.9, 1.15), 0.19),
        'F': {'x': 0.2, 'fixed': {'scapula': (0.34, 0.99), 'upper': (0.47, 0.73), 'fore': (0.34, 0.5)}, 'slices': {'cannon': 0.15, 'hoof': 0.05}, 'tip': 0.13},
        'B': {'x': 0.19, 'fixed': {'thigh': (-0.54, 0.8), 'shin': (-0.45, 0.45)}, 'slices': {'hock': 0.13, 'toe': 0.045}, 'tip': 0.12},
    },
}


def slice_centre(points, side, front, mid_y, z, thick=0.03):
    near = [p for p in points if abs(p.z - z) < thick and (p.x > 0) == side and (p.y > mid_y) == front]
    if not near:
        raise RuntimeError('no leg at %.2f' % z)
    return Vector(((min(p.x for p in near) + max(p.x for p in near)) / 2, (min(p.y for p in near) + max(p.y for p in near)) / 2, z))


def shifted(spec, by):
    """The table's depths were read with the tail at -0.8; `orient_animal` may put it elsewhere."""
    move = lambda table: {k: (y + by, z) for k, (y, z) in table.items()}
    (ey, ez), ex, (ty, tz), tx = spec['ear']
    out = {'trunk': move(spec['trunk']), 'ends': move(spec['ends']), 'ear': ((ey + by, ez), ex, (ty + by, tz), tx)}
    for end in ('F', 'B'):
        out[end] = {**spec[end], 'fixed': move(spec[end]['fixed'])}
    return out


def straighten(bm):
    """Slides each cross-section sideways so shoulders, hips and neck share one middle line (the deer was modelled mid-turn)."""
    points = [v.co.copy() for v in bm.verts]
    middle = []
    for front, z in ((False, 0.5), (True, 0.42)):
        a, b = (slice_centre(points, side, front, 0.0, z, 0.05) for side in (True, False))
        middle.append(((a.y + b.y) / 2, (a.x + b.x) / 2))
    (y0, x0), (y1, x1) = middle
    for v in bm.verts:
        t = max(0.0, min(1.0, (v.co.y - y0) / (y1 - y0)))
        v.co.x -= lerp(x0, x1, t * t * (3 - 2 * t))


def animal_joints(bm, name):
    """[(joint, parent, head, tail)] in model space (x right, y forward, z up)."""
    spec = shifted(ANIMAL_RIGS[name], ANIMAL_SPECS[name]['tail'] + 0.8)
    points = [v.co.copy() for v in bm.verts]
    trunk = {}
    for joint, (y, z) in spec['trunk'].items():
        ring = [p for p in points if abs(p.y - y) < 0.05 and abs(p.z - z) < 0.12]
        x = (min(p.x for p in ring) + max(p.x for p in ring)) / 2 if ring and joint in ('neck1', 'neck2', 'head') else 0.0
        trunk[joint] = Vector((x, y, z))
    (ey, ez), ex, (ty, tz), tx = spec['ear']
    for joint, s in (('earL', 1), ('earR', -1)):
        trunk[joint] = trunk['head'] * 0 + Vector((trunk['head'].x + s * ex, ey, ez))
    out = []
    follow = {'body': 'chest', 'loin': 'pelvis', 'pelvis': 'tail1', 'tail1': 'tail2', 'chest': 'neck1', 'neck1': 'neck2', 'neck2': 'head'}
    for joint, parent in RIG_TREE:
        if joint in follow:
            tail = trunk[follow[joint]]
        elif joint.startswith('ear'):
            tail = Vector((trunk['head'].x + (1 if joint == 'earL' else -1) * tx, ty, tz))
        else:
            ey2, ez2 = spec['ends'][joint]
            tail = Vector((trunk[joint].x, ey2, ez2))
        out.append((joint, parent, trunk[joint], tail))
    for end in ('F', 'B'):
        leg = spec[end]
        for s, side in ((1, 'L'), (-1, 'R')):
            places = []
            for part in RIG_LEGS[end]:
                if part in leg['fixed']:
                    y, z = leg['fixed'][part]
                    places.append(Vector((s * leg['x'], y, z)))
                else:
                    places.append(slice_centre(points, s > 0, end == 'F', 0.0, leg['slices'][part]))
            if end == 'B':
                # The stifle sits as far ahead of the hock as the leg's own stance puts it.
                other = slice_centre(points, s < 0, False, 0.0, leg['slices']['hock'])
                places[1].y += (places[2].y - other.y) * 0.25
            tip = Vector((places[-1].x, places[-1].y + leg['tip'], 0.012))
            for i, part in enumerate(RIG_LEGS[end]):
                parent = RIG_PARENT[end] if i == 0 else RIG_LEGS[end][i - 1] + end + side
                out.append((part + end + side, parent, places[i], places[i + 1] if i + 1 < len(places) else tip))
    return out


def rig_weights(bm, joints):
    """Blender's bone-heat weights; a point no bone reaches takes the nearest one."""
    me = bpy.data.meshes.new('rigged')
    bm.to_mesh(me)
    obj = bpy.data.objects.new('rigged', me)
    bpy.context.scene.collection.objects.link(obj)
    arm = bpy.data.armatures.new('rig')
    rig = bpy.data.objects.new('rig', arm)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, _, head, tail in joints:
        b = arm.edit_bones.new(name)
        b.head, b.tail = head, tail
    for name, parent, _, _ in joints:
        if parent:
            arm.edit_bones[name].parent = arm.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    index = {g.index: [j[0] for j in joints].index(g.name) for g in obj.vertex_groups}
    weights, lost = [], 0
    for v in obj.data.vertices:
        tally = [(index[g.group], g.weight) for g in v.groups if g.weight > 0.004]
        if not tally:
            lost += 1

            def away(j):
                a, b = j[2], j[3]
                t = max(0.0, min(1.0, (v.co - a).dot(b - a) / max(1e-9, (b - a).length_squared)))
                return (a + (b - a) * t - v.co).length
            tally = [(min(range(len(joints)), key=lambda k: away(joints[k])), 1.0)]
        weights.append(dict(tally))
    print('  weights: %d points, %d by distance' % (len(weights), lost))
    return weights


def relax_weights(bm, weights, turns):
    """Spreads each weight a little to its neighbors, so skin over a joint bends as a curve."""
    bm.verts.ensure_lookup_table()
    for _ in range(turns):
        fresh = []
        for v in bm.verts:
            tally = {j: w * 0.5 for j, w in weights[v.index].items()}
            around = [e.other_vert(v).index for e in v.link_edges]
            for i in around:
                for j, w in weights[i].items():
                    tally[j] = tally.get(j, 0.0) + w * 0.5 / len(around)
            fresh.append(tally)
        weights = fresh
    return weights


def top_four(weights):
    out = []
    for tally in weights:
        top = sorted(tally.items(), key=lambda kv: -kv[1])[:4]
        total = sum(w for _, w in top) or 1.0
        out.append([(j, w / total) for j, w in top])
    return out


def smoothed(bm, weights, count):
    """One level of Catmull-Clark with the weights carried along."""
    me = bpy.data.meshes.new('smooth')
    bm.to_mesh(me)
    obj = bpy.data.objects.new('smooth', me)
    bpy.context.scene.collection.objects.link(obj)
    for j in range(count):
        obj.vertex_groups.new(name=str(j))
    for i, tally in enumerate(weights):
        for j, w in tally.items():
            obj.vertex_groups[j].add([i], w, 'REPLACE')
    mod = obj.modifiers.new('s', 'SUBSURF')
    mod.levels = mod.render_levels = 1
    mod.uv_smooth = 'PRESERVE_BOUNDARIES'
    dg = bpy.context.evaluated_depsgraph_get()
    done = obj.evaluated_get(dg).to_mesh()
    fine = bmesh.new()
    fine.from_mesh(done)
    layer = fine.verts.layers.deform.verify()
    fine.verts.ensure_lookup_table()
    fine.normal_update()
    return fine, [dict(v[layer].items()) or {0: 1.0} for v in fine.verts]


def build_rigged_animal(name):
    src = meshy_source(name)
    if not src:
        return
    bm, image = import_meshy(src)
    orient_animal(bm, ANIMAL_SPECS[name])
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-5)
    straighten(bm)
    bm.verts.index_update()
    bm.verts.ensure_lookup_table()
    bm.normal_update()
    joints = animal_joints(bm, name)
    order = [j[0] for j in joints]
    heads = {j[0]: j[2] for j in joints}
    weights = relax_weights(bm, rig_weights(bm, joints), 2)
    fine, fine_weights = smoothed(bm, weights, len(joints))
    fine.faces.index_update()
    parts = []
    for label, mesh, w in (('near', fine, fine_weights), ('far', bm, weights)):
        part = skinned_part(mesh, top_four(w))
        part['name'], part['material'] = label, 'tex:' + name
        part['tris'] = [(a, c, b) for a, b, c in part['tris']]
        parts.append(part)
    header = []
    for joint, parent, head, tail in joints:
        rest = head - heads[parent] if parent else head
        header.append({'name': joint, 'parent': order.index(parent) if parent else -1, 'rest': [round(rest.x, 5), round(rest.z, 5), round(rest.y, 5)],
                       'bind': [round(head.x, 5), round(head.z, 5), round(head.y, 5)], 'ref': [0, 0, 0, 1]})
    write_skinned(name, header, parts, [], {'tips': {j[0]: [round(j[3].x, 4), round(j[3].z, 4), round(j[3].y, 4)] for j in joints if j[0].startswith(('hoof', 'toe', 'head'))}}, {})
    if image is not None:
        save_variant_texture(name, image, 2048)


def build_deer():
    build_rigged_animal('deer')


def build_bear():
    build_rigged_animal('bear')
