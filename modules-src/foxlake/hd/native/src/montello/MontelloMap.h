#pragma once
// Montello as Life Sim plays it, packed by the page (foxlake/hd/MontelloPack.ts): the lidar ground, water and cover
// grids cropped to the playable area, every road with the height it is driven at, every building footprint with its
// measured roofs, and every tree. Town frame: x east, z south (the map's -z), y up, Lake Montello's surface at y = 0.
#include <cstdint>
#include <string>
#include <vector>

#include "core/Math.h"

namespace fp {

constexpr uint32_t kMontelloMagic = 0x314d4c46;  // 'FLM1'
constexpr uint32_t kMontelloVersion = 1;
constexpr uint32_t kMontelloHeaderWords = 32;

/** 0 highway (lined), 1 street, 2 lane (driveways, aisles), 3 gravel, 4 walk, 5 trail. */
enum class RoadKind : int { Highway = 0, Street = 1, Lane = 2, Gravel = 3, Walk = 4, Trail = 5 };
enum class BuildingKind : int { House = 0, Garage, Shed, Store, Industrial, Civic, Church, Canopy, Count };
/** Roof types as Tello's bake measures them: a gable's ridge runs along the rectangle's first or second axis. */
enum class RoofType : int { Flat = 0, GableFirst = 1, GableSecond = 2, Hip = 3, ShedPlusSecond = 4, ShedMinusSecond = 5, ShedPlusFirst = 6, ShedMinusFirst = 7 };
/** 0 meadow, 1 lawn, 2 woods, 3 marsh, 4 bare, 5 lot, 6 field, 7 water. */
enum Cover : uint8_t { CoverMeadow = 0, CoverLawn, CoverWoods, CoverMarsh, CoverBare, CoverLot, CoverField, CoverWater };

struct MRoad {
  RoadKind kind;
  float width;
  std::vector<Vec3> points;
};

/** A roof rectangle: centre, first axis `u` (unit), half sizes along `u` and `v` (v = (u.z, -u.x)), heights above the floor. */
struct MRect {
  Vec2 c, u;
  float hu, hv;
  RoofType type;
  float eave, ridge;
  Vec2 v() const { return {u.y, -u.x}; }
};

struct MBuilding {
  BuildingKind kind;
  float floor, low, eave;
  uint32_t seed;
  Vec3 roof;  // the aerial photo's roof colour (sRGB)
  std::vector<Vec2> ring;
  std::vector<MRect> rects;
  Vec2 centre;
  float top() const;
};

struct MTree {
  float x, z, height;
  int kind;  // 0 pine, 1 hardwood, 2 birch
};

/** Raw sections as the page hands them over (pointers into memory the map may adopt). */
struct MontelloSections {
  const uint32_t* header = nullptr;
  const int16_t* ground = nullptr;
  const int16_t* water = nullptr;
  const uint8_t* surface = nullptr;
  const float* roads = nullptr;
  const float* buildings = nullptr;
  const float* trees = nullptr;
};

class MontelloMap {
 public:
  MontelloMap() = default;
  MontelloMap(const MontelloMap&) = delete;
  MontelloMap& operator=(const MontelloMap&) = delete;
  ~MontelloMap();

  /** Reads the sections; with `adopt` the grids' memory (malloc'd by the page) is kept and freed by the map. */
  bool load(const MontelloSections& s, bool adopt, std::string& error);

  int width = 0, height = 0;
  float x0 = 0, z0 = 0, cell = 4;
  std::vector<MRoad> roads;
  std::vector<MBuilding> buildings;
  std::vector<MTree> trees;
  Vec3 spawn{0, 0, 0};
  float spawnYaw = 0;

  float x1() const { return x0 + cell * float(width - 1); }
  float z1() const { return z0 + cell * float(height - 1); }
  bool inside(float x, float z) const { return x >= x0 && z >= z0 && x <= x1() && z <= z1(); }
  /** Node values (clamped to the grid). */
  float groundNode(int i, int r) const;
  float waterNode(int i, int r) const;  // 0 = no water
  uint8_t coverNode(int i, int r) const;
  float canopyNode(int i, int r) const;  // 0..1
  /** Bilinear ground height (the bed under water). */
  float groundAt(float x, float z) const;
  /** Water surface over (x, z), or a very low value where it is dry. */
  float waterAt(float x, float z) const;

 private:
  int clampI(int i) const { return i < 0 ? 0 : i >= width ? width - 1 : i; }
  int clampR(int r) const { return r < 0 ? 0 : r >= height ? height - 1 : r; }
  const int16_t* ground_ = nullptr;
  const int16_t* water_ = nullptr;
  const uint8_t* surface_ = nullptr;
  bool owned_ = false;
};

/** Reads a pack file ('FLMC', see serializePack in MontelloPack.ts) into sections pointing into `bytes`. */
bool readMontelloFile(const std::vector<uint8_t>& bytes, MontelloSections& out, std::string& error);

}
