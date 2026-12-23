#include "doc/Lamps.h"

namespace hb::doc {

namespace {

constexpr LampInfo kLamps[] = {
  {"desk-lamp", {0.0f, 0.62f, 0.25f}, {1.0f, 0.84f, 0.62f}, 0.3f, 4.5f, 2u},
  {"pendant-globe", {0.0f, 0.24f, 0.0f}, {1.0f, 0.82f, 0.6f}, 0.75f, 8.0f, 5u},
  {"pendant-industrial", {0.0f, 0.02f, 0.0f}, {1.0f, 0.8f, 0.56f}, 0.75f, 8.0f, 2u},
  {"chandelier", {0.0f, 0.4f, 0.0f}, {1.0f, 0.79f, 0.54f}, 0.95f, 9.0f, 2u},
  {"wall-sconce", {0.0f, 0.6f, 0.55f}, {1.0f, 0.78f, 0.52f}, 0.35f, 5.5f, 2u},
  {"street-lamp", {0.0f, 0.86f, 0.0f}, {1.0f, 0.84f, 0.62f}, 4.5f, 16.0f, 2u},
  {"wall-lantern", {0.0f, 0.55f, 0.6f}, {1.0f, 0.78f, 0.52f}, 0.8f, 8.0f, 2u},
  {"lantern", {0.0f, 0.5f, 0.0f}, {1.0f, 0.7f, 0.4f}, 0.2f, 4.0f, 0u},
  {"lantern-wood", {0.0f, 0.5f, 0.0f}, {1.0f, 0.7f, 0.4f}, 0.25f, 4.5f, 0u},
  {"pendant-lantern", {0.0f, 0.3f, 0.0f}, {1.0f, 0.79f, 0.54f}, 0.75f, 8.0f, 2u},
  {"wall-lamp-caged", {0.0f, 0.4f, 0.6f}, {1.0f, 0.8f, 0.56f}, 0.4f, 6.0f, 0u},
  {"chandelier-shades", {0.0f, 0.45f, 0.0f}, {1.0f, 0.79f, 0.54f}, 0.95f, 9.0f, 2u},
  {"chandelier-crystal", {0.0f, 0.4f, 0.0f}, {1.0f, 0.82f, 0.6f}, 1.0f, 9.0f, 0u},
  {"oil-lamp", {0.0f, 0.6f, 0.0f}, {1.0f, 0.66f, 0.34f}, 0.18f, 4.0f, 2u},
};

bool has(std::string_view text, std::string_view part) { return text.find(part) != std::string_view::npos; }

}

const LampInfo* lampInfo(std::string_view model) {
  for (const LampInfo& lamp : kLamps) {
    if (lamp.model == model) return &lamp;
  }
  return nullptr;
}

bool isFoliage(std::string_view model) {
  for (const std::string_view word : {"tree", "shrub", "flower", "fern", "grass", "foliage", "plant", "ivy", "bush", "hedge", "palm", "fir", "pine"}) {
    if (has(model, word)) return true;
  }
  return false;
}

}
