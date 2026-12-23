"""The bass boat: a flake-finished hull with carpeted casting decks, twin consoles behind tinted glass, pedestal fishing seats, a bow trolling motor
and an outboard whose propeller turns. Seats and the wheel sit where `game/BoatSeats.ts` and `systems/Steering.ts` expect them."""

BOAT_RED = (0.5, 0.03, 0.035)
BOAT_BLACK = (0.045, 0.045, 0.05)
BOAT_SILVER = (0.62, 0.63, 0.65)
GEL = (0.72, 0.72, 0.7)
CARPET_C = (0.23, 0.235, 0.245)
STAINLESS = (0.86, 0.86, 0.86)
STERN, STEM = -3.12, 3.66
DECK_Z = 0.68
FLOOR_Z = 0.36
BEAM = [(-3.12, 1.05), (-2.4, 1.13), (-1.2, 1.2), (0.2, 1.2), (1.2, 1.09), (2.0, 0.88), (2.7, 0.62), (3.2, 0.39), (3.5, 0.2), (3.66, 0.03)]
SHEER = [(-3.12, 0.76), (-1.0, 0.76), (1.0, 0.78), (2.4, 0.82), (3.66, 0.88)]


def beam_at(y):
    return curve(BEAM, y)


def sheer_at(y):
    return curve(SHEER, y)


def hull_section(y):
    """Points down one side from the rail to the keel: (x, z)."""
    B, top = beam_at(y), sheer_at(y)
    keel = curve([(-3.12, 0.0), (1.2, 0.0), (2.2, 0.06), (2.9, 0.22), (3.4, 0.5), (3.66, 0.8)], y)
    chine_z = curve([(-3.12, 0.17), (0.5, 0.19), (1.8, 0.28), (2.8, 0.43), (3.4, 0.62), (3.66, 0.81)], y)
    chine = B * curve([(-3.12, 0.88), (0.5, 0.86), (2.0, 0.78), (3.0, 0.66), (3.66, 0.6)], y)
    k = 1 - smooth01(3.1, 3.66, y)
    pts = [(B - 0.03, top), (B - 0.008, top - 0.012)]
    for t in (0.12, 0.28, 0.44, 0.6, 0.76, 0.9):
        bow = math.sin(t * math.pi) * 0.035 * smooth01(0.8, 2.8, y)
        pts.append((lerp(B - 0.005, chine + 0.03, t ** 1.25) - bow, lerp(top - 0.03, chine_z, t)))
    pts += [(chine + 0.03, chine_z), (chine + 0.026, chine_z - 0.012), (chine - 0.05 * k, chine_z - 0.016)]
    for t in (0.2, 0.34, 0.37, 0.4, 0.6, 0.67, 0.7, 0.73, 0.88):
        z = lerp(chine_z - 0.016, keel, t)
        strake = 0.022 * k if t in (0.37, 0.7) else 0.0
        pts.append((chine * (1 - t) * (1 - 0.05 * k * (1 - t)), z - strake))
    pts.append((0.0, keel))
    return pts


def hull_point(y, f):
    """The hull's side a share `f` of the way from the rail to the chine, a hair proud of the paint."""
    B, top = beam_at(y), sheer_at(y)
    z = top - f * max(0.05, top - 0.18)
    pts = hull_section(y)
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        if z0 >= z >= z1 and z0 > z1:
            t = (z0 - z) / (z0 - z1)
            return lerp(x0, x1, t) + 0.0025, z
    return pts[-1]


def pinstripe(m, sx, f0, f1, y0, y1, color):
    """A tapering stripe laid along the hull; `f0` and `f1` give its edges at a station."""
    rows = []
    for i in range(91):
        y = lerp(y0, y1, i / 90)
        rows.append([(sx * hull_point(y, lerp(f0(y), f1(y), k / 3))[0], y, hull_point(y, lerp(f0(y), f1(y), k / 3))[1]) for k in range(4)])
    bm = loft(rows, cap=False, ring=False)
    for f in bm.faces:
        if f.normal.x * sx < 0:
            f.normal_flip()
    m.put('hull', 'coat', bm, color, smooth=60)


def hull_paint(co, n):
    x, y, z = abs(co[0]), co[1], co[2]
    top = sheer_at(y)
    f = (top - z) / max(0.05, top - 0.18)
    sweep = 0.1 * smooth01(-3.0, 3.4, y)
    if z < 0.17 + 0.32 * smooth01(1.6, 3.5, y):
        return shade(BOAT_BLACK, 0.02, 3.0, 0.03)(co, n)
    if f > 0.435 - sweep * 0.85:
        return shade(BOAT_BLACK, 0.02, 3.0, 0.03)(co, n)
    return shade(BOAT_RED, 0.02, 3.0, 0.03)(co, n)


def deck_board(m, y0, y1, inset, z, joint='hull'):
    """A carpeted deck following the gunwale."""
    def fn(u, v):
        y = lerp(y0, y1, u)
        return ((v * 2 - 1) * max(0.02, beam_at(y) - inset), y, z)
    m.put(joint, 'carpet', sheet(fn, 26, 14, 0.03), shade(CARPET_C, 0.05, 9.0, 0.12))


