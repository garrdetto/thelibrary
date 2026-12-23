#include "doc/Pool.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <iterator>
#include <map>
#include <utility>

#include <clipper2/clipper.h>
#include <glm/gtc/constants.hpp>
#include <mapbox/earcut.hpp>

#include "doc/ArchMesh.h"
#include "doc/Polygon.h"
#include "doc/Terrain.h"

namespace hb::pool {

using doc::Object;
using doc::PoolShape;
using arch::mesh::Builder;
using arch::mesh::kUp;

namespace {

constexpr float kPi = glm::pi<float>();
// Straight walls are cut this often, so their foot follows the floor; curves are cut this finely.
constexpr float kStraightStep = 0.5f;
constexpr float kCurveStep = 0.08f;
constexpr uint32_t kCoarseCurve = 8;
constexpr double kScale = 1e4;
// The floor and the water reach this far past the wall's face, out of sight behind it.
constexpr float kTuck = 0.02f;
// The walls reach this far below the floor, so the sloping floor's edge never shows a gap.
constexpr float kWallSink = 0.05f;
// A riser's top this deep is in the waterline tile, marking each step's edge.
constexpr float kNosingTile = 0.05f;
constexpr glm::vec3 kPoolLight(0.7f, 0.9f, 1.0f);

using Region = std::vector<std::vector<glm::vec2>>;

float cross2(glm::vec2 a, glm::vec2 b) { return a.x * b.y - a.y * b.x; }

Clipper2Lib::Path64 toPath(const std::vector<glm::vec2>& points) {
  Clipper2Lib::Path64 path;
  path.reserve(points.size());
  for (const glm::vec2 p : points) path.emplace_back(std::llround(static_cast<double>(p.x) * kScale), std::llround(static_cast<double>(p.y) * kScale));
  return path;
}

std::vector<glm::vec2> fromPath(const Clipper2Lib::Path64& path) {
  std::vector<glm::vec2> points;
  points.reserve(path.size());
  for (const auto& p : path) points.emplace_back(static_cast<float>(static_cast<double>(p.x) / kScale), static_cast<float>(static_cast<double>(p.y) / kScale));
  return points;
}

void collect(const Clipper2Lib::PolyPath64& node, std::vector<Region>& out) {
  for (const auto& outer : node) {
    if (std::abs(Clipper2Lib::Area(outer->Polygon())) < 1e-6 * kScale * kScale) continue;
    Region region{fromPath(outer->Polygon())};
    for (const auto& hole : *outer) {
      region.push_back(fromPath(hole->Polygon()));
      collect(*hole, out);
    }
    out.push_back(std::move(region));
  }
}

/** Closed areas (outlines with their holes) from paths. */
std::vector<Region> regions(const Clipper2Lib::Paths64& paths) {
  Clipper2Lib::Clipper64 clipper;
  clipper.AddSubject(paths);
  Clipper2Lib::PolyTree64 tree;
  clipper.Execute(Clipper2Lib::ClipType::Union, Clipper2Lib::FillRule::NonZero, tree);
  std::vector<Region> out;
  collect(tree, out);
  return out;
}

Clipper2Lib::Path64 box(float u0, float u1, float v0, float v1) { return toPath({{u0, v0}, {u1, v0}, {u1, v1}, {u0, v1}}); }

/** Triangles of a region (holes and all), in the pool's own frame. */
std::vector<std::array<glm::vec2, 3>> triangles(const Region& region) {
  using Point = std::array<double, 2>;
  std::vector<std::vector<Point>> rings;
  std::vector<glm::vec2> flat;
  for (const auto& loop : region) {
    std::vector<Point> ring;
    for (const glm::vec2 p : loop) {
      ring.push_back({p.x, p.y});
      flat.push_back(p);
    }
    rings.push_back(std::move(ring));
  }
  const std::vector<uint32_t> indices = mapbox::earcut<uint32_t>(rings);
  std::vector<std::array<glm::vec2, 3>> out;
  out.reserve(indices.size() / 3);
  for (size_t i = 0; i + 2 < indices.size(); i += 3) out.push_back({flat[indices[i]], flat[indices[i + 1]], flat[indices[i + 2]]});
  return out;
}

float distanceToLoop(glm::vec2 p, const std::vector<glm::vec2>& loop) {
  float best = 1e9f;
  for (size_t i = 0, n = loop.size(); i < n; ++i) {
    const glm::vec2 a = loop[i];
    const glm::vec2 b = loop[(i + 1) % n];
    const glm::vec2 ab = b - a;
    const float t = std::clamp(glm::dot(p - a, ab) / std::max(glm::dot(ab, ab), 1e-12f), 0.0f, 1.0f);
    best = std::min(best, glm::length(p - (a + ab * t)));
  }
  return best;
}

/** Points along a straight edge from a to b (a included, b not), cut at most `step` apart and at every given position along x. */
void straight(std::vector<OutlinePoint>& out, glm::vec2 a, glm::vec2 b, glm::vec2 normal, float step, const std::vector<float>& breaks) {
  const float length = glm::length(b - a);
  if (length < 1e-5f) return;
  std::vector<float> cuts;
  const int pieces = std::max(1, static_cast<int>(std::ceil(length / step)));
  for (int i = 0; i < pieces; ++i) cuts.push_back(static_cast<float>(i) / static_cast<float>(pieces));
  if (std::abs(b.x - a.x) > 1e-5f) {
    for (const float x : breaks) {
      const float t = (x - a.x) / (b.x - a.x);
      if (t > 1e-3f && t < 1.0f - 1e-3f) cuts.push_back(t);
    }
  }
  std::sort(cuts.begin(), cuts.end());
  for (size_t i = 0; i < cuts.size(); ++i) {
    if (i > 0 && cuts[i] - cuts[i - 1] < 1e-4f) continue;
    out.push_back({a + (b - a) * cuts[i], normal});
  }
}

/** Where the floor's slope begins and ends along the length. */
std::array<float, 2> slopeBreaks(const Object& pool) {
  const float length = pool.size.x;
  const float start = -0.5f * length + kShallowShare * length;
  return {start, start + doc::kPoolSlopeShare * length};
}

std::vector<OutlinePoint> rectangle(float hl, float hw, bool coarse, const std::vector<float>& breaks) {
  std::vector<OutlinePoint> out;
  const float step = coarse ? 1e9f : kStraightStep;
  const glm::vec2 corners[4] = {{-hl, -hw}, {hl, -hw}, {hl, hw}, {-hl, hw}};
  const glm::vec2 normals[4] = {{0.0f, -1.0f}, {1.0f, 0.0f}, {0.0f, 1.0f}, {-1.0f, 0.0f}};
  for (int i = 0; i < 4; ++i) {
    const glm::vec2 a = corners[i];
    const glm::vec2 b = corners[(i + 1) % 4];
    const size_t first = out.size();
    straight(out, a, b, normals[i], step, breaks);
    // Square corners: the corner point moves out along both sides at once.
    if (first < out.size()) out[first].out = normals[i] + normals[(i + 3) % 4];
  }
  return out;
}

std::vector<OutlinePoint> rounded(float hl, float hw, float radius, bool coarse, const std::vector<float>& breaks) {
  std::vector<OutlinePoint> out;
  const float r = std::clamp(radius, 0.01f, std::min(hl, hw));
  const float step = coarse ? 1e9f : kStraightStep;
  const uint32_t arc = coarse ? kCoarseCurve / 2 : std::max(3u, static_cast<uint32_t>(std::ceil(0.5f * kPi * r / kCurveStep)));
  // Corner centres counter-clockwise from the shallow end's −z corner, each followed by the straight side after it.
  const glm::vec2 centres[4] = {{-hl + r, -hw + r}, {hl - r, -hw + r}, {hl - r, hw - r}, {-hl + r, hw - r}};
  const float starts[4] = {kPi, 1.5f * kPi, 0.0f, 0.5f * kPi};
  const glm::vec2 normals[4] = {{0.0f, -1.0f}, {1.0f, 0.0f}, {0.0f, 1.0f}, {-1.0f, 0.0f}};
  for (int i = 0; i < 4; ++i) {
    for (uint32_t k = 0; k < arc; ++k) {
      const float angle = starts[i] + 0.5f * kPi * static_cast<float>(k) / static_cast<float>(arc);
      const glm::vec2 n(std::cos(angle), std::sin(angle));
      out.push_back({centres[i] + n * r, n});
    }
    const glm::vec2 from = centres[i] + normals[i] * r;
    const glm::vec2 to = centres[(i + 1) % 4] + normals[i] * r;
    straight(out, from, to, normals[i], step, breaks);
  }
  return out;
}

std::vector<OutlinePoint> smooth(const std::vector<glm::vec2>& points) {
  std::vector<OutlinePoint> out;
  const size_t n = points.size();
  out.reserve(n);
  for (size_t i = 0; i < n; ++i) {
    const glm::vec2 tangent = points[(i + 1) % n] - points[(i + n - 1) % n];
    const float length = glm::length(tangent);
    const glm::vec2 normal = length > 1e-8f ? glm::vec2(tangent.y, -tangent.x) / length : glm::vec2(0.0f);
    out.push_back({points[i], normal});
  }
  return out;
}

uint32_t curveCount(float hl, float hw, bool coarse) {
  if (coarse) return kCoarseCurve * 4;
  const float perimeter = kPi * (3.0f * (hl + hw) - std::sqrt((3.0f * hl + hw) * (hl + 3.0f * hw)));
  return std::clamp(static_cast<uint32_t>(std::ceil(perimeter / kCurveStep)), 48u, 480u);
}

std::vector<OutlinePoint> oval(float hl, float hw, bool coarse) {
  const uint32_t count = curveCount(hl, hw, coarse);
  std::vector<OutlinePoint> out;
  out.reserve(count);
  for (uint32_t i = 0; i < count; ++i) {
    const float t = -kPi + 2.0f * kPi * static_cast<float>(i) / static_cast<float>(count);
    const glm::vec2 p(hl * std::cos(t), hw * std::sin(t));
    out.push_back({p, glm::normalize(glm::vec2(std::cos(t) / hl, std::sin(t) / hw))});
  }
  return out;
}

/** A kidney: a narrower lobe at the shallow end, a wider one at the deep end, and a waist pinched in on its +z side. */
std::vector<OutlinePoint> kidney(float hl, float hw, bool coarse) {
  const uint32_t count = curveCount(hl, hw, coarse);
  std::vector<glm::vec2> raw;
  raw.reserve(count);
  glm::vec2 lo(1e9f);
  glm::vec2 hi(-1e9f);
  for (uint32_t i = 0; i < count; ++i) {
    const float t = -kPi + 2.0f * kPi * static_cast<float>(i) / static_cast<float>(count);
    const float x = std::cos(t);
    const float s = std::sin(t);
    const float z = s * (0.8f + 0.2f * x) - 0.45f * std::exp(-(x / 0.5f) * (x / 0.5f)) * std::pow(std::max(s, 0.0f), 1.5f);
    raw.emplace_back(x, z);
    lo = glm::min(lo, raw.back());
    hi = glm::max(hi, raw.back());
  }
  for (glm::vec2& p : raw) p = glm::vec2(-hl, -hw) + (p - lo) / (hi - lo) * glm::vec2(2.0f * hl, 2.0f * hw);
  return smooth(raw);
}

void addTriangle(MeshData& mesh, glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 normal, glm::vec2 ua, glm::vec2 ub, glm::vec2 uc) {
  const glm::vec3 face = glm::cross(b - a, c - a);
  if (glm::dot(face, face) < 1e-12f) return;
  if (glm::dot(face, normal) < 0.0f) {
    std::swap(b, c);
    std::swap(ub, uc);
  }
  const uint32_t base = static_cast<uint32_t>(mesh.vertices.size());
  mesh.vertices.push_back({a, normal, ua});
  mesh.vertices.push_back({b, normal, ub});
  mesh.vertices.push_back({c, normal, uc});
  mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2});
}

