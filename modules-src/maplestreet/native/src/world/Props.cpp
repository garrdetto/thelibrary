#include "world/Props.h"

#include "core/Noise.h"
#include "world/Buildings.h"

namespace fp {

float propLodDistance(PropKind kind, int lod) {
  switch (kind) {
    case PropOak: case PropMaple: case PropConifer: return lod == 0 ? 110.0f : lod == 1 ? 380.0f : 1400.0f;
    case PropStreetLamp: return lod == 0 ? 90.0f : lod == 1 ? 260.0f : 520.0f;
    case PropFence: return lod == 0 ? 70.0f : lod == 1 ? 180.0f : 260.0f;
    case PropCarSedan: case PropCarCoupe: case PropCarTruck: return lod == 0 ? 400.0f : 0.0f;
    case PropShrub: return lod == 0 ? 160.0f : 0.0f;
    default: return lod == 0 ? 60.0f : lod == 1 ? 140.0f : 220.0f;
  }
}

void buildPropMesh(PropKind kind, int lod, Mesh& m) {
  const uint32_t white = packColor({1, 1, 1});
  switch (kind) {
    case PropOak: case PropMaple: {
      const bool maple = kind == PropMaple;
      const int sides = lod == 0 ? 9 : lod == 1 ? 6 : 4;
      m.addCylinder({0, 0, 0}, 0.32f, 0.2f, maple ? 3.6f : 3.0f, sides, packColor({0.42f, 0.36f, 0.3f}), MatBark, false);
      if (lod == 0) {
        // Main limbs.
        for (int i = 0; i < 3; ++i) {
          const size_t first = m.vertices.size();
          m.addCylinder({0, 0, 0}, 0.14f, 0.07f, 2.4f, 6, packColor({0.42f, 0.36f, 0.3f}), MatBark, false);
          m.transform(first, Mat4::translation({0, 2.6f, 0}) * Mat4::rotationY(i * 2.1f) * [] { Mat4 r; const float a = 0.6f; r.m[1][1] = std::cos(a); r.m[1][2] = std::sin(a); r.m[2][1] = -std::sin(a); r.m[2][2] = std::cos(a); return r; }());
        }
      }
      const uint32_t leaf = maple ? packColor({0.85f, 0.95f, 0.75f}) : packColor({0.78f, 0.9f, 0.7f});
      const int level = lod == 0 ? 2 : lod == 1 ? 1 : 0;
      if (lod == 2) {
        m.addBlob({0, 5.6f, 0}, {3.6f, 3.0f, 3.6f}, level, 0.12f, 7, leaf, MatLeaves);
      } else {
        const Vec3 lumps[5] = {{0, 6.0f, 0}, {1.6f, 5.2f, 0.6f}, {-1.4f, 5.0f, 0.9f}, {0.4f, 4.9f, -1.6f}, {-0.6f, 6.8f, -0.4f}};
        const int count = lod == 0 ? 5 : 3;
        for (int i = 0; i < count; ++i)
          m.addBlob(lumps[i], Vec3{2.5f, 2.1f, 2.5f} * (i == 0 ? 1.15f : 0.9f), level, 0.18f, uint32_t(11 + i * 5), leaf, MatLeaves);
      }
      break;
    }
    case PropConifer: {
      const int sides = lod == 0 ? 10 : lod == 1 ? 7 : 5;
      m.addCylinder({0, 0, 0}, 0.26f, 0.12f, 2.2f, std::max(4, sides - 3), packColor({0.36f, 0.3f, 0.25f}), MatBark, false);
      const int tiers = lod == 0 ? 4 : lod == 1 ? 3 : 2;
      for (int i = 0; i < tiers; ++i) {
        const float t = float(i) / tiers;
        m.addCone({0, 1.6f + t * 6.5f, 0}, 2.9f * (1.0f - t * 0.72f), 3.6f - t * 0.8f, sides, packColor({0.85f, 0.95f, 0.85f}), MatConifer);
      }
      break;
    }
    case PropStreetLamp: {
      const int sides = lod == 0 ? 10 : 6;
      const uint32_t pole = packColor({0.22f, 0.24f, 0.25f});
      m.addCylinder({0, 0, 0}, 0.16f, 0.16f, 0.5f, sides, pole, MatMetal);
      m.addCylinder({0, 0.5f, 0}, 0.09f, 0.06f, 5.5f, sides, pole, MatMetal);
      if (lod <= 1) {
        // Arm reaching over the street (+z), luminaire head with a glowing lens.
        m.addBox({0, 5.9f, 0.9f}, {0.05f, 0.05f, 0.95f}, 0, pole, MatMetal);
        m.addBox({0, 5.88f, 1.95f}, {0.22f, 0.1f, 0.42f}, 0, pole, MatMetal);
        m.addBox({0, 5.76f, 1.95f}, {0.17f, 0.02f, 0.34f}, 0, packColor({1.0f, 0.92f, 0.78f}), MatLampGlow);
      }
      break;
    }
    case PropStopSign: {
      m.addCylinder({0, 0, 0}, 0.04f, 0.04f, 2.4f, 6, packColor({0.6f, 0.62f, 0.62f}), MatMetal);
      const int sides = 8;
      const uint32_t first = uint32_t(m.vertices.size());
      const uint32_t red = packColor({0.75f, 0.06f, 0.05f});
      const uint32_t centre = m.vertex({0, 2.45f, 0.05f}, {0, 0, 1}, {0.5f, 0.5f}, red, MatSignRed);
      for (int i = 0; i < sides; ++i) {
        const float a = 2 * kPi * (i + 0.5f) / sides;
        m.vertex({std::cos(a) * 0.38f, 2.45f + std::sin(a) * 0.38f, 0.05f}, {0, 0, 1}, {0.5f + std::cos(a) * 0.5f, 0.5f + std::sin(a) * 0.5f}, red, MatSignRed);
      }
      for (int i = 0; i < sides; ++i) m.tri(centre, first + 1 + uint32_t(i), first + 1 + uint32_t((i + 1) % sides));
      m.addBox({0, 2.45f, 0.02f}, {0.27f, 0.27f, 0.02f}, kPi / 8, packColor({0.6f, 0.6f, 0.6f}), MatMetal);
      if (lod == 0) m.addBox({0, 2.45f, 0.058f}, {0.22f, 0.05f, 0.004f}, 0, packColor({1, 1, 1}), MatSignWhite);
      break;
    }
    case PropHydrant: {
      const uint32_t red = packColor({0.72f, 0.12f, 0.08f});
      m.addCylinder({0, 0, 0}, 0.16f, 0.14f, 0.62f, 10, red, MatPlastic);
      m.addBlob({0, 0.66f, 0}, {0.15f, 0.1f, 0.15f}, 1, 0.0f, 3, red, MatPlastic);
      m.addBox({0, 0.42f, 0}, {0.26f, 0.06f, 0.06f}, 0, red, MatPlastic);
      break;
    }
    case PropMailbox: {
      m.addBox({0, 0.55f, 0}, {0.05f, 0.55f, 0.05f}, 0, packColor({0.35f, 0.27f, 0.2f}), MatWood);
      m.addBox({0, 1.18f, 0}, {0.13f, 0.12f, 0.24f}, 0, packColor({0.15f, 0.16f, 0.17f}), MatMetal);
      break;
    }
    case PropFence: {
      // One 2.4 m picket bay along +x.
      const uint32_t paint = packColor({0.94f, 0.94f, 0.91f});
      m.addBox({0, 0.5f, 0}, {0.05f, 0.5f, 0.05f}, 0, paint, MatTrim);
      m.addBox({1.2f, 0.35f, 0}, {1.2f, 0.035f, 0.02f}, 0, paint, MatTrim);
      m.addBox({1.2f, 0.75f, 0}, {1.2f, 0.035f, 0.02f}, 0, paint, MatTrim);
      if (lod == 0)
        for (int i = 0; i < 16; ++i) m.addBox({0.075f + i * 0.15f, 0.47f, 0.035f}, {0.035f, 0.47f, 0.012f}, 0, paint, MatTrim);
      else
        m.addBox({1.2f, 0.47f, 0.035f}, {1.2f, 0.47f, 0.012f}, 0, paint, MatTrim);
      break;
    }
    case PropBench: {
      const uint32_t wood = packColor({0.55f, 0.4f, 0.28f}), iron = packColor({0.15f, 0.15f, 0.16f});
      for (float x : {-0.8f, 0.8f}) m.addBox({x, 0.4f, 0}, {0.04f, 0.4f, 0.25f}, 0, iron, MatMetal);
      for (int i = 0; i < 3; ++i) m.addBox({0, 0.46f, -0.18f + i * 0.13f}, {0.95f, 0.025f, 0.05f}, 0, wood, MatWood);
      m.addBox({0, 0.72f, -0.27f}, {0.95f, 0.12f, 0.025f}, 0, wood, MatWood);
      break;
    }
    default: break;
  }
  (void)white;
}

namespace {

void add(PropSet& set, PropKind kind, Vec2 p, float y, float yaw, float scale, Vec3 tint, float sway = 0) {
  set.byKind[kind].push_back({p.x, y, p.y, yaw, scale, packColor(tint), sway, 0});
}

bool blocked(const WorldPack& pack, const RoadNetwork& roads, Vec2 p, float clearance) {
  if (roads.onAsphalt(p, clearance + 0.6f)) return true;
  for (const RectXZ& r : pack.sidewalks) if (r.contains(p.x, p.y, clearance)) return true;
  for (const RectXZ& r : pack.driveways) if (r.contains(p.x, p.y, clearance)) return true;
  for (const PackBuilding& b : pack.buildings) if (std::fabs(p.x - b.x) < b.w * 0.5f + clearance && std::fabs(p.y - b.z) < b.d * 0.5f + clearance) return true;
  return false;
}

}

void scatterStreetProps(const RoadNetwork& roads, const std::vector<SignSpot>& lamps, PropSet& out) {
  const Vec3 neutral{1, 1, 1};
  for (const SignSpot& s : lamps) add(out, PropStreetLamp, s.p, 0.15f, s.yaw, 1, neutral);
  for (size_t i = 0; i < lamps.size(); i += 3) {
    const SignSpot& s = lamps[i];
    const Vec2 along{std::cos(s.yaw), -std::sin(s.yaw)};
    add(out, PropHydrant, s.p + along * 3.0f, 0.15f, s.yaw, 1, neutral);
  }
  for (const SignSpot& s : roads.stopSigns) add(out, PropStopSign, s.p, 0.0f, s.yaw, 1, neutral);
}

void scatterLotProps(const WorldPack& pack, const RoadNetwork& roads, const PackLot& lot, PropSet& out) {
  const Vec3 neutral{1, 1, 1};
  {
    Rng rng(lot.seed * 977u + 13);
    const RectXZ house = houseFootprint(lot);
    auto toWorld = [&](float x, float v) { return Vec2{lot.x + x, lot.front > 0 ? lot.z + lot.d - v : lot.z + v}; };
    const float faceYaw = lot.front > 0 ? 0.0f : kPi;
    add(out, PropMailbox, toWorld(6.9f, 0.9f), 0, faceYaw, 1, neutral);
    const int yard = 1 + rng.below(3);
    for (int i = 0; i < yard; ++i) {
      for (int tries = 0; tries < 8; ++tries) {
        const Vec2 p = toWorld(rng.range(2.0f, lot.w - 2.0f), rng.uniform() < 0.4f ? rng.range(2.5f, 7.5f) : rng.range(lot.d * 0.6f, lot.d - 3.0f));
        if (house.contains(p.x, p.y, 3.0f) || blocked(pack, roads, p, 2.0f)) continue;
        add(out, rng.uniform() < 0.5f ? PropOak : PropMaple, p, 0, rng.range(0, 2 * kPi), rng.range(0.8f, 1.15f), {rng.range(0.85f, 1.05f), 1, rng.range(0.85f, 1.0f)}, rng.uniform());
        break;
      }
    }
    // Foundation planting along the front wall.
    const float frontZ = lot.front > 0 ? house.z1() : house.z0();
    for (int i = 0; i < 4; ++i) {
      const float x = house.x0() + 1 + (house.sx - 2) * (i + 0.5f) / 4;
      const Vec2 p{x, frontZ + (lot.front > 0 ? 0.9f : -0.9f)};
      if (!blocked(pack, roads, p, 0.3f)) add(out, PropShrub, p, 0, rng.range(0, 2 * kPi), rng.range(0.8f, 1.2f), neutral);
    }
    if (rng.uniform() < 0.6f) {
      for (const RectXZ& d : pack.driveways) {
        if (!(d.cx > lot.x && d.cx < lot.x + lot.w && d.cz > lot.z - 6 && d.cz < lot.z + lot.d + 6)) continue;
        const PropKind car = PropKind(PropCarSedan + rng.below(3));
        const Vec2 p = toWorld(4.0f, 6.5f + (lot.setback > 0 ? lot.setback : 0));
        static const Vec3 paints[] = {{0.6f, 0.07f, 0.06f}, {0.1f, 0.18f, 0.38f}, {0.82f, 0.82f, 0.8f}, {0.08f, 0.08f, 0.09f}, {0.35f, 0.38f, 0.4f}, {0.2f, 0.36f, 0.25f}};
        add(out, car, p, 0.05f, faceYaw + (rng.uniform() < 0.5f ? 0 : kPi), 1, paints[rng.below(6)]);
        break;
      }
    }
    // Picket fence down both sides behind the front yard and across the back.
    if (lot.seed % 3 != 0) {
      const float fStart = std::min(lot.d - 2.0f, (lot.setback > 0 ? lot.setback : 0) + 12.0f);
      for (int side = 0; side < 2; ++side) {
        const float x = side == 0 ? 0.15f : lot.w - 0.15f;
        for (float v = fStart; v + 2.4f <= lot.d - 0.2f; v += 2.4f) {
          const Vec2 a = toWorld(x, v), b = toWorld(x, v + 2.4f);
          const Vec2 d = b - a;
          add(out, PropFence, a, 0, std::atan2(-d.y, d.x), 1, neutral);
        }
      }
      for (float x = 0.15f; x + 2.4f <= lot.w - 0.1f; x += 2.4f) {
        const Vec2 a = toWorld(x, lot.d - 0.15f), b = toWorld(x + 2.4f, lot.d - 0.15f);
        const Vec2 d = b - a;
        add(out, PropFence, a, 0, std::atan2(-d.y, d.x), 1, neutral);
      }
    }
  }

}

void scatterSquareProps(const WorldPack& pack, PropSet& out) {
  const Vec3 neutral{1, 1, 1};
  {
    const RectXZ& sq = pack.townSquare;
    Rng rng(4242);
    for (int i = 0; i < 14; ++i) {
      const float a = 2 * kPi * i / 14;
      const Vec2 p{sq.cx + std::cos(a) * sq.sx * 0.36f, sq.cz + std::sin(a) * sq.sz * 0.36f};
      add(out, PropMaple, p, 0, rng.range(0, 6.28f), rng.range(0.9f, 1.1f), neutral, rng.uniform());
      const Vec2 bench{sq.cx + std::cos(a + 0.22f) * sq.sx * 0.28f, sq.cz + std::sin(a + 0.22f) * sq.sz * 0.28f};
      add(out, PropBench, bench, 0, std::atan2(sq.cx - bench.x, sq.cz - bench.y), 1, neutral);
    }
  }

}

void scatterWoods(const WorldPack& pack, const RoadNetwork& roads, const Terrain& terrain, float x0, float z0, float size, PropSet& out) {
  const float step = 8.5f;
  // The jitter grid is global (multiples of `step` from the inner square's corner) so chunks tile without seams.
  const float g0 = -Terrain::kInnerHalf;
  const int k0 = int(std::ceil((z0 - g0) / step)), k1 = int(std::ceil((z0 + size - g0) / step));
  const int i0 = int(std::ceil((x0 - g0) / step)), i1 = int(std::ceil((x0 + size - g0) / step));
  for (int k = k0; k < k1; ++k)
    for (int i = i0; i < i1; ++i) {
      const float x = g0 + i * step, z = g0 + k * step;
      const uint32_t h = hash32(uint32_t(int(x * 3.7f)) * 73856093u ^ uint32_t(int(z * 1.9f)) * 19349663u);
      const Vec2 p{x + (hashFloat(h) - 0.5f) * step * 0.9f, z + (hashFloat(h * 3 + 1) - 0.5f) * step * 0.9f};
      const float d = terrain.builtDistance(p.x, p.y);
      if (d < 14) continue;
      const float woods = fbm(p.x / 160.0f, p.y / 160.0f, 4, 0x46504844u + 11);
      const float density = smoothstep(-0.25f, 0.3f, woods) * smoothstep(14, 60, d);
      if (hashFloat(h * 7 + 5) > density * 0.9f + 0.04f) continue;
      if (blocked(pack, roads, p, 3.0f)) continue;
      const float y = terrain.height(p.x, p.y);
      if (terrain.normal(p.x, p.y).y < 0.82f) continue;
      const float conifer = smoothstep(-0.2f, 0.4f, fbm(p.x / 300.0f + 9, p.y / 300.0f, 3, 99));
      const PropKind kind = hashFloat(h * 11 + 3) < conifer ? PropConifer : (hashFloat(h * 13) < 0.5f ? PropOak : PropMaple);
      add(out, kind, p, y - 0.1f, hashFloat(h * 17) * 2 * kPi, 0.8f + hashFloat(h * 19) * 0.6f, {0.85f + hashFloat(h * 23) * 0.2f, 1, 0.85f + hashFloat(h * 29) * 0.15f}, hashFloat(h * 31));
    }
}

void scatterProps(const WorldPack& pack, const RoadNetwork& roads, const std::vector<SignSpot>& lamps, const Terrain& terrain, PropSet& out) {
  for (auto& list : out.byKind) list.clear();
  scatterStreetProps(roads, lamps, out);
  for (const PackLot& lot : pack.lots) scatterLotProps(pack, roads, lot, out);
  scatterSquareProps(pack, out);
  scatterWoods(pack, roads, terrain, -Terrain::kInnerHalf, -Terrain::kInnerHalf, 2 * Terrain::kInnerHalf, out);
}

}
