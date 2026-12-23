"""The rod and spinning reel, the bolt-action rifle and scope, the bowfishing bow and the bobber."""

CORK = (0.86, 0.68, 0.46)
STEEL = (0.8, 0.79, 0.77)
DARK_STEEL = (0.36, 0.36, 0.365)
BLACK = (0.1, 0.1, 0.105)

ROD_GUIDES = [(0.42, 0.0135, 0.03), (0.68, 0.0098, 0.022), (0.9, 0.0074, 0.017), (1.1, 0.006, 0.0135), (1.28, 0.0051, 0.0115), (1.45, 0.0046, 0.0102), (1.6, 0.0042, 0.0094)]


def rod_radius(y):
    return lerp(0.0064, 0.0013, smooth01(0.1, 1.9, y) * 0.4 + (y - 0.1) / 1.7 * 0.6)


def build_rod():
    m = Kit('rod', ground=False, ao_dist=0.03, ao_strength=0.5)
    ys = [0.16 + 1.64 * i / 40 for i in range(41)]
    m.put('rod', 'coat', lathe([(rod_radius(y), y) for y in ys], 'y', seg=10), lambda co, n: mix((0.1, 0.11, 0.13), (0.16, 0.05, 0.05), smooth01(0.3, 0.2, co[1])))
    m.put('rod', 'cork', lathe([(0.0105, -0.236), (0.0148, -0.229), (0.0156, -0.2), (0.0138, -0.15), (0.0126, -0.1), (0.0132, -0.055), (0.0142, -0.042), (0.0118, -0.038)], 'y', seg=24), CORK)
    m.put('rod', 'cork', lathe([(0.0118, 0.108), (0.0136, 0.112), (0.0128, 0.14), (0.0098, 0.172), (0.0078, 0.178)], 'y', seg=24), CORK)
    m.put('rod', 'rubber', lathe([(0, -0.252), (0.012, -0.251), (0.0158, -0.244), (0.0158, -0.232), (0.012, -0.23)], 'y', seg=24), (0.12, 0.12, 0.12))
    m.put('rod', 'plastic', lathe([(0.0112, -0.04), (0.0128, -0.036), (0.0132, -0.01), (0.0118, 0.03), (0.0124, 0.07), (0.0116, 0.106)], 'y', seg=24), BLACK)
    for y, w in ((0.076, 0.012), (0.094, 0.007)):
        m.put('rod', 'metal', lathe([(0.0118, y), (0.0148, y + 0.001), (0.0148, y + w - 0.001), (0.0118, y + w)], 'y', seg=24), STEEL)
    for k in range(18):
        a = k / 18 * math.tau
        m.put('rod', 'metal', rbox((0.0012, 0.009, 0.0012), (math.cos(a) * 0.0149, 0.082, math.sin(a) * 0.0149), 0.0004, 1), STEEL)
    m.put('rod', 'metal', lathe([(0.006, 0.176), (0.0088, 0.178), (0.0088, 0.183), (0.0068, 0.187)], 'y', seg=20), (0.75, 0.6, 0.3))
    for y, ring, drop in ROD_GUIDES:
        r = rod_radius(y)
        hole = (0, y + ring * 0.6, -r - drop)
        tilt = Matrix.Rotation(math.pi / 2 - 0.22, 4, 'X')
        m.put('rod', 'metal', torus(ring, ring * 0.1 + 0.0004, hole, 26, 7, tilt), (0.72, 0.71, 0.69))
        m.put('rod', 'coat', torus(ring * 0.9, ring * 0.1 + 0.0003, hole, 26, 7, tilt), (0.13, 0.13, 0.15))
        foot = 0.55 * drop + 0.012
        for sx in (1, -1):
            m.put('rod', 'metal', tube([(sx * 0.0008, y - foot, -r - 0.0004), (sx * 0.0016, y - foot * 0.45, -r - 0.0012), (sx * ring * 0.75, y + ring * 0.45, -r - drop + ring * 0.72)], [0.0008, 0.0009, 0.0008], 6), (0.72, 0.71, 0.69))
        if ring > 0.007:
            m.put('rod', 'metal', tube([(0, y + foot, -r - 0.0004), (0, y + foot * 0.5, -r - 0.001), (0, y + ring * 0.62, -r - drop + ring * 1.02)], [0.0008, 0.0009, 0.0008], 6), (0.72, 0.71, 0.69))
        for y0 in ((y - foot - 0.006, y - foot + 0.012), (y + foot - 0.012, y + foot + 0.006)) if ring > 0.007 else ((y - foot - 0.006, y - foot + 0.012),):
            a, b = y0
            m.put('rod', 'coat', lathe([(rod_radius(a), a), (r + 0.0013, a + 0.002), (r + 0.0013, b - 0.002), (rod_radius(b), b)], 'y', seg=12), lambda co, n, a=a, b=b: (0.78, 0.62, 0.28) if min(co[1] - a, b - co[1]) < 0.0021 else (0.42, 0.05, 0.05))
    m.put('rod', 'metal', torus(0.0036, 0.0007, (0, 1.8, -0.0042), 18, 6, Matrix.Rotation(math.pi / 2, 4, 'X')), (0.72, 0.71, 0.69))
    m.put('rod', 'metal', lathe([(0.0014, 1.775), (0.0022, 1.777), (0.0022, 1.8), (0, 1.803)], 'y', seg=10), (0.72, 0.71, 0.69))
    body = (0.2, 0.21, 0.23)
    m.joint('reel', parent='rod')
    m.put('reel', 'coat', loft([superring(0, -0.0145, 0.0062, 0.0018, y, 12, 3.0) for y in (-0.02, 0.0, 0.04, 0.076)]), body)
    stem = [((0, 0.03, -0.0155), 0.0052, 0.013), ((0, 0.032, -0.026), 0.0042, 0.0085), ((0, 0.037, -0.04), 0.0046, 0.0085), ((0, 0.044, -0.054), 0.0075, 0.013)]
    m.put('reel', 'coat', subdiv(loft([[(c[0] + math.cos(k / 12 * math.tau) * hx, c[1] + math.sin(k / 12 * math.tau) * hy, c[2]) for k in range(12)] for c, hx, hy in stem]), 1), body)
    shell = [(0.004, 0.006, 0.008), (0.012, 0.0125, 0.0165), (0.026, 0.0155, 0.021), (0.046, 0.0165, 0.022), (0.062, 0.0165, 0.019), (0.072, 0.0165, 0.0165)]
    m.put('reel', 'coat', subdiv(loft([superring(0, -0.066, hx, hz, y, 20, 2.4) for y, hx, hz in shell]), 1), body)
    for sx in (1, -1):
        m.put('reel', 'metal', lathe([(0, sx * 0.0185), (0.0105, sx * 0.0185), (0.0125, sx * 0.0172), (0.0125, sx * 0.0145)], 'x', (0, 0.058, -0.065), 26), STEEL)
        for k in range(3):
            a = k / 3 * math.tau + 0.4
            m.put('reel', 'metal', bolt((sx * 0.0165, 0.034 + math.cos(a) * 0.012, -0.067 + math.sin(a) * 0.013), 'x', 0.0016, 0.0014, sx), DARK_STEEL)
    m.put('reel', 'metal', lathe([(0.0062, -0.05), (0.0062, -0.018)], 'x', (0, 0.06, -0.065), 18), STEEL)
    m.put('reel', 'coat', lathe([(0, 0.0185), (0.007, 0.0185), (0.0082, 0.02), (0.0082, 0.026), (0.006, 0.0285), (0, 0.029)], 'x', (0, 0.06, -0.065), 20), (0.6, 0.12, 0.08))
    m.joint('rotor', (0, 0.06, -0.065), 'reel')
    m.put('rotor', 'coat', lathe([(0.008, 0.074), (0.0205, 0.0755), (0.0245, 0.08), (0.0255, 0.094), (0.0245, 0.1), (0.0235, 0.1), (0.0235, 0.082), (0.008, 0.08)], 'y', (0, 0, -0.065), 34), body)
    for sx in (1, -1):
        arm = [((sx * 0.0245, 0.084), 0.0035, 0.0105), ((sx * 0.0285, 0.1), 0.0032, 0.009), ((sx * 0.0315, 0.118), 0.003, 0.007), ((sx * 0.0318, 0.13), 0.0032, 0.0062), ((sx * 0.0312, 0.137), 0.0024, 0.0045)]
        m.put('rotor', 'coat', subdiv(loft([superring(c[0], -0.065, hx, hz, c[1], 12, 2.6) for c, hx, hz in arm]), 1), body)
        m.put('rotor', 'metal', lathe([(0, sx * 0.0358), (0.0032, sx * 0.0355), (0.0036, sx * 0.034), (0.0036, sx * 0.031)], 'x', (0, 0.13, -0.065), 14), STEEL)
    wire = [(math.cos(a) * 0.0345, 0.133 + 0.012 * math.sin(a), -0.065 + math.sin(a) * 0.036) for a in [math.pi * k / 24 for k in range(25)]]
    m.put('rotor', 'metal', tube(wire, [0.0011] * 25, 8), (0.8, 0.81, 0.83))
    m.put('rotor', 'metal', lathe([(0.0022, -0.004), (0.0038, -0.003), (0.0027, 0), (0.0038, 0.003), (0.0022, 0.004)], 'x', (0.0335, 0.134, -0.0605), 16), (0.85, 0.7, 0.36))
    m.joint('spool', (0, 0.1, -0.065), 'reel')
    m.put('spool', 'metal', lathe([(0.012, 0.09), (0.0226, 0.091), (0.0232, 0.098), (0.0232, 0.108), (0.0168, 0.109), (0.0168, 0.133), (0.0218, 0.1345), (0.0224, 0.137), (0.0205, 0.139), (0.014, 0.1395)], 'y', (0, 0, -0.065), 36), (0.72, 0.6, 0.36))
    m.put('spool', 'cloth', lathe([(0.0168, 0.1088), (0.0212, 0.1096)] + [(0.0212 - 0.0004 * (k % 2), 0.1096 + 0.0233 * k / 26) for k in range(27)] + [(0.0168, 0.1335)], 'y', (0, 0, -0.065), 30), (0.62, 0.7, 0.42))
    m.put('spool', 'coat', lathe([(0.0135, 0.139), (0.0135, 0.143), (0.0118, 0.1475), (0.005, 0.149), (0, 0.149)], 'y', (0, 0, -0.065), 24), BLACK)
    m.put('spool', 'coat', rbox((0.004, 0.006, 0.024), (0, 0.15, -0.065), 0.0014, 2), (0.6, 0.12, 0.08))
    m.joint('crank', (-0.05, 0.06, -0.065), 'reel')
    m.put('crank', 'metal', lathe([(0, -0.0585), (0.0055, -0.058), (0.0068, -0.056), (0.0068, -0.05), (0.005, -0.0485)], 'x', (0, 0.06, -0.065), 18), STEEL)
    m.put('crank', 'metal', subdiv(loft([[(x + math.cos(k / 10 * math.tau) * hx, 0.06 + math.sin(k / 10 * math.tau) * hy, z) for k in range(10)] for x, z, hx, hy in ((-0.0545, -0.06, 0.0022, 0.0055), (-0.0555, -0.078, 0.0018, 0.0042), (-0.0585, -0.1, 0.0016, 0.0036), (-0.0605, -0.117, 0.0018, 0.0045), (-0.0605, -0.124, 0.0014, 0.0032))]), 1), STEEL)
    m.put('crank', 'metal', lathe([(0.0022, -0.076), (0.0022, -0.06)], 'x', (0, 0.06, -0.12), 10), STEEL)
    m.put('crank', 'rubber', lathe([(0, -0.092), (0.0062, -0.0915), (0.0098, -0.088), (0.0102, -0.078), (0.0078, -0.069), (0.0052, -0.065), (0, -0.0645)], 'x', (0, 0.06, -0.12), 20), (0.14, 0.14, 0.145))
    write_model(m)


