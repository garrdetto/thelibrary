#include <cstring>

#include "Test.h"
#include "core/Math.h"
#include "world/Buildings.h"
#include "world/Props.h"
#include "world/World.h"

using namespace fp;

namespace {

std::vector<float> townPack() {
  const std::vector<uint8_t> bytes = test::readFile(test::dataPath("town.fpw"));
  std::vector<float> floats(bytes.size() / 4);
  std::memcpy(floats.data(), bytes.data(), floats.size() * 4);
  return floats;
}

const WorldPack& town() {
  static WorldPack pack;
  static bool done = false;
  if (!done) {
    const std::vector<float> f = townPack();
    std::string error;
    parseWorldPack(f.data(), f.size(), pack, error);
    done = true;
  }
  return pack;
}

const RoadNetwork& network() {
  static RoadNetwork net;
  static bool done = false;
  if (!done) { net.build(town()); done = true; }
  return net;
}

/** Share of triangles whose winding agrees with their vertex normals (front faces point the way the normals do). */
float windingAgreement(const Mesh& m, size_t* degenerate = nullptr) {
  size_t good = 0, total = 0, degen = 0;
  for (size_t i = 0; i + 2 < m.indices.size(); i += 3) {
    const Vertex& a = m.vertices[m.indices[i]];
    const Vertex& b = m.vertices[m.indices[i + 1]];
    const Vertex& c = m.vertices[m.indices[i + 2]];
    const Vec3 pa{a.px, a.py, a.pz}, pb{b.px, b.py, b.pz}, pc{c.px, c.py, c.pz};
    const Vec3 g = cross(pb - pa, pc - pa);
    if (dot(g, g) < 1e-10f) { ++degen; continue; }
    const Vec3 n = Vec3{a.nx + b.nx + c.nx, a.ny + b.ny + c.ny, a.nz + b.nz + c.nz};
    ++total;
    if (dot(g, n) > 0) ++good;
  }
  if (degenerate) *degenerate = degen;
  return total ? float(good) / float(total) : 1.0f;
}

bool finite(const Mesh& m) {
  for (const Vertex& v : m.vertices)
    if (!std::isfinite(v.px + v.py + v.pz + v.nx + v.ny + v.nz + v.u + v.v)) return false;
  for (uint32_t i : m.indices) if (i >= m.vertices.size()) return false;
  return true;
}

}

TEST_CASE("world pack: the real layout parses") {
  const WorldPack& p = town();
  CHECK(p.roads.size() >= 15);
  CHECK(p.curves.size() == 3);
  CHECK(p.lots.size() >= 80);
  CHECK(p.buildings.size() >= 40);
  CHECK(p.sidewalks.size() >= 40);
  CHECK(p.driveways.size() == p.lots.size());
  CHECK(p.gas.pumps.size() == 4);
  CHECK(std::fabs(p.worldHalf - 640) < 1e-3f);
}

TEST_CASE("world pack: damaged packs are refused") {
  std::vector<float> f = townPack();
  WorldPack out;
  std::string error;
  CHECK(!parseWorldPack(f.data(), f.size() - 5, out, error));
  std::vector<float> bad = f;
  uint32_t v = 99;
  std::memcpy(&bad[1], &v, 4);
  CHECK(!parseWorldPack(bad.data(), bad.size(), out, error));
  bad = f;
  bad[7] = std::nanf("");
  CHECK(!parseWorldPack(bad.data(), bad.size(), out, error));
  CHECK(parseWorldPack(f.data(), f.size(), out, error));
}

TEST_CASE("splines: Catmull-Rom passes through its points and samples evenly") {
  CatmullRom s;
  s.points = {{0, 0}, {10, 0}, {20, 8}, {25, 25}, {20, 40}};
  for (int i = 0; i < s.segments(); ++i) {
    CHECK(length(s.eval(i, 0) - s.points[size_t(i)]) < 1e-3f);
    CHECK(length(s.eval(i, 1) - s.points[size_t(i) + 1]) < 1e-3f);
  }
  const std::vector<PathSample> path = sampleSpline(s, 1.0f);
  REQUIRE(path.size() > 40);
  for (size_t i = 1; i < path.size(); ++i) {
    const float step = length(path[i].p - path[i - 1].p);
    CHECK(step < 1.05f);
    CHECK(std::fabs(length(path[i].t) - 1) < 1e-3f);
    CHECK(dot(path[i].t, path[i - 1].t) > 0.98f);
  }
  const Vec2 b = cubicBezier({0, 0}, {1, 2}, {3, 2}, {4, 0}, 0.5f);
  CHECK(std::fabs(b.x - 2) < 1e-4f && std::fabs(b.y - 1.5f) < 1e-4f);
}

