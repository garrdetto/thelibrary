#include "doc/Area.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iterator>

#include <clipper2/clipper.h>

#include <mapbox/earcut.hpp>

#include "doc/Polygon.h"

namespace hb::geom {

namespace {

constexpr double kScale = 100000.0;

Clipper2Lib::Paths64 toPaths(const std::vector<std::vector<glm::vec2>>& polygons) {
  Clipper2Lib::Paths64 out;
  for (const auto& polygon : polygons) {
    Clipper2Lib::Path64 path;
    for (const glm::vec2 p : polygon) path.emplace_back(std::llround(static_cast<double>(p.x) * kScale), std::llround(static_cast<double>(p.y) * kScale));
    out.push_back(std::move(path));
  }
  return out;
}

std::vector<glm::vec2> fromPath(const Clipper2Lib::Path64& path) {
  std::vector<glm::vec2> out;
  for (const auto& p : path) out.emplace_back(static_cast<float>(static_cast<double>(p.x) / kScale), static_cast<float>(static_cast<double>(p.y) / kScale));
  return out;
}

void collect(const Clipper2Lib::PolyPath64& node, std::vector<Region>& out) {
  for (const auto& outer : node) {
    Region region{fromPath(outer->Polygon())};
    for (const auto& hole : *outer) {
      region.push_back(fromPath(hole->Polygon()));
      collect(*hole, out);
    }
    if (std::abs(Clipper2Lib::Area(outer->Polygon())) >= 1e-4 * kScale * kScale) out.push_back(std::move(region));
  }
}

std::vector<Region> run(Clipper2Lib::ClipType type, const std::vector<std::vector<glm::vec2>>& a, const std::vector<std::vector<glm::vec2>>& b) {
  Clipper2Lib::Clipper64 clipper;
  // Every polygon counts as filled whichever way it runs.
  auto subject = toPaths(a);
  auto clip = toPaths(b);
  for (auto* paths : {&subject, &clip}) {
    for (auto& path : *paths) {
      if (!Clipper2Lib::IsPositive(path)) std::reverse(path.begin(), path.end());
    }
  }
  clipper.AddSubject(subject);
  if (!clip.empty()) clipper.AddClip(clip);
  Clipper2Lib::PolyTree64 tree;
  clipper.Execute(type, Clipper2Lib::FillRule::NonZero, tree);
  std::vector<Region> out;
  collect(tree, out);
  return out;
}

}

std::vector<Region> subtract(const std::vector<std::vector<glm::vec2>>& from, const std::vector<std::vector<glm::vec2>>& cut) { return run(Clipper2Lib::ClipType::Difference, from, cut); }
std::vector<Region> intersect(const std::vector<std::vector<glm::vec2>>& a, const std::vector<std::vector<glm::vec2>>& b) { return run(Clipper2Lib::ClipType::Intersection, a, b); }
std::vector<Region> unite(const std::vector<std::vector<glm::vec2>>& parts) { return run(Clipper2Lib::ClipType::Union, parts, {}); }

std::vector<std::vector<glm::vec2>> flatten(const std::vector<Region>& regions) {
  std::vector<std::vector<glm::vec2>> out;
  for (const Region& region : regions) {
    if (!region.empty()) out.push_back(region.front());
  }
  return out;
}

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
  for (size_t i = 0; i + 2 < indices.size(); i += 3) out.push_back({flat[indices[i]], flat[indices[i + 1]], flat[indices[i + 2]]});
  return out;
}

}
