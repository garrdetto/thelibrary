"""Hard-surface modelling for vehicles and gear: shapes with rolled edges, weighted normals, box-mapped texture coordinates in metres, and one mesh part
per joint and surface. The page dresses each part by its `surf:<kind>` tag (`world/SurfaceMaterials.ts`). Blender axes: x right, y forward, z up."""


def weighted_piece(bm, color, smooth=38.0, dense=None, grain=None):
    """Faces meeting under `smooth` degrees share normals weighted by area, so flats stay flat between rolled edges. `dense` caps edge length for baked shade."""
    if dense:
        for _ in range(4):
            long = [e for e in bm.edges if e.calc_length() > dense]
            if not long:
                break
            bmesh.ops.subdivide_edges(bm, edges=long, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges[:])
    bm.normal_update()
    limit = math.cos(math.radians(smooth))
    p = Piece()
    p.uv = []
    keep = {}
    paint = color if callable(color) else (lambda co, n: color)
    for f in bm.faces:
        fn = f.normal
        if fn.length < 0.5:
            continue
        ax = max(range(3), key=lambda k: abs(fn[k]))
        tri = []
        for v in f.verts:
            n = Vector((0, 0, 0))
            for g in v.link_faces:
                if g.normal.dot(fn) > limit:
                    n += g.normal * g.calc_area()
            n = n.normalized() if n.length > 1e-12 else fn
            key = (v.index if v.index >= 0 else id(v), ax, round(n.x, 2), round(n.y, 2), round(n.z, 2))
            at = keep.get(key)
            if at is None:
                at = keep[key] = len(p.pos)
                co = v.co
                p.pos.append(tuple(co))
                p.nor.append(tuple(n))
                p.col.append(tuple(paint(co, n)))
                along, across = (co.y, co.z) if ax == 0 else (co.x, co.z) if ax == 1 else (co.y, co.x)
                if grain == 'z' and ax != 2:
                    along, across = across, along
                p.uv.append((along, across))
            tri.append(at)
        p.tris.append(tuple(tri))
    bm.free()
    return p


def bake_even(model, samples=44):
    """Baked occlusion with the same rays for every vertex of a facing, evened between joined vertices, so large panels don't come out blotched."""
    verts, polys = [], []
    for pieces in model.parts.values():
        for p in pieces:
            base = len(verts)
            verts.extend(Vector(v) for v in p.pos)
            polys.extend((a + base, b + base, c + base) for a, b, c in p.tris)
    if model.ground:
        base = len(verts)
        verts.extend([Vector((-50, -50, -0.002)), Vector((50, -50, -0.002)), Vector((50, 50, -0.002)), Vector((-50, 50, -0.002))])
        polys.extend([(base, base + 1, base + 2), (base, base + 2, base + 3)])
    tree = BVHTree.FromPolygons(verts, polys, epsilon=0.0)
    ball = []
    for i in range(samples * 2):
        z = 1 - (2 * i + 1) / (samples * 2)
        a = i * 2.39996323
        ball.append(Vector((math.sqrt(1 - z * z) * math.cos(a), math.sqrt(1 - z * z) * math.sin(a), z)))
    reach = model.ao_dist
    for pieces in model.parts.values():
        for p in pieces:
            seen, shade_of = {}, [0.0] * len(p.pos)
            for i, (co, n) in enumerate(zip(p.pos, p.nor)):
                key = (round(co[0], 4), round(co[1], 4), round(co[2], 4), round(n[0], 1), round(n[1], 1), round(n[2], 1))
                if key not in seen:
                    nv = Vector(n)
                    origin = Vector(co) + nv * 0.004
                    hit = total = 0.0
                    for d in ball:
                        w = d.dot(nv)
                        if w <= 0.04:
                            continue
                        total += w
                        dist = tree.ray_cast(origin, d, reach)[3]
                        if dist is not None:
                            hit += w * (1.0 - dist / reach * 0.5)
                    seen[key] = hit / total if total else 0.0
                shade_of[i] = seen[key]
            near = [[] for _ in p.pos]
            for a, b, c in p.tris:
                near[a] += (b, c)
                near[b] += (a, c)
                near[c] += (a, b)
            for _ in range(2):
                shade_of = [(s * 2 + sum(shade_of[k] for k in near[i])) / (2 + len(near[i])) for i, s in enumerate(shade_of)]
            for i, s in enumerate(shade_of):
                ao = 1.0 - model.ao_strength * s
                p.col[i] = tuple(c * ao for c in p.col[i])