TEST_CASE("roads: the network is one spline per street, with junctions and curb returns") {
  const RoadNetwork& net = network();
  int curved = 0;
  for (const RoadDef& r : net.roads()) curved += r.curved ? 1 : 0;
  CHECK(curved == 1);  // Willow Bend, Hollow Bend and Lakeview Dr chain into one street
  CHECK(net.junctions().size() >= 30);
  CHECK(net.fillets().size() >= 60);
  for (const FilletDef& f : net.fillets()) {
    CHECK(std::fabs(length(f.ta - f.c) - f.r) < 1e-2f);
    CHECK(std::fabs(length(f.tb - f.c) - f.r) < 1e-2f);
    // Tangent: the radius at each tangent point is square to its curb line.
    CHECK(std::fabs(dot(normalize(f.ta - f.c), f.da)) < 2e-2f);
    CHECK(std::fabs(dot(normalize(f.tb - f.c), f.db)) < 2e-2f);
  }
  for (const RoadDef& r : net.roads()) {
    const PathSample mid = pathAt(r.path, r.length() * 0.5f);
    CHECK(net.onAsphalt(mid.p));
  }
  for (const PackLot& lot : town().lots) CHECK(!net.onAsphalt({lot.x + lot.w * 0.5f, lot.z + lot.d * 0.5f}));
  CHECK(net.stopSigns.size() > 10);
}

TEST_CASE("roads: meshes are finite, outward-facing and get lighter with distance") {
  const RoadNetwork& net = network();
  Mesh lod[3];
  std::vector<SignSpot> lamps;
  for (int l = 0; l < 3; ++l) net.buildMesh(town(), l, lod[l], l == 0 ? &lamps : nullptr);
  for (int l = 0; l < 3; ++l) {
    CHECK(!lod[l].empty());
    CHECK(finite(lod[l]));
    CHECK(windingAgreement(lod[l]) > 0.995f);
  }
  CHECK(lod[0].triangles() > lod[1].triangles());
  CHECK(lod[1].triangles() > lod[2].triangles());
  CHECK(lamps.size() > 50);
  std::printf("  road triangles: %zu / %zu / %zu, lamps %zu\n", lod[0].triangles(), lod[1].triangles(), lod[2].triangles(), lamps.size());
  // Parts add up to the whole.
  size_t parts = 0;
  for (int p = 0; p < 4; ++p) { Mesh m; net.buildMesh(town(), 1, m, nullptr, p, 4); parts += m.triangles(); }
  CHECK(parts == lod[1].triangles());
}

TEST_CASE("terrain: flat where the town is, continuous hills beyond") {
  Terrain t;
  t.build(town(), network());
  for (const PackLot& lot : town().lots) CHECK(t.height(lot.x + lot.w * 0.5f, lot.z + lot.d * 0.5f) == 0.0f);
  for (const PackBuilding& b : town().buildings) CHECK(t.height(b.x, b.z) == 0.0f);
  CHECK(t.height(town().spawn.x, town().spawn.y) == 0.0f);
  float maxH = 0, maxStep = 0;
  for (float x = -1000; x < 1000; x += 2) {
    const float a = t.height(x, 600), b = t.height(x + 2, 600);
    maxH = std::max(maxH, std::fabs(a));
    maxStep = std::max(maxStep, std::fabs(b - a));
  }
  CHECK(maxH > 2.0f);
  CHECK(maxStep < 2.5f);
  Mesh m;
  t.chunkMesh(512, 512, 128, 4, m);
  CHECK(finite(m));
  CHECK(windingAgreement(m) > 0.99f);
  CHECK(t.splat().size() == size_t(Terrain::kSplatSize) * Terrain::kSplatSize * 4);
}

