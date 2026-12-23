#include "doc/Arch.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <unordered_map>
#include <unordered_set>

#include <glm/gtc/constants.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include "doc/ArchMesh.h"
#include "doc/Area.h"
#include "doc/Deck.h"
#include "doc/Fence.h"
#include "doc/Garden.h"
#include "doc/OpeningMesh.h"
#include "doc/Path.h"
#include "doc/Placed.h"
#include "doc/Pool.h"
#include "doc/Polygon.h"
#include "doc/Roof.h"
#include "doc/Stairs.h"
#include "doc/Terrain.h"

namespace hb::arch {

namespace {

using namespace mesh;
using doc::Document;
using doc::Object;
using doc::ObjectKind;

constexpr float kFrameWidth = 0.06f;

float cross2(glm::vec2 a, glm::vec2 b) { return a.x * b.y - a.y * b.x; }
glm::vec3 lift(glm::vec2 p, float y) { return {p.x, y, p.y}; }
glm::vec2 perp(glm::vec2 d) { return {-d.y, d.x}; }

struct WallGeom {
  const Object* object = nullptr;
  glm::vec2 a{0.0f}, b{0.0f}, d{1.0f, 0.0f}, n{0.0f, 1.0f};
  float length = 0.0f;
  float thickness = 0.15f;
  float height = 3.0f;
  float base = 0.0f;
  // corner[end][side]: end 0 is a, end 1 is b; side 0 is the +n face, side 1 the −n face.
  std::array<std::array<glm::vec2, 2>, 2> corner{};
  std::array<bool, 2> cap{true, true};
  std::array<bool, 2> hub{false, false};

  glm::vec2 end(int e) const { return e == 0 ? a : b; }
  float u(glm::vec2 p) const { return glm::dot(p - a, d); }
};

WallGeom wallGeom(const Object& object) {
  WallGeom w;
  w.object = &object;
  w.a = object.a;
  w.b = object.b;
  w.length = glm::length(w.b - w.a);
  w.d = w.length > 1e-6f ? (w.b - w.a) / w.length : glm::vec2(1.0f, 0.0f);
  w.n = perp(w.d);
  w.thickness = object.thickness;
  w.height = object.size.y;
  w.base = doc::levelElevation(object.level);
  for (int e = 0; e < 2; ++e) {
    w.corner[e][0] = w.end(e) + w.n * (w.thickness * 0.5f);
    w.corner[e][1] = w.end(e) - w.n * (w.thickness * 0.5f);
  }
  return w;
}

/** Where a face line (point + offset, along dirA) meets a neighbour's face line; falls back to a square end. */
glm::vec2 meet(glm::vec2 point, glm::vec2 dirA, glm::vec2 offsetA, glm::vec2 dirB, glm::vec2 offsetB) {
  glm::vec2 out;
  const glm::vec2 fallback = point + offsetA;
  if (!geom::intersectLines(point + offsetA, dirA, point + offsetB, dirB, out)) return fallback;
  const float reach = 4.0f * std::max(glm::length(offsetA), glm::length(offsetB)) + 0.01f;
  return glm::length(out - point) > reach ? fallback : out;
}

void joinWalls(std::vector<WallGeom>& walls) {
  struct Member {
    size_t wall;
    int end;
    glm::vec2 out;
    float half;
    float angle;
  };
  for (size_t i = 0; i < walls.size(); ++i) {
    for (int e = 0; e < 2; ++e) {
      WallGeom& w = walls[i];
      const glm::vec2 point = w.end(e);
      std::vector<Member> members;
      for (size_t j = 0; j < walls.size(); ++j) {
        for (int f = 0; f < 2; ++f) {
          if (glm::length(walls[j].end(f) - point) > kJoinTolerance) continue;
          const glm::vec2 out = f == 0 ? walls[j].d : -walls[j].d;
          members.push_back({j, f, out, walls[j].thickness * 0.5f, std::atan2(out.y, out.x)});
        }
      }
      if (members.size() >= 2) {
        std::sort(members.begin(), members.end(), [](const Member& x, const Member& y) { return x.angle < y.angle; });
        const size_t m = members.size();
        size_t index = 0;
        for (size_t k = 0; k < m; ++k) {
          if (members[k].wall == i && members[k].end == e) index = k;
        }
        const Member& self = members[index];
        const Member& next = members[(index + 1) % m];
        const Member& prev = members[(index + m - 1) % m];
        const glm::vec2 left = perp(self.out);
        const glm::vec2 leftCorner = meet(point, self.out, left * self.half, next.out, -perp(next.out) * next.half);
        const glm::vec2 rightCorner = meet(point, self.out, -left * self.half, prev.out, perp(prev.out) * prev.half);
        // At end a the outgoing direction is d, so its left is +n; at end b it is −d, so its left is −n.
        w.corner[e][0] = e == 0 ? leftCorner : rightCorner;
        w.corner[e][1] = e == 0 ? rightCorner : leftCorner;
        w.cap[e] = false;
        w.hub[e] = m >= 3;
        continue;
      }
      // A T: this end stops against the face of a wall that runs on past it.
      const glm::vec2 from = w.end(1 - e);
      for (size_t j = 0; j < walls.size(); ++j) {
        if (j == i) continue;
        const WallGeom& host = walls[j];
        const float s = glm::dot(point - host.a, host.d);
        if (s <= kJoinTolerance || s >= host.length - kJoinTolerance) continue;
        if (std::abs(cross2(host.d, point - host.a)) > host.thickness * 0.5f + kJoinTolerance) continue;
        if (std::abs(cross2(w.d, host.d)) < 0.2f) continue;
        const float side = cross2(host.d, from - host.a) >= 0.0f ? 1.0f : -1.0f;
        const glm::vec2 face = host.a + host.n * side * (host.thickness * 0.5f);
        glm::vec2 plus;
        glm::vec2 minus;
        if (!geom::intersectLines(point + w.n * (w.thickness * 0.5f), w.d, face, host.d, plus)) continue;
        if (!geom::intersectLines(point - w.n * (w.thickness * 0.5f), w.d, face, host.d, minus)) continue;
        w.corner[e][0] = plus;
        w.corner[e][1] = minus;
        w.cap[e] = false;
        break;
      }
    }
  }
}

constexpr float kBaseboard = 0.095f;
constexpr float kBaseboardDepth = 0.013f;

struct Hole {
  float u0, u1, y0, y1;
  const Object* object;
  int exteriorSide = 0;
  /** The first of its leaves in Model::leaves, which every cut of the wall shares. */
  int32_t firstLeaf = -1;

