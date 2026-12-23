#pragma once

#include <array>
#include <cstdint>
#include <vector>

#include <glm/glm.hpp>

#include "core/Bvh.h"
#include "doc/Arch.h"

namespace hb::light {

/** What lights the rooms from outside. Irradiance on a surface facing the sun, and on open level ground from the sky alone. */
struct Daylight {
  glm::vec3 sunDirection{0.0f, 1.0f, 0.0f};
  glm::vec3 sunIrradiance{3.0f};
  glm::vec3 skyIrradiance{1.0f};
  glm::vec3 groundRadiance{0.1f};

  bool operator==(const Daylight&) const = default;
};

/** A lamp hanging or standing in a room; its colour carries its intensity. */
struct RoomLamp {
  glm::vec3 position{0.0f};
  glm::vec3 colour{0.0f};
  float range = 6.0f;

  bool operator==(const RoomLamp&) const = default;
};

/** One level of the plan as small squares: which room each is in (0 none, else the room's number) and how high its ceiling is. */
struct RoomMap {
  static constexpr uint32_t kLayers = doc::kMaxLevel + 1;
  static constexpr float kHeightStep = 0.05f;
  glm::vec2 min{0.0f};
  float texel = 0.08f;
  uint32_t width = 1;
  uint32_t height = 1;
  /** Two bytes a square, level after level: the room's number, then its height in kHeightStep. */
  std::vector<uint8_t> texels;
  std::array<float, kLayers> floors{};
};

/** Light gathered at one point: the mean radiance from every side (x) and its lean toward +x, +y and +z (yzw), per colour. */
struct Probe {
  glm::vec4 r{0.0f};
  glm::vec4 g{0.0f};
  glm::vec4 b{0.0f};

  glm::vec3 mean() const { return {r.x, g.x, b.x}; }
  /** Irradiance over pi on a surface facing `n`. */
  glm::vec3 facing(glm::vec3 n) const;
  void add(glm::vec3 radiance, glm::vec3 direction, float share);
};

/**
 * Light inside a building, worked out at points on a grid: daylight through its windows, the sun's patches on floors and walls,
 * lamps, and how all of it bounces from surface to surface. The work is done a little at a time by step().
 */
class ProbeGrid {
public:
  /**
   * Takes the building and starts over. `albedo` gives a finish's colour. A room whose mean light falls short of `least` is
   * made up to it with soft light from overhead, as if someone had switched its lights on.
   */
  void begin(const arch::Model& model, const std::vector<glm::vec3>& albedo, uint32_t clearFinish, const Daylight& daylight, const std::vector<RoomLamp>& lamps,
    float least = 0.0f);
  /** Works for about `milliseconds` (0 or less: until done). True when the result has just become complete. */
  bool step(double milliseconds);
  bool busy() const { return phase_ != Phase::Idle; }

  glm::ivec3 size() const { return size_; }
  glm::vec3 origin() const { return origin_; }
  glm::vec3 cell() const { return cell_; }
  bool empty() const { return rooms_.empty(); }
  const std::vector<Probe>& probes() const { return probes_; }
  /** Each point's room number, 0 outside every room. */
  const std::vector<uint8_t>& probeRooms() const { return probeRooms_; }
  const RoomMap& map() const { return map_; }

  /** The number of the room a point is in, or 0 outdoors. */
  uint32_t roomAt(glm::vec3 point, float aboveCeiling = 0.1f) const;
  /** The light at a point in a room, blended from the points around it; nothing outdoors. */
  Probe sample(glm::vec3 point) const;
  /** The mean light over every room. */
  float average() const { return average_; }

private:
  enum class Phase { Idle, Trace, Bounce, Finish };

  /** A window's pane, sampled directly so that small windows light rooms evenly. */
  struct Pane {
    glm::vec3 centre{0.0f};
    glm::vec3 across{0.0f};
    glm::vec3 up{0.0f};
    glm::vec3 normal{0.0f};
    float area = 0.0f;
  };

  /** A spot of sunlight on a surface indoors, which lights the room around it. */
  struct Spot {
    glm::vec3 position{0.0f};
    glm::vec3 normal{0.0f};
    glm::vec3 power{0.0f};
  };

  /** A surface a probe sees, kept for the bounces. */
  struct Seen {
    glm::vec3 direction{0.0f};
    float share = 0.0f;
    glm::vec3 normal{0.0f};
    uint32_t probe = 0;
    glm::vec3 albedo{0.0f};
  };

  void makeMap(const arch::Model& model);
  void makePanes(const arch::Model& model, uint32_t clearFinish);
  void makeSpots();
  void traceProbe(uint32_t index);
  void bounceProbe(uint32_t index);
  void see(uint32_t index, glm::vec3 origin, glm::vec3 direction, float share, const RayHit& hit);
  glm::vec3 lampLight(glm::vec3 position, glm::vec3 normal, uint32_t room) const;
  glm::vec3 position(uint32_t index) const;
  uint32_t nearestProbe(glm::vec3 point) const;
  glm::vec3 outside(glm::vec3 direction) const;
  void fillGaps();
  void soften();
  void lightDimRooms();

  Phase phase_ = Phase::Idle;
  uint32_t cursor_ = 0;
  uint32_t bounce_ = 0;

  Bvh bvh_;
  std::vector<glm::vec3> albedo_;
  Daylight daylight_;
  std::vector<RoomLamp> lamps_;
  std::vector<uint32_t> lampRooms_;
  std::vector<arch::Room> rooms_;
  RoomMap map_;
  std::vector<Pane> panes_;
  std::vector<Spot> spots_;

  glm::ivec3 size_{0};
  glm::vec3 origin_{0.0f};
  glm::vec3 cell_{0.5f};
  std::vector<uint8_t> probeRooms_;
  /** Points in a room that are not buried in a wall. */
  std::vector<uint32_t> active_;
  std::vector<uint8_t> buried_;
  std::vector<uint32_t> firstSeen_;
  std::vector<Seen> seen_;
  std::vector<Probe> direct_;
  std::vector<Probe> work_;
  std::vector<Probe> next_;
  std::vector<Probe> probes_;
  float average_ = 0.0f;
  float least_ = 0.0f;
};

}
