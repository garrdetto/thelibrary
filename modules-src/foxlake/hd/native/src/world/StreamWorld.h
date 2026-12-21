#pragma once
// What the renderer draws: a world split into chunks, each with meshes at up to three levels of detail and its
// instanced props, generated a few milliseconds at a time by the world itself (see montello/MontelloWorld.h).
#include <array>
#include <utility>
#include <vector>

#include "world/Props.h"

namespace fp {

constexpr int kLods = 3;

struct Chunk {
  int id = 0;
  bool far = false;  // a coarse tile, drawn until its fine chunks are ready
  float x0 = 0, z0 = 0, size = 0;
  Aabb bounds;
  std::array<bool, kLods> ready{};
  std::array<std::vector<Instance>, PropCount> props;
  bool propsDone = false;
  uint32_t propsVersion = 0;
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

class StreamWorld {
 public:
  virtual ~StreamWorld() = default;
  virtual bool loaded() const = 0;
  /** Generates meshes for up to `budgetMs`; fills `ready` with new meshes and `released` with (chunk, lod) to free. */
  virtual void update(Vec3 camera, double budgetMs, std::vector<ChunkMesh>& ready, std::vector<std::pair<int, int>>& released) = 0;
  /** The level of detail to draw a chunk at, or -1 to skip it (not ready, or covered by another chunk). */
  virtual int drawLod(const Chunk& c, Vec3 camera) const = 0;
  virtual const std::vector<Chunk>& chunks() const = 0;
  virtual const StreamStats& stats() const = 0;
  /** True once the coarse pass over the whole world is drawn. */
  virtual bool coarseReady() const = 0;
};

}
