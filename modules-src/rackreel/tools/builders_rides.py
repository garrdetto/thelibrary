"""The side-by-side and the quad: sheet-metal and moulded bodies, tube frames, working wheels, wishbones and coil springs, stitched seats.
Seats, wheel hubs and controls sit where `systems/VehicleController.ts` and `game/Grips.ts` expect them."""

RIDE_BLACK = (0.13, 0.13, 0.135)
RIDE_PLASTIC = (0.165, 0.165, 0.17)
RUBBER_C = (0.17, 0.165, 0.16)
CAST = (0.66, 0.66, 0.66)
MUD_LOW, MUD_HIGH = 0.1, 0.62


def grimy(color, amount=0.55):
    return muddy(shade(color, 0.04, 5.0, 0.14), MUD_LOW, MUD_HIGH, amount)


def wedge(section, a0, a1, pinch=0.0):
    """A block of (radius, along) outline standing across the angle a0..a1 round the x axis, its top drawn in by `pinch`."""
    bm = new_bm()
    top = max(r for r, _ in section)
    low = min(r for r, _ in section)
    sides = []
    for a, d in ((a0, 1), (a1, -1)):
        row = []
        for r, t in section:
            aa = a + d * pinch * (r - low) / max(1e-6, top - low)
            row.append(bm.verts.new((t, math.cos(aa) * r, math.sin(aa) * r)))
        sides.append(row)
    n = len(section)
    bm.faces.new(sides[0])
    bm.faces.new(sides[1][::-1])
    for i in range(n):
        bm.faces.new((sides[0][i], sides[0][(i + 1) % n], sides[1][(i + 1) % n], sides[1][i]))
    return outward(bm)


def ride_wheel(m, name, at, side, R, W, rim, spokes=7, pitch=17, alloy=CAST, parent=None):
    """A knobby tyre on a cast rim. `side` is +1 for the right-hand wheel."""
    m.joint(name, at, parent)
    move = Matrix.Translation(Vector(at))
    put = lambda surf, bm, c, **o: m.put(name, surf, xform(bm, move), c, **o)
    ty = muddy(RUBBER_C, -1, -0.5, 0)
    caked = lambda co, n: mix(ty(co, n), (0.42, 0.34, 0.24), max(0.0, min(1.0, 0.42 + 0.9 * n3(co, 9.0))) * 0.6)
    half = [(rim, 0.37), (rim + 0.01, 0.415), (rim + 0.03, 0.46), (rim + (R - rim) * 0.5, 0.5), (R - 0.062, 0.488), (R - 0.036, 0.44), (R - 0.022, 0.33), (R - 0.018, 0.16)]
    carcass = [(r, t * W) for r, t in half] + [(R - 0.017, 0.0)] + [(r, -t * W) for r, t in half[::-1]]
    put('rubber', lathe(carcass, 'x', seg=56, closed=True), caked, smooth=50)
    for s in (1, -1):
        for r in (rim + 0.022, rim + 0.05):
            put('rubber', lathe([(r - 0.003, s * W * 0.462), (r - 0.001, s * (W * 0.49 + 0.003)), (r + 0.001, s * (W * 0.49 + 0.003)), (r + 0.003, s * W * 0.462)], 'x', seg=56, closed=True), caked, smooth=50)
    step = math.tau / pitch
    for i in range(pitch):
        a = i * step
        for s in (1, -1):
            o = a + (step * 0.5 if s < 0 else 0)
            shoulder = [(R - 0.002, s * W * 0.25), (R - 0.006, s * W * 0.4), (R - 0.03, s * W * 0.5), (R - 0.066, s * W * 0.515), (R - 0.07, s * W * 0.47), (R - 0.034, s * W * 0.38), (R - 0.032, s * W * 0.25)]
            put('rubber', wedge(shoulder, o - step * 0.25, o + step * 0.2, 0.014), caked, smooth=25)
            short = [(R - 0.006, s * W * 0.34), (R - 0.03, s * W * 0.47), (R - 0.05, s * W * 0.505), (R - 0.04, s * W * 0.38)]
            put('rubber', wedge(short, o + step * 0.36, o + step * 0.58, 0.012), caked, smooth=25)
            for k, (t0, t1, lead) in enumerate(((0.03, 0.2, 0.08), (0.03, 0.13, 0.55))):
                bm = new_bm()
                rows = []
                for r, grow in ((R - 0.024, 1.0), (R, 0.82)):
                    ring = []
                    for t, da in ((t0, -0.02), (t1, 0.1), (t1, 0.42), (t0, 0.3)):
                        tm, am = (t0 + t1) / 2, 0.2
                        tt, dd = tm + (t - tm) * grow, am + (da - am) * grow
                        ang = o + (lead + dd) * step
                        ring.append(bm.verts.new((s * tt * W, math.cos(ang) * r, math.sin(ang) * r)))
                    rows.append(ring)
                bm.faces.new(rows[1])
                for q in range(4):
                    bm.faces.new((rows[0][q], rows[0][(q + 1) % 4], rows[1][(q + 1) % 4], rows[1][q]))
                put('rubber', outward(bm), caked, smooth=25)
    f = side
    dark = lambda co, n: mix((0.2, 0.2, 0.205), (0.42, 0.34, 0.24), max(0.0, min(0.55, 0.2 + 0.7 * n3(co, 7.0))))
    face = lambda co, n: mix(alloy, (0.42, 0.34, 0.24), max(0.0, min(0.4, 0.05 + 0.5 * n3(co, 8.0))))
    put('coat', lathe([(rim - 0.004, -W * 0.4), (rim + 0.008, -W * 0.405), (rim + 0.008, -W * 0.385), (rim, -W * 0.36), (rim - 0.012, -W * 0.2), (rim - 0.02, 0), (rim - 0.012, W * 0.25), (rim, W * 0.36), (rim + 0.008, W * 0.385), (rim + 0.008, W * 0.405), (rim - 0.004, W * 0.4), (rim - 0.018, W * 0.25), (rim - 0.027, 0), (rim - 0.018, -W * 0.25)], 'x', seg=48, closed=True), dark, smooth=50)
    put('metal', lathe([(rim - 0.022, f * W * 0.36), (rim - 0.02, f * (W * 0.4 + 0.006)), (rim - 0.012, f * (W * 0.4 + 0.012)), (rim + 0.004, f * (W * 0.4 + 0.012)), (rim + 0.012, f * (W * 0.4 + 0.004)), (rim + 0.01, f * W * 0.38)], 'x', seg=48, closed=True), face, smooth=40)
    for k in range(16):
        a = (k + 0.5) / 16 * math.tau
        put('metal', bolt((f * (W * 0.4 + 0.011), math.cos(a) * (rim - 0.004), math.sin(a) * (rim - 0.004)), 'x', 0.0048, 0.006, f), (0.8, 0.78, 0.74))
    dish = f * W * 0.24
    for k in range(spokes):
        a = k / spokes * math.tau
        for lean in (0.13, -0.13):
            rows = []
            for r, off, wx, wt in ((0.036, 0.0, 0.017, 0.013), (0.07, 0.35, 0.013, 0.011), (rim * 0.72, 0.85, 0.011, 0.01), (rim - 0.012, 1.15, 0.016, 0.013)):
                aa = a + lean * off
                c = Vector((dish + f * 0.03 * smooth01(0.05, rim, r), math.cos(aa) * r, math.sin(aa) * r))
                across = Vector((0, -math.sin(aa), math.cos(aa)))
                rows.append([tuple(c + Vector((1, 0, 0)) * (math.copysign(abs(math.cos(q)) ** 0.6, math.cos(q)) * wx) + across * (math.copysign(abs(math.sin(q)) ** 0.6, math.sin(q)) * wt)) for q in [j / 10 * math.tau for j in range(10)]])
            put('metal', loft(rows), face, smooth=50)
    put('metal', lathe([(0, dish + f * 0.028), (0.03, dish + f * 0.028), (0.036, dish + f * 0.022), (0.05, dish + f * 0.012), (0.056, dish - f * 0.012), (0, dish - f * 0.012)], 'x', seg=30), face)
    put('plastic', lathe([(0, dish + f * 0.046), (0.018, dish + f * 0.045), (0.024, dish + f * 0.04), (0.025, dish + f * 0.026), (0, dish + f * 0.026)], 'x', seg=26), RIDE_BLACK)
    for k in range(4):
        a = k / 4 * math.tau + 0.4
        put('metal', lathe([(0.0088, dish + f * 0.012), (0.0088, dish + f * 0.03), (0.005, dish + f * 0.036), (0, dish + f * 0.036)], 'x', (0, math.cos(a) * 0.04, math.sin(a) * 0.04), 6), (0.86, 0.85, 0.82))
    put('metal', lathe([(0.045, -f * 0.03), (rim * 0.68, -f * 0.03), (rim * 0.68, -f * 0.036), (0.045, -f * 0.036)], 'x', seg=36, closed=True), (0.6, 0.57, 0.54))
    put('metal', lathe([(0.0, -f * 0.09), (0.036, -f * 0.09), (0.046, -f * 0.05), (0.046, 0), (0, 0)], 'x', seg=20), (0.4, 0.39, 0.38))


