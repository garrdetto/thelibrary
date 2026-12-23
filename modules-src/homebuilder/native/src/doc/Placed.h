#pragma once

#include <cstdint>
#include <optional>
#include <string_view>

#include <glm/glm.hpp>

#include "doc/Document.h"

namespace hb::doc {

/**
 * One style of an object that stands somewhere with a pose, a size and up to three finishes: stairs, planting beds, garden
 * structures and rugs. The page lists the same styles (client/editor/placed.ts); a test checks that they agree.
 */
struct PlacedStyle {
  std::string_view key;
  glm::vec3 size;
  glm::vec3 lo;
  glm::vec3 hi;
  std::string_view finish;
  std::string_view finish2;
  std::string_view finish3;
  uint32_t options;
};

/** Fence styles: height is what a new one gets, within lo and hi. */
struct FenceStyle {
  std::string_view key;
  float height;
  float lo;
  float hi;
  std::string_view finish;
  std::string_view posts;
};

bool isPlaced(ObjectKind kind);
uint32_t placedStyleCount(ObjectKind kind);
const PlacedStyle& placedStyle(ObjectKind kind, uint32_t style);
std::optional<uint32_t> placedStyleFromKey(ObjectKind kind, std::string_view key);
/** Every option bit an object of this kind may carry. */
uint32_t placedOptionMask(ObjectKind kind);

uint32_t fenceStyleCount();
const FenceStyle& fenceStyle(uint32_t style);
std::optional<uint32_t> fenceStyleFromKey(std::string_view key);

/** What grows in a planting bed (a bed's model). */
constexpr uint32_t kPlantingCount = 9;
std::string_view plantingKey(uint32_t planting);
std::optional<uint32_t> plantingFromKey(std::string_view key);

enum class StairShape : uint32_t { Straight = 0, Left = 1, UTurn = 2, Spiral = 3 };
constexpr uint32_t kStairRailLeft = 1u << 0;
constexpr uint32_t kStairRailRight = 1u << 1;
constexpr uint32_t kStairOpenRisers = 1u << 2;
constexpr uint32_t kStairGlass = 1u << 3;
constexpr uint32_t kStairRunner = 1u << 4;
constexpr uint32_t kStairMirror = 1u << 5;
constexpr uint32_t kStairLandingRail = 1u << 6;

enum class BedShape : uint32_t { Rectangle = 0, Rounded = 1, Oval = 2, Kidney = 3, Corner = 4 };
constexpr uint32_t kBedEdging = 1u << 0;
constexpr uint32_t kBedDense = 1u << 1;

enum class RugShape : uint32_t { Rectangle = 0, Round = 1, Oval = 2, Runner = 3, Octagon = 4 };
constexpr uint32_t kRugBorder = 1u << 0;
constexpr uint32_t kRugFringe = 1u << 1;
constexpr uint32_t kRugStripes = 1u << 2;
constexpr uint32_t kRugMedallion = 1u << 3;

enum class StructureStyle : uint32_t {
  Pergola = 0, Arbor = 1, Gazebo = 2, Pavilion = 3, Trellis = 4, RaisedPlanter = 5, FirePit = 6, Fireplace = 7, OutdoorKitchen = 8,
  Pond = 9, Fountain = 10, Birdbath = 11, SwingSet = 12, Sandbox = 13, HotTub = 14, Shed = 15, Greenhouse = 16, Woodpile = 17,
  Mailbox = 18, LampPost = 19, PathLight = 20, Footbridge = 21, Hammock = 22, Hoop = 23, Clothesline = 24
};
constexpr uint32_t kStructureLights = 1u << 0;
constexpr uint32_t kStructureVines = 1u << 1;

enum class FenceKind : uint32_t {
  Picket = 0, Privacy = 1, Shadowbox = 2, Horizontal = 3, SplitRail = 4, Ranch = 5, Iron = 6, ChainLink = 7, LatticeTop = 8,
  Vinyl = 9, Bamboo = 10, StoneWall = 11, BrickPiers = 12, Hedge = 13, Cable = 14, Gabion = 15
};
constexpr uint32_t kFenceGate = 1u << 0;
constexpr float kMinGate = 0.7f;
constexpr float kMaxGate = 4.0f;

/** A room's own surfaces (kind Room): which of floor, ceiling and walls it sets, and whether it stays open to the roof. */
constexpr uint32_t kRoomFloor = 1u << 0;
constexpr uint32_t kRoomCeiling = 1u << 1;
constexpr uint32_t kRoomWalls = 1u << 2;
constexpr uint32_t kRoomVaulted = 1u << 3;
constexpr uint32_t kRoomFlagMask = kRoomFloor | kRoomCeiling | kRoomWalls | kRoomVaulted;

/** Openings: shutters beside, a flower box below and a header cap above, outside; and hinges on the other side. */
constexpr uint32_t kOpeningShutters = 1u << 0;
constexpr uint32_t kOpeningBox = 1u << 1;
constexpr uint32_t kOpeningCap = 1u << 2;
constexpr uint32_t kOpeningMirror = 1u << 3;
constexpr uint32_t kOpeningFlagMask = kOpeningShutters | kOpeningBox | kOpeningCap | kOpeningMirror;

}