/** A wall's face between two points of a loop, from its tops down to its bottoms at each end. */
void face(Builder builder, glm::vec3 a, glm::vec3 b, float topA, float topB, float bottomA, float bottomB, glm::vec3 normal) {
  if (topA - bottomA < 1e-4f && topB - bottomB < 1e-4f) return;
  const glm::vec3 a0(a.x, bottomA, a.z), a1(a.x, topA, a.z), b0(b.x, bottomB, b.z), b1(b.x, topB, b.z);
  builder.triangle(a0, b0, b1, normal);
  builder.triangle(a0, b1, a1, normal);
}

glm::vec3 flatNormal(glm::vec2 edge) {
  const float length = glm::length(edge);
  return length > 1e-8f ? glm::vec3(edge.y / length, 0.0f, -edge.x / length) : glm::vec3(0.0f);
}

/** The pool's pieces as it is built: meshes by finish and how they are drawn. */
struct Pieces {
  std::map<std::pair<uint32_t, uint32_t>, MeshData> meshes;
  MeshData& operator()(uint32_t finish, Surface surface) { return meshes[{finish, static_cast<uint32_t>(surface)}]; }

  Geometry finish(float water) {
    Geometry geometry;
    for (auto& [key, mesh] : meshes) {
      if (mesh.empty()) continue;
      const auto surface = static_cast<Surface>(key.second);
      // Surfaces under the water carry the water's height, for the shader's light through the water and its caustics.
      if (surface == Surface::Underwater) {
        for (Vertex& vertex : mesh.vertices) vertex.uv = {water, 0.0f};
      }
      geometry.pieces.push_back({key.first, surface, std::move(mesh)});
    }
    return geometry;
  }
};

