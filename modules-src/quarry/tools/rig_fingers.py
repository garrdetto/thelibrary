#!/usr/bin/env python3
"""Add finger joints to the three skinned bodies so hands can close around a handle.

The Meshy rig stops at the wrist (24 joints) and the gloves are modelled open and flat. This step, run after
`blender_export.py skinned`, adds two joints per hand (LeftFingers1/2, RightFingers1/2: at the knuckles and halfway
down the fingers) to <body>.qanim and moves the finger vertices of <body>.qmesh onto them with smooth falloffs.
The thumb and the cuff stay on the hand joint.

Each finger joint's frame is built so the engine can curl it with a rotation about its own +X: +X runs along the
knuckle line, +Y along the fingers and +Z out of the palm, so a positive angle closes the hand. The fist the engine
grips with sits at (0, -0.035, 0.045) in the first finger joint's frame (anim.cpp).

  python3 tools/rig_fingers.py <data/models dir> [body ...]       (idempotent: bodies already rigged are skipped)
"""
import pathlib, struct, sys
import numpy as np

BODIES = ["worker", "worker_orange", "worker_orange_f"]
NEW = ["LeftFingers1", "LeftFingers2", "RightFingers1", "RightFingers2"]


def read_anim(path):
    b = path.read_bytes()
    _, ver, nj, nc = struct.unpack_from("<4sIII", b, 0)
    o = 16
    joints = []
    for _ in range(nj):
        nm, par = struct.unpack_from("<16si", b, o); o += 20
        ib = np.array(struct.unpack_from("<16f", b, o), np.float64).reshape(4, 4).T; o += 64
        joints.append([nm.split(b"\0")[0].decode(), par, ib])
    clips = []
    for _ in range(nc):
        nm, n, fps, cyc, sp = struct.unpack_from("<16sIfIf", b, o); o += 32
        a = np.frombuffer(b, np.float32, n * nj * 7, o).reshape(n, nj, 7).copy(); o += n * nj * 28
        clips.append([nm.split(b"\0")[0].decode(), n, fps, cyc, sp, a])
    return ver, joints, clips


def write_anim(path, ver, joints, clips):
    out = [struct.pack("<4sIII", b"QANM", ver, len(joints), len(clips))]
    for nm, par, ib in joints:
        out.append(struct.pack("<16si", nm.encode()[:15].ljust(16, b"\0"), par))
        out.append(struct.pack("<16f", *ib.T.reshape(-1).astype(np.float32)))
    for nm, n, fps, cyc, sp, a in clips:
        out.append(struct.pack("<16sIfIf", nm.encode()[:15].ljust(16, b"\0"), n, fps, cyc, sp))
        out.append(a.astype(np.float32).tobytes())
    path.write_bytes(b"".join(out))


def read_mesh(path):
    b = path.read_bytes()
    _, ver, n = struct.unpack_from("<4sII", b, 0)
    assert ver == 2, f"{path.name}: not a skinned mesh"
    head = b[: 12 + 24 + 8 * n]
    counts = [struct.unpack_from("<II", b, 36 + 8 * i) for i in range(n)]
    o = 36 + 8 * n
    lods = []
    for nv, ni in counts:
        rec = np.frombuffer(b, np.uint8, nv * 56, o).reshape(nv, 56).copy(); o += nv * 56
        idx = b[o: o + ni * 4]; o += ni * 4
        lods.append([rec, idx])
    return head, lods


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def hand_frame(ib, rec, hand, bind_rot):
    """Knuckle line, finger direction and palm normal of one hand, in the hand joint's frame, from its vertices."""
    pos = rec[:, :48].view(np.float32).reshape(-1, 12)[:, :3].astype(np.float64)
    J = rec[:, 48:52]; W = rec[:, 52:56].astype(np.float64) / 255.0
    wh = ((J == hand) * W).sum(1)
    loc = (ib[:3, :3] @ pos[wh > 0.99].T).T + ib[:3, 3]
    c = loc - loc.mean(0)
    _, _, vt = np.linalg.svd(c, full_matrices=False)
    palm = vt[2]
    if (bind_rot @ palm)[1] > 0: palm = -palm            # the rest pose has the palms facing the ground
    y = np.array([0.0, 1.0, 0.0])
    across = np.cross(y, palm); across /= np.linalg.norm(across)   # +X: a positive turn about it curls toward the palm
    fing = np.cross(palm, across); fing /= np.linalg.norm(fing)    # +Y along the fingers, square to the knuckle line
    return across, fing, palm, loc


