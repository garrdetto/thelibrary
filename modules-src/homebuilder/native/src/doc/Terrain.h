#pragma once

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

/** The graded height of the ground at a point; past the lot's edge it eases back to 0 over kTerrainMargin metres. */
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

/** Where the ground is dug out for the storey at ground level: inside its rooms and under their walls (255), else 0. */
struct DigMap {
  glm::vec2 min{0.0f};
  glm::vec2 size{1.0f};
  uint32_t width = 1;
  uint32_t height = 1;
  std::vector<uint8_t> texels{0};
};
constexpr float kDigTexel = 0.1f;
constexpr uint32_t kMaxDigTexels = 1024;
DigMap excavation(const Lot& lot, const std::vector<arch::Room>& rooms, float halfThickness);

std::string_view lawnPatternKey(LawnPattern pattern);
std::optional<LawnPattern> lawnPatternFromKey(std::string_view key);

}
