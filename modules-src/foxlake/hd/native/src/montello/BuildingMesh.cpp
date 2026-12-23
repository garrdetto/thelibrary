#include "montello/BuildingMesh.h"

#include <algorithm>
#include <cmath>

#include "core/Noise.h"
#include "world/Architecture.h"

namespace fp {

using namespace arch;

namespace {

float rnd(uint32_t seed, uint32_t salt) { return float(hash32(seed * 2654435761u + salt * 40503u) & 0xffff) / 65535.0f; }

bool insideRing(const std::vector<Vec2>& ring, Vec2 p) {
  bool in = false;
  for (size_t i = 0, j = ring.size() - 1; i < ring.size(); j = i++) {
    const Vec2 a = ring[i], b = ring[j];
    if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) in = !in;
  }
  return in;
}

/** The roof rectangle behind a wall: the one holding a point just inside the wall, or the nearest. */
const MRect& rectBehind(const MBuilding& b, Vec2 inside) {
  const MRect* best = &b.rects[0];
  float bd = 1e30f;
  for (const MRect& r : b.rects) {
    const Vec2 d = inside - r.c;
    const float du = std::fabs(dot(d, r.u)) - r.hu, dv = std::fabs(dot(d, r.v())) - r.hv;
    const float score = std::max(du, dv);
    if (score < bd) { bd = score; best = &r; }
  }
  return *best;
}

Style styleOf(const MBuilding& b) {
  Style s;
  static const Vec3 houseColors[] = {{0.93f, 0.92f, 0.88f}, {0.9f, 0.86f, 0.74f}, {0.78f, 0.8f, 0.8f}, {0.92f, 0.88f, 0.7f}, {0.7f, 0.78f, 0.84f},
                                     {0.66f, 0.72f, 0.62f}, {0.8f, 0.72f, 0.6f}, {0.62f, 0.6f, 0.58f}, {0.88f, 0.9f, 0.92f}, {0.55f, 0.36f, 0.3f}};
  static const Vec3 brickColors[] = {{0.62f, 0.34f, 0.26f}, {0.7f, 0.48f, 0.36f}, {0.56f, 0.4f, 0.34f}, {0.78f, 0.66f, 0.5f}};
  const uint32_t seed = b.seed;
  const Vec3 house = houseColors[hash32(seed * 7u + 1u) % 10];
  const Vec3 brick = brickColors[hash32(seed * 11u + 3u) % 4];
  s.trimColor = packColor({0.92f, 0.91f, 0.88f});
  s.frameColor = packColor({0.92f, 0.91f, 0.88f});
  s.doorColor = packColor(rnd(seed, 4) < 0.5f ? Vec3{0.32f, 0.12f, 0.1f} : Vec3{0.14f, 0.2f, 0.28f});
  switch (b.kind) {
    case BuildingKind::House: {
      const float r = rnd(seed, 2);
      s.wall = r < 0.72f ? MatSiding : r < 0.9f ? MatBrick : MatStucco;
      s.wallColor = packColor(s.wall == MatBrick ? brick : house);
      s.shutters = rnd(seed, 5) < 0.4f;
      s.shutterColor = packColor(rnd(seed, 6) < 0.5f ? Vec3{0.12f, 0.14f, 0.16f} : Vec3{0.2f, 0.26f, 0.2f});
      break;
    }
    case BuildingKind::Garage: case BuildingKind::Shed:
      s.wall = rnd(seed, 2) < 0.75f ? MatSiding : MatWood;
      s.wallColor = packColor(s.wall == MatWood ? Vec3{0.6f, 0.46f, 0.34f} : house);
      break;
    case BuildingKind::Store:
      s.wall = rnd(seed, 2) < 0.6f ? MatBrick : MatStucco;
      s.wallColor = packColor(s.wall == MatBrick ? brick : Vec3{0.86f, 0.82f, 0.74f});
      s.frameColor = packColor({0.16f, 0.17f, 0.19f});
      break;
    case BuildingKind::Industrial:
      s.wall = MatMetal;
      s.wallColor = packColor(rnd(seed, 2) < 0.5f ? Vec3{0.78f, 0.8f, 0.8f} : Vec3{0.62f, 0.68f, 0.72f});
      s.frameColor = packColor({0.3f, 0.32f, 0.34f});
      s.recess = 0.06f;
      break;
    case BuildingKind::Civic:
      s.wall = MatBrick;
      s.wallColor = packColor(brick);
      s.frameColor = packColor({0.2f, 0.2f, 0.22f});
      break;
    case BuildingKind::Church:
      s.wall = rnd(seed, 2) < 0.5f ? MatBrick : MatSiding;
      s.wallColor = packColor(s.wall == MatBrick ? brick : Vec3{0.94f, 0.94f, 0.92f});
      break;
    default:
      s.wall = MatStucco;
      s.wallColor = packColor({0.9f, 0.9f, 0.9f});
  }
  return s;
}

/** Openings for one wall: windows per storey, and the doors, shop windows or overhead doors its kind calls for. */
std::vector<Opening> openingsFor(const MBuilding& b, const Face& f, float floorY, float wallTop, bool mainWall, uint32_t seed) {
  std::vector<Opening> out;
  if (f.w < 2.2f) return out;
  const float usable = wallTop - floorY;
  const bool house = b.kind == BuildingKind::House;
  const float storey = house ? 2.75f : b.kind == BuildingKind::Store ? 3.6f : 3.2f;
  const int floors = std::clamp(int(std::floor(usable / storey + 0.25f)), 1, 8);
  const int bays = std::max(1, int(std::floor(f.w / (house ? 3.0f : 3.6f))));
  const float bay = f.w / float(bays);
  int doorBay = -1;
  if (mainWall) {
    doorBay = bays / 2;
    switch (b.kind) {
      case BuildingKind::Garage: {
        const float gw = std::min(f.w - 0.8f, f.w > 7.5f ? 4.9f : 2.7f);
        out.push_back({f.w * 0.5f - gw * 0.5f, f.w * 0.5f + gw * 0.5f, floorY, floorY + std::min(2.3f, usable - 0.3f), OpenKind::Garage});
        return out;
      }
      case BuildingKind::Industrial: {
        const float gw = std::min(f.w * 0.4f, 4.5f);
        if (usable > 3.6f) out.push_back({f.w * 0.3f - gw * 0.5f, f.w * 0.3f + gw * 0.5f, floorY, floorY + std::min(4.2f, usable - 0.6f), OpenKind::Garage});
        out.push_back({f.w * 0.7f - 0.5f, f.w * 0.7f + 0.5f, floorY, floorY + 2.2f, OpenKind::Door});
        out.push_back({f.w * 0.7f + 1.0f, f.w * 0.7f + 2.6f, floorY + 1.0f, floorY + 2.2f, OpenKind::Window});
        return out;
      }
      case BuildingKind::Store:
        for (int i = 0; i < bays; ++i) {
          const float x0 = float(i) * bay + 0.3f, x1 = float(i + 1) * bay - 0.3f;
          if (i == doorBay) out.push_back({x0 + bay * 0.2f, x1 - bay * 0.2f, floorY, floorY + 2.5f, OpenKind::Door});
          else out.push_back({x0, x1, floorY + 0.6f, floorY + std::min(3.0f, usable - 0.4f), OpenKind::Shop});
        }
        break;
      default:
        break;
    }
  }
  if (b.kind == BuildingKind::Shed && !mainWall) return out;
  const bool shopFloor = mainWall && b.kind == BuildingKind::Store;
  for (int fl = shopFloor ? 1 : 0; fl < floors; ++fl) {
    const float y0 = floorY + float(fl) * storey;
    if (y0 + 2.2f > wallTop) break;
    for (int i = 0; i < bays; ++i) {
      const float cx = (float(i) + 0.5f) * bay;
      if (fl == 0 && i == doorBay && (house || b.kind == BuildingKind::Civic || b.kind == BuildingKind::Church)) {
        out.push_back({cx - 0.48f, cx + 0.48f, y0, y0 + 2.1f, OpenKind::Door});
        continue;
      }
      if (!mainWall && (hash32(seed + uint32_t(fl * 31 + i)) % 4) == 0) continue;
      if (b.kind == BuildingKind::Church) out.push_back({cx - 0.55f, cx + 0.55f, y0 + 1.0f, std::min(wallTop - 0.4f, y0 + 4.2f), OpenKind::Window});
      else if (b.kind == BuildingKind::Industrial) out.push_back({cx - 0.9f, cx + 0.9f, y0 + 1.4f, y0 + 2.2f, OpenKind::Window});
      else {
        const float ww = house ? 0.46f : 0.62f;
        out.push_back({cx - ww, cx + ww, y0 + 0.85f, y0 + 2.2f, OpenKind::Window});
      }
    }
  }
  return out;
}

void flatRoof(Mesh& m, const MRect& r, float y, bool parapet, uint32_t roofColor, const Style& s, int lod) {
  const float yaw = std::atan2(-r.u.y, r.u.x);
  m.addBox({r.c.x, y + 0.08f, r.c.y}, {r.hu, 0.1f, r.hv}, yaw, roofColor, MatRoofFlat);
  if (!parapet || lod >= 2) return;
  const float h = 0.55f, t = 0.18f;
  const Vec2 u = r.u, v = r.v();
  for (int side : {1, -1}) {
    const Vec2 cu = r.c + u * ((r.hu - t * 0.5f) * float(side));
    m.addBox({cu.x, y + h * 0.5f, cu.y}, {t * 0.5f, h * 0.5f, r.hv}, yaw, s.wallColor, s.wall);
    const Vec2 cv = r.c + v * ((r.hv - t * 0.5f) * float(side));
    m.addBox({cv.x, y + h * 0.5f, cv.y}, {r.hu, h * 0.5f, t * 0.5f}, yaw, s.wallColor, s.wall);
  }
  if (lod == 0) m.addBox({r.c.x, y + h + 0.03f, r.c.y}, {r.hu + 0.05f, 0.04f, r.hv + 0.05f}, yaw, s.trimColor, MatStone);
}

void shedRoof(Mesh& m, const MRect& r, float eave, float ridge, RoofType type, uint32_t roofColor, const Style& s) {
  // High side toward +/- the named axis.
  const bool alongSecond = type == RoofType::ShedPlusSecond || type == RoofType::ShedMinusSecond;
  const float sign = type == RoofType::ShedPlusSecond || type == RoofType::ShedPlusFirst ? 1.0f : -1.0f;
  const Vec2 slopeAxis = alongSecond ? r.v() * sign : r.u * sign;   // toward the high side
  const Vec2 runAxis = alongSecond ? r.u : r.v();
  const float hs = alongSecond ? r.hv : r.hu, hr = alongSecond ? r.hu : r.hv;
  const float over = 0.3f;
  auto P = [&](float a, float b, float y) { const Vec2 q = r.c + slopeAxis * a + runAxis * b; return Vec3{q.x, y, q.y}; };
  const float rise = ridge - eave, k = rise / std::max(0.1f, 2 * hs);
  const Vec3 lo0 = P(-hs - over, -hr - over, eave - over * k), lo1 = P(-hs - over, hr + over, eave - over * k);
  const Vec3 hi0 = P(hs + over, -hr - over, ridge + over * k), hi1 = P(hs + over, hr + over, ridge + over * k);
  const Vec3 n = normalize(cross(hi0 - lo0, lo1 - lo0));
  m.addQuadFacing(lo0, lo1, hi1, hi0, n.y >= 0 ? n : -n, roofColor, MatShingle, {0, 0}, {2 * hr, 0}, {2 * hr, 2 * hs}, {0, 2 * hs});
  // High wall and the two side gables up to the slope.
  const Vec3 w0 = P(hs, -hr, eave), w1 = P(hs, hr, eave), t0 = P(hs, -hr, ridge), t1 = P(hs, hr, ridge);
  m.addQuadFacing(w0, w1, t1, t0, Vec3{slopeAxis.x, 0, slopeAxis.y}, s.wallColor, s.wall, {0, eave}, {2 * hr, eave}, {2 * hr, ridge}, {0, ridge});
  for (int side : {1, -1}) {
    const Vec3 a = P(-hs, hr * float(side), eave), b = P(hs, hr * float(side), eave), c = P(hs, hr * float(side), ridge);
    m.addTriFacing(a, b, c, Vec3{runAxis.x * float(side), 0, runAxis.y * float(side)}, s.wallColor, s.wall, {0, eave}, {2 * hs, eave}, {2 * hs, ridge});
  }
}

}