def rig(models: pathlib.Path, body: str):
    ap, mp = models / f"{body}.qanim", models / f"{body}.qmesh"
    ver, joints, clips = read_anim(ap)
    names = [j[0] for j in joints]
    if "LeftFingers1" in names:
        print(body, "already has finger joints"); return
    head, lods = read_mesh(mp)
    rec0 = lods[0][0]
    adds = []
    plans = {}
    for side in ("Left", "Right"):
        h = names.index(side + "Hand")
        ib = joints[h][2]
        bind = np.linalg.inv(ib)
        across, fing, palm, loc = hand_frame(ib, rec0, h, bind[:3, :3])
        fy = loc @ fing; aw = loc @ across
        tip = np.percentile(fy, 99.5)
        knuckle = tip - 0.105                     # glove fingers are ~10.5 cm long on all three bodies
        mid = knuckle + 0.052
        # the thumb sticks out on the far side of the knuckle line: keep it off the finger joints
        thumb_side = 1.0 if aw[(fy > knuckle - 0.05) & (fy < knuckle + 0.02)].max() > -aw[(fy > knuckle - 0.05) & (fy < knuckle + 0.02)].min() else -1.0
        fingers_w = aw[fy > knuckle + 0.04] * thumb_side
        thumb_edge = np.percentile(fingers_w, 99) + 0.006
        centre = loc[(fy > knuckle - 0.01) & (fy < knuckle + 0.01)].mean(0)
        R = np.stack([across, fing, palm], 1)    # columns: finger joint axes in hand space
        k1 = centre - fing * (centre @ fing) + fing * knuckle
        k2 = k1 + fing * (mid - knuckle)
        f1, f2 = len(joints) + len(adds), len(joints) + len(adds) + 1
        for nm, par, loc_t, idx in ((side + "Fingers1", h, k1, f1), (side + "Fingers2", f1, k2, f2)):
            Lh = np.eye(4); Lh[:3, :3] = R; Lh[:3, 3] = loc_t
            g = bind @ Lh                         # finger joint in model space (bind)
            adds.append([nm, par, np.linalg.inv(g)])
        plans[h] = dict(ib=ib, fing=fing, across=across, knuckle=knuckle, mid=mid, f1=f1, f2=f2,
                        thumb_side=thumb_side, thumb_edge=thumb_edge)
        print(f"{body} {side}: knuckle {knuckle:.3f} m, mid {mid:.3f} m, thumb edge {thumb_edge:.3f} m")
    # local transforms of the new joints, identical in every frame of every clip (the engine curls them)
    rows = []
    all_joints = joints + adds
    for nm, par, ibm in adds:
        local = all_joints[par][2] @ np.linalg.inv(ibm)
        q = quat(local[:3, :3]); t = local[:3, 3]
        rows.append(np.array([q[0], q[1], q[2], q[3], t[0], t[1], t[2]], np.float32))
    for c in clips:
        n = c[1]
        c[5] = np.concatenate([c[5], np.broadcast_to(np.stack(rows), (n, len(rows), 7))], 1)
    # skin weights: finger vertices move from the hand to the finger joints
    for rec, _ in lods:
        pos = rec[:, :48].view(np.float32).reshape(-1, 12)[:, :3].astype(np.float64)
        J = rec[:, 48:52].astype(np.int64); W = rec[:, 52:56].astype(np.float64)
        for h, pl in plans.items():
            on = (J == h)
            wh = (on * W).sum(1)
            sel = np.nonzero(wh > 0)[0]
            if not len(sel): continue
            loc = (pl["ib"][:3, :3] @ pos[sel].T).T + pl["ib"][:3, 3]
            fy = loc @ pl["fing"]; aw = (loc @ pl["across"]) * pl["thumb_side"]
            r1 = smooth(pl["knuckle"] - 0.012, pl["knuckle"] + 0.012, fy) * (1 - smooth(pl["thumb_edge"] - 0.004, pl["thumb_edge"] + 0.008, aw))
            r2 = smooth(pl["mid"] - 0.012, pl["mid"] + 0.012, fy)
            for k, v in enumerate(sel):
                inf = {}
                for s in range(4):
                    if W[v, s] > 0: inf[int(J[v, s])] = inf.get(int(J[v, s]), 0) + W[v, s]
                w = inf.pop(h, 0.0)
                if w <= 0: continue
                a, b_ = w * (1 - r1[k]), w * r1[k]
                if a > 0: inf[h] = inf.get(h, 0) + a
                if b_ > 0:
                    inf[pl["f1"]] = inf.get(pl["f1"], 0) + b_ * (1 - r2[k])
                    inf[pl["f2"]] = inf.get(pl["f2"], 0) + b_ * r2[k]
                top = sorted(inf.items(), key=lambda kv: -kv[1])[:4]
                tot = sum(x for _, x in top)
                q = [int(round(x / tot * 255)) for _, x in top]
                q[0] += 255 - sum(q)
                jj = [j for j, _ in top] + [0] * (4 - len(top)); qq = q + [0] * (4 - len(q))
                rec[v, 48:52] = jj; rec[v, 52:56] = qq
    write_anim(ap, ver, all_joints, clips)
    mp.write_bytes(head + b"".join(r.tobytes() + i for r, i in lods))
    print(body, "rigged:", len(all_joints), "joints")


def quat(m):
    t = np.trace(m)
    if t > 0:
        s = np.sqrt(t + 1.0) * 2; w = 0.25 * s
        x = (m[2, 1] - m[1, 2]) / s; y = (m[0, 2] - m[2, 0]) / s; z = (m[1, 0] - m[0, 1]) / s
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = np.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2
        w = (m[2, 1] - m[1, 2]) / s; x = 0.25 * s; y = (m[0, 1] + m[1, 0]) / s; z = (m[0, 2] + m[2, 0]) / s
    elif m[1, 1] > m[2, 2]:
        s = np.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2
        w = (m[0, 2] - m[2, 0]) / s; x = (m[0, 1] + m[1, 0]) / s; y = 0.25 * s; z = (m[1, 2] + m[2, 1]) / s
    else:
        s = np.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2
        w = (m[1, 0] - m[0, 1]) / s; x = (m[0, 2] + m[2, 0]) / s; y = (m[1, 2] + m[2, 1]) / s; z = 0.25 * s
    q = np.array([x, y, z, w]); return q / np.linalg.norm(q)


if __name__ == "__main__":
    models = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "web/data/models")
    for body in sys.argv[2:] or BODIES:
        rig(models, body)
