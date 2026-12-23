#include "doc/OpeningMesh.h"

#include <algorithm>
#include <array>
#include <cmath>

#include <glm/gtc/constants.hpp>

#include "doc/Kit.h"
#include "doc/Placed.h"

namespace hb::arch {

using mesh::kUp;
using mesh::PartSet;

const Finishes& finishes() {
  static const Finishes table;
  return table;
}

int countFor(float length, float each, int least) { return std::max(least, static_cast<int>(std::lround(length / each))); }

namespace {

constexpr int kStrips = 20;

float curveAt(Curve curve, float t) {
  const float x = std::min(std::abs(t), 1.0f);
  switch (curve) {
    case Curve::Arch:
    case Curve::Round: return std::sqrt(std::max(0.0f, 1.0f - x * x));
    case Curve::Segment: return (std::sqrt(2.0f - x * x) - 1.0f) / (std::sqrt(2.0f) - 1.0f);
    case Curve::Pointed: return std::sqrt(std::max(0.0f, 4.0f - (1.0f + x) * (1.0f + x))) / std::sqrt(3.0f);
    case Curve::Octagon: return x < 0.4142f ? 1.0f : (1.0f - x) / 0.5858f;
    case Curve::Flat: break;
  }
  return 1.0f;
}

/** Stations along a curve, closer together where it is steep. */
float station(Curve curve, int i) {
  if (curve == Curve::Flat) return i == 0 ? -1.0f : 1.0f;
  if (curve == Curve::Octagon) return std::array<float, 4>{-1.0f, -0.4142f, 0.4142f, 1.0f}[static_cast<size_t>(i)];
  return -std::cos(glm::pi<float>() * static_cast<float>(i) / static_cast<float>(kStrips));
}

int strips(Curve curve) { return curve == Curve::Flat ? 1 : curve == Curve::Octagon ? 3 : kStrips; }

}

float Shape::rise() const {
  const float width = u1 - u0;
  const float height = y1 - y0;
  switch (curve) {
    case Curve::Arch: return std::min(width * 0.5f, height * 0.6f);
    case Curve::Segment: return std::min(width * 0.18f, height * 0.3f);
    case Curve::Pointed: return std::min(width * 0.8f, height * 0.6f);
    case Curve::Round: return height * 0.5f;
    case Curve::Octagon: return height * 0.2929f;
    case Curve::Flat: break;
  }
  return 0.0f;
}

glm::vec2 Shape::top(float t, float in) const {
  const float half = std::max(0.0f, (u1 - u0) * 0.5f - in);
  const float up = std::max(0.0f, Shape{curve, u0 + in, u1 - in, both() ? y0 + in : y0, y1 - in}.rise());
  return {(u0 + u1) * 0.5f + t * half, y1 - in - up * (1.0f - curveAt(curve, t))};
}

glm::vec2 Shape::bottom(float t, float in) const {
  const glm::vec2 upper = top(t, in);
  return {upper.x, both() ? y0 + y1 - upper.y : y0 + in};
}

Shape Shape::inset(float by, float below) const { return {curve, u0 + by, u1 - by, y0 + (below < 0.0f || both() ? by : below), y1 - by}; }

Shape doorShape(uint32_t style, float u0, float u1, float y0, float y1) {
  switch (static_cast<doc::DoorStyle>(style)) {
    case doc::DoorStyle::Arched: return {Curve::Arch, u0, u1, y0, y1};
    case doc::DoorStyle::ArchedPanel: return {Curve::Segment, u0, u1, y0, y1};
    default: return {Curve::Flat, u0, u1, y0, y1};
  }
}

Shape windowShape(uint32_t style, float u0, float u1, float y0, float y1) {
  switch (static_cast<doc::WindowStyle>(style)) {
    case doc::WindowStyle::Arched: return {Curve::Arch, u0, u1, y0, y1};
    case doc::WindowStyle::Gothic: return {Curve::Pointed, u0, u1, y0, y1};
    case doc::WindowStyle::Round: return {Curve::Round, u0, u1, y0, y1};
    case doc::WindowStyle::Octagon: return {Curve::Octagon, u0, u1, y0, y1};
    default: return {Curve::Flat, u0, u1, y0, y1};
  }
}

void OpeningFrame::box(uint32_t finish, glm::vec3 lo, glm::vec3 hi) const {
  hi.y = std::min(hi.y, cut);
  if (mirror) {
    const float left = mirrorSum - hi.x;
    hi.x = mirrorSum - lo.x;
    lo.x = left;
  }
  (*set)[finish].box(origin, U, N, lo, hi);
}

void OpeningFrame::quad(uint32_t finish, glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d, glm::vec3 towards) const {
  const glm::vec3 p = at(a.x, a.y, a.z);
  const glm::vec3 q = at(b.x, b.y, b.z);
  const glm::vec3 r = at(c.x, c.y, c.z);
  const glm::vec3 s = at(d.x, d.y, d.z);
  glm::vec3 normal = glm::cross(q - p, r - p) + glm::cross(r - p, s - p);
  const float length = glm::length(normal);
  if (length < 1e-9f) return;
  normal /= length;
  const glm::vec3 wanted = U * (mirror ? -towards.x : towards.x) + kUp * towards.y + N * towards.z;
  if (glm::dot(normal, wanted) < 0.0f) normal = -normal;
  mesh::Builder builder = (*set)[finish];
  builder.triangle(p, q, r, normal);
  builder.triangle(p, r, s, normal);
}

/** Panels at least this wide and tall are moulded; smaller ones are plain raised pieces. */
constexpr float kMoulded = 0.14f;

void OpeningFrame::glass(float u0, float u1, float y0, float y1, float w) const { box(finishes().glass, {u0, y0, w - 0.006f}, {u1, y1, w + 0.006f}); }

void OpeningFrame::frame(uint32_t finish, float u0, float u1, float y0, float y1, float bar, float w0, float w1, float bottom) const {
  const float rail = bottom < 0.0f ? bar : bottom;
  box(finish, {u0, y0, w0}, {u0 + bar, y1, w1});
  box(finish, {u1 - bar, y0, w0}, {u1, y1, w1});
  box(finish, {u0 + bar, y0, w0}, {u1 - bar, y0 + rail, w1});
  box(finish, {u0 + bar, y1 - bar, w0}, {u1 - bar, y1, w1});
}

void OpeningFrame::muntins(uint32_t finish, float u0, float u1, float y0, float y1, int cols, int rows, float w, float bar) const {
  for (int c = 1; c < cols; ++c) {
    const float u = u0 + (u1 - u0) * static_cast<float>(c) / static_cast<float>(cols);
    box(finish, {u - bar * 0.5f, y0, w - 0.012f}, {u + bar * 0.5f, y1, w + 0.012f});
  }
  for (int r = 1; r < rows; ++r) {
    const float y = y0 + (y1 - y0) * static_cast<float>(r) / static_cast<float>(rows);
    box(finish, {u0, y - bar * 0.5f, w - 0.012f}, {u1, y + bar * 0.5f, w + 0.012f});
  }
}

void OpeningFrame::panel(uint32_t finish, float u0, float u1, float y0, float y1, float half, float proud) const {
  if (u1 - u0 < 0.04f || y1 - y0 < 0.04f) return;
  if (proud >= 0.0055f && u1 - u0 > kMoulded && y1 - y0 > kMoulded && finish != finishes().black) {
    moulding(finish, u0, u1, y0, y1, half, 1.0f, proud);
    moulding(finish, u0, u1, y0, y1, half, -1.0f, proud);
    return;
  }
  box(finish, {u0, y0, half}, {u1, y1, half + proud});
  box(finish, {u0, y0, -half - proud}, {u1, y1, -half});
}

void OpeningFrame::moulding(uint32_t finish, float u0, float u1, float y0, float y1, float half, float side, float proud) const {
  const float slope = std::min(0.05f, std::min(u1 - u0, y1 - y0) * 0.16f);
  // How far in from the edge each line of the profile runs, and how far it stands off the face.
  const std::array<glm::vec2, 7> profile{glm::vec2(0.0f, 0.0f), {0.004f, 0.009f}, {0.011f, 0.013f}, {0.019f, 0.009f}, {0.027f, 0.0012f}, {0.036f, 0.0012f}, {0.036f + slope, proud + 0.002f}};
  const auto at = [&](size_t line, bool right, bool top) {
    const float in = profile[line].x;
    return glm::vec3(right ? u1 - in : u0 + in, top ? y1 - in : y0 + in, side * (half + profile[line].y));
  };
  const auto facing = [&](size_t line, glm::vec2 out) {
    const glm::vec2 run = profile[line + 1] - profile[line];
    return glm::vec3(out.x * run.y, out.y * run.y, side * run.x);
  };
  for (size_t line = 0; line + 1 < profile.size(); ++line) {
    const size_t next = line + 1;
    quad(finish, at(line, false, false), at(line, true, false), at(next, true, false), at(next, false, false), facing(line, {0.0f, -1.0f}));
    quad(finish, at(line, false, true), at(line, true, true), at(next, true, true), at(next, false, true), facing(line, {0.0f, 1.0f}));
    quad(finish, at(line, false, false), at(line, false, true), at(next, false, true), at(next, false, false), facing(line, {-1.0f, 0.0f}));
    quad(finish, at(line, true, false), at(line, true, true), at(next, true, true), at(next, true, false), facing(line, {1.0f, 0.0f}));
  }
  const size_t field = profile.size() - 1;
  quad(finish, at(field, false, false), at(field, true, false), at(field, true, true), at(field, false, true), {0.0f, 0.0f, side});
}

void OpeningFrame::facePanel(uint32_t finish, float u0, float u1, float y0, float y1, float half, float side, float proud) const {
  if (u1 - u0 < 0.02f || y1 - y0 < 0.01f) return;
  const float a = side * half;
  const float b = side * (half + proud);
  box(finish, {u0, y0, std::min(a, b)}, {u1, y1, std::max(a, b)});
}

void OpeningFrame::handle(float u, float y) const {
  const uint32_t metal = finishes().metal;
  for (const float side : {-1.0f, 1.0f}) {
    const auto depth = [&](float from, float to) { return side > 0.0f ? glm::vec2(from, to) : glm::vec2(-to, -from); };
    const glm::vec2 plate = depth(0.02f, 0.03f);
    const glm::vec2 neck = depth(0.03f, 0.062f);
    const glm::vec2 lever = depth(0.05f, 0.068f);
    box(metal, {u - 0.008f, y - 0.05f, plate.x}, {u + 0.048f, y + 0.09f, plate.y});
    box(metal, {u + 0.01f, y + 0.02f, neck.x}, {u + 0.03f, y + 0.04f, neck.y});
    box(metal, {u - 0.075f, y + 0.02f, lever.x}, {u + 0.03f, y + 0.04f, lever.y});
  }
}

void OpeningFrame::bar(uint32_t finish, glm::vec2 from, glm::vec2 to, float wide, float w0, float w1) const {
  // Cut views lose bars that cross the cut: they are only seen whole.
  if (std::min(from.y, to.y) >= cut) return;
  if (std::max(from.y, to.y) > cut) {
    const float t = (cut - from.y) / (to.y - from.y);
    (from.y > to.y ? from : to) = from + (to - from) * t;
  }
  const glm::vec2 d = to - from;
  const float length = glm::length(d);
  if (length < 1e-4f) return;
  const glm::vec2 e = d / length;
  const glm::vec2 s(-e.y * wide * 0.5f, e.x * wide * 0.5f);
  const std::array<glm::vec2, 4> p{from - s, to - s, to + s, from + s};
  const auto q = [&](int i, float w) { return glm::vec3(p[static_cast<size_t>(i)], w); };
  quad(finish, q(0, w1), q(1, w1), q(2, w1), q(3, w1), {0.0f, 0.0f, 1.0f});
  quad(finish, q(0, w0), q(1, w0), q(2, w0), q(3, w0), {0.0f, 0.0f, -1.0f});
  quad(finish, q(0, w0), q(1, w0), q(1, w1), q(0, w1), {-s.x, -s.y, 0.0f});
  quad(finish, q(3, w0), q(2, w0), q(2, w1), q(3, w1), {s.x, s.y, 0.0f});
}

void OpeningFrame::slab(uint32_t finish, const Shape& shape, float w0, float w1) const {
  const int n = strips(shape.curve);
  for (int i = 0; i < n; ++i) {
    const float t0 = station(shape.curve, i);
    const float t1 = station(shape.curve, i + 1);
    const glm::vec2 a = shape.bottom(t0);
    const glm::vec2 b = shape.bottom(t1);
    const glm::vec2 c = shape.top(t1);
    const glm::vec2 d = shape.top(t0);
    for (const float w : {w0, w1}) quad(finish, {a, w}, {b, w}, {c, w}, {d, w}, {0.0f, 0.0f, w == w1 ? 1.0f : -1.0f});
    quad(finish, {d, w0}, {c, w0}, {c, w1}, {d, w1}, {0.0f, 1.0f, 0.0f});
    quad(finish, {a, w0}, {b, w0}, {b, w1}, {a, w1}, {0.0f, -1.0f, 0.0f});
  }
  for (const float t : {-1.0f, 1.0f}) {
    const glm::vec2 lo = shape.bottom(t);
    const glm::vec2 hi = shape.top(t);
    if (hi.y - lo.y > 1e-4f) quad(finish, {lo, w0}, {hi, w0}, {hi, w1}, {lo, w1}, {t, 0.0f, 0.0f});
  }
}

void OpeningFrame::infill(uint32_t finish, const Shape& shape, float w, float side) const {
  const int n = strips(shape.curve);
  if (n < 2) return;
  for (int i = 0; i < n; ++i) {
    const glm::vec2 a = shape.top(station(shape.curve, i));
    const glm::vec2 b = shape.top(station(shape.curve, i + 1));
    quad(finish, {a, w}, {b, w}, {b.x, shape.y1, w}, {a.x, shape.y1, w}, {0.0f, 0.0f, side});
    if (!shape.both()) continue;
    const float y = shape.y0 + shape.y1;
    quad(finish, {a.x, shape.y0, w}, {b.x, shape.y0, w}, {b.x, y - b.y, w}, {a.x, y - a.y, w}, {0.0f, 0.0f, side});
  }
}

void OpeningFrame::lining(uint32_t finish, const Shape& shape, float w0, float w1) const {
  const int n = strips(shape.curve);
  const glm::vec2 middle((shape.u0 + shape.u1) * 0.5f, (shape.y0 + shape.y1) * 0.5f);
  const auto strip = [&](glm::vec2 a, glm::vec2 b) {
    if (std::min(a.y, b.y) >= cut) return;
    quad(finish, {a, w0}, {b, w0}, {b, w1}, {a, w1}, {middle - (a + b) * 0.5f, 0.0f});
  };
  for (int i = 0; i < n; ++i) {
    const float t0 = station(shape.curve, i);
    const float t1 = station(shape.curve, i + 1);
    strip(shape.top(t0), shape.top(t1));
    if (shape.both()) strip(shape.bottom(t0), shape.bottom(t1));
  }
  for (const float t : {-1.0f, 1.0f}) {
    const glm::vec2 lo = shape.bottom(t);
    const glm::vec2 hi = shape.top(t);
    if (hi.y - lo.y > 1e-4f) strip(lo, hi);
  }
  if (!shape.both() && shape.y0 > 0.0f) strip({shape.u0, shape.y0}, {shape.u1, shape.y0});
}

void OpeningFrame::ring(uint32_t finish, const Shape& shape, float outer, float inner, float w0, float w1, bool sill) const {
  const int n = strips(shape.curve);
  const auto band = [&](glm::vec2 a, glm::vec2 b, glm::vec2 c, glm::vec2 d) {
    const glm::vec2 out = (a + b - c - d) * 0.5f;
    for (const float w : {w0, w1}) quad(finish, {a, w}, {b, w}, {c, w}, {d, w}, {0.0f, 0.0f, w == w1 ? 1.0f : -1.0f});
    quad(finish, {a, w0}, {b, w0}, {b, w1}, {a, w1}, {out, 0.0f});
    quad(finish, {d, w0}, {c, w0}, {c, w1}, {d, w1}, {-out, 0.0f});
  };
  for (int i = 0; i < n; ++i) {
    const float t0 = station(shape.curve, i);
    const float t1 = station(shape.curve, i + 1);
    band(shape.top(t0, outer), shape.top(t1, outer), shape.top(t1, inner), shape.top(t0, inner));
    if (shape.both()) band(shape.bottom(t0, outer), shape.bottom(t1, outer), shape.bottom(t1, inner), shape.bottom(t0, inner));
  }
  const float base = shape.both() ? shape.bottom(-1.0f, outer).y : shape.y0 + (sill ? outer : 0.0f);
  const float spring = shape.top(-1.0f, outer).y;
  if (spring - base > 1e-4f) {
    box(finish, {shape.u0 + outer, base, w0}, {shape.u0 + inner, spring, w1});
    box(finish, {shape.u1 - inner, base, w0}, {shape.u1 - outer, spring, w1});
  }
  if (sill && !shape.both()) box(finish, {shape.u0 + inner, shape.y0 + outer, w0}, {shape.u1 - inner, shape.y0 + inner, w1});
}

void OpeningFrame::plate(uint32_t finish, const std::vector<glm::vec2>& outline, float y0, float y1) const {
  if (y0 >= cut || outline.size() < 3) return;
  std::vector<glm::vec3> upper;
  std::vector<glm::vec3> lower;
  glm::vec2 middle(0.0f);
  for (const glm::vec2 p : outline) {
    upper.push_back(at(p.x, y1, p.y));
    lower.push_back(at(p.x, y0, p.y));
    middle += p / static_cast<float>(outline.size());
  }
  (*set)[finish].polygon(upper, kUp);
  (*set)[finish].polygon(lower, -kUp);
  for (size_t i = 0; i < outline.size(); ++i) {
    const glm::vec2 a = outline[i];
    const glm::vec2 b = outline[(i + 1) % outline.size()];
    const glm::vec2 out = (a + b) * 0.5f - middle;
    quad(finish, {a.x, y0, a.y}, {b.x, y0, b.y}, {b.x, y1, b.y}, {a.x, y1, a.y}, {out.x, 0.0f, out.y});
  }
}

OpeningFrame OpeningFrame::turned(glm::vec2 p, glm::vec2 q) const {
  OpeningFrame out = *this;
  out.mirror = false;
  out.origin = at(p.x, 0.0f, p.y);
  const glm::vec3 d = at(q.x, 0.0f, q.y) - out.origin;
  out.U = d / std::max(glm::length(d), 1e-5f);
  out.N = glm::vec3(-out.U.z, 0.0f, out.U.x);
  return out;
}

OpeningFrame OpeningFrame::moving(const Leaf& leaf) const {
  if (!leaves) return *this;
  leaves->push_back({leaf, {}});
  OpeningFrame out = *this;
  out.set = &leaves->back().set;
  return out;
}

OpeningFrame OpeningFrame::hinged(float hinge, float free, float w, float degrees) const {
  Leaf leaf;
  leaf.motion = LeafMotion::Hinge;
  leaf.pivot = at(hinge, 0.0f, w);
  leaf.along = glm::normalize(at(free, 0.0f, w) - leaf.pivot);
  leaf.width = std::abs(free - hinge);
  leaf.normal = N;
  leaf.angle = glm::radians(degrees);
  return moving(leaf);
}

OpeningFrame OpeningFrame::sliding(float by, float across) const {
  Leaf leaf;
  leaf.motion = LeafMotion::Slide;
  leaf.pivot = at(0.0f, 0.0f, 0.0f);
  leaf.along = U;
  leaf.normal = N;
  leaf.slide = U * (mirror ? -by : by) + N * across;
  return moving(leaf);
}

OpeningFrame OpeningFrame::folding(float hinge, float joint, int slot, int second) const {
  Leaf leaf;
  leaf.motion = LeafMotion::Fold;
  leaf.pivot = at(hinge, 0.0f, 0.0f);
  leaf.along = glm::normalize(at(joint, 0.0f, 0.0f) - leaf.pivot);
  leaf.width = std::abs(joint - hinge);
  leaf.normal = N;
  leaf.angle = glm::radians(84.0f);
  leaf.slot = slot;
  leaf.second = second != 0;
  return moving(leaf);
}

void buildOpeningExtras(const OpeningFrame& o, const doc::Object& opening, const Shape& hole, float ext, float half, uint32_t trim) {
  const auto depth = [&](float from, float to) { return ext > 0.0f ? glm::vec2(half + from, half + to) : glm::vec2(-half - to, -half - from); };
  const float width = hole.u1 - hole.u0;
  const uint32_t accent = opening.finish2;
  if (opening.flags & doc::kOpeningShutters) {
    const float sw = std::clamp(width * 0.45f, 0.2f, 0.55f);
    const glm::vec2 frame = depth(0.0f, 0.035f);
    const glm::vec2 slat = depth(0.006f, 0.026f);
    for (const float from : {hole.u0 - sw - 0.03f, hole.u1 + 0.03f}) {
      o.frame(accent, from, from + sw, hole.y0, hole.y1, 0.05f, frame.x, frame.y);
      const float mid = (hole.y0 + hole.y1) * 0.5f;
      const bool split = hole.y1 - hole.y0 > 0.8f;
      if (split) o.box(accent, {from + 0.05f, mid - 0.03f, frame.x}, {from + sw - 0.05f, mid + 0.03f, frame.y});
      const int count = countFor(hole.y1 - hole.y0 - 0.1f, 0.05f, 3);
      for (int i = 0; i < count; ++i) {
        const float y = hole.y0 + 0.05f + (hole.y1 - hole.y0 - 0.1f) * (static_cast<float>(i) + 0.5f) / static_cast<float>(count);
        if (split && std::abs(y - mid) < 0.05f) continue;
        o.box(accent, {from + 0.05f, y - 0.016f, slat.x}, {from + sw - 0.05f, y + 0.016f, slat.y});
      }
    }
  }
  if (opening.flags & doc::kOpeningCap) {
    const glm::vec2 board = depth(0.0f, 0.03f);
    const glm::vec2 crown = depth(0.0f, 0.075f);
    const glm::vec2 lip = depth(0.0f, 0.05f);
    const float side = 0.07f;
    o.box(trim, {hole.u0 - side, hole.y1, board.x}, {hole.u1 + side, hole.y1 + 0.13f, board.y});
    o.box(trim, {hole.u0 - side - 0.015f, hole.y1 + 0.13f, lip.x}, {hole.u1 + side + 0.015f, hole.y1 + 0.155f, lip.y});
    o.box(trim, {hole.u0 - side - 0.04f, hole.y1 + 0.155f, crown.x}, {hole.u1 + side + 0.04f, hole.y1 + 0.185f, crown.y});
    if (hole.curve == Curve::Flat) {
      for (const float u : {hole.u0 - side, hole.u1}) o.box(trim, {u, hole.y0, board.x}, {u + side, hole.y1, board.y});
    }
  }
  if ((opening.flags & doc::kOpeningBox) && hole.y0 > 0.35f) {
    const glm::vec2 body = depth(0.04f, 0.25f);
    const float top = hole.y0 - 0.05f;
    const float lo = hole.u0 - 0.02f;
    const float hi = hole.u1 + 0.02f;
    static const uint32_t soil = doc::defaultFinish("garden-soil");
    static const uint32_t leaf = doc::defaultFinish("leaf-green");
    o.box(accent, {lo, top - 0.2f, body.x}, {hi, top, body.y});
    o.box(soil, {lo + 0.015f, top - 0.01f, body.x + 0.015f}, {hi - 0.015f, top + 0.004f, body.y - 0.015f});
    if (o.cut < top + 0.2f) return;
    static const std::array<uint32_t, 4> petals{doc::defaultFinish("paint-red"), doc::defaultFinish("paint-white"), doc::defaultFinish("paint-yellow"), doc::defaultFinish("paint-blush")};
    kit::Kit plants(o.origin, glm::degrees(std::atan2(-o.U.z, o.U.x)));
    plants.leaves(leaf, {lo + 0.04f, top, body.x + 0.03f}, {hi - 0.04f, top + 0.13f, body.y + 0.02f}, 420.0f, 0.06f, opening.id);
    const int blooms = countFor(hi - lo, 0.07f, 4);
    for (int i = 0; i < blooms; ++i) {
      const auto seed = static_cast<uint32_t>(i) * 31u + opening.id * 97u;
      const glm::vec3 at(lo + 0.06f + (hi - lo - 0.12f) * kit::chance(seed), top + 0.12f + 0.07f * kit::chance(seed + 1u), glm::mix(body.x + 0.03f, body.y + 0.02f, kit::chance(seed + 2u)));
      plants.ball(petals[static_cast<size_t>(kit::chance(seed + 3u) * 3.99f)], at, {0.022f, 0.014f, 0.022f}, 7);
    }
    for (auto& [finish, mesh] : plants.meshes) {
      MeshData& into = o.set->meshes[finish];
      const auto base = static_cast<uint32_t>(into.vertices.size());
      into.vertices.insert(into.vertices.end(), mesh.vertices.begin(), mesh.vertices.end());
      for (const uint32_t index : mesh.indices) into.indices.push_back(base + index);
    }
  }
}

namespace {

/** Keeps the part of a mesh where sign · (dot(p, up) − height) ≥ 0. */
MeshData clipAbove(const MeshData& in, float height, float sign) {
  MeshData out;
  for (size_t i = 0; i + 2 < in.indices.size(); i += 3) {
    std::array<Vertex, 4> kept;
    size_t count = 0;
    for (size_t k = 0; k < 3; ++k) {
      const Vertex& a = in.vertices[in.indices[i + k]];
      const Vertex& b = in.vertices[in.indices[i + (k + 1) % 3]];
      const float da = sign * (a.position.y - height);
      const float db = sign * (b.position.y - height);
      if (da >= 0.0f) kept[count++] = a;
      if ((da >= 0.0f) != (db >= 0.0f)) {
        const float t = da / (da - db);
        kept[count++] = {glm::mix(a.position, b.position, t), a.normal, glm::mix(a.uv, b.uv, t)};
      }
    }
    const auto base = static_cast<uint32_t>(out.vertices.size());
    for (size_t k = 0; k < count; ++k) out.vertices.push_back(kept[k]);
    for (size_t k = 2; k < count; ++k) out.indices.insert(out.indices.end(), {base, base + static_cast<uint32_t>(k) - 1, base + static_cast<uint32_t>(k)});
  }
  return out;
}

}

void rollSections(const OpeningFrame& o, PartSet& whole, float L0, float L1, float B, float T, int sections, float ext) {
  const float height = (T - B) / static_cast<float>(sections);
  for (int s = 0; s < sections; ++s) {
    Leaf leaf;
    leaf.motion = LeafMotion::Roll;
    leaf.pivot = o.at(L0, B, 0.0f);
    leaf.pivot.y = o.origin.y + B;
    leaf.along = o.U;
    leaf.width = L1 - L0;
    leaf.normal = o.N * -ext;
    leaf.y0 = height * static_cast<float>(s);
    leaf.y1 = height * static_cast<float>(s + 1);
    leaf.top = T - B;
    const OpeningFrame part = o.moving(leaf);
    if (part.set == o.set) return;
    for (const auto& [finish, mesh] : whole.meshes) {
      MeshData piece = s > 0 ? clipAbove(mesh, leaf.pivot.y + leaf.y0, 1.0f) : mesh;
      if (s + 1 < sections) piece = clipAbove(piece, leaf.pivot.y + leaf.y1, -1.0f);
      if (!piece.empty()) part.set->meshes[finish] = std::move(piece);
    }
  }
}

}
