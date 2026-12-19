#pragma once

#include <vector>

#include "world/MeshBuilder.h"
#include "world/Roads.h"
#include "world/WorldPack.h"

namespace fp {

/**
 * Continuous heightfield terrain. Inside the built-up town the ground is exactly flat (height 0, the plane the gameplay
 * physics uses); from 30 m past the last lot, street or building it eases into rolling hills, and toward the horizon
 * into ridges. Meshes are regular grids per chunk with skirts, so neighbouring chunks at different levels of detail
 * never show cracks. The splat map (one RGBA8 texel per 4 m over the inner 2 km) blends mown lawn (R), dirt (G),
 * paving (B) and forest floor (A); rock comes from the slope in the shader, triplanar-mapped.
 */
class Terrain {
 public:
  static constexpr float kInnerHalf = 1024;  // the splat map and fine chunks cover [-1024, 1024]²
  static constexpr int kSplatSize = 512;

  void build(const WorldPack& pack, const RoadNetwork& roads);

  float height(float x, float z) const;
  Vec3 normal(float x, float z) const;
  /** Metres from the nearest built thing (street, lot, building); 0 inside. */
  float builtDistance(float x, float z) const;

  /** Grid mesh over [x0, x0+size]² with `spacing` metres between vertices, plus skirts. */
  void chunkMesh(float x0, float z0, float size, float spacing, Mesh& out) const;
  bool flatOver(float x0, float z0, float size) const;

  const std::vector<uint8_t>& splat() const { return splat_; }

 private:
  static constexpr float kCell = 8;
  static constexpr int kGrid = 256;  // 2048 m / 8 m
  std::vector<float> distance_;
  std::vector<uint8_t> splat_;
};

}
