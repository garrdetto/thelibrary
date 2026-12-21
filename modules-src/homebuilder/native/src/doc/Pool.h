#pragma once

#include <cstdint>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Document.h"
#include "render/MeshData.h"

namespace hb::pool {

// Real sizes (metres): what a pool builder pours, tiles and sets.
// The water stands this far below the coping's top; the coping is this thick and reaches this far past the wall over the water.
constexpr float kWaterDrop = 0.15f;
constexpr float kCopingThickness = 0.05f;
constexpr float kCopingLip = 0.03f;
// The waterline tile runs from under the coping to this far below the water.
constexpr float kTileBelowWater = 0.1f;
// The shell under the coping's outer edge stops this far inside it.
constexpr float kBeamReveal = 0.03f;
// The ground is dug out this far past the pool's wall, under the coping.
constexpr float kDigReach = 0.04f;
// Steps rise at most this much, with treads this deep (shallower when the shallow end is short), and none shallower than kMinTread.
constexpr float kMaxStepRise = 0.3f;
constexpr float kStepTread = 0.4f;
constexpr float kMinTread = 0.25f;
// The share of the length the shallow end's flat floor takes, where steps may go.
constexpr float kShallowShare = 0.4f;
// Underwater lights: how far below the water, and the lens's radius.
constexpr float kLightDepth = 0.45f;
constexpr float kLensRadius = 0.13f;
// Detailed pool geometry for the whole document stops here; pools past it are drawn plain (coping and water).
constexpr size_t kMaxPoolVertices = 1500000;
// The water's surface: a finish of its own that the renderer draws see-through (see Scene), not one of the document's finishes.
constexpr uint32_t kWaterFinish = 0xFFFFFFF1u;
// Light lenses: a cool glow of their own (see Scene), like the decks' warm lamps.
constexpr uint32_t kPoolLampFinish = 0xFFFFFFF2u;

/** How a part of a pool is drawn: as an ordinary surface, as water, or as a surface under the water (dimmed and lit by caustics). */
enum class Surface : uint32_t { Plain = 0, Water = 1, Underwater = 2 };

/** Where a pool stands: its centre and axes on the lot (x along its length toward the deep end, z across it). */
struct Frame {
  glm::vec2 centre{0.0f};
  glm::vec2 x{1.0f, 0.0f};
  glm::vec2 z{0.0f, 1.0f};
  glm::vec2 world(glm::vec2 local) const { return centre + x * local.x + z * local.y; }
  glm::vec3 world(glm::vec2 local, float y) const {
    const glm::vec2 p = world(local);
    return {p.x, y, p.y};
  }
};

Frame frame(const doc::Object& pool);
float waterLevel(const doc::Object& pool);
/** The water's depth at a point along the pool's length (its own x, from −length/2 at the shallow end). */
float depthAt(const doc::Object& pool, float u);

/** A point of the wall's outline (counter-clockwise, in the pool's own frame) and the vector that moves it out by one metre. */
struct OutlinePoint {
  glm::vec2 p{0.0f};
  glm::vec2 out{0.0f};
};
std::vector<OutlinePoint> outline(const doc::Object& pool, bool coarse = false);
/** The outline moved out by `offset` (in by a negative one), in the pool's own frame. */
std::vector<glm::vec2> offsetOutline(const std::vector<OutlinePoint>& outline, float offset);
/** On the lot: where the ground is dug out (the wall's outline a little way under the coping). */
std::vector<glm::vec2> digOutline(const doc::Object& pool);
/** On the lot: the coping's outer edge, the pool's whole footprint. */
std::vector<glm::vec2> footprint(const doc::Object& pool);

/** The entry steps: how many there are (none when the shallow end cannot fit them), each one's rise and tread. */
struct Steps {
  int count = 0;
  float rise = 0.0f;
  float tread = 0.0f;
};
Steps steps(const doc::Object& pool);

struct Light {
  glm::vec3 position{0.0f};
  glm::vec3 colour{1.0f};
  float intensity = 0.0f;
  float range = 0.0f;
};

struct Piece {
  uint32_t finish = 0;
  Surface surface = Surface::Plain;
  MeshData mesh;
};

/**
 * The meshes of a pool, by finish and surface. Surfaces under the water carry the water's height in their u coordinate (their
 * own textures map from world position); the water carries the depth below it in u.
 */
struct Geometry {
  std::vector<Piece> pieces;
  std::vector<Light> lights;
};

Geometry build(const doc::Object& pool, const doc::Lot& lot);
/** Coping and water only, on a coarse outline: what a pool past the document's geometry budget is drawn as. */
Geometry buildSimple(const doc::Object& pool);

}
