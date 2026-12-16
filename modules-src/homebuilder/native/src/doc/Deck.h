#pragma once

#include <array>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Document.h"
#include "render/MeshData.h"

namespace hb::deck {

// Real framing and finish sizes (metres): what a carpenter builds a deck from.
constexpr float kBoardWidth = 0.14f;
constexpr float kBoardThickness = 0.025f;
constexpr float kBoardGap = 0.005f;
constexpr float kMaxBoardLength = 4.8f;
constexpr float kJoistDepth = 0.235f;
constexpr float kJoistWidth = 0.045f;
constexpr float kJoistSpacing = 0.4f;
constexpr float kBeamDepth = 0.235f;
constexpr float kPostSize = 0.14f;
constexpr float kMaxPostSpacing = 2.4f;
constexpr float kFootingSize = 0.3f;
constexpr float kRailHeight = 1.07f;
constexpr float kMaxRailPostSpacing = 1.8f;
constexpr float kBalusterSize = 0.038f;
constexpr float kBalusterGap = 0.095f;
constexpr float kMaxRise = 0.19f;
constexpr float kTread = 0.27f;
// The nosing past each tread's riser, and the concrete pad at the foot: its reach past the stairs' sides and its depth.
constexpr float kNosing = 0.025f;
constexpr float kPadMargin = 0.15f;
constexpr float kPadDepth = 0.9f;
// The most risers a straight run may have (6 m up plus 8 m of graded fall is 74).
constexpr int kMaxRisers = 80;
// Detailed deck geometry for the whole document stops here; decks past it are drawn as plain slabs.
constexpr size_t kMaxDeckVertices = 2000000;
// Lamp lenses: a finish of their own that glows (see Scene), not one of the document's finishes.
constexpr uint32_t kLampFinish = 0xFFFFFFF0u;
// Decks lower than this need no railing; stairs with more risers than this get handrails.
constexpr float kGuardHeight = 0.76f;
constexpr int kHandrailRisers = 3;

/** Where a deck stands: its centre on the walking surface and its axes (x across, z out from the ledger toward the front). */
struct Frame {
  glm::vec2 centre{0.0f};
  glm::vec2 x{1.0f, 0.0f};
  glm::vec2 z{0.0f, 1.0f};
  float yawDegrees = 0.0f;
  float elevation = 0.0f;

  glm::vec2 world(float u, float w) const { return centre + x * u + z * w; }
  glm::vec3 world(float u, float y, float w) const {
    const glm::vec2 p = world(u, w);
    return {p.x, y, p.y};
  }
};

/** The deck's frame: free decks from their own pose, attached decks from their wall (null when the wall is missing). */
Frame frame(const doc::Object& deck, const doc::Object* wall);
/** The deck's footprint corners on the walking surface, counter-clockwise from the back left. */
std::array<glm::vec2, 4> corners(const doc::Object& deck, const Frame& frame);
/** The same deck standing free where it stands now: what a deck becomes when its wall is deleted. */
doc::Object detached(const doc::Object& deck, const doc::Object& wall);

/** The run of stairs down from a deck side: how many risers, and the height of the ground where they land. */
struct Stairs {
  int risers = 0;
  float rise = 0.0f;
  float run = 0.0f;
  float foot = 0.0f;
  // The lowest ground under the pad at the foot, which the pad reaches down to.
  float padBottom = 0.0f;
};
Stairs stairs(const doc::Object& deck, const Frame& frame, const doc::Lot& lot);

/** A light fitting on a deck: a warm lamp at a point, its strength in candela-like units, and how far it reaches. */
struct Light {
  glm::vec3 position{0.0f};
  glm::vec3 colour{1.0f};
  float intensity = 0.0f;
  float range = 0.0f;
};

/** The meshes of a deck, by finish, with UVs in metres running along each board's grain; and its light fittings. */
struct Geometry {
  std::vector<std::pair<uint32_t, MeshData>> meshes;
  std::vector<Light> lights;
};

Geometry build(const doc::Object& deck, const doc::Object* wall, const doc::Lot& lot);

/** A plain slab in the deck's outline and decking finish: what a deck past the document's geometry budget is drawn as. */
Geometry buildSimple(const doc::Object& deck, const doc::Object* wall);

}