def hatch(m, x0, x1, y0, y1, z):
    """A lid sunk in the deck: a dark gap, an aluminium edge, carpet and a flush latch."""
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    w, l = x1 - x0, y1 - y0
    m.put('hull', 'rubber', rbox((w + 0.018, l + 0.018, 0.004), (cx, cy, z + 0.001), 0.001, 1), (0.03, 0.03, 0.03))
    m.put('hull', 'metal', rbox((w, l, 0.007), (cx, cy, z + 0.002), 0.002, 1), (0.62, 0.62, 0.63))
    m.put('hull', 'carpet', rbox((w - 0.012, l - 0.012, 0.008), (cx, cy, z + 0.004), 0.003, 2), shade(mix(CARPET_C, (0.3, 0.3, 0.31), 0.4), 0.05, 9.0, 0.12), dense=0.15)
    side = 1 if cx >= 0 else -1
    at = (cx - side * (w / 2 - 0.07), cy, z + 0.008)
    m.put('hull', 'metal', lathe([(0, 0.0), (0.032, 0.0), (0.03, 0.004), (0.022, 0.0045), (0.02, 0.0015), (0, 0.0015)], 'z', at, 28), STAINLESS)
    m.put('hull', 'metal', rbox((0.03, 0.009, 0.003), (at[0], at[1], at[2] + 0.003), 0.001, 1), (0.5, 0.5, 0.5))


def fishing_seat(m, x, y, z, turn=0.0, low=False):
    """A folding seat on a pedestal: moulded shell, two-tone cushions, hinge and post. `z` is the top of the cushion."""
    place = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(turn, 4, 'Z')
    put = lambda surf, bm, c, **o: m.put('hull', surf, xform(bm, place), c, **o)
    vinyl = shade((0.2, 0.2, 0.21), 0.03, 8.0, 0.06)
    accent = shade((0.52, 0.53, 0.54), 0.03, 8.0, 0.06)
    tone = lambda co, n: accent(co, n) if abs((place.inverted() @ Vector(co)).x) < 0.115 else vinyl(co, n)
    if low:
        w, l, h, t = 0.54, 0.52, 0.52, 0.13
    else:
        w, l, h, t = 0.43, 0.42, 0.4, 0.085
    lift = z - t / 2 + 0.01
    put('vinyl', xform(pad(w, l, t, 0.026, (w * 0.265,), (l * 0.34, l * 0.67), 0.01, n=36, rows=22), Matrix.Translation((0, -l * 0.42, lift)) @ Matrix.Rotation(0.06, 4, 'X')), tone, smooth=60)
    put('vinyl', xform(pad(w, h, t * 0.95, 0.03, (w * 0.265,), (h * 0.36, h * 0.68), 0.0, n=36, rows=22, taper=0.14), upright((0, -l * 0.43, z + 0.03), 0.2)), tone, smooth=60)
    put('plastic', rbox((w * 0.94, l * 0.96, 0.02), (0, l * 0.06, lift - t * 0.42), 0.008, 3), RIDE_BLACK)
    put('plastic', xform(rbox((w * 0.9, 0.018, h * 0.95), (0, 0, h * 0.5), 0.008, 3), Matrix.Translation((0, -l * 0.43 - t * 0.48, z + 0.02)) @ Matrix.Rotation(0.2, 4, 'X')), RIDE_BLACK)
    for sx in (1, -1):
        put('metal', prism([(-l * 0.5, z - 0.05), (-l * 0.56, z + 0.1), (-l * 0.53, z + 0.11), (-l * 0.36, z - 0.03), (-l * 0.36, z - 0.055)], 0.008, 'x', sx * w * 0.49, 0.002), (0.6, 0.6, 0.6))
        put('metal', bolt((sx * (w * 0.49 + 0.004), -l * 0.45, z - 0.015), 'x', 0.011, 0.008, sx), STAINLESS)
    if low:
        base = [(-0.24, FLOOR_Z), (-0.23, z - 0.12), (0.25, z - 0.12), (0.22, FLOOR_Z)]
        put('flake', prism(base, w * 0.86, 'x', 0, 0.02, 3), shade(BOAT_RED, 0.02, 3.0, 0.04), dense=0.12)
        return
    put('metal', lathe([(0, DECK_Z), (0.115, DECK_Z), (0.115, DECK_Z + 0.006), (0.06, DECK_Z + 0.018), (0.043, DECK_Z + 0.03), (0.037, DECK_Z + 0.05), (0.036, z - 0.13), (0.05, z - 0.125), (0.05, z - 0.105), (0, z - 0.105)], 'z', seg=30), STAINLESS)
    put('metal', rbox((0.17, 0.17, 0.012), (0, 0.02, z - 0.098), 0.003), (0.55, 0.55, 0.55))
    put('metal', tube([(0.03, 0, z - 0.11), (0.14, 0.02, z - 0.118)], [0.006, 0.006], 10), (0.6, 0.6, 0.6))
    for k in range(6):
        a = k / 6 * math.tau
        put('metal', bolt((math.cos(a) * 0.092, math.sin(a) * 0.092, DECK_Z + 0.008), 'z', 0.0065, 0.004), (0.8, 0.8, 0.8))


