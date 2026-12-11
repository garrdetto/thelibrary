#!/usr/bin/env python3
"""Render the HD skill icons (web/img/skill-hd-<n>.webp) with the Meshy text-to-image API.

Each icon shows the work of its skill up close (the tool, the bit, the bucket teeth), not a whole machine.
The API key is injected by the session's network proxy; no key is stored here.

  python3 tools/meshy_icons.py raw/            render every icon into raw/<name>.png
  python3 tools/meshy_icons.py raw/ 4 7        render only icons 4 and 7
  python3 tools/meshy_icons.py --key raw/      key the magenta out and write web/img/skill-hd-<n>.webp
"""
import json, pathlib, sys, time, urllib.request

API = "https://api.meshy.ai/openapi/v1/text-to-image"
HDR = {"Content-Type": "application/json", "Authorization": "Bearer proxy-injected"}
MODEL = "gpt-image-2-6-sunburst"
ROOT = pathlib.Path(__file__).resolve().parent.parent
SIZE = 256

STYLE = ("Premium high-detail UI icon, a tight close-up composition centered and filling most of the square, rendered in "
         "rich realistic 3D with dramatic studio lighting, warm golden rim light, crisp micro-detail (scratches, bolts, "
         "worn paint, dust, grit). NO frame, NO border, NO box, NO tile, NO badge, NO circle behind it. Placed on a "
         "perfectly flat uniform solid pure magenta (#FF00FF) background with no gradient, no floor, no ground shadow, "
         "no glow, no particles outside the subject. No text, no letters, no numbers, no logos, no watermark. "
         "Do NOT show a whole vehicle, cab or machine.")

SUBJECTS = [
    ("skill-hd-0", "a leather work glove gripping the worn wooden D-handle of a steel spade that is driven into a mound of "
                   "dark brown soil, a clod of earth lifting off the blade"),
    ("skill-hd-1", "a heavy steel excavator digging bucket seen alone at a low three-quarter angle, its row of sharp "
                   "replaceable teeth tearing into a cut bank of layered earth, soil and stones spilling over the lip"),
    ("skill-hd-2", "the back of a tipped steel dump body with its tailgate swung open and a heap of broken grey quarry rock "
                   "pouring out in a cascade, only the dump bed corner visible, no cab, no wheels"),
    ("skill-hd-3", "a wheel loader's wide steel bucket alone, tilted forward mid-pour with a thick cascade of golden "
                   "crushed gravel streaming off its worn cutting edge"),
    ("skill-hd-4", "the curved steel moldboard and bolted cutting edge of a dozer blade alone, pushing a smooth curling roll "
                   "of brown earth, beside a wooden grade stake with a fluorescent pink ribbon"),
    ("skill-hd-5", "a tungsten-carbide button drill bit on a threaded steel drill rod boring into a block of grey granite, "
                   "a spray of rock chips and a puff of pale dust around the hole"),
    ("skill-hd-6", "a block of grey quarry rock face splitting apart along drilled holes, sharp fragments and a burst of "
                   "dust frozen mid-air, orange signal tube lines trailing from the holes"),
    ("skill-hd-7", "a short curving section of compacted gravel haul road with a raised earth safety berm along its edge, "
                   "a heavy steel smooth compactor drum resting on it and one orange traffic cone"),
    ("skill-hd-8", "a short straight section of steel railway track on rough timber sleepers with iron spikes and tie "
                   "plates, a long-handled spike maul leaning on the rail, a single cast-iron flanged wheel on the rail"),
    ("skill-hd-9", "the ribbed manganese steel jaws of a rock crusher biting down on a lump of stone, crushed gravel "
                   "falling onto a black rubber conveyor belt riding over a steel idler roller"),
    ("skill-hd-10", "a wooden survey grade stake with a fluorescent pink ribbon tied around it, a red and white striped "
                    "levelling staff beside it and a polished brass plumb bob hanging on a taut string"),
    ("skill-hd-11", "a red safety lockout padlock clipped through a steel lockout hasp with a blank yellow danger tag "
                    "hanging from it, a pair of clear safety glasses resting beside it"),
    ("skill-hd-12", "a rough rock tunnel face with a curved steel arch rib, wire mesh and rock bolts, lit by a bright "
                    "white beam from a miner's cap lamp, looking into the dark heading"),
    ("ui-options", "a chrome adjustable wrench crossed over a steel gear cog with a few machined teeth, worn and greasy"),
]


def call(method, url, body=None):
    req = urllib.request.Request(url, method=method, headers=HDR,
                                 data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def render(out: pathlib.Path, picks):
    out.mkdir(parents=True, exist_ok=True)
    jobs = {}
    for i, (name, subject) in enumerate(SUBJECTS):
        if picks and str(i) not in picks and name not in picks:
            continue
        prompt = f"Subject: {subject}. {STYLE}"
        jobs[name] = call("POST", API, {"ai_model": MODEL, "prompt": prompt, "aspect_ratio": "1:1"})["result"]
        print(name, jobs[name], flush=True)
    while jobs:
        time.sleep(8)
        for name, tid in list(jobs.items()):
            t = call("GET", f"{API}/{tid}")
            if t["status"] == "SUCCEEDED":
                urllib.request.urlretrieve(t["image_urls"][0], out / f"{name}.png")
                print(name, "done", flush=True)
                del jobs[name]
            elif t["status"] in ("FAILED", "CANCELED", "EXPIRED"):
                print(name, "failed", t.get("task_error"), flush=True)
                del jobs[name]


def key(raw: pathlib.Path):
    import numpy as np
    from PIL import Image
    for name, _ in SUBJECTS:
        src = raw / f"{name}.png"
        if not src.exists():
            continue
        rgb = np.asarray(Image.open(src).convert("RGB")).astype(np.float32) / 255.0
        r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
        spill = np.clip(np.minimum(r, b) - g, 0.0, 1.0)
        alpha = np.clip(1.0 - (spill - 0.18) / 0.42, 0.0, 1.0)
        alpha[(spill > 0.55)] = 0.0
        a = np.maximum(alpha, 1e-3)[..., None]
        keyc = np.array([1.0, 0.0, 1.0], np.float32)
        unmixed = np.where(alpha[..., None] < 0.999, (rgb - (1.0 - a) * keyc) / a, rgb)
        unmixed = np.clip(unmixed, 0.0, 1.0)
        r, g, b = unmixed[..., 0], unmixed[..., 1], unmixed[..., 2]
        fix = np.clip(np.minimum(r, b) - g, 0.0, None)
        rgb = np.stack([r - fix, g, b - fix], -1)
        rgba = np.dstack([rgb, alpha])
        img = Image.fromarray((rgba * 255).round().astype(np.uint8), "RGBA")
        bbox = img.getchannel("A").point(lambda v: 255 if v > 24 else 0).getbbox()
        if bbox:
            img = img.crop(bbox)
        w, h = img.size
        side = int(max(w, h) * 1.06)
        sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        sq.alpha_composite(img, ((side - w) // 2, (side - h) // 2))
        size = 96 if name.startswith("ui-") else SIZE
        sq = sq.resize((size, size), Image.LANCZOS)
        dst = ROOT / "web" / "img" / f"{name}.webp"
        sq.save(dst, "WEBP", quality=90, method=6)
        print(dst.name, sq.size, dst.stat().st_size)


if __name__ == "__main__":
    args = sys.argv[1:]
    if args and args[0] == "--key":
        key(pathlib.Path(args[1]))
    else:
        render(pathlib.Path(args[0] if args else "raw"), set(args[1:]))
