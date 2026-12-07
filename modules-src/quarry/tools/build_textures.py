#!/usr/bin/env python3
"""Download CC0 Poly Haven scans and build GPU-compressed terrain texture arrays + sky.
Output (.qtx): 'QTX1' u32 format, w, h, layers, mips, then mip0..N, each mip all layers.
format: 1=BC7 sRGB (albedo, height in alpha), 2=BC5 (normal XY), 3=BC1 (rough/ao), 10=RGB9E5 sky"""
import io, json, struct, sys, urllib.request, pathlib, concurrent.futures as cf
import numpy as np, etcpak
UA = {"User-Agent": "quarry-asset-builder/1.0"}
def _open(u, t=300): return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=t)
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "assets/src/polyhaven", ROOT / "web/data"
LAYERS = ["aerial_grass_rock", "dirt", "quarry_wall", "rock_face", "gravel_road", "aerial_rocks_02"]
SKY = "kloofendal_48d_partly_cloudy_puresky"

def fetch(url, dst):
    if not dst.exists():
        with _open(url) as r: dst.write_bytes(r.read())
    return dst

def get_maps(tid):
    files = json.loads(_open(f"https://api.polyhaven.com/files/{tid}").read())
    out = {}
    for key, name in [("Diffuse", "diff"), ("nor_gl", "nor"), ("arm", "arm"), ("Displacement", "disp")]:
        u = files[key]["4k"]["jpg"]["url"] if "jpg" in files[key]["4k"] else files[key]["4k"]["png"]["url"]
        out[name] = fetch(u, SRC / f"{tid}_{name}{pathlib.Path(u).suffix}")
    return out

def mips(img, normal=False):
    levels = [img]
    while min(levels[-1].shape[:2]) > 4:
        a = levels[-1].astype(np.float32)
        a = 0.25 * (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2])
        if normal:   # renormalise XY (stored 0..255) so mips keep correct length
            v = a[..., :3] / 127.5 - 1.0
            v /= np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-4)
            a[..., :3] = (v + 1.0) * 127.5
        levels.append(np.clip(a + 0.5, 0, 255).astype(np.uint8))
    return levels

def enc(fmt, rgba):
    rgba = np.ascontiguousarray(rgba)
    h, w = rgba.shape[:2]
    if w < 4 or h < 4:
        return b""
    raw = rgba.tobytes()
    if fmt == 1: return etcpak.compress_bc7(raw, w, h, None)
    if fmt == 2: return etcpak.compress_bc5(raw, w, h)
    if fmt == 3: return etcpak.compress_bc1(raw, w, h)

def build(size):
    maps = {t: get_maps(t) for t in LAYERS}
    print("downloaded", flush=True)
    def load(p, mode="RGB"):
        im = Image.open(p).convert(mode)
        return np.asarray(im.resize((size, size), Image.LANCZOS) if im.size[0] != size else im)
    sets = {1: [], 2: [], 3: []}
    for t in LAYERS:
        m = maps[t]
        alb = np.dstack([load(m["diff"]), load(m["disp"], "L")])                 # RGB + height
        nor = load(m["nor"]); nor = np.dstack([nor, np.full(nor.shape[:2], 255, np.uint8)])
        arm = load(m["arm"]);  arm = np.dstack([arm, np.full(arm.shape[:2], 255, np.uint8)])
        sets[1].append(mips(alb)); sets[2].append(mips(nor, True)); sets[3].append(mips(arm))
        print("prepared", t, flush=True)
    names = {1: "albedo", 2: "normal", 3: "arm"}
    with cf.ThreadPoolExecutor(4) as ex:
        for fmt, layers in sets.items():
            nm = len(layers[0]); blobs = []
            for lv in range(nm):
                blobs += list(ex.map(lambda L: enc(fmt, L[lv]), layers))
            hdr = struct.pack("<4s5I", b"QTX1", fmt, size, size, len(layers), nm)
            (OUT / f"terrain_{names[fmt]}_{size}.qtx").write_bytes(hdr + b"".join(blobs))
            print("wrote", names[fmt], size, flush=True)

def rgb9e5(f):
    f = np.clip(f, 0, 65408.0)
    mx = np.max(f, axis=-1)
    e = np.maximum(-16, np.floor(np.log2(np.maximum(mx, 1e-30)))) + 1 + 15
    e = np.clip(e, 0, 31)
    d = np.power(2.0, e - 15 - 9)
    m = np.clip(np.round(f / d[..., None]), 0, 511).astype(np.uint32)
    return (m[..., 0] | (m[..., 1] << 9) | (m[..., 2] << 18) | (e.astype(np.uint32) << 27)).astype("<u4")

def read_hdr(path):
    """Minimal Radiance RGBE (.hdr) reader with new-style RLE scanlines."""
    data = path.read_bytes(); pos = data.index(b"\n\n") + 2
    eol = data.index(b"\n", pos); dims = data[pos:eol].split(); pos = eol + 1
    h, w = int(dims[1]), int(dims[3])
    out = np.empty((h, w, 4), np.uint8); buf = np.frombuffer(data, np.uint8)
    for y in range(h):
        assert buf[pos] == 2 and buf[pos + 1] == 2, "only RLE scanlines supported"
        pos += 4
        for c in range(4):
            x = 0
            while x < w:
                n = int(buf[pos]); pos += 1
                if n > 128:
                    n -= 128; out[y, x:x + n, c] = buf[pos]; pos += 1
                else:
                    out[y, x:x + n, c] = buf[pos:pos + n]; pos += n
                x += n
    e = out[..., 3].astype(np.int32)
    scale = np.where(e > 0, np.ldexp(1.0, e - 136), 0.0).astype(np.float32)
    return out[..., :3].astype(np.float32) * scale[..., None]

def build_sky():
    files = json.loads(_open(f"https://api.polyhaven.com/files/{SKY}").read())
    p = fetch(files["hdri"]["4k"]["hdr"]["url"], SRC / f"{SKY}_4k.hdr")
    img = read_hdr(p)
    h, w = img.shape[:2]; levels = [img]
    while levels[-1].shape[0] > 8:
        a = levels[-1]; levels.append(0.25 * (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]))
    hdr = struct.pack("<4s5I", b"QTX1", 10, w, h, 1, len(levels))
    (OUT / "sky.qtx").write_bytes(hdr + b"".join(rgb9e5(l).tobytes() for l in levels))
    print("wrote sky", w, h, flush=True)

if __name__ == "__main__":
    SRC.mkdir(parents=True, exist_ok=True); OUT.mkdir(parents=True, exist_ok=True)
    what = sys.argv[1:] or ["sky", "2048", "4096"]
    for w in what:
        build_sky() if w == "sky" else build(int(w))