def console(m, sx, helm):
    x = sx * 0.62
    red = shade(BOAT_RED, 0.02, 3.0, 0.04)
    side = [(-0.44, FLOOR_Z), (-0.47, 0.62), (-0.5, 0.8), (-0.53, 1.0), (-0.52, 1.13), (-0.47, 1.16), (-0.2, 1.15), (0.02, 1.07), (0.2, 0.94), (0.3, 0.8), (0.31, 0.72), (0.27, 0.6), (0.24, FLOOR_Z)]
    m.put('hull', 'flake', prism(side, 0.62, 'x', x, 0.055, 5), red, smooth=45, dense=0.07)
    groove = [(-0.4, 0.5), (-0.42, 0.66), (0.2, 0.66), (0.17, 0.5)]
    m.put('hull', 'flake', prism(groove, 0.634, 'x', x, 0.02, 3), lambda co, n: BOAT_BLACK, dense=0.1)
    m.put('hull', 'coat', prism([(-0.46, 0.7), (-0.465, 0.715), (0.275, 0.715), (0.27, 0.7)], 0.63, 'x', x, 0.004), BOAT_SILVER)
    face = Matrix.Translation((x, -0.517, 1.0)) @ Matrix.Rotation(-0.18, 4, 'X')
    m.put('hull', 'plastic', xform(rbox((0.54, 0.05, 0.26), (0, 0, 0), 0.02, 3), face), RIDE_BLACK, dense=0.12)
    if helm:
        for k, gx in enumerate((-0.19, 0.19)):
            spot = face @ Matrix.Translation((gx, -0.026, 0.045))
            m.put('hull', 'metal', xform(lathe([(0.045, 0.0), (0.053, -0.002), (0.054, -0.01), (0.047, -0.013), (0.044, -0.008)], 'y', seg=34, closed=True), spot), STAINLESS)
            inv = spot.inverted()

            def dial(co, n, inv=inv):
                p = inv @ Vector(co)
                r, a = math.hypot(p.x, p.z), math.atan2(p.z, p.x)
                tick = abs((a * 30 / math.tau) % 1 - 0.5) > 0.34
                return (0.9, 0.9, 0.88) if 0.032 < r < 0.041 and tick and not -2.2 < a < -0.9 else (0.05, 0.055, 0.06)
            m.put('hull', 'screen', xform(sheet(lambda u, v: (0.045 * u * math.cos(v * math.tau), -0.004, 0.045 * u * math.sin(v * math.tau)), 9, 72, 0, up=(0, -1, 0)), spot), dial)
            m.put('hull', 'coat', xform(tube([(0, -0.007, 0), (math.cos(3.6) * 0.036, -0.007, math.sin(3.6) * 0.036)], [0.0015, 0.0007], 6), spot), (0.95, 0.25, 0.08))
        for k in range(4):
            m.put('hull', 'coat', xform(rbox((0.02, 0.012, 0.028), (-0.23 + 0.035 * k, -0.03, -0.07), 0.004), face), (0.1, 0.1, 0.1))
            m.put('hull', 'lamp', xform(rbox((0.007, 0.003, 0.0025), (-0.23 + 0.035 * k, -0.037, -0.062), 0.0006, 1), face), (0.3, 0.9, 0.4))
        m.put('hull', 'metal', xform(lathe([(0, 0), (0.014, 0), (0.014, -0.012), (0.009, -0.014), (0, -0.014)], 'y', (0.21, -0.025, -0.07), 20), face), STAINLESS)
        m.put('hull', 'plastic', tube([(x, -0.53, 1.02), (x, -0.67, 1.1)], [0.045, 0.03], 20), RIDE_BLACK)
        graph = Matrix.Translation((x + 0.02, -0.33, 1.3)) @ Matrix.Rotation(-0.12, 4, 'X')

        def sonar(co, n):
            p = graph.inverted() @ Vector(co)
            u, v = p.x / 0.115, p.z / 0.068
            bottom = -0.45 + 0.18 * n3((u * 1.0, 2.0, 1.0), 2.4)
            if v < bottom:
                return mix((0.95, 0.75, 0.2), (0.55, 0.16, 0.06), min(1.0, (bottom - v) * 3.5))
            for fu, fv in ((-0.5, 0.2), (0.1, -0.1), (0.55, 0.35)):
                d = v - fv + ((u - fu) * 2.6) ** 2 * 0.12
                if abs(u - fu) < 0.14 and abs(d) < 0.055:
                    return (0.95, 0.85, 0.25)
            return mix((0.03, 0.1, 0.32), (0.06, 0.2, 0.5), 0.5 + 0.5 * v)
        m.put('hull', 'plastic', xform(rbox((0.27, 0.04, 0.17), (0, 0, 0), 0.012, 3), graph), RIDE_BLACK)
        m.put('hull', 'screen', xform(sheet(lambda u, v: ((v - 0.5) * 0.235, -0.0205, (u - 0.5) * 0.138), 40, 66, 0, up=(0, -1, 0)), graph), sonar)
        m.put('hull', 'metal', tube([(x + 0.02, -0.33, 1.14), (x + 0.02, -0.325, 1.23)], [0.016, 0.014], 14), (0.4, 0.4, 0.4))
        m.put('hull', 'plastic', rbox((0.05, 0.2, 0.1), (x + 0.36, -0.74, 0.78), 0.016, 3), RIDE_BLACK)
        m.put('hull', 'metal', tube([(x + 0.33, -0.74, 0.82), (x + 0.32, -0.69, 0.98)], [0.011, 0.009], 12), STAINLESS)
        m.put('hull', 'plastic', sphere(0.024, 18, 12, (x + 0.32, -0.687, 0.995)), RIDE_BLACK)
    else:
        m.put('hull', 'plastic', xform(rbox((0.38, 0.014, 0.14), (0, -0.026, -0.03), 0.008, 3), face), shade((0.18, 0.18, 0.185), 0.03, 6.0, 0.1))
        m.put('hull', 'metal', xform(rbox((0.05, 0.012, 0.018), (0, -0.036, 0.02), 0.004), face), STAINLESS)
        m.put('hull', 'metal', pipe([(x - 0.17, -0.52, 1.1), (x - 0.17, -0.58, 1.12), (x + 0.17, -0.58, 1.12), (x + 0.17, -0.52, 1.1)], 0.011, 0.03, 12), STAINLESS)

    def screen(u, v):
        a = (v * 2 - 1) * 1.25
        r = lerp(1.0, 0.86, u)
        return (x + math.sin(a) * 0.315 * r, -0.42 + (math.cos(a) - 0.2) * 0.42 * r - 0.16 * u, 1.1 + 0.27 * u - 0.05 * (1 - abs(v * 2 - 1)) * (1 - u) * 0 - 0.1 * (abs(v * 2 - 1) ** 3) * u)
    m.put('hull', 'tint', sheet(screen, 14, 34, 0.005, up=(0, 1, 0)), (0.05, 0.052, 0.055))
    m.put('hull', 'rubber', tube([screen(1, k / 34) for k in range(35)], [0.005] * 35, 8), RUBBER_C)
    m.put('hull', 'rubber', tube([screen(0, k / 34) for k in range(35)], [0.007] * 35, 8), RUBBER_C)


