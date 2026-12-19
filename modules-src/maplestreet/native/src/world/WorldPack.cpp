#include "world/WorldPack.h"

#include <cstring>

namespace fp {

namespace {

struct Reader {
  const float* data;
  size_t count;
  size_t at = 0;
  bool ok = true;

  float f() {
    if (at >= count) { ok = false; return 0; }
    const float v = data[at++];
    if (!std::isfinite(v)) ok = false;
    return v;
  }
  uint32_t n(uint32_t limit) {
    const float v = f();
    if (v < 0 || v > float(limit) || v != std::floor(v)) { ok = false; return 0; }
    return uint32_t(v);
  }
  RectXZ rect() {
    RectXZ r;
    r.cx = f(); r.cz = f(); r.sx = f(); r.sz = f();
    if (r.sx < 0 || r.sz < 0) ok = false;
    return r;
  }
};

}

bool parseWorldPack(const float* data, size_t count, WorldPack& out, std::string& error) {
  out = WorldPack{};
  if (count < 2) { error = "The town layout is empty."; return false; }
  uint32_t magic, version;
  std::memcpy(&magic, &data[0], 4);
  std::memcpy(&version, &data[1], 4);
  if (magic != kPackMagic) { error = "The town layout is not a Fox Plains world pack."; return false; }
  if (version != kPackVersion) { error = "The town layout is from another version of the page. Reload the page."; return false; }
  Reader r{data, count, 2};
  out.worldHalf = r.f();
  out.townHalf = {r.f(), r.f()};
  out.roadWidth = r.f();

  const uint32_t roads = r.n(4096);
  for (uint32_t i = 0; i < roads && r.ok; ++i) {
    PackRoad road;
    road.rect = r.rect();
    road.major = r.f() > 0.5f;
    out.roads.push_back(road);
  }
  const uint32_t curves = r.n(256);
  for (uint32_t i = 0; i < curves && r.ok; ++i) {
    PackCurve curve;
    curve.width = r.f();
    const uint32_t points = r.n(1 << 16);
    curve.points.reserve(points);
    for (uint32_t k = 0; k < points && r.ok; ++k) curve.points.push_back({r.f(), r.f()});
    if (curve.points.size() < 2) r.ok = false;
    out.curves.push_back(std::move(curve));
  }
  for (std::vector<RectXZ>* list : {&out.sidewalks, &out.curbCuts, &out.driveways}) {
    const uint32_t n = r.n(1 << 16);
    for (uint32_t i = 0; i < n && r.ok; ++i) list->push_back(r.rect());
  }
  const uint32_t buildings = r.n(1 << 14);
  for (uint32_t i = 0; i < buildings && r.ok; ++i) {
    PackBuilding b;
    b.x = r.f(); b.z = r.f(); b.w = r.f(); b.d = r.f(); b.h = r.f();
    b.facing = r.f() >= 0 ? 1.0f : -1.0f;
    b.color = {r.f(), r.f(), r.f()};
    const uint32_t kind = r.n(uint32_t(BuildingKind::Count) - 1);
    b.kind = BuildingKind(kind);
    b.lite = r.f() > 0.5f;
    b.seed = r.n(1 << 24);
    if (b.w <= 0 || b.d <= 0 || b.h <= 0) r.ok = false;
    out.buildings.push_back(b);
  }
  const uint32_t lots = r.n(1 << 14);
  for (uint32_t i = 0; i < lots && r.ok; ++i) {
    PackLot lot;
    lot.x = r.f(); lot.z = r.f(); lot.w = r.f(); lot.d = r.f();
    lot.front = r.f() >= 0 ? 1.0f : -1.0f;
    lot.seed = r.n(1 << 24);
    lot.bend = int(r.n(2));
    lot.setback = r.f();
    if (lot.w <= 0 || lot.d <= 0) r.ok = false;
    out.lots.push_back(lot);
  }
  out.gas.canopy = r.rect();
  out.gas.store = r.rect();
  const uint32_t pumps = r.n(64);
  for (uint32_t i = 0; i < pumps && r.ok; ++i) out.gas.pumps.push_back({r.f(), r.f()});
  out.downtown = r.rect();
  out.gridArea = r.rect();
  out.civicBlock = r.rect();
  out.townSquare = r.rect();
  out.spawn = {r.f(), r.f()};
  const uint32_t end = r.ok && r.at < count ? [&] { uint32_t v; std::memcpy(&v, &data[r.at], 4); r.at++; return v; }() : 0;
  if (!r.ok || end != kPackMagic || r.at != count) {
    error = "The town layout is damaged.";
    return false;
  }
  if (out.worldHalf < 64 || out.worldHalf > 8192) { error = "The town layout has an impossible size."; return false; }
  return true;
}

}