/** A tube along a polyline, with rings carried along it so it never twists. */
void tube(Builder builder, const std::vector<glm::vec3>& points, float radius) {
  constexpr int kSides = 8;
  if (points.size() < 2) return;
  std::vector<std::array<glm::vec3, kSides>> rings;
  glm::vec3 reference(0.0f);
  for (size_t i = 0; i < points.size(); ++i) {
    const glm::vec3 previous = points[i > 0 ? i - 1 : i];
    const glm::vec3 next = points[i + 1 < points.size() ? i + 1 : i];
    glm::vec3 along = next - previous;
    if (glm::dot(along, along) < 1e-12f) along = kUp;
    along = glm::normalize(along);
    if (i == 0) {
      reference = std::abs(along.y) < 0.9f ? glm::normalize(glm::cross(along, kUp)) : glm::vec3(1.0f, 0.0f, 0.0f);
    }
    reference = reference - along * glm::dot(reference, along);
    reference = glm::dot(reference, reference) > 1e-10f ? glm::normalize(reference) : glm::normalize(glm::cross(along, glm::vec3(0.0f, 0.0f, 1.0f)));
    const glm::vec3 other = glm::cross(along, reference);
    std::array<glm::vec3, kSides> ring{};
    for (int k = 0; k < kSides; ++k) {
      const float angle = 2.0f * kPi * static_cast<float>(k) / kSides;
      ring[k] = points[i] + (reference * std::cos(angle) + other * std::sin(angle)) * radius;
    }
    rings.push_back(ring);
  }
  for (size_t i = 0; i + 1 < rings.size(); ++i) {
    for (int k = 0; k < kSides; ++k) {
      const int j = (k + 1) % kSides;
      const glm::vec3 centre = (points[i] + points[i + 1]) * 0.5f;
      const glm::vec3 mid = (rings[i][k] + rings[i][j] + rings[i + 1][k] + rings[i + 1][j]) * 0.25f;
      const glm::vec3 normal = glm::normalize(mid - centre);
      builder.triangle(rings[i][k], rings[i + 1][k], rings[i + 1][j], normal);
      builder.triangle(rings[i][k], rings[i + 1][j], rings[i][j], normal);
    }
  }
}

