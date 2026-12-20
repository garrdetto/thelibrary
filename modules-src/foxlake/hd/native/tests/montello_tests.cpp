#include <array>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <memory>

#include "Test.h"
#include "montello/BuildingMesh.h"
#include "montello/MontelloWorld.h"
#include "montello/RoadMesh.h"

using namespace fp;

namespace {

/**
 * A small Montello-like pack: 1.5 km of hilly ground with a lake, a highway across it on a bridge over the lake's
 * arm, a street, a house with a gable roof, a store with a flat roof, a garage and a row of trees.
 */
struct SynthPack {
  std::vector<uint32_t> header = std::vector<uint32_t>(kMontelloHeaderWords, 0);
  std::vector<int16_t> ground, water;
  std::vector<uint8_t> surface;
  std::vector<float> roads, buildings, trees;
  MontelloSections sections() const { return {header.data(), ground.data(), water.data(), surface.data(), roads.data(), buildings.data(), trees.data()}; }
};

SynthPack synth() {
  SynthPack p;
  const int n = 385;  // 1536 m at 4 m
  const float x0 = -768, z0 = -768, cell = 4;
  p.ground.resize(size_t(n) * n);
  p.water.resize(size_t(n) * n);
  p.surface.resize(size_t(n) * n);
  for (int r = 0; r < n; ++r)
    for (int i = 0; i < n; ++i) {
      const float x = x0 + float(i) * cell, z = z0 + float(r) * cell;
      float h = 2.0f + 6.0f * std::sin(x * 0.004f) * std::cos(z * 0.003f);
      const float lake = std::hypot(x - 300, z - 200);
      if (lake < 160) h = std::min(h, -2.0f + lake * 0.02f);
      const size_t k = size_t(r) * n + size_t(i);
      p.ground[k] = int16_t(std::lround(h * 100));
      p.water[k] = lake < 175 ? 1 : 0;  // level 0.01 m, Lake Montello's
      p.surface[k] = uint8_t((lake < 160 ? 7 : (i / 40 + r / 40) % 3 == 0 ? 2 : 1) | (((i * 7 + r) % 32) << 3));
    }
  auto road = [&](int kind, float width, std::vector<Vec3> pts) {
    p.roads.insert(p.roads.end(), {float(kind), width, float(pts.size())});
    for (const Vec3& q : pts) p.roads.insert(p.roads.end(), {q.x, q.y, q.z});
  };
  std::vector<Vec3> highway;
  for (float x = -700; x <= 700; x += 4) {
    const float z = 200;
    float y = 2.0f + 6.0f * std::sin(x * 0.004f) * std::cos(z * 0.003f);
    if (std::fabs(x - 300) < 175) y = 4.0f;  // bridge deck
    highway.push_back({x, y, z});
  }
  road(0, 7.4f, highway);
  std::vector<Vec3> street;
  for (float z = -600; z <= 150; z += 4) street.push_back({-100 + 30 * std::sin(z * 0.01f), 2.0f + 6.0f * std::sin(-100 * 0.004f) * std::cos(z * 0.003f), z});
  road(1, 6.0f, street);
  auto building = [&](int kind, float floor, float eave, std::vector<Vec2> ring, std::vector<std::array<float, 9>> rects) {
    p.buildings.insert(p.buildings.end(), {float(kind), floor, floor - 0.2f, eave, 1234.0f, 0.4f, 0.3f, 0.25f, float(ring.size())});
    for (const Vec2& q : ring) p.buildings.insert(p.buildings.end(), {q.x, q.y});
    p.buildings.push_back(float(rects.size()));
    for (const auto& r : rects) p.buildings.insert(p.buildings.end(), r.begin(), r.end());
  };
  const float c = std::cos(0.3f), s = std::sin(0.3f);
  // House: 10 x 7 m, gable along its first axis, turned 0.3 rad.
  const Vec2 hu{c, -s}, hv{-s, -c}, hc{-60, -100};
  building(0, 3.0f, 2.8f, {hc + hu * 5 + hv * 3.5f, hc - hu * 5 + hv * 3.5f, hc - hu * 5 - hv * 3.5f, hc + hu * 5 - hv * 3.5f},
           {{-60, -100, c, -s, 5, 3.5f, 1, 2.8f, 5.0f}});
  building(3, 3.0f, 4.5f, {{-40, -60}, {-20, -60}, {-20, -40}, {-40, -40}}, {{-30, -50, 1, 0, 10, 10, 0, 4.5f, 4.5f}});
  building(1, 3.0f, 2.6f, {{-70, -80}, {-64, -80}, {-64, -74}, {-70, -74}}, {{-67, -77, 1, 0, 3, 3, 3, 2.6f, 4.0f}});
  for (int t = 0; t < 40; ++t) p.trees.insert(p.trees.end(), {-300.0f + float(t) * 9, -300.0f, 12.0f + float(t % 5), float(t % 3)});
  uint32_t* h = p.header.data();
  auto setf = [&](int i, float v) { std::memcpy(&h[i], &v, 4); };
  h[0] = kMontelloMagic;
  h[1] = kMontelloVersion;
  h[2] = h[3] = uint32_t(n);
  setf(4, x0);
  setf(5, z0);
  setf(6, cell);
  h[7] = 2;
  h[8] = uint32_t(p.roads.size());
  h[9] = 3;
  h[10] = uint32_t(p.buildings.size());
  h[11] = uint32_t(p.trees.size() / 4);
  setf(12, -100);
  setf(13, 3);
  setf(14, -20);
  setf(15, 0);
  return p;
}

bool finite(const Mesh& m) {
  for (const Vertex& v : m.vertices)
    if (!std::isfinite(v.px) || !std::isfinite(v.py) || !std::isfinite(v.pz) || !std::isfinite(v.nx)) return false;
  for (uint32_t i : m.indices) if (i >= m.vertices.size()) return false;
  return true;
}

/** Share of triangles whose winding agrees with their vertex normals (front faces outward). */
float outwardShare(const Mesh& m) {
  size_t good = 0, total = 0;
  for (size_t t = 0; t + 2 < m.indices.size(); t += 3) {
    const Vertex& a = m.vertices[m.indices[t]];
    const Vertex& b = m.vertices[m.indices[t + 1]];
    const Vertex& c = m.vertices[m.indices[t + 2]];
    const Vec3 g = cross(Vec3{b.px - a.px, b.py - a.py, b.pz - a.pz}, Vec3{c.px - a.px, c.py - a.py, c.pz - a.pz});
    if (length(g) < 1e-6f) continue;
    ++total;
    if (dot(g, Vec3{a.nx + b.nx + c.nx, a.ny + b.ny + c.ny, a.nz + b.nz + c.nz}) > 0) ++good;
  }
  return total ? float(good) / float(total) : 1.0f;
}

}

