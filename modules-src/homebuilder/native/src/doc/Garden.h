#pragma once

#include <vector>

#include <glm/glm.hpp>

#include "doc/Arch.h"
#include "doc/Document.h"
#include "doc/Kit.h"

namespace hb::garden {

/** Detailed beds, structures and rugs for the whole document stop here; the rest are drawn as plain shapes. */
constexpr size_t kMaxGardenVertices = 1500000;
/** Catalog plants standing in beds: at most this many in one bed, and in the whole document. */
constexpr size_t kMaxBedPlants = 90;
constexpr size_t kMaxPlants = 700;

/** The surface something stands on outdoors at a point: a deck at ground level, else the graded ground. */
float footHeight(const doc::Document& document, glm::vec2 point);
/** A bed's outline in its own frame, counter-clockwise from above in (x, z), and in the world. */
std::vector<glm::vec2> bedOutline(const doc::Object& bed);
std::vector<glm::vec2> bedFootprint(const doc::Object& bed);
std::vector<glm::vec2> rugOutline(const doc::Object& rug, float inset = 0.0f);

/** A bed, structure or rug; `simple` drops the detail (past the budget). */
kit::Kit build(const doc::Object& object, const doc::Document& document, const std::vector<arch::Room>& rooms, bool simple = false);

}