def outboard(m, joint, pivot, prop_z=-0.2, paint=BOAT_BLACK, stripe=BOAT_RED):
    ox, oy, oz = pivot
    P = lambda bm: xform(bm, Matrix.Translation(Vector(pivot)))
    m.joint(joint, pivot)
    dark = shade(paint, 0.02, 3.0, 0.05)

    rows = []
    for z, w, y0, y1 in ((0.0, 0.17, -0.42, 0.1), (0.05, 0.2, -0.47, 0.13), (0.16, 0.215, -0.5, 0.14), (0.3, 0.22, -0.52, 0.13), (0.45, 0.215, -0.53, 0.11), (0.58, 0.2, -0.515, 0.07), (0.66, 0.17, -0.47, 0.0), (0.7, 0.11, -0.4, -0.08), (0.708, 0.03, -0.3, -0.18)):
        cy, hy = (y0 + y1) / 2, (y1 - y0) / 2
        rows.append([(px, cy + pz, z) for px, _, pz in superring(0, 0, w, hy, 0, 44, 2.9)])
    m.put(joint, 'flake', P(subdiv(loft(rows), 1)), dark, smooth=60)
    shape = [(z, w, y0, y1) for z, w, y0, y1 in ((0.0, 0.17, -0.42, 0.1), (0.05, 0.2, -0.47, 0.13), (0.16, 0.215, -0.5, 0.14), (0.3, 0.22, -0.52, 0.13), (0.45, 0.215, -0.53, 0.11), (0.58, 0.2, -0.515, 0.07))]
    for lo, hi, color in ((0.24, 0.275, stripe), (0.283, 0.3, BOAT_SILVER), (0.306, 0.312, BOAT_SILVER)):
        band = []
        for z0 in (lo, hi):
            ring = []
            for a in range(72):
                t = a / 72 * math.tau
                z = z0
                for _ in range(3):
                    w, y0, y1 = (curve([(p[0], p[k]) for p in shape], z) for k in (1, 2, 3))
                    c, s = math.cos(t), math.sin(t)
                    px = math.copysign(abs(c) ** (2 / 2.9), c) * (w - 0.0005)
                    py = (y0 + y1) / 2 + math.copysign(abs(s) ** (2 / 2.9), s) * ((y1 - y0) / 2 - 0.0005)
                    z = z0 + 0.16 * (py + 0.2)
                ring.append((px, py, z))
            band.append(ring)
        m.put(joint, 'coat', P(loft(band, cap=False)), color, smooth=60)
    m.put(joint, 'rubber', P(loft([[(px, -0.17 + pz, z) for px, _, pz in superring(0, 0, w, 0.31, 0, 44, 2.9)] for z, w in ((0.045, 0.206), (0.05, 0.212), (0.062, 0.212), (0.067, 0.206))])), RUBBER_C)
    for sx in (1, -1):
        for k in range(4):
            m.put(joint, 'plastic', P(rbox((0.014, 0.12, 0.012), (sx * 0.202, -0.36, 0.5 + 0.026 * k), 0.004, rot=Matrix.Rotation(-0.3, 4, 'X'))), RIDE_BLACK)
    mid = []
    for z, w, y0, y1 in ((0.02, 0.15, -0.38, 0.06), (-0.12, 0.1, -0.33, 0.0), (-0.3, 0.075, -0.31, -0.04), (-0.55, 0.06, -0.3, -0.07), (-0.66, 0.055, -0.33, -0.06)):
        cy, hy = (y0 + y1) / 2, (y1 - y0) / 2
        mid.append([(px, cy + pz, z) for px, _, pz in superring(0, 0, w, hy, 0, 32, 2.4)])
    m.put(joint, 'coat', P(subdiv(loft(mid), 1)), dark, smooth=60)
    drop = prop_z - oz
    m.put(joint, 'coat', P(prism([(-0.17, 0.0), (-0.19, 0.0), (-0.12, -0.5), (0.12, -0.5), (0.1, 0.0), (0.07, 0.02), (-0.07, 0.02)][1:] , 0.012, 'z', drop + 0.2, 0.004)) if False else P(prism([(-0.05, -0.02), (-0.115, -0.2), (-0.12, -0.52), (0.12, -0.52), (0.115, -0.2), (0.05, -0.02)], 0.012, 'z', drop + 0.21, 0.004)), dark)
    leg = []
    for z, w, y0, y1 in ((drop + 0.26, 0.05, -0.33, -0.06), (drop + 0.12, 0.036, -0.34, -0.06), (drop, 0.034, -0.36, -0.03), (drop - 0.1, 0.014, -0.33, -0.08), (drop - 0.24, 0.007, -0.33, -0.19)):
        cy, hy = (y0 + y1) / 2, (y1 - y0) / 2
        leg.append([(px, cy + pz, z) for px, _, pz in superring(0, 0, w, hy, 0, 28, 2.0)])
    m.put(joint, 'coat', P(subdiv(loft(leg), 1)), dark, smooth=60)
    m.put(joint, 'coat', P(lathe([(0, 0.1), (0.018, 0.08), (0.04, 0.02), (0.055, -0.08), (0.058, -0.2), (0.054, -0.36), (0.05, -0.39), (0, -0.39)], 'y', (0, 0, drop), 28)), dark)
    m.put(joint, 'metal', P(rbox((0.2, 0.05, 0.36), (0, 0.13, 0.02), 0.012)), (0.35, 0.35, 0.36))
    m.put(joint, 'metal', P(tube([(-0.13, 0.1, 0.12), (0.13, 0.1, 0.12)], [0.02, 0.02], 16)), STAINLESS)
    prop = 'prop'
    hub = (ox, oy - 0.46, prop_z)
    m.joint(prop, hub, joint)
    H = lambda bm: xform(bm, Matrix.Translation(Vector(hub)))
    m.put(prop, 'metal', H(lathe([(0, 0.07), (0.05, 0.07), (0.052, 0.0), (0.05, -0.06), (0.036, -0.062), (0.03, -0.05), (0.014, -0.05), (0.014, -0.085), (0, -0.09)], 'y', seg=28)), STAINLESS)
    for k in range(3):
        base = k / 3 * math.tau

        def blade(u, v, base=base):
            r = lerp(0.045, 0.185, u)
            chord = 0.085 * math.sin(lerp(0.75, 2.75, u)) + 0.03
            pitch = math.atan2(0.09, r + 0.02)
            c = (v - 0.5) * 2 * chord
            a = base + (c * math.cos(pitch)) / r * 0.8 + 0.5 * u * u
            return (math.cos(a) * r, c * math.sin(pitch) - 0.03 * u, math.sin(a) * r)
        m.put(prop, 'metal', H(sheet(blade, 12, 12, 0.005, up=(0, 1, 0))), STAINLESS, smooth=60)


