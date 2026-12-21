#pragma once
// Montello's ground and water as meshes. The terrain is the lidar grid itself (4 m), sunk a little under pavement so
// road ribbons never show it through; its vertex colours carry the splat weights the terrain shader blends (R mown
// lawn, G dirt and bare ground, B paving, A forest floor) from the real ground cover and canopy. Water is a flat
// surface over every wet cell at its own level (Lake Montello, Buffalo Lake, the rivers below the dam).
#include <vector>

#include "montello/MontelloMap.h"
#include "world/MeshBuilder.h"

namespace fp {

class MontelloGround {
 public:
  void build(const MontelloMap& map);
  /** Grid mesh over [x0, x0+size]² with `step` grid cells between vertices (1 = 4 m), with skirts. */
  void terrainMesh(float x0, float z0, float size, int step, Mesh& out) const;
  /** Water surface over [x0, x0+size]², cells merged along rows where the level is flat. */
  void waterMesh(float x0, float z0, float size, int step, Mesh& out) const;
  /** Lowest and highest ground over a square (for chunk bounds). */
  void range(float x0, float z0, float size, float& lo, float& hi) const;
  bool paved(int i, int r) const { return i >= 0 && r >= 0 && i < map_->width && r < map_->height && paved_[size_t(r) * size_t(map_->width) + size_t(i)]; }

 private:
  const MontelloMap* map_ = nullptr;
  std::vector<uint8_t> paved_;  // grid nodes under a road ribbon
};

}