def spring(m, joint, a, b, coil, tube_c=(0.7, 0.7, 0.7), r=0.034):
    a, b = Vector(a), Vector(b)
    m.put(joint, 'metal', along(lambda L: lathe([(0, 0.0), (0.011, 0.0), (0.011, L * 0.62), (0, L * 0.62)], 'z', seg=12), a, b), (0.86, 0.86, 0.86))
    m.put(joint, 'coat', along(lambda L: lathe([(0, L * 0.45), (r * 0.62, L * 0.45), (r * 0.66, L * 0.5), (r * 0.66, L * 0.93), (r * 0.4, L), (0, L)], 'z', seg=18), a, b), tube_c)
    m.put(joint, 'metal', along(lambda L: tube([(r * 0.92, -r * 0.15 * 0, L * 0.6), (r * 1.75, 0, L * 0.62), (r * 1.75, 0, L * 0.9)], [0.0001, 0.0001, 0.0001], 4), a, b), RIDE_BLACK)
    m.put(joint, 'coat', along(lambda L: helix((0, 0, 0), r, 0.0062, L * 0.1, L * 0.86, 8.5, seg=8), a, b), coil)
    for t in (0.09, 0.87):
        m.put(joint, 'metal', along(lambda L, t=t: lathe([(0, L * t - 0.004), (r + 0.007, L * t - 0.004), (r + 0.007, L * t + 0.004), (0, L * t + 0.004)], 'z', seg=20), a, b), (0.4, 0.4, 0.4))


def corner(m, joint, side, y, z, hub_x, frame_x, tower, coil, steer=False):
    """Double wishbones, spring, half shaft and brake for one wheel."""
    s = side
    arm = grimy((0.17, 0.17, 0.175), 0.7)
    for (iz, oz, spread) in ((z - 0.03, z - 0.075, 0.17), (z + 0.15, z + 0.085, 0.13)):
        for d in (1, -1):
            m.put(joint, 'coat', pipe([(s * frame_x, y + d * spread, iz), (s * (hub_x - 0.12), y + d * spread * 0.35, (iz + oz) / 2 + 0.004), (s * (hub_x - 0.02), y, oz)], 0.0145, 0.1, 10), arm)
            m.put(joint, 'rubber', lathe([(0, -0.03), (0.021, -0.03), (0.021, 0.03), (0, 0.03)], 'y', (s * frame_x, y + d * spread, iz), 14), RUBBER_C)
        m.put(joint, 'metal', lathe([(0, -0.022), (0.016, -0.02), (0.02, 0), (0.014, 0.02), (0, 0.022)], 'z', (s * (hub_x - 0.015), y, oz), 14), (0.45, 0.44, 0.42))
    m.put(joint, 'metal', rbox((0.05, 0.075, 0.2), (s * (hub_x + 0.005), y, z + 0.005), 0.014), grimy((0.4, 0.39, 0.38)))
    spring(m, joint, (s * (hub_x - 0.12), y + 0.03, z - 0.01), tower, coil)
    a, b = Vector((s * (frame_x - 0.04), y, z + 0.05)), Vector((s * (hub_x - 0.02), y, z))
    m.put(joint, 'metal', tube([tuple(a), tuple(b)], [0.0125, 0.0125], 12), grimy((0.5, 0.49, 0.47)))
    for c, d in ((a, b - a), (b, a - b)):
        d = d.normalized()
        ribs = [(0.036 - 0.0028 * k + (0.005 if k % 2 else 0), 0.012 * k) for k in range(8)]
        m.put(joint, 'rubber', along(lambda L, ribs=ribs: lathe([(0, 0)] + ribs + [(0, 0.086)], 'z', seg=18), c, c + d * 0.1), RUBBER_C, smooth=50)
    m.put(joint, 'coat', rbox((0.05, 0.075, 0.055), (s * (hub_x + 0.02), y - 0.085, z + 0.06), 0.01, rot=Matrix.Rotation(0.6, 4, 'X')), (0.62, 0.1, 0.07))
    m.put(joint, 'rubber', pipe([(s * (hub_x + 0.01), y - 0.09, z + 0.09), (s * (hub_x - 0.07), y - 0.14, z + 0.2), (s * frame_x, y - 0.1, z + 0.24)], 0.005, 0.06, 8), RUBBER_C)
    if steer:
        m.put(joint, 'metal', tube([(s * (frame_x - 0.08), y - 0.1, z + 0.06), (s * (hub_x - 0.01), y - 0.1, z + 0.01)], [0.0085, 0.0085], 10), (0.7, 0.69, 0.67))
        m.put(joint, 'rubber', lathe([(0, 0)] + [(0.022 + (0.004 if k % 2 else 0), 0.014 * k) for k in range(1, 7)] + [(0, 0.098)], 'x', (s * (frame_x - 0.05) - 0.049, y - 0.1, z + 0.058), 14), RUBBER_C)


def pad(w, l, t, bolster=0.03, seams=(), cross=(), nose=0.0, n=36, rows=22, taper=0.0):
    """An upholstered cushion lying in x, y 0..l with its padded face up. `seams` and `cross` press stitched channels along and across it."""
    out = []
    for i in range(rows + 1):
        f = i / rows
        y = l * f
        end = min(1.0, (min(f, 1 - f) * l) / (t * 0.75))
        round_ = math.sqrt(max(0.02, 1 - (1 - end) ** 2))
        hx = w / 2 * (0.9 + 0.1 * round_) * (1 - taper * f)
        hz = t / 2 * (0.35 + 0.65 * round_)
        ring = []
        for x, yy, z in superring(0, 0, hx, hz, y, n, 3.2):
            if z > 0:
                u = abs(x) / (w / 2)
                lift = bolster * smooth01(0.55, 0.85, u) * (1 - 0.5 * smooth01(0.9, 1.0, u)) * smooth01(0.0, 0.12, min(f, 1 - f))
                groove = sum(0.009 * math.exp(-((abs(x) - s) / 0.006) ** 2) for s in seams) + sum(0.008 * math.exp(-((y - c) / 0.007) ** 2) for c in cross if u < 0.62)
                z += (lift - groove + nose * smooth01(0.7, 1.0, 1 - f)) * smooth01(0.0, hz * 0.6, z)
            ring.append((x, yy, z))
        out.append(ring)
    return loft(out)


def upright(at, lean):
    """Stands a pad up as a backrest facing forward, leaning back by `lean` radians."""
    s, c = math.sin(lean), math.cos(lean)
    return Matrix.Translation(Vector(at)) @ Matrix(((-1, 0, 0, 0), (0, -s, c, 0), (0, c, s, 0), (0, 0, 0, 1)))


def windscreen(m, joint, surf, fn, nu, nv, color):
    """A curved pane as one layer (two would show their grid through each other), with a rounded rubber edge round it."""
    m.put(joint, surf, sheet(fn, nu, nv, 0, up=(0, 1, 0)), color)
    edge = [fn(i / nu, 0) for i in range(nu + 1)] + [fn(1, j / nv) for j in range(1, nv + 1)] + [fn(1 - i / nu, 1) for i in range(1, nu + 1)]
    m.put(joint, 'rubber', tube(edge, [0.0035] * len(edge), 8), RIDE_BLACK)


def rim_grip(m, joint, at, tilt, R, r=0.0125, spokes=(0, 2.35, 3.93), hub=0.036, spoke_c=(0.3, 0.3, 0.305)):
    """A steering wheel whose face looks back at the driver, `tilt` radians from flat."""
    face = Matrix.Translation(Vector(at)) @ Matrix.Rotation(tilt, 4, 'X')
    grip = new_bm()
    seg, rs = 60, 12
    rows = []
    for i in range(seg):
        a = i / seg * math.tau
        fat = r * (1 + 0.1 * (1 if abs(math.cos(a)) > 0.75 else 0))
        rows.append([grip.verts.new(((R + math.cos(b) * fat) * math.cos(a), (R + math.cos(b) * fat) * math.sin(a), math.sin(b) * fat * 1.1)) for b in [j / rs * math.tau for j in range(rs)]])
    for i in range(seg):
        for j in range(rs):
            grip.faces.new((rows[i][j], rows[(i + 1) % seg][j], rows[(i + 1) % seg][(j + 1) % rs], rows[i][(j + 1) % rs]))
    m.put(joint, 'vinyl', xform(outward(grip), face), RIDE_BLACK, smooth=60)
    for a in spokes:
        a -= math.pi / 2
        rows = []
        for q, wx, wz in ((hub * 0.6, 0.017, 0.005), (R * 0.55, 0.0125, 0.004), (R, 0.016, 0.0045)):
            c, s = math.cos(a), math.sin(a)
            drop = -0.03 * (1 - q / R)
            rows.append([(c * q - s * u * wx, s * q + c * u * wx, drop + v * wz) for u, v in ((-1, -0.6), (-0.7, -1), (0.7, -1), (1, -0.6), (1, 0.6), (0.7, 1), (-0.7, 1), (-1, 0.6))])
        m.put(joint, 'metal', xform(loft(rows), face), spoke_c)
    m.put(joint, 'plastic', xform(lathe([(0, -0.05), (hub * 0.85, -0.05), (hub, -0.03), (hub, -0.016), (hub * 0.8, -0.008), (0, -0.006)], 'z', seg=28), face), RIDE_BLACK)
    m.put(joint, 'coat', xform(lathe([(0, -0.0052), (hub * 0.42, -0.0052), (hub * 0.42, -0.012)], 'z', seg=24), face), (0.62, 0.62, 0.6))
    return face


def trail_map(co, n):
    k = n3((co[0] * 1.0, co[2] * 1.0, 3.1), 26.0)
    path = abs(n3((co[0], co[2], 9.0), 14.0))
    if path < 0.035:
        return (0.95, 0.85, 0.35)
    return (0.12, 0.3, 0.5) if k > 0.22 else mix((0.12, 0.26, 0.14), (0.26, 0.36, 0.18), k + 0.5)