def deck_rod(m, butt, tip, wrap):
    a, b = Vector(butt), Vector(tip)
    m.put('hull', 'cork', along(lambda L: lathe([(0, 0), (0.0135, 0), (0.0145, 0.01), (0.012, 0.14), (0.0115, 0.2), (0.0135, 0.3), (0.0125, 0.36), (0, 0.36)], 'z', seg=16), a, b), (0.72, 0.53, 0.34))
    m.put('hull', 'coat', along(lambda L: lathe([(0, 0.34), (0.0065, 0.34), (0.0018, L), (0, L)], 'z', seg=12), a, b), wrap)
    d = (b - a).normalized()
    for t in (0.36, 0.5, 0.63, 0.75, 0.86, 0.97):
        c = a + (b - a) * t + Vector((0, 0, 0.012 - 0.006 * t))
        m.put('hull', 'metal', torus(0.011 * (1.25 - t), 0.0013, tuple(c), 16, 6, d.to_track_quat('Z', 'Y').to_matrix().to_4x4()), STAINLESS)
    c = a + d * 0.24 + Vector((0, 0, 0.03))
    m.put('hull', 'coat', xform(lathe([(0, -0.026), (0.026, -0.024), (0.03, -0.012), (0.03, 0.012), (0.026, 0.024), (0, 0.026)], 'x', seg=24), Matrix.Translation(c)), wrap)
    m.put('hull', 'metal', xform(lathe([(0.012, -0.011), (0.024, -0.011), (0.024, 0.011), (0.012, 0.011)], 'x', seg=24, closed=True), Matrix.Translation(c + d * 0.022)), STAINLESS)
    m.put('hull', 'metal', tube([tuple(c + Vector((0.026, 0, 0))), tuple(c + Vector((0.045, 0, 0))), tuple(c + Vector((0.047, -0.03, 0.012)))], [0.003] * 3, 8), STAINLESS)


