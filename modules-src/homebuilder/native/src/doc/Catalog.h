#pragma once

#include <cstdint>
#include <optional>
#include <string_view>
#include <vector>

#include <glm/glm.hpp>

#include "render/Material.h"
#include "render/MeshData.h"

namespace hb::doc {

struct Document;
struct Object;

/** Where an item attaches: standing on a floor (or on top of something), hanging on a wall, or hanging from a ceiling. */
enum class ModelMount : uint32_t { Floor = 0, Wall = 1, Ceiling = 2 };

/**
 * One furniture or decor model. Its mesh is built with the pivot where it meets its mount (see scripts/homebuilder/models.mjs):
 * floor and ceiling items are centred in x and z with their base at y = 0, wall items are centred in x with their back on z = 0
 * and their front toward +z. size is the model's own width, height and depth in metres.
 */
struct ModelInfo {
  std::string_view key;
  ModelMount mount;
  glm::vec3 size;
  uint32_t firstPart;
  uint32_t partCount;
};

/** One material of a model: its texture set key (`model/part`), its surface class under the gloss rule, and alpha testing. */
struct ModelPart {
  const char* set;
  SurfaceClass surface;
  float metallic;
  bool cutout;
};

uint32_t modelCount();
const ModelInfo& model(uint32_t index);
uint32_t modelPartCount();
const ModelPart& modelPart(uint32_t index);
std::optional<uint32_t> modelFromKey(std::string_view key);

/** Items may be resized from half to twice their catalog size on each axis. */
constexpr float kMinItemScale = 0.5f;
constexpr float kMaxItemScale = 2.0f;

/** The sizes an item of `model` may have on `axis` (0 width, 1 height, 2 depth), whole millimetres rounded inward. */
struct SizeRange {
  float lo = 0.0f;
  float hi = 0.0f;
};
SizeRange itemSizeRange(uint32_t model, int axis);

/**
 * Reads a model's mesh file (scripts/homebuilder/models.mjs): magic `HBM1`, part count, bounds, per part a vertex and an index count,
 * then each part's vertices (position, normal, uv) and u32 indices. The bytes come from the network, so every count is checked in
 * 64 bits against a budget and the exact length before anything is allocated, and indices and coordinates are checked after.
 */
std::optional<std::vector<MeshData>> parseModelMesh(uint32_t model, const uint8_t* bytes, size_t size);

/** An item's base point (where its pivot sits in the world) and its heading in radians, counter-clockwise from above. */
struct ItemPlacement {
  glm::vec3 base{0.0f};
  float yaw = 0.0f;
  bool valid = false;
};

/**
 * Free items stand at position (x, z) on their level, position.y above its floor, turned by yawDegrees. Items hosted on a wall sit
 * position.x along it from its start, position.y above the floor of its level, on the side position.z points to (+1 the wall's +n side,
 * n = (−d.y, d.x) for direction d from start to end, as in Arch.cpp; −1 the other), facing away from the wall.
 */
ItemPlacement placeItem(const Document& document, const Object& item);

}
