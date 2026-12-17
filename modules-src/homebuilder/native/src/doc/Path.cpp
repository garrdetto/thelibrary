#include "doc/Path.h"

#include <algorithm>
#include <array>
#include <cmath>

#include <glm/gtc/constants.hpp>

#include "doc/Terrain.h"

namespace hb::path {

using doc::Object;

namespace {

constexpr float kJoin = 0.02f;

glm::vec2 rotate(glm::vec2 v, float angle) {
  const float c = std::cos(angle);
  const float s = std::sin(angle);
  return {v.x * c - v.y * s, v.x * s + v.y * c};
}

glm::vec2 leftOf(glm::vec2 t) { return {-t.y, t.x}; }

float cross(glm::vec2 a, glm::vec2 b) { return a.x * b.y - a.y * b.x; }

/** A path's centreline: a straight run from a to b, or the circular arc through them that bulges `bend` to the chord's left. */
struct Arc {
  bool straight = true;
  glm::vec2 a{0.0f};
  glm::vec2 b{0.0f};
  glm::vec2 centre{0.0f};
  glm::vec2 start{0.0f};
  float radius = 0.0f;
  float sweep = 0.0f;
  float turn = 1.0f;
  float length = 0.0f;

  glm::vec2 at(float t) const {
    if (straight) return a + (b - a) * t;
    return centre + rotate(start, turn * sweep * t);
  }
  glm::vec2 tangent(float t) const {
    if (straight) {
      const glm::vec2 chord = b - a;
      const float l = glm::length(chord);
      return l > 1e-6f ? chord / l : glm::vec2(1.0f, 0.0f);
    }
    return glm::normalize(leftOf(rotate(start, turn * sweep * t)) * turn);
  }
};

Arc arcOf(const Object& path) {
  Arc arc;
  arc.a = path.a;
  arc.b = path.b;
  const glm::vec2 chord = path.b - path.a;
  const float length = glm::length(chord);
  arc.length = length;
  const float bend = std::clamp(path.pitch, -0.5f * length, 0.5f * length);
  if (length < 1e-4f || std::abs(bend) < 1e-3f) return arc;
  const float sag = std::abs(bend);
  const glm::vec2 normal = leftOf(chord / length);
  arc.straight = false;
  arc.radius = (0.25f * length * length + sag * sag) / (2.0f * sag);
  arc.centre = (path.a + path.b) * 0.5f - normal * (bend > 0.0f ? 1.0f : -1.0f) * (arc.radius - sag);
  arc.start = path.a - arc.centre;
  arc.sweep = 2.0f * std::asin(std::min(1.0f, length / (2.0f * arc.radius)));
  const glm::vec2 end = path.b - arc.centre;
  arc.turn = glm::length(rotate(arc.start, arc.sweep) - end) <= glm::length(rotate(arc.start, -arc.sweep) - end) ? 1.0f : -1.0f;
  arc.length = arc.radius * arc.sweep;
  return arc;
}

/** Where along the path a point projects (0 at a, 1 at b; outside 0..1 past the ends), and how far it is from the centreline. */
std::pair<float, float> project(const Arc& arc, glm::vec2 point) {
  if (arc.straight) {
    const glm::vec2 chord = arc.b - arc.a;
    const float l2 = glm::dot(chord, chord);
    const float t = l2 > 1e-12f ? glm::dot(point - arc.a, chord) / l2 : 0.0f;
    return {t, glm::length(point - (arc.a + chord * t))};
  }
  const glm::vec2 v = point - arc.centre;
  float angle = std::atan2(cross(arc.start, v), glm::dot(arc.start, v)) * arc.turn;
  // Angles past the end run on toward 2π; split the gap so points behind the start come out negative.
  const float gap = glm::two_pi<float>() - arc.sweep;
  if (angle < 0.0f) angle += glm::two_pi<float>();
  if (angle > arc.sweep + 0.5f * gap) angle -= glm::two_pi<float>();
  return {angle / arc.sweep, std::abs(glm::length(v) - arc.radius)};
}

glm::vec3 groundNormal(const doc::Lot& lot, glm::vec2 p) {
  constexpr float e = 0.1f;
  const float hx = doc::groundHeight(lot, p + glm::vec2(e, 0.0f)) - doc::groundHeight(lot, p - glm::vec2(e, 0.0f));
  const float hz = doc::groundHeight(lot, p + glm::vec2(0.0f, e)) - doc::groundHeight(lot, p - glm::vec2(0.0f, e));
  return glm::normalize(glm::vec3(-hx / (2.0f * e), 1.0f, -hz / (2.0f * e)));
}

class Builder {
public:
  explicit Builder(MeshData& mesh) : mesh_(mesh) {}