/** The index of the outline point nearest a point in the pool's frame. */
size_t nearest(const std::vector<OutlinePoint>& outline, glm::vec2 target) {
  size_t best = 0;
  float bestDistance = 1e9f;
  for (size_t i = 0; i < outline.size(); ++i) {
    const float d = glm::length(outline[i].p - target);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return best;
}

/** The coping, its lip over the water and the shell under its outer edge down into the ground. */
void buildCoping(Pieces& pieces, const Object& pool, const Frame& f, const std::vector<OutlinePoint>& points, const doc::Lot* lot) {
  const float top = pool.position.y;
  const float under = top - kCopingThickness;
  const std::vector<glm::vec2> inner = offsetOutline(points, -kCopingLip);
  const std::vector<glm::vec2> wall = offsetOutline(points, 0.0f);
  const std::vector<glm::vec2> outer = offsetOutline(points, pool.overhang);
  const std::vector<glm::vec2> beam = offsetOutline(points, pool.overhang - kBeamReveal);
  Builder coping(pieces(pool.finish2, Surface::Plain));
  Builder shell(pieces(doc::defaultFinish("concrete"), Surface::Plain));
  const size_t n = points.size();
  for (size_t i = 0; i < n; ++i) {
    const size_t j = (i + 1) % n;
    coping.triangle(f.world(inner[i], top), f.world(inner[j], top), f.world(outer[j], top), kUp);
    coping.triangle(f.world(inner[i], top), f.world(outer[j], top), f.world(outer[i], top), kUp);
    const glm::vec3 outward = flatNormal(f.world(outer[j]) - f.world(outer[i]));
    face(coping, f.world(outer[i], 0.0f), f.world(outer[j], 0.0f), top, top, under, under, outward);
    face(coping, f.world(inner[i], 0.0f), f.world(inner[j], 0.0f), top, top, under, under, -flatNormal(f.world(inner[j]) - f.world(inner[i])));
    // The coping's underside: its lip over the water, and its edge past the shell.
    coping.triangle(f.world(inner[i], under), f.world(inner[j], under), f.world(wall[j], under), -kUp);
    coping.triangle(f.world(inner[i], under), f.world(wall[j], under), f.world(wall[i], under), -kUp);
    coping.triangle(f.world(beam[i], under), f.world(beam[j], under), f.world(outer[j], under), -kUp);
    coping.triangle(f.world(beam[i], under), f.world(outer[j], under), f.world(outer[i], under), -kUp);
    if (lot) {
      // The shell shows wherever the ground lies below the coping, and reaches down into it.
      const auto bottom = [&](glm::vec2 local) { return std::min(doc::groundHeight(*lot, f.world(local)) - 0.1f, under - 0.05f); };
      face(shell, f.world(beam[i], 0.0f), f.world(beam[j], 0.0f), under, under, bottom(beam[i]), bottom(beam[j]), flatNormal(f.world(beam[j]) - f.world(beam[i])));
    }
  }
}

/** The tile band, the walls down to the floor, and the floor. */
void buildShell(Pieces& pieces, const Object& pool, const Frame& f, const std::vector<OutlinePoint>& points) {
  const float top = pool.position.y;
  const float water = waterLevel(pool);
  const float under = top - kCopingThickness;
  const float tileFoot = water - kTileBelowWater;
  const std::vector<glm::vec2> wall = offsetOutline(points, 0.0f);
  Builder tile(pieces(pool.finish3, Surface::Underwater));
  Builder plaster(pieces(pool.finish, Surface::Underwater));
  const size_t n = points.size();
  for (size_t i = 0; i < n; ++i) {
    const size_t j = (i + 1) % n;
    const glm::vec3 inward = -flatNormal(f.world(wall[j]) - f.world(wall[i]));
    const glm::vec3 a = f.world(wall[i], 0.0f);
    const glm::vec3 b = f.world(wall[j], 0.0f);
    face(tile, a, b, under, under, tileFoot, tileFoot, inward);
    const float footA = water - depthAt(pool, wall[i].x) - kWallSink;
    const float footB = water - depthAt(pool, wall[j].x) - kWallSink;
    face(plaster, a, b, tileFoot, tileFoot, footA, footB, inward);
  }
  // The floor, in bands of one slope each so every triangle lies on the floor.
  const std::array<float, 2> breaks = slopeBreaks(pool);
  const float far = pool.size.x + 1.0f;
  const float side = pool.size.z + 1.0f;
  const Clipper2Lib::Paths64 floorOutline{toPath(offsetOutline(points, kTuck))};
  const std::array<std::array<float, 2>, 3> bands{{{-far, breaks[0]}, {breaks[0], breaks[1]}, {breaks[1], far}}};
  MeshData& floor = pieces(pool.finish, Surface::Underwater);
  for (const auto& band : bands) {
    if (band[1] - band[0] < 1e-4f) continue;
    const Clipper2Lib::Paths64 cut = Clipper2Lib::Intersect(floorOutline, {box(band[0], band[1], -side, side)}, Clipper2Lib::FillRule::NonZero);
    for (const Region& region : regions(cut)) {
      for (const auto& t : triangles(region)) {
        const glm::vec3 p0 = f.world(t[0], water - depthAt(pool, t[0].x));
        const glm::vec3 p1 = f.world(t[1], water - depthAt(pool, t[1].x));
        const glm::vec3 p2 = f.world(t[2], water - depthAt(pool, t[2].x));
        glm::vec3 normal = glm::cross(p1 - p0, p2 - p0);
        if (glm::dot(normal, normal) < 1e-12f) continue;
        normal = glm::normalize(normal);
        if (normal.y < 0.0f) normal = -normal;
        Builder(floor).triangle(p0, p1, p2, normal);
      }
    }
  }
}

/** A step's area in the pool's frame: the shallow end's wall back to `reach`, as wide as the steps. */
std::vector<Region> stepArea(const Object& pool, const std::vector<OutlinePoint>& points, float reach) {
  const float half = 0.5f * pool.a.y;
  const float start = -0.5f * pool.size.x - 1.0f;
  return regions(Clipper2Lib::Intersect({toPath(offsetOutline(points, 0.0f))}, {box(start, -0.5f * pool.size.x + reach, -half, half)},
    Clipper2Lib::FillRule::NonZero));
}

Clipper2Lib::Paths64 pathsOf(const std::vector<Region>& areas) {
  Clipper2Lib::Paths64 out;
  for (const Region& region : areas) {
    for (const auto& loop : region) out.push_back(toPath(loop));
  }
  return out;
}

/** Entry steps across the shallow end, with their edges in the waterline tile. Returns each step's tread area and height. */
std::vector<std::pair<Clipper2Lib::Paths64, float>> buildSteps(Pieces& pieces, const Object& pool, const Frame& f, const std::vector<OutlinePoint>& points) {
  std::vector<std::pair<Clipper2Lib::Paths64, float>> treads;
  const Steps s = steps(pool);
  if (s.count <= 0) return treads;
  const float water = waterLevel(pool);
  const float floor = water - depthAt(pool, -0.5f * pool.size.x);
  const std::vector<glm::vec2> wall = offsetOutline(points, 0.0f);
  Builder plaster(pieces(pool.finish, Surface::Underwater));
  Builder tile(pieces(pool.finish3, Surface::Underwater));
  std::vector<Clipper2Lib::Paths64> areas;
  // Step k (1 the lowest) stands k rises up and reaches (count − k + 1) treads out from the shallow end's wall.
  for (int k = 1; k <= s.count; ++k) areas.push_back(pathsOf(stepArea(pool, points, static_cast<float>(s.count - k + 1) * s.tread)));
  for (int k = 1; k <= s.count; ++k) {
    const float height = floor + static_cast<float>(k) * s.rise;
    const float below = floor + static_cast<float>(k - 1) * s.rise;
    const Clipper2Lib::Paths64& area = areas[k - 1];
    const Clipper2Lib::Paths64 visible = k < s.count ? Clipper2Lib::Difference(area, areas[k], Clipper2Lib::FillRule::NonZero) : area;
    for (const Region& region : regions(visible)) {
      for (const auto& t : triangles(region)) plaster.triangle(f.world(t[0], height), f.world(t[1], height), f.world(t[2], height), kUp);
    }
    treads.push_back({visible, height});
    // The step's front and sides (not where it meets the pool's wall), down to the step below.
    for (const Region& region : regions(area)) {
      for (size_t r = 0; r < region.size(); ++r) {
        const auto& loop = region[r];
        // Faces point away from the step: out of its outline, into its holes, whichever way each loop runs.
        const bool counterClockwise = geom::signedArea(loop) >= 0.0f;
        const float sign = (r == 0) == counterClockwise ? 1.0f : -1.0f;
        for (size_t i = 0, n = loop.size(); i < n; ++i) {
          const glm::vec2 a = loop[i];
          const glm::vec2 b = loop[(i + 1) % n];
          if (glm::length(b - a) < 1e-4f || distanceToLoop((a + b) * 0.5f, wall) < 0.003f) continue;
          const glm::vec3 normal = flatNormal(f.world(b) - f.world(a)) * sign;
          const float nosing = std::max(height - kNosingTile, below);
          face(tile, f.world(a, 0.0f), f.world(b, 0.0f), height, height, nosing, nosing, normal);
          face(plaster, f.world(a, 0.0f), f.world(b, 0.0f), nosing, nosing, below, below, normal);
        }
      }
    }
  }
  return treads;
}

/** The water's surface, carrying in u how deep the water is under each point. */
void buildWater(Pieces& pieces, const Object& pool, const Frame& f, const std::vector<OutlinePoint>& points,
  const std::vector<std::pair<Clipper2Lib::Paths64, float>>& treads) {
  const float water = waterLevel(pool);
  MeshData& surface = pieces(kWaterFinish, Surface::Water);
  const auto emit = [&](const Region& region, const auto& depthOf) {
    for (const auto& t : triangles(region)) {
      addTriangle(surface, f.world(t[0], water), f.world(t[1], water), f.world(t[2], water), kUp, {depthOf(t[0]), 0.0f}, {depthOf(t[1]), 0.0f},
        {depthOf(t[2]), 0.0f});
    }
  };
  const Clipper2Lib::Paths64 outline{toPath(offsetOutline(points, kTuck))};
  Clipper2Lib::Paths64 stepped;
  for (const auto& tread : treads) stepped.insert(stepped.end(), tread.first.begin(), tread.first.end());
  const Clipper2Lib::Paths64 open = stepped.empty() ? outline : Clipper2Lib::Difference(outline, stepped, Clipper2Lib::FillRule::NonZero);
  const std::array<float, 2> breaks = slopeBreaks(pool);
  const float far = pool.size.x + 1.0f;
  const float side = pool.size.z + 1.0f;
  const std::array<std::array<float, 2>, 3> bands{{{-far, breaks[0]}, {breaks[0], breaks[1]}, {breaks[1], far}}};
  for (const auto& band : bands) {
    if (band[1] - band[0] < 1e-4f) continue;
    const Clipper2Lib::Paths64 cut = Clipper2Lib::Intersect(open, {box(band[0], band[1], -side, side)}, Clipper2Lib::FillRule::NonZero);
    for (const Region& region : regions(cut)) emit(region, [&](glm::vec2 p) { return depthAt(pool, p.x); });
  }
  for (const auto& tread : treads) {
    const float depth = std::max(water - tread.second, 0.0f);
    for (const Region& region : regions(tread.first)) emit(region, [depth](glm::vec2) { return depth; });
  }
}

/** Underwater lights in the deep end's wall: a glowing lens in a steel ring, and the light it throws. */
void buildLights(Pieces& pieces, Geometry& lights, const Object& pool, const Frame& f, const std::vector<OutlinePoint>& points) {
  const float water = waterLevel(pool);
  const float hl = 0.5f * pool.size.x;
  const float hw = 0.5f * pool.size.z;
  std::vector<glm::vec2> targets;
  if (pool.size.x >= 7.0f && pool.size.z >= 3.0f) targets = {{hl, -0.5f * hw}, {hl, 0.5f * hw}};
  else targets = {{hl, 0.0f}};
  MeshData& lens = pieces(kPoolLampFinish, Surface::Plain);
  Builder trim(pieces(doc::defaultFinish("metal-steel"), Surface::Underwater));
  const size_t n = points.size();
  for (const glm::vec2 target : targets) {
    const size_t i = nearest(points, target);
    const glm::vec2 p = points[i].p;
    const glm::vec2 along = points[(i + 1) % n].p - points[(i + n - 1) % n].p;
    if (glm::dot(along, along) < 1e-10f) continue;
    const glm::vec3 inward = -flatNormal(f.world(points[(i + 1) % n].p) - f.world(points[(i + n - 1) % n].p));
    const glm::vec3 tangent = glm::normalize(glm::cross(kUp, inward));
    const float depth = std::min(kLightDepth, depthAt(pool, p.x) - 0.25f);
    if (depth < 0.2f) continue;
    const glm::vec3 centre = f.world(p, water - depth);
    constexpr int kSides = 16;
    const auto rim = [&](float radius, int k, float lift) {
      const float angle = 2.0f * kPi * static_cast<float>(k) / kSides;
      return centre + inward * lift + (tangent * std::cos(angle) + kUp * std::sin(angle)) * radius;
    };
    for (int k = 0; k < kSides; ++k) {
      addTriangle(lens, centre + inward * 0.012f, rim(kLensRadius, k, 0.012f), rim(kLensRadius, k + 1, 0.012f), inward, {}, {}, {});
      trim.triangle(rim(kLensRadius, k, 0.01f), rim(kLensRadius, k + 1, 0.01f), rim(kLensRadius + 0.035f, k + 1, 0.006f), inward);
      trim.triangle(rim(kLensRadius, k, 0.01f), rim(kLensRadius + 0.035f, k + 1, 0.006f), rim(kLensRadius + 0.035f, k, 0.006f), inward);
    }
    lights.lights.push_back({centre + inward * 0.25f, kPoolLight, 0.5f, 6.0f});
  }
}

/** A steel ladder near the deep end: two rails over the coping and down into the water, with treads between them. */
void buildLadder(Pieces& pieces, const Object& pool, const Frame& f, const std::vector<OutlinePoint>& points) {
  const float top = pool.position.y;
  const float water = waterLevel(pool);
  const float hl = 0.5f * pool.size.x;
  const float hw = 0.5f * pool.size.z;
  const size_t n = points.size();
  const size_t i = nearest(points, {hl - std::min(1.0f, 0.25f * pool.size.x), -hw});
  const glm::vec2 p = points[i].p;
  const glm::vec2 along = points[(i + 1) % n].p - points[(i + n - 1) % n].p;
  if (glm::dot(along, along) < 1e-10f) return;
  const glm::vec2 t = glm::normalize(along);
  const glm::vec2 out(t.y, -t.x);
  const float bottom = std::max(water - 1.05f, water - depthAt(pool, p.x) + 0.1f);
  Builder steel(pieces(doc::defaultFinish("metal-steel"), Surface::Underwater));
  const auto at = [&](float offset, float side, float y) { return f.world(p + out * offset + t * side, y); };
  for (const float side : {-0.25f, 0.25f}) {
    std::vector<glm::vec3> rail{at(0.34f, side, top), at(0.34f, side, top + 0.45f)};
    for (int k = 1; k <= 8; ++k) {
      const float angle = kPi * static_cast<float>(k) / 8.0f;
      rail.push_back(at(0.11f + 0.23f * std::cos(angle), side, top + 0.45f + 0.23f * std::sin(angle)));
    }
    rail.push_back(at(-0.12f, side, bottom));
    tube(steel, rail, 0.024f);
  }
  const glm::vec3 axisU(t.x, 0.0f, t.y);
  const glm::vec3 axisW(out.x, 0.0f, out.y);
  const glm::vec3 origin = f.world(p, 0.0f);
  for (const float depth : {0.3f, 0.6f, 0.9f}) {
    const float y = water - depth;
    if (y < bottom + 0.05f) break;
    steel.box(origin, axisU, axisW, {-0.25f, y - 0.03f, -0.17f}, {0.25f, y, -0.07f});
  }
}

}

