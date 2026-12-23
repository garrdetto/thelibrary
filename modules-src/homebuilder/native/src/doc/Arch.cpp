#include "doc/Arch.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <unordered_map>
#include <unordered_set>

#include <glm/gtc/constants.hpp>

#include "doc/ArchMesh.h"
#include "doc/Deck.h"
#include "doc/Path.h"
#include "doc/Pool.h"
#include "doc/Polygon.h"
#include "doc/Roof.h"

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

struct Finishes {
  uint32_t trim = doc::defaultFinish("trim-white");
  uint32_t glass = doc::defaultFinish("glass-clear");
  uint32_t metal = doc::defaultFinish("metal-steel");
  uint32_t floor = doc::defaultFinish("floor-maple");
  uint32_t ceiling = doc::defaultFinish("drywall-white");
};

const Finishes& finishes() {
  static const Finishes table;
  return table;
}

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

struct Hole {
  float u0, u1, y0, y1;
  const Object* object;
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

bool insideAnyRoom(const std::vector<Room>& rooms, uint32_t level, glm::vec2 point) {
  for (const Room& room : rooms) {
    if (room.level == level && geom::contains(room.polygon, point)) return true;
  }
  return false;
}

/** The local frame of a wall: u along it from a, y up from its base, w across it along n. */
struct OpeningFrame {
  glm::vec3 origin;
  glm::vec3 U;
  glm::vec3 N;
  float cut;
  PartSet* set;