TEST_CASE("buildings: modular detail, outward-facing, three levels of detail") {
  const WorldPack& p = town();
  size_t total[3] = {0, 0, 0};
  for (const PackBuilding& b : p.buildings) {
    for (int l = 0; l < 3; ++l) {
      Mesh m;
      buildCommercial(b, l, m);
      CHECK(finite(m));
      total[l] += m.triangles();
      if (l == 0) CHECK(windingAgreement(m) > 0.97f);
      const Aabb box = m.bounds();
      CHECK(std::fabs(box.center().x - b.x) < b.w * 0.5f + 3);
      CHECK(std::fabs(box.center().z - b.z) < b.d * 0.5f + 3);
      CHECK(box.max.y <= b.h + 4.5f);
    }
  }
  CHECK(total[0] > total[1] * 3);
  CHECK(total[1] > total[2]);
  size_t houses[3] = {0, 0, 0};
  for (const PackLot& lot : p.lots) {
    for (int l = 0; l < 3; ++l) {
      Mesh m;
      buildHouse(lot, l, m);
      CHECK(finite(m));
      houses[l] += m.triangles();
      if (l == 0) CHECK(windingAgreement(m) > 0.97f);
      const Aabb box = m.bounds();
      CHECK(box.min.x >= lot.x - 1.0f && box.max.x <= lot.x + lot.w + 1.0f);
      CHECK(box.min.z >= lot.z - 1.0f && box.max.z <= lot.z + lot.d + 1.0f);
    }
  }
  CHECK(houses[0] > houses[1] && houses[1] > houses[2]);
  std::printf("  downtown triangles %zu / %zu / %zu, houses %zu / %zu / %zu\n", total[0], total[1], total[2], houses[0], houses[1], houses[2]);
}

TEST_CASE("props: trees and lamps stay off the streets") {
  Terrain t;
  t.build(town(), network());
  Mesh roads;
  std::vector<SignSpot> lamps;
  network().buildMesh(town(), 0, roads, &lamps);
  PropSet set;
  scatterProps(town(), network(), lamps, t, set);
  size_t trees = set.byKind[PropOak].size() + set.byKind[PropMaple].size() + set.byKind[PropConifer].size();
  CHECK(trees > 2000);
  for (PropKind k : {PropOak, PropMaple, PropConifer})
    for (const Instance& i : set.byKind[k]) CHECK(!network().onAsphalt({i.x, i.z}));
  CHECK(set.byKind[PropStreetLamp].size() == lamps.size());
  for (uint32_t k = 0; k < kFirstModelProp; ++k)
    for (int l = 0; l < kPropLods; ++l) {
      if (propLodDistance(PropKind(k), l) <= 0) continue;
      Mesh m;
      buildPropMesh(PropKind(k), l, m);
      CHECK(!m.empty() && finite(m));
    }
  std::printf("  trees %zu, fences %zu, lamps %zu\n", trees, set.byKind[PropFence].size(), lamps.size());
}

TEST_CASE("streaming: coarse view first, detail around the camera, within the frame budget") {
  World w;
  const std::vector<float> f = townPack();
  std::string error;
  REQUIRE(w.load(f.data(), f.size(), error));
  const Vec3 cam{town().spawn.x, 2, town().spawn.y};
  std::vector<ChunkMesh> ready;
  std::vector<std::pair<int, int>> released;
  int frames = 0;
  double worst = 0;
  while (frames < 2000) {
    ready.clear();
    w.update(cam, 4.0, ready, released);
    worst = std::max(worst, w.stats().lastStepMs);
    ++frames;
    if (w.stats().pending == 0) break;
  }
  CHECK(w.stats().pending == 0);
  CHECK(w.propsReady());
  int nearReady = 0;
  for (const Chunk& c : w.chunks()) if (w.lodFor(c, cam) == 0 && c.ready[0]) ++nearReady;
  CHECK(nearReady > 0);
  for (const Chunk& c : w.chunks()) CHECK(w.drawLod(c, cam) >= 0);
  std::printf("  frames %d, worst step %.1f ms\n", frames, worst);
  // Moving away releases the finest level.
  released.clear();
  ready.clear();
  w.update({900, 2, 900}, 1.0, ready, released);
  CHECK(!released.empty());
}

TEST_CASE("frustum culling") {
  const Mat4 view = Mat4::lookAt({0, 2, 0}, {0, 2, -10}, {0, 1, 0});
  const Mat4 proj = Mat4::perspectiveReverseZ(1.0f, 16.0f / 9.0f, 0.1f, 1000.0f);
  const Frustum fr = Frustum::fromViewProj(proj * view, true);
  Aabb ahead, behind, far;
  ahead.add({-1, 0, -21}); ahead.add({1, 3, -19});
  behind.add({-1, 0, 19}); behind.add({1, 3, 21});
  far.add({-1, 0, -1201}); far.add({1, 3, -1199});
  CHECK(fr.intersects(ahead));
  CHECK(!fr.intersects(behind));
  CHECK(!fr.intersects(far));
  const Vec3 p = (proj * view).point({0, 2, -0.1f});
  CHECK(std::fabs(p.z - 1) < 1e-3f);
}
