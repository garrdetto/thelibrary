"""Wild Man's bowfishing rig: a wide welded-aluminium jon boat with a raised shooting deck, sidewall rails, a ring of LED floods, his console and
seat box, the stock tank for carp, a generator and a jet-black outboard. The measurements are the ones in `game/BowBoat.ts`."""

NB_STERN, NB_BOW = -4.07, 5.6
NB_FLOOR, NB_DECK, NB_STEP, NB_GUNWALE, NB_RAIL = 0.25, 0.61, 3.3, 0.84, 1.1
MARSH = (0.2, 0.225, 0.13)
BARE = (0.62, 0.63, 0.64)
NB_HALF = [(NB_STERN, 2.1), (-1.0, 2.14), (2.6, 2.14), (3.8, 2.04), (4.6, 1.78), (5.2, 1.5), (NB_BOW, 1.3)]


def nb_half(y):
    return curve(NB_HALF, y)


def nb_keel(y):
    return -0.2 + 0.72 * smooth01(3.2, NB_BOW, y) ** 1.6


def nb_section(y):
    """(x, z) from the gunwale down to the centreline: flared side with two pressed channels, a hard chine and a ribbed flat bottom."""
    w, k = nb_half(y), nb_keel(y)
    low = w - 0.2
    pts = []
    for t, out in ((0, 0), (0.1, 0), (0.18, 0.0), (0.21, 0.022), (0.27, 0.022), (0.3, 0), (0.5, 0), (0.53, 0.022), (0.59, 0.022), (0.62, 0), (0.86, 0), (0.97, 0)):
        pts.append((lerp(w, low, t) + out, lerp(NB_GUNWALE, k + 0.05, t)))
    pts.append((low - 0.05, k))
    for x in (0.72, 0.7, 0.66, 0.64, 0.38, 0.36, 0.32, 0.3):
        pts.append((low * x, k - (0.022 if x in (0.7, 0.66, 0.36, 0.32) else 0)))
    pts.append((0, k))
    return pts