  uint32_t vertex(glm::vec3 p, glm::vec3 n) {
    mesh_.vertices.push_back({p, n, glm::vec2(0.0f)});
    return static_cast<uint32_t>(mesh_.vertices.size() - 1);
  }

  /** A triangle of shared vertices, wound so its face points along `outward`. */
  void triangle(uint32_t a, uint32_t b, uint32_t c, glm::vec3 outward) {
    const glm::vec3& pa = mesh_.vertices[a].position;
    const glm::vec3 face = glm::cross(mesh_.vertices[b].position - pa, mesh_.vertices[c].position - pa);
    if (glm::dot(face, face) < 1e-14f) return;
    if (glm::dot(face, outward) < 0.0f) std::swap(b, c);
    mesh_.indices.insert(mesh_.indices.end(), {a, b, c});
  }

  /** A flat quad of its own vertices facing `outward`. */
  void quad(glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d, glm::vec3 outward) {
    glm::vec3 face = glm::cross(b - a, c - a) + glm::cross(c - a, d - a);
    const float area = glm::length(face);
    if (area < 1e-9f) return;
    glm::vec3 normal = face / area;
    if (glm::dot(normal, outward) < 0.0f) normal = -normal;
    const uint32_t i0 = vertex(a, normal);
    const uint32_t i1 = vertex(b, normal);
    const uint32_t i2 = vertex(c, normal);
    const uint32_t i3 = vertex(d, normal);
    triangle(i0, i1, i2, normal);
    triangle(i0, i2, i3, normal);
  }

private:
  MeshData& mesh_;
};

glm::vec3 at(glm::vec2 p, float y) { return {p.x, y, p.y}; }
glm::vec3 flat(glm::vec2 v) { return {v.x, 0.0f, v.y}; }

struct Edging {
  float inner = 0.0f;
  float outer = 0.0f;
  float raise = 0.0f;
  bool curb = false;
};

}

float maxBend(float length, float width) {
  const float half = 0.5f * length;
  const float minRadius = 0.5f * width;
  if (half >= minRadius) return half;
  return minRadius - std::sqrt(std::max(0.0f, minRadius * minRadius - half * half));
}

Centreline centreline(const Object& path, float step) {
  const Arc arc = arcOf(path);
  int count = std::max(1, static_cast<int>(std::ceil(arc.length / std::max(step, 0.01f))));
  if (!arc.straight) count = std::max(count, static_cast<int>(std::ceil(arc.sweep / kMaxTurn)));
  count = std::min(count, 4096);
  Centreline line;
  line.length = arc.length;
  line.points.reserve(count + 1);
  line.tangents.reserve(count + 1);
  for (int i = 0; i <= count; ++i) {
    const float t = static_cast<float>(i) / static_cast<float>(count);
    line.points.push_back(i == 0 ? path.a : i == count ? path.b : arc.at(t));
    line.tangents.push_back(arc.tangent(t));
  }
  return line;
}

float distanceToCentreline(const Object& path, glm::vec2 point) {
  const Arc arc = arcOf(path);
  const auto [t, across] = project(arc, point);
  if (t >= 0.0f && t <= 1.0f) return across;
  return std::min(glm::length(point - path.a), glm::length(point - path.b));
}

bool covers(const Object& path, glm::vec2 point, float margin) {
  const Arc arc = arcOf(path);
  const auto [t, across] = project(arc, point);
  return t >= 0.0f && t <= 1.0f && across < 0.5f * path.thickness - margin;
}

float surfaceHeight(const doc::Lot& lot, uint32_t finish, glm::vec2 point) {
  return doc::groundHeight(lot, point) + kLift + static_cast<float>(finish % 4) * kFinishStep;
}

Context context(const Object& path, const std::vector<const Object*>& paths) {
  Context out;
  const auto bounds = [](const Object& p) {
    const float reach = 0.5f * p.thickness + kCurbWidth + std::abs(p.pitch) + 0.05f;
    return glm::vec4(std::min(p.a.x, p.b.x) - reach, std::min(p.a.y, p.b.y) - reach, std::max(p.a.x, p.b.x) + reach, std::max(p.a.y, p.b.y) + reach);
  };
  const glm::vec4 mine = bounds(path);
  for (const Object* other : paths) {
    if (other->id == path.id) continue;
    const glm::vec4 theirs = bounds(*other);
    if (theirs.x > mine.z || theirs.z < mine.x || theirs.y > mine.w || theirs.w < mine.y) continue;
    out.neighbours.push_back(other);
    const Arc arc = arcOf(*other);
    for (const bool otherB : {false, true}) {
      const glm::vec2 end = otherB ? other->b : other->a;
      const glm::vec2 away = otherB ? -arc.tangent(1.0f) : arc.tangent(0.0f);
      if (glm::length(end - path.a) <= kJoin) {
        out.joinedA = true;
        out.awayA.push_back(away);
        if (other->id < path.id) out.rimA = false;
      }
      if (glm::length(end - path.b) <= kJoin) {
        out.joinedB = true;
        out.awayB.push_back(away);
        if (other->id < path.id) out.rimB = false;
      }
    }
  }
  return out;
}

Geometry build(const Object& path, const Context& context, const doc::Lot& lot, bool coarse) {
  Geometry geometry;
  const float width = path.thickness;
  const float half = 0.5f * width;
  const Centreline line = centreline(path, coarse ? 2.0f : kStep);
  const auto top = [&](glm::vec2 p) { return surfaceHeight(lot, path.finish, p); };
  const auto bottom = [&](glm::vec2 p) { return doc::groundHeight(lot, p) - kSkirt; };

  MeshData surface;
  Builder paving(surface);
  const int across = coarse ? 2 : std::max(2, static_cast<int>(std::ceil(width / kAcross)) + 1);
  const int rows = static_cast<int>(line.points.size());
  const auto offsetPoint = [&](int row, float u) { return line.points[row] + leftOf(line.tangents[row]) * u; };
  for (int i = 0; i < rows; ++i) {
    for (int j = 0; j < across; ++j) {
      const glm::vec2 p = offsetPoint(i, -half + width * static_cast<float>(j) / static_cast<float>(across - 1));
      paving.vertex(at(p, top(p)), groundNormal(lot, p));
    }
  }
  const glm::vec3 up(0.0f, 1.0f, 0.0f);
  for (int i = 0; i + 1 < rows; ++i) {
    for (int j = 0; j + 1 < across; ++j) {
      const uint32_t v00 = static_cast<uint32_t>(i * across + j);
      const uint32_t v10 = v00 + static_cast<uint32_t>(across);
      paving.triangle(v00, v10, v10 + 1, up);
      paving.triangle(v00, v10 + 1, v00 + 1, up);
    }
  }
  // The long sides reach down into the ground.
  for (const float side : {-1.0f, 1.0f}) {
    for (int i = 0; i + 1 < rows; ++i) {
      const glm::vec2 p = offsetPoint(i, side * half);
      const glm::vec2 q = offsetPoint(i + 1, side * half);
      const glm::vec3 out = flat(leftOf(line.tangents[i] + line.tangents[i + 1]) * side);
      paving.quad(at(p, top(p)), at(q, top(q)), at(q, bottom(q)), at(p, bottom(p)), out);
    }
  }
  // Ends: square where the path stops, a half circle where it joins another (so bends and branches meet round).
  for (const bool endB : {false, true}) {
    const int row = endB ? rows - 1 : 0;
    const glm::vec2 centre = line.points[row];
    const glm::vec2 out = endB ? line.tangents[row] : -line.tangents[row];
    const bool joined = endB ? context.joinedB : context.joinedA;
    if (!joined || coarse) {
      for (int j = 0; j + 1 < across; ++j) {
        const glm::vec2 p = offsetPoint(row, -half + width * static_cast<float>(j) / static_cast<float>(across - 1));
        const glm::vec2 q = offsetPoint(row, -half + width * static_cast<float>(j + 1) / static_cast<float>(across - 1));
        paving.quad(at(p, top(p)), at(q, top(q)), at(q, bottom(q)), at(p, bottom(p)), flat(out));
      }
      continue;
    }
    const glm::vec2 side = leftOf(out);
    const int rings = std::max(1, static_cast<int>(std::ceil(half / kAcross)));
    const int spokes = std::clamp(static_cast<int>(std::ceil(glm::pi<float>() * half / kStep)), 8, 64);
    const auto rim = [&](int spoke) {
      const float angle = -glm::half_pi<float>() + glm::pi<float>() * static_cast<float>(spoke) / static_cast<float>(spokes);
      return out * std::cos(angle) + side * std::sin(angle);
    };
    // Only the spokes no other path at the joint runs over (and the one across the boundary, so the wedge is closed): the rest would
    // lie on that path's paving and flicker against it.
    const std::vector<glm::vec2>& away = endB ? context.awayB : context.awayA;
    std::vector<bool> open(spokes + 1);
    for (int spoke = 0; spoke <= spokes; ++spoke) {
      open[spoke] = std::all_of(away.begin(), away.end(), [&](glm::vec2 other) { return glm::dot(rim(spoke), other) < 0.02f; });
    }
    std::vector<bool> fill(spokes, false);
    for (int spoke = 0; spoke < spokes; ++spoke) {
      fill[spoke] = open[spoke] || open[spoke + 1];
    }
    const uint32_t middle = paving.vertex(at(centre, top(centre)), groundNormal(lot, centre));
    std::vector<uint32_t> previous;
    for (int ring = 1; ring <= rings; ++ring) {
      std::vector<uint32_t> current;
      const float radius = half * static_cast<float>(ring) / static_cast<float>(rings);
      for (int spoke = 0; spoke <= spokes; ++spoke) {
        const bool used = (spoke < spokes && fill[spoke]) || (spoke > 0 && fill[spoke - 1]);
        const glm::vec2 p = centre + rim(spoke) * radius;
        current.push_back(used ? paving.vertex(at(p, top(p)), groundNormal(lot, p)) : 0u);
      }
      for (int spoke = 0; spoke < spokes; ++spoke) {
        if (!fill[spoke]) continue;
        if (ring == 1) {
          paving.triangle(middle, current[spoke], current[spoke + 1], up);
        } else {
          paving.triangle(previous[spoke], current[spoke], current[spoke + 1], up);
          paving.triangle(previous[spoke], current[spoke + 1], previous[spoke + 1], up);
        }
      }
      previous = std::move(current);
    }
    for (int spoke = 0; spoke < spokes; ++spoke) {
      if (!fill[spoke]) continue;
      const glm::vec2 p = centre + rim(spoke) * half;
      const glm::vec2 q = centre + rim(spoke + 1) * half;
      paving.quad(at(p, top(p)), at(q, top(q)), at(q, bottom(q)), at(p, bottom(p)), flat(rim(spoke) + rim(spoke + 1)));
    }
  }
  geometry.meshes.emplace_back(path.finish, std::move(surface));

  const auto edgingKind = static_cast<doc::PathEdging>(path.style);
  if (coarse || edgingKind == doc::PathEdging::None || context.neighbours.size() > kMaxNeighbours) return geometry;
  Edging edging;
  if (edgingKind == doc::PathEdging::Curb) {
    edging = {half, half + kCurbWidth, kCurbHeight, true};
  } else {
    if (width < 2.0f * kBorderWidth + 0.1f) return geometry;
    edging = {half - kBorderWidth, half, kBorderLift, false};
  }
  // Edging is left out wherever it would lie on another path's paving, so it runs around bends and stops at branches.
  const auto blocked = [&](glm::vec2 p) {
    for (const Object* other : context.neighbours) {
      if (covers(*other, p, 0.005f)) return true;
    }
    return false;
  };
  MeshData edges;
  Builder edge(edges);
  const auto edgeTop = [&](glm::vec2 p) { return top(p) + edging.raise; };
  // One piece of edging between two cross-sections (inner point, outer point), with its sides and, when asked, its end faces.
  const auto piece = [&](glm::vec2 i0, glm::vec2 o0, glm::vec2 i1, glm::vec2 o1, bool capStart, bool capEnd) {
    edge.quad(at(i0, edgeTop(i0)), at(o0, edgeTop(o0)), at(o1, edgeTop(o1)), at(i1, edgeTop(i1)), up);
    if (!edging.curb) return;
    const glm::vec3 inward = flat(i0 + i1 - o0 - o1);
    edge.quad(at(i0, edgeTop(i0)), at(i1, edgeTop(i1)), at(i1, top(i1)), at(i0, top(i0)), inward);
    edge.quad(at(o0, edgeTop(o0)), at(o1, edgeTop(o1)), at(o1, bottom(o1)), at(o0, bottom(o0)), -inward);
    if (capStart) edge.quad(at(i0, edgeTop(i0)), at(o0, edgeTop(o0)), at(o0, bottom(o0)), at(i0, top(i0)), flat(i0 + o0 - i1 - o1));
    if (capEnd) edge.quad(at(i1, edgeTop(i1)), at(o1, edgeTop(o1)), at(o1, bottom(o1)), at(i1, top(i1)), flat(i1 + o1 - i0 - o0));
  };
  // Runs of cross-sections: each piece is kept unless its middle is on other paving; runs get end faces where they stop.
  const auto run = [&](const std::vector<std::pair<glm::vec2, glm::vec2>>& sections) {
    std::vector<bool> keep(sections.size() > 0 ? sections.size() - 1 : 0);
    for (size_t k = 0; k < keep.size(); ++k) {
      const glm::vec2 middle = (sections[k].first + sections[k].second + sections[k + 1].first + sections[k + 1].second) * 0.25f;
      keep[k] = !blocked(middle);
    }
    for (size_t k = 0; k < keep.size(); ++k) {
      if (!keep[k]) continue;
      piece(sections[k].first, sections[k].second, sections[k + 1].first, sections[k + 1].second, k == 0 || !keep[k - 1], k + 1 == keep.size() || !keep[k + 1]);
    }
  };
  const Centreline fine = centreline(path, kEdgeStep);
  for (const float side : {-1.0f, 1.0f}) {
    std::vector<std::pair<glm::vec2, glm::vec2>> sections;
    for (size_t i = 0; i < fine.points.size(); ++i) {
      const glm::vec2 n = leftOf(fine.tangents[i]) * side;
      sections.emplace_back(fine.points[i] + n * edging.inner, fine.points[i] + n * edging.outer);
    }
    run(sections);
  }
  for (const bool endB : {false, true}) {
    const glm::vec2 centre = endB ? path.b : path.a;
    const glm::vec2 out = endB ? fine.tangents.back() : -fine.tangents.front();
    const bool joined = endB ? context.joinedB : context.joinedA;
    const bool rim = endB ? context.rimB : context.rimA;
    if (joined) {
      // Around the half circle: the lowest-numbered path at a joint draws it, so two never overlap.
      if (!rim) continue;
      const glm::vec2 side = leftOf(out);
      const int spokes = std::clamp(static_cast<int>(std::ceil(glm::pi<float>() * edging.outer / kEdgeStep)), 8, 128);
      std::vector<std::pair<glm::vec2, glm::vec2>> sections;
      for (int spoke = 0; spoke <= spokes; ++spoke) {
        const float angle = -glm::half_pi<float>() + glm::pi<float>() * static_cast<float>(spoke) / static_cast<float>(spokes);
        const glm::vec2 dir = out * std::cos(angle) + side * std::sin(angle);
        sections.emplace_back(centre + dir * edging.inner, centre + dir * edging.outer);
      }
      run(sections);
    } else if (!edging.curb) {
      // A border also runs across a free end.
      const glm::vec2 side = leftOf(out);
      const glm::vec2 inner = centre - out * kBorderWidth;
      std::vector<std::pair<glm::vec2, glm::vec2>> sections;
      const int steps = std::max(1, static_cast<int>(std::ceil(width / kEdgeStep)));
      for (int k = 0; k <= steps; ++k) {
        const float u = -half + width * static_cast<float>(k) / static_cast<float>(steps);
        sections.emplace_back(inner + side * u, centre + side * u);
      }
      run(sections);
    }
  }
  if (!edges.empty()) geometry.meshes.emplace_back(path.finish2, std::move(edges));
  return geometry;
}

}
