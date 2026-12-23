#pragma once

#include <vector>

#include <glm/glm.hpp>

#include "core/Bvh.h"
#include "doc/Arch.h"
#include "doc/Document.h"

namespace hb::walk {

/** The size of someone walking: a round body, and how high a step they take without climbing. */
constexpr float kRadius = 0.25f;
constexpr float kStepUp = 0.36f;
/** Drops deeper than this are not walked off. */
constexpr float kMaxDrop = 0.65f;
constexpr float kNoFloor = -1000.0f;

/** One door, gate or garage door as it opens and closes. */
struct Door {
  arch::Doorway doorway;
  std::vector<uint32_t> leaves;
  /** 0 shut to 1 open, moving evenly; leaves show it eased. */
  float open = 0.0f;
  /** The side the leaves swing to: 1 the wall's +n side, −1 the other. */
  float swing = 1.0f;
  bool wanted = false;
  /** Seconds left before it starts to move, while a hand finds the handle. */
  float wait = 0.0f;
  /** Metres someone keeps it open for on either side. */
  float keep = 0.85f;
  /** The middle of the part that opens, metres along the doorway from its middle: sliding doors and sidelights open to one side. */
  float passage = 0.0f;

  float eased() const { return open * open * (3.0f - 2.0f * open); }
  /** Wide enough open to walk through. */
  bool passable() const { return open > (doorway.garage ? 0.72f : 0.58f); }
};

/** What someone can stand on and bump into: the building (without its moving doors), furniture and blocks, and the lot's ground. */
class World {
public:
  void build(const doc::Document& document, const arch::Model& model);

  /** The floor someone at `at` stands on: the highest walkable surface no more than a step above them, or kNoFloor. */
  float floorAt(glm::vec3 at, float stepUp = kStepUp) const;
  /** Pushes a standing body out of walls, furniture and shut doors. `from` is where it stood before, for telling a door's sides apart. */
  void push(glm::vec3& at, glm::vec3 from, bool shutDoors = true) const;
  /** Whether a body fits here without touching anything. */
  bool fits(glm::vec3 at, bool shutDoors = true) const;
  /** A sideways nudge (m/s) toward the open part of a door someone is walking through. */
  glm::vec2 guide(glm::vec3 at, glm::vec2 velocity) const;
  /** One step of a walk: slides along what is in the way and refuses drops. */
  glm::vec3 walk(glm::vec3 at, glm::vec2 move) const;
  /** How far a camera can back away from `from` along a unit direction, up to `reach`. */
  float clearance(glm::vec3 from, glm::vec3 direction, float reach) const;
  /** The room on `level` 0 to kMaxLevel whose floor is nearest below, or −1 outdoors. */
  int roomAt(glm::vec3 at) const;

  /** Opens doors `mover` walks toward and shuts them behind them. */
  void stepDoors(float dt, glm::vec3 mover, glm::vec2 velocity);

  std::vector<Door> doors;
  const std::vector<arch::Leaf>& leaves() const { return leaves_; }
  const Bvh& building() const { return building_; }
  const std::vector<arch::Room>& rooms() const { return rooms_; }
  /** Where to begin: just outside the front door, facing it, or else near `wanted`. Yaw turns +z toward +x. */
  void start(glm::vec3 wanted, glm::vec3& at, float& yaw) const;

private:
  float ground(glm::vec2 point) const;
  bool free(glm::vec3 wanted, glm::vec3& at) const;

  Bvh building_;
  Bvh solids_;
  Bvh tall_;
  std::vector<arch::Leaf> leaves_;
  std::vector<arch::Room> rooms_;
  std::vector<std::vector<glm::vec2>> pools_;
  doc::Lot lot_;
};

}
