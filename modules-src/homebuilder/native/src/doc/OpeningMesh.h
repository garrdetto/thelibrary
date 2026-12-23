#pragma once

#include <deque>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Arch.h"
#include "doc/ArchMesh.h"
#include "doc/Document.h"

namespace hb::arch {

/** The finishes openings and floors use that no one chooses. */
struct Finishes {
  uint32_t trim = doc::defaultFinish("trim-white");
  uint32_t glass = doc::defaultFinish("glass-clear");
  uint32_t metal = doc::defaultFinish("metal-steel");
  uint32_t black = doc::defaultFinish("metal-black");
  uint32_t floor = doc::defaultFinish("floor-maple");
  uint32_t ceiling = doc::defaultFinish("drywall-white");
};
const Finishes& finishes();

enum class Curve : uint32_t { Flat = 0, Arch = 1, Segment = 2, Pointed = 3, Round = 4, Octagon = 5 };

/** The outline of an opening: a rectangle whose top (and for round ones its bottom) follows a curve. */
struct Shape {
  Curve curve = Curve::Flat;
  float u0 = 0.0f;
  float u1 = 0.0f;
  float y0 = 0.0f;
  float y1 = 0.0f;

  bool both() const { return curve == Curve::Round || curve == Curve::Octagon; }
  float rise() const;
  /** The point at t (−1 at the left end, 1 at the right) of the top edge, `inset` in from the outline. */
  glm::vec2 top(float t, float inset = 0.0f) const;
  glm::vec2 bottom(float t, float inset = 0.0f) const;
  Shape inset(float by, float below = -1.0f) const;
};
Shape doorShape(uint32_t style, float u0, float u1, float y0, float y1);
Shape windowShape(uint32_t style, float u0, float u1, float y0, float y1);

struct LeafMesh {
  Leaf leaf;
  mesh::PartSet set;
};

/** The local frame of a wall: u along it from a, y up from its base, w across it along n. */
struct OpeningFrame {
  glm::vec3 origin;
  glm::vec3 U;
  glm::vec3 N;
  float cut;
  mesh::PartSet* set;
  std::deque<LeafMesh>* leaves = nullptr;
  bool mirror = false;
  float mirrorSum = 0.0f;

  glm::vec3 at(float u, float y, float w) const { return origin + U * (mirror ? mirrorSum - u : u) + mesh::kUp * std::min(y, cut) + N * w; }
  void box(uint32_t finish, glm::vec3 lo, glm::vec3 hi) const;
  void quad(uint32_t finish, glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d, glm::vec3 towards) const;
  void glass(float u0, float u1, float y0, float y1, float w) const;
  void frame(uint32_t finish, float u0, float u1, float y0, float y1, float bar, float w0, float w1, float bottom = -1.0f) const;
  void muntins(uint32_t finish, float u0, float u1, float y0, float y1, int cols, int rows, float w, float bar = 0.022f) const;
  void panel(uint32_t finish, float u0, float u1, float y0, float y1, float half, float proud = 0.008f) const;
  /**
   * A raised panel on the face at depth `half` on this side: a rounded moulding, a sunk line inside it, then a field with sloped
   * edges. Its slopes catch the light from different sides, so the panel reads in the shade too.
   */
  void moulding(uint32_t finish, float u0, float u1, float y0, float y1, float half, float side, float proud) const;
  void facePanel(uint32_t finish, float u0, float u1, float y0, float y1, float half, float side, float proud) const;
  void handle(float u, float y) const;
  /** A flat bar from (u, y) to (u, y), `wide` across, between depths w0 and w1. */
  void bar(uint32_t finish, glm::vec2 from, glm::vec2 to, float wide, float w0, float w1) const;
  /** Everything inside a shape, and the band between two insets of it. */
  void slab(uint32_t finish, const Shape& shape, float w0, float w1) const;
  /** The wall between a shape and the rectangle it is cut in, at depth w facing `side`; and the lining of the shape itself. */
  void infill(uint32_t finish, const Shape& shape, float w, float side) const;
  void lining(uint32_t finish, const Shape& shape, float w0, float w1) const;
  void ring(uint32_t finish, const Shape& shape, float outer, float inner, float w0, float w1, bool sill) const;
  /** A flat plate on an outline of (u, w) corners, and the same frame turned to run from p to q in plan. */
  void plate(uint32_t finish, const std::vector<glm::vec2>& outline, float y0, float y1) const;
  OpeningFrame turned(glm::vec2 p, glm::vec2 q) const;

  /** The same frame, drawing into a leaf that moves on its own. */
  OpeningFrame moving(const Leaf& leaf) const;
  OpeningFrame hinged(float hinge, float free, float w = 0.0f, float degrees = 92.0f) const;
  OpeningFrame sliding(float by, float across = 0.0f) const;
  OpeningFrame folding(float hinge, float joint, int slot, int second) const;
};

int countFor(float length, float each, int least);
void buildDoor(const OpeningFrame& o, const doc::Object& door, float L0, float L1, float B, float T, float ext, float half);
void buildWindow(const OpeningFrame& o, const doc::Object& window, float G0, float G1, float B, float T, float ext, float half);
/** Shutters, a flower box and a header cap on the outside face, `half` the wall's half thickness. */
void buildOpeningExtras(const OpeningFrame& o, const doc::Object& opening, const Shape& hole, float ext, float half, uint32_t trim);
/** Cuts a garage door's mesh into sections that roll up under the ceiling. */
void rollSections(const OpeningFrame& o, mesh::PartSet& whole, float L0, float L1, float B, float T, int sections, float ext);

}