class Kit(Model):
    """A model whose parts are `<joint>` and `<joint>:<surface>`; the first surface given to a joint names it."""

    def __init__(self, name, **options):
        super().__init__(name, **options)
        self.joints = {}
        self.fine = True
        self.bake = bake_even

    def joint(self, name, pivot=(0, 0, 0), parent=None):
        self.joints[name] = [tuple(pivot), parent, None]

    def put(self, joint, surf, bm, color=(0.5, 0.5, 0.5), smooth=38.0, dense=None, grain=None):
        spec = self.joints.setdefault(joint, [(0, 0, 0), None, None])
        bm.verts.index_update()
        piece = weighted_piece(bm, color, smooth, dense, grain)
        if spec[2] is None:
            spec[2] = surf
        own = spec[2] == surf
        self.add(joint if own else '%s:%s' % (joint, surf), piece, pivot=spec[0], material='surf:' + surf, parent=spec[1] if own else joint)

    def both(self, joint, surf, make, color, **options):
        """`make(side)` for the right (1) and left (-1)."""
        for side in (1, -1):
            self.put(joint, surf, make(side), color, **options)


def outward(bm):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm


def bevel(bm, width, segs=2, angle=30.0):
    sharp = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(angle)]
    if sharp:
        bmesh.ops.bevel(bm, geom=sharp, offset=width, segments=segs, affect='EDGES', profile=0.5, clamp_overlap=True)
    return bm


def rbox(size, at=(0, 0, 0), r=0.006, segs=2, rot=None):
    bm = box(size, at, rot)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(r, min(size) * 0.45), segments=segs, affect='EDGES', profile=0.5)
    return bm


def prism(outline, depth, axis='x', at=0.0, r=0.004, segs=2):
    """A flat shape cut from sheet: outline points in the two other axes (y, z) / (x, z) / (x, y), centred on `at` along `axis`."""
    bm = new_bm()
    place = {'x': lambda u, v, w: (w, u, v), 'y': lambda u, v, w: (u, w, v), 'z': lambda u, v, w: (u, v, w)}[axis]
    a = [bm.verts.new(place(u, v, at - depth / 2)) for u, v in outline]
    b = [bm.verts.new(place(u, v, at + depth / 2)) for u, v in outline]
    bm.faces.new(a)
    bm.faces.new(b[::-1])
    n = len(outline)
    for i in range(n):
        bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    outward(bm)
    if r:
        bevel(bm, r, segs, 20)
    return bm


def lathe(profile, axis='y', at=(0, 0, 0), seg=28, closed=False):
    """Turns (radius, along) points about an axis."""
    bm = new_bm()
    place = {'x': lambda c, s, t: (t, c, s), 'y': lambda c, s, t: (c, t, s), 'z': lambda c, s, t: (c, s, t)}[axis]
    o = Vector(at)
    rings = []
    for r, t in profile:
        if r < 1e-5:
            rings.append([bm.verts.new(o + Vector(place(0, 0, t)))])
        else:
            rings.append([bm.verts.new(o + Vector(place(math.cos(k / seg * math.tau) * r, math.sin(k / seg * math.tau) * r, t))) for k in range(seg)])
    pairs = list(zip(rings, rings[1:])) + ([(rings[-1], rings[0])] if closed else [])
    for a, b in pairs:
        for k in range(seg):
            q = (k + 1) % seg
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[q], b[k]))
            elif len(b) == 1:
                bm.faces.new((a[k], a[q], b[0]))
            else:
                bm.faces.new((a[k], a[q], b[q], b[k]))
    if not closed:
        for ring in (rings[0], rings[-1]):
            if len(ring) > 2:
                bm.faces.new(ring)
    return outward(bm)