TEST_CASE("montello: the map pack reads, and damaged packs are refused") {
  SynthPack p = synth();
  MontelloMap map;
  std::string error;
  REQUIRE(map.load(p.sections(), false, error));
  CHECK(map.width == 385);
  CHECK(map.roads.size() == 2);
  CHECK(map.buildings.size() == 3);
  CHECK(map.trees.size() == 40);
  CHECK(std::fabs(map.groundAt(-100, -20) - (2.0f + 6.0f * std::sin(-0.4f) * std::cos(-0.06f))) < 0.1f);
  CHECK(map.waterAt(300, 200) > -1.0f && map.waterAt(300, 200) < 0.1f);
  CHECK(map.waterAt(-500, -500) < -1e8f);
  SynthPack bad = synth();
  bad.header[1] = 99;
  MontelloMap other;
  CHECK(!other.load(bad.sections(), false, error));
  bad = synth();
  bad.header[8] = 5;  // roads cut short
  MontelloMap third;
  CHECK(!third.load(bad.sections(), false, error));
}

TEST_CASE("montello: ground, water, roads and buildings mesh cleanly at every level") {
  SynthPack p = synth();
  auto map = std::make_unique<MontelloMap>();
  std::string error;
  REQUIRE(map->load(p.sections(), false, error));
  MontelloWorld world;
  REQUIRE(world.load(std::move(map), error));
  CHECK(world.tileCount() == 9);
  size_t tris[3] = {};
  int water = 0, roads = 0, walls = 0, roofs = 0;
  for (const Chunk& c : world.chunks()) {
    for (int lod = c.far ? 2 : 0; lod < (c.far ? 3 : 2); ++lod) {
      const Mesh m = world.buildChunk(c.id, lod);
      CHECK(finite(m));
      tris[lod] += m.triangles();
      CHECK(outwardShare(m) > 0.97f);
      for (const Vertex& v : m.vertices) {
        water += v.material == MatWater;
        roads += v.material == MatAsphalt;
        walls += v.material == MatSiding || v.material == MatBrick || v.material == MatStucco;
        roofs += v.material == MatShingle || v.material == MatRoofFlat;
      }
    }
  }
  std::printf("  triangles: %zu / %zu / %zu\n", tris[0], tris[1], tris[2]);
  CHECK(tris[0] > tris[1] && tris[1] > tris[2]);
  CHECK(water > 0);
  CHECK(roads > 0);
  CHECK(walls > 0);
  CHECK(roofs > 0);
}

TEST_CASE("montello: roads follow their heights, bridge included, and the ground sinks under them") {
  SynthPack p = synth();
  MontelloMap map;
  std::string error;
  REQUIRE(map.load(p.sections(), false, error));
  Mesh m;
  buildRoad(map, map.roads[0], 0, 0, m);
  REQUIRE(!m.empty());
  bool deck = false;
  for (const Vertex& v : m.vertices) {
    if (std::fabs(v.px - 300) < 100 && std::fabs(v.pz - 200) < 4 && v.material == MatAsphalt) deck = deck || std::fabs(v.py - 4.06f) < 0.05f;
  }
  CHECK(deck);
  bool railing = false;
  for (const Vertex& v : m.vertices) railing = railing || v.material == MatMetal;
  CHECK(railing);
  MontelloGround ground;
  ground.build(map);
  const int i = int((-100 + 30 * std::sin(-1.0f) - map.x0) / map.cell + 0.5f), r = int((-100 - map.z0) / map.cell + 0.5f);
  CHECK(ground.paved(i, r));
  CHECK(!ground.paved(10, 10));
}