def build_bowboat():
    m = Kit('bowboat', ground=False, ao_dist=0.6, ao_strength=0.7)
    h = 'hull'
    olive = lambda co, n: mix(MARSH, (0.1, 0.105, 0.07), smooth01(-0.12, 0.28, n3((co[0] * 1.0, co[1], co[2]), 3.4))) if co[2] > 0.06 else mix((0.16, 0.17, 0.13), (0.24, 0.23, 0.17), 0.5 + 0.5 * n3(co, 7.0))
    bare = shade(BARE, 0.05, 5.0, 0.08)
    black = shade(RIDE_BLACK, 0.03, 5.0, 0.08)
    ys = [lerp(NB_STERN, 3.0, k / 34) for k in range(35)] + [lerp(3.0, NB_BOW, k / 24) for k in range(1, 25)]
    for sx in (1, -1):
        bm = loft([[(sx * x, y, z) for x, z in nb_section(y)] for y in ys], cap=False, ring=False)
        for f in bm.faces:
            if f.normal.dot(Vector((sx, 0, -0.4))) < 0:
                f.normal_flip()
        m.put(h, 'coat', bm, olive, smooth=30, dense=0.16)

        def inner(u, v, sx=sx):
            y = lerp(NB_STERN + 0.05, NB_BOW - 0.05, u)
            return (sx * lerp(nb_half(y) - 0.07, nb_half(y) - 0.21, v), y, lerp(NB_GUNWALE, max(0.2, nb_keel(y) + 0.09), v))
        m.put(h, 'metal', sheet(inner, 50, 6, 0.01, up=(-sx, 0, 0.2)), bare)
        lip = [[(sx * (nb_half(y) + px), y, NB_GUNWALE + pz) for px, pz in ((0.03, -0.045), (0.036, 0.0), (0.024, 0.026), (-0.07, 0.03), (-0.085, 0.01), (-0.08, -0.03))] for y in ys]
        m.put(h, 'metal', loft(lip), bare, smooth=50)
        rail = [(sx * (nb_half(y) - 0.02), y, NB_RAIL) for y in ys if y > -3.4]
        m.put(h, 'metal', tube(rail, [0.021] * len(rail), 12), bare)
        m.put(h, 'metal', tube([(x, y, z - 0.12) for x, y, z in rail], [0.013] * len(rail), 10), bare)
        for i in range(10):
            y = lerp(-3.35, 5.3, i / 9)
            m.put(h, 'metal', tube([(sx * (nb_half(y) - 0.02), y, NB_GUNWALE + 0.02), (sx * (nb_half(y) - 0.02), y, NB_RAIL)], [0.017, 0.017], 12), bare)
            m.put(h, 'metal', rbox((0.07, 0.09, 0.012), (sx * (nb_half(y) - 0.025), y, NB_GUNWALE + 0.034), 0.003), bare)
        for i in range(13):
            y = lerp(-3.7, 3.0, i / 12)
            m.put(h, 'metal', prism([(sx * (nb_half(y) - 0.09), NB_GUNWALE - 0.03), (sx * (nb_half(y) - 0.13), NB_GUNWALE - 0.03), (sx * (nb_half(y) - 0.3), NB_FLOOR), (sx * (nb_half(y) - 0.2), NB_FLOOR)], 0.03, 'y', y, 0.004), bare)
        for y in (-3.6, 0.4, 4.4):
            x = sx * (nb_half(y) - 0.03)
            m.put(h, 'metal', tube([(x, y - 0.11, NB_GUNWALE + 0.075), (x, y - 0.07, NB_GUNWALE + 0.066), (x, y + 0.07, NB_GUNWALE + 0.066), (x, y + 0.11, NB_GUNWALE + 0.075)], [0.007, 0.013, 0.013, 0.007], 12), bare)
            for d in (-0.04, 0.04):
                m.put(h, 'metal', tube([(x, y + d, NB_GUNWALE + 0.02), (x, y + d, NB_GUNWALE + 0.066)], [0.014, 0.011], 12), bare)
    front = [(x, z) for x, z in nb_section(NB_BOW)]
    m.put(h, 'coat', prism([(x, z) for x, z in front] + [(-x, z) for x, z in front[-2::-1]], 0.02, 'y', NB_BOW, 0), olive, dense=0.16)
    back = [(x, z) for x, z in nb_section(NB_STERN)]
    m.put(h, 'coat', prism([(x, z) for x, z in back] + [(-x, z) for x, z in back[-2::-1]], 0.04, 'y', NB_STERN, 0), olive, dense=0.16)
    half = nb_half(NB_BOW)
    m.put(h, 'metal', rbox((half * 2 + 0.06, 0.09, 0.06), (0, NB_BOW, NB_GUNWALE), 0.014), bare)
    m.put(h, 'metal', rbox((nb_half(NB_STERN) * 2 + 0.06, 0.09, 0.06), (0, NB_STERN, NB_GUNWALE), 0.014), bare)
    for dz in (0, -0.12):
        m.put(h, 'metal', tube([(-half + 0.02, NB_BOW, NB_RAIL + dz), (half - 0.02, NB_BOW, NB_RAIL + dz)], [0.021 if dz == 0 else 0.013] * 2, 12), bare)
    for x in (-0.65, 0, 0.65):
        m.put(h, 'metal', tube([(x, NB_BOW, NB_GUNWALE), (x, NB_BOW, NB_RAIL)], [0.017, 0.017], 12), bare)

    def tread(z):
        def color(co, n):
            if n[2] < 0.6:
                return (0.42, 0.43, 0.43)
            u, v = co[0] * 16, co[1] * 16
            return mix((0.36, 0.37, 0.37), (0.46, 0.47, 0.47), 0.5 + 0.5 * n3(co, 6.0))
        return color
    m.put(h, 'carpet', sheet(lambda u, v: ((v * 2 - 1) * (nb_half(lerp(NB_STEP, 5.52, u)) - 0.1), lerp(NB_STEP, 5.52, u), NB_DECK), 22, 20, 0.02), shade((0.15, 0.155, 0.16), 0.05, 8.0, 0.14))
    m.put(h, 'metal', sheet(lambda u, v: ((v * 2 - 1) * (nb_half(lerp(NB_STERN, NB_STEP, u)) - 0.2), lerp(NB_STERN + 0.03, NB_STEP + 0.02, u), NB_FLOOR), 40, 24, 0.012), tread(NB_FLOOR))
    m.put(h, 'rubber', rbox((3.0, 5.6, 0.012), (0, 0.35, NB_FLOOR + 0.004), 0.004), shade((0.15, 0.15, 0.15), 0.05, 8.0, 0.2), dense=0.2)
    m.put(h, 'metal', rbox((3.86, 0.02, NB_DECK - NB_FLOOR), (0, NB_STEP, (NB_DECK + NB_FLOOR) / 2 - 0.005), 0.004), bare, dense=0.2)
    m.put(h, 'metal', rbox((3.9, 0.045, 0.016), (0, NB_STEP + 0.005, NB_DECK + 0.004), 0.004), bare)
    for x in (-0.95, 0.95):
        m.put(h, 'metal', rbox((0.9, 0.03, 0.24), (x, NB_STEP - 0.012, 0.43), 0.01), shade((0.52, 0.53, 0.53), 0.04, 5.0, 0.06), dense=0.15)
        m.put(h, 'metal', rbox((0.12, 0.02, 0.03), (x, NB_STEP - 0.032, 0.48), 0.006), STAINLESS)
    m.put(h, 'metal', prism([(-3.98, NB_FLOOR), (-3.98, 0.62), (-3.2, 0.62), (-3.2, NB_FLOOR)], 3.5, 'x', 0, 0.012), bare, dense=0.2)
    for x in (-1.1, 0.0, 1.1):
        m.put(h, 'metal', rbox((0.86, 0.6, 0.012), (x, -3.6, 0.626), 0.004), shade((0.52, 0.53, 0.53), 0.04, 5.0, 0.06), dense=0.15)
        m.put(h, 'metal', rbox((0.1, 0.05, 0.012), (x, -3.36, 0.636), 0.005), STAINLESS)

    cx = -0.55
    side = [(-0.42, NB_FLOOR), (-0.45, 0.9), (-0.44, 1.13), (-0.38, 1.17), (-0.12, 1.15), (0.06, 1.0), (0.13, 0.8), (0.13, NB_FLOOR)]
    m.put(h, 'coat', prism(side, 0.74, 'x', cx, 0.03, 4), olive, dense=0.12)
    dash = Matrix.Translation((cx, -0.452, 1.04)) @ Matrix.Rotation(-0.05, 4, 'X')
    m.put(h, 'plastic', xform(rbox((0.64, 0.03, 0.2), (0, 0, 0), 0.012, 3), dash), black, dense=0.12)
    for k in range(6):
        m.put(h, 'coat', xform(rbox((0.024, 0.012, 0.034), (0.1 + 0.036 * k, -0.02, -0.045), 0.004), dash), (0.1, 0.1, 0.1))
        m.put(h, 'lamp', xform(rbox((0.008, 0.003, 0.003), (0.1 + 0.036 * k, -0.027, -0.036), 0.0006, 1), dash), (0.3, 0.9, 0.4) if k % 2 else (0.95, 0.6, 0.15))
    for gx in (0.14, 0.26):
        spot = dash @ Matrix.Translation((gx, -0.017, 0.045))
        m.put(h, 'metal', xform(lathe([(0.036, 0.0), (0.043, -0.002), (0.043, -0.009), (0.036, -0.011)], 'y', seg=30, closed=True), spot), STAINLESS)
        m.put(h, 'screen', xform(sheet(lambda u, v: (0.036 * u * math.cos(v * math.tau), -0.004, 0.036 * u * math.sin(v * math.tau)), 5, 48, 0, up=(0, -1, 0)), spot), lambda co, n: (0.75, 0.76, 0.7) if n3(co, 90.0) > 0.42 else (0.06, 0.07, 0.07))
    screen = lambda u, v: (cx + (v * 2 - 1) * lerp(0.35, 0.31, u), -0.2 - 0.12 * u + 0.05 * (1 - (v * 2 - 1) ** 2), 1.15 + 0.25 * u)
    windscreen(m, h, 'tint', screen, 8, 20, (0.05, 0.052, 0.055))
    m.put(h, 'metal', tube([(cx + 0.37, -0.35, 1.12), (cx + 0.37, 0.02, 1.0)], [0.012, 0.012], 10), bare)
    m.put(h, 'plastic', rbox((0.05, 0.16, 0.09), (cx + 0.4, -0.52, 0.86), 0.014, 3), black)
    m.put(h, 'metal', tube([(cx + 0.41, -0.52, 0.9), (cx + 0.41, -0.48, 1.05)], [0.011, 0.009], 12), STAINLESS)
    m.put(h, 'plastic', sphere(0.024, 18, 12, (cx + 0.41, -0.477, 1.06)), RIDE_BLACK)
    m.put(h, 'plastic', tube([(cx, -0.45, 1.05), (cx, -0.57, 1.11)], [0.04, 0.03], 18), RIDE_BLACK)
    m.joint('steering', (cx, -0.6, 1.13), h)
    rim_grip(m, 'steering', (cx, -0.6, 1.13), 0.95, 0.17)
    m.put(h, 'metal', rbox((0.56, 0.44, 0.44), (cx, -1.05, NB_FLOOR + 0.23), 0.016), bare, dense=0.12)
    m.put(h, 'vinyl', xform(pad(0.58, 0.46, 0.1, 0.012, (0.16,), (0.15, 0.3)), Matrix.Translation((cx, -1.28, 0.752))), shade((0.12, 0.12, 0.125), 0.03, 8.0, 0.08), smooth=60)
    for sx in (1, -1):
        m.put(h, 'metal', tube([(cx + sx * 0.24, -1.29, 0.6), (cx + sx * 0.24, -1.36, 1.12)], [0.013, 0.013], 12), bare)
    m.put(h, 'vinyl', xform(pad(0.52, 0.26, 0.08, 0.008, (0.16,), (0.13,)), upright((cx, -1.32, 0.92), 0.13)), shade((0.12, 0.12, 0.125), 0.03, 8.0, 0.08), smooth=60)

    zinc = lambda co, n: mix((0.55, 0.57, 0.57), (0.75, 0.77, 0.76), 0.5 + 0.5 * n3(co, 16.0))
    r, tz, th = 0.42, NB_FLOOR + 0.01, 0.5
    wall = [(0, tz), (r - 0.02, tz), (r - 0.012, tz + 0.012)]
    for k in range(1, 24):
        t = k / 24
        ridge = sum(0.011 * math.exp(-((t - c) / 0.025) ** 2) for c in (0.3, 0.38, 0.62, 0.7))
        wall.append((r + ridge, tz + th * t))
    wall += [(r, tz + th - 0.012), (r + 0.014, tz + th - 0.01), (r + 0.018, tz + th), (r + 0.01, tz + th + 0.012), (r - 0.006, tz + th + 0.006), (r - 0.01, tz + th - 0.02), (r - 0.016, tz + 0.03), (0, tz + 0.03)]
    m.put(h, 'metal', lathe(wall, 'z', (0, 1.48, 0), 60), zinc, smooth=45)
    for sx in (1, -1):
        m.put(h, 'metal', pipe([(sx * (r + 0.012), 1.4, tz + 0.4), (sx * (r + 0.06), 1.4, tz + 0.36), (sx * (r + 0.06), 1.56, tz + 0.36), (sx * (r + 0.012), 1.56, tz + 0.4)], 0.007, 0.02, 10), STAINLESS)

    gx, gy = 0.95, -2.75
    m.put(h, 'coat', rbox((0.5, 0.36, 0.3), (gx, gy, NB_FLOOR + 0.25), 0.035, 4), shade((0.6, 0.07, 0.045), 0.03, 4.0, 0.05), dense=0.12)
    m.put(h, 'coat', rbox((0.42, 0.3, 0.09), (gx, gy, NB_FLOOR + 0.43), 0.03, 4), shade((0.12, 0.12, 0.12), 0.03, 4.0, 0.05))
    m.put(h, 'metal', lathe([(0, 0), (0.028, 0), (0.028, 0.016), (0, 0.02)], 'z', (gx - 0.1, gy, NB_FLOOR + 0.475), 22), STAINLESS)
    m.put(h, 'plastic', rbox((0.3, 0.014, 0.17), (gx, gy + 0.182, NB_FLOOR + 0.25), 0.006), black)
    for k in range(3):
        m.put(h, 'plastic', lathe([(0, 0.012), (0.021, 0.012), (0.024, 0), (0, 0)], 'y', (gx - 0.09 + 0.09 * k, gy + 0.188, NB_FLOOR + 0.21), 20), (0.2, 0.2, 0.2))
    for k in range(6):
        m.put(h, 'plastic', rbox((0.012, 0.2, 0.012), (gx + 0.252, gy, NB_FLOOR + 0.16 + 0.03 * k), 0.003), black)
    for dy in (-0.21, 0.21):
        m.put(h, 'coat', pipe([(gx - 0.27, gy + dy, NB_FLOOR + 0.03), (gx - 0.27, gy + dy, NB_FLOOR + 0.52), (gx + 0.27, gy + dy, NB_FLOOR + 0.52), (gx + 0.27, gy + dy, NB_FLOOR + 0.03)], 0.014, 0.07, 12), black)
    for dx in (-0.27, 0.27):
        for z in (0.03, 0.5):
            m.put(h, 'coat', tube([(gx + dx, gy - 0.21, NB_FLOOR + z), (gx + dx, gy + 0.21, NB_FLOOR + z)], [0.014, 0.014], 12), black)
    m.put(h, 'rubber', pipe([(gx - 0.05, gy + 0.2, NB_FLOOR + 0.2), (gx - 0.1, gy + 0.4, NB_FLOOR + 0.03), (0.4, -1.8, NB_FLOOR + 0.02), (0.1, -0.4, NB_FLOOR + 0.02), (cx + 0.3, -0.1, NB_FLOOR + 0.05)], 0.009, 0.12, 8), (0.55, 0.25, 0.05))
    m.put(h, 'plastic', rbox((0.62, 0.36, 0.32), (-1.2, -2.75, NB_FLOOR + 0.17), 0.035, 4), shade((0.66, 0.65, 0.6), 0.04, 4.0, 0.08), dense=0.12)
    m.put(h, 'plastic', rbox((0.65, 0.39, 0.08), (-1.2, -2.75, NB_FLOOR + 0.37), 0.025, 4), shade((0.16, 0.24, 0.2), 0.04, 4.0, 0.08), dense=0.12)
    for sx in (1, -1):
        m.put(h, 'rubber', rbox((0.03, 0.05, 0.1), (-1.2 + sx * 0.18, -2.55, NB_FLOOR + 0.32), 0.008), black)

    aim = math.radians(35)
    spots = []
    for sx in (1, -1):
        for i in range(8):
            y = lerp(-3.1, 4.7, i / 7)
            n = Vector((1.0, -(nb_half(y + 0.05) - nb_half(y - 0.05)) / 0.1, 0)).normalized()
            spots.append(((sx * (nb_half(y) + 0.05), y, NB_RAIL - 0.09), Vector((sx * n.x, n.y, 0))))
    spots += [((x, NB_BOW + 0.06, NB_RAIL - 0.09), Vector((0, 1, 0))) for x in (-0.95, -0.32, 0.32, 0.95)]
    spots += [((x, NB_STERN - 0.07, 0.68), Vector((0, -1, 0))) for x in (-1.7, -1.05, 1.05, 1.7)]
    for at, n in spots:
        look = (n * math.cos(aim) - Vector((0, 0, math.sin(aim)))).normalized()
        across = Vector((0, 0, 1)).cross(n).normalized()
        if across.cross(look).z < 0:
            across = -across
        up = across.cross(look).normalized()
        rot = Matrix((across, look, up)).transposed().to_4x4()
        turn = Matrix.Translation(Vector(at)) @ rot
        m.put(h, 'coat', xform(rbox((0.19, 0.05, 0.085), (0, 0, 0), 0.008, 3), turn), RIDE_BLACK)
        for k in range(6):
            m.put(h, 'coat', xform(rbox((0.17, 0.028, 0.004), (0, -0.036, -0.032 + 0.013 * k), 0.001, 1), turn), RIDE_BLACK)
        m.put(h, 'metal', tube([tuple(Vector(at) - n * 0.075), tuple(Vector(at) - n * 0.01)], [0.012, 0.012], 10), bare)
        for i in range(4):
            for j in range(2):
                m.put(h, 'mirror', xform(lathe([(0.004, 0.0255), (0.013, 0.027), (0.017, 0.032)], 'y', (-0.063 + 0.042 * i, 0, -0.018 + 0.036 * j), 14), turn), (0.8, 0.82, 0.84))
        lens = weighted_piece(xform(box((0.168, 0.004, 0.066), at=(0, 0.031, 0)), turn), (1.0, 1.0, 1.0), 38.0, None, None)
        m.add('leds', lens, material='led', parent=h)
    outboard(m, 'motor', (0, NB_STERN - 0.2, 0.9), prop_z=-0.12, stripe=(0.62, 0.3, 0.04))
    write_model(m)
