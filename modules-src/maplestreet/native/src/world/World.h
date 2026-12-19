#pragma once

#include <array>
#include <string>
#include <vector>

#include "world/Props.h"
#include "world/Roads.h"
#include "world/Terrain.h"
#include "world/WorldPack.h"

namespace fp {

constexpr int kLods = 3;
constexpr float kChunkSize = 128;
constexpr int kChunksPerSide = int(2 * Terrain::kInnerHalf / kChunkSize);  // 16
constexpr float kFarTile = 512;
constexpr float kFarHalf = 3072;

struct Chunk {
  int id = 0;
  bool far = false;        // horizon terrain tile beyond the town's 2 km square
  float x0 = 0, z0 = 0, size = kChunkSize;
  Aabb bounds;
  std::array<bool, kLods> ready{};
  std::array<bool, kLods> wanted{};
  std::array<std::vector<Instance>, PropCount> props;
  bool propsDone = false;
  uint32_t propsVersion = 0;  // bumps whenever the chunk's instances change
};

/** A level of detail of one chunk that has just been generated, for the renderer to upload. */
struct ChunkMesh {
  int chunk;
  int lod;
  Mesh mesh;
};

struct StreamStats {
  int jobsDone = 0;
  int pending = 0;
  int chunksReady[kLods]{};
  double lastStepMs = 0;
};

/**
 * The world's CPU side: layout, street network, terrain and props, partitioned into 128 m chunks (plus 512 m horizon
 * tiles). Chunk meshes at three levels of detail are generated on demand, nearest first, within a time budget per
 * frame, so the first view is ready after the coarse pass and detail streams in around the camera without stalling
 * a frame. Far levels stay resident; the finest level is released again behind the camera.
 */
class World {
 public:
  bool load(const float* pack, size_t count, std::string& error);
  bool loaded() const { return loaded_; }

  /** Generates meshes for up to `budgetMs`; fills `ready` with new meshes and `released` with (chunk, lod) to free. */
  void update(Vec3 camera, double budgetMs, std::vector<ChunkMesh>& ready, std::vector<std::pair<int, int>>& released);

  /** Which level of detail a chunk should draw at this distance (a coarser level stands in until it is ready). */
  int lodFor(const Chunk& c, Vec3 camera) const;
  int drawLod(const Chunk& c, Vec3 camera) const;

  const std::vector<Chunk>& chunks() const { return chunks_; }
  const WorldPack& pack() const { return pack_; }
  const Terrain& terrain() const { return terrain_; }
  const RoadNetwork& roads() const { return roads_; }
  const StreamStats& stats() const { return stats_; }
  /** True once every chunk has its props and the street lamps are placed. */
  bool propsReady() const { return propsReady_; }

  /** Builds one chunk level synchronously (tests and tools). */
  Mesh buildChunk(int chunk, int lod);

 private:
  struct Job { int kind; int a; int b; float priority; };
  bool runRoadPart(int lod, int part);
  void distributeRoads(int lod);
  void scatterChunk(Chunk& c);
  void placeStreetProps();
  int chunkAt(float x, float z) const;

  bool loaded_ = false;
  WorldPack pack_;
  RoadNetwork roads_;
  Terrain terrain_;
  bool propsReady_ = false;
  bool streetProps_ = false;
  std::vector<SignSpot> lamps_;
  std::vector<Chunk> chunks_;
  static constexpr int kRoadParts = 8;
  std::array<Mesh, kLods> roadParts_[kRoadParts];
  std::array<int, kLods> roadPartsDone_{};
  std::array<std::vector<Mesh>, kLods> roadByChunk_;
  std::array<bool, kLods> roadsReady_{};
  std::vector<std::vector<int>> buildingsByChunk_;
  std::vector<std::vector<int>> lotsByChunk_;
  int gasChunk_ = -1;
  StreamStats stats_;
};

}