STOCK_TOP = [(-0.405, 0.004), (-0.36, 0.011), (-0.28, 0.0135), (-0.215, 0.011), (-0.18, 0.0), (-0.145, 0.0015), (-0.115, 0.012), (-0.08, 0.017), (0.0, 0.0175), (0.36, 0.0185)]
STOCK_LOW = [(-0.405, -0.128), (-0.36, -0.118), (-0.28, -0.094), (-0.215, -0.071), (-0.185, -0.066), (-0.16, -0.078), (-0.135, -0.082), (-0.112, -0.064), (-0.09, -0.044), (-0.06, -0.038), (0.04, -0.038), (0.12, -0.035), (0.3, -0.026), (0.345, -0.021), (0.36, -0.013)]
STOCK_WIDE = [(-0.405, 0.0205), (-0.33, 0.021), (-0.24, 0.0195), (-0.18, 0.0165), (-0.14, 0.017), (-0.09, 0.021), (0.0, 0.0235), (0.1, 0.0232), (0.25, 0.0212), (0.345, 0.0175), (0.36, 0.011)]


def stock_section(y, grow=0.0, n=28):
    top, low, hx = curve(STOCK_TOP, y), curve(STOCK_LOW, y), curve(STOCK_WIDE, y) + grow
    return superring(0, (top + low) / 2, hx, (top - low) / 2 + grow, y, n, 2.35)


