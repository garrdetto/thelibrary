#include "world/World.h"

#include <algorithm>
#include <chrono>
#include <functional>

#include "world/Buildings.h"

namespace fp {

namespace {

double nowMs() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

float distance2D(const Chunk& c, Vec3 p) {
  const float dx = std::max({c.x0 - p.x, 0.0f, p.x - (c.x0 + c.size)});
  const float dz = std::max({c.z0 - p.z, 0.0f, p.z - (c.z0 + c.size)});
  return std::sqrt(dx * dx + dz * dz);
}

/** Splits a mesh into per-chunk meshes by triangle centroid. */
void splitByChunk(const Mesh& mesh, const std::function<int(float, float)>& chunkOf, std::vector<Mesh>& out) {
  std::vector<int> remap;
  std::vector<int> owner(mesh.vertices.size(), -1);
  std::vector<uint32_t> local(mesh.vertices.size(), 0);
  for (size_t t = 0; t + 2 < mesh.indices.size(); t += 3) {
    const Vertex& a = mesh.vertices[mesh.indices[t]];
    const Vertex& b = mesh.vertices[mesh.indices[t + 1]];
    const Vertex& c = mesh.vertices[mesh.indices[t + 2]];
    const int chunk = chunkOf((a.px + b.px + c.px) / 3, (a.pz + b.pz + c.pz) / 3);
    if (chunk < 0) continue;
    Mesh& dst = out[size_t(chunk)];
    for (int k = 0; k < 3; ++k) {
      const uint32_t vi = mesh.indices[t + k];
      if (owner[vi] != chunk) {
        owner[vi] = chunk;
        local[vi] = uint32_t(dst.vertices.size());
        dst.vertices.push_back(mesh.vertices[vi]);
      }
      dst.indices.push_back(local[vi]);
    }
  }
}

}

int World::chunkAt(float x, float z) const {
  const int ix = int(std::floor((x + Terrain::kInnerHalf) / kChunkSize));
  const int iz = int(std::floor((z + Terrain::kInnerHalf) / kChunkSize));
  if (ix < 0 || iz < 0 || ix >= kChunksPerSide || iz >= kChunksPerSide) return -1;
  return iz * kChunksPerSide + ix;
}

bool World::load(const float* data, size_t count, std::string& error) {
  loaded_ = false;
  if (!parseWorldPack(data, count, pack_, error)) return false;
  roads_.build(pack_);
  terrain_.build(pack_, roads_);

  chunks_.clear();
  for (int iz = 0; iz < kChunksPerSide; ++iz)
    for (int ix = 0; ix < kChunksPerSide; ++ix) {
      Chunk c;
      c.id = int(chunks_.size());
      c.x0 = -Terrain::kInnerHalf + ix * kChunkSize;
      c.z0 = -Terrain::kInnerHalf + iz * kChunkSize;
      chunks_.push_back(c);
    }
  const int farTiles = int(2 * kFarHalf / kFarTile);
  for (int iz = 0; iz < farTiles; ++iz)
    for (int ix = 0; ix < farTiles; ++ix) {
      const float x0 = -kFarHalf + ix * kFarTile, z0 = -kFarHalf + iz * kFarTile;
      if (x0 >= -Terrain::kInnerHalf && x0 < Terrain::kInnerHalf && z0 >= -Terrain::kInnerHalf && z0 < Terrain::kInnerHalf) continue;
      Chunk c;
      c.id = int(chunks_.size());
      c.far = true;
      c.x0 = x0;
      c.z0 = z0;
      c.size = kFarTile;
      chunks_.push_back(c);
    }
  for (Chunk& c : chunks_) {
    for (auto& list : c.props) list.clear();
    // Bounds: terrain range sampled on a coarse grid, plus headroom for buildings and trees.
    float lo = 1e9f, hi = -1e9f;
    for (int k = 0; k <= 8; ++k)
      for (int i = 0; i <= 8; ++i) {
        const float h = terrain_.height(c.x0 + c.size * i / 8, c.z0 + c.size * k / 8);
        lo = std::min(lo, h);
        hi = std::max(hi, h);
      }
    c.bounds.add({c.x0 - 6, lo - 2, c.z0 - 6});
    c.bounds.add({c.x0 + c.size + 6, hi + 16, c.z0 + c.size + 6});
  }

  buildingsByChunk_.assign(chunks_.size(), {});
  lotsByChunk_.assign(chunks_.size(), {});
  for (int i = 0; i < int(pack_.buildings.size()); ++i) {
    const PackBuilding& b = pack_.buildings[i];
    const int c = chunkAt(b.x, b.z);
    if (c < 0) continue;
    buildingsByChunk_[c].push_back(i);
    chunks_[c].bounds.add({b.x, b.h + 3, b.z});
  }
  for (int i = 0; i < int(pack_.lots.size()); ++i) {
    const PackLot& l = pack_.lots[i];
    const int c = chunkAt(l.x + l.w * 0.5f, l.z + l.d * 0.5f);
    if (c >= 0) lotsByChunk_[c].push_back(i);
  }
  gasChunk_ = chunkAt(pack_.gas.canopy.cx, pack_.gas.canopy.cz);
  for (int lod = 0; lod < kLods; ++lod) {
    roadByChunk_[lod].clear();
    roadsReady_[lod] = false;
    roadPartsDone_[lod] = 0;
    for (auto& parts : roadParts_) parts[lod].clear();
  }
  propsReady_ = false;
  streetProps_ = false;
  lamps_.clear();
  stats_ = {};
  loaded_ = true;
  return true;
}

bool World::runRoadPart(int lod, int part) {
  // Parts split the network by street index (curb returns and paint by their own index); see RoadNetwork::buildMesh.
  Mesh mesh;
  std::vector<SignSpot> lamps;
  roads_.buildMesh(pack_, lod, mesh, lod == 0 ? &lamps : nullptr, part, kRoadParts);
  roadParts_[part][lod] = std::move(mesh);
  if (lod == 0) lamps_.insert(lamps_.end(), lamps.begin(), lamps.end());
  return ++roadPartsDone_[lod] == kRoadParts;
}

void World::distributeRoads(int lod) {
  roadByChunk_[lod].assign(chunks_.size(), Mesh{});
  for (auto& parts : roadParts_) {
    splitByChunk(parts[lod], [this](float x, float z) { return chunkAt(x, z); }, roadByChunk_[lod]);
    parts[lod] = Mesh{};
  }
  roadsReady_[lod] = true;
}

void World::scatterChunk(Chunk& c) {
  PropSet set;
  if (!c.far) {
    for (int l : lotsByChunk_[size_t(c.id)]) scatterLotProps(pack_, roads_, pack_.lots[size_t(l)], set);
    if (chunkAt(pack_.townSquare.cx, pack_.townSquare.cz) == c.id) scatterSquareProps(pack_, set);
    scatterWoods(pack_, roads_, terrain_, c.x0, c.z0, c.size, set);
  }
  for (uint32_t k = 0; k < PropCount; ++k) {
    auto& dst = c.props[k];
    dst.insert(dst.end(), set.byKind[k].begin(), set.byKind[k].end());
  }
  c.propsDone = true;
  c.propsVersion++;
}

void World::placeStreetProps() {
  PropSet set;
  scatterStreetProps(roads_, lamps_, set);
  for (uint32_t k = 0; k < PropCount; ++k)
    for (const Instance& inst : set.byKind[k]) {
      const int c = chunkAt(inst.x, inst.z);
      if (c < 0) continue;
      chunks_[size_t(c)].props[k].push_back(inst);
      chunks_[size_t(c)].propsVersion++;
    }
  streetProps_ = true;
}

Mesh World::buildChunk(int id, int lod) {
  Chunk& c = chunks_[size_t(id)];
  Mesh mesh;
  if (c.far) {
    terrain_.chunkMesh(c.x0, c.z0, c.size, 32.0f, mesh);
    return mesh;
  }
  const float spacing = lod == 0 ? 2.0f : lod == 1 ? 4.0f : 8.0f;
  terrain_.chunkMesh(c.x0, c.z0, c.size, spacing, mesh);
  if (roadsReady_[lod] && size_t(id) < roadByChunk_[lod].size()) mesh.append(roadByChunk_[lod][size_t(id)]);
  for (int b : buildingsByChunk_[size_t(id)]) buildCommercial(pack_.buildings[size_t(b)], lod, mesh);
  for (int l : lotsByChunk_[size_t(id)]) buildHouse(pack_.lots[size_t(l)], lod, mesh);
  if (id == gasChunk_) buildGasStation(pack_.gas, lod, mesh);
  return mesh;
}

int World::lodFor(const Chunk& c, Vec3 camera) const {
  if (c.far) return 2;
  const float d = distance2D(c, camera);
  return d < 200 ? 0 : d < 560 ? 1 : 2;
}

int World::drawLod(const Chunk& c, Vec3 camera) const {
  const int want = lodFor(c, camera);
  for (int lod = want; lod < kLods; ++lod) if (c.ready[lod]) return lod;
  for (int lod = want - 1; lod >= 0; --lod) if (c.ready[lod]) return lod;
  return -1;
}

void World::update(Vec3 camera, double budgetMs, std::vector<ChunkMesh>& ready, std::vector<std::pair<int, int>>& released) {
  if (!loaded_) return;
  const double start = nowMs();
  // Release fine levels that are far behind.
  for (Chunk& c : chunks_) {
    const float d = distance2D(c, camera);
    if (c.ready[0] && d > 320) { c.ready[0] = false; released.push_back({c.id, 0}); }
    if (c.ready[1] && d > 900) { c.ready[1] = false; released.push_back({c.id, 1}); }
  }
  int pending = 0;
  while (true) {
    // Pick the most urgent job: coarse level everywhere first, then finer levels nearest first.
    int bestChunk = -1, bestLod = -1;
    float bestScore = 1e30f;
    int propChunk = -1;
    for (const Chunk& c : chunks_) {
      const int want = lodFor(c, camera);
      const float d = distance2D(c, camera);
      if (!c.propsDone && !c.far) {
        ++pending;
        const float score = 1000.0f + d;
        if (score < bestScore) { bestScore = score; bestChunk = c.id; bestLod = -1; propChunk = c.id; }
      }
      for (int lod = kLods - 1; lod >= want; --lod) {
        if (c.ready[lod]) continue;
        if (c.far && lod != 2) continue;
        // Chunk levels with streets wait for that level of the network (the coarse pass draws terrain first).
        const float score = (lod == 2 ? 0.0f : lod == 1 ? 2000.0f : 4000.0f) + d;
        ++pending;
        if (score < bestScore) { bestScore = score; bestChunk = c.id; bestLod = lod; propChunk = -1; }
        break;
      }
    }
    stats_.pending = pending;
    if (bestChunk < 0) break;
    if (propChunk >= 0) {
      scatterChunk(chunks_[size_t(propChunk)]);
      stats_.jobsDone++;
    } else if (!chunks_[bestChunk].far && !roadsReady_[bestLod]) {
      // Streets for that level first, in parts.
      if (runRoadPart(bestLod, roadPartsDone_[bestLod])) {
        distributeRoads(bestLod);
        if (bestLod == 0 && !streetProps_) placeStreetProps();
        // Chunks built before their streets arrived get rebuilt with them.
        for (Chunk& c : chunks_) if (!c.far && c.ready[bestLod]) c.ready[bestLod] = false;
      }
    } else {
      ChunkMesh cm{bestChunk, bestLod, buildChunk(bestChunk, bestLod)};
      chunks_[bestChunk].ready[bestLod] = true;
      ready.push_back(std::move(cm));
      stats_.jobsDone++;
    }
    pending = 0;
    if (nowMs() - start >= budgetMs) break;
  }
  if (!propsReady_ && streetProps_) {
    bool all = true;
    for (const Chunk& c : chunks_) all = all && (c.far || c.propsDone);
    propsReady_ = all;
  }
  for (int lod = 0; lod < kLods; ++lod) {
    stats_.chunksReady[lod] = 0;
    for (const Chunk& c : chunks_) stats_.chunksReady[lod] += c.ready[lod] ? 1 : 0;
  }
  stats_.lastStepMs = nowMs() - start;
}

}
