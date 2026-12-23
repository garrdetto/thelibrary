#include "doc/Stairs.h"

#include <algorithm>
#include <cmath>

#include <glm/gtc/constants.hpp>

#include "doc/Area.h"
#include "doc/Placed.h"

namespace hb::stairs {

namespace {

using doc::Object;
using doc::StairShape;
using kit::Kit;

constexpr int kTreads = kRisers - 1;
constexpr float kBoard = 0.035f;
constexpr float kNosing = 0.022f;
constexpr float kRail = 0.92f;
constexpr float kGap = 0.1f;
constexpr float kSpiralStep = 360.0f * 0.9f / static_cast<float>(kTreads);

std::vector<glm::vec2> rect(float x0, float x1, float z0, float z1) { return {{x0, z0}, {x1, z0}, {x1, z1}, {x0, z1}}; }

/** One straight run of treads: its start on the floor, its direction, and how many treads of what depth. */
struct Flight {
  glm::vec2 start{0.0f};
  glm::vec2 along{0.0f, 1.0f};
  int first = 1;
  int count = 0;
  float depth = 0.27f;
};

struct Plan {
  std::vector<Flight> flights;
  /** Landings: their tread number and outline. */
  std::vector<std::pair<int, std::vector<glm::vec2>>> landings;
  glm::vec2 half{0.0f};
};

Plan planOf(const Object& s) {
  Plan plan;
  const float w = s.size.x;
  const float z = s.size.z;
  switch (static_cast<StairShape>(s.style)) {
    case StairShape::Left: {
      const float d = (z - w) / 7.0f;
      plan.half = {(w + 8.0f * d) * 0.5f, z * 0.5f};
      const float x0 = -plan.half.x;
      const float z0 = -plan.half.y;
      plan.flights.push_back({{x0 + w * 0.5f, z0}, {0.0f, 1.0f}, 1, 7, d});
      plan.landings.push_back({8, rect(x0, x0 + w, z0 + 7.0f * d, z0 + z)});
      plan.flights.push_back({{x0 + w, z0 + 7.0f * d + w * 0.5f}, {1.0f, 0.0f}, 9, 8, d});
      break;
    }
    case StairShape::UTurn: {
      const float d = (z - w) / 8.0f;
      plan.half = {w + kGap * 0.5f, z * 0.5f};
      const float x0 = -plan.half.x;
      const float z0 = -plan.half.y;
      plan.flights.push_back({{x0 + w * 0.5f, z0}, {0.0f, 1.0f}, 1, 8, d});
      plan.landings.push_back({9, rect(x0, -x0, z0 + 8.0f * d, z0 + z)});
      plan.flights.push_back({{-x0 - w * 0.5f, z0 + 8.0f * d}, {0.0f, -1.0f}, 10, 7, d});
      break;
    }
    default:
      plan.half = {w * 0.5f, z * 0.5f};
      plan.flights.push_back({{0.0f, -z * 0.5f}, {0.0f, 1.0f}, 1, kTreads, z / static_cast<float>(kTreads)});
      break;
  }
  return plan;
}

glm::vec2 spiral(float degrees, float radius) {
  const float a = glm::radians(degrees);
  return {std::sin(a) * radius, -std::cos(a) * radius};
}

std::vector<glm::vec2> wedge(float from, float to, float inner, float outer) {
  std::vector<glm::vec2> out{spiral(from, inner)};
  const int steps = std::max(2, static_cast<int>(std::ceil((to - from) / 8.0f)));
  for (int i = 0; i <= steps; ++i) out.push_back(spiral(glm::mix(from, to, static_cast<float>(i) / static_cast<float>(steps)), outer));
  out.push_back(spiral(to, inner));
  return out;
}

bool isSpiral(const Object& s) { return static_cast<StairShape>(s.style) == StairShape::Spiral; }

/** Mirrored stairs turn the other way: their frame's x runs backwards. */
float side(const Object& s) { return s.flags & doc::kStairMirror ? -1.0f : 1.0f; }

glm::vec2 toWorld(const Object& s, glm::vec2 local) {
  const float yaw = glm::radians(s.yawDegrees);
  const float c = std::cos(yaw);
  const float n = std::sin(yaw);
  local.x *= side(s);
  return {s.position.x + c * local.x + n * local.y, s.position.z - n * local.x + c * local.y};
}

/** The stairs' kit works unmirrored; points pass through here first. */
struct Builder {
  Kit& kit;
  const Object& stairs;
  float mirrored;

  glm::vec3 at(glm::vec2 p, float y) const { return {p.x * mirrored, y, p.y}; }
  std::vector<glm::vec2> flip(std::vector<glm::vec2> outline) const {
    for (glm::vec2& p : outline) p.x *= mirrored;
    return outline;
  }