  Shape shape() const {
    return object->kind == ObjectKind::Door ? doorShape(object->style, u0, u1, y0, y1) : windowShape(object->style, u0, u1, y0, y1);
  }
};

/** A stretch of one wall face that looks onto the same room (or outdoors). */
struct Stretch {
  float u0 = 0.0f;
  float u1 = 0.0f;
  bool interior = false;
  uint32_t finish = 0;
};

struct Cut {
  float height;
  uint32_t variants;
};

std::vector<Cut> cutsFor(float height) {
  std::vector<Cut> cuts;
  const auto add = [&cuts](float h, uint32_t bit) {
    for (Cut& cut : cuts) {
      if (std::abs(cut.height - h) < 1e-4f) {
        cut.variants |= bit;
        return;
      }
    }
    cuts.push_back({h, bit});
  };
  add(height, VariantFull);
  add(std::min(height, kLowCut), VariantLow);
  add(std::min(height, kBaseCut), VariantBase);
  return cuts;
}

/** What each stretch of a wall's face (side 0 is +n) between u0 and u1 looks onto, and the finish it wears. */
std::vector<Stretch> stretches(const Document& document, const WallGeom& w, int side, float u0, float u1, const std::vector<Room>& rooms) {
  const Object& wall = *w.object;
  const float half = w.thickness * 0.5f;
  const glm::vec2 probe = w.n * ((side == 0 ? 1.0f : -1.0f) * (half + 0.15f));
  std::vector<float> breaks{u0, u1};
  for (const Room& room : rooms) {
    if (room.level != wall.level) continue;
    for (const glm::vec2 p : room.polygon) {
      const float u = w.u(p);
      if (u > u0 + 0.01f && u < u1 - 0.01f && std::abs(glm::dot(p - w.a, w.n)) < half + 0.05f) breaks.push_back(u);
    }
  }
  std::sort(breaks.begin(), breaks.end());
  std::vector<Stretch> out;
  for (size_t i = 0; i + 1 < breaks.size(); ++i) {
    if (breaks[i + 1] - breaks[i] < 1e-3f) continue;
    const Room* room = roomAt(rooms, wall.level, w.a + w.d * ((breaks[i] + breaks[i + 1]) * 0.5f) + probe);
    Stretch stretch{breaks[i], breaks[i + 1], room != nullptr, room ? wall.finish2 : wall.finish};
    if (room) {
      const Object* dress = dressing(document, *room);
      if (dress && (dress->flags & doc::kRoomWalls)) stretch.finish = dress->finish3;
    }
    if (!out.empty() && out.back().interior == stretch.interior && out.back().finish == stretch.finish) out.back().u1 = stretch.u1;
    else out.push_back(stretch);
  }
  if (!out.empty()) {
    out.front().u0 = u0;
    out.back().u1 = u1;
  }
  return out;
}

void buildOpening(Model& model, const WallGeom& w, Hole& hole, float cutHeight, uint32_t variants) {
  const Finishes& f = finishes();
  const Object& opening = *hole.object;
  const glm::vec3 origin = lift(w.a, w.base);
  const glm::vec3 U(w.d.x, 0.0f, w.d.y);
  const glm::vec3 N(w.n.x, 0.0f, w.n.y);
  const float top = std::min(hole.y1, cutHeight);
  if (hole.y0 >= top) return;
  const float half = w.thickness * 0.5f;
  const auto at = [&](float u, float y, float wv) { return origin + U * u + kUp * y + N * wv; };
  PartSet set;
  const Shape shape = hole.shape();
  const bool curved = shape.curve != Curve::Flat;

  Builder reveal = set[w.object->finish2];
  if (!curved) {
  reveal.quad(at(hole.u0, hole.y0, -half), N * w.thickness, kUp * (top - hole.y0), U);
  reveal.quad(at(hole.u1, hole.y0, -half), N * w.thickness, kUp * (top - hole.y0), -U);
  if (hole.y1 <= cutHeight) reveal.quad(at(hole.u0, hole.y1, -half), U * (hole.u1 - hole.u0), N * w.thickness, -kUp);
  if (hole.y0 > 0.0f) reveal.quad(at(hole.u0, hole.y0, -half), U * (hole.u1 - hole.u0), N * w.thickness, kUp);
  }

  std::deque<LeafMesh> leaves;
  const bool mirrored = opening.flags & doc::kOpeningMirror;
  const OpeningFrame o{origin, U, N, cutHeight, &set, &leaves, mirrored, hole.u0 + hole.u1};
  const float depth = half + 0.015f;
  const bool door = opening.kind == ObjectKind::Door;
  const bool garage = door && opening.style >= doc::kFirstGarageStyle;
  const uint32_t frame = door ? f.trim : opening.finish;
  const float fw = garage ? 0.09f : kFrameWidth;
  // The side of the wall that faces outdoors: +n unless only the +n side is a room.
  const float ext = hole.exteriorSide == 1 ? -1.0f : 1.0f;
  if (curved) {
    o.lining(w.object->finish2, shape, -half, half);
    o.ring(frame, shape, 0.0f, fw, -depth, depth, !door);
  } else {
  o.box(frame, {hole.u0, hole.y0, -depth}, {hole.u0 + fw, hole.y1, depth});
  o.box(frame, {hole.u1 - fw, hole.y0, -depth}, {hole.u1, hole.y1, depth});
  o.box(frame, {hole.u0 + fw, hole.y1 - fw, -depth}, {hole.u1 - fw, hole.y1, depth});
  if (!door) o.box(frame, {hole.u0 + fw, hole.y0, -depth}, {hole.u1 - fw, hole.y0 + fw, depth});
  }
  if (door) {
    buildDoor(o, opening, hole.u0 + fw, hole.u1 - fw, hole.y0, hole.y1 - fw, ext, half);
  } else {
    buildWindow(o, opening, hole.u0 + fw, hole.u1 - fw, hole.y0 + fw, hole.y1 - fw, ext, half);
    if (hole.y0 > 0.1f && !shape.both()) {
      const float sign = ext;
      const float inner = sign * half;
      const float outer = sign * (half + 0.05f);
      o.box(frame, {hole.u0 - 0.04f, hole.y0 - 0.04f, std::min(inner, outer)}, {hole.u1 + 0.04f, hole.y0, std::max(inner, outer)});
    }
  }

  Part prototype;
  prototype.owner = opening.id;
  prototype.wall = w.object->id;
  prototype.level = w.object->level;
  prototype.variants = variants;
  prototype.role = Role::Opening;
  if (cutHeight >= hole.y1 - 1e-4f || cutHeight > hole.y0 + 0.3f) buildOpeningExtras(o, opening, shape, ext, half, f.trim);
  set.flush(model, prototype);

  if (leaves.empty()) return;
  if (hole.firstLeaf < 0) {
    hole.firstLeaf = static_cast<int32_t>(model.leaves.size());
    for (const LeafMesh& leaf : leaves) {
      model.leaves.push_back(leaf.leaf);
      model.leaves.back().owner = opening.id;
      model.leaves.back().level = w.object->level;
    }
    const glm::vec2 middle = w.a + w.d * ((hole.u0 + hole.u1) * 0.5f);
    model.doorways.push_back({opening.id, w.object->level, lift(middle, w.base + hole.y0), w.d, (hole.u1 - hole.u0) * 0.5f - fw, hole.y1 - hole.y0 - fw, garage});
  }
  for (size_t i = 0; i < leaves.size(); ++i) {
    prototype.leaf = hole.firstLeaf + static_cast<int32_t>(i);
    leaves[i].set.flush(model, prototype);
  }
}

void buildWall(Model& model, const Document& document, const WallGeom& w, const std::vector<const Object*>& openings, const std::vector<Room>& rooms) {
  const Object& wall = *w.object;
  std::array<float, 2> u0{w.u(w.corner[0][0]), w.u(w.corner[0][1])};
  std::array<float, 2> u1{w.u(w.corner[1][0]), w.u(w.corner[1][1])};
  const float uMin = std::max(u0[0], u0[1]) + 0.02f;
  const float uMax = std::min(u1[0], u1[1]) - 0.02f;

  std::vector<Hole> holes;
  std::vector<const Object*> sorted = openings;
  std::sort(sorted.begin(), sorted.end(), [](const Object* x, const Object* y) { return x->position.x < y->position.x; });
  for (const Object* opening : sorted) {
    Hole hole{opening->position.x - opening->size.x * 0.5f, opening->position.x + opening->size.x * 0.5f, opening->position.y,
      std::min(opening->position.y + opening->size.y, w.height - 0.02f), opening};
    hole.u0 = std::max(hole.u0, uMin);
    hole.u1 = std::min(hole.u1, uMax);
    if (hole.u1 - hole.u0 < 0.1f || hole.y1 - hole.y0 < 0.1f) continue;
    if (!holes.empty() && hole.u0 < holes.back().u1 + 0.02f) continue;
    const glm::vec2 middle = w.a + w.d * ((hole.u0 + hole.u1) * 0.5f);
    const glm::vec2 probe = w.n * (w.thickness * 0.5f + 0.15f);
    hole.exteriorSide = roomAt(rooms, wall.level, middle + probe) && !roomAt(rooms, wall.level, middle - probe) ? 1 : 0;
    holes.push_back(hole);
  }

  const glm::vec3 origin = lift(w.a, w.base);
  const glm::vec3 U(w.d.x, 0.0f, w.d.y);
  const glm::vec3 N(w.n.x, 0.0f, w.n.y);
  const auto at = [&](float u, float y, float wv) { return origin + U * u + kUp * y + N * wv; };
  const float half = w.thickness * 0.5f;
  std::array<std::vector<Stretch>, 2> faces;
  for (int s = 0; s < 2; ++s) faces[s] = stretches(document, w, s, u0[s], u1[s], rooms);

  for (const Cut& cut : cutsFor(w.height)) {
    const float H = cut.height;
    PartSet set;
    for (int s = 0; s < 2; ++s) {
      const float sign = s == 0 ? 1.0f : -1.0f;
      if (u1[s] - u0[s] < 0.005f) continue;
      const OpeningFrame o{origin, U, N, H, &set};
      // Outside faces may wear a wainscot (brick or stone) from the base up to its height, the main finish above it.
      const float wainscot = wall.overhang > 0.0f ? std::min(wall.overhang, H) : 0.0f;
      for (const Stretch& stretch : faces[s]) {
      Builder face = set[stretch.finish];
      const float skirt = stretch.interior ? 0.0f : wainscot;
      Builder lower = set[wall.style];
      const auto rect = [&](float ua, float ub, float ya, float yb) {
        ua = std::max(ua, stretch.u0);
        ub = std::min(ub, stretch.u1);
        if (ub - ua < 1e-4f || yb - ya < 1e-4f) return;
        if (skirt > ya) {
          const float split = std::min(skirt, yb);
          lower.quad(at(ua, ya, sign * half), U * (ub - ua), kUp * (split - ya), N * sign);
          ya = split;
          if (yb - ya < 1e-4f) return;
        }
        face.quad(at(ua, ya, sign * half), U * (ub - ua), kUp * (yb - ya), N * sign);
      };
      float cursor = u0[s];
      for (const Hole& hole : holes) {
        if (hole.y0 >= H) continue;
        const float top = std::min(hole.y1, H);
        rect(cursor, hole.u0, 0.0f, H);
        rect(hole.u0, hole.u1, 0.0f, hole.y0);
        rect(hole.u0, hole.u1, top, H);
        const float middle = (hole.u0 + hole.u1) * 0.5f;
        if (middle >= stretch.u0 && middle < stretch.u1) o.infill(skirt > hole.y1 - 0.01f ? wall.style : stretch.finish, hole.shape(), sign * half, sign);
        cursor = hole.u1;
      }
      rect(cursor, u1[s], 0.0f, H);
      // Rooms have a baseboard along their walls, broken at doors.
      if (stretch.interior && H > 0.3f) {
        const float w0 = sign * half;
        const float w1 = sign * (half + kBaseboardDepth);
        float from = stretch.u0;
        const auto board = [&](float ua, float ub) {
          ub = std::min(ub, stretch.u1);
          if (ub - ua > 0.02f) set[finishes().trim].box(origin, U, N, {ua, 0.0f, std::min(w0, w1)}, {ub, kBaseboard, std::max(w0, w1)});
        };
        for (const Hole& hole : holes) {
          if (hole.y0 > kBaseboard || hole.u1 < stretch.u0 || hole.u0 > stretch.u1) continue;
          board(from, hole.u0);
          from = std::max(from, hole.u1);
        }
        board(from, stretch.u1);
      }
      // A sill course caps the wainscot where the siding starts, broken by openings that cross it.
      if (skirt > 0.0f && skirt < H - 0.01f) {
        const float w0 = sign * half;
        const float w1 = sign * (half + 0.03f);
        float from = stretch.u0 - (w.cap[0] && stretch.u0 <= u0[s] ? 0.03f : 0.0f);
        const auto ledge = [&](float ua, float ub) {
          ua = std::max(ua, stretch.u0 - 0.03f);
          if (ub - ua < 1e-3f) return;
          set[wall.style].box(origin, U, N, {ua, skirt - 0.05f, std::min(w0, w1)}, {ub, skirt, std::max(w0, w1)});
        };
        for (const Hole& hole : holes) {
          if (hole.y0 < skirt && hole.y1 > skirt - 0.05f && hole.u1 > stretch.u0 && hole.u0 < stretch.u1) {
            ledge(from, hole.u0);
            from = hole.u1;
          }
        }
        ledge(from, stretch.u1 + (w.cap[1] && stretch.u1 >= u1[s] ? 0.03f : 0.0f));
      }
      }
    }

    std::vector<glm::vec2> footprint{w.corner[0][1], w.corner[1][1]};
    if (w.hub[1]) footprint.push_back(w.b);
    footprint.push_back(w.corner[1][0]);
    footprint.push_back(w.corner[0][0]);
    if (w.hub[0]) footprint.push_back(w.a);
    std::vector<std::pair<float, float>> solid;
    float start = -1.0e4f;
    for (const Hole& hole : holes) {
      if (hole.y0 < H && hole.y1 >= H - 1e-4f) {
        solid.push_back({start, hole.u0});
        start = hole.u1;
      }
    }
    solid.push_back({start, 1.0e4f});
    Builder top = set[wall.finish2];
    for (const auto& [ua, ub] : solid) {
      std::vector<glm::vec2> piece = geom::clipHalfPlane(footprint, w.a + w.d * ua, w.d);
      piece = geom::clipHalfPlane(piece, w.a + w.d * ub, -w.d);
      if (piece.size() < 3) continue;
      std::vector<glm::vec3> points;
      for (const glm::vec2 p : piece) points.push_back(lift(p, w.base + H));
      top.polygon(points, kUp);
    }

    const float capSkirt = wall.overhang > 0.0f ? std::min(wall.overhang, H) : 0.0f;
    for (int e = 0; e < 2; ++e) {
      if (!w.cap[e]) continue;
      const glm::vec3 from = lift(w.corner[e][1], w.base);
      const glm::vec3 across = lift(w.corner[e][0], w.base) - from;
      const glm::vec3 facing = e == 0 ? -U : U;
      if (capSkirt > 0.0f) set[wall.style].quad(from, across, kUp * capSkirt, facing);
      if (H - capSkirt > 1e-4f) set[wall.finish].quad(from + kUp * capSkirt, across, kUp * (H - capSkirt), facing);
    }

    Part prototype;
    prototype.owner = wall.id;
    prototype.wall = wall.id;
    prototype.level = wall.level;
    prototype.variants = cut.variants;
    prototype.role = Role::Wall;
    set.flush(model, prototype);

    for (Hole& hole : holes) buildOpening(model, w, hole, H, cut.variants);
  }
}

/** A level face over a region: up for floors, down for ceilings. */
void flat(PartSet& set, uint32_t finish, const geom::Region& region, float y, glm::vec3 normal) {
  Builder builder = set[finish];
  for (const auto& t : geom::triangles(region)) builder.triangle(lift(t[0], y), lift(t[1], y), lift(t[2], y), normal);
}

void buildFloors(Model& model, const Document& document, const Room& room, const std::vector<RoofSolid>& roofs) {
  const Finishes& f = finishes();
  if (room.polygon.size() < 3) return;
  const float elevation = doc::levelElevation(room.level);
  const Object* dress = dressing(document, room);
  const uint32_t floorFinish = dress && (dress->flags & doc::kRoomFloor) ? dress->finish : f.floor;
  const float top = room.level == 0 ? kGroundFloorHeight : elevation;

  // Stairs from the storey below come up through the floor.
  std::vector<std::vector<glm::vec2>> wells;
  if (room.level > 0) {
    for (const Object& object : document.objects) {
      if (object.kind != ObjectKind::Stairs || object.level + 1 != room.level) continue;
      for (auto& well : stairs::openings(object)) wells.push_back(std::move(well));
    }
  }
  std::vector<geom::Region> area{{room.polygon}};
  if (!wells.empty()) area = geom::subtract({room.polygon}, wells);

  PartSet set;
  for (const geom::Region& region : area) flat(set, floorFinish, region, top, kUp);
  if (!wells.empty()) {
    // The edges of the opening, from the floor down to the ceiling below.
    for (const geom::Region& region : geom::intersect(geom::flatten(geom::unite(wells)), {room.polygon})) {
      const std::vector<glm::vec2>& loop = region.front();
      const float turned = geom::signedArea(loop) >= 0.0f ? 1.0f : -1.0f;
      for (size_t i = 0; i < loop.size(); ++i) {
        const glm::vec2 a = loop[i];
        const glm::vec2 e = loop[(i + 1) % loop.size()] - a;
        if (glm::length(e) < 1e-4f) continue;
        const glm::vec2 in = glm::normalize(glm::vec2(-e.y, e.x)) * turned;
        set[f.trim].quad(lift(a, elevation - doc::kSlabThickness), lift(e, 0.0f), kUp * doc::kSlabThickness, lift(in, 0.0f));
      }
    }
  }
  Part floor;
  floor.level = room.level;
  floor.role = Role::Floor;
  floor.castsShadow = room.level > 0;
  set.flush(model, floor);

  if (room.level > 0) {
    // The same slab's underside is the ceiling of the rooms below, each with its own finish.
    PartSet under;
    std::vector<std::vector<glm::vec2>> special;
    for (const Room& below : model.rooms) {
      if (below.level + 1 != room.level) continue;
      const Object* lower = dressing(document, below);
      if (!lower || !(lower->flags & doc::kRoomCeiling)) continue;
      std::vector<std::vector<glm::vec2>> cut = wells;
      cut.insert(cut.end(), special.begin(), special.end());
      const std::vector<geom::Region> shared = geom::intersect({room.polygon}, {below.polygon});
      for (const geom::Region& region : geom::subtract(geom::flatten(shared), cut)) flat(under, lower->finish2, region, elevation - doc::kSlabThickness, -kUp);
      special.push_back(below.polygon);
    }
    std::vector<geom::Region> rest = area;
    if (!special.empty()) {
      special.insert(special.end(), wells.begin(), wells.end());
      rest = geom::subtract({room.polygon}, special);
    }
    for (const geom::Region& region : rest) flat(under, f.ceiling, region, elevation - doc::kSlabThickness, -kUp);
    Part ceiling;
    ceiling.level = room.level;
    ceiling.role = Role::Ceiling;
    ceiling.castsShadow = false;
    under.flush(model, ceiling);
  }

  // Under a roof, a room has a flat ceiling at its walls' tops unless it is open to the rafters.
  if (room.lowestWall < 0.5f || (dress && (dress->flags & doc::kRoomVaulted))) return;
  if (roofSurfaceAt(roofs, glm::dvec2(room.label)) < static_cast<double>(elevation + room.lowestWall) - 0.05) return;
  std::vector<std::vector<glm::vec2>> above;
  for (const Room& upper : model.rooms) {
    if (upper.level == room.level + 1) above.push_back(upper.polygon);
  }
  std::vector<geom::Region> open{{room.polygon}};
  if (!above.empty()) open = geom::subtract({room.polygon}, above);
  PartSet lid;
  const uint32_t finish = dress && (dress->flags & doc::kRoomCeiling) ? dress->finish2 : f.ceiling;
  for (const geom::Region& region : open) flat(lid, finish, region, elevation + room.lowestWall - 0.01f, -kUp);
  Part ceiling;
  ceiling.level = room.level;
  ceiling.role = Role::Roof;
  ceiling.variants = VariantFull;
  ceiling.castsShadow = false;
  lid.flush(model, ceiling);
}

uint64_t edgeKey(uint32_t a, uint32_t b) { return (static_cast<uint64_t>(std::min(a, b)) << 32) | std::max(a, b); }
uint64_t halfEdgeKey(uint32_t a, uint32_t b) { return (static_cast<uint64_t>(a) << 32) | b; }

}

namespace {

/** A level's walls as the room graph sees them: each end that stops on another wall (a T) moved onto that wall's centreline. */
struct Segment {
  glm::vec2 a, b;
  float thickness;
  float height;
};

std::vector<Segment> roomSegments(const Document& document, uint32_t level) {
  std::vector<Segment> segments;
  for (const Object& object : document.objects) {
    if (object.kind == ObjectKind::Wall && object.level == level) segments.push_back({object.a, object.b, object.thickness, object.size.y});
  }
  // An end that stops on another wall (a T) joins that wall's centreline.
  for (size_t i = 0; i < segments.size(); ++i) {
    for (glm::vec2* end : {&segments[i].a, &segments[i].b}) {
      for (size_t j = 0; j < segments.size(); ++j) {
        if (j == i) continue;
        const Segment& host = segments[j];
        const float length = glm::length(host.b - host.a);
        if (length < 1e-6f) continue;
        const glm::vec2 d = (host.b - host.a) / length;
        const float s = glm::dot(*end - host.a, d);
        if (s <= kJoinTolerance || s >= length - kJoinTolerance) continue;
        if (std::abs(cross2(d, *end - host.a)) > host.thickness * 0.5f + kJoinTolerance) continue;
        *end = host.a + d * s;
        break;
      }
    }
  }

  return segments;
}

}

std::vector<Room> findRooms(const Document& document, uint32_t level) {
  const std::vector<Segment> segments = roomSegments(document, level);
  std::vector<glm::vec2> vertices;
  const auto vertexOf = [&vertices](glm::vec2 p) {
    for (uint32_t i = 0; i < vertices.size(); ++i) {
      if (glm::length(vertices[i] - p) <= kJoinTolerance) return i;
    }
    vertices.push_back(p);
    return static_cast<uint32_t>(vertices.size() - 1);
  };
  for (const Segment& segment : segments) {
    vertexOf(segment.a);
    vertexOf(segment.b);
  }

  std::unordered_set<uint64_t> edges;
  for (const Segment& segment : segments) {
    const float length = glm::length(segment.b - segment.a);
    if (length < 1e-6f) continue;
    const glm::vec2 d = (segment.b - segment.a) / length;
    std::vector<std::pair<float, uint32_t>> along;
    for (uint32_t v = 0; v < vertices.size(); ++v) {
      const float s = glm::dot(vertices[v] - segment.a, d);
      if (s < -kJoinTolerance || s > length + kJoinTolerance) continue;
      if (std::abs(cross2(d, vertices[v] - segment.a)) > kJoinTolerance) continue;
      along.push_back({s, v});
    }
    std::sort(along.begin(), along.end());
    for (size_t k = 1; k < along.size(); ++k) {
      if (along[k].second != along[k - 1].second) edges.insert(edgeKey(along[k - 1].second, along[k].second));
    }
  }

  std::vector<std::vector<uint32_t>> adjacent(vertices.size());
  for (const uint64_t key : edges) {
    const auto a = static_cast<uint32_t>(key >> 32);
    const auto b = static_cast<uint32_t>(key & 0xffffffffu);
    adjacent[a].push_back(b);
    adjacent[b].push_back(a);
  }
  // Walls that lead nowhere bound no room.
  bool pruned = true;
  while (pruned) {
    pruned = false;
    for (uint32_t v = 0; v < adjacent.size(); ++v) {
      if (adjacent[v].size() != 1) continue;
      const uint32_t other = adjacent[v][0];
      adjacent[v].clear();
      auto& back = adjacent[other];
      back.erase(std::remove(back.begin(), back.end(), v), back.end());
      pruned = true;
    }
  }
  for (uint32_t v = 0; v < adjacent.size(); ++v) {
    const glm::vec2 origin = vertices[v];
    std::sort(adjacent[v].begin(), adjacent[v].end(), [&](uint32_t x, uint32_t y) {
      const glm::vec2 dx = vertices[x] - origin;
      const glm::vec2 dy = vertices[y] - origin;
      return std::atan2(dx.y, dx.x) < std::atan2(dy.y, dy.x);
    });
  }

  std::vector<Room> rooms;
  std::unordered_set<uint64_t> visited;
  const size_t limit = edges.size() * 2 + 4;
  for (uint32_t start = 0; start < adjacent.size(); ++start) {
    for (const uint32_t first : adjacent[start]) {
      if (visited.count(halfEdgeKey(start, first))) continue;
      std::vector<glm::vec2> loop;
      uint32_t from = start;
      uint32_t to = first;
      for (size_t step = 0; step < limit; ++step) {
        visited.insert(halfEdgeKey(from, to));
        loop.push_back(vertices[from]);
        const auto& around = adjacent[to];
        const auto it = std::find(around.begin(), around.end(), from);
        if (it == around.end()) break;
        const size_t index = static_cast<size_t>(it - around.begin());
        // Turn as far left as possible: the neighbour just clockwise of the way back keeps the room on the left.
        const uint32_t next = around[(index + around.size() - 1) % around.size()];
        from = to;
        to = next;
        if (from == start && to == first) break;
      }
      loop = geom::simplify(loop);
      if (loop.size() < 3) continue;
      const float area = geom::signedArea(loop);
      if (area < kMinRoomArea) continue;
      Room room;
      room.level = level;
      room.area = area;
      room.label = geom::centroid(loop);
      if (!geom::contains(loop, room.label)) {
        float best = -1.0f;
        for (const auto& t : geom::triangulate(loop)) {
          const glm::vec2 a = loop[t[0]];
          const glm::vec2 b = loop[t[1]];
          const glm::vec2 c = loop[t[2]];
          const float size = std::abs(cross2(b - a, c - a));
          if (size > best) {
            best = size;
            room.label = (a + b + c) / 3.0f;
          }
        }
      }
      room.polygon = std::move(loop);
      rooms.push_back(std::move(room));
    }
  }
  return rooms;
}

void buildDeck(Model& model, const Object& deck, const Document& document, size_t& deckVertices) {
  const Object* wall = deck.host != doc::kNoObject ? document.find(deck.host) : nullptr;
  if (deck.host != doc::kNoObject && (!wall || wall->kind != ObjectKind::Wall)) return;
  // Decks are built in document order until their detailed geometry reaches the budget; the rest are plain slabs, so no
  // valid document can exhaust memory (5,000 of the largest decks would need gigabytes).
  deck::Geometry geometry;
  if (deckVertices < deck::kMaxDeckVertices) {
    geometry = deck::build(deck, wall, document.lot);
    size_t count = 0;
    for (const auto& entry : geometry.meshes) count += entry.second.vertices.size();
    if (deckVertices + count > deck::kMaxDeckVertices) {
      deckVertices = deck::kMaxDeckVertices;
      geometry = deck::buildSimple(deck, wall);
    } else {
      deckVertices += count;
    }
  } else {
    geometry = deck::buildSimple(deck, wall);
  }
  for (auto& [finish, mesh] : geometry.meshes) {
    Part part;
    part.owner = deck.id;
    part.level = deck.level;
    part.role = Role::Deck;
    part.finish = finish;
    part.meshUv = true;
    part.castsShadow = finish != deck::kLampFinish;
    part.mesh = std::move(mesh);
    model.parts.push_back(std::move(part));
  }
  for (const deck::Light& light : geometry.lights) model.lamps.push_back({deck.id, light.position, light.colour, light.intensity, light.range});
}

void buildPaths(Model& model, const Document& document) {
  std::vector<const Object*> paths;
  for (const Object& object : document.objects) {
    if (object.kind == ObjectKind::Path) paths.push_back(&object);
  }
  // Paths are built in document order until their detailed geometry reaches the budget; the rest are drawn coarse.
  size_t vertices = 0;
  for (const Object* path : paths) {
    const path::Context context = path::context(*path, paths);
    path::Geometry geometry = path::build(*path, context, document.lot, vertices >= path::kMaxPathVertices);
    size_t count = 0;
    for (const auto& entry : geometry.meshes) count += entry.second.vertices.size();
    if (vertices + count > path::kMaxPathVertices && vertices < path::kMaxPathVertices) {
      vertices = path::kMaxPathVertices;
      geometry = path::build(*path, context, document.lot, true);
    } else {
      vertices += count;
    }
    for (auto& [finish, mesh] : geometry.meshes) {
      Part part;
      part.owner = path->id;
      part.role = Role::Path;
      part.finish = finish;
      part.mesh = std::move(mesh);
      model.parts.push_back(std::move(part));
    }
  }
}

void buildPools(Model& model, const Document& document) {
  // Pools are built in document order until their detailed geometry reaches the budget; the rest are drawn plain.
  size_t vertices = 0;
  for (const Object& object : document.objects) {
    if (object.kind != ObjectKind::Pool) continue;
    pool::Geometry geometry;
    if (vertices < pool::kMaxPoolVertices) {
      geometry = pool::build(object, document.lot);
      size_t count = 0;
      for (const pool::Piece& piece : geometry.pieces) count += piece.mesh.vertices.size();
      if (vertices + count > pool::kMaxPoolVertices) {
        vertices = pool::kMaxPoolVertices;
        geometry = pool::buildSimple(object);
      } else {
        vertices += count;
      }
    } else {
      geometry = pool::buildSimple(object);
    }
    for (pool::Piece& piece : geometry.pieces) {
      Part part;
      part.owner = object.id;
      part.role = Role::Pool;
      part.finish = piece.finish;
      part.surface = static_cast<uint32_t>(piece.surface);
      part.castsShadow = piece.surface != pool::Surface::Water && piece.finish != pool::kPoolLampFinish;
      part.mesh = std::move(piece.mesh);
      model.parts.push_back(std::move(part));
    }
    for (const pool::Light& light : geometry.lights) model.lamps.push_back({object.id, light.position, light.colour, light.intensity, light.range});
    model.pools.push_back(pool::digOutline(object));
  }
}

/** Adds everything a kit built as one object's parts. */
void addKit(Model& model, kit::Kit& kit, Part prototype) {
  prototype.meshUv = true;
  for (auto& [finish, mesh] : kit.meshes) {
    if (mesh.empty()) continue;
    Part part = prototype;
    part.finish = finish;
    part.castsShadow = prototype.castsShadow && finish != deck::kLampFinish;
    part.mesh = std::move(mesh);
    model.parts.push_back(std::move(part));
  }
  if (!kit.water.empty()) {
    Part part = prototype;
    part.finish = pool::kWaterFinish;
    part.surface = static_cast<uint32_t>(pool::Surface::Water);
    part.castsShadow = false;
    part.mesh = std::move(kit.water);
    model.parts.push_back(std::move(part));
  }
  for (const deck::Light& light : kit.lights) model.lamps.push_back({prototype.owner, light.position, light.colour, light.intensity, light.range});
}

void buildStairs(Model& model, const Document& document) {
  size_t vertices = 0;
  for (const Object& object : document.objects) {
    if (object.kind != ObjectKind::Stairs) continue;
    Part part;
    part.owner = object.id;
    part.level = object.level;
    part.role = Role::Stairs;
    if (vertices >= stairs::kMaxStairVertices) {
      kit::Kit plain({0.0f, doc::levelElevation(object.level), 0.0f}, 0.0f);
      plain.prism(object.finish, stairs::footprint(object), 0.0f, 1.0f);
      addKit(model, plain, part);
      continue;
    }
    kit::Kit flight = stairs::build(object);
    kit::Kit guard = stairs::buildGuard(object);
    vertices += flight.vertexCount() + guard.vertexCount();
    addKit(model, flight, part);
    part.level = object.level + 1;
    addKit(model, guard, part);
  }
}

void buildFences(Model& model, const Document& document) {
  size_t vertices = 0;
  for (const Object& object : document.objects) {
    if (object.kind != ObjectKind::Fence) continue;
    fence::Geometry geometry = fence::build(object, document.lot, vertices >= fence::kMaxFenceVertices);
    vertices += geometry.kit.vertexCount();
    Part part;
    part.owner = object.id;
    part.role = Role::Fence;
    addKit(model, geometry.kit, part);
    for (fence::Gate& gate : geometry.gates) {
      part.leaf = static_cast<int32_t>(model.leaves.size());
      model.leaves.push_back(gate.leaf);
      vertices += gate.kit.vertexCount();
      addKit(model, gate.kit, part);
    }
    if (geometry.gates.empty()) continue;
    const glm::vec2 d = (object.b - object.a) / object.length();
    const glm::vec2 middle = object.a + d * object.position.x;
    model.doorways.push_back({object.id, 0, lift(middle, doc::groundHeight(document.lot, middle)), d, object.size.x * 0.5f - 0.07f, 4.0f, false});
  }
}

void buildGarden(Model& model, const Document& document) {
  size_t vertices = 0;
  for (const Object& object : document.objects) {
    if (!doc::isPlaced(object.kind) || object.kind == ObjectKind::Stairs) continue;
    kit::Kit built = garden::build(object, document, model.rooms, vertices >= garden::kMaxGardenVertices);
    vertices += built.vertexCount();
    for (const kit::Scatter& plant : built.plants) {
      if (model.plants.size() >= garden::kMaxPlants) break;
      model.plants.push_back({object.id, plant.model, plant.position, plant.yaw, plant.scale});
    }
    Part part;
    part.owner = object.id;
    part.role = object.kind == ObjectKind::Rug ? Role::Rug : Role::Garden;
    part.level = object.kind == ObjectKind::Rug ? object.level : 0;
    part.castsShadow = object.kind == ObjectKind::Structure;
    addKit(model, built, part);
  }
}

Model build(const Document& document) {
  Model model;
  for (uint32_t level = 0; level <= doc::kMaxLevel; ++level) {
    std::vector<Room> rooms = findRooms(document, level);
    for (Room& room : rooms) model.rooms.push_back(std::move(room));
  }

  std::unordered_map<ObjectId, std::vector<const Object*>> hosted;
  for (const Object& object : document.objects) {
    if (object.isOpening()) hosted[object.host].push_back(&object);
  }
  for (uint32_t level = 0; level <= doc::kMaxLevel; ++level) {
    std::vector<WallGeom> walls;
    for (const Object& object : document.objects) {
      if (object.kind == ObjectKind::Wall && object.level == level) walls.push_back(wallGeom(object));
    }
    if (walls.empty()) continue;
    joinWalls(walls);
    static const std::vector<const Object*> none;
    for (const WallGeom& w : walls) {
      const auto it = hosted.find(w.object->id);
      buildWall(model, document, w, it == hosted.end() ? none : it->second, model.rooms);
      model.walls.push_back({w.object->id, level, w.a, w.b});
    }
  }
  // A wall bounds a room when it runs along a stretch of the room's outline: both ends on the line of an outline edge and a
  // length of it shared with that edge (outline edges merge collinear walls; one wall may bound several rooms in part).
  std::vector<std::vector<Segment>> levelSegments;
  for (uint32_t level = 0; level <= doc::kMaxLevel; ++level) levelSegments.push_back(roomSegments(document, level));
  for (Room& room : model.rooms) {
    for (const Segment& object : levelSegments[room.level]) {
      const float tolerance = object.thickness * 0.5f + 0.02f;
      for (size_t i = 0; i < room.polygon.size(); ++i) {
        const glm::vec2 p = room.polygon[i];
        const glm::vec2 d = room.polygon[(i + 1) % room.polygon.size()] - p;
        const float length = glm::length(d);
        if (length < 1e-4f) continue;
        const glm::vec2 e = d / length;
        const glm::vec2 n(-e.y, e.x);
        if (std::abs(glm::dot(object.a - p, n)) > tolerance || std::abs(glm::dot(object.b - p, n)) > tolerance) continue;
        const float ta = glm::dot(object.a - p, e);
        const float tb = glm::dot(object.b - p, e);
        if (std::min(std::max(ta, tb), length) - std::max(std::min(ta, tb), 0.0f) > 0.01f) {
          room.lowestWall = room.lowestWall < 0.0f ? object.height : std::min(room.lowestWall, object.height);
          break;
        }
      }
    }
  }
  const std::vector<RoofSolid> roofs = roofSolids(document);
  for (const Room& room : model.rooms) buildFloors(model, document, room, roofs);
  size_t deckVertices = 0;
  for (const Object& object : document.objects) {
    if (object.kind == ObjectKind::Deck) buildDeck(model, object, document, deckVertices);
  }
  buildRoofs(model, document);
  buildPaths(model, document);
  buildPools(model, document);
  buildStairs(model, document);
  buildFences(model, document);
  buildGarden(model, document);
  return model;
}

const Room* roomAt(const std::vector<Room>& rooms, uint32_t level, glm::vec2 point) {
  for (const Room& room : rooms) {
    if (room.level == level && geom::contains(room.polygon, point)) return &room;
  }
  return nullptr;
}

const Object* dressing(const Document& document, const Room& room) {
  const Object* found = nullptr;
  for (const Object& object : document.objects) {
    if (object.kind == ObjectKind::Room && object.level == room.level && geom::contains(room.polygon, {object.position.x, object.position.z})) found = &object;
  }
  return found;
}

glm::mat4 leafPose(const Leaf& leaf, float open, float swing) {
  constexpr glm::vec3 up(0.0f, 1.0f, 0.0f);
  const glm::mat4 one(1.0f);
  const auto turnAbout = [&](glm::vec3 point, float angle, glm::vec3 axis) {
    return glm::translate(one, point) * glm::rotate(one, angle, axis) * glm::translate(one, -point);
  };
  const float toward = glm::dot(glm::cross(up, leaf.along), leaf.normal) >= 0.0f ? 1.0f : -1.0f;
  switch (leaf.motion) {
    case LeafMotion::Slide: return glm::translate(one, leaf.slide * open);
    case LeafMotion::Fold: {
      const float angle = leaf.angle * open * toward;
      const glm::vec3 shift = leaf.along * (-2.0f * leaf.width * (1.0f - std::cos(angle)) * static_cast<float>(leaf.slot));
      const glm::mat4 first = turnAbout(leaf.pivot, angle, up);
      if (!leaf.second) return glm::translate(one, shift) * first;
      const glm::vec3 joint = leaf.pivot + leaf.along * leaf.width;
      const glm::vec3 moved = glm::vec3(first * glm::vec4(joint, 1.0f));
      return glm::translate(one, shift + moved) * glm::rotate(one, -angle, up) * glm::translate(one, -joint);
    }
    case LeafMotion::Roll: {
      // Up a pair of tracks, round a bend and back under the ceiling.
      // The bend starts where the top section's middle hangs when the door is shut.
      const float bend = (leaf.y1 - leaf.y0) * 0.5f;
      const float centre = (leaf.y0 + leaf.y1) * 0.5f;
      const float along = centre + open * (leaf.top + bend * 0.4f);
      const float straight = leaf.top - bend;
      const float quarter = bend * glm::half_pi<float>();
      glm::vec3 at = up * along;
      float angle = 0.0f;
      if (along > straight + quarter) {
        at = up * leaf.top + leaf.normal * (bend + along - straight - quarter);
        angle = glm::half_pi<float>();
      } else if (along > straight) {
        angle = (along - straight) / bend;
        at = up * (straight + bend * std::sin(angle)) + leaf.normal * (bend * (1.0f - std::cos(angle)));
      }
      return glm::translate(one, leaf.pivot + at) * glm::rotate(one, angle, glm::cross(up, leaf.normal)) * glm::translate(one, -leaf.pivot - up * centre);
    }
    case LeafMotion::Hinge: break;
  }
  return turnAbout(leaf.pivot, leaf.angle * open * toward * (swing < 0.0f ? -1.0f : 1.0f), up);
}

float ceilingAt(const Model& model, uint32_t level, glm::vec2 point) {
  for (const Room& room : model.rooms) {
    if (room.level == level + 1 && geom::contains(room.polygon, point)) return doc::kStoreyHeight - doc::kSlabThickness;
  }
  for (const Room& room : model.rooms) {
    if (room.level == level && room.lowestWall > 0.0f && geom::contains(room.polygon, point)) return room.lowestWall;
  }
  return -1.0f;
}

}
