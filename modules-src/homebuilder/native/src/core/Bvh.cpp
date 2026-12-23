#include "core/Bvh.h"

#include <algorithm>
#include <cmath>
#include <limits>

namespace hb {

namespace {

constexpr uint32_t kLeaf = 4;

glm::vec3 middle(const Triangle& t) { return (t.a + t.b + t.c) / 3.0f; }

/** Where a ray enters a box, or infinity when it misses or enters past `reach`. */
float enter(glm::vec3 origin, glm::vec3 inverse, glm::vec3 lo, glm::vec3 hi, float reach) {
  const glm::vec3 a = (lo - origin) * inverse;
  const glm::vec3 b = (hi - origin) * inverse;
  const glm::vec3 near = glm::min(a, b);
  const glm::vec3 far = glm::max(a, b);
  const float t0 = std::max({near.x, near.y, near.z, 0.0f});
  const float t1 = std::min({far.x, far.y, far.z, reach});
  return t0 <= t1 ? t0 : std::numeric_limits<float>::infinity();
}

glm::vec3 inverseOf(glm::vec3 direction) {
  const auto one = [](float v) { return 1.0f / (std::abs(v) > 1e-9f ? v : (v < 0.0f ? -1e-9f : 1e-9f)); };
  return {one(direction.x), one(direction.y), one(direction.z)};
}

/** Möller–Trumbore, both sides. */
bool strike(glm::vec3 origin, glm::vec3 direction, const Triangle& triangle, float reach, float& t) {
  const glm::vec3 e1 = triangle.b - triangle.a;
  const glm::vec3 e2 = triangle.c - triangle.a;
  const glm::vec3 p = glm::cross(direction, e2);
  const float det = glm::dot(e1, p);
  if (std::abs(det) < 1e-10f) return false;
  const float inverse = 1.0f / det;
  const glm::vec3 s = origin - triangle.a;
  const float u = glm::dot(s, p) * inverse;
  if (u < -1e-5f || u > 1.00001f) return false;
  const glm::vec3 q = glm::cross(s, e1);
  const float v = glm::dot(direction, q) * inverse;
  if (v < -1e-5f || u + v > 1.00001f) return false;
  const float at = glm::dot(e2, q) * inverse;
  if (at < 0.0f || at > reach) return false;
  t = at;
  return true;
}

}

void Bvh::build(std::vector<Triangle> triangles) {
  triangles_ = std::move(triangles);
  nodes_.clear();
  if (triangles_.empty()) return;
  nodes_.reserve(triangles_.size());
  nodes_.push_back({glm::vec3(0.0f), 0, glm::vec3(0.0f), static_cast<uint32_t>(triangles_.size())});
  split(0, 0);
}

void Bvh::split(uint32_t index, uint32_t depth) {
  Node node = nodes_[index];
  glm::vec3 lo(std::numeric_limits<float>::max());
  glm::vec3 hi(std::numeric_limits<float>::lowest());
  glm::vec3 midLo = lo;
  glm::vec3 midHi = hi;
  for (uint32_t i = 0; i < node.count; ++i) {
    const Triangle& t = triangles_[node.first + i];
    lo = glm::min(lo, glm::min(t.a, glm::min(t.b, t.c)));
    hi = glm::max(hi, glm::max(t.a, glm::max(t.b, t.c)));
    midLo = glm::min(midLo, middle(t));
    midHi = glm::max(midHi, middle(t));
  }
  node.lo = lo - 1e-4f;
  node.hi = hi + 1e-4f;
  nodes_[index] = node;
  const glm::vec3 span = midHi - midLo;
  const int axis = span.x > span.y && span.x > span.z ? 0 : span.y > span.z ? 1 : 2;
  if (node.count <= kLeaf || span[axis] < 1e-6f || depth + 4 >= kDepth) return;
  const auto begin = triangles_.begin() + node.first;
  const uint32_t half = node.count / 2;
  std::nth_element(begin, begin + half, begin + node.count, [axis](const Triangle& a, const Triangle& b) {
    return a.a[axis] + a.b[axis] + a.c[axis] < b.a[axis] + b.b[axis] + b.c[axis];
  });
  const uint32_t child = static_cast<uint32_t>(nodes_.size());
  nodes_.push_back({glm::vec3(0.0f), node.first, glm::vec3(0.0f), half});
  nodes_.push_back({glm::vec3(0.0f), node.first + half, glm::vec3(0.0f), node.count - half});
  nodes_[index].first = child;
  nodes_[index].count = 0;
  split(child, depth + 1);
  split(child + 1, depth + 1);
}

bool Bvh::raycast(glm::vec3 origin, glm::vec3 direction, float reach, RayHit& hit, float minUp) const {
  if (nodes_.empty()) return false;
  const glm::vec3 inverse = inverseOf(direction);
  uint32_t stack[kDepth];
  uint32_t top = 0;
  bool found = false;
  stack[top++] = 0;
  while (top > 0) {
    const Node& node = nodes_[stack[--top]];
    if (enter(origin, inverse, node.lo, node.hi, reach) > reach) continue;
    if (node.count == 0) {
      const float a = enter(origin, inverse, nodes_[node.first].lo, nodes_[node.first].hi, reach);
      const float b = enter(origin, inverse, nodes_[node.first + 1].lo, nodes_[node.first + 1].hi, reach);
      const bool firstNearer = a <= b;
      if (std::max(a, b) <= reach) stack[top++] = node.first + (firstNearer ? 1 : 0);
      if (std::min(a, b) <= reach) stack[top++] = node.first + (firstNearer ? 0 : 1);
      continue;
    }
    for (uint32_t i = 0; i < node.count; ++i) {
      const Triangle& triangle = triangles_[node.first + i];
      float t = 0.0f;
      if (!strike(origin, direction, triangle, reach, t)) continue;
      glm::vec3 normal = glm::cross(triangle.b - triangle.a, triangle.c - triangle.a);
      const float length = glm::length(normal);
      if (length < 1e-12f) continue;
      normal /= length;
      if (std::abs(normal.y) < minUp) continue;
      if (glm::dot(normal, direction) > 0.0f) normal = -normal;
      reach = t;
      hit = {t, node.first + i, normal};
      found = true;
    }
  }
  return found;
}

bool Bvh::blocked(glm::vec3 origin, glm::vec3 direction, float reach) const {
  if (nodes_.empty()) return false;
  const glm::vec3 inverse = inverseOf(direction);
  uint32_t stack[kDepth];
  uint32_t top = 0;
  stack[top++] = 0;
  while (top > 0) {
    const Node& node = nodes_[stack[--top]];
    if (enter(origin, inverse, node.lo, node.hi, reach) > reach) continue;
    if (node.count == 0) {
      stack[top++] = node.first;
      stack[top++] = node.first + 1;
      continue;
    }
    float t = 0.0f;
    for (uint32_t i = 0; i < node.count; ++i) {
      if (strike(origin, direction, triangles_[node.first + i], reach, t)) return true;
    }
  }
  return false;
}

glm::vec3 nearestOnTriangle(glm::vec3 p, const Triangle& triangle) {
  const glm::vec3 ab = triangle.b - triangle.a;
  const glm::vec3 ac = triangle.c - triangle.a;
  const glm::vec3 ap = p - triangle.a;
  const float d1 = glm::dot(ab, ap);
  const float d2 = glm::dot(ac, ap);
  if (d1 <= 0.0f && d2 <= 0.0f) return triangle.a;
  const glm::vec3 bp = p - triangle.b;
  const float d3 = glm::dot(ab, bp);
  const float d4 = glm::dot(ac, bp);
  if (d3 >= 0.0f && d4 <= d3) return triangle.b;
  const float vc = d1 * d4 - d3 * d2;
  if (vc <= 0.0f && d1 >= 0.0f && d3 <= 0.0f) return triangle.a + ab * (d1 / std::max(d1 - d3, 1e-12f));
  const glm::vec3 cp = p - triangle.c;
  const float d5 = glm::dot(ab, cp);
  const float d6 = glm::dot(ac, cp);
  if (d6 >= 0.0f && d5 <= d6) return triangle.c;
  const float vb = d5 * d2 - d1 * d6;
  if (vb <= 0.0f && d2 >= 0.0f && d6 <= 0.0f) return triangle.a + ac * (d2 / std::max(d2 - d6, 1e-12f));
  const float va = d3 * d6 - d5 * d4;
  if (va <= 0.0f && d4 - d3 >= 0.0f && d5 - d6 >= 0.0f) {
    return triangle.b + (triangle.c - triangle.b) * ((d4 - d3) / std::max((d4 - d3) + (d5 - d6), 1e-12f));
  }
  const float sum = va + vb + vc;
  if (std::abs(sum) < 1e-20f) return triangle.a;
  return triangle.a + ab * (vb / sum) + ac * (vc / sum);
}

}
