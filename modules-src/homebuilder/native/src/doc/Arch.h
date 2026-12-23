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

enum class Role : uint32_t { Wall = 0, Opening = 1, Floor = 2, Ceiling = 3, Roof = 4, Deck = 5, Path = 6, Pool = 7, Fence = 8, Stairs = 9, Garden = 10, Rug = 11 };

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
  /** The moving leaf of a door or gate this mesh belongs to (an index into Model::leaves), or −1. */
  int32_t leaf = -1;
  MeshData mesh;
};

/** How a door's leaf opens: on hinges, sideways, in folding pairs, or in sections up under the ceiling. */
enum class LeafMotion : uint32_t { Hinge = 0, Slide = 1, Fold = 2, Roll = 3 };

/** One moving part of a door or gate, in world space where it hangs closed. */
struct Leaf {
  ObjectId owner = doc::kNoObject;
  uint32_t level = 0;
  LeafMotion motion = LeafMotion::Hinge;
  /** Hinge line's foot (or the foot of the opening's start), the closed leaf's direction from it, and the wall's +n side. */
  glm::vec3 pivot{0.0f};
  glm::vec3 along{1.0f, 0.0f, 0.0f};
  glm::vec3 normal{0.0f, 0.0f, 1.0f};
  float width = 0.0f;
  float angle = 0.0f;
  glm::vec3 slide{0.0f};
  /** Folding: which pair along the track, and whether this is the pair's second leaf. */
  int slot = 0;
  bool second = false;
  /** Rolling: the section's own bottom and top above the floor, and the height of the opening. */
  float y0 = 0.0f;
  float y1 = 0.0f;
  float top = 0.0f;
};

/** Where a leaf stands when it is `open` (0 closed to 1), swung to the +n (1) or −n (−1) side. */
glm::mat4 leafPose(const Leaf& leaf, float open, float swing);

/** A doorway or gateway someone can walk through: its middle at floor height, its half width, and its wall's direction. */
struct Doorway {
  ObjectId owner = doc::kNoObject;
  uint32_t level = 0;
  glm::vec3 middle{0.0f};
  glm::vec2 along{1.0f, 0.0f};
  float half = 0.0f;
  float height = 0.0f;
  bool garage = false;
};

/** A catalog plant standing in a planting bed. */
struct Plant {
  ObjectId owner = doc::kNoObject;
  uint32_t model = 0;
  glm::vec3 position{0.0f};
  float yaw = 0.0f;
  float scale = 1.0f;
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
  std::vector<Leaf> leaves;
  std::vector<Doorway> doorways;
  std::vector<Plant> plants;
};

Model build(const doc::Document& document);
std::vector<Room> findRooms(const doc::Document& document, uint32_t level);

/**
 * How far above the floor of `level` the ceiling is at `point`: the underside of the floor slab of the room above, or, with no
 * room above, the lowest wall of the room on `level` that holds the point. Negative where neither exists (open lot).
 */
/** The room on `level` that holds a point, or null; and the object that dresses it (its last kind Room record), or null. */
const Room* roomAt(const std::vector<Room>& rooms, uint32_t level, glm::vec2 point);
const doc::Object* dressing(const doc::Document& document, const Room& room);

float ceilingAt(const Model& model, uint32_t level, glm::vec2 point);

}