Frame frame(const Object& pool) {
  Frame f;
  const float yaw = glm::radians(pool.yawDegrees);
  f.x = {std::cos(yaw), -std::sin(yaw)};
  f.z = {std::sin(yaw), std::cos(yaw)};
  f.centre = {pool.position.x, pool.position.z};
  return f;
}

float waterLevel(const Object& pool) { return pool.position.y - kWaterDrop; }

float depthAt(const Object& pool, float u) {
  const std::array<float, 2> breaks = slopeBreaks(pool);
  if (u <= breaks[0]) return pool.thickness;
  if (u >= breaks[1]) return pool.pitch;
  const float t = (u - breaks[0]) / std::max(breaks[1] - breaks[0], 1e-6f);
  return pool.thickness + (pool.pitch - pool.thickness) * t;
}

std::vector<OutlinePoint> outline(const Object& pool, bool coarse) {
  const float hl = 0.5f * pool.size.x;
  const float hw = 0.5f * pool.size.z;
  const std::array<float, 2> b = slopeBreaks(pool);
  const std::vector<float> breaks{b[0], b[1]};
  std::vector<OutlinePoint> out;
  switch (static_cast<PoolShape>(pool.style)) {
    case PoolShape::Rounded: out = rounded(hl, hw, pool.a.x, coarse, breaks); break;
    case PoolShape::Oval: out = oval(hl, hw, coarse); break;
    case PoolShape::Kidney: out = kidney(hl, hw, coarse); break;
    case PoolShape::Rectangle:
    default: out = rectangle(hl, hw, coarse, breaks); break;
  }
  return out;
}