  /** A guard or handrail from a to b, whose heights are the walking line below it. */
  void railing(glm::vec2 a, float ya, glm::vec2 b, float yb, bool firstPost, bool lastPost) const {
    const uint32_t finish = stairs.finish2;
    const float length = glm::distance(a, b);
    if (length < 0.05f) return;
    kit.beam(finish, at(a, ya + kRail), at(b, yb + kRail), 0.06f, 0.05f);
    for (const auto& [p, y, wanted] : {std::tuple{a, ya, firstPost}, std::tuple{b, yb, lastPost}}) {
      if (!wanted) continue;
      const glm::vec3 foot = at(p, y);
      kit.box(finish, foot + glm::vec3(-0.045f, -0.12f, -0.045f), foot + glm::vec3(0.045f, kRail + 0.06f, 0.045f));
      kit.box(finish, foot + glm::vec3(-0.055f, kRail + 0.06f, -0.055f), foot + glm::vec3(0.055f, kRail + 0.085f, 0.055f));
    }
    if (stairs.flags & doc::kStairGlass) {
      const glm::vec2 e = (b - a) / length;
      const float s0 = 0.06f / length;
      const float s1 = 1.0f - s0;
      const uint32_t glass = doc::defaultFinish("glass-clear");
      const glm::vec3 n = glm::normalize(glm::vec3(-e.y, 0.0f, e.x * mirrored)) * 0.005f;
      const glm::vec3 p0 = at(glm::mix(a, b, s0), glm::mix(ya, yb, s0) + 0.06f);
      const glm::vec3 p1 = at(glm::mix(a, b, s1), glm::mix(ya, yb, s1) + 0.06f);
      const glm::vec3 up(0.0f, kRail - 0.1f, 0.0f);
      for (const float f : {1.0f, -1.0f}) kit.face(glass, p0 + n * f, p1 + n * f, p1 + up + n * f, p0 + up + n * f, glm::normalize(n * f), {0, 0}, {1, 0}, {1, 1}, {0, 1});
      return;
    }
    const int count = std::max(1, static_cast<int>(std::floor(length / 0.115f)));
    for (int i = 1; i < count; ++i) {
      const float t = static_cast<float>(i) / static_cast<float>(count);
      const glm::vec3 foot = at(glm::mix(a, b, t), glm::mix(ya, yb, t));
      kit.box(finish, foot + glm::vec3(-0.012f, 0.0f, -0.012f), foot + glm::vec3(0.012f, kRail - 0.02f, 0.012f));
    }
  }
};

void buildFlight(const Builder& b, const Flight& f) {
  const Object& s = b.stairs;
  Kit& kit = b.kit;
  const float half = s.size.x * 0.5f;
  const bool open = s.flags & doc::kStairOpenRisers;
  const glm::vec2 across(-f.along.y, f.along.x);
  const auto corner = [&](float run, float x) { return f.start + f.along * run + across * x; };
  const auto outline = [&](float run0, float run1, float x0, float x1) {
    return b.flip({corner(run0, x0), corner(run1, x0), corner(run1, x1), corner(run0, x1)});
  };
  for (int i = 0; i < f.count; ++i) {
    const float top = static_cast<float>(f.first + i) * kRise;
    const float run0 = f.depth * static_cast<float>(i);
    const float run1 = run0 + f.depth;
    kit.prism(s.finish, outline(run0 - kNosing, run1, -half, half), top - kBoard, top);
    // The underside of an open tread shows.
    if (open) kit.underside(s.finish, outline(run0 - kNosing, run1, -half, half), top - kBoard);
    if (!open) kit.prism(s.finish2, outline(run0, run1, -half + 0.004f, half - 0.004f), 0.0f, top - kBoard);
    if (s.flags & doc::kStairRunner) {
      const float rh = std::max(half - 0.13f, half * 0.6f);
      kit.prism(s.finish3, outline(run0 - kNosing - 0.006f, run1, -rh, rh), top - kBoard - 0.004f, top + 0.006f);
      if (!open) kit.prism(s.finish3, outline(run0 - 0.006f, run0 + 0.01f, -rh, rh), top - kRise, top - kBoard);
    }
  }
  const float length = f.depth * static_cast<float>(f.count);
  const float y0 = static_cast<float>(f.first - 1) * kRise;
  const float y1 = static_cast<float>(f.first + f.count - 1) * kRise;
  if (open) {
    for (const float x : {-half + 0.03f, half - 0.03f}) {
      kit.beam(s.finish2, b.at(corner(0.0f, x), y0 + kRise - 0.16f), b.at(corner(length, x), y1 + kRise - 0.16f), 0.05f, 0.24f);
    }
  }
  // The last riser, up to the floor or landing the flight reaches.
  if (!open) kit.prism(s.finish2, outline(length - 0.018f, length, -half + 0.004f, half - 0.004f), y1, y1 + kRise - kBoard);
  for (const float x : {-half + 0.05f, half - 0.05f}) {
    const bool left = (x < 0.0f) == (b.mirrored > 0.0f);
    if (!(s.flags & (left ? doc::kStairRailLeft : doc::kStairRailRight))) continue;
    b.railing(corner(0.02f, x), y0 + kRise, corner(length - 0.04f, x), y1 + kRise * 0.85f, true, true);
  }
}

void buildSpiral(const Builder& b) {
  const Object& s = b.stairs;
  Kit& kit = b.kit;
  const float outer = s.size.x * 0.5f;
  const float pole = 0.055f;
  kit.cylinder(s.finish2, {0.0f, 0.0f, 0.0f}, {0.0f, doc::kStoreyHeight + 1.0f, 0.0f}, pole, pole, 16);
  std::vector<glm::vec3> rail;
  for (int i = 0; i < kTreads; ++i) {
    const float top = static_cast<float>(i + 1) * kRise;
    const float from = kSpiralStep * static_cast<float>(i);
    const std::vector<glm::vec2> outline = b.flip(wedge(from - 3.0f, from + kSpiralStep, pole * 0.8f, outer));
    kit.prism(s.finish, outline, top - kBoard, top);
    kit.underside(s.finish, outline, top - kBoard);
    const glm::vec2 end = spiral(from + kSpiralStep * 0.5f, outer - 0.1f);
    kit.beam(s.finish2, b.at({0.0f, 0.0f}, top - kBoard - 0.035f), b.at(end, top - kBoard - 0.02f), 0.05f, 0.05f);
    for (const float t : {0.15f, 0.65f}) {
      const glm::vec2 p = spiral(from + kSpiralStep * t, outer - 0.035f);
      const float y = top + kRise * (t - 0.4f);
      kit.cylinder(s.finish2, b.at(p, top - 0.03f), b.at(p, y + kRail), 0.011f, 0.011f, 8, false);
      rail.push_back(b.at(p, y + kRail));
    }
  }
  kit.rod(s.finish2, rail, 0.022f, 10);
  const std::vector<glm::vec2> deck = b.flip(wedge(kSpiralStep * kTreads, 360.0f, pole * 0.8f, outer + 0.03f));
  kit.prism(s.finish, deck, doc::kStoreyHeight - 0.05f, doc::kStoreyHeight + 0.002f);
  kit.underside(s.finish, deck, doc::kStoreyHeight - 0.05f);
}

}

Layout layout(const Object& s) {
  Layout out;
  if (isSpiral(s)) {
    const float outer = s.size.x * 0.5f;
    out.half = {outer, outer};
    for (int i = 0; i < kTreads; ++i) out.treads.push_back({wedge(kSpiralStep * static_cast<float>(i), kSpiralStep * static_cast<float>(i + 1), 0.0f, outer), static_cast<float>(i + 1) * kRise});
    return out;
  }
  const Plan plan = planOf(s);
  out.half = plan.half;
  const float half = s.size.x * 0.5f;
  for (const Flight& f : plan.flights) {
    const glm::vec2 across(-f.along.y, f.along.x);
    for (int i = 0; i < f.count; ++i) {
      const glm::vec2 a = f.start + f.along * (f.depth * static_cast<float>(i));
      const glm::vec2 c = a + f.along * f.depth;
      out.treads.push_back({{a - across * half, c - across * half, c + across * half, a + across * half}, static_cast<float>(f.first + i) * kRise});
    }
  }
  for (const auto& [number, outline] : plan.landings) out.treads.push_back({outline, static_cast<float>(number) * kRise});
  std::sort(out.treads.begin(), out.treads.end(), [](const Tread& a, const Tread& b) { return a.top < b.top; });
  return out;
}

std::vector<std::vector<glm::vec2>> openings(const Object& s) {
  std::vector<std::vector<glm::vec2>> out;
  if (isSpiral(s)) {
    std::vector<glm::vec2> circle;
    for (const glm::vec2 p : kit::ellipse({0.0f, 0.0f}, glm::vec2(s.size.x * 0.5f + 0.02f), 40)) circle.push_back(toWorld(s, p));
    out.push_back(std::move(circle));
    return out;
  }
  for (const Tread& tread : layout(s).treads) {
    if (tread.top < doc::kStoreyHeight - doc::kSlabThickness - kHeadroom) continue;
    glm::vec2 middle(0.0f);
    for (const glm::vec2 p : tread.outline) middle += p / static_cast<float>(tread.outline.size());
    std::vector<glm::vec2> outline;
    // A hair wider than the tread, so neighbouring treads' openings join.
    for (const glm::vec2 p : tread.outline) outline.push_back(toWorld(s, p + glm::sign(p - middle) * 0.002f));
    out.push_back(std::move(outline));
  }
  return out;
}

std::vector<glm::vec2> footprint(const Object& s) {
  const glm::vec2 half = layout(s).half;
  return {toWorld(s, {-half.x, -half.y}), toWorld(s, {half.x, -half.y}), toWorld(s, {half.x, half.y}), toWorld(s, {-half.x, half.y})};
}

Kit build(const Object& s) {
  Kit kit({s.position.x, doc::levelElevation(s.level) + (s.level == 0 ? 0.02f : 0.0f), s.position.z}, s.yawDegrees);
  const Builder b{kit, s, side(s)};
  if (isSpiral(s)) {
    buildSpiral(b);
  } else {
    const Plan plan = planOf(s);
    for (const Flight& flight : plan.flights) buildFlight(b, flight);
    for (const auto& [number, outline] : plan.landings) {
      const float top = static_cast<float>(number) * kRise;
      const std::vector<glm::vec2> flipped = b.flip(outline);
      kit.prism(s.finish, flipped, top - kBoard, top);
      if (s.flags & doc::kStairOpenRisers) {
        kit.underside(s.finish, flipped, top - kBoard);
        for (const glm::vec2 p : flipped) {
          const glm::vec2 in = p * 0.985f;
          kit.box(s.finish2, {in.x - 0.03f, 0.0f, in.y - 0.03f}, {in.x + 0.03f, top - kBoard, in.y + 0.03f});
        }
      } else {
        kit.prism(s.finish2, flipped, 0.0f, top - kBoard);
      }
      // The outer edges of the landing carry the outside rail round the turn.
      const bool turn = static_cast<StairShape>(s.style) == StairShape::Left;
      const bool outside = s.flags & (b.mirrored > 0.0f ? doc::kStairRailRight : doc::kStairRailLeft);
      const auto in = [&](glm::vec2 p) { return p - glm::sign(p - (outline[0] + outline[2]) * 0.5f) * 0.05f; };
      if (outside) {
        b.railing(in(outline[0]), top, in(outline[3]), top, false, true);
        b.railing(in(outline[3]), top, in(outline[2]), top, false, !turn);
        if (!turn) b.railing(in(outline[2]), top, in(outline[1]), top, false, false);
      }
    }
  }
  return kit;
}

Kit buildGuard(const Object& s) {
  // A guard round the opening upstairs, but for the edge the stairs arrive at.
  Kit upstairs({0.0f, doc::levelElevation(s.level + 1), 0.0f}, 0.0f);
  if (!(s.flags & doc::kStairLandingRail)) return upstairs;
  const std::vector<geom::Region> open = geom::unite(openings(s));
  const std::vector<Tread> treads = layout(s).treads;
  glm::vec2 arrival(0.0f);
  float reach = 0.35f;
  if (isSpiral(s)) {
    arrival = toWorld(s, spiral((kSpiralStep * kTreads + 360.0f) * 0.5f, s.size.x * 0.5f));
    reach = s.size.x * 0.5f * glm::radians(18.0f) * 1.05f;
  } else {
    const Flight f = planOf(s).flights.back();
    arrival = toWorld(s, f.start + f.along * (f.depth * static_cast<float>(f.count)));
    reach = s.size.x * 0.25f;
  }
  const Builder guard{upstairs, s, 1.0f};
  for (const geom::Region& region : open) {
    const std::vector<glm::vec2>& loop = region.front();
    for (size_t i = 0; i < loop.size(); ++i) {
      const glm::vec2 p = loop[i];
      const glm::vec2 q = loop[(i + 1) % loop.size()];
      const float length = glm::distance(p, q);
      if (length < 0.08f) continue;
      const glm::vec2 e = (q - p) / length;
      const float along = std::clamp(glm::dot(arrival - p, e), 0.0f, length);
      if (glm::distance(p + e * along, arrival) < (isSpiral(s) ? reach : 0.03f)) continue;
      // Just outside the edge, on the floor.
      const glm::vec2 out = glm::vec2(e.y, -e.x) * 0.05f;
      guard.railing(p + out, 0.0f, q + out, 0.0f, !isSpiral(s) || i % 4 == 0, !isSpiral(s));
    }
  }
  return upstairs;
}

}