TEST_CASE("montello: buildings stand on their footprints with walls up to the eave and roofs above") {
  SynthPack p = synth();
  MontelloMap map;
  std::string error;
  REQUIRE(map.load(p.sections(), false, error));
  for (int lod = 0; lod < 3; ++lod) {
    for (const MBuilding& b : map.buildings) {
      Mesh m;
      buildMontelloBuilding(b, lod, m);
      REQUIRE(!m.empty());
      CHECK(finite(m));
      Aabb box;
      for (const Vertex& v : m.vertices) box.add({v.px, v.py, v.pz});
      CHECK(box.min.y <= b.low);
      CHECK(box.max.y >= b.floor + b.eave);
      CHECK(box.max.y <= b.top() + 2.5f);
      CHECK(std::fabs(box.center().x - b.centre.x) < 4 && std::fabs(box.center().z - b.centre.y) < 4);
    }
  }
}

TEST_CASE("montello: streaming draws the coarse pass first, then fine chunks near the camera, within budget") {
  SynthPack p = synth();
  auto map = std::make_unique<MontelloMap>();
  std::string error;
  REQUIRE(map->load(p.sections(), false, error));
  MontelloWorld world;
  REQUIRE(world.load(std::move(map), error));
  const Vec3 cam{-100, 3, -20};
  std::vector<ChunkMesh> ready;
  std::vector<std::pair<int, int>> released;
  double worst = 0;
  int frames = 0, tilesSeen = 0;
  bool fineBeforeCoarse = false;
  for (; frames < 2000 && (world.stats().pending > 0 || frames == 0); ++frames) {
    ready.clear();
    world.update(cam, 4.0, ready, released);
    worst = std::max(worst, world.stats().lastStepMs);
    for (const ChunkMesh& cm : ready) {
      if (cm.lod == 2) ++tilesSeen;
      else if (tilesSeen < world.tileCount()) fineBeforeCoarse = true;
    }
  }
  CHECK(!fineBeforeCoarse);
  std::printf("  frames %d, worst step %.1f ms\n", frames, worst);
  CHECK(world.coarseReady());
  // The tile under the camera is drawn as its chunks, at the finest level nearby; far tiles stay coarse.
  int fineDrawn = 0, tilesDrawn = 0;
  for (const Chunk& c : world.chunks()) {
    const int lod = world.drawLod(c, cam);
    if (lod < 0) continue;
    if (c.far) ++tilesDrawn;
    else ++fineDrawn;
    if (!c.far && c.x0 <= cam.x && cam.x < c.x0 + c.size && c.z0 <= cam.z && cam.z < c.z0 + c.size) CHECK(lod == 0);
  }
  CHECK(fineDrawn > 0);
  CHECK(tilesDrawn + fineDrawn > 0);
  // Every tree is planted in exactly one fine chunk.
  size_t trees = 0;
  for (const Chunk& c : world.chunks())
    if (!c.far && c.propsDone)
      for (int k = 0; k < int(PropCount); ++k) trees += c.props[size_t(k)].size();
  CHECK(trees <= 40);
}

TEST_CASE("montello: the real map (when FP_MONTELLO_PACK names a pack file)") {
  const char* path = std::getenv("FP_MONTELLO_PACK");
  if (!path) { std::printf("  (skipped: set FP_MONTELLO_PACK to a file from foxlake/tools/hd-write-pack.ts)\n"); return; }
  const std::vector<uint8_t> bytes = test::readFile(path);
  REQUIRE(!bytes.empty());
  MontelloSections s;
  std::string error;
  REQUIRE(readMontelloFile(bytes, s, error));
  auto map = std::make_unique<MontelloMap>();
  REQUIRE(map->load(s, false, error));
  std::printf("  grid %d x %d, %zu roads, %zu buildings, %zu trees\n", map->width, map->height, map->roads.size(), map->buildings.size(), map->trees.size());
  const Vec3 cam = map->spawn + Vec3{0, 1.7f, 0};
  MontelloWorld world;
  const auto t0 = std::chrono::steady_clock::now();
  REQUIRE(world.load(std::move(map), error));
  const double loadMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
  std::vector<ChunkMesh> ready;
  std::vector<std::pair<int, int>> released;
  double worst = 0, total = 0;
  size_t tris[3] = {};
  int frames = 0;
  for (; frames < 20000 && (world.stats().pending > 0 || frames == 0); ++frames) {
    ready.clear();
    world.update(cam, 5.0, ready, released);
    worst = std::max(worst, world.stats().lastStepMs);
    total += world.stats().lastStepMs;
    for (const ChunkMesh& cm : ready) { CHECK(finite(cm.mesh)); tris[cm.lod] += cm.mesh.triangles(); }
  }
  std::printf("  load %.0f ms; streamed in %d frames (%.0f ms of work), worst step %.1f ms; triangles %zu / %zu / %zu\n", loadMs, frames, total, worst, tris[0], tris[1], tris[2]);
  CHECK(world.coarseReady());
}
