#!/usr/bin/env python3
"""Generate game models with the Meshy API (text-to-3D preview -> PBR refine -> GLB download).
The API key is injected by the session's network proxy; no key is stored here."""
import json, sys, time, urllib.request, pathlib

API = "https://api.meshy.ai/openapi/v2/text-to-3d"
OUT = pathlib.Path(__file__).resolve().parent.parent / "assets" / "meshy_raw"
STATE = OUT / "state.json"
HDR = {"Content-Type": "application/json", "Authorization": "Bearer proxy-injected"}

STYLE = ("photorealistic, highly detailed, weathered industrial paint with scratches, dust and dried mud, "
         "worn steel, no logos, no text, no brand markings")
MODELS = {
  "excavator_house": ("hydraulic crawler excavator lower tracked undercarriage with steel track shoes and upper "
                      "rotating house with operator cab, engine compartment and counterweight, WITHOUT boom, "
                      "without arm, without bucket, yellow paint, " + STYLE, 60000),
  "excavator_boom":  ("single excavator boom only, long curved box-section steel arm with hydraulic cylinder "
                      "mounting lugs and hoses, yellow paint, isolated part, " + STYLE, 20000),
  "excavator_stick": ("single excavator stick (dipper arm) only, straight box-section steel beam with pivot "
                      "bosses at both ends and hydraulic hoses, yellow paint, isolated part, " + STYLE, 15000),
  "excavator_bucket":("single heavy-duty rock excavator bucket only, wide steel bucket with teeth and side "
                      "cutters, worn bare metal edges, isolated part, " + STYLE, 15000),
  "haul_truck":      ("rigid frame off-highway mining haul dump truck, 40 tonne, large dump body, six huge "
                      "tires, yellow paint, " + STYLE, 60000),
  "bulldozer":       ("large crawler bulldozer with front blade and rear ripper, steel tracks, yellow paint, "
                      + STYLE, 50000),
  "wheel_loader":    ("large articulated wheel loader with front bucket, four big tires, yellow paint, " + STYLE, 50000),
  "drill_rig":       ("crawler surface blast hole drill rig with tall drill mast, tracked, yellow and grey paint, "
                      + STYLE, 50000),
  "worker":          ("full body adult quarry worker in orange hi-vis safety vest, white hard hat, work jeans, "
                      "steel toe boots, gloves, standing in T-pose, arms straight out, photorealistic human", 30000),
  "wheelbarrow":     ("steel construction wheelbarrow with single pneumatic tire, dented and dirty, " + STYLE, 10000),
  "shovel":          ("long handled steel digging shovel with wooden handle, worn, dirty, " + STYLE, 5000),
  "pickaxe":         ("steel pickaxe with wooden handle, worn, dirty, " + STYLE, 5000),
  "boulder":         ("large irregular granite boulder with sharp fractured faces, grey rock, photoreal scan", 20000),
  "site_office":     ("portable steel site office container with windows, door, steps and air conditioner, "
                      "white paint, " + STYLE, 30000),
  "worker_orange":   ("full body adult quarry labourer wearing one-piece bright safety-orange construction coveralls with "
                      "reflective silver stripes on arms and legs, white hard hat, leather work gloves, brown steel-toe work boots, "
                      "standing in T-pose, arms straight out, photorealistic, realistic proportions", 30000),
  "worker_orange_f": ("full body adult woman quarry labourer wearing one-piece bright safety-orange construction coveralls with "
                      "reflective silver stripes on arms and legs, white hard hat, leather work gloves, brown steel-toe work boots, "
                      "standing in T-pose, arms straight out, photorealistic, realistic proportions", 30000),
  "hair_short":      ("standalone short men's haircut wig only, hairpiece with no head and no face, hollow inside, "
                      "realistic hair strands, light grey neutral colour", 8000),
  "hair_mullet":     ("standalone mullet haircut wig only, short on top and sides, long at the back down to the neck, "
                      "hairpiece with no head and no face, hollow inside, light grey neutral colour", 8000),
  "hair_long":       ("standalone long straight shoulder-length hair wig only, hairpiece with no head and no face, "
                      "hollow inside, light grey neutral colour", 8000),
  "hair_ponytail":   ("standalone hair wig with a low ponytail at the back, hairpiece with no head and no face, "
                      "hollow inside, light grey neutral colour", 8000),
  "beard_full":      ("standalone full thick bushy beard with moustache only, facial hair piece with no face and no head, "
                      "hollow behind, light grey neutral colour", 8000),
  "beard_goatee":    ("standalone goatee beard and moustache only, facial hair piece with no face and no head, "
                      "hollow behind, light grey neutral colour", 8000),
  "moustache":       ("standalone thick horseshoe moustache only, facial hair piece with no face, light grey neutral colour", 6000),
  "wash_bay":        ("EMPTY industrial heavy equipment wash bay structure only, no vehicles, no trucks, nothing parked inside, "
                      "open-sided steel portal frame with corrugated roof on four tall columns, overhead high pressure "
                      "water spray bars and hose reels on the columns, flat empty concrete wash pad with drainage grate, "
                      "wide clear drive-through opening, " + STYLE, 50000),
  "dispatch_kiosk":  ("small mine equipment dispatch booth, steel prefab kiosk with large windows, sliding "
                      "service window, key cabinet visible inside, short steps, roof light bar, white and "
                      "orange paint, " + STYLE, 30000),
  "light_pole":      ("tall industrial floodlight mast on concrete base, galvanized steel pole with four LED "
                      "flood lights at the top, " + STYLE, 8000),
  "wheel_stop":      ("concrete parking wheel stop block for heavy mining equipment, large chamfered precast "
                      "concrete kerb, yellow painted stripes, chipped, dirty, " + STYLE, 3000),
  "fuel_tank":       ("industrial self-bunded diesel fuel tank with pump and hose reel, green paint, " + STYLE, 20000),
}

