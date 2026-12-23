#pragma once

#include <vector>

#include <glm/glm.hpp>

#include "doc/Document.h"
#include "doc/Kit.h"

namespace hb::stairs {

constexpr int kRisers = 17;
constexpr float kRise = doc::kStoreyHeight / static_cast<float>(kRisers);
/** Headroom the opening in the floor above leaves over the treads. */
constexpr float kHeadroom = 2.0f;
/** Detailed stairs for the whole document stop here; the rest are drawn as plain blocks. */
constexpr size_t kMaxStairVertices = 1500000;

struct Tread {
  std::vector<glm::vec2> outline;
  float top = 0.0f;
};

/** Where a flight of stairs lies, in its own frame: its treads from the bottom up, and the footprint's half size. */
struct Layout {
  std::vector<Tread> treads;
  glm::vec2 half{0.0f};
};

Layout layout(const doc::Object& stairs);
/** The openings the stairs need in the floor above, in world (x, z). */
std::vector<std::vector<glm::vec2>> openings(const doc::Object& stairs);
/** The footprint's corners in world (x, z). */
std::vector<glm::vec2> footprint(const doc::Object& stairs);
kit::Kit build(const doc::Object& stairs);
/** The guard round the opening upstairs. */
kit::Kit buildGuard(const doc::Object& stairs);

}