UTV_PAINT = (0.13, 0.33, 0.17)
UTV_HOOD = [(0.5, 0.58, 1.125), (0.8, 0.56, 1.118), (1.1, 0.53, 1.085), (1.3, 0.5, 1.035), (1.4, 0.475, 0.99)]


def utv_hood_edge(y):
    return curve([(k[0], k[1]) for k in UTV_HOOD], y), curve([(k[0], k[2]) for k in UTV_HOOD], y)


def utv_arch(y, cy, r=0.47, z=0.38):
    return z + math.sqrt(max(0.012, r * r - (y - cy) ** 2))


def build_utv():
    m = Kit('utv', ao_dist=0.5, ao_strength=0.72)
    b = 'body'
    green = shade(UTV_PAINT, 0.03, 4.0, 0.07)
    paint_low = muddy(green, 0.3, 0.78, 0.5)
    plastic = grimy(RIDE_PLASTIC, 0.5)
    cage = shade((0.15, 0.15, 0.155), 0.03, 5.0, 0.12)

    def hood(u, v):
        y = lerp(0.5, 1.405, u)
        s = v * 2 - 1
        w, zc = utv_hood_edge(y)
        a = abs(s)
        z = zc - 0.045 * a ** 2.4 - 0.055 * smooth01(0.9, 1.0, a) ** 2 - 0.03 * smooth01(0.95, 1.0, u) ** 2
        z += 0.02 * (1 - smooth01(0.44, 0.52, a + 0.12 * u)) * smooth01(0.05, 0.12, u) * (1 - smooth01(0.84, 0.92, u))
        z -= 0.006 * math.exp(-((a - 0.72) / 0.03) ** 2)
        return (s * w, y - 0.085 * a ** 2.6 * smooth01(0.4, 1.0, u), z)
    m.put(b, 'coat', sheet(hood, 30, 52, 0.006), green)
    for k in range(6):
        y = 0.62 + 0.035 * k
        w, z = utv_hood_edge(y)
        m.put(b, 'plastic', rbox((0.3, 0.014, 0.012), (0, y, z + 0.0185), 0.004, rot=Matrix.Rotation(-0.25, 4, 'X')), RIDE_BLACK)
    for sx in (1, -1):
        def fender(u, v, sx=sx):
            y = lerp(0.505, 1.45, u)
            w, zc = utv_hood_edge(min(y, 1.4))
            zh = zc - 0.075 - 0.03 * smooth01(0.95, 1.0, (y - 0.5) / 0.905) ** 2
            x0, x1 = w - 0.012, 0.735 - 0.05 * smooth01(1.2, 1.46, y) - 0.02 * smooth01(0.65, 0.5, y)
            za = utv_arch(y, 1.0)
            top = max(za + 0.045, zh - 0.07 * v)
            z = lerp(lerp(zh, top, smooth01(0.0, 0.72, v)), za, smooth01(0.68, 1.0, v) ** 1.4)
            return (sx * lerp(x0, x1, min(1.0, v / 0.82) ** 0.9 if v < 0.82 else 1.0), y, z)
        m.put(b, 'coat', sheet(fender, 30, 22, 0.006, up=(sx, 0, 1)), paint_low)
        for cy, y0, y1, cx in ((1.0, 0.52, 1.462, 0.735), (-1.0, -1.49, -0.52, 0.735)):
            lip = []
            for i in range(37):
                y = lerp(y0, y1, i / 36)
                z = utv_arch(y, cy)
                xo = cx - (0.05 * smooth01(1.2, 1.46, y) + 0.02 * smooth01(0.65, 0.5, y) if cy > 0 else 0)
                d = Vector((0, y - cy, z - 0.38)).normalized()
                pts = []
                for px, pr in ((-0.014, -0.004), (-0.008, 0.016), (0.02, 0.014), (0.046, 0.0), (0.05, -0.014), (0.044, -0.022), (0.012, -0.012)):
                    pts.append((sx * (xo + px), y + d.y * pr, z + d.z * pr))
                lip.append(pts)
            m.put(b, 'plastic', loft(lip), plastic, smooth=60)
            def liner(u, v, sx=sx, cy=cy, y0=y0, y1=y1):
                y = lerp(y0, y1, u)
                return (sx * lerp(0.3, 0.73, v), y, utv_arch(y, cy, 0.462) - 0.004)
            m.put(b, 'plastic', sheet(liner, 24, 4, 0.004), grimy((0.13, 0.13, 0.135), 0.9))
            for i in range(5):
                y = lerp(y0 + 0.1, y1 - 0.1, i / 4)
                m.put(b, 'metal', bolt((sx * (cx + 0.018), y, utv_arch(y, cy) + 0.012), 'z', 0.0055, 0.005), (0.6, 0.6, 0.6))

    def fascia(u, v):
        s = u * 2 - 1
        w = lerp(0.5, 0.42, v)
        y = 1.425 - 0.1 * abs(s) ** 2.6 + 0.045 * math.sin(v * 2.4) - 0.05 * smooth01(0.75, 1.0, v)
        crown = 0.945 - 0.045 * abs(s) ** 2.4 - 0.06 * smooth01(0.85, 1.0, abs(s)) ** 2
        return (s * w, y - 0.012 * (1 - v), lerp(crown, 0.47, v))
    m.put(b, 'plastic', sheet(fascia, 36, 20, 0.02, up=(0, 1, 0)), plastic)
    m.put(b, 'plastic', rbox((0.4, 0.03, 0.2), (0, 1.462, 0.73), 0.02), (0.05, 0.05, 0.05))
    for k in range(6):
        m.put(b, 'coat', rbox((0.39, 0.02, 0.011), (0, 1.478, 0.65 + 0.031 * k), 0.004, rot=Matrix.Rotation(0.35, 4, 'X')), RIDE_BLACK)
    m.put(b, 'coat', pipe([(-0.2, 1.478, 0.625), (-0.23, 1.476, 0.845), (0.23, 1.476, 0.845), (0.2, 1.478, 0.625), (-0.19, 1.478, 0.625)], 0.009, 0.04, 10), green)
    for sx in (1, -1):
        socket = Matrix.Translation(Vector((sx * 0.37, 1.425, 0.852))) @ Matrix.Rotation(-sx * 0.3, 4, 'Z') @ Matrix.Diagonal(Vector((1.2, 1, 1.5, 1)))
        shape = [(-0.12, -0.016), (-0.105, -0.034), (0.085, -0.04), (0.118, 0.018), (0.108, 0.04), (-0.11, 0.03)]
        shape = [(sx * u, v) for u, v in shape]
        if sx < 0:
            shape = shape[::-1]
        m.put(b, 'plastic', xform(prism(shape, 0.05, 'y', 0.004, 0.008), socket @ Matrix.Diagonal(Vector((1.09, 1, 1.22, 1)))), RIDE_BLACK)
        m.put(b, 'mirror', xform(prism([(u * 0.96, v * 0.9) for u, v in shape], 0.006, 'y', 0.028, 0.001), socket), (0.32, 0.33, 0.35))
        for k in range(3):
            c = (sx * (-0.066 + 0.066 * k), 0.03, -0.004)
            m.put(b, 'mirror', xform(lathe([(0.008, 0.004), (0.02, 0.007), (0.0265, 0.017), (0.028, 0.017)], 'y', c, 26), socket), (0.86, 0.87, 0.88))
            m.put(b, 'headlamp', xform(lathe([(0, 0.0155), (0.009, 0.0135), (0.0125, 0.007), (0, 0.006)], 'y', c, 18), socket), (1.0, 0.97, 0.9))
        m.put(b, 'headlamp', xform(prism([(sx * -0.108, 0.02), (sx * 0.104, 0.029), (sx * 0.102, 0.034), (sx * -0.106, 0.0255)][::sx], 0.01, 'y', 0.034, 0.001), socket), (1.0, 0.98, 0.94))
        m.put(b, 'glass', xform(prism(shape, 0.006, 'y', 0.05, 0.002), socket), (0.75, 0.8, 0.84))
        m.put(b, 'lamp', rbox((0.012, 0.05, 0.022), (sx * 0.752, 0.6, 0.76), 0.004), (0.95, 0.5, 0.08))

    for sx in (1, -1):
        m.put(b, 'coat', pipe([(sx * 0.3, 1.36, 0.42), (sx * 0.33, 1.5, 0.47), (sx * 0.34, 1.56, 0.62), (sx * 0.31, 1.5, 0.83)], 0.02, 0.07, 14), cage)
        m.put(b, 'coat', pipe([(sx * 0.33, 1.51, 0.5), (sx * 0.52, 1.46, 0.53), (sx * 0.6, 1.34, 0.55)], 0.016, 0.07, 12), cage)
        m.put(b, 'coat', prism([(1.44, 0.4), (1.53, 0.44), (1.55, 0.6), (1.5, 0.62), (1.46, 0.5)], 0.008, 'x', sx * 0.2, 0.002), cage)
        m.put(b, 'coat', torus(0.022, 0.007, (sx * 0.27, 1.545, 0.45), 20, 8, Matrix.Rotation(math.pi / 2, 4, 'Y')), (0.7, 0.12, 0.08))
    m.put(b, 'coat', pipe([(-0.31, 1.5, 0.83), (-0.2, 1.525, 0.85), (0.2, 1.525, 0.85), (0.31, 1.5, 0.83)], 0.02, 0.07, 14), cage)
    m.put(b, 'coat', tube([(-0.33, 1.553, 0.58), (0.33, 1.553, 0.58)], [0.018, 0.018], 14), cage)
    m.put(b, 'coat', sheet(lambda u, v: (lerp(-0.3, 0.3, v), lerp(1.36, 1.5, u), 0.36 + 0.13 * u ** 1.8), 8, 8, 0.006), grimy((0.3, 0.3, 0.3)))
    m.put(b, 'coat', rbox((0.3, 0.1, 0.012), (0, 1.49, 0.435), 0.003), cage)
    m.put(b, 'metal', lathe([(0, -0.075), (0.05, -0.075), (0.05, -0.068), (0.026, -0.066), (0.026, 0.066), (0.05, 0.068), (0.05, 0.075), (0, 0.075)], 'x', (0, 1.49, 0.495), 28), (0.4, 0.4, 0.41))
    m.put(b, 'metal', lathe([(0.026, -0.064)] + [(0.0385 + (0.0035 if k % 2 else 0), -0.063 + 0.126 * k / 36) for k in range(37)] + [(0.026, 0.064)], 'x', (0, 1.49, 0.495), 24), (0.74, 0.74, 0.74), smooth=20)
    for sx, l in ((1, 0.075), (-1, 0.105)):
        m.put(b, 'coat', lathe([(0, 0), (0.042, 0), (0.046, 0.008), (0.046, l - 0.012), (0.036, l), (0, l)] if sx > 0 else [(0, 0), (0.042, 0), (0.046, -0.008), (0.046, -l + 0.012), (0.036, -l), (0, -l)], 'x', (sx * 0.078, 1.49, 0.495), 28), RIDE_BLACK)
    for z in (0.468, 0.525):
        m.put(b, 'metal', lathe([(0, -0.085), (0.011, -0.085), (0.0125, -0.08), (0.0125, 0.08), (0.011, 0.085), (0, 0.085)], 'x', (0, 1.57, z), 16), (0.7, 0.7, 0.7))
    for x in (-0.094, 0.094):
        m.put(b, 'coat', rbox((0.012, 0.03, 0.09), (x, 1.562, 0.496), 0.004), cage)
    m.put(b, 'coat', tube([(0.0 + 0.017 * math.cos(a), 1.592 - 0.006 * a, 0.47 + 0.02 * math.sin(a)) for a in [0.3 + 4.6 * k / 16 for k in range(17)]], [0.0065] * 17, 8), (0.72, 0.13, 0.08))

    for sx in (1, -1):
        m.put(b, 'coat', pipe([(sx * 0.27, 1.42, 0.4), (sx * 0.28, 0.9, 0.34), (sx * 0.3, 0.5, 0.31), (sx * 0.3, -0.6, 0.31), (sx * 0.27, -1.0, 0.36), (sx * 0.26, -1.42, 0.44)], 0.021, 0.12, 12), cage)
        m.put(b, 'coat', pipe([(sx * 0.29, 1.3, 0.62), (sx * 0.3, 0.72, 0.62), (sx * 0.31, 0.62, 0.36)], 0.017, 0.08, 10), cage)
        m.put(b, 'coat', pipe([(sx * 0.3, -0.52, 0.34), (sx * 0.31, -0.62, 0.74), (sx * 0.29, -1.4, 0.74), (sx * 0.27, -1.42, 0.44)], 0.017, 0.08, 10), cage)
        corner(m, b, sx, 1.0, 0.36, 0.56, 0.27, (sx * 0.33, 1.05, 0.82), (0.78, 0.16, 0.08), True)
        corner(m, b, sx, -1.0, 0.36, 0.56, 0.27, (sx * 0.36, -0.95, 0.83), (0.78, 0.16, 0.08))
    m.put(b, 'metal', sheet(lambda u, v: (lerp(-0.33, 0.33, v), lerp(-1.25, 1.36, u), 0.285 + 0.07 * smooth01(0.86, 1.0, u)), 24, 6, 0.006), grimy((0.5, 0.5, 0.5), 0.9))
    m.put(b, 'metal', rbox((0.34, 0.42, 0.26), (0.02, -0.78, 0.5), 0.03), grimy((0.42, 0.42, 0.42), 0.8))
    for k in range(9):
        m.put(b, 'metal', rbox((0.27, 0.007, 0.13), (0.02, -0.63 - 0.028 * k, 0.665), 0.002, 1), (0.5, 0.5, 0.5))
    m.put(b, 'metal', lathe([(0, 0.0), (0.05, 0.0), (0.072, 0.02), (0.072, 0.3), (0.05, 0.32), (0, 0.32)], 'x', (-0.17, -1.31, 0.6), 28), grimy((0.62, 0.6, 0.57), 0.5))
    m.put(b, 'metal', pipe([(0.15, -1.31, 0.6), (0.22, -1.33, 0.6), (0.235, -1.52, 0.585)], 0.022, 0.06, 14), (0.55, 0.5, 0.45))
    for sx in (1, -1):
        m.put(b, 'metal', lathe([(0, 0), (0.1, 0), (0.13, 0.03), (0.13, 0.07), (0.1, 0.09), (0, 0.09)], 'x', (0.2, -0.62, 0.46), 28) if sx > 0 else lathe([(0, 0), (0.1, 0), (0.12, 0.02), (0.12, 0.05), (0, 0.05)], 'x', (0.2, -0.88, 0.5), 28), grimy(RIDE_PLASTIC))

    m.put(b, 'plastic', sheet(lambda u, v: (lerp(-0.7, 0.7, v), lerp(-0.12, 0.56, u), 0.42 + 0.006 * (0.5 + 0.5 * math.sin(v * 118)) + 0.17 * smooth01(0.72, 1.0, u) ** 1.5), 10, 112, 0), plastic, smooth=60)
    m.put(b, 'plastic', sheet(lambda u, v: (lerp(-0.6, 0.6, v), 0.56 + 0.025 * math.sin(u * 3), lerp(0.56, 1.0, u)), 10, 14, 0.015, up=(0, -1, 0)), plastic)
    for sx in (1, -1):
        sill = [(-0.56, 0.3), (-0.52, 0.46), (-0.15, 0.45), (0.3, 0.45), (0.5, 0.53), (0.55, 0.42), (0.5, 0.3)]
        m.put(b, 'plastic', prism(sill, 0.09, 'x', sx * 0.7, 0.022, 3), grimy(RIDE_PLASTIC, 0.8))
        for k in range(7):
            m.put(b, 'rubber', rbox((0.07, 0.012, 0.006), (sx * 0.7, -0.4 + 0.1 * k, 0.4675 - 0.0017 * k), 0.002, 1), RUBBER_C)
        m.put(b, 'coat', pipe([(sx * 0.738, -0.5, 0.34), (sx * 0.775, -0.42, 0.32), (sx * 0.775, 0.36, 0.32), (sx * 0.738, 0.45, 0.34)], 0.018, 0.06, 12), cage)
        door = [(-0.5, 0.5), (-0.52, 0.93), (-0.46, 0.965), (-0.05, 0.85), (0.24, 0.84), (0.43, 0.97), (0.49, 0.94), (0.5, 0.62), (0.4, 0.5)]
        m.put(b, 'coat', prism(door, 0.022, 'x', sx * 0.722, 0.008, 3), paint_low, dense=0.12)
        inset = [(-0.44, 0.555), (-0.45, 0.8), (-0.05, 0.735), (0.24, 0.73), (0.41, 0.8), (0.41, 0.62), (0.35, 0.555)]
        m.put(b, 'plastic', prism(inset, 0.02, 'x', sx * 0.7295, 0.01, 3), grimy(RIDE_PLASTIC, 0.6), dense=0.12)
        for k in range(3):
            m.put(b, 'plastic', prism([(-0.4, 0.6 + 0.045 * k), (0.34, 0.6 + 0.04 * k), (0.34, 0.612 + 0.04 * k), (-0.4, 0.612 + 0.045 * k)], 0.012, 'x', sx * 0.739, 0.004), grimy(RIDE_PLASTIC, 0.6))
        m.put(b, 'plastic', prism([(-0.5, 0.5), (-0.505, 0.85), (-0.05, 0.8), (0.24, 0.8), (0.48, 0.88), (0.48, 0.6), (0.4, 0.5)], 0.014, 'x', sx * 0.705, 0.004), RIDE_PLASTIC)
        m.put(b, 'coat', rbox((0.02, 0.085, 0.024), (sx * 0.742, -0.4, 0.875), 0.007, rot=Matrix.Rotation(-0.28, 4, 'X')), RIDE_BLACK)
        for z in (0.62, 0.84):
            m.put(b, 'metal', lathe([(0, z - 0.035), (0.0095, z - 0.035), (0.0095, z + 0.035), (0, z + 0.035)], 'z', (sx * 0.73, 0.505, 0), 14), (0.35, 0.35, 0.35))

    m.put(b, 'plastic', rbox((1.3, 0.5, 0.3), (0, -0.28, 0.6), 0.03, 3), plastic, dense=0.15)
    vinyl, accent = shade((0.17, 0.17, 0.175), 0.03, 8.0, 0.06), shade((0.4, 0.41, 0.42), 0.03, 8.0, 0.06)
    two = lambda cx: (lambda co, n: accent(co, n) if abs(co[0] - cx) < 0.132 else vinyl(co, n))
    for cx in (-0.35, 0.35):
        m.put(b, 'vinyl', xform(pad(0.5, 0.52, 0.13, 0.034, (0.132,), (0.13, 0.25, 0.37), 0.0), Matrix.Translation((cx, -0.46, 0.812)) @ Matrix.Rotation(0.05, 4, 'X')), two(cx), smooth=60)
        m.put(b, 'vinyl', xform(pad(0.5, 0.62, 0.12, 0.036, (0.132,), (0.15, 0.29, 0.43), 0.0, taper=0.16), upright((cx, -0.475, 0.855), 0.2)), two(cx), smooth=60)
        m.put(b, 'vinyl', xform(pad(0.27, 0.19, 0.095, 0.012, (0.09,), ()), upright((cx, -0.61, 1.5), 0.16)), vinyl, smooth=60)
        for d in (-0.055, 0.055):
            m.put(b, 'metal', tube([(cx + d, -0.6, 1.42), (cx + d, -0.625, 1.54)], [0.006, 0.006], 10), (0.8, 0.8, 0.8))
        m.put(b, 'plastic', xform(rbox((0.44, 0.03, 0.56), (0, 0, 0.28), 0.014, 3), Matrix.Translation((cx, -0.535, 0.86)) @ Matrix.Rotation(0.2, 4, 'X')), RIDE_PLASTIC)
        out = 1 if cx > 0 else -1
        belt = [(cx + out * 0.2, -0.655, 1.33), (cx + out * 0.235, -0.54, 1.18), (cx + out * 0.262, -0.44, 0.95), (cx + out * 0.262, -0.42, 0.78)]
        pts = [tuple(curve([(i, p[k]) for i, p in enumerate(belt)], t / 5) for k in range(3)) for t in range(16)]
        m.put(b, 'cloth', loft([[(x - 0.002, y - 0.022, z), (x + 0.002, y - 0.022, z), (x + 0.002, y + 0.022, z), (x - 0.002, y + 0.022, z)] for x, y, z in pts]), (0.13, 0.13, 0.13))
        m.put(b, 'plastic', rbox((0.024, 0.03, 0.07), (cx - out * 0.262, -0.34, 0.885), 0.006), RIDE_BLACK)
        m.put(b, 'coat', rbox((0.012, 0.018, 0.012), (cx - out * 0.262, -0.34, 0.922), 0.003), (0.75, 0.1, 0.07))
    m.put(b, 'plastic', rbox((0.17, 0.52, 0.09), (0, -0.2, 0.79), 0.02, 3), RIDE_PLASTIC, dense=0.1)
    for y in (-0.06, -0.17):
        m.put(b, 'plastic', lathe([(0.043, 0.834), (0.047, 0.842), (0.043, 0.846), (0.038, 0.842), (0.036, 0.80), (0, 0.80)], 'z', (0, y, 0), 28), (0.1, 0.1, 0.1))

    dash = []
    for i in range(33):
        x = lerp(-0.63, 0.63, i / 32)
        e = smooth01(0.0, 0.08, 0.63 - abs(x))
        pod = math.exp(-((x + 0.35) / 0.14) ** 4) * 0.03
        prof = [(0.57, 1.09), (0.5, 1.125), (0.4, 1.125 + pod), (0.315, 1.1 + pod * 1.2), (0.292, 1.06), (0.3, 1.0), (0.325, 0.93), (0.36, 0.865), (0.42, 0.84), (0.57, 0.85)]
        dash.append([(x, lerp(0.5, y, 0.86 + 0.14 * e), lerp(0.98, z, 0.9 + 0.1 * e)) for y, z in prof])
    m.put(b, 'plastic', subdiv(loft(dash), 1), shade(RIDE_PLASTIC, 0.03, 6.0, 0.2), smooth=45)
    glass_face = Matrix.Translation((-0.35, 0.296, 1.098)) @ Matrix.Rotation(-0.5, 4, 'X')
    m.put(b, 'plastic', xform(lathe([(0.05, 0.0), (0.066, 0.0), (0.068, -0.02), (0.058, -0.024), (0.05, -0.006)], 'y', seg=36, closed=True), glass_face), RIDE_BLACK)

    def dial(co, n):
        local = glass_face.inverted() @ Vector(co)
        r, a = math.hypot(local.x, local.z), math.atan2(local.z, local.x)
        if r < 0.026:
            return (0.32, 0.62, 0.72) if r > 0.022 else (0.07, 0.11, 0.13)
        tick = abs((a * 24 / math.tau) % 1 - 0.5) > 0.36
        return (0.85, 0.88, 0.9) if 0.038 < r < 0.047 and tick and not -2.3 < a < -0.8 else (0.06, 0.07, 0.08)
    m.put(b, 'screen', xform(sheet(lambda u, v: ((0.0508 * u) * math.cos(v * math.tau), -0.003, (0.0508 * u) * math.sin(v * math.tau)), 9, 72, 0, up=(0, -1, 0)), glass_face), dial)
    needle = 2.2
    m.put(b, 'coat', xform(tube([(0, -0.006, 0), (math.cos(needle) * 0.041, -0.006, math.sin(needle) * 0.041)], [0.0016, 0.0007], 6), glass_face), (0.95, 0.25, 0.08))
    nav = Matrix.Translation((0, 0.283, 1.035)) @ Matrix.Rotation(-0.12, 4, 'X')
    m.put(b, 'plastic', xform(rbox((0.2, 0.026, 0.125), (0, 0, 0), 0.008, 3), nav), RIDE_BLACK)
    m.put(b, 'screen', xform(sheet(lambda u, v: (lerp(-0.088, 0.088, v), -0.0135, lerp(-0.05, 0.05, u)), 36, 60, 0, up=(0, -1, 0)), nav), trail_map)
    for k in range(4):
        m.put(b, 'coat', rbox((0.03, 0.012, 0.019), (-0.069 + 0.046 * k, 0.306, 0.935), 0.004, rot=Matrix.Rotation(0.3, 4, 'X')), (0.09, 0.09, 0.09))
        m.put(b, 'lamp', rbox((0.012, 0.004, 0.0025), (-0.069 + 0.046 * k, 0.299, 0.939), 0.0008, 1), ((0.3, 0.9, 0.4), (0.95, 0.6, 0.15), (0.9, 0.2, 0.15), (0.3, 0.7, 0.95))[k])
    m.put(b, 'plastic', rbox((0.32, 0.016, 0.12), (0.36, 0.302, 1.005), 0.01, 3), shade((0.2, 0.2, 0.205), 0.03, 6.0, 0.1))
    m.put(b, 'coat', rbox((0.07, 0.014, 0.02), (0.36, 0.292, 1.045), 0.005), RIDE_BLACK)
    m.put(b, 'rubber', pipe([(0.22, 0.32, 1.13), (0.23, 0.25, 1.135), (0.49, 0.25, 1.135), (0.5, 0.32, 1.13)], 0.012, 0.03, 12), RUBBER_C)
    for x in (-0.56, 0.56):
        m.put(b, 'plastic', lathe([(0.034, 0.29), (0.041, 0.292), (0.043, 0.3), (0.036, 0.306), (0.03, 0.306)], 'y', (x, 0, 1.055), 28, closed=True), RIDE_BLACK)
        for k in range(5):
            m.put(b, 'plastic', rbox((0.062, 0.01, 0.0035), (x, 0.3, 1.033 + 0.011 * k), 0.001, 1), RIDE_BLACK)
    m.put(b, 'metal', tube([(-0.15, 0.31, 0.98), (-0.15, 0.24, 1.0)], [0.006, 0.0055], 10), (0.85, 0.85, 0.85))
    m.put(b, 'plastic', sphere(0.019, 18, 12, (-0.15, 0.228, 1.004)), RIDE_BLACK)
    m.put(b, 'plastic', tube([(-0.35, 0.33, 1.02), (-0.35, 0.21, 1.1)], [0.034, 0.026], 18), RIDE_BLACK)
    for x, w in ((-0.27, 0.05), (-0.42, 0.085)):
        m.put(b, 'metal', tube([(x, 0.56, 0.78), (x, 0.47, 0.6)], [0.008, 0.008], 10), (0.6, 0.6, 0.6))
        m.put(b, 'rubber', rbox((w, 0.02, 0.09), (x, 0.455, 0.59), 0.006, rot=Matrix.Rotation(0.5, 4, 'X')), RUBBER_C)
    m.joint('steering', (-0.35, 0.17, 1.13), 'body')
    rim_grip(m, 'steering', (-0.35, 0.17, 1.13), 0.98, 0.172)

    for sx in (1, -1):
        m.put(b, 'coat', pipe([(sx * 0.6, 0.55, 0.95), (sx * 0.6, 0.53, 1.12), (sx * 0.555, 0.2, 1.945), (sx * 0.555, -0.6, 1.965), (sx * 0.62, -0.72, 1.15), (sx * 0.63, -0.72, 0.62)], 0.0255, 0.13, 16, 10), cage)
        m.put(b, 'coat', tube([(sx * 0.585, -0.64, 1.62), (sx * 0.42, -0.7, 0.9)], [0.019, 0.019], 12), cage)
        for y, z in ((0.44, 1.35), (-0.665, 1.5)):
            x = sx * (0.6 - 0.045 * (z - 1.12) / 0.82 if y > 0 else 0.595)
            m.put(b, 'coat', lathe([(0.0255, -0.02), (0.033, -0.018), (0.033, 0.018), (0.0255, 0.02)], 'z', (x, y, z), 20, closed=True), cage)
        arm = Vector((sx * 0.585, 0.43, 1.37))
        m.put(b, 'coat', pipe([tuple(arm), (sx * 0.68, 0.41, 1.39), (sx * 0.72, 0.4, 1.44)], 0.0085, 0.04, 10), cage)
        mirror = Matrix.Translation((sx * 0.745, 0.39, 1.49)) @ Matrix.Rotation(sx * 0.16, 4, 'Z')
        m.put(b, 'plastic', xform(prism([(-0.07, -0.05), (-0.05, -0.07), (0.06, -0.062), (0.075, 0.03), (0.055, 0.06), (-0.055, 0.052)], 0.034, 'y', 0.0, 0.012, 3), mirror), RIDE_BLACK)
        m.put(b, 'mirror', xform(prism([(-0.06, -0.044), (-0.045, -0.06), (0.052, -0.053), (0.065, 0.027), (0.048, 0.051), (-0.047, 0.044)], 0.003, 'y', -0.0175, 0.001), mirror), (0.86, 0.88, 0.9))
    for y, z, x in ((0.2, 1.93, 0.56), (-0.58, 1.95, 0.56), (-0.7, 1.32, 0.6), (-0.72, 0.86, 0.62)):
        m.put(b, 'coat', tube([(-x, y, z), (x, y, z)], [0.021, 0.021], 14), cage)
    m.put(b, 'coat', tube([(-0.58, -0.7, 1.34), (0.55, -0.61, 1.9)], [0.017, 0.017], 12), cage)

    def roof(u, v):
        s = v * 2 - 1
        y = lerp(0.3, -0.7, u)
        z = 1.985 + 0.03 * math.sin(u * math.pi) * (1 - s * s) - 0.04 * smooth01(0.88, 1.0, abs(s)) ** 2 - 0.035 * smooth01(0.1, 0.0, u) ** 2 - 0.03 * smooth01(0.92, 1.0, u) ** 2
        z += 0.011 * smooth01(0.3, 0.5, math.sin(s * 9.4 + 1.57)) * smooth01(0.06, 0.14, u) * smooth01(0.06, 0.14, 1 - u) * (1 - smooth01(0.78, 0.86, abs(s)))
        return (s * lerp(0.6, 0.615, math.sin(u * math.pi)), y, z)
    m.put(b, 'plastic', sheet(roof, 16, 64, 0.014), shade(RIDE_PLASTIC, 0.03, 5.0, 0.25), smooth=60)
    m.put(b, 'coat', rbox((0.86, 0.06, 0.07), (0, 0.315, 1.965), 0.014, 3), RIDE_BLACK)
    for k in range(12):
        x = -0.385 + 0.07 * k
        m.put(b, 'mirror', lathe([(0.004, 0.346), (0.018, 0.348), (0.028, 0.358), (0.03, 0.358)], 'y', (x, 0, 1.965), 20), (0.8, 0.82, 0.84))
        m.put(b, 'lamp', lathe([(0, 0.354), (0.007, 0.352), (0.009, 0.347)], 'y', (x, 0, 1.965), 12), (0.95, 0.93, 0.8))
    m.put(b, 'glass', rbox((0.83, 0.004, 0.058), (0, 0.361, 1.965), 0.001, 1), (0.7, 0.75, 0.8))
    for x in (-0.36, 0.36):
        m.put(b, 'coat', prism([(0.18, 1.93), (0.3, 1.91), (0.315, 1.94), (0.2, 1.955)], 0.012, 'x', x, 0.003), RIDE_BLACK)

    def shield(u, v):
        s = v * 2 - 1
        return (s * lerp(0.585, 0.565, u), lerp(0.553, 0.4, u) + 0.018 * (1 - s * s), lerp(1.125, 1.5, u))
    windscreen(m, b, 'glass', shield, 8, 20, (0.3, 0.36, 0.34))
    m.put(b, 'rubber', tube([shield(1, k / 20) for k in range(21)], [0.007] * 21, 8), RUBBER_C)
    m.put(b, 'rubber', tube([shield(0, k / 20) for k in range(21)], [0.009] * 21, 8), RUBBER_C)

    for sx in (1, -1):
        side = [(-1.505, 0.68), (-1.52, 1.14), (-1.49, 1.165), (-0.8, 1.165), (-0.77, 1.14), (-0.74, 0.86), (-0.62, 0.72), (-0.535, 0.56)]
        arch = [(y, utv_arch(y, -1.0)) for y in [lerp(-0.535, -1.47, k / 22) for k in range(23)]]
        m.put(b, 'coat', prism(side + arch, 0.03, 'x', sx * 0.712, 0.007, 2), paint_low, dense=0.12)
        m.put(b, 'coat', prism([(-1.47, 0.99), (-1.47, 1.02), (-0.82, 1.02), (-0.8, 0.99)], 0.014, 'x', sx * 0.7265, 0.006, 2), paint_low, dense=0.12)
        m.put(b, 'plastic', rbox((0.05, 0.74, 0.024), (sx * 0.712, -1.145, 1.172), 0.008, 3), RIDE_PLASTIC)
        m.put(b, 'plastic', rbox((0.012, 0.7, 0.28), (sx * 0.69, -1.145, 1.02), 0.004), grimy((0.15, 0.15, 0.15)))
        for y in (-0.88, -1.4):
            m.put(b, 'metal', torus(0.018, 0.004, (sx * 0.676, y, 1.13), 18, 7, Matrix.Rotation(math.pi / 2, 4, 'Y')), (0.8, 0.8, 0.8))
        m.put(b, 'lamp', rbox((0.05, 0.016, 0.15), (sx * 0.695, -1.533, 1.0), 0.006), (0.75, 0.05, 0.04))
        m.put(b, 'lamp', rbox((0.05, 0.016, 0.04), (sx * 0.695, -1.533, 0.895), 0.006), (0.85, 0.85, 0.85))
        m.put(b, 'plastic', rbox((0.064, 0.012, 0.22), (sx * 0.695, -1.528, 0.975), 0.006), RIDE_BLACK)
    m.put(b, 'plastic', sheet(lambda u, v: (lerp(-0.69, 0.69, v), lerp(-1.5, -0.79, u), 0.872 + 0.009 * smooth01(-0.2, 0.3, math.sin(v * 82))), 6, 104, 0), grimy((0.17, 0.17, 0.17), 0.3), smooth=50)
    m.put(b, 'coat', rbox((1.39, 0.03, 0.31), (0, -0.785, 1.015), 0.008), green, dense=0.12)
    m.put(b, 'plastic', rbox((1.38, 0.02, 0.27), (0, -0.805, 1.01), 0.006), (0.15, 0.15, 0.15), dense=0.12)
    m.put(b, 'coat', rbox((1.3, 0.032, 0.3), (0, -1.52, 1.012), 0.009, 3), green, dense=0.12)
    m.put(b, 'coat', rbox((1.02, 0.014, 0.17), (0, -1.538, 1.0), 0.0065, 3), green, dense=0.12)
    m.put(b, 'plastic', rbox((1.3, 0.05, 0.022), (0, -1.52, 1.168), 0.008, 3), RIDE_PLASTIC)
    m.put(b, 'coat', rbox((0.2, 0.024, 0.045), (0, -1.552, 1.08), 0.01, 3), RIDE_BLACK)
    m.put(b, 'coat', pipe([(-0.4, -1.42, 0.5), (-0.42, -1.56, 0.52), (0.42, -1.56, 0.52), (0.4, -1.42, 0.5)], 0.021, 0.08, 14), cage)
    m.put(b, 'coat', rbox((0.07, 0.17, 0.05), (0, -1.5, 0.46), 0.006), cage)
    m.put(b, 'metal', lathe([(0, 0.485), (0.014, 0.485), (0.014, 0.505), (0.012, 0.512), (0.022, 0.522), (0.025, 0.535), (0.02, 0.55), (0, 0.556)], 'z', (0, -1.56, 0), 24), (0.9, 0.9, 0.9))
    for x in (-0.3, 0.3):
        m.put(b, 'plastic', rbox((0.28, 0.006, 0.26), (x * 1.85, -1.47, 0.58), 0.002), grimy(RIDE_PLASTIC, 0.9))
    m.put(b, 'coat', lathe([(0, 0), (0.036, 0), (0.042, 0.01), (0.042, 0.23), (0.03, 0.25), (0.012, 0.256), (0.012, 0.275), (0, 0.275)], 'z', (0, -0.745, 0.9), 26), (0.72, 0.09, 0.06))
    m.put(b, 'plastic', rbox((0.03, 0.05, 0.03), (0, -0.735, 1.185), 0.006), RIDE_BLACK)

    for sx, side in ((1, 'L'), (-1, 'R')):
        for y, end in ((1.0, 'F'), (-1.0, 'B')):
            ride_wheel(m, 'wheel%s%s' % (end, side), (sx * 0.655, y, 0.36), sx, 0.362, 0.27, 0.185)
    write_model(m)