std::vector<glm::vec2> offsetOutline(const std::vector<OutlinePoint>& outline, float offset) {
  std::vector<glm::vec2> out;
  out.reserve(outline.size());
  for (const OutlinePoint& point : outline) out.push_back(point.p + point.out * offset);
  return out;
}

std::vector<glm::vec2> digOutline(const Object& pool) {
  const Frame f = frame(pool);
  std::vector<glm::vec2> out = offsetOutline(outline(pool), kDigReach);
  for (glm::vec2& p : out) p = f.world(p);
  return out;
}

std::vector<glm::vec2> footprint(const Object& pool) {
  const Frame f = frame(pool);
  std::vector<glm::vec2> out = offsetOutline(outline(pool), pool.overhang);
  for (glm::vec2& p : out) p = f.world(p);
  return out;
}

Steps steps(const Object& pool) {
  Steps s;
  if (!(pool.flags & doc::kPoolSteps)) return s;
  // From the shallow end's floor up to the coping: the last rise is out onto the coping.
  const float height = pool.thickness + kWaterDrop;
  const int risers = std::max(1, static_cast<int>(std::ceil(height / kMaxStepRise - 1e-4f)));
  const int count = risers - 1;
  if (count <= 0) return s;
  const float tread = std::min(kStepTread, kShallowShare * pool.size.x / static_cast<float>(count));
  if (tread < kMinTread) return s;
  s.count = count;
  s.rise = height / static_cast<float>(risers);
  s.tread = tread;
  return s;
}

Geometry build(const Object& pool, const doc::Lot& lot) {
  const Frame f = frame(pool);
  const std::vector<OutlinePoint> points = outline(pool);
  Pieces pieces;
  buildCoping(pieces, pool, f, points, &lot);
  buildShell(pieces, pool, f, points);
  const auto treads = buildSteps(pieces, pool, f, points);
  buildWater(pieces, pool, f, points, treads);
  Geometry lights;
  if (pool.flags & doc::kPoolLights) buildLights(pieces, lights, pool, f, points);
  if (pool.flags & doc::kPoolLadder) buildLadder(pieces, pool, f, points);
  Geometry geometry = pieces.finish(waterLevel(pool));
  geometry.lights = std::move(lights.lights);
  return geometry;
}

Geometry buildSimple(const Object& pool) {
  const Frame f = frame(pool);
  const std::vector<OutlinePoint> points = outline(pool, true);
  Pieces pieces;
  buildCoping(pieces, pool, f, points, nullptr);
  buildShell(pieces, pool, f, points);
  buildWater(pieces, pool, f, points, {});
  return pieces.finish(waterLevel(pool));
}

}
