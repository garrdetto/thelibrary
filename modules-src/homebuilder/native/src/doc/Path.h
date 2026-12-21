#pragma once

#include <utility>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Document.h"
#include "render/MeshData.h"

namespace hb::path {

// Paving sits this far above the graded ground; its sides reach kSkirt below it, so a path never floats over a dip.
constexpr float kLift = 0.03f;
constexpr float kSkirt = 0.06f;
// Where finishes differ, overlapping paving would fight: each finish sits a little higher than the one before it.
constexpr float kFinishStep = 0.002f;
// Spacing of the paving's vertices along and across, so it follows the ground's 0.5 m cells.
constexpr float kStep = 0.25f;
constexpr float kAcross = 0.4f;
constexpr float kEdgeStep = 0.1f;
constexpr float kMaxTurn = 0.0873f;
// Edgings: a flush border inside the paving's edge, or a raised curb outside it.
constexpr float kBorderWidth = 0.2f;
constexpr float kBorderLift = 0.003f;
constexpr float kCurbWidth = 0.15f;
constexpr float kCurbHeight = 0.1f;
// Detailed path geometry for the whole document stops here; paths past it are drawn coarse and without edging.
constexpr size_t kMaxPathVertices = 1500000;
// A coarse path has at most this many segments along it, so paths past the budget cost a bounded amount each.
constexpr int kCoarseSegments = 16;
// The most vertices a coarse path can have (the doc tests hold build() to it).
constexpr size_t kMaxCoarseVertices = 256;
// A path with more neighbours than this draws no edging (each edging piece is tested against every neighbour).
constexpr size_t kMaxNeighbours = 48;

/** Points along a path's centreline (a straight run, or the circular arc its bend makes) with unit tangents. */
struct Centreline {
  std::vector<glm::vec2> points;
  std::vector<glm::vec2> tangents;
  float length = 0.0f;
};
Centreline centreline(const doc::Object& path, float step, int maxSegments = 4096);

/** The largest bend a path of this length and width may take: a half circle, and never so tight that its inside folds. */
float maxBend(float length, float width);
/** How far a point is from a path's centreline (straight or arc). */
float distanceToCentreline(const doc::Object& path, glm::vec2 point);
/** Whether a point lies on a path's paving. */
bool covers(const doc::Object& path, glm::vec2 point, float margin = 0.0f);
/** The height of the paving's top at a point. */
float surfaceHeight(const doc::Lot& lot, uint32_t finish, glm::vec2 point);

/** The other paths a path meets, and which of its ends join another path's end. */
struct Context {
  std::vector<const doc::Object*> neighbours;
  bool joinedA = false;
  bool joinedB = false;
  // Whether this path draws the edging around a joined end's half circle: the lowest-numbered path at each joint does.
  bool rimA = true;
  bool rimB = true;
  // At each joined end, the directions the other paths leave the joint in: the round join fills only the part they leave open.
  std::vector<glm::vec2> awayA;
  std::vector<glm::vec2> awayB;
};
Context context(const doc::Object& path, const std::vector<const doc::Object*>& paths);

struct Geometry {
  std::vector<std::pair<uint32_t, MeshData>> meshes;
};

/** Paving with ground-following top, sides, round joins and edging; `coarse` drops the detail (past the budget). */
Geometry build(const doc::Object& path, const Context& context, const doc::Lot& lot, bool coarse = false);

}
