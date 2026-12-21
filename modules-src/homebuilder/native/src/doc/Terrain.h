#pragma once

#include <cmath>
#include <cstdint>
#include <optional>
#include <string_view>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Arch.h"
#include "doc/Document.h"
#include "render/MeshData.h"

namespace hb::doc {

/** The lot's grid: samples kTerrainCell or more apart from the lot's (-x, -z) corner, at most kMaxTerrainSamples a side. */
struct TerrainGrid {
  glm::vec2 origin{0.0f};
  float cell = kTerrainCell;
  uint32_t columns = 2;
  uint32_t rows = 2;
};

TerrainGrid terrainGrid(const Lot& lot);
/** Fits a lot's terrain to its grid (resampling a grid of another shape), rounds heights to mm, and clears an all-zero terrain. */
bool sanitizeTerrain(Lot& lot);
void sanitizeLawn(Lawn& lawn);

/**
 * The graded height of the ground at a point, on the mesh's own triangles; past the grid's edge (the lot's, rounded up to
 * whole cells) it eases back to 0 over kTerrainMargin metres.
 */
float groundHeight(const Lot& lot, glm::vec2 point);
/** The lowest and highest ground anywhere. */
glm::vec2 groundRange(const Lot& lot);

enum class GradeMode : uint32_t { Raise = 0, Lower = 1, Flatten = 2, Smooth = 3, Slope = 4, Level = 5 };
constexpr uint32_t kGradeModeCount = 6;

/**
 * One dab of a grading brush. Raise, lower, flatten, smooth and level work around `to`; flatten pulls toward
 * `fromHeight`, level sets everything inside the brush to it; slope makes an even grade from `from` (at
 * fromHeight) to `to` (at toHeight) along a path `radius` wide.
 */
struct GradeStroke {
  GradeMode mode = GradeMode::Raise;
  glm::vec2 from{0.0f};
  glm::vec2 to{0.0f};
  float fromHeight = 0.0f;
  float toHeight = 0.0f;
  float radius = 2.0f;
  float strength = 0.5f;
};

constexpr float kMinBrush = 0.25f;
constexpr float kMaxBrush = 20.0f;

/** Applies one dab to the lot's terrain; false when it changed nothing (or the stroke made no sense). */
bool grade(Lot& lot, const GradeStroke& stroke);

/** Where the ground mesh's vertices lie along x and z (the samples, the margin, then the horizon), sorted. */
struct GroundLines {
  std::vector<float> xs;
  std::vector<float> zs;
};
GroundLines groundLines(const Lot& lot);
/** Which of a cell's two triangles the mesh draws: true splits along the a–f diagonal (corner heights h00 to h11). */
inline bool splitsMainDiagonal(float h00, float h10, float h01, float h11) { return std::abs(h00 - h11) <= std::abs(h10 - h01); }

/** The ground as one mesh: the graded lot and its margin on a grid, then level ground out to the horizon. */
MeshData groundMesh(const Lot& lot);

/** Ground heights on an even grid over the lot and its margin, for the grass and ground shaders. */
struct HeightMap {
  glm::vec2 origin{0.0f};
  float cell = 1.0f;
  uint32_t columns = 1;
  uint32_t rows = 1;
  std::vector<float> heights{0.0f};
};
HeightMap groundHeightMap(const Lot& lot);

/** Where the ground is dug out: for the storey at ground level, inside its rooms and under their walls (kDigRoom), and inside pools
 * (kDigPool), else 0. */
struct DigMap {
  glm::vec2 min{0.0f};
  glm::vec2 size{1.0f};
  uint32_t width = 1;
  uint32_t height = 1;
  std::vector<uint8_t> texels{0};
};
constexpr float kDigTexel = 0.1f;
/** The ground is drawn this far below its graded height, so floors at 0 never fight it. */
constexpr float kGroundDrop = 0.005f;
/** The shader's test for ground that is not drawn: dug out, and at or above the floor (world height). */
constexpr uint8_t kDigRoom = 255;
constexpr uint8_t kDigPool = 128;
/** The shader's test for ground that is not drawn: inside a pool at any height, or under a room at or above its floor (world height). */
inline bool groundDiscarded(uint8_t dig, float worldY) { return dig >= 192 ? worldY > -0.02f : dig >= 64; }
constexpr uint32_t kMaxDigTexels = 1024;
/** A wall at ground level: its centreline and half its thickness. */
struct DigWall {
  glm::vec2 a{0.0f};
  glm::vec2 b{0.0f};
  float half = 0.0f;
  bool operator==(const DigWall& other) const { return a == other.a && b == other.b && half == other.half; }
};
/** Dug out: inside the ground-level rooms and under the footprint of the walls that bound them (empty when there are no rooms). */
DigMap excavation(const Lot& lot, const std::vector<arch::Room>& rooms, const std::vector<DigWall>& walls,
  const std::vector<std::vector<glm::vec2>>& pools = {});
/** Whether the ground is dug out at a point (the shader's test, on the same texels). */
bool dugOut(const DigMap& map, glm::vec2 point);
/** The dig map's value at a point (0 where nothing is dug). */
uint8_t digAt(const DigMap& map, glm::vec2 point);

std::string_view lawnPatternKey(LawnPattern pattern);
std::optional<LawnPattern> lawnPatternFromKey(std::string_view key);

}