void buildMontelloBuilding(const MBuilding& b, int lod, Mesh& out) {
  const Style s = styleOf(b);
  const bool canopy = b.kind == BuildingKind::Canopy;
  const Vec3 roofLinear = b.roof;
  // The photo reads lighter through haze: darken a little.
  const uint32_t roofColor = packColor({roofLinear.x * 0.8f, roofLinear.y * 0.8f, roofLinear.z * 0.8f});
  const float bottom = b.low - 0.3f;
  const size_t n = b.ring.size();

  if (canopy) {
    // Posts at the footprint's corners and a slab at the eave.
    const float top = b.floor + b.eave;
    for (size_t i = 0; i < n && i < 12; ++i) out.addBox({b.ring[i].x, (bottom + top) * 0.5f, b.ring[i].y}, {0.18f, (top - bottom) * 0.5f, 0.18f}, 0, packColor({0.85f, 0.85f, 0.85f}), MatMetal);
    for (const MRect& r : b.rects) {
      const float yaw = std::atan2(-r.u.y, r.u.x);
      out.addBox({r.c.x, top + 0.35f, r.c.y}, {r.hu, 0.35f, r.hv}, yaw, packColor({0.94f, 0.94f, 0.94f}), MatStucco);
      if (lod == 0) out.addBox({r.c.x, top - 0.01f, r.c.y}, {r.hu * 0.8f, 0.02f, r.hv * 0.8f}, yaw, packColor({1, 1, 1}), MatLampGlow);
    }
    return;
  }

  // Walls, one face per footprint edge.
  // The longest wall facing away from the footprint's centre gets the front door / shop front / garage door.
  size_t mainEdge = 0;
  float longest = 0;
  for (size_t i = 0; i < n; ++i) {
    const float len = length(b.ring[(i + 1) % n] - b.ring[i]);
    if (len > longest) { longest = len; mainEdge = i; }
  }
  for (size_t i = 0; i < n; ++i) {
    Vec2 a = b.ring[i], c = b.ring[(i + 1) % n];
    const float len = length(c - a);
    if (len < 0.05f) continue;
    const Vec2 d = (c - a) * (1.0f / len);
    Vec2 nrm{d.y, -d.x};
    const Vec2 mid = (a + c) * 0.5f;
    if (insideRing(b.ring, mid + nrm * 0.25f)) nrm = -nrm;
    const MRect& behind = rectBehind(b, mid - nrm * 0.5f);
    const float top = b.floor + std::max(0.8f, behind.eave);
    // Face frame: `a` runs left to right seen from outside.
    const Vec3 n3{nrm.x, 0, nrm.y};
    const Vec3 right = cross(-n3, kUp);
    if (dot(Vec3{c.x - a.x, 0, c.y - a.y}, right) < 0) std::swap(a, c);
    Face f;
    f.o = {a.x, bottom, a.y};
    f.a = normalize(Vec3{c.x - a.x, 0, c.y - a.y});
    f.n = n3;
    f.w = len;
    f.h = top - bottom;
    if (f.h <= 0.2f) continue;
    const float floorY = b.floor - bottom;
    if (lod >= 2) {
      wallPanel(out, f, 0, 0, f.w, f.h, s.wall, s.wallColor);
      continue;
    }
    const std::vector<Opening> open = openingsFor(b, f, floorY, f.h, i == mainEdge, b.seed * 131u + uint32_t(i));
    if (lod == 1) {
      wallPanel(out, f, 0, 0, f.w, f.h, s.wall, s.wallColor);
      for (const Opening& o : open) {
        const Mat pane = o.kind == OpenKind::Door ? MatWood : o.kind == OpenKind::Garage ? MatTrim : MatGlass;
        wallPanel(out, f, o.x0, o.y0, o.x1, o.y1, pane, o.kind == OpenKind::Door || o.kind == OpenKind::Garage ? s.doorColor : paneColor(f, o), 0.015f);
      }
      continue;
    }
    // Foundation band below the floor, then the wall with its openings.
    if (floorY > 0.15f) faceBox(out, f, -0.02f, f.w + 0.02f, 0, floorY, 0, 0.04f, MatConcrete, packColor({0.62f, 0.6f, 0.57f}));
    wallWithOpenings(out, f, open, s.wall, s.wallColor);
    for (const Opening& o : open) detailOpening(out, f, o, s, 0);
    // Corner boards on sided houses.
    if (s.wall == MatSiding) faceBox(out, f, 0, 0.12f, floorY, f.h, 0, 0.03f, MatTrim, s.trimColor);
  }

  // Roofs.
  const bool parapet = b.kind == BuildingKind::Store || b.kind == BuildingKind::Civic || b.kind == BuildingKind::Industrial;
  const Mat pitchedMat = b.kind == BuildingKind::Industrial ? MatMetal : MatShingle;
  for (const MRect& r : b.rects) {
    const float eave = b.floor + std::max(0.8f, r.eave), ridge = b.floor + std::max(r.ridge, r.eave);
    if (r.type == RoofType::Flat || ridge - eave < 0.25f) {
      flatRoof(out, r, eave, parapet, roofColor, s, lod);
      continue;
    }
    if (r.type >= RoofType::ShedPlusSecond) {
      shedRoof(out, r, eave, ridge, r.type, roofColor, s);
      continue;
    }
    const bool hip = r.type == RoofType::Hip;
    // Local frame: x along the first axis, z along the second.
    const bool ridgeAlongFirst = r.type == RoofType::GableFirst || (hip && r.hu >= r.hv);
    const float span = ridgeAlongFirst ? r.hv : r.hu;
    const float pitch = std::atan2(ridge - eave, std::max(0.3f, span)) * 180.0f / kPi;
    const size_t first = out.vertices.size();
    pitchedRoof(out, -r.hu, r.hu, -r.hv, r.hv, eave, pitch, hip, !ridgeAlongFirst, pitchedMat, roofColor, s.trimColor, s.wall, s.wallColor, lod);
    const float yaw = std::atan2(-r.u.y, r.u.x);
    out.transform(first, Mat4::translation({r.c.x, 0, r.c.y}) * Mat4::rotationY(yaw));
    // A brick chimney on some houses.
    if (lod == 0 && b.kind == BuildingKind::House && &r == &b.rects[0] && rnd(b.seed, 9) < 0.45f) {
      const Vec2 at = r.c + r.u * (r.hu * 0.55f * (rnd(b.seed, 10) < 0.5f ? 1.0f : -1.0f));
      out.addBox({at.x, ridge + 0.1f - 0.6f, at.y}, {0.32f, (ridge - eave) * 0.5f + 0.9f, 0.32f}, yaw, packColor({0.55f, 0.3f, 0.24f}), MatBrick);
    }
  }
}

}
