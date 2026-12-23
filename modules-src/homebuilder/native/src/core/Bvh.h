#pragma once

#include <cstdint>
#include <vector>

#include <glm/glm.hpp>

namespace hb {

struct Triangle {
  glm::vec3 a{0.0f};
  glm::vec3 b{0.0f};
  glm::vec3 c{0.0f};
  /** What the triangle belongs to; the caller's own numbering. */
  uint32_t tag = 0;
};

struct RayHit {
  float t = 0.0f;
  uint32_t triangle = 0;
  /** Unit normal, turned to face the ray's origin. */
  glm::vec3 normal{0.0f};
};

/** A bounding-volume tree over triangles, for rays and nearby-triangle queries. Triangles are hit from both sides. */
class Bvh {
public:
  void build(std::vector<Triangle> triangles);
  bool empty() const { return triangles_.empty(); }
  const std::vector<Triangle>& triangles() const { return triangles_; }

  /** The nearest hit within `reach` along a unit direction. Hits whose surface is steeper than `minUp` (|normal.y| below it) are passed through. */
  bool raycast(glm::vec3 origin, glm::vec3 direction, float reach, RayHit& hit, float minUp = 0.0f) const;
  bool blocked(glm::vec3 origin, glm::vec3 direction, float reach) const;

  /** Calls `visit(triangle)` for every triangle whose box overlaps the box lo–hi. */
  template <typename Visit>
  void overlapping(glm::vec3 lo, glm::vec3 hi, Visit&& visit) const {
    if (nodes_.empty()) return;
    uint32_t stack[kDepth];
    uint32_t top = 0;
    stack[top++] = 0;
    while (top > 0) {
      const Node& node = nodes_[stack[--top]];
      if (glm::any(glm::greaterThan(node.lo, hi)) || glm::any(glm::lessThan(node.hi, lo))) continue;
      if (node.count > 0) {
        for (uint32_t i = 0; i < node.count; ++i) visit(triangles_[node.first + i]);
      } else {
        stack[top++] = node.first;
        stack[top++] = node.first + 1;
      }
    }
  }

private:
  static constexpr uint32_t kDepth = 64;

  /** A leaf holds `count` triangles from `first`; an inner node (count 0) has its two children at `first`. */
  struct Node {
    glm::vec3 lo{0.0f};
    uint32_t first = 0;
    glm::vec3 hi{0.0f};
    uint32_t count = 0;
  };

  void split(uint32_t node, uint32_t depth);

  std::vector<Triangle> triangles_;
  std::vector<Node> nodes_;
};

/** The point of a triangle nearest to p. */
glm::vec3 nearestOnTriangle(glm::vec3 p, const Triangle& triangle);

}
