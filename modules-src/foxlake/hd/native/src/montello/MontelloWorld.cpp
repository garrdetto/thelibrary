#include "montello/MontelloWorld.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <functional>

#include "core/Noise.h"
#include "montello/BuildingMesh.h"
#include "montello/RoadMesh.h"

namespace fp {

namespace {

double nowMs() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

/** Distances (m) for the levels of detail: fine chunks within kSplit of the camera, the finest within kFine. */
constexpr float kFine = 230;
constexpr float kSplit = 450;
constexpr float kUnsplit = 560;
constexpr float kRelease0 = 360;
constexpr float kRelease1 = 1300;

float treeMeshHeight(PropKind kind) {
  static float heights[PropCount] = {};
  if (heights[kind] == 0) {
    Mesh m;
    buildPropMesh(kind, 0, m);
    float top = 1;
    for (const Vertex& v : m.vertices) top = std::max(top, v.py);
    heights[kind] = top;
  }
  return heights[kind];
}

}

int MontelloWorld::tileAt(float x, float z) const {
  const int tx = int(std::floor((x - ox_) / kTile)), tz = int(std::floor((z - oz_) / kTile));
  if (tx < 0 || tz < 0 || tx >= tilesX_ || tz >= tilesZ_) return -1;
  return tz * tilesX_ + tx;
}

int MontelloWorld::fineAt(float x, float z) const {
  const int t = tileAt(x, z);
  if (t < 0) return -1;
  const Chunk& tc = chunks_[size_t(tiles_[size_t(t)].chunk)];
  const int cx = std::clamp(int((x - tc.x0) / kChunk), 0, kPerTile - 1), cz = std::clamp(int((z - tc.z0) / kChunk), 0, kPerTile - 1);
  return tiles_[size_t(t)].children[cz * kPerTile + cx];
}

bool MontelloWorld::load(std::unique_ptr<MontelloMap> map, std::string& error) {
  loaded_ = false;
  if (!map) { error = "No map."; return false; }
  map_ = std::move(map);
  const MontelloMap& m = *map_;
  ground_.build(m);
  // Tiles aligned to the grid, covering the crop.
  ox_ = m.x0;
  oz_ = m.z0;
  tilesX_ = std::max(1, int(std::floor((m.x1() - m.x0) / kTile)));
  tilesZ_ = std::max(1, int(std::floor((m.z1() - m.z0) / kTile)));
  chunks_.clear();
  tiles_.clear();
  parent_.clear();
  for (int tz = 0; tz < tilesZ_; ++tz)
    for (int tx = 0; tx < tilesX_; ++tx) {
      Chunk c;
      c.id = int(chunks_.size());
      c.far = true;
      c.x0 = ox_ + float(tx) * kTile;
      c.z0 = oz_ + float(tz) * kTile;
      c.size = kTile;
      chunks_.push_back(c);
      parent_.push_back(-1);
      Tile t;
      t.chunk = c.id;
      tiles_.push_back(t);
    }
  for (size_t t = 0; t < tiles_.size(); ++t) {
    const Chunk tc = chunks_[size_t(tiles_[t].chunk)];
    for (int cz = 0; cz < kPerTile; ++cz)
      for (int cx = 0; cx < kPerTile; ++cx) {
        Chunk c;
        c.id = int(chunks_.size());
        c.x0 = tc.x0 + float(cx) * kChunk;
        c.z0 = tc.z0 + float(cz) * kChunk;
        c.size = kChunk;
        chunks_.push_back(c);
        parent_.push_back(int(t));
        tiles_[t].children[cz * kPerTile + cx] = c.id;
      }
  }
  for (Chunk& c : chunks_) {
    float lo, hi;
    ground_.range(c.x0, c.z0, c.size, lo, hi);
    c.bounds = Aabb{};
    c.bounds.add({c.x0 - 2, lo - 3, c.z0 - 2});
    c.bounds.add({c.x0 + c.size + 2, hi + 2, c.z0 + c.size + 2});
  }
  // Roads go to every chunk and tile they cross (each builds the whole road; chunks clip nothing, so a road is drawn by
  // the chunk holding its first point and listed for bounds in the others).
  roadsByChunk_.assign(chunks_.size(), {});
  buildingsByChunk_.assign(chunks_.size(), {});
  treesByChunk_.assign(chunks_.size(), {});
  for (int i = 0; i < int(m.buildings.size()); ++i) {
    const MBuilding& b = m.buildings[size_t(i)];
    const int fine = fineAt(b.centre.x, b.centre.y), tile = tileAt(b.centre.x, b.centre.y);
    if (fine < 0) continue;
    buildingsByChunk_[size_t(fine)].push_back(i);
    buildingsByChunk_[size_t(chunks_[size_t(tiles_[size_t(tile)].chunk)].id)].push_back(i);
    for (const Vec2& p : b.ring) {
      chunks_[size_t(fine)].bounds.add({p.x, b.top() + 1, p.y});
      chunks_[size_t(fine)].bounds.add({p.x, b.low - 1, p.y});
      chunks_[size_t(tiles_[size_t(tile)].chunk)].bounds.add({p.x, b.top() + 1, p.y});
    }
  }
  // Roads: cut into runs of points per chunk (and per tile), each run with one point more on each side, so a chunk
  // builds only its own stretch; triangles are then kept by their centre, so the overlaps don't draw twice.
  auto cut = [&](int i, const std::function<int(float, float)>& owner) {
    const MRoad& r = m.roads[size_t(i)];
    size_t k = 0;
    while (k < r.points.size()) {
      const int own = owner(r.points[k].x, r.points[k].z);
      size_t e = k;
      while (e + 1 < r.points.size() && owner(r.points[e + 1].x, r.points[e + 1].z) == own) ++e;
      if (own >= 0) {
        const uint32_t first = uint32_t(k > 0 ? k - 1 : 0), last = uint32_t(std::min(r.points.size() - 1, e + 1));
        roadsByChunk_[size_t(own)].push_back({i, first, last});
        for (size_t q = first; q <= last; ++q) {
          chunks_[size_t(own)].bounds.add({r.points[q].x, r.points[q].y + 1.5f, r.points[q].z});
          chunks_[size_t(own)].bounds.add({r.points[q].x, r.points[q].y - 1.0f, r.points[q].z});
        }
      }
      k = e + 1;
    }
  };
  for (int i = 0; i < int(m.roads.size()); ++i) {
    cut(i, [&](float x, float z) { return fineAt(x, z); });
    cut(i, [&](float x, float z) { const int t = tileAt(x, z); return t < 0 ? -1 : tiles_[size_t(t)].chunk; });
  }
  for (int i = 0; i < int(m.trees.size()); ++i) {
    const MTree& t = m.trees[size_t(i)];
    const int fine = fineAt(t.x, t.z);
    if (fine < 0) continue;
    treesByChunk_[size_t(fine)].push_back(i);
    chunks_[size_t(fine)].bounds.add({t.x, m.groundAt(t.x, t.z) + t.height + 1, t.z});
    const int tile = tileAt(t.x, t.z);
    // The coarse level keeps a share of the trees (the taller ones), enough to wood the hills at a distance.
    if (t.height >= 9 && (hash32(uint32_t(i)) % 3) == 0) treesByChunk_[size_t(tiles_[size_t(tile)].chunk)].push_back(i);
  }
  for (Tile& t : tiles_) {
    Chunk& tc = chunks_[size_t(t.chunk)];
    for (int c : t.children) tc.bounds.add(chunks_[size_t(c)].bounds);
  }
  stats_ = {};
  coarseReady_ = false;
  loaded_ = true;
  return true;
}

float MontelloWorld::distance(const Chunk& c, Vec3 p) const {
  const float dx = std::max({c.x0 - p.x, 0.0f, p.x - (c.x0 + c.size)});
  const float dz = std::max({c.z0 - p.z, 0.0f, p.z - (c.z0 + c.size)});
  return std::sqrt(dx * dx + dz * dz);
}

int MontelloWorld::wantedFine(const Chunk& c, Vec3 p) const { return distance(c, p) < kFine ? 0 : 1; }

int MontelloWorld::drawLod(const Chunk& c, Vec3 camera) const {
  // Tiles come first, so a tile's chunk id is its tile index.
  if (c.far) return tiles_[size_t(c.id)].split ? -1 : (c.ready[2] ? 2 : -1);
  if (!tiles_[size_t(parent_[size_t(c.id)])].split) return -1;
  const int want = wantedFine(c, camera);
  if (c.ready[size_t(want)]) return want;
  const int other = 1 - want;
  return c.ready[size_t(other)] ? other : -1;
}

void MontelloWorld::scatter(Chunk& c) {
  for (auto& list : c.props) list.clear();
  const MontelloMap& m = *map_;
  for (int i : treesByChunk_[size_t(c.id)]) {
    const MTree& t = m.trees[size_t(i)];
    const uint32_t h = hash32(uint32_t(i) * 2246822519u + 7u);
    PropKind kind = t.kind == 0 ? PropConifer : (t.kind == 2 || (h & 1)) ? PropMaple : PropOak;
    const float scale = std::clamp(t.height / treeMeshHeight(kind), 0.5f, 4.0f);
    // Birches lighter, hardwoods varied, pines dark.
    Vec3 tint = t.kind == 2 ? Vec3{1.15f, 1.12f, 0.85f} : t.kind == 0 ? Vec3{0.85f, 0.95f, 0.85f} : Vec3{0.9f + float((h >> 4) & 15) / 60.0f, 1.0f, 0.85f + float((h >> 8) & 15) / 80.0f};
    c.props[kind].push_back({t.x, m.groundAt(t.x, t.z) - 0.1f, t.z, float((h >> 12) & 1023) / 1023.0f * 6.2831853f, scale, packColor(tint), 0.6f + float((h >> 22) & 15) / 30.0f, 0});
  }
  c.propsDone = true;
  c.propsVersion++;
}

Mesh MontelloWorld::buildChunk(int id, int lod) {
  Chunk& c = chunks_[size_t(id)];
  Mesh mesh;
  const MontelloMap& m = *map_;
  const int step = c.far ? 4 : lod == 0 ? 1 : 2;
  ground_.terrainMesh(c.x0, c.z0, c.size, step, mesh);
  ground_.waterMesh(c.x0, c.z0, c.size, c.far ? 2 : 1, mesh);
  // Each stretch overlaps its neighbours by a point; keep the triangles whose centre lies inside this chunk.
  Mesh roads;
  for (const RoadPiece& p : roadsByChunk_[size_t(id)]) buildRoad(m, m.roads[size_t(p.road)], p.road, c.far ? 2 : lod, roads, p.first, p.last);
  {
    const float x0 = c.x0, z0 = c.z0, x1 = c.x0 + c.size, z1 = c.z0 + c.size;
    std::vector<int32_t> remap(roads.vertices.size(), -1);
    for (size_t t = 0; t + 2 < roads.indices.size(); t += 3) {
      const Vertex& a = roads.vertices[roads.indices[t]];
      const Vertex& b = roads.vertices[roads.indices[t + 1]];
      const Vertex& v = roads.vertices[roads.indices[t + 2]];
      const float cx = (a.px + b.px + v.px) / 3, cz = (a.pz + b.pz + v.pz) / 3;
      if (cx < x0 || cx >= x1 || cz < z0 || cz >= z1) continue;
      for (int k = 0; k < 3; ++k) {
        const uint32_t vi = roads.indices[t + size_t(k)];
        if (remap[vi] < 0) { remap[vi] = int32_t(mesh.vertices.size()); mesh.vertices.push_back(roads.vertices[vi]); }
        mesh.indices.push_back(uint32_t(remap[vi]));
      }
    }
  }
  for (int b : buildingsByChunk_[size_t(id)]) buildMontelloBuilding(m.buildings[size_t(b)], c.far ? 2 : lod, mesh);
  return mesh;
}

void MontelloWorld::update(Vec3 camera, double budgetMs, std::vector<ChunkMesh>& ready, std::vector<std::pair<int, int>>& released) {
  if (!loaded_) return;
  const double start = nowMs();
  // Splitting: a tile near the camera is drawn as its chunks once all of them are ready.
  for (Tile& t : tiles_) {
    const Chunk& tc = chunks_[size_t(t.chunk)];
    const float d = distance(tc, camera);
    if (t.split && d > kUnsplit) t.split = false;
    if (!t.split && d < kSplit) {
      bool all = true;
      for (int c : t.children) {
        const Chunk& fc = chunks_[size_t(c)];
        all = all && (fc.ready[0] || fc.ready[1]) && fc.propsDone;
      }
      t.split = all;
    }
  }
  // Release fine levels far behind (never those of a split tile still drawn).
  for (Tile& t : tiles_) {
    const float td = distance(chunks_[size_t(t.chunk)], camera);
    if (td < kSplit) continue;
    for (int id : t.children) {
      Chunk& c = chunks_[size_t(id)];
      const float d = distance(c, camera);
      if (c.ready[0] && d > kRelease0 && !t.split) { c.ready[0] = false; released.push_back({c.id, 0}); }
      if (c.ready[1] && d > kRelease1 && !t.split) { c.ready[1] = false; released.push_back({c.id, 1}); }
      if (c.propsDone && d > kRelease1 && !t.split) { c.propsDone = false; for (auto& l : c.props) l.clear(); c.propsVersion++; }
    }
  }
  for (Tile& t : tiles_) {
    const float td = distance(chunks_[size_t(t.chunk)], camera);
    if (td <= kSplit) continue;
    for (int id : t.children) {
      Chunk& c = chunks_[size_t(id)];
      if (c.ready[0] && distance(c, camera) > kRelease0) { c.ready[0] = false; released.push_back({c.id, 0}); }
    }
  }
  int pending = 0;
  while (true) {
    int best = -1, bestLod = -1;
    bool bestProps = false;
    float bestScore = 1e30f;
    pending = 0;
    for (const Tile& t : tiles_) {
      const Chunk& tc = chunks_[size_t(t.chunk)];
      const float td = distance(tc, camera);
      // Priorities: every tile's coarse level first (nearest first), then the tiles' trees, then fine chunks.
      if (!tc.ready[2]) {
        ++pending;
        const float score = td * 0.01f;
        if (score < bestScore) { bestScore = score; best = tc.id; bestLod = 2; bestProps = false; }
      }
      if (!tc.propsDone) {
        ++pending;
        const float score = 500 + td * 0.01f;
        if (score < bestScore) { bestScore = score; best = tc.id; bestLod = -1; bestProps = true; }
      }
      if (td > kSplit + 100) continue;
      for (int id : t.children) {
        const Chunk& c = chunks_[size_t(id)];
        const float d = distance(c, camera);
        // Never build what the release pass would drop again at once.
        if (d > kRelease1 - 100) continue;
        const int want = wantedFine(c, camera);
        if (!c.propsDone) {
          ++pending;
          const float score = 1500 + d;
          if (score < bestScore) { bestScore = score; best = id; bestLod = -1; bestProps = true; }
        }
        if (!c.ready[1]) {
          ++pending;
          const float score = 2000 + d;
          if (score < bestScore) { bestScore = score; best = id; bestLod = 1; bestProps = false; }
        }
        if (want == 0 && !c.ready[0] && d < kRelease0 - 60) {
          ++pending;
          const float score = 3000 + d;
          if (score < bestScore) { bestScore = score; best = id; bestLod = 0; bestProps = false; }
        }
      }
    }
    stats_.pending = pending;
    if (best < 0) break;
    Chunk& c = chunks_[size_t(best)];
    if (bestProps) {
      scatter(c);
    } else {
      ready.push_back({best, bestLod, buildChunk(best, bestLod)});
      c.ready[size_t(bestLod)] = true;
    }
    stats_.jobsDone++;
    if (nowMs() - start >= budgetMs) break;
  }
  if (!coarseReady_) {
    bool all = true;
    for (const Tile& t : tiles_) all = all && chunks_[size_t(t.chunk)].ready[2];
    coarseReady_ = all;
  }
  for (int lod = 0; lod < kLods; ++lod) {
    stats_.chunksReady[lod] = 0;
    for (const Chunk& c : chunks_) stats_.chunksReady[lod] += c.ready[size_t(lod)] ? 1 : 0;
  }
  stats_.lastStepMs = nowMs() - start;
}

}
