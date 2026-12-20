#include "world/Props.h"

#include "core/Noise.h"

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

}
