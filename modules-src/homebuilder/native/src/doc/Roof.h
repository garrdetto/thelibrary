#pragma once

#include <cstdint>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Arch.h"
#include "doc/Document.h"

namespace hb::arch {

/** A half-space dot(n, p) <= d in world space, n of unit length. */
struct HalfSpace {
  glm::dvec3 n{0.0, 1.0, 0.0};
  double d = 0.0;
};

/** A convex volume: the points inside all of its half-spaces. */
using ConvexVolume = std::vector<HalfSpace>;

/**
 * A roof's solid as a union of convex pieces (one for most styles; a Dutch gable is a gable block on a hip, a butterfly two sheds).
 * Each piece has a core (its footprint from the walls' tops, or a dormer's foot, up to the roof surface) and a slab under each of
 * its roof faces (the roofing's thickness, overhang included). Roofs merge by cutting every face away where it is inside another
 * roof's cores or slabs.
 */
struct RoofPiece {
  /** core and hull list the roof faces' half-spaces first (topCount of them), then +x, -x, +z, -z sides in the roof's frame, then the bottom. */
  size_t topCount = 0;
  ConvexVolume core;
  /** The core's footprint and roof surface, with the overhang: its top half-spaces are the roof faces. */
  ConvexVolume hull;
  std::vector<ConvexVolume> slabs;
  /** The convex outline of each roof face, on the plane of hull top half-space faceOf[i]. */
  std::vector<std::vector<glm::dvec3>> faces;
  std::vector<size_t> faceOf;
};

struct RoofSolid {
  const doc::Object* object = nullptr;
  std::vector<RoofPiece> pieces;
  /** Roofing thickness, measured vertically. */
  double thickness = 0.14;
  /** False for flat roofs: they have no gable walls. */
  bool walls = true;
  /** Where a dormer's walls stop (world height): the base of the roof it stands on, or its own base. */
  double foot = 0.0;
  /** A dormer window's opening in the front wall (+x end): four corners, empty for none. */
  std::vector<glm::dvec3> window;
};

/** The solids of every roof in the document, in document order. */
std::vector<RoofSolid> roofSolids(const doc::Document& document);

/** Highest roof surface over (x, z) among the solids, skipping `skip`; -infinity where none covers the point. */
double roofSurfaceAt(const std::vector<RoofSolid>& solids, glm::dvec2 point, const doc::Object* skip = nullptr);

/** Builds every roof, merged where roofs overlap, with gable walls, dormer walls and windows, fascia, soffits, caps and gutters. */
void buildRoofs(Model& model, const doc::Document& document);

/**
 * Roofs over `level`: the outline of its rooms (or of its walls when no room is closed) widened to the walls' outer faces, lined
 * up with the floor's longest wall and split into overlapping rectangles, largest first, at most kMaxAutoRoofs. Each later
 * rectangle runs its ridge into the roof it adjoins, as far as that roof's ridge, so the roofs meet in valleys once merged.
 * Empty when the level has no walls.
 */
constexpr size_t kMaxAutoRoofs = 8;
std::vector<doc::Object> autoRoofs(const doc::Document& document, const Model& model, uint32_t level, uint32_t style);

}
