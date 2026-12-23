#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <unordered_set>
#include <string_view>
#include <vector>

#include <glm/glm.hpp>

namespace hb::doc {

using ObjectId = uint32_t;

constexpr uint32_t kSchemaVersion = 11;
constexpr ObjectId kNoObject = 0;
// Largest id a document may hold (shared/project.ts allows ids up to this and nextId up to one more).
constexpr ObjectId kMaxObjectId = 4294967294u;
constexpr float kMinSize = 0.05f;
constexpr float kMaxSize = 100.0f;
constexpr float kMinLot = 4.0f;
constexpr float kMaxLot = 400.0f;
constexpr float kMinElevation = -20.0f;
constexpr float kMaxElevation = 60.0f;
// Every valid document must fit one D1 value (2,000,000 bytes) as compact JSON, so the object cap and the
// byte limit move together; doc_tests serialises a worst-case full document against kMaxDocumentBytes.
// The TypeScript side mirrors both (shared/project.ts MAX_OBJECTS, MAX_PROJECT_BYTES; a test checks parity).
constexpr size_t kMaxObjects = 5000;
constexpr size_t kMaxDocumentBytes = 1900000;
constexpr size_t kMaxNameBytes = 80;

// Levels are storeys: level n stands on the floor at n × kStoreyHeight. Walls default to a full storey, so an
// upper floor's slab (kSlabThickness) sits inside the top of the walls below it.
constexpr uint32_t kMaxLevel = 3;
constexpr float kStoreyHeight = 3.0f;
constexpr float kSlabThickness = 0.3f;
constexpr float kMinWallLength = 0.1f;
constexpr float kMinThickness = 0.05f;
constexpr float kMaxThickness = 1.0f;
constexpr float kMinWallHeight = 0.3f;
constexpr float kMaxWallHeight = 8.0f;
constexpr float kMinOpening = 0.2f;
constexpr float kMaxOpeningWidth = 6.0f;
constexpr float kMaxOpeningHeight = 4.0f;
constexpr float kMaxSill = 4.0f;
constexpr float kMaxPitch = 60.0f;
constexpr float kMaxOverhang = 1.5f;
constexpr float kMinRoofSide = 0.5f;
constexpr float kMaxRoofSide = 120.0f;
constexpr float kMaxItemElevation = 20.0f;
constexpr float kMinDeckSide = 0.6f;
constexpr float kMaxDeckWidth = 30.0f;
constexpr float kMaxDeckDepth = 20.0f;
constexpr float kMinDeckElevation = 0.05f;
constexpr float kMaxDeckElevation = 6.0f;
constexpr float kMinStairWidth = 0.6f;
// A traced deck's outline has at most this many corners, and a document at most kMaxOutlinePoints of them in all (so a full
// document of decks still fits kMaxDocumentBytes).
constexpr size_t kMaxDeckOutline = 32;
constexpr size_t kMaxOutlinePoints = 4000;
constexpr float kMaxStairWidth = 4.0f;
// How far past the lot's edge a free deck's centre may stand: as far as a deck on the thickest wall at the lot's edge
// reaches, so a deck whose wall is deleted keeps its place.
constexpr float kDeckReach = 0.5f * kMaxThickness + 0.5f * kMaxDeckDepth;

enum class ObjectKind : uint32_t {
  Block = 1, Wall = 2, Door = 3, Window = 4, Roof = 5, Item = 6, Deck = 7, Path = 8, Pool = 9,
  Fence = 10, Room = 11, Stairs = 12, Bed = 13, Structure = 14, Rug = 15
};
constexpr uint32_t kLastKind = 15;
constexpr float kMinFenceLength = 0.3f;

/** A pool's outline (style). */
enum class PoolShape : uint32_t { Rectangle = 0, Rounded = 1, Oval = 2, Kidney = 3 };
constexpr uint32_t kPoolShapeCount = 4;
/** Pool flags: entry steps across the shallow end, underwater lights, and a ladder near the deep end. */
constexpr uint32_t kPoolSteps = 1u << 0;
constexpr uint32_t kPoolLights = 1u << 1;
constexpr uint32_t kPoolLadder = 1u << 2;
constexpr uint32_t kPoolFlagMask = kPoolSteps | kPoolLights | kPoolLadder;
constexpr float kMinPoolLength = 2.0f;
constexpr float kMaxPoolLength = 30.0f;
constexpr float kMinPoolWidth = 1.5f;
constexpr float kMaxPoolWidth = 15.0f;
// A kidney needs room for its waist: smaller ones would pinch their coping.
constexpr float kMinKidneyLength = 4.0f;
constexpr float kMinKidneyWidth = 2.5f;
constexpr float kMinPoolDepth = 0.6f;
constexpr float kMaxPoolDepth = 3.5f;
// The floor falls from the shallow end to the deep end over a quarter of the length, no steeper than 1 in 1.
constexpr float kPoolSlopeShare = 0.25f;
constexpr float kMinCoping = 0.15f;
constexpr float kMaxCoping = 0.8f;
constexpr float kMinPoolCorner = 0.1f;
constexpr float kMinPoolElevation = -3.0f;
constexpr float kMaxPoolElevation = 6.0f;
constexpr float kMinPoolSteps = 0.6f;

/** A path's edging (style): none, a flush border inside the paving's edge, or a raised curb outside it. */
enum class PathEdging : uint32_t { None = 0, Border = 1, Curb = 2 };
constexpr uint32_t kPathEdgingCount = 3;
constexpr float kMinPathWidth = 0.3f;
constexpr float kMaxPathWidth = 12.0f;
constexpr float kMinPathLength = 0.1f;

/** A deck's sides, in its own frame: front is +z (away from the house when attached), right is +x. */
enum class DeckSide : uint32_t { Front = 0, Left = 1, Right = 2, Back = 3 };
constexpr uint32_t kDeckSideCount = 4;
/** Deck style bits: a railing along each side (bit = side), then the post-cap lights and the stair lights. */
constexpr uint32_t kDeckRailingMask = 0xFu;
constexpr uint32_t kDeckPostLights = 1u << 4;
constexpr uint32_t kDeckStairLights = 1u << 5;
constexpr uint32_t kDeckStyleMask = kDeckRailingMask | kDeckPostLights | kDeckStairLights;
/** Deck stairs: model is 0 for none or the side + 1. */
constexpr uint32_t kNoStairs = 0;
/** Door styles (a door's style): entry doors, patio doors, then garage doors (wide, from the ground, no handle at hand height). */
enum class DoorStyle : uint32_t {
  Flush = 0, Panel = 1, HalfGlass = 2, FullGlass = 3, French = 4, Sliding = 5, Dutch = 6, Barn = 7,
  Craftsman = 8, Shaker = 9, Sidelights = 10, Bifold = 11, ModernSlot = 12, Louvered = 13,
  Arched = 14, ArchedPanel = 15, Farmhouse = 16, DoublePanel = 17, Pivot = 18, TransomEntry = 19, SidelightsTransom = 20,
  Pocket = 21, BarnGlass = 22, SteelGlass = 23, SliderWide = 24, FoldingWall = 25, Screen = 26, Planks = 27, Porthole = 28,
  GarageRaised = 29, GarageCarriage = 30, GarageFlush = 31, GarageGlass = 32, GarageRibbed = 33,
  GarageWindows = 34, GarageBoard = 35, GaragePlank = 36, GarageLong = 37, GarageSlat = 38, GarageCrossbuck = 39
};
constexpr uint32_t kDoorStyleCount = 40;
constexpr uint32_t kFirstGarageStyle = 29;
/** Window styles (a window's style). */
enum class WindowStyle : uint32_t {
  Standard = 0, Picture = 1, DoubleHung = 2, Colonial = 3, Casement = 4, Sliding = 5, Prairie = 6, Transom = 7, Awning = 8,
  SingleHung = 9, Hopper = 10, FrenchCasement = 11, Craftsman = 12, EndVent = 13, GlassBlock = 14,
  Arched = 15, Gothic = 16, Round = 17, Octagon = 18, Diamond = 19, Jalousie = 20, Bay = 21, Bow = 22, Greenhouse = 23, SteelGrid = 24
};
constexpr uint32_t kWindowStyleCount = 25;
/** How high a wall's outside wainscot (brick or stone below the siding) may reach. */
constexpr float kMaxWainscot = kMaxWallHeight;
enum class RoofStyle : uint32_t { Gable = 0, Hip = 1, Shed = 2, Flat = 3, Gambrel = 4, Mansard = 5, Saltbox = 6, DutchGable = 7, Butterfly = 8 };
constexpr uint32_t kRoofStyleCount = 9;
/** Roof flags: ridge and hip caps, gutters along the eaves (with downspouts), a dormer (its walls drop to the roof below it), and a
 * window in a dormer's front wall. */
constexpr uint32_t kRoofRidgeCaps = 1u << 0;
constexpr uint32_t kRoofGutters = 1u << 1;
constexpr uint32_t kRoofDormer = 1u << 2;
constexpr uint32_t kRoofDormerWindow = 1u << 3;
constexpr uint32_t kRoofFlagMask = kRoofRidgeCaps | kRoofGutters | kRoofDormer | kRoofDormerWindow;

/**
 * One record for every kind; each kind uses only some fields and sanitize() resets the rest, so equal objects
 * compare equal and a document reloads exactly.
 *
 * - Block: position (footprint centre at its base), yawDegrees, size, finish.
 * - Wall: centreline a → b on `level`, size.y height, thickness, finish (exterior faces), finish2 (interior faces), and an
 *   optional wainscot on the exterior faces: overhang its height above the wall's base (0 for none), style its finish.
 * - Door, Window: host wall, position.x offset of the opening's centre from the wall's start, position.y sill,
 *   size.x width, size.y height, finish (door leaf, or window frame), style (DoorStyle or WindowStyle), flags (kOpeningShutters…,
 *   doc/Placed.h) and finish2 (shutters and flower box).
 * - Roof: position (footprint centre at eave height), yawDegrees, size.x length along the ridge, size.z span,
 *   style, pitch (degrees), overhang, level, finish (roofing), finish2 (gable ends and dormer walls), finish3 (fascia, soffits,
 *   gutters and window trim), flags (kRoofRidgeCaps…). Roofs that overlap merge into one roof (doc/Roof.h).
 * - Item: model (catalog index, doc/Catalog.h), size (width, height, depth in metres), level, and either free (host 0: position
 *   x and z on the lot, position.y above the level's floor, yawDegrees) or on a wall (host: position.x offset along it, position.y
 *   above the floor of the wall's level, position.z ±1 for the side). See placeItem.
 * - Deck: position.y the walking surface's height above the datum, size.x width, size.z depth, pitch the boards' angle (degrees
 *   from the deck's x axis), style (railings and lights, kDeckRailingMask…), model the stairs' side + 1 (kNoStairs for none),
 *   a.x the stairs' offset from the middle of that side, a.y their width, finish (boards), finish2 (railings and fascia), and
 *   either free (host 0: position x and z the centre, yawDegrees) or attached by its ledger to a wall (host: position.x the
 *   offset of the ledger's middle along the wall, position.z ±1 for the side it stands out from; level is the wall's).
 *   An attached deck moves with its wall and stands free where it was when the wall is deleted. See doc/Deck.h.
 *   A free deck may instead be traced: `outline` its corners in its own frame (u along the frame's x axis, w along z, around
 *   position x and z, turned by yawDegrees), counter-clockwise, at most kMaxDeckOutline; flags bit i set when edge i (corner i to
 *   corner i + 1) lies against the house (no fascia, railing or stairs there); style bit 0 railings along every other edge; model
 *   the stairs' edge + 1; size.x and size.z the outline's extents. An outline that is not a simple polygon is dropped.
 * - Path (driveways, walks, patios): centreline a → b on the lot (always on the ground), thickness its width, pitch its bend (the
 *   signed distance the middle of a circular arc bulges to the left of a → b; 0 is straight), finish (paving), style the edging
 *   (PathEdging), finish2 (the edging's finish). It follows the graded ground; paths whose ends meet join round. See doc/Path.h.
 * - Pool (in-ground swimming pool, on the lot): position x and z its centre, position.y the coping's top above the datum (the water
 *   stands pool::kWaterDrop below it), yawDegrees, size.x length (shallow end at −x, deep end at +x in its own frame), size.z
 *   width, style the shape (PoolShape), thickness the water's depth at the shallow end, pitch at the deep end, overhang the coping's
 *   width, a.x the corner radius (rounded pools), a.y the steps' width (with kPoolSteps), flags (kPoolSteps…), finish (plaster or
 *   tile inside), finish2 (coping), finish3 (waterline tile). The ground is dug out inside it at any height. See doc/Pool.h.
 * - Fence: a → b on the graded ground, size.y height, style (FenceKind), finish, finish2 (posts or caps), and with flags kFenceGate a
 *   gate size.x wide whose middle is position.x along it. Fences whose ends meet share a post. See doc/Fence.h.
 * - Room (the surfaces of one room): position x and z a point in the room on `level`, flags which of its floor (finish), ceiling
 *   (finish2) and walls (finish3) it sets (kRoomFloor…). The last one whose point lies in a room dresses that room.
 * - Stairs (one storey up from `level`), Bed (planting bed), Structure (garden structure) and Rug: position x and z the middle of
 *   the footprint, yawDegrees, size, style (doc/Placed.h), finish, finish2 and finish3, and flags the options its kind has. Stairs:
 *   size.x a flight's width, size.z the overall length up the first flight. A bed's model is what grows in it.
 */
struct Object {
  ObjectId id = kNoObject;
  ObjectKind kind = ObjectKind::Block;
  std::string name;
  glm::vec3 position{0.0f};
  float yawDegrees = 0.0f;
  glm::vec3 size{1.0f};
  uint32_t finish = 0;
  uint32_t finish2 = 0;
  uint32_t level = 0;
  ObjectId host = kNoObject;
  uint32_t style = 0;
  glm::vec2 a{0.0f};
  glm::vec2 b{0.0f};
  float thickness = 0.0f;
  float pitch = 0.0f;
  float overhang = 0.0f;
  uint32_t model = 0;
  uint32_t finish3 = 0;
  uint32_t flags = 0;
  std::vector<glm::vec2> outline;