def build_rifle():
    m = Kit('rifle', ground=False, ao_dist=0.05, ao_strength=0.5)
    wood = lambda co, n: mix((0.6, 0.33, 0.16), (0.74, 0.45, 0.24), 0.5 + 0.5 * n3((co[0] * 2, co[1] * 0.35, co[2] * 2), 9.0))
    ys = [-0.405 + 0.765 * k / 64 for k in range(65)]
    m.put('rifle', 'walnut', loft([stock_section(y) for y in ys]), wood, smooth=50)
    m.put('rifle', 'coat', loft([stock_section(y, 0.0004) for y in (0.347, 0.352, 0.357)]), (0.07, 0.06, 0.055), smooth=50)
    m.put('rifle', 'coat', loft([stock_section(y, 0.0006) for y in (-0.41, -0.404)]), (0.85, 0.83, 0.76), smooth=50)
    m.put('rifle', 'rubber', loft([stock_section(-0.405, g)[:] if y is None else [(x, y, z) for x, _, z in stock_section(-0.405, g)] for y, g in ((-0.409, 0.0004), (-0.424, 0.0002), (-0.43, -0.003))]), (0.11, 0.11, 0.11), smooth=50)
    diamond = lambda co, n: (0.42, 0.23, 0.11)
    for sx in (1, -1):
        for y0, y1, z0, z1, rows in ((-0.165, -0.118, -0.062, -0.02, 9), (0.14, 0.3, -0.022, 0.006, 6)):
            for i in range(rows + 1):
                for lean in (1, -1):
                    pts = []
                    for k in range(9):
                        f = k / 8
                        y = lerp(y0, y1, f)
                        z = lerp(z0, z1, i / rows) + lean * (f - 0.5) * (z1 - z0) * 0.9
                        if not z0 <= z <= z1:
                            continue
                        top, low, hx = curve(STOCK_TOP, y), curve(STOCK_LOW, y), curve(STOCK_WIDE, y)
                        v = (z - (top + low) / 2) / ((top - low) / 2)
                        pts.append((sx * hx * max(0.0, 1 - abs(v) ** 2.35) ** (1 / 2.35), y, z))
                    if len(pts) > 1:
                        m.put('rifle', 'walnut', tube(pts, [0.0007] * len(pts), 4, cap=False), diamond)
    bore = 0.027
    m.put('rifle', 'metal', lathe([(0.0155, 0.09), (0.0158, 0.11), (0.0138, 0.17), (0.0112, 0.26), (0.0096, 0.4), (0.0086, 0.7), (0.0086, 0.752), (0.0076, 0.757), (0.0045, 0.757), (0.0042, 0.74)], 'y', (0, 0, bore), 28), DARK_STEEL)
    m.put('rifle', 'coat', lathe([(0, 0.7405), (0.0043, 0.7405)], 'y', (0, 0, bore), 12), (0.02, 0.02, 0.02))
    m.put('rifle', 'metal', loft([superring(0, bore - 0.001, hx, hz, y, 26, 2.5) for y, hx, hz in ((-0.118, 0.0125, 0.0135), (-0.112, 0.0162, 0.0165), (0.088, 0.0168, 0.0168), (0.094, 0.0155, 0.0155))]), DARK_STEEL)
    m.put('rifle', 'coat', rbox((0.004, 0.072, 0.017), (0.0152, 0.028, bore + 0.003), 0.0016), (0.03, 0.03, 0.03))
    m.put('rifle', 'metal', lathe([(0.0092, -0.011), (0.0092, 0.063)], 'y', (0.0066, 0, bore + 0.002), 18), (0.88, 0.87, 0.85))
    m.put('rifle', 'metal', lathe([(0, -0.146), (0.0055, -0.145), (0.0105, -0.139), (0.0122, -0.128), (0.0122, -0.104)], 'y', (0, 0, bore), 24), DARK_STEEL)
    m.put('rifle', 'metal', tube([(0.01, -0.1, bore), (0.022, -0.1, bore - 0.004), (0.036, -0.105, bore - 0.017), (0.046, -0.112, bore - 0.031)], [0.0052, 0.0046, 0.0038, 0.0036], 12), (0.88, 0.87, 0.85))
    m.put('rifle', 'metal', sphere(0.0088, 18, 12, (0.0495, -0.1145, bore - 0.036)), (0.88, 0.87, 0.85))
    m.put('rifle', 'metal', rbox((0.004, 0.018, 0.006), (0.0165, -0.128, bore + 0.006), 0.0015), DARK_STEEL)
    m.put('rifle', 'metal', pipe([(0, -0.092, -0.043), (0, -0.088, -0.066), (0, -0.036, -0.068), (0, -0.022, -0.04)], 0.0026, 0.016, 8), DARK_STEEL)
    m.put('rifle', 'metal', tube([(0, -0.052, -0.036), (0, -0.056, -0.049), (0, -0.05, -0.061)], [0.0028, 0.0024, 0.0016], 8), (0.88, 0.87, 0.85))
    m.put('rifle', 'metal', prism([(-0.02, -0.036), (0.07, -0.036), (0.066, -0.046), (-0.016, -0.046)], 0.026, 'x', 0, 0.003), DARK_STEEL)
    for y, z in ((0.27, -0.031), (-0.31, -0.108)):
        m.put('rifle', 'metal', torus(0.008, 0.0013, (0, y, z - 0.004), 18, 6, Matrix.Rotation(math.pi / 2, 4, 'X')), DARK_STEEL)
    strap = [(0, 0.27, -0.043), (0.012, 0.16, -0.088), (0.02, 0.0, -0.128), (0.014, -0.18, -0.142), (0, -0.31, -0.12)]
    pts = [tuple(curve([(i, p[k]) for i, p in enumerate(strap)], t / 7) for k in range(3)) for t in range(29)]
    m.put('rifle', 'vinyl', loft([[(x - 0.0125, y, z), (x + 0.0125, y, z), (x + 0.0125, y, z - 0.0026), (x - 0.0125, y, z - 0.0026)] for x, y, z in pts]), (0.4, 0.24, 0.13))
    eye = 0.081
    m.put('rifle', 'coat', lathe([(0.0148, -0.192), (0.0205, -0.1915), (0.0212, -0.186), (0.0212, -0.162), (0.0202, -0.16), (0.0202, -0.15), (0.0208, -0.148), (0.0208, -0.14), (0.0165, -0.122), (0.0127, -0.104), (0.0127, 0.118), (0.0165, 0.142), (0.0246, 0.176), (0.0262, 0.186), (0.0262, 0.262), (0.0254, 0.2645), (0.0232, 0.2645), (0.0232, 0.252)], 'y', (0, 0, eye), 40), (0.17, 0.172, 0.176))
    for k in range(26):
        a = k / 26 * math.tau
        m.put('rifle', 'coat', rbox((0.0016, 0.018, 0.0016), (math.cos(a) * 0.0213, -0.174, eye + math.sin(a) * 0.0213), 0.0005, 1), (0.1, 0.1, 0.105))
    m.put('rifle', 'lens', lathe([(0, 0.255), (0.012, 0.2542), (0.0234, 0.2515)], 'y', (0, 0, eye), 32), (0.2, 0.17, 0.34))
    m.put('rifle', 'lens', lathe([(0, -0.19), (0.015, -0.1895)], 'y', (0, 0, eye), 28), (0.16, 0.2, 0.3))
    m.put('rifle', 'coat', rbox((0.03, 0.034, 0.03), (0, 0.012, eye), 0.006, 3), (0.17, 0.172, 0.176))
    for axis, at in (('z', (0, 0.012, eye)), ('x', (0, 0.012, eye))):
        m.put('rifle', 'coat', lathe([(0.0108, 0.0145), (0.0108, 0.019), (0.0124, 0.02), (0.0124, 0.031), (0.0112, 0.033), (0, 0.033)], axis, at, 26), (0.17, 0.172, 0.176))
        for k in range(20):
            a = k / 20 * math.tau
            c, s = math.cos(a) * 0.0125, math.sin(a) * 0.0125
            m.put('rifle', 'coat', rbox((0.0014, 0.0014, 0.01) if axis == 'z' else (0.01, 0.0014, 0.0014), (at[0] + c, at[1] + s, at[2] + 0.0255) if axis == 'z' else (0.0255, at[1] + c, at[2] + s), 0.0004, 1), (0.09, 0.09, 0.095))
    for y in (-0.072, 0.082):
        m.put('rifle', 'metal', lathe([(0.0127, y - 0.009), (0.0162, y - 0.0085), (0.0162, y + 0.0085), (0.0127, y + 0.009)], 'y', (0, 0, eye), 30), DARK_STEEL)
        m.put('rifle', 'metal', rbox((0.02, 0.02, 0.026), (0, y, bore + 0.027), 0.003), DARK_STEEL)
        for sx in (1, -1):
            m.put('rifle', 'metal', rbox((0.007, 0.017, 0.009), (sx * 0.0182, y, eye), 0.0015), DARK_STEEL)
            m.put('rifle', 'metal', bolt((sx * 0.0215, y, eye), 'x', 0.0026, 0.0022, sx), STEEL)
    write_model(m)