def loft(rows, cap=True, ring=True):
    """Skins between rows of points. `ring` closes each row on itself."""
    bm = new_bm()
    grid = [[bm.verts.new(p) for p in row] for row in rows]
    n = len(rows[0])
    for a, b in zip(grid, grid[1:]):
        for k in range(n if ring else n - 1):
            q = (k + 1) % n
            quad = [a[k], a[q], b[q], b[k]]
            bm.faces.new(quad)
    if cap and ring:
        bm.faces.new(grid[0][::-1])
        bm.faces.new(grid[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    return outward(bm)


def sheet(fn, nu, nv, thick=0.004, up=(0, 0, 1)):
    """A panel over fn(u, v) with a real thickness and folded edges."""
    bm = new_bm()
    grid = [[bm.verts.new(fn(i / nu, j / nv)) for j in range(nv + 1)] for i in range(nu + 1)]
    for i in range(nu):
        for j in range(nv):
            bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    bm.normal_update()
    total = sum((f.normal * f.calc_area() for f in bm.faces), Vector())
    if total.dot(Vector(up)) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
        bm.normal_update()
    if thick:
        rim = {}
        top = list(bm.faces)
        for v in list(bm.verts):
            rim[v] = bm.verts.new(v.co - v.normal * thick)
        border = [e for e in bm.edges if len(e.link_faces) == 1]
        for f in top:
            bm.faces.new([rim[v] for v in f.verts][::-1])
        for e in border:
            a, b = e.verts
            bm.faces.new((a, b, rim[b], rim[a]))
        outward(bm)
    return bm


def superring(cx, cz, hx, hz, y, n=24, p=2.6, top=None):
    """A rounded-rectangle section across y. `top` gives the upper half its own height."""
    out = []
    for k in range(n):
        a = k / n * math.tau
        c, s = math.cos(a), math.sin(a)
        x = math.copysign(abs(c) ** (2 / p), c) * hx
        z = math.copysign(abs(s) ** (2 / p), s) * (top if top is not None and s > 0 else hz)
        out.append((cx + x, y, cz + z))
    return out


def subdiv(bm, levels=1):
    return subsurf(bm, levels)


def pipe(corners, r, bend=0.06, seg=12, steps=6):
    return bent_tube(corners, r, bend, seg, steps)


def bolt(at, axis='x', r=0.008, h=0.006, side=1):
    """A hex head with its washer."""
    s = h * side
    return merge_bm(lathe([(0, 0), (r * 1.5, 0), (r * 1.5, s * 0.25), (0, s * 0.25)], axis, at, 14), lathe([(0, s * 0.2), (r, s * 0.2), (r, s), (r * 0.8, s * 1.15), (0, s * 1.15)], axis, at, 6))


def curve(points, t):
    """Smooth value through (at, value) points."""
    if t <= points[0][0]:
        return points[0][1]
    for i in range(len(points) - 1):
        (t0, a), (t1, b) = points[i], points[i + 1]
        if t <= t1:
            p0 = points[i - 1] if i > 0 else (2 * t0 - t1, a)
            p3 = points[i + 2] if i + 2 < len(points) else (2 * t1 - t0, b)
            h = t1 - t0
            m0 = (b - p0[1]) / (t1 - p0[0]) * h
            m1 = (p3[1] - a) / (p3[0] - t0) * h
            f = (t - t0) / h
            return (2 * f ** 3 - 3 * f ** 2 + 1) * a + (f ** 3 - 2 * f ** 2 + f) * m0 + (-2 * f ** 3 + 3 * f ** 2) * b + (f ** 3 - f ** 2) * m1
    return points[-1][1]


def shade(c, wear=0.05, scale=6.0, dust=0.0, dust_c=(0.52, 0.45, 0.34)):
    """One colour with slight unevenness, and dust where it faces up."""
    def f(co, n):
        k = 1 + wear * n3(co, scale)
        d = dust * max(0.0, n[2]) * (0.6 + 0.4 * n3(co, scale * 2.3))
        return mix((c[0] * k, c[1] * k, c[2] * k), dust_c, d)
    return f


def muddy(color, low, high, amount=0.75, mud=(0.36, 0.28, 0.19)):
    """Dried mud thrown up from the wheels, thinning between two heights."""
    paint = color if callable(color) else (lambda co, n: color)

    def f(co, n):
        c = paint(co, n)
        k = 1 - smooth01(low, high, co[2] + 0.1 * n3(co, 5.0) + 0.05 * n3(co, 17.0))
        return mix(c, mud, k * amount * (0.75 + 0.25 * n3(co, 11.0)))
    return f
