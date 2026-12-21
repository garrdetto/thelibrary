#pragma once
// Montello streamed for the renderer. The playable area is covered by 512 m tiles at the coarse level (16 m ground,
// highways and streets, every building as walls and roof, the taller trees) and each tile by sixteen 128 m chunks at
// two finer levels (8 m and 4 m ground, every road, buildings with windows and doors, every tree). The coarse pass
// over the whole map is built first, then fine chunks near the camera, nearest first, a few milliseconds a frame; a
// tile is swapped for its chunks only once all sixteen are ready, so nothing pops in half built.
#include <memory>

#include "montello/Ground.h"
#include "montello/MontelloMap.h"
#include "world/StreamWorld.h"

namespace fp {

class MontelloWorld : public StreamWorld {
 public:
  static constexpr float kTile = 512;
  static constexpr float kChunk = 128;
  static constexpr int kPerTile = int(kTile / kChunk);

  /** Takes the map over (it stays alive as long as the world). */
  bool load(std::unique_ptr<MontelloMap> map, std::string& error);

  bool loaded() const override { return loaded_; }
  void update(Vec3 camera, double budgetMs, std::vector<ChunkMesh>& ready, std::vector<std::pair<int, int>>& released) override;
  int drawLod(const Chunk& c, Vec3 camera) const override;
  const std::vector<Chunk>& chunks() const override { return chunks_; }
  const StreamStats& stats() const override { return stats_; }
  bool coarseReady() const override { return coarseReady_; }

  const MontelloMap& map() const { return *map_; }
  const MontelloGround& ground() const { return ground_; }
  int tileCount() const { return int(tiles_.size()); }
  /** Builds one chunk level synchronously (tests and tools). */
  Mesh buildChunk(int chunk, int lod);
  /** Where a fine chunk's tile is, and whether the tile is drawn as its chunks. */
  int tileOf(int chunk) const { return parent_[size_t(chunk)]; }

 private:
  struct Tile { int chunk; int children[kPerTile * kPerTile]; bool split = false; };
  float distance(const Chunk& c, Vec3 p) const;
  int wantedFine(const Chunk& c, Vec3 p) const;
  void scatter(Chunk& c);
  int fineAt(float x, float z) const;
  int tileAt(float x, float z) const;

  std::unique_ptr<MontelloMap> map_;
  MontelloGround ground_;
  bool loaded_ = false;
  bool coarseReady_ = false;
  std::vector<Chunk> chunks_;
  std::vector<Tile> tiles_;
  std::vector<int> parent_;  // chunk -> tile index (-1 for tiles)
  int tilesX_ = 0, tilesZ_ = 0;
  float ox_ = 0, oz_ = 0;
  /** A stretch of a road inside one chunk or tile: its points, with one more on each side for continuity. */
  struct RoadPiece { int road; uint32_t first, last; };
  std::vector<std::vector<RoadPiece>> roadsByChunk_;
  std::vector<std::vector<int>> buildingsByChunk_, treesByChunk_;
  StreamStats stats_;
};

}
