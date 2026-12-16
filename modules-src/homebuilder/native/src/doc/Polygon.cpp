#include "doc/Polygon.h"

#include <cmath>

namespace hb::geom {

namespace {

float cross(glm::vec2 a, glm::vec2 b) { return a.x * b.y - a.y * b.x; }

bool insideTriangle(glm::vec2 p, glm::vec2 a, glm::vec2 b, glm::vec2 c) {
  const float d1 = cross(b - a, p - a);
  const float d2 = cross(c - b, p - b);
  const float d3 = cross(a - c, p - c);
  return d1 >= -1e-7f && d2 >= -1e-7f && d3 >= -1e-7f;
}

}

float signedArea(const std::vector<glm::vec2>& polygon) {
  float area = 0.0f;
  for (size_t i = 0, n = polygon.size(); i < n; ++i) area += cross(polygon[i], polygon[(i + 1) % n]);
  return area * 0.5f;
}

glm::vec2 centroid(const std::vector<glm::vec2>& polygon) {
  const float area = signedArea(polygon);
  if (std::abs(area) < 1e-6f) {
    glm::vec2 sum(0.0f);
    for (glm::vec2 p : polygon) sum += p;
    return polygon.empty() ? sum : sum / static_cast<float>(polygon.size());
  }
  glm::vec2 c(0.0f);
  for (size_t i = 0, n = polygon.size(); i < n; ++i) {
    const glm::vec2 a = polygon[i];
    const glm::vec2 b = polygon[(i + 1) % n];
    c += (a + b) * cross(a, b);
  }
  return c / (6.0f * area);
}

bool contains(const std::vector<glm::vec2>& polygon, glm::vec2 point) {
  bool inside = false;
  for (size_t i = 0, n = polygon.size(), j = n - 1; i < n; j = i++) {
    const glm::vec2 a = polygon[i];
    const glm::vec2 b = polygon[j];
    if ((a.y > point.y) != (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

std::vector<glm::vec2> clipHalfPlane(const std::vector<glm::vec2>& polygon, glm::vec2 origin, glm::vec2 normal) {
  std::vector<glm::vec2> out;
  const size_t n = polygon.size();
  for (size_t i = 0; i < n; ++i) {
    const glm::vec2 a = polygon[i];
    const glm::vec2 b = polygon[(i + 1) % n];
    const float da = glm::dot(a - origin, normal);
    const float db = glm::dot(b - origin, normal);
    if (da >= 0.0f) out.push_back(a);
    if ((da >= 0.0f) != (db >= 0.0f)) out.push_back(a + (b - a) * (da / (da - db)));
  }
  return out;
}

std::vector<std::array<uint32_t, 3>> triangulate(const std::vector<glm::vec2>& polygon) {
  std::vector<std::array<uint32_t, 3>> triangles;
  const size_t n = polygon.size();
  if (n < 3) return triangles;
  std::vector<uint32_t> ring(n);
  const bool ccw = signedArea(polygon) >= 0.0f;
  for (size_t i = 0; i < n; ++i) ring[i] = static_cast<uint32_t>(ccw ? i : n - 1 - i);
  size_t guard = 0;
  while (ring.size() > 3 && guard++ < n * n) {
    bool clipped = false;
    for (size_t i = 0; i < ring.size(); ++i) {
      const uint32_t ia = ring[(i + ring.size() - 1) % ring.size()];
      const uint32_t ib = ring[i];
      const uint32_t ic = ring[(i + 1) % ring.size()];
      const glm::vec2 a = polygon[ia];
      const glm::vec2 b = polygon[ib];
      const glm::vec2 c = polygon[ic];
      const float turn = cross(b - a, c - b);
      if (turn < -1e-9f) continue;
      if (std::abs(turn) <= 1e-9f) {
        // A collinear point adds nothing: drop it without a triangle.
        ring.erase(ring.begin() + static_cast<std::ptrdiff_t>(i));
        clipped = true;
        break;
      }
      bool ear = true;
      for (const uint32_t other : ring) {
        if (other == ia || other == ib || other == ic) continue;
        const glm::vec2 p = polygon[other];
        if (p == a || p == b || p == c) continue;
        if (insideTriangle(p, a, b, c)) {
          ear = false;
          break;
        }
      }
      if (!ear) continue;
      triangles.push_back({ia, ib, ic});
      ring.erase(ring.begin() + static_cast<std::ptrdiff_t>(i));
      clipped = true;
      break;
    }
    // Self-touching input: fall back to a fan over what is left rather than loop forever.
    if (!clipped) break;
  }
  for (size_t i = 1; i + 1 < ring.size(); ++i) {
    if (std::abs(cross(polygon[ring[i]] - polygon[ring[0]], polygon[ring[i + 1]] - polygon[ring[0]])) > 1e-9f) {
      triangles.push_back({ring[0], ring[i], ring[i + 1]});
    }
  }
  return triangles;
}

bool intersectLines(glm::vec2 p, glm::vec2 d, glm::vec2 q, glm::vec2 e, glm::vec2& out) {
  const float denom = cross(d, e);
  if (std::abs(denom) < 1e-6f) return false;
  const float s = cross(q - p, e) / denom;
  out = p + d * s;
  return true;
}

std::vector<glm::vec2> simplify(const std::vector<glm::vec2>& polygon, float epsilon) {
  std::vector<glm::vec2> points;
  for (const glm::vec2 p : polygon) {
    if (points.empty() || glm::length(p - points.back()) > epsilon) points.push_back(p);
  }
  while (points.size() > 1 && glm::length(points.front() - points.back()) <= epsilon) points.pop_back();
  bool changed = true;
  while (changed && points.size() > 3) {
    changed = false;
    for (size_t i = 0; i < points.size(); ++i) {
      const glm::vec2 a = points[(i + points.size() - 1) % points.size()];
      const glm::vec2 b = points[i];
      const glm::vec2 c = points[(i + 1) % points.size()];
      const float span = glm::length(c - a);
      if (span < epsilon || std::abs(cross(b - a, c - a)) / span < epsilon) {
        points.erase(points.begin() + static_cast<std::ptrdiff_t>(i));
        changed = true;
        break;
      }
    }
  }
  return points;
}

}
