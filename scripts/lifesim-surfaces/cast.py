# Makes the surfaces no scan in the repo covers, with Blender's own Python (numpy): broom-finished sidewalk concrete and the
# bark of the trees Montello has (oak and maple, white pine, paper birch). Everything is built from noise that wraps, so
# each tile repeats without a seam.
#
#   blender -b --factory-startup -P scripts/lifesim-surfaces/cast.py -- <out folder> [pixels]
#
# Writes <out>/<key>/{colour,normal,height,ao}.png, 16-bit linear, for scripts/lifesim-surfaces.mjs.
import os
import struct
import sys
import zlib

import numpy as np

out, *rest = sys.argv[sys.argv.index('--') + 1:]
N = int(rest[0]) if rest else 4096
rng = np.random.default_rng(1849)
fy = np.fft.fftfreq(N, 1 / N)[:, None].astype(np.float32)
fx = np.fft.rfftfreq(N, 1 / N)[None].astype(np.float32)


def field(low, high, power=1.0, stretch=(1.0, 1.0)):
    """Wrapping noise holding waves of `low`..`high` cycles per tile, mean 0 and spread 1; `stretch` draws it out along x or y."""
    r = np.sqrt((fx * stretch[0]) ** 2 + (fy * stretch[1]) ** 2)
    keep = np.where((r >= low) & (r <= high), np.maximum(r, 1) ** -power, 0).astype(np.float32)
    spectrum = np.fft.rfft2(rng.standard_normal((N, N), dtype=np.float32)) * keep
    v = np.fft.irfft2(spectrum, s=(N, N)).astype(np.float32)
    return (v - v.mean()) / v.std()


def blur(v, cycles):
    return np.fft.irfft2(np.fft.rfft2(v) * np.exp(-((fx ** 2 + fy ** 2) / (2 * cycles ** 2))), s=(N, N)).astype(np.float32)


def step(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def warp(v, dx, dy):
    """Reads `v` a little to the side (in tiles), wrapping."""
    y, x = np.mgrid[0:N, 0:N].astype(np.float32)
    return v[np.mod((y + dy * N).astype(np.int32), N), np.mod((x + dx * N).astype(np.int32), N)]


def cells(nx, ny, jitter=0.8):
    """Distance to the nearest cell wall of a wrapping Voronoi pattern, and a random number per cell."""
    px, py = np.meshgrid(np.arange(nx), np.arange(ny))
    ox = (px + 0.5 + rng.uniform(-jitter, jitter, px.shape) / 2).astype(np.float32)
    oy = (py + 0.5 + rng.uniform(-jitter, jitter, py.shape) / 2).astype(np.float32)
    tone = rng.uniform(0, 1, px.shape).astype(np.float32)
    x = (np.arange(N, dtype=np.float32) + 0.5) / N * nx
    y = ((np.arange(N, dtype=np.float32) + 0.5) / N * ny)[:, None]
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    first, second = np.full((N, N), 9, np.float32), np.full((N, N), 9, np.float32)
    owner = np.zeros((N, N), np.float32)
    for j in (-1, 0, 1):
        for i in (-1, 0, 1):
            cx, cy = np.mod(ix + i, nx), np.mod(iy + j, ny)
            d = np.hypot(ox[cy, cx] + (ix + i - cx) - x, oy[cy, cx] + (iy + j - cy) - y).astype(np.float32)
            near = d < first
            second = np.where(near, first, np.minimum(second, d))
            owner = np.where(near, tone[cy, cx], owner)
            first = np.where(near, d, first)
    return second - first, owner


def png(path, rgb):
    v = (np.clip(rgb, 0, 1) * 65535 + 0.5).astype('>u2')
    rows = np.concatenate([np.zeros((N, 1), np.uint8), v.reshape(N, -1).view(np.uint8).reshape(N, -1)], 1).tobytes()
    chunk = lambda tag, data: struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', N, N, 16, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows, 1)) + chunk(b'IEND', b''))


def write(key, colour, height, metres, depth):
    """`height` runs 0..1 over `depth` metres; the normal comes from its slope (y up in the picture)."""
    folder = os.path.join(out, key)
    os.makedirs(folder, exist_ok=True)
    pixel = metres / N
    h = height * depth
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * pixel)
    dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) / (2 * pixel)
    length = np.sqrt(dx * dx + dy * dy + 1)
    png(f'{folder}/normal.png', np.stack([-dx / length, -dy / length, 1 / length], -1) * 0.5 + 0.5)
    hollow = sum((blur(height, c) - height) * k for c, k in ((24, 1.1), (90, 1.1)))
    ao = np.clip(1 - np.clip(hollow, 0, 1) * 1.6, 0.15, 1)
    for name, v in (('height', height), ('ao', ao)):
        png(f'{folder}/{name}.png', np.repeat(v[..., None], 3, -1))
    png(f'{folder}/colour.png', colour)
    print('made', key, flush=True)