  glm::vec3 centre() const { return position + glm::vec3(0.0f, size.y * 0.5f, 0.0f); }
  bool isOpening() const { return kind == ObjectKind::Door || kind == ObjectKind::Window; }
  /** Openings and wall-mounted items: they live on a wall, move with it and go when it is deleted. */
  bool isHosted() const { return isOpening() || (kind == ObjectKind::Item && host != kNoObject); }
  /** Anything that rides on a wall and is refitted when the wall changes: hosted objects and decks attached by a ledger. */
  bool onWall() const { return isHosted() || (kind == ObjectKind::Deck && host != kNoObject); }
  float length() const { return glm::length(b - a); }
  /** A deck drawn as a traced outline rather than a rectangle. */
  bool traced() const { return kind == ObjectKind::Deck && !outline.empty(); }
  bool operator==(const Object& other) const;
};

float levelElevation(uint32_t level);
std::string_view kindKey(ObjectKind kind);
std::string_view roofStyleKey(uint32_t style);
std::string_view deckSideKey(DeckSide side);
std::string_view pathEdgingKey(uint32_t edging);
std::string_view poolShapeKey(uint32_t shape);
std::string_view doorStyleKey(uint32_t style);
std::string_view windowStyleKey(uint32_t style);
std::optional<DeckSide> deckSideFromKey(std::string_view key);

// The lot's ground: a height grid (empty while the lot is flat) that eases back to level past the lot's edge.
constexpr float kTerrainCell = 0.5f;
constexpr uint32_t kMaxTerrainSamples = 129;
constexpr float kMinGrade = -8.0f;
constexpr float kMaxGrade = 8.0f;
constexpr float kTerrainMargin = 16.0f;

struct Terrain {
  uint32_t columns = 0;
  uint32_t rows = 0;
  // Row by row from the lot's (-x, -z) corner, in metres rounded to mm.
  std::vector<float> heights;
  bool flat() const { return heights.empty(); }
  bool operator==(const Terrain& other) const { return columns == other.columns && rows == other.rows && heights == other.heights; }
};

// How the lawn is mown: the pattern the mower's passes leave, how far apart they are, which way they run, and how long it is cut.
enum class LawnPattern : uint32_t { Plain = 0, Stripes = 1, Diamonds = 2, Checker = 3 };
constexpr uint32_t kLawnPatternCount = 4;
constexpr float kMinGrassLength = 0.02f;
constexpr float kMaxGrassLength = 0.4f;
constexpr float kMinStripe = 0.4f;
constexpr float kMaxStripe = 4.0f;

struct Lawn {
  LawnPattern pattern = LawnPattern::Stripes;
  float length = 0.06f;
  float stripe = 1.0f;
  float angle = 0.0f;
  bool operator==(const Lawn& other) const {
    return pattern == other.pattern && length == other.length && stripe == other.stripe && angle == other.angle;
  }
};

struct Lot {
  float width = 30.0f;
  float depth = 24.0f;
  Lawn lawn;
  Terrain terrain;
  bool operator==(const Lot& other) const {
    return width == other.width && depth == other.depth && lawn == other.lawn && terrain == other.terrain;
  }
};

struct Document {
  uint32_t schema = kSchemaVersion;
  std::string name = "Untitled project";
  Lot lot;
  std::vector<Object> objects;
  ObjectId nextId = 1;

  Object* find(ObjectId id);
  const Object* find(ObjectId id) const;
};

struct ValidationReport {
  uint32_t corrected = 0;
  uint32_t removed = 0;
  std::vector<std::string> notes;
  bool clean() const { return corrected == 0 && removed == 0; }
};

uint32_t finishCount();
uint32_t defaultFinish(std::string_view key);
std::string_view finishKey(uint32_t finish);
std::optional<uint32_t> finishFromKey(std::string_view key);

float normalizeYaw(float degrees);
void sanitize(Object& object, const Lot& lot, ValidationReport* report = nullptr);
/** Rules that need the rest of the document: a hosted object's host must be a wall, and the object must fit on it. */
bool fitToDocument(Object& object, const Document& document);
ValidationReport validate(Document& document);
/** The first id at or after document.nextId (wrapping within 1..kMaxObjectId) that no object uses. */
/** The cursor if it is free, else the next id after it that is neither in use nor in `reserved` (wrapping past the top). */
ObjectId allocateId(const Document& document, const std::unordered_set<ObjectId>* reserved = nullptr);

struct LoadResult {
  bool ok = false;
  std::string error;
  ValidationReport report;
};

std::string toJson(const Document& document);
LoadResult fromJson(std::string_view json, Document& out);

}
