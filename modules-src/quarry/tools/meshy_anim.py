#!/usr/bin/env python3
"""Rig the people models with the Meshy API and fetch motion-captured clips from its animation library.
The API key is injected by the session's network proxy; no key is stored here.
  meshy_anim.py              rig every body that has no rig yet, then fetch every clip that is missing
Writes assets/meshy_raw/<body>_rigged.glb and <body>__<clip>.glb (armature + one action each)."""
import json, sys, time, urllib.request, pathlib

BASE = "https://api.meshy.ai/openapi/v1"
OUT = pathlib.Path(__file__).resolve().parent.parent / "assets" / "meshy_raw"
STATE = OUT / "anim_state.json"
HDR = {"Content-Type": "application/json", "Authorization": "Bearer proxy-injected"}

# body -> (refine task id in state.json, height in metres)
BODIES = {"worker": 1.80, "worker_orange": 1.80, "worker_orange_f": 1.72}
# clip name -> Meshy library action_id (walk / run come with the rig as its basic animations)
CLIPS = {
    "idle": 0, "idle_b": 11, "look_around": 336, "chat": 56, "drink": 342, "wave": 290,
    "pick_swing": 128,      # overhead strike: pickaxe into hard ground
    "shovel_toss": 239,     # crouch, pull the load and throw it clear
    "gather": 284,          # crouch and collect loose material
    "inspect": 276,         # bend over, pick up, look
    "sit": 33,              # seated in a cab
}

def call(method, url, body=None):
    req = urllib.request.Request(url, method=method, headers=HDR, data=json.dumps(body).encode() if body else None)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"{}")

def load():  return json.loads(STATE.read_text()) if STATE.exists() else {}
def save(s): STATE.write_text(json.dumps(s, indent=1))

def wait(kind, tid):
    while True:
        t = call("GET", f"{BASE}/{kind}/{tid}")
        if t["status"] in ("SUCCEEDED", "FAILED", "CANCELED", "EXPIRED"): return t
        time.sleep(5)

def glb_url(res):
    """First .glb URL anywhere in a result (field names differ between rig and animation tasks)."""
    if isinstance(res, str): return res if ".glb" in res.split("?")[0] else None
    if isinstance(res, dict):
        for k in sorted(res, key=lambda k: ("armature" in k, "fbx" in k)):
            u = glb_url(res[k])
            if u: return u
    if isinstance(res, list):
        for v in res:
            u = glb_url(v)
            if u: return u
    return None

def main():
    st = load()
    gen = json.loads((OUT / "state.json").read_text())
    rigs = {}
    for body, h in BODIES.items():
        s = st.setdefault(body, {})
        if "rig" not in s:
            s["rig"] = call("POST", f"{BASE}/rigging", {"input_task_id": gen[body]["refine"], "height_meters": h})["result"]
            save(st); print(body, "rig", s["rig"], flush=True)
        t = wait("rigging", s["rig"])
        if t["status"] != "SUCCEEDED": print(body, "rig failed", t.get("task_error")); continue
        r = t["result"]
        if not (OUT / f"{body}_rigged.glb").exists():
            urllib.request.urlretrieve(r["rigged_character_glb_url"], OUT / f"{body}_rigged.glb")
        for clip in ("walking", "running"):
            if not (OUT / f"{body}__{clip}.glb").exists():
                urllib.request.urlretrieve(r["basic_animations"][f"{clip}_glb_url"], OUT / f"{body}__{clip}.glb")
        rigs[body] = s["rig"]
    for body, rig in rigs.items():
        s = st[body]
        for clip, aid in CLIPS.items():
            key = "a_" + clip
            if (OUT / f"{body}__{clip}.glb").exists(): continue
            if key not in s:
                s[key] = call("POST", f"{BASE}/animations", {"rig_task_id": rig, "action_id": aid})["result"]
                save(st); print(body, clip, s[key], flush=True)
    for body in rigs:
        s = st[body]
        for clip in CLIPS:
            f = OUT / f"{body}__{clip}.glb"
            if f.exists() or "a_" + clip not in s: continue
            t = wait("animations", s["a_" + clip])
            if t["status"] != "SUCCEEDED": print(body, clip, "failed", t.get("task_error")); continue
            u = glb_url(t.get("result"))
            if not u: print(body, clip, "no glb in", json.dumps(t.get("result"))[:400]); continue
            urllib.request.urlretrieve(u, f); print(body, clip, "DONE", f.stat().st_size, flush=True)

if __name__ == "__main__":
    main()
