#pragma once

#include <array>
#include <vector>

#include <glm/glm.hpp>

namespace hb::geom {

/** A closed area: its outline, then any holes in it. */
using Region = std::vector<std::vector<glm::vec2>>;

std::vector<Region> subtract(const std::vector<std::vector<glm::vec2>>& from, const std::vector<std::vector<glm::vec2>>& cut);
std::vector<Region> intersect(const std::vector<std::vector<glm::vec2>>& a, const std::vector<std::vector<glm::vec2>>& b);
std::vector<Region> unite(const std::vector<std::vector<glm::vec2>>& parts);
std::vector<std::array<glm::vec2, 3>> triangles(const Region& region);
/** The outlines of regions as plain polygons, for further cutting. */
std::vector<std::vector<glm::vec2>> flatten(const std::vector<Region>& regions);

}
