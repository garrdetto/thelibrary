#pragma once

#include <array>
#include <cstdint>
#include <vector>

#include <glm/glm.hpp>

namespace hb::geom {

/** Positive when the points run counter-clockwise in the (x, y) plane (x east, y = world z). */
float signedArea(const std::vector<glm::vec2>& polygon);
glm::vec2 centroid(const std::vector<glm::vec2>& polygon);
bool contains(const std::vector<glm::vec2>& polygon, glm::vec2 point);
/** Keeps the part of a convex polygon where dot(p - origin, normal) >= 0. */
std::vector<glm::vec2> clipHalfPlane(const std::vector<glm::vec2>& polygon, glm::vec2 origin, glm::vec2 normal);
/** Ear clipping for a simple polygon of either winding; returns index triples into `polygon`. */
std::vector<std::array<uint32_t, 3>> triangulate(const std::vector<glm::vec2>& polygon);
/** Intersection of the lines p + s·d and q + t·e; false when they are (nearly) parallel. */
bool intersectLines(glm::vec2 p, glm::vec2 d, glm::vec2 q, glm::vec2 e, glm::vec2& out);
/** Drops repeated and collinear points. */
std::vector<glm::vec2> simplify(const std::vector<glm::vec2>& polygon, float epsilon = 1e-4f);

}