  void box(uint32_t finish, glm::vec3 lo, glm::vec3 hi) const {
    hi.y = std::min(hi.y, cut);
    (*set)[finish].box(origin, U, N, lo, hi);
  }
  /** A pane of glass centred at depth w. */
  void glass(float u0, float u1, float y0, float y1, float w) const { box(finishes().glass, {u0, y0, w - 0.006f}, {u1, y1, w + 0.006f}); }
  /** The four sides of a frame (stiles and rails) of width `bar`, depth w0..w1. */
  void frame(uint32_t finish, float u0, float u1, float y0, float y1, float bar, float w0, float w1, float bottom = -1.0f) const {
    const float rail = bottom < 0.0f ? bar : bottom;
    box(finish, {u0, y0, w0}, {u0 + bar, y1, w1});
    box(finish, {u1 - bar, y0, w0}, {u1, y1, w1});
    box(finish, {u0 + bar, y0, w0}, {u1 - bar, y0 + rail, w1});
    box(finish, {u0 + bar, y1 - bar, w0}, {u1 - bar, y1, w1});
  }
  /** Glazing bars dividing a pane into cols × rows lites. */
  void muntins(uint32_t finish, float u0, float u1, float y0, float y1, int cols, int rows, float w, float bar = 0.022f) const {
    for (int c = 1; c < cols; ++c) {
      const float u = u0 + (u1 - u0) * static_cast<float>(c) / static_cast<float>(cols);
      box(finish, {u - bar * 0.5f, y0, w - 0.012f}, {u + bar * 0.5f, y1, w + 0.012f});
    }
    for (int r = 1; r < rows; ++r) {
      const float y = y0 + (y1 - y0) * static_cast<float>(r) / static_cast<float>(rows);
      box(finish, {u0, y - bar * 0.5f, w - 0.012f}, {u1, y + bar * 0.5f, w + 0.012f});
    }
  }
  /** A raised panel standing proud of a leaf on both faces (half the leaf's thickness is `half`). */
  void panel(uint32_t finish, float u0, float u1, float y0, float y1, float half, float proud = 0.008f) const {
    if (u1 - u0 < 0.04f || y1 - y0 < 0.04f) return;
    box(finish, {u0, y0, half}, {u1, y1, half + proud});
    box(finish, {u0, y0, -half - proud}, {u1, y1, -half});
  }
  /** Raised panels on one face only (side ±1), as on a garage door's outside. */
  void facePanel(uint32_t finish, float u0, float u1, float y0, float y1, float half, float side, float proud) const {
    if (u1 - u0 < 0.02f || y1 - y0 < 0.01f) return;
    const float a = side * half;
    const float b = side * (half + proud);
    box(finish, {u0, y0, std::min(a, b)}, {u1, y1, std::max(a, b)});
  }
  void handle(float u, float y) const { box(finishes().metal, {u, y, -0.07f}, {u + 0.04f, y + 0.08f, 0.07f}); }
};

int countFor(float length, float each, int least) { return std::max(least, static_cast<int>(std::lround(length / each))); }

void buildDoor(const OpeningFrame& o, const Object& door, float L0, float L1, float B, float T, float ext) {
  const Finishes& f = finishes();
  const uint32_t leaf = door.finish;
  const float t = 0.022f;
  const float width = L1 - L0;
  const float height = T - B;
  const float mid = (L0 + L1) * 0.5f;
  const auto knob = [&](float u) { if (u > L0 + 0.02f && u < L1 - 0.06f) o.handle(u, B + 0.95f); };
  const auto sixPanel = [&](float u0, float u1, float y0, float y1) {
    const float m = 0.1f;
    const float cw = (u1 - u0 - 3.0f * m) * 0.5f;
    const float avail = y1 - y0 - 4.0f * m;
    const float rows[3] = {avail * 0.4f, avail * 0.38f, avail * 0.22f};
    float y = y0 + m;
    for (float rh : rows) {
      o.panel(leaf, u0 + m, u0 + m + cw, y, y + rh, t);
      o.panel(leaf, u1 - m - cw, u1 - m, y, y + rh, t);
      y += rh + m;
    }
  };
  const auto glazedLeaf = [&](float u0, float u1, float y0, float y1, int cols, int rows, float bottomRail) {
    o.frame(leaf, u0, u1, y0, y1, 0.11f, -t, t, bottomRail);
    const float g0 = u0 + 0.11f, g1 = u1 - 0.11f, gb = y0 + bottomRail, gt = y1 - 0.11f;
    o.glass(g0, g1, gb, gt, 0.0f);
    o.muntins(leaf, g0, g1, gb, gt, cols, rows, 0.0f);
  };
  switch (static_cast<doc::DoorStyle>(door.style)) {
    case doc::DoorStyle::Panel:
      o.box(leaf, {L0, B, -t}, {L1, T, t});
      sixPanel(L0, L1, B, T);
      knob(L1 - 0.1f);
      break;
    case doc::DoorStyle::HalfGlass: {
      const float split = B + height * 0.48f;
      o.box(leaf, {L0, B, -t}, {L1, split, t});
      const float m = 0.1f;
      const float cw = (width - 3.0f * m) * 0.5f;
      o.panel(leaf, L0 + m, L0 + m + cw, B + m, split - m, t);
      o.panel(leaf, L1 - m - cw, L1 - m, B + m, split - m, t);
      o.frame(leaf, L0, L1, split, T, 0.11f, -t, t, 0.06f);
      o.glass(L0 + 0.11f, L1 - 0.11f, split + 0.06f, T - 0.11f, 0.0f);
      o.muntins(leaf, L0 + 0.11f, L1 - 0.11f, split + 0.06f, T - 0.11f, 2, 3, 0.0f);
      knob(L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::FullGlass:
      glazedLeaf(L0, L1, B, T, countFor(width - 0.22f, 0.25f, 2), countFor(height - 0.33f, 0.35f, 3), 0.22f);
      knob(L1 - 0.1f);
      break;
    case doc::DoorStyle::French:
      glazedLeaf(L0, mid - 0.004f, B, T, countFor(width * 0.5f - 0.22f, 0.22f, 1), countFor(height - 0.33f, 0.35f, 3), 0.22f);
      glazedLeaf(mid + 0.004f, L1, B, T, countFor(width * 0.5f - 0.22f, 0.22f, 1), countFor(height - 0.33f, 0.35f, 3), 0.22f);
      knob(mid - 0.08f);
      knob(mid + 0.04f);
      break;
    case doc::DoorStyle::Sliding: {
      const float lap = 0.04f;
      o.frame(leaf, L0, mid + lap, B, T, 0.07f, -0.05f, -0.01f, 0.1f);
      o.glass(L0 + 0.07f, mid + lap - 0.07f, B + 0.1f, T - 0.07f, -0.03f);
      o.frame(leaf, mid - lap, L1, B, T, 0.07f, 0.01f, 0.05f, 0.1f);
      o.glass(mid - lap + 0.07f, L1 - 0.07f, B + 0.1f, T - 0.07f, 0.03f);
      o.box(f.metal, {mid - lap + 0.075f, B + 0.8f, 0.05f}, {mid - lap + 0.1f, B + 1.2f, 0.07f});
      o.box(f.metal, {mid + lap - 0.1f, B + 0.8f, -0.07f}, {mid + lap - 0.075f, B + 1.2f, -0.05f});
      break;
    }
    case doc::DoorStyle::Dutch: {
      const float split = B + height * 0.5f;
      o.box(leaf, {L0, B, -t}, {L1, split - 0.004f, t});
      o.box(leaf, {L0, split + 0.004f, -t}, {L1, T, t});
      o.box(leaf, {L0 - 0.01f, split - 0.03f, std::min(ext * t, ext * (t + 0.07f))}, {L1 + 0.01f, split, std::max(ext * t, ext * (t + 0.07f))});
      const float m = 0.1f;
      o.panel(leaf, L0 + m, L1 - m, B + m, split - m - 0.03f, t);
      o.panel(leaf, L0 + m, L1 - m, split + m, T - m, t);
      knob(L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Barn: {
      o.box(leaf, {L0, B, -t}, {L1, T, t});
      const int boards = countFor(width, 0.16f, 3);
      const float bw = width / static_cast<float>(boards);
      for (int i = 0; i < boards; ++i) {
        const float u = L0 + bw * static_cast<float>(i);
        o.panel(leaf, u + 0.005f, u + bw - 0.005f, B, T, t, 0.006f);
      }
      for (const float y : {B + 0.12f, B + height * 0.5f - 0.07f, T - 0.26f}) o.panel(leaf, L0 + 0.02f, L1 - 0.02f, y, y + 0.14f, t, 0.02f);
      const uint32_t black = doc::defaultFinish("metal-black");
      const float w0 = std::min(ext * (t + 0.03f), ext * (t + 0.06f));
      const float w1 = std::max(ext * (t + 0.03f), ext * (t + 0.06f));
      o.box(black, {L0 - 0.15f, T + 0.02f, w0}, {L1 + 0.15f, T + 0.07f, w1});
      o.box(black, {mid - 0.02f, B + 0.85f, std::min(ext * t, ext * (t + 0.06f))}, {mid + 0.02f, B + 1.25f, std::max(ext * t, ext * (t + 0.06f))});
      break;
    }
    case doc::DoorStyle::Craftsman: {
      // Three upright lites over a dentil shelf, then three tall flat panels.
      o.box(leaf, {L0, B, -t}, {L1, T, t});
      const float g0 = T - std::max(0.35f, height * 0.26f);
      const float m = 0.1f;
      o.box(f.glass, {L0 + m, g0, -t - 0.002f}, {L1 - m, T - m, t + 0.002f});
      o.muntins(leaf, L0 + m, L1 - m, g0, T - m, 3, 1, 0.0f, 0.03f);
      o.frame(leaf, L0 + m - 0.02f, L1 - m + 0.02f, g0 - 0.02f, T - m + 0.02f, 0.02f, -t - 0.01f, t + 0.01f);
      const float shelf = g0 - 0.05f;
      o.box(leaf, {L0 + 0.04f, shelf - 0.04f, -t - 0.025f}, {L1 - 0.04f, shelf, t + 0.025f});
      const int dentils = countFor(width - 0.12f, 0.06f, 6);
      for (int i = 0; i < dentils; ++i) {
        const float u = L0 + 0.06f + (width - 0.12f) * (static_cast<float>(i) + 0.25f) / static_cast<float>(dentils);
        o.box(leaf, {u, shelf - 0.075f, -t - 0.015f}, {u + (width - 0.12f) * 0.5f / static_cast<float>(dentils), shelf - 0.04f, t + 0.015f});
      }
      const float pw = (width - 4.0f * m) / 3.0f;
      for (int i = 0; i < 3; ++i) {
        const float u = L0 + m + static_cast<float>(i) * (pw + m);
        o.panel(leaf, u, u + pw, B + 0.2f, shelf - 0.15f, t, 0.006f);
      }
      knob(L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Shaker: {
      // Five flat panels stacked between wide stiles.
      o.box(leaf, {L0, B, -t}, {L1, T, t});
      const float m = 0.11f;
      const float ph = (height - 6.0f * m * 0.8f) / 5.0f;
      for (int r = 0; r < 5; ++r) {
        const float y = B + m * 0.8f + static_cast<float>(r) * (ph + m * 0.8f);
        o.panel(leaf, L0 + m, L1 - m, y, y + ph, t, 0.005f);
      }
      knob(L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Sidelights: {
      // An entry door between two tall glass sidelights, each framed and split by a mullion.
      const float side = std::clamp(width * 0.2f, 0.18f, 0.4f);
      const float d0 = L0 + side + 0.05f;
      const float d1 = L1 - side - 0.05f;
      for (const float u : {d0 - 0.05f, d1}) o.box(f.trim, {u, B, -0.04f}, {u + 0.05f, T, 0.04f});
      for (const float u0 : {L0, d1 + 0.05f}) {
        const float u1 = u0 + side;
        o.frame(leaf, u0, u1, B, T, 0.06f, -t, t, 0.25f);
        o.glass(u0 + 0.06f, u1 - 0.06f, B + 0.25f, T - 0.06f, 0.0f);
        o.muntins(leaf, u0 + 0.06f, u1 - 0.06f, B + 0.25f, T - 0.06f, 1, countFor(height - 0.31f, 0.45f, 3), 0.0f);
      }
      o.box(leaf, {d0, B, -t}, {d1, T, t});
      const float m = 0.1f;
      const float cw = (d1 - d0 - 3.0f * m) * 0.5f;
      const float avail = height - 3.0f * m;
      o.panel(leaf, d0 + m, d0 + m + cw, B + m, B + m + avail * 0.62f, t);
      o.panel(leaf, d1 - m - cw, d1 - m, B + m, B + m + avail * 0.62f, t);
      o.panel(leaf, d0 + m, d1 - m, T - m - avail * 0.38f, T - m, t);
      if (d1 - 0.1f > d0 + 0.02f) o.handle(d1 - 0.1f, B + 0.95f);
      break;
    }
    case doc::DoorStyle::Bifold: {
      // Four narrow folding leaves, two each side, each with two raised panels and a small knob where the pairs meet.
      const float lw = width / 4.0f;
      for (int i = 0; i < 4; ++i) {
        const float u0 = L0 + lw * static_cast<float>(i) + 0.003f;
        const float u1 = L0 + lw * static_cast<float>(i + 1) - 0.003f;
        o.box(leaf, {u0, B, -0.018f}, {u1, T, 0.018f});
        const float m = std::min(0.07f, lw * 0.2f);
        o.panel(leaf, u0 + m, u1 - m, B + m, B + height * 0.42f, 0.018f, 0.006f);
        o.panel(leaf, u0 + m, u1 - m, B + height * 0.42f + m, T - m, 0.018f, 0.006f);
      }
      o.box(f.metal, {L0 + lw * 2.0f - 0.06f, B + 0.95f, -0.05f}, {L0 + lw * 2.0f - 0.03f, B + 0.98f, 0.05f});
      o.box(f.metal, {L0 + lw * 2.0f + 0.03f, B + 0.95f, -0.05f}, {L0 + lw * 2.0f + 0.06f, B + 0.98f, 0.05f});
      o.box(f.metal, {L0, T - 0.02f, -0.03f}, {L1, T, 0.03f});
      break;
    }
    case doc::DoorStyle::ModernSlot: {
      // A flush slab with a narrow upright glass slot by the hinges and a tall bar pull.
      o.box(leaf, {L0, B, -t}, {L1, T, t});
      const float s0 = L0 + std::min(0.14f, width * 0.15f);
      const float s1 = s0 + std::min(0.13f, width * 0.15f);
      o.box(f.glass, {s0, B + 0.22f, -t - 0.002f}, {s1, T - 0.22f, t + 0.002f});
      const uint32_t black = doc::defaultFinish("metal-black");
      const float pu = L1 - 0.11f;
      o.box(black, {pu, B + 0.6f, -0.07f}, {pu + 0.025f, B + 1.5f, -0.05f});
      o.box(black, {pu, B + 0.6f, 0.05f}, {pu + 0.025f, B + 1.5f, 0.07f});
      for (const float y : {B + 0.65f, B + 1.45f}) o.box(black, {pu + 0.005f, y, -0.05f}, {pu + 0.02f, y + 0.02f, 0.05f});
      break;
    }
    case doc::DoorStyle::Louvered: {
      // Stiles and rails around two fields of slanted slats, as on closet and shutter doors.
      o.frame(leaf, L0, L1, B, T, 0.09f, -t, t, 0.18f);
      const float mid0 = B + height * 0.45f;
      o.box(leaf, {L0 + 0.09f, mid0, -t}, {L1 - 0.09f, mid0 + 0.1f, t});
      for (const auto& [y0, y1] : {std::pair{B + 0.18f, mid0}, std::pair{mid0 + 0.1f, T - 0.09f}}) {
        const int slats = countFor(y1 - y0, 0.04f, 4);
        const float sh = (y1 - y0) / static_cast<float>(slats);
        for (int i = 0; i < slats; ++i) {
          const float y = y0 + sh * static_cast<float>(i);
          o.box(leaf, {L0 + 0.09f, y, -t * 0.8f}, {L1 - 0.09f, y + sh * 0.45f, 0.0f});
          o.box(leaf, {L0 + 0.09f, y + sh * 0.35f, 0.0f}, {L1 - 0.09f, y + sh * 0.8f, t * 0.8f});
        }
      }
      knob(L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::GarageRaised:
    case doc::DoorStyle::GarageFlush:
    case doc::DoorStyle::GarageRibbed:
    case doc::DoorStyle::GarageCarriage:
    case doc::DoorStyle::GarageGlass:
    case doc::DoorStyle::GarageWindows:
    case doc::DoorStyle::GarageBoard:
    case doc::DoorStyle::GaragePlank: {
      const int sections = countFor(height, 0.53f, 3);
      const float sh = height / static_cast<float>(sections);
      const auto style = static_cast<doc::DoorStyle>(door.style);
      if (style == doc::DoorStyle::GarageGlass) {
        const int cols = countFor(width, 0.8f, 2);
        o.frame(leaf, L0, L1, B, T, 0.06f, -t, t);
        for (int c = 1; c < cols; ++c) {
          const float u = L0 + width * static_cast<float>(c) / static_cast<float>(cols);
          o.box(leaf, {u - 0.03f, B, -t}, {u + 0.03f, T, t});
        }
        for (int r = 1; r < sections; ++r) o.box(leaf, {L0, B + sh * r - 0.03f, -t}, {L1, B + sh * r + 0.03f, t});
        o.glass(L0 + 0.06f, L1 - 0.06f, B + 0.06f, T - 0.06f, 0.0f);
        break;
      }
      o.box(leaf, {L0, B, -t}, {L1, T, t});
      if (style == doc::DoorStyle::GarageRaised || style == doc::DoorStyle::GarageWindows) {
        const int cols = countFor(width, 0.62f, 2);
        const float m = 0.07f;
        const float cw = (width - m * static_cast<float>(cols + 1)) / static_cast<float>(cols);
        for (int r = 0; r < sections; ++r) {
          // The windows model swaps the top row of panels for lites.
          const bool lites = style == doc::DoorStyle::GarageWindows && r == sections - 1;
          for (int c = 0; c < cols; ++c) {
            const float u = L0 + m + static_cast<float>(c) * (cw + m);
            const float y0 = B + sh * r + m;
            const float y1 = B + sh * (r + 1) - m;
            if (lites) {
              o.box(f.glass, {u, y0, std::min(ext * t, ext * (t + 0.004f))}, {u + cw, y1, std::max(ext * t, ext * (t + 0.004f))});
              o.facePanel(leaf, u - 0.02f, u, y0, y1, t, ext, 0.014f);
              o.facePanel(leaf, u + cw, u + cw + 0.02f, y0, y1, t, ext, 0.014f);
            } else {
              o.facePanel(leaf, u, u + cw, y0, y1, t, ext, 0.012f);
            }
          }
        }
        for (int r = 1; r < sections; ++r) o.facePanel(leaf, L0, L1, B + sh * r - 0.004f, B + sh * r + 0.004f, t, ext, 0.002f);
      } else if (style == doc::DoorStyle::GarageBoard) {
        // Board and batten: wide upright boards, a batten over each joint, and a Z of rails across.
        const int boards = countFor(width, 0.3f, 6);
        const float bw = width / static_cast<float>(boards);
        for (int i = 0; i < boards; ++i) o.facePanel(leaf, L0 + bw * i + 0.004f, L0 + bw * (i + 1) - 0.004f, B, T, t, ext, 0.008f);
        for (int i = 1; i < boards; ++i) o.facePanel(leaf, L0 + bw * i - 0.03f, L0 + bw * i + 0.03f, B, T, t, ext, 0.02f);
        for (const float y : {B + 0.2f, T - 0.32f}) o.facePanel(leaf, L0 + 0.04f, L1 - 0.04f, y, y + 0.12f, t, ext, 0.03f);
        const uint32_t black = doc::defaultFinish("metal-black");
        for (const float u : {mid - 0.25f, mid + 0.17f}) o.facePanel(black, u, u + 0.08f, B + 0.95f, B + 1.0f, t, ext, 0.045f);
      } else if (style == doc::DoorStyle::GaragePlank) {
        // Modern horizontal planks with shadow gaps and an upright strip of frosted lites near one side.
        const int planks = countFor(height, 0.15f, 10);
        const float ph = height / static_cast<float>(planks);
        for (int r = 0; r < planks; ++r) o.facePanel(leaf, L0, L1, B + ph * r + 0.006f, B + ph * (r + 1) - 0.006f, t, ext, 0.01f);
        const float s0 = L1 - std::min(0.5f, width * 0.15f);
        const float s1 = s0 + 0.16f;
        if (s1 < L1 - 0.05f) {
          o.box(f.glass, {s0, B + sh * 0.5f, std::min(ext * t, ext * (t + 0.012f))}, {s1, T - sh * 0.5f, std::max(ext * t, ext * (t + 0.012f))});
          o.facePanel(f.metal, s0 - 0.02f, s1 + 0.02f, B + sh * 0.5f - 0.02f, B + sh * 0.5f, t, ext, 0.016f);
          o.facePanel(f.metal, s0 - 0.02f, s1 + 0.02f, T - sh * 0.5f, T - sh * 0.5f + 0.02f, t, ext, 0.016f);
        }
      } else if (style == doc::DoorStyle::GarageFlush) {
        for (int r = 0; r < sections; ++r) o.facePanel(leaf, L0 + 0.03f, L1 - 0.03f, B + sh * r + 0.02f, B + sh * (r + 1) - 0.02f, t, ext, 0.006f);
      } else if (style == doc::DoorStyle::GarageRibbed) {
        const int ribs = countFor(height, 0.1f, 6);
        for (int r = 0; r < ribs; ++r) {
          const float y = B + height * (static_cast<float>(r) + 0.5f) / static_cast<float>(ribs);
          o.facePanel(leaf, L0, L1, y - 0.012f, y + 0.012f, t, ext, 0.01f);
        }
      } else {
        // Carriage house: two leaves of vertical boards, a row of lites across the top and black strap hinges and pulls.
        const uint32_t black = doc::defaultFinish("metal-black");
        const int boards = countFor(width, 0.15f, 6);
        for (int i = 0; i < boards; ++i) {
          const float u = L0 + width * static_cast<float>(i) / static_cast<float>(boards);
          o.facePanel(leaf, u + 0.006f, u + width / static_cast<float>(boards) - 0.006f, B, T - sh, t, ext, 0.008f);
        }
        const float top0 = T - sh + 0.06f;
        const float top1 = T - 0.06f;
        for (const float half0 : {L0, mid}) {
          const float half1 = half0 == L0 ? mid : L1;
          const int lites = countFor(half1 - half0, 0.4f, 2);
          const float lw = (half1 - half0) / static_cast<float>(lites);
          for (int i = 0; i < lites; ++i) {
            const float u0 = half0 + lw * static_cast<float>(i) + 0.05f;
            const float u1 = half0 + lw * static_cast<float>(i + 1) - 0.05f;
            o.box(f.glass, {u0, top0, std::min(ext * t, ext * (t + 0.004f))}, {u1, top1, std::max(ext * t, ext * (t + 0.004f))});
          }
          o.facePanel(leaf, half0 + 0.03f, half1 - 0.03f, T - sh, top0, t, ext, 0.012f);
          for (const float y : {B + 0.35f, T - sh - 0.35f}) {
            o.facePanel(black, half0 + 0.05f, half0 + 0.45f, y, y + 0.05f, t, ext, 0.02f);
            o.facePanel(black, half1 - 0.45f, half1 - 0.05f, y, y + 0.05f, t, ext, 0.02f);
          }
        }
        o.facePanel(black, mid - 0.12f, mid - 0.09f, B + 0.9f, B + 1.15f, t, ext, 0.04f);
        o.facePanel(black, mid + 0.09f, mid + 0.12f, B + 0.9f, B + 1.15f, t, ext, 0.04f);
      }
      break;
    }
    case doc::DoorStyle::Flush:
    default:
      o.box(leaf, {L0, B, -t}, {L1, T, t});
      knob(L1 - 0.1f);
      break;
  }
}

void buildWindow(const OpeningFrame& o, const Object& window, float G0, float G1, float B, float T) {
  const uint32_t frame = window.finish;
  const float width = G1 - G0;
  const float height = T - B;
  const float midU = (G0 + G1) * 0.5f;
  const float midY = (B + T) * 0.5f;
  const float sash = 0.045f;
  // A sash: a narrow frame with its glass, at depth w0..w1.
  const auto sashAt = [&](float u0, float u1, float y0, float y1, float w0, float w1) {
    o.frame(frame, u0, u1, y0, y1, sash, w0, w1);
    o.glass(u0 + sash, u1 - sash, y0 + sash, y1 - sash, (w0 + w1) * 0.5f);
  };
  switch (static_cast<doc::WindowStyle>(window.style)) {
    case doc::WindowStyle::Picture:
      o.glass(G0, G1, B, T, 0.0f);
      break;
    case doc::WindowStyle::DoubleHung:
    case doc::WindowStyle::Colonial: {
      sashAt(G0, G1, B, midY + 0.02f, -0.035f, -0.005f);
      sashAt(G0, G1, midY - 0.02f, T, 0.005f, 0.035f);
      if (static_cast<doc::WindowStyle>(window.style) == doc::WindowStyle::Colonial) {
        const int cols = countFor(width, 0.3f, 2);
        const int rows = countFor(height * 0.5f, 0.32f, 2);
        o.muntins(frame, G0 + sash, G1 - sash, B + sash, midY + 0.02f - sash, cols, rows, -0.02f, 0.018f);
        o.muntins(frame, G0 + sash, G1 - sash, midY - 0.02f + sash, T - sash, cols, rows, 0.02f, 0.018f);
      }
      break;
    }
    case doc::WindowStyle::Casement: {
      const int leaves = width > 1.4f ? 3 : width > 0.7f ? 2 : 1;
      for (int i = 0; i < leaves; ++i) {
        const float u0 = G0 + width * static_cast<float>(i) / static_cast<float>(leaves);
        const float u1 = G0 + width * static_cast<float>(i + 1) / static_cast<float>(leaves);
        if (i > 0) o.box(frame, {u0 - 0.025f, B, -0.03f}, {u0 + 0.025f, T, 0.03f});
        sashAt(u0 + (i > 0 ? 0.025f : 0.0f), u1 - (i + 1 < leaves ? 0.025f : 0.0f), B, T, -0.02f, 0.02f);
      }
      break;
    }
    case doc::WindowStyle::Sliding:
      sashAt(G0, midU + 0.03f, B, T, -0.035f, -0.005f);
      sashAt(midU - 0.03f, G1, B, T, 0.005f, 0.035f);
      break;
    case doc::WindowStyle::Prairie: {
      o.glass(G0, G1, B, T, 0.0f);
      const float inset = std::min(0.12f, std::min(width, height) * 0.2f);
      o.muntins(frame, G0, G1, B, T, 1, 1, 0.0f);
      for (const float u : {G0 + inset, G1 - inset}) o.box(frame, {u - 0.011f, B, -0.012f}, {u + 0.011f, T, 0.012f});
      for (const float y : {B + inset, T - inset}) o.box(frame, {G0, y - 0.011f, -0.012f}, {G1, y + 0.011f, 0.012f});
      break;
    }
    case doc::WindowStyle::Transom: {
      const float bar = T - std::max(0.25f, height * 0.25f);
      o.box(frame, {G0, bar - 0.03f, -0.03f}, {G1, bar + 0.03f, 0.03f});
      o.glass(G0, G1, B, bar - 0.03f, 0.0f);
      o.glass(G0, G1, bar + 0.03f, T, 0.0f);
      if (width > 0.9f) o.box(frame, {midU - 0.025f, B, -0.03f}, {midU + 0.025f, bar - 0.03f, 0.03f});
      break;
    }
    case doc::WindowStyle::Awning: {
      const int rows = height > 1.3f ? 2 : 1;
      for (int i = 0; i < rows; ++i) {
        const float y0 = B + height * static_cast<float>(i) / static_cast<float>(rows);
        const float y1 = B + height * static_cast<float>(i + 1) / static_cast<float>(rows);
        if (i > 0) o.box(frame, {G0, y0 - 0.025f, -0.03f}, {G1, y0 + 0.025f, 0.03f});
        sashAt(G0, G1, y0 + (i > 0 ? 0.025f : 0.0f), y1, -0.02f, 0.02f);
        o.box(finishes().metal, {midU - 0.05f, y0 + 0.06f, -0.06f}, {midU + 0.05f, y0 + 0.08f, -0.02f});
      }
      break;
    }
    case doc::WindowStyle::SingleHung: {
      // A fixed upper pane in the frame and one sash below that slides up in front of it.
      const float rail = midY + 0.02f;
      o.glass(G0, G1, rail, T, 0.02f);
      o.box(frame, {G0, rail - 0.03f, 0.0f}, {G1, rail + 0.03f, 0.04f});
      sashAt(G0, G1, B, rail, -0.035f, -0.005f);
      o.box(finishes().metal, {midU - 0.05f, B + 0.05f, -0.06f}, {midU + 0.05f, B + 0.07f, -0.035f});
      break;
    }
    case doc::WindowStyle::Hopper: {
      // One sash hinged at the bottom that tips in from the top, with its latch on the inside of the top rail.
      sashAt(G0, G1, B, T, -0.02f, 0.02f);
      o.box(finishes().metal, {midU - 0.05f, T - 0.08f, 0.02f}, {midU + 0.05f, T - 0.06f, 0.06f});
      break;
    }
    case doc::WindowStyle::FrenchCasement: {
      // A pair of casements that meet in the middle with no post between them, each with a lever handle.
      sashAt(G0, midU - 0.002f, B, T, -0.02f, 0.02f);
      sashAt(midU + 0.002f, G1, B, T, -0.02f, 0.02f);
      for (const float u : {midU - 0.07f, midU + 0.04f}) o.box(finishes().metal, {u, midY - 0.06f, 0.02f}, {u + 0.03f, midY + 0.06f, 0.05f});
      break;
    }
    case doc::WindowStyle::Craftsman: {
      // A double-hung window with a shorter upper sash split into upright lites over a single-pane lower sash.
      const float rail = B + height * 0.58f;
      sashAt(G0, G1, B, rail + 0.02f, -0.035f, -0.005f);
      sashAt(G0, G1, rail - 0.02f, T, 0.005f, 0.035f);
      o.muntins(frame, G0 + sash, G1 - sash, rail - 0.02f + sash, T - sash, countFor(width, 0.25f, 3), 1, 0.02f, 0.022f);
      break;
    }
    case doc::WindowStyle::EndVent: {
      // A wide fixed pane in the middle with a sliding sash at each end.
      const float end = width * 0.25f;
      sashAt(G0, G0 + end + 0.03f, B, T, -0.035f, -0.005f);
      sashAt(G1 - end - 0.03f, G1, B, T, -0.035f, -0.005f);
      o.box(frame, {G0 + end, B, 0.0f}, {G0 + end + 0.04f, T, 0.03f});
      o.box(frame, {G1 - end - 0.04f, B, 0.0f}, {G1 - end, T, 0.03f});
      o.glass(G0 + end + 0.04f, G1 - end - 0.04f, B, T, 0.015f);
      break;
    }
    case doc::WindowStyle::GlassBlock: {
      // Square glass blocks laid in mortar joints.
      o.glass(G0, G1, B, T, 0.0f);
      const uint32_t mortar = doc::defaultFinish("concrete-light");
      o.muntins(mortar, G0, G1, B, T, countFor(width, 0.19f, 2), countFor(height, 0.19f, 2), 0.0f, 0.012f);
      break;
    }
    case doc::WindowStyle::Standard:
    default:
      o.glass(G0, G1, B, T, 0.0f);
      if (width > 1.2f - 2.0f * kFrameWidth) o.box(frame, {midU - 0.025f, B, -0.03f}, {midU + 0.025f, T, 0.03f});
      break;
  }
}

void buildOpening(Model& model, const WallGeom& w, const Hole& hole, float cutHeight, uint32_t variants, int exteriorSide) {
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

  Builder reveal = set[w.object->finish2];
  reveal.quad(at(hole.u0, hole.y0, -half), N * w.thickness, kUp * (top - hole.y0), U);
  reveal.quad(at(hole.u1, hole.y0, -half), N * w.thickness, kUp * (top - hole.y0), -U);
  if (hole.y1 <= cutHeight) reveal.quad(at(hole.u0, hole.y1, -half), U * (hole.u1 - hole.u0), N * w.thickness, -kUp);
  if (hole.y0 > 0.0f) reveal.quad(at(hole.u0, hole.y0, -half), U * (hole.u1 - hole.u0), N * w.thickness, kUp);

  const OpeningFrame o{origin, U, N, cutHeight, &set};
  const float depth = half + 0.015f;
  const bool door = opening.kind == ObjectKind::Door;
  const bool garage = door && opening.style >= doc::kFirstGarageStyle;
  const uint32_t frame = door ? f.trim : opening.finish;
  const float fw = garage ? 0.09f : kFrameWidth;
  // The side of the wall that faces outdoors: +n unless only the +n side is a room.
  const float ext = exteriorSide == 1 ? -1.0f : 1.0f;
  o.box(frame, {hole.u0, hole.y0, -depth}, {hole.u0 + fw, hole.y1, depth});
  o.box(frame, {hole.u1 - fw, hole.y0, -depth}, {hole.u1, hole.y1, depth});
  o.box(frame, {hole.u0 + fw, hole.y1 - fw, -depth}, {hole.u1 - fw, hole.y1, depth});
  if (door) {
    buildDoor(o, opening, hole.u0 + fw, hole.u1 - fw, hole.y0, hole.y1 - fw, ext);
  } else {
    o.box(frame, {hole.u0 + fw, hole.y0, -depth}, {hole.u1 - fw, hole.y0 + fw, depth});
    buildWindow(o, opening, hole.u0 + fw, hole.u1 - fw, hole.y0 + fw, hole.y1 - fw);
    if (hole.y0 > 0.1f) {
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
  set.flush(model, prototype);
}

void buildWall(Model& model, const WallGeom& w, const std::vector<const Object*>& openings, const std::vector<Room>& rooms) {
  const Object& wall = *w.object;
  const glm::vec2 mid = (w.a + w.b) * 0.5f;
  std::array<bool, 2> interior{};
  std::array<uint32_t, 2> sideFinish{};
  for (int s = 0; s < 2; ++s) {
    const float sign = s == 0 ? 1.0f : -1.0f;
    interior[s] = insideAnyRoom(rooms, wall.level, mid + w.n * sign * (w.thickness * 0.5f + 0.15f));
    sideFinish[s] = interior[s] ? wall.finish2 : wall.finish;
  }
  const int exteriorSide = interior[0] && !interior[1] ? 1 : 0;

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
    holes.push_back(hole);
  }

  const glm::vec3 origin = lift(w.a, w.base);
  const glm::vec3 U(w.d.x, 0.0f, w.d.y);
  const glm::vec3 N(w.n.x, 0.0f, w.n.y);
  const auto at = [&](float u, float y, float wv) { return origin + U * u + kUp * y + N * wv; };
  const float half = w.thickness * 0.5f;

  for (const Cut& cut : cutsFor(w.height)) {
    const float H = cut.height;
    PartSet set;
    for (int s = 0; s < 2; ++s) {
      const float sign = s == 0 ? 1.0f : -1.0f;
      if (u1[s] - u0[s] < 0.005f) continue;
      Builder face = set[sideFinish[s]];
      // Outside faces may wear a wainscot (brick or stone) from the base up to its height, the main finish above it.
      const float skirt = !interior[s] && wall.overhang > 0.0f ? std::min(wall.overhang, H) : 0.0f;
      Builder lower = set[wall.style];
      const auto rect = [&](float ua, float ub, float ya, float yb) {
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
        cursor = hole.u1;
      }
      rect(cursor, u1[s], 0.0f, H);
      // A sill course caps the wainscot where the siding starts, broken by openings that cross it.
      if (skirt > 0.0f && skirt < H - 0.01f) {
        const float w0 = sign * half;
        const float w1 = sign * (half + 0.03f);
        float from = u0[s] - (w.cap[0] ? 0.03f : 0.0f);
        const auto ledge = [&](float ua, float ub) {
          set[wall.style].box(origin, U, N, {ua, skirt - 0.05f, std::min(w0, w1)}, {ub, skirt, std::max(w0, w1)});
        };
        for (const Hole& hole : holes) {
          if (hole.y0 < skirt && hole.y1 > skirt - 0.05f) {
            ledge(from, hole.u0);
            from = hole.u1;
          }
        }
        ledge(from, u1[s] + (w.cap[1] ? 0.03f : 0.0f));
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

    for (const Hole& hole : holes) buildOpening(model, w, hole, H, cut.variants, exteriorSide);
  }
}

void buildFloors(Model& model, const Room& room) {
  const Finishes& f = finishes();
  if (room.polygon.size() < 3) return;
  const float elevation = doc::levelElevation(room.level);
  PartSet set;
  if (room.level == 0) {
    std::vector<glm::vec3> points;
    for (const glm::vec2 p : room.polygon) points.push_back(lift(p, kGroundFloorHeight));
    set[f.floor].polygon(points, kUp);
    Part floor;
    floor.level = 0;
    floor.role = Role::Floor;
    floor.castsShadow = false;
    set.flush(model, floor);
    return;
  }
  std::vector<glm::vec3> top;
  std::vector<glm::vec3> bottom;
  for (const glm::vec2 p : room.polygon) {
    top.push_back(lift(p, elevation));
    bottom.push_back(lift(p, elevation - doc::kSlabThickness));
  }
  set[f.floor].polygon(top, kUp);
  Part floor;
  floor.level = room.level;
  floor.role = Role::Floor;
  set.flush(model, floor);
  set[f.ceiling].polygon(bottom, -kUp);
  Part ceiling;
  ceiling.level = room.level;
  ceiling.role = Role::Ceiling;
  ceiling.castsShadow = false;
  set.flush(model, ceiling);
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
      buildWall(model, w, it == hosted.end() ? none : it->second, model.rooms);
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
  for (const Room& room : model.rooms) buildFloors(model, room);
  size_t deckVertices = 0;
  for (const Object& object : document.objects) {
    if (object.kind == ObjectKind::Deck) buildDeck(model, object, document, deckVertices);
  }
  buildRoofs(model, document);
  buildPaths(model, document);
  buildPools(model, document);
  return model;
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
