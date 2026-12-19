#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "core/Math.h"

namespace fp {

/**
 * The town layout as the page sends it: every number comes from shared/WorldLayout.ts (and DowntownGrid.ts) through
 * hd/WorldPack.ts, so the HD renderer and the gameplay rules use the same coordinates. Metres, Y up, the same frame as
 * the three.js page. The pack is a flat little-endian float32 array (counts are stored as floats), version kPackVersion.
 */
constexpr uint32_t kPackMagic = 0x31575046;  // "FPW1"
constexpr uint32_t kPackVersion = 1;

struct RectXZ {
  float cx = 0, cz = 0, sx = 0, sz = 0;
  float x0() const { return cx - sx * 0.5f; }
  float x1() const { return cx + sx * 0.5f; }
  float z0() const { return cz - sz * 0.5f; }
  float z1() const { return cz + sz * 0.5f; }
  bool contains(float x, float z, float pad = 0) const { return std::fabs(x - cx) <= sx * 0.5f + pad && std::fabs(z - cz) <= sz * 0.5f + pad; }
};

struct PackRoad {
  RectXZ rect;
  bool major = false;
};

struct PackCurve {
  float width = 10;
  std::vector<Vec2> points;  // (x, z), dense polyline from the layout
};

enum class BuildingKind : uint8_t {
  Gas, Dealer, Diner, Cafe, Grocery, Hardware, Bank, Clothing, Bar,
  Office, Apartments, Fire, Police, Retail, Hotel, Cinema, Townhall, Library, Count
};

struct PackBuilding {
  float x = 0, z = 0, w = 0, d = 0, h = 0;
  float facing = 1;  // +1: storefront faces +z, -1: faces -z
  Vec3 color{0.8f, 0.8f, 0.8f};
  BuildingKind kind = BuildingKind::Retail;
  bool lite = false;
  uint32_t seed = 0;
};

struct PackLot {
  float x = 0, z = 0, w = 0, d = 0;  // min corner + size
  float front = 1;                   // +1: the street is on the +z edge, -1: on the -z edge
  uint32_t seed = 0;
  int bend = 0;                      // 0: straight street, 1: Willow Bend, 2: Lakeview Dr
  float setback = 0;
};

struct GasStation {
  RectXZ canopy, store;
  std::vector<Vec2> pumps;
};

struct WorldPack {
  float worldHalf = 640;
  Vec2 townHalf{95, 313};
  float roadWidth = 10;
  std::vector<PackRoad> roads;
  std::vector<PackCurve> curves;
  std::vector<RectXZ> sidewalks;
  std::vector<RectXZ> curbCuts;
  std::vector<RectXZ> driveways;
  std::vector<PackBuilding> buildings;
  std::vector<PackLot> lots;
  GasStation gas;
  RectXZ downtown, gridArea, civicBlock, townSquare;
  Vec2 spawn;
};

/** Reads a pack; returns false and sets error when it is malformed, truncated or of another version. */
bool parseWorldPack(const float* data, size_t count, WorldPack& out, std::string& error);

}