QUAD_PAINT = (0.09, 0.2, 0.36)


def build_quad():
    m = Kit('quad', ao_dist=0.45, ao_strength=0.72)
    b = 'body'
    blue = muddy(shade(QUAD_PAINT, 0.03, 4.0, 0.07), 0.45, 0.8, 0.35)
    plastic = grimy(RIDE_PLASTIC, 0.5)
    frame = shade((0.15, 0.15, 0.155), 0.03, 5.0, 0.15)

    def wing(cy, y0, y1, r, inner):
        def make(sx):
            def fn(u, v):
                y = lerp(y0, y1, u)
                top = inner(y)
                za = 0.37 + math.sqrt(max(0.006, r * r - (y - cy) ** 2))
                crest = max(za + 0.05, top - 0.075 * v)
                z = lerp(lerp(top, crest, smooth01(0, 0.6, v)), za, smooth01(0.62, 1.0, v) ** 1.5)
                return (sx * lerp(0.1, 0.57 - 0.05 * abs((y - cy) / 0.5) ** 3, v ** 0.92), y, z)
            return fn
        return make
    front_top = lambda y: curve([(0.18, 0.99), (0.4, 1.0), (0.7, 0.985), (0.95, 0.93), (1.12, 0.86)], y)
    rear_top = lambda y: curve([(-1.12, 0.93), (-0.9, 0.955), (-0.6, 0.945), (-0.3, 0.9)], y)
    for sx in (1, -1):
        for cy, y0, y1, top in ((0.74, 0.27, 1.12, front_top), (-0.71, -1.12, -0.28, rear_top)):
            fn = wing(cy, y0, y1, 0.455, top)(sx)
            m.put(b, 'coat', sheet(fn, 26, 22, 0.006, up=(sx * 0.4, 0, 1)), blue)
            lip = []
            for i in range(31):
                x, y, z = fn(i / 30, 1.0)
                d = Vector((0, y - cy, z - 0.37)).normalized()
                lip.append([(x + sx * px, y + d.y * pr, z + d.z * pr) for px, pr in ((-0.012, -0.003), (-0.006, 0.014), (0.018, 0.012), (0.04, 0.0), (0.043, -0.012), (0.036, -0.018), (0.01, -0.01))])
            m.put(b, 'plastic', loft(lip), plastic, smooth=60)
            m.put(b, 'plastic', sheet(lambda u, v, cy=cy, y0=y0, y1=y1, sx=sx: (sx * lerp(0.17, 0.55, v), lerp(y0, y1, u), 0.362 + math.sqrt(max(0.006, 0.445 ** 2 - (lerp(y0, y1, u) - cy) ** 2))), 20, 4, 0.004), grimy((0.13, 0.13, 0.135), 0.9))
        well = lambda u, v, sx=sx: (sx * lerp(0.17, 0.56, v), lerp(-0.32, 0.32, u), 0.34 + 0.2 * smooth01(0.8, 1.0, abs(u * 2 - 1)) ** 1.4 + 0.012 * (0.5 + 0.5 * math.sin(u * 90)))
        m.put(b, 'plastic', sheet(well, 60, 6, 0.012), grimy(RIDE_PLASTIC, 0.8), smooth=60)
        m.put(b, 'metal', rbox((0.17, 0.09, 0.02), (sx * 0.4, 0.05, 0.372), 0.006), grimy((0.5, 0.5, 0.5), 0.6))
        for k in range(5):
            m.put(b, 'metal', prism([(sx * (0.33 + 0.035 * k) - 0.006, 0.38), (sx * (0.33 + 0.035 * k) + 0.006, 0.38), (sx * (0.33 + 0.035 * k), 0.392)], 0.08, 'y', 0.05, 0), (0.6, 0.6, 0.6))
        m.put(b, 'coat', pipe([(sx * 0.17, 0.42, 0.33), (sx * 0.56, 0.36, 0.32), (sx * 0.57, -0.36, 0.32), (sx * 0.17, -0.42, 0.33)], 0.014, 0.08, 10), frame)
        side = [(-0.34, 0.6), (-0.3, 0.86), (0.05, 0.9), (0.26, 0.955), (0.36, 0.84), (0.3, 0.68), (0.1, 0.6)]
        m.put(b, 'coat', prism(side, 0.02, 'x', sx * 0.17, 0.008, 3), blue, dense=0.1)
        m.put(b, 'plastic', prism([(-0.28, 0.64), (-0.25, 0.79), (0.05, 0.81), (0.22, 0.78), (0.2, 0.7), (0.06, 0.65)], 0.016, 'x', sx * 0.178, 0.006, 3), plastic, dense=0.1)
        for y0, y1, z0, z1 in ((-1.0, 1.0, 0.26, 0.26), (-0.9, 0.95, 0.72, 0.78)):
            m.put(b, 'coat', pipe([(sx * 0.12, y0 - 0.06, z0 + 0.06), (sx * 0.13, y0 + 0.1, z0), (sx * 0.13, y1 - 0.1, z1), (sx * 0.12, y1 + 0.06, z1 + 0.05)], 0.015, 0.08, 10), frame)
        for y in (0.42, -0.38, 0.92):
            m.put(b, 'coat', tube([(sx * 0.13, y, 0.26), (sx * 0.13, y - 0.03, 0.76)], [0.014, 0.014], 10), frame)
        corner(m, b, sx, 0.74, 0.366, 0.43, 0.15, (sx * 0.2, 0.76, 0.8), (0.82, 0.62, 0.1), True)
        corner(m, b, sx, -0.71, 0.366, 0.43, 0.15, (sx * 0.2, -0.68, 0.8), (0.82, 0.62, 0.1))
        socket = Matrix.Translation((sx * 0.235, 1.105, 0.79)) @ Matrix.Rotation(-sx * 0.28, 4, 'Z') @ Matrix.Rotation(0.1, 4, 'X')
        shape = [(-0.075, -0.03), (-0.05, -0.052), (0.06, -0.045), (0.09, 0.018), (0.08, 0.042), (-0.065, 0.035)]
        shape = [(sx * u, v) for u, v in shape][::sx]
        m.put(b, 'plastic', xform(prism([(u * 1.13, v * 1.2) for u, v in shape], 0.05, 'y', 0.0, 0.008), socket), RIDE_BLACK)
        m.put(b, 'mirror', xform(prism([(u * 0.96, v * 0.92) for u, v in shape], 0.005, 'y', 0.026, 0.001), socket), (0.34, 0.35, 0.37))
        for k in (-1, 1):
            m.put(b, 'mirror', xform(lathe([(0.009, 0.026), (0.022, 0.029), (0.031, 0.04), (0.033, 0.04)], 'y', (k * 0.036, 0, -0.004), 28), socket), (0.86, 0.87, 0.88))
            m.put(b, 'headlamp', xform(lathe([(0, 0.039), (0.01, 0.037), (0.014, 0.03), (0, 0.029)], 'y', (k * 0.036, 0, -0.004), 18), socket), (1.0, 0.97, 0.9))
        m.put(b, 'glass', xform(prism(shape, 0.005, 'y', 0.048, 0.002), socket), (0.75, 0.8, 0.84))
        m.put(b, 'lamp', rbox((0.12, 0.018, 0.035), (sx * 0.33, -1.142, 0.83), 0.006), (0.75, 0.05, 0.04))
        m.put(b, 'plastic', rbox((0.14, 0.02, 0.055), (sx * 0.33, -1.132, 0.83), 0.006), RIDE_BLACK)

    def nose(u, v):
        s = v * 2 - 1
        y = lerp(0.55, 1.14, u)
        z = front_top(min(1.12, y)) + 0.015 - 0.05 * s * s - 0.05 * smooth01(0.86, 1.0, u) ** 2
        return (s * lerp(0.2, 0.15, u), y, z + 0.012 * math.exp(-(s / 0.12) ** 2))
    m.put(b, 'coat', sheet(nose, 26, 26, 0.006), blue)
    m.put(b, 'plastic', sheet(lambda u, v: ((v * 2 - 1) * lerp(0.17, 0.13, u), 1.125 - 0.03 * u + 0.02 * math.sin(u * 3), lerp(0.81, 0.45, u)), 14, 14, 0.012, up=(0, 1, 0)), plastic)
    for k in range(5):
        m.put(b, 'plastic', rbox((0.22, 0.016, 0.012), (0, 1.142, 0.58 + 0.033 * k), 0.004, rot=Matrix.Rotation(0.3, 4, 'X')), RIDE_BLACK)
    tank = []
    for y, w, zt, zb in ((-0.12, 0.13, 0.93, 0.7), (0.0, 0.16, 0.99, 0.7), (0.15, 0.17, 1.045, 0.72), (0.32, 0.165, 1.06, 0.76), (0.46, 0.17, 1.03, 0.8), (0.6, 0.18, 0.99, 0.84)):
        tank.append(superring(0, (zt + zb) / 2, w, (zt - zb) / 2, y, 36, 2.8))
    m.put(b, 'coat', subdiv(loft(tank), 1), blue, smooth=60)
    m.put(b, 'plastic', lathe([(0, 1.066), (0.03, 1.064), (0.036, 1.056), (0.036, 1.04), (0, 1.04)], 'z', (0, 0.12, -0.004), 24), RIDE_BLACK)
    vinyl = shade((0.16, 0.16, 0.165), 0.03, 8.0, 0.08)
    seat = []
    for i in range(41):
        f = i / 40
        y = lerp(-0.98, 0.02, f)
        end = min(1.0, min(f, 1 - f) / 0.06)
        w = curve([(-0.98, 0.155), (-0.7, 0.17), (-0.35, 0.16), (-0.1, 0.11), (0.02, 0.085)], y) * (0.8 + 0.2 * math.sqrt(1 - (1 - end) ** 2))
        zt = curve([(-0.98, 1.075), (-0.72, 1.07), (-0.36, 1.03), (-0.15, 1.02), (0.02, 1.03)], y) - 0.05 * (1 - math.sqrt(1 - (1 - end) ** 2))
        ring = []
        for x, yy, z in superring(0, (zt + 0.87) / 2, w, (zt - 0.87) / 2, y, 40, 3.0):
            if z > zt - 0.06:
                z -= 0.007 * sum(math.exp(-((y - c) / 0.006) ** 2) for c in (-0.86, -0.74, -0.62, -0.5, -0.38, -0.26)) + 0.007 * math.exp(-((abs(x) - w * 0.74) / 0.006) ** 2)
            ring.append((x, yy, z))
        seat.append(ring)
    m.put(b, 'vinyl', loft(seat), vinyl, smooth=60)

    m.put(b, 'plastic', rbox((0.36, 0.76, 0.24), (0, -0.7, 0.8), 0.03, 3), plastic, dense=0.12)
    m.put(b, 'plastic', rbox((0.36, 0.56, 0.24), (0, 0.8, 0.79), 0.03, 3), plastic, dense=0.12)
    m.put(b, 'plastic', rbox((0.9, 0.02, 0.13), (0, -1.115, 0.83), 0.008, 3), plastic, dense=0.12)
    m.put(b, 'metal', rbox((0.2, 0.42, 0.2), (0, 0.0, 0.36), 0.03), grimy((0.45, 0.45, 0.45), 0.7))
    for y, lean in ((0.12, -0.25), (-0.08, 0.35)):
        turn = Matrix.Translation((0, y, 0.45)) @ Matrix.Rotation(lean, 4, 'X')
        for k in range(8):
            m.put(b, 'metal', xform(rbox((0.17, 0.15, 0.007), (0, 0, 0.02 + 0.022 * k), 0.002, 1), turn), grimy((0.52, 0.52, 0.52), 0.4))
        m.put(b, 'metal', xform(lathe([(0, 0), (0.055, 0), (0.055, 0.19), (0.07, 0.19), (0.07, 0.24), (0.05, 0.255), (0, 0.255)], 'z', seg=24), turn), grimy((0.4, 0.4, 0.4), 0.4))
    for sx in (1, -1):
        m.put(b, 'metal', lathe([(0, 0), (0.085, 0), (0.1, sx * 0.012), (0.1, sx * 0.03), (0.08, sx * 0.042), (0, sx * 0.042)], 'x', (sx * 0.1, -0.04, 0.37), 30), grimy((0.5, 0.5, 0.5), 0.5))
        for k in range(6):
            a = k / 6 * math.tau
            m.put(b, 'metal', bolt((sx * 0.14, -0.04 + math.cos(a) * 0.088, 0.37 + math.sin(a) * 0.088), 'x', 0.0055, 0.008, sx), (0.75, 0.74, 0.72))
    m.put(b, 'metal', pipe([(0.06, 0.2, 0.6), (0.14, 0.24, 0.52), (0.15, 0.1, 0.42), (0.15, -0.45, 0.5), (0.2, -0.72, 0.62)], 0.019, 0.08, 14), (0.55, 0.48, 0.42))
    m.put(b, 'metal', lathe([(0, -1.1), (0.012, -1.1), (0.03, -1.09), (0.05, -1.07), (0.056, -1.05), (0.056, -0.74), (0.04, -0.71), (0, -0.71)], 'y', (0.2, 0, 0.66), 28), grimy((0.6, 0.59, 0.57), 0.3))
    m.put(b, 'metal', sheet(lambda u, v: (lerp(-0.17, 0.17, v), lerp(-0.95, 1.12, u), 0.215 + 0.2 * smooth01(0.84, 1.0, u)), 22, 6, 0.005), grimy((0.45, 0.45, 0.45), 0.9))

    def rack(y0, y1, z, w, w1):
        m.put(b, 'coat', pipe([(-w, y0, z), (-w1, y1, z), (w1, y1, z), (w, y0, z), (-w * 0.9, y0, z)], 0.0125, 0.07, 12), frame)
        for k in range(1, 6):
            y = lerp(y0, y1, k / 6)
            half = lerp(w, w1, k / 6)
            m.put(b, 'coat', tube([(-half, y, z), (half, y, z)], [0.0085, 0.0085], 10), frame)
        for x in (-0.14, 0.14):
            m.put(b, 'coat', tube([(x, y0, z), (x, y1, z)], [0.0085, 0.0085], 10), frame)
        for x in (-0.3, 0.3):
            for y in (lerp(y0, y1, 0.2), lerp(y0, y1, 0.8)):
                m.put(b, 'coat', tube([(x, y, z), (x * 0.9, y, z - 0.1)], [0.01, 0.011], 10), frame)
    rack(0.62, 1.12, 1.045, 0.42, 0.33)
    rack(-0.66, -1.16, 1.02, 0.44, 0.4)
    m.put(b, 'coat', pipe([(-0.16, 1.02, 0.36), (-0.19, 1.2, 0.42), (-0.21, 1.235, 0.62), (-0.17, 1.2, 0.86), (0.17, 1.2, 0.86), (0.21, 1.235, 0.62), (0.19, 1.2, 0.42), (0.16, 1.02, 0.36)], 0.016, 0.07, 14), frame)
    m.put(b, 'coat', tube([(-0.208, 1.236, 0.6), (0.208, 1.236, 0.6)], [0.013, 0.013], 12), frame)
    for x in (-0.07, 0.07):
        m.put(b, 'coat', tube([(x, 1.236, 0.6), (x, 1.2, 0.86)], [0.01, 0.01], 10), frame)
    m.put(b, 'metal', lathe([(0, -0.05), (0.034, -0.05), (0.034, -0.045), (0.02, -0.043), (0.02, 0.043), (0.034, 0.045), (0.034, 0.05), (0, 0.05)], 'x', (0, 1.17, 0.45), 26), (0.4, 0.4, 0.41))
    m.put(b, 'metal', lathe([(0.02, -0.042)] + [(0.028 + (0.003 if k % 2 else 0), -0.042 + 0.084 * k / 26) for k in range(27)] + [(0.02, 0.042)], 'x', (0, 1.17, 0.45), 22), (0.74, 0.74, 0.74), smooth=20)
    m.put(b, 'coat', lathe([(0, 0.05), (0.036, 0.05), (0.038, 0.055), (0.038, 0.115), (0.03, 0.125), (0, 0.125)], 'x', (0, 1.17, 0.45), 26), RIDE_BLACK)
    m.put(b, 'metal', lathe([(0, 0.4), (0.012, 0.4), (0.012, 0.42), (0.022, 0.436), (0.024, 0.448), (0.018, 0.462), (0, 0.467)], 'z', (0, -1.13, 0), 22), (0.9, 0.9, 0.9))
    m.put(b, 'coat', rbox((0.05, 0.2, 0.012), (0, -1.06, 0.4), 0.003), frame)

    m.joint('steering', (0, 0.27, 1.15), 'body')
    s = 'steering'
    m.put(b, 'plastic', tube([(0, 0.44, 0.86), (0, 0.29, 1.12)], [0.03, 0.026], 18), RIDE_BLACK)
    m.put(s, 'coat', pipe([(-0.42, 0.045, 1.225), (-0.2, 0.12, 1.265), (-0.09, 0.26, 1.18), (0.09, 0.26, 1.18), (0.2, 0.12, 1.265), (0.42, 0.045, 1.225)], 0.0115, 0.06, 14), frame)
    m.put(s, 'coat', tube([(-0.15, 0.185, 1.23), (0.15, 0.185, 1.23)], [0.008, 0.008], 10), frame)
    pod = [superring(0, 0, w, h, y, 30, 2.8) for y, w, h in ((-0.055, 0.03, 0.02), (-0.05, 0.07, 0.05), (0.0, 0.085, 0.062), (0.07, 0.08, 0.055), (0.11, 0.055, 0.035), (0.118, 0.02, 0.012))]
    lean = Matrix.Translation((0, 0.27, 1.235)) @ Matrix.Rotation(-0.7, 4, 'X')
    m.put(s, 'plastic', xform(subdiv(loft(pod), 1), lean), RIDE_BLACK, smooth=60)
    m.put(s, 'screen', xform(sheet(lambda u, v: ((v - 0.5) * 0.09, -0.057, (u - 0.5) * 0.055), 22, 36, 0, up=(0, -1, 0)), lean), trail_map)
    for sx in (1, -1):
        a, c = Vector((sx * 0.285, 0.0915, 1.2495)), Vector((sx * 0.425, 0.0433, 1.2241))
        m.put(s, 'rubber', along(lambda L: lathe([(0, 0), (0.024, 0), (0.024, 0.005)] + [(0.0165 + (0.0015 if k % 2 else 0), 0.006 + (L - 0.014) * k / 30) for k in range(31)] + [(0.022, L - 0.006), (0.022, L), (0, L)], 'z', seg=20), a, c), RUBBER_C, smooth=50)
        m.put(s, 'plastic', rbox((0.05, 0.05, 0.045), (sx * 0.25, 0.11, 1.255), 0.01, rot=Matrix.Rotation(-sx * 0.33, 4, 'Z')), RIDE_BLACK)
        m.put(s, 'coat', rbox((0.012, 0.01, 0.006), (sx * 0.25, 0.09, 1.28), 0.002), (0.8, 0.12, 0.08) if sx > 0 else (0.85, 0.75, 0.2))
        m.put(s, 'metal', pipe([(sx * 0.25, 0.135, 1.25), (sx * 0.3, 0.16, 1.243), (sx * 0.42, 0.115, 1.215)], 0.005, 0.03, 10), (0.7, 0.7, 0.7))
        guard = lambda u, v, sx=sx: (sx * lerp(0.235, 0.46, u), 0.2 - 0.09 * u ** 2.2 + 0.02 * math.cos((v - 0.5) * 2.4), 1.245 - 0.02 * u + (v - 0.5) * 0.13 * (1 - 0.35 * abs(u * 2 - 1) ** 2))
        m.put(s, 'plastic', sheet(guard, 16, 10, 0.005, up=(0, 1, 0)), shade(QUAD_PAINT, 0.03, 4.0, 0.07))
        m.put(s, 'rubber', pipe([(sx * 0.24, 0.13, 1.25), (sx * 0.16, 0.24, 1.2), (sx * 0.05, 0.34, 1.05), (sx * 0.03, 0.44, 0.92)], 0.0045, 0.06, 8), RUBBER_C)
    for sx, side in ((1, 'L'), (-1, 'R')):
        for y, end in ((0.74, 'F'), (-0.71, 'B')):
            ride_wheel(m, 'wheel%s%s' % (end, side), (sx * 0.5, y, 0.366), sx, 0.352, 0.24, 0.16, spokes=5, pitch=15)
    write_model(m)