def build_boat():
    m = Kit('boat', ao_dist=0.6, ao_strength=0.72, ground=False)
    h = 'hull'
    red = shade(BOAT_RED, 0.02, 3.0, 0.03)
    steps = [lerp(STERN, 1.4, k / 22) for k in range(23)] + [lerp(1.4, STEM, k / 26) for k in range(1, 27)]
    for sx in (1, -1):
        rows = [[(sx * x, y, z) for x, z in hull_section(y)] for y in steps]
        bm = loft(rows, cap=False, ring=False)
        bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.y - e.verts[1].co.y) < 1e-4 and e.calc_length() > 0.05], cuts=2)
        for f in bm.faces:
            c, n = f.calc_center_median(), f.normal
            if n.dot(Vector((sx, 0, -0.25))) < 0:
                f.normal_flip()
        m.put(h, 'flake', bm, hull_paint, smooth=40)
        sweep = lambda y: 0.1 * smooth01(-3.0, 3.4, y)
        pinstripe(m, sx, lambda y: 0.39 - sweep(y), lambda y: 0.39 - sweep(y) + 0.09 * (1 - smooth01(1.0, 3.3, y)) + 0.02, STERN + 0.02, 3.35, BOAT_SILVER)
        pinstripe(m, sx, lambda y: 0.54 - sweep(y) * 0.8, lambda y: 0.565 - sweep(y) * 0.8, STERN + 0.02, 3.2, BOAT_SILVER)
        pinstripe(m, sx, lambda y: 0.585 - sweep(y) * 0.7, lambda y: 0.6 - sweep(y) * 0.7, STERN + 0.02, 3.1, BOAT_RED)
        for u in (0.0,):
            rail = []
            for y in steps:
                B, top = beam_at(y), sheer_at(y)
                rail.append([(sx * (B + px), y, top + pz) for px, pz in ((-0.012, 0.006), (0.012, 0.004), (0.02, -0.01), (0.02, -0.03), (0.01, -0.042), (-0.012, -0.044))])
            m.put(h, 'rubber', loft(rail), (0.06, 0.06, 0.06), smooth=50)
            m.put(h, 'metal', tube([(sx * (beam_at(y) + 0.02), y, sheer_at(y) - 0.02) for y in steps[:-1]], [0.006] * (len(steps) - 1), 8), STAINLESS)

        def cap(u, v, sx=sx):
            y = lerp(STERN, 3.6, u)
            B, top = beam_at(y), sheer_at(y)
            w = min(0.17, B * 0.9)
            x = B - 0.01 - w * v
            return (sx * x, y, top + 0.004 + 0.018 * math.sin(min(1, v * 1.6) * math.pi / 2) - (top - DECK_Z + 0.01) * smooth01(0.72, 1.0, v))
        m.put(h, 'flake', sheet(cap, 60, 14, 0.008), red)
        for y in (-2.75, 0.75, 2.75):
            top = sheer_at(y) + 0.02
            x = sx * (beam_at(y) - 0.085)
            for d in (-0.035, 0.035):
                m.put(h, 'metal', lathe([(0.012, top - 0.01), (0.008, top + 0.008), (0.007, top + 0.026), (0, top + 0.03)], 'z', (x, y + d, 0), 14), STAINLESS)
            m.put(h, 'metal', tube([(x, y - 0.1, top + 0.036), (x, y - 0.07, top + 0.03), (x, y + 0.07, top + 0.03), (x, y + 0.1, top + 0.036)], [0.005, 0.009, 0.009, 0.005], 12), STAINLESS)
        for y in (-2.2, -0.75, 0.62):
            top = sheer_at(y) + 0.021
            x = sx * (beam_at(y) - 0.085)
            m.put(h, 'metal', lathe([(0.041, top - 0.004), (0.052, top - 0.003), (0.052, top + 0.002), (0.042, top + 0.004)], 'z', (x, y, 0), 28, closed=True), STAINLESS)
            m.put(h, 'rubber', lathe([(0, top - 0.002), (0.042, top - 0.002), (0.042, top + 0.001), (0, top + 0.001)], 'z', (x, y, 0), 28), (0.03, 0.03, 0.03))
        x = sx * 0.93
        m.put(h, 'metal', pipe([(x, -1.8, 0.79), (x, -1.8, 0.87), (x, -2.6, 0.87), (x, -2.6, 0.79)], 0.012, 0.05, 12), STAINLESS)
        for lo, hi in ((-1.62, 0.52),):
            m.put(h, 'carpet', sheet(lambda u, v, sx=sx: (sx * lerp(beam_at(lerp(lo, hi, u)) - 0.17, beam_at(lerp(lo, hi, u)) - 0.24, v), lerp(lo, hi, u), lerp(DECK_Z + 0.01, FLOOR_Z, v)), 20, 6, 0.01, up=(-sx, 0, 0)), shade(CARPET_C, 0.05, 9.0, 0.12))
        m.put(h, 'lamp', rbox((0.012, 0.075, 0.022), (sx * (beam_at(3.05) + 0.012), 3.05, sheer_at(3.05) - 0.07), 0.004), (0.1, 0.8, 0.25) if sx > 0 else (0.85, 0.06, 0.05))

    outline = hull_section(STERN)
    ring = [(x, z) for x, z in outline] + [(-x, z) for x, z in outline[-2::-1]]
    m.put(h, 'flake', prism(ring, 0.03, 'y', STERN + 0.012, 0.0), hull_paint, dense=0.12)
    m.put(h, 'flake', rbox((1.9, 0.2, 0.05), (0, STERN + 0.1, 0.755), 0.02, 3), red, dense=0.12)
    m.put(h, 'metal', rbox((0.34, 0.12, 0.42), (0, STERN - 0.05, 0.56), 0.012), (0.42, 0.42, 0.43))
    m.put(h, 'metal', rbox((0.24, 0.14, 0.34), (0, STERN - 0.15, 0.62), 0.012), (0.3, 0.3, 0.31))
    m.put(h, 'rubber', pipe([(0.25, STERN + 0.05, 0.77), (0.24, STERN - 0.12, 0.98), (0.14, -3.42, 0.95)], 0.026, 0.1, 12), RUBBER_C)
    m.put(h, 'metal', torus(0.045, 0.011, (0, 3.6, 0.6), 24, 10, Matrix.Rotation(math.pi / 2, 4, 'Y')), STAINLESS)
    m.put(h, 'metal', rbox((0.09, 0.2, 0.03), (0, 3.4, 0.9), 0.008), STAINLESS)
    m.put(h, 'rubber', lathe([(0, -0.03), (0.024, -0.03), (0.016, 0), (0.024, 0.03), (0, 0.03)], 'x', (0, 3.47, 0.92), 20), RUBBER_C)

    deck_board(m, 0.52, 3.42, 0.16, DECK_Z)
    deck_board(m, -3.02, -1.6, 0.16, DECK_Z)
    m.put(h, 'carpet', sheet(lambda u, v: ((v * 2 - 1) * (beam_at(lerp(-1.62, 0.54, u)) - 0.22), lerp(-1.62, 0.54, u), FLOOR_Z), 16, 14, 0.02), shade(mix(CARPET_C, (0.12, 0.12, 0.12), 0.25), 0.05, 9.0, 0.16))
    for y, d in ((0.53, -1), (-1.61, 1)):
        m.put(h, 'flake', rbox((1.98, 0.02, DECK_Z - FLOOR_Z), (0, y, (DECK_Z + FLOOR_Z) / 2 - 0.004), 0.006), red, dense=0.12)
        m.put(h, 'metal', rbox((1.98, 0.034, 0.012), (0, y, DECK_Z + 0.004), 0.004), (0.62, 0.62, 0.63))
    m.put(h, 'carpet', rbox((0.5, 0.3, 0.16), (0, 0.38, FLOOR_Z + 0.08), 0.02, 3), shade(CARPET_C, 0.05, 9.0, 0.12), dense=0.1)
    for x0, x1, y0, y1 in ((-0.9, -0.2, 0.68, 1.66), (0.2, 0.9, 0.68, 1.66), (-0.15, 0.15, 0.68, 1.5), (-0.22, 0.22, 2.36, 2.84), (-0.86, -0.12, -1.84, -1.66 + 0.0), (0.12, 0.86, -1.84, -1.66), (-0.28, 0.28, -2.86, -2.32)):
        hatch(m, x0, x1, y0, y1, DECK_Z)
    for x, y, _ in ((-0.41, 2.0, 0), (0.41, 2.0, 0), (-0.5, -2.07, 0), (0.5, -2.07, 0)):
        fishing_seat(m, x, y + 0.04, 1.19 if y > 0 else 1.16)
    for sx in (1, -1):
        fishing_seat(m, sx * 0.6, -1.1, 0.83, low=True)
    m.put(h, 'flake', prism([(-1.36, FLOOR_Z), (-1.36, 0.7), (-0.9, 0.7), (-0.86, FLOOR_Z)], 0.42, 'x', 0, 0.03, 3), red, dense=0.12)
    m.put(h, 'vinyl', xform(pad(0.42, 0.44, 0.08, 0.0, (), (0.15, 0.29)), Matrix.Translation((0, -1.35, 0.735))), shade((0.2, 0.2, 0.21), 0.03, 8.0, 0.06), smooth=60)
    console(m, 1, True)
    console(m, -1, False)
    m.joint('steering', (0.6, -0.7, 1.12), 'hull')
    rim_grip(m, 'steering', (0.6, -0.7, 1.12), 0.95, 0.17)

    t = 'hull'
    alloy = shade((0.75, 0.75, 0.76), 0.02, 4.0, 0.04)
    m.put(t, 'metal', rbox((0.12, 1.15, 0.035), (0.3, 2.75, DECK_Z + 0.06), 0.012), (0.24, 0.24, 0.25))
    for y in (2.35, 3.05):
        m.put(t, 'plastic', rbox((0.16, 0.1, 0.06), (0.3, y, DECK_Z + 0.03), 0.014, 3), RIDE_BLACK)
    m.put(t, 'metal', tube([(0.3, 1.86, DECK_Z + 0.15), (0.28, 3.42, DECK_Z + 0.25)], [0.0165, 0.0165], 16), alloy)
    m.put(t, 'metal', rbox((0.07, 0.36, 0.05), (0.29, 3.0, DECK_Z + 0.14), 0.014, 3), (0.24, 0.24, 0.25))
    head = [superring(0, 0, w, hz, y, 28, 2.6) for y, w, hz in ((-0.17, 0.02, 0.015), (-0.16, 0.05, 0.035), (-0.05, 0.068, 0.05), (0.08, 0.062, 0.045), (0.14, 0.04, 0.03), (0.15, 0.015, 0.01))]
    m.put(t, 'plastic', xform(subdiv(loft(head), 1), Matrix.Translation((0.3, 1.78, DECK_Z + 0.145))), RIDE_BLACK, smooth=60)
    m.put(t, 'coat', xform(lathe([(0, 0.2), (0.02, 0.18), (0.046, 0.1), (0.05, 0.0), (0.05, -0.2), (0.03, -0.26), (0, -0.27)], 'x', (0, 0, 0), 26), Matrix.Translation((0.3, 3.44, DECK_Z + 0.27))), RIDE_BLACK)
    for k in range(2):
        a = k * math.pi + 0.5
        blade = lambda u, v, a=a: (0.3 - 0.27 + 0.05 * (v - 0.5) * math.sin(1.0), 3.44 + math.cos(a + (v - 0.5) * 0.7) * lerp(0.03, 0.14, u), DECK_Z + 0.27 + math.sin(a + (v - 0.5) * 0.7) * lerp(0.03, 0.14, u))
        m.put(t, 'plastic', sheet(blade, 10, 8, 0.005, up=(1, 0, 0)), RIDE_BLACK, smooth=60)
    m.put(t, 'plastic', prism([(-0.13, 0.0), (-0.13, 0.03), (0.13, 0.085), (0.15, 0.08), (0.15, 0.0)], 0.2, 'x', 0, 0.012, 3) if False else xform(rbox((0.2, 0.3, 0.035), (0, 0, 0), 0.012, 3), Matrix.Translation((-0.32, 2.62, DECK_Z + 0.05)) @ Matrix.Rotation(0.16, 4, 'X')), RIDE_BLACK)
    for k in range(6):
        m.put(t, 'rubber', xform(rbox((0.17, 0.012, 0.006), (0, -0.1 + 0.04 * k, 0.019), 0.002, 1), Matrix.Translation((-0.32, 2.62, DECK_Z + 0.05)) @ Matrix.Rotation(0.16, 4, 'X')), RUBBER_C)
    m.put(t, 'rubber', pipe([(-0.32, 2.77, DECK_Z + 0.03), (-0.3, 3.0, DECK_Z + 0.02), (0.05, 3.12, DECK_Z + 0.02), (0.24, 3.05, DECK_Z + 0.05)], 0.009, 0.1, 8), RUBBER_C)
    for i, (bx, tx, wrap) in enumerate(((-0.86, -0.42, (0.12, 0.2, 0.36)), (-0.77, -0.36, (0.36, 0.08, 0.07)), (-0.68, -0.3, (0.14, 0.15, 0.16)))):
        deck_rod(m, (bx, 0.74 + 0.05 * i, DECK_Z + 0.035), (tx, 2.72 + 0.04 * i, DECK_Z + 0.06), wrap)
    m.put(h, 'rubber', rbox((0.36, 0.035, 0.006), (-0.72, 1.3, DECK_Z + 0.058), 0.002), RUBBER_C)
    m.put(h, 'metal', tube([(0.3, -2.98, 0.7), (0.3, -2.98, 1.62)], [0.009, 0.007], 10), STAINLESS)
    m.put(h, 'lamp', lathe([(0, 1.62), (0.017, 1.62), (0.019, 1.65), (0.012, 1.675), (0, 1.68)], 'z', (0.3, -2.98, 0), 18), (0.95, 0.95, 0.9))
    outboard(m, 'motor', (0, -3.4, 0.78))
    write_model(m)