def tinted(base, shade):
    return np.array(base, np.float32)[None, None] * shade[..., None]


# Sidewalk concrete: drawn over with a broom while wet (fine strokes across the walk), a few pores, faint stains.
strokes = field(60, 900, 0.35, (14, 1))
grain = field(300, 2000, 0.2)
pores = step(2.75, 3.3, field(110, 420, 0))
stains = field(1, 9, 1.2)
height = np.clip(0.6 + strokes * 0.09 + grain * 0.05 - pores * 0.5, 0, 1)
write('broomed-concrete', tinted([.42, .40, .365], (1 + stains * .03 + field(10, 60, 1) * .02 + strokes * .035 + grain * .04) * (1 - pores * .45)), height, 2, .0018)

# Oak and maple: long broken ridges with deep furrows between them.
wx, wy = field(2, 14, 1.4) * .012, field(2, 14, 1.4) * .02
wall, tone = cells(15, 4, .95)
wall = warp(wall, wx + field(12, 60, 1.2) * .0035, wy)
tone = warp(tone, wx, wy)
ridge = step(.02, .42, wall)
fibre = field(30, 700, .7, (1, 7))
height = np.clip(ridge * .72 + .13 + fibre * .055 * (0.4 + ridge) + field(20, 200, 1) * .03, 0, 1)
shade = (.38 + .72 * ridge) * (1 + (tone - .5) * .22 + fibre * .09)
write('bark-oak', tinted([.205, .165, .125], shade) + tinted([.012, .02, .006], step(.6, 1.8, field(3, 30, 1)) * ridge), height, 1.6, .03)

# White pine: broad flat plates that flake at the edges.
wall, tone = cells(9, 6, .9)
wx, wy = field(2, 18, 1.2) * .014, field(2, 18, 1.2) * .012
wall = warp(wall, wx + field(20, 90, 1) * .004, wy + field(20, 90, 1) * .004)
tone = warp(tone, wx, wy)
plate = step(.03, .2, wall)
flakes = field(8, 160, 1.1, (1, 2.4))
layers = np.floor((flakes * .5 + tone * 3) * 2) / 2
layers = (layers - layers.min()) / (layers.max() - layers.min())
height = np.clip(plate * (.5 + layers * .4) + .06 + field(60, 900, .6) * .025, 0, 1)
write('bark-pine', tinted([.225, .15, .105], (.34 + .78 * plate) * (.82 + layers * .4 + field(60, 900, .5) * .07)), height, 1.6, .022)

# Paper birch: chalky white, peeling in bands, with dark dashes running round the trunk.
bands = field(2, 40, 1.2, (6, 1))
dash = step(1.55, 2.0, field(14, 150, .5, (.16 * 14, 1.6))) * step(-.4, .5, field(3, 20, 1))
curl = step(1.3, 1.5, field(3, 50, 1.1, (5, 1)))
height = np.clip(.55 + bands * .06 + curl * .22 - dash * .2 + field(80, 900, .5) * .02, 0, 1)
white = tinted([.62, .595, .54], 1 + bands * .06 + field(60, 900, .4) * .04)
write('bark-birch', white * (1 - dash[..., None] * .86) * (1 - curl[..., None] * np.array([.1, .28, .42], np.float32)), height, 1.6, .006)
