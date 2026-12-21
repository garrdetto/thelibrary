#pragma once

#include <cstdint>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Document.h"
#include "render/MeshData.h"

namespace hb::arch {

using doc::ObjectId;

/** Wall heights a part is built for. A view picks one per wall: walls up, cut down to kLowCut, or a kBaseCut outline. */
enum Variant : uint32_t {
  VariantFull = 1u << 0,
  VariantLow = 1u << 1,
  VariantBase = 1u << 2,
  VariantAll = VariantFull | VariantLow | VariantBase,
};

enum class Role : uint32_t { Wall = 0, Opening = 1, Floor = 2, Ceiling = 3, Roof = 4, Deck = 5, Path = 6, Pool = 7 };

constexpr float kLowCut = 1.0f;
constexpr float kBaseCut = 0.08f;
constexpr float kGroundFloorHeight = 0.02f;
constexpr float kMinRoomArea = 0.5f;
// Endpoints closer than this are one corner.
constexpr float kJoinTolerance = 0.02f;

/** One mesh in world space with one finish. Walls and openings come in several variants; the view shows one. */
struct Part {
  ObjectId owner = doc::kNoObject;
  ObjectId wall = doc::kNoObject;
  uint32_t level = 0;
  uint32_t variants = VariantAll;
  Role role = Role::Wall;
  uint32_t finish = 0;
  bool castsShadow = true;
  /** Deck parts: UVs in metres along each board's grain, instead of the world-planar mapping of walls and floors. */
  bool meshUv = false;
  /** Pool parts: 0 an ordinary surface, 1 the water, 2 under the water (pool::Surface). */
  uint32_t surface = 0;
  MeshData mesh;
};

/** A lamp the model lights the scene with: deck post caps and step lights. */
struct Lamp {
  ObjectId owner = doc::kNoObject;
  glm::vec3 position{0.0f};
  glm::vec3 colour{1.0f};
  float intensity = 0.0f;
  float range = 0.0f;
};

/** A closed loop of walls on one level, as a centreline polygon running counter-clockwise in (x, z). */
struct Room {
  uint32_t level = 0;
  std::vector<glm::vec2> polygon;
  float area = 0.0f;
  glm::vec2 label{0.0f};
  // The lowest wall along the room's outline (negative when none was found): how high its ceiling is with no floor above.
  float lowestWall = -1.0f;
};

struct WallSummary {
  ObjectId id = doc::kNoObject;
  uint32_t level = 0;
  glm::vec2 a{0.0f};
  glm::vec2 b{0.0f};
};

struct Model {
  std::vector<Part> parts;
  std::vector<Room> rooms;
  std::vector<WallSummary> walls;
  std::vector<Lamp> lamps;
  /** Where each pool digs the ground out, on the lot. */
  std::vector<std::vector<glm::vec2>> pools;
};

Model build(const doc::Document& document);
std::vector<Room> findRooms(const doc::Document& document, uint32_t level);

/**
 * How far above the floor of `level` the ceiling is at `point`: the underside of the floor slab of the room above, or, with no
 * room above, the lowest wall of the room on `level` that holds the point. Negative where neither exists (open lot).
 */
float ceilingAt(const Model& model, uint32_t level, glm::vec2 point);

}