def call(method, url, body=None):
    req = urllib.request.Request(url, method=method, headers=HDR,
                                 data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())

def load():  return json.loads(STATE.read_text()) if STATE.exists() else {}
def save(s): STATE.write_text(json.dumps(s, indent=1))

def main(names):
    OUT.mkdir(parents=True, exist_ok=True)
    st = load()
    for n in names:
        s = st.setdefault(n, {})
        if "preview" not in s:
            prompt, poly = MODELS[n]
            s["preview"] = call("POST", API, {"mode": "preview", "prompt": prompt[:600], "art_style": "realistic",
                                              "ai_model": "latest", "topology": "triangle",
                                              "target_polycount": poly, "should_remesh": True})["result"]
            save(st); print(n, "preview", s["preview"], flush=True)
    pending = set(names)
    while pending:
        time.sleep(15)
        for n in sorted(pending):
            s = st[n]
            if "refine" not in s:
                t = call("GET", f"{API}/{s['preview']}")
                if t["status"] == "SUCCEEDED":
                    s["refine"] = call("POST", API, {"mode": "refine", "preview_task_id": s["preview"],
                                                     "enable_pbr": True, "ai_model": "latest"})["result"]
                    save(st); print(n, "refine", s["refine"], flush=True)
                elif t["status"] in ("FAILED", "CANCELED", "EXPIRED"):
                    print(n, "preview failed", t.get("task_error"), flush=True); pending.discard(n)
            else:
                t = call("GET", f"{API}/{s['refine']}")
                if t["status"] == "SUCCEEDED":
                    urllib.request.urlretrieve(t["model_urls"]["glb"], OUT / f"{n}.glb")
                    s["done"] = True; save(st); pending.discard(n)
                    print(n, "DONE", (OUT / f"{n}.glb").stat().st_size, flush=True)
                elif t["status"] in ("FAILED", "CANCELED", "EXPIRED"):
                    print(n, "refine failed", t.get("task_error"), flush=True); pending.discard(n)

if __name__ == "__main__":
    main(sys.argv[1:] or list(MODELS))