def build_bow():
    m = Kit('bow', ground=False, ao_dist=0.03, ao_strength=0.45)
    camo = lambda co, n: [(0.2, 0.24, 0.14), (0.34, 0.33, 0.2), (0.12, 0.13, 0.09), (0.44, 0.4, 0.28)][int(min(3, max(0, 2 + 2.6 * n3(co, 22.0) + 0.8 * n3(co, 60.0))))]
    line = [(-0.235, 0.012, 0.021), (-0.2, 0.024, 0.019), (-0.14, 0.046, 0.016), (-0.09, 0.05, 0.016), (-0.055, 0.032, 0.021), (-0.02, 0.022, 0.022), (0.02, 0.028, 0.02), (0.05, 0.05, 0.014), (0.1, 0.058, 0.014), (0.16, 0.044, 0.016), (0.205, 0.024, 0.019), (0.235, 0.012, 0.021)]
    rows = []
    for k in range(49):
        z = -0.235 + 0.47 * k / 48
        y, hy = curve([(p[0], p[1]) for p in line], z), curve([(p[0], p[2]) for p in line], z)
        hx = 0.0105 if abs(z + 0.02) > 0.05 else 0.013
        x = 0.012 * smooth01(0.02, 0.05, z) * (1 - smooth01(0.12, 0.17, z)) * -1
        rows.append([(x + (px * hx), y + (py * hy), z) for px, py in ((math.copysign(abs(math.cos(a)) ** 0.7, math.cos(a)), math.copysign(abs(math.sin(a)) ** 0.7, math.sin(a))) for a in [j / 18 * math.tau for j in range(18)])])
    m.put('bow', 'coat', loft(rows), camo, smooth=50)
    grip = [[(math.cos(a) * hx, 0.022 + math.sin(a) * hy, z) for a in [j / 18 * math.tau for j in range(18)]] for z, hx, hy in ((-0.072, 0.012, 0.022), (-0.066, 0.0165, 0.025), (-0.045, 0.0165, 0.0245), (-0.02, 0.0158, 0.0235), (0.006, 0.0165, 0.0225), (0.012, 0.012, 0.02))]
    m.put('bow', 'rubber', subdiv(loft(grip), 1), (0.12, 0.12, 0.12), smooth=60)
    m.put('bow', 'metal', rbox((0.016, 0.034, 0.005), (0.004, 0.034, BOW_NOCK[2] - 0.0068), 0.0015), STEEL)
    m.put('bow', 'metal', tube([(0.004, 0.05, BOW_NOCK[2] - 0.007), (0.004, 0.062, BOW_NOCK[2] - 0.003), (0.004, 0.068, BOW_NOCK[2] + 0.008)], [0.0016] * 3, 8), STEEL)
    for sgn in (1, -1):
        for sx in (1, -1):
            pts = [(0.018, 0.212), (0.006, 0.25), (-0.016, 0.288), (-0.044, 0.32), (-0.072, 0.342), (-0.086, 0.356)]
            limb = []
            for k in range(21):
                y, z = curve([(i, p[0]) for i, p in enumerate(pts)], k / 4), curve([(i, p[1]) for i, p in enumerate(pts)], k / 4)
                t = 0.0044 - 0.0014 * k / 20
                limb.append([(sx * 0.0125 - 0.0052, y - t * 0.7, z * sgn - t * 0.7 * sgn), (sx * 0.0125 + 0.0052, y - t * 0.7, z * sgn - t * 0.7 * sgn), (sx * 0.0125 + 0.0052, y + t * 0.7, z * sgn + t * 0.7 * sgn), (sx * 0.0125 - 0.0052, y + t * 0.7, z * sgn + t * 0.7 * sgn)])
            m.put('bow', 'coat', loft(limb), camo)
        m.put('bow', 'metal', rbox((0.036, 0.03, 0.026), (0, 0.016, 0.224 * sgn), 0.004), DARK_STEEL)
        m.put('bow', 'metal', bolt((0, 0.031, 0.224 * sgn), 'y', 0.006, 0.008, 1), STEEL)
        cam = (0, BOW_CAM[1], BOW_CAM[2] * sgn)
        m.put('bow', 'metal', lathe([(0.021, -0.0045), (0.029, -0.0045), (0.03, -0.0035), (0.0278, -0.001), (0.0278, 0.001), (0.03, 0.0035), (0.029, 0.0045), (0.021, 0.0045)], 'x', cam, 32, closed=True), STEEL)
        for k in range(5):
            a = k / 5 * math.tau
            m.put('bow', 'metal', tube([(0, cam[1], cam[2]), (0, cam[1] + math.cos(a) * 0.0225, cam[2] + math.sin(a) * 0.0225)], [0.0042, 0.003], 8), DARK_STEEL)
        m.put('bow', 'metal', lathe([(0, -0.021), (0.005, -0.021), (0.005, 0.021), (0, 0.021)], 'x', cam, 14), STEEL)
    for sx in (0.0055, -0.0055):
        m.put('bow', 'cloth', tube([(sx, BOW_CAM[1] + 0.026, BOW_CAM[2]), (sx * 1.6, BOW_CAM[1] + 0.03, 0), (sx, BOW_CAM[1] + 0.026, -BOW_CAM[2])], [0.0014] * 3, 6), (0.16, 0.17, 0.1))
    reel = (0.0, 0.0, -0.1)
    m.put('bow', 'metal', rbox((0.012, 0.055, 0.03), (0, 0.055, -0.088), 0.003), DARK_STEEL)
    m.put('bow', 'plastic', lathe([(0, 0.052), (0.024, 0.053), (0.034, 0.06), (0.0345, 0.125), (0.032, 0.13), (0.013, 0.17), (0.0085, 0.174), (0.0085, 0.182), (0.0055, 0.182)], 'y', reel, 34), (0.13, 0.14, 0.13))
    m.put('bow', 'metal', lathe([(0.0349, 0.112), (0.0358, 0.113), (0.0358, 0.12), (0.0349, 0.121)], 'y', reel, 34), (0.75, 0.42, 0.12))
    m.put('bow', 'metal', tube([(0.034, 0.075, -0.1), (0.05, 0.075, -0.1)], [0.004, 0.004], 10), STEEL)
    m.put('bow', 'metal', rbox((0.003, 0.012, 0.055), (0.05, 0.075, -0.1), 0.0012), STEEL)
    for dz in (0.024, -0.024):
        m.put('bow', 'rubber', lathe([(0, 0.0515), (0.0055, 0.0515), (0.0068, 0.056), (0.0062, 0.066), (0, 0.067)], 'x', (0, 0.075, -0.1 + dz), 14), (0.13, 0.13, 0.13))
    nock = Vector(BOW_NOCK)
    m.joint('arrow', tuple(nock))
    shaft = 0.84
    tip = nock.y + shaft - 0.06

    def arrow_color(co, n):
        y = co[1] - nock.y
        if y < 0.014:
            return (0.1, 0.1, 0.1)
        if 0.03 < y < 0.11:
            return (0.95, 0.38, 0.05)
        return (0.64, 0.65, 0.67) if co[1] > tip - 0.012 else (0.9, 0.9, 0.84)
    m.put('arrow', 'coat', lathe([(0.0036, nock.y - 0.008), (0.0052, nock.y - 0.004), (0.005, nock.y + 0.012), (0.0042, nock.y + 0.0145), (0.0042, nock.y + 0.03), (0.0064, nock.y + 0.031), (0.0064, nock.y + 0.109), (0.0042, nock.y + 0.11), (0.0042, tip - 0.013), (0.0056, tip - 0.012), (0.0056, tip + 0.03), (0.004, tip + 0.042), (0, tip + 0.062)], 'y', (nock.x, 0, nock.z), 14), arrow_color)
    for sx in (-1, 1):
        m.put('arrow', 'coat', tube([(sx * 0.004, tip + 0.03, nock.z), (sx * 0.0125, tip + 0.012, nock.z), (sx * 0.0165, tip - 0.006, nock.z)], [0.0015, 0.0013, 0.0006], 6), (0.64, 0.65, 0.67))
    for name, sgn in (('stringU', 1), ('stringL', -1)):
        cam = (BOW_CAM[0], BOW_CAM[1], BOW_CAM[2] * sgn)
        m.joint(name, cam)
        m.put(name, 'cloth', tube([cam, tuple(nock)], [0.0017, 0.0017], 8, cap=False), lambda co, n: (0.1, 0.1, 0.1) if abs(co[2] - nock.z) < 0.05 else (0.24, 0.26, 0.14))
    write_model(m)


def build_bobber():
    m = Kit('bobber', ground=False, ao_dist=0.02, ao_strength=0.2)
    m.put('bobber', 'coat', sphere(0.05, 36, 24), lambda co, n: (0.88, 0.1, 0.07) if co[2] > 0.003 else (0.2, 0.2, 0.2) if co[2] > -0.003 else (0.94, 0.93, 0.89), smooth=60)
    for s in (1, -1):
        m.put('bobber', 'coat', lathe([(0.012, 0.047 * s), (0.012, 0.055 * s), (0.009, 0.06 * s), (0, 0.06 * s)], 'z', seg=18), (0.88, 0.1, 0.07) if s > 0 else (0.94, 0.93, 0.89))
        m.put('bobber', 'metal', pipe([(0, 0, 0.055 * s), (0, 0, 0.07 * s), (0.008, 0, 0.074 * s), (0.008, 0, 0.066 * s)], 0.0014, 0.006, 6), (0.8, 0.7, 0.4))
    write_model(m)
