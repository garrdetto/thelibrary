#pragma once

#include <cstdint>
#include <string_view>

#include <glm/glm.hpp>

namespace hb::doc {

/** How a catalog lamp lights what is around it. */
struct LampInfo {
  std::string_view model;
  /** Where the bulb is, as shares of the item's size: across and deep from its middle, up from its foot. */
  glm::vec3 at{0.0f, 0.5f, 0.0f};
  glm::vec3 colour{1.0f, 0.8f, 0.58f};
  float intensity = 0.5f;
  float range = 7.0f;
  /** Which of the model's parts glow (its bulbs, shades or flame), one bit each. */
  uint32_t glows = 0;
};

/** The light a catalog model gives, or null when it is not a lamp. */
const LampInfo* lampInfo(std::string_view model);

/** Leaves and grass blades, which light passes through. */
bool isFoliage(std::string_view model);

}
