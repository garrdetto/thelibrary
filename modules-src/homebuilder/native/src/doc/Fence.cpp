#include "doc/Fence.h"

#include <algorithm>
#include <array>
#include <cmath>

#include <glm/gtc/constants.hpp>

#include "doc/Placed.h"
#include "doc/Terrain.h"

namespace hb::fence {

namespace {

using doc::FenceKind;
using doc::Object;
using kit::Kit;

constexpr glm::vec3 kUp(0.0f, 1.0f, 0.0f);

int countFor(float length, float each, int least) { return std::max(least, static_cast<int>(std::lround(length / each))); }

/** The fence's own run: u metres along it, on the ground. */
struct Run {
  const Object& fence;
  const doc::Lot& lot;
  glm::vec2 d;
  glm::vec2 n;
  float length;

  glm::vec2 plan(float u, float w = 0.0f) const { return fence.a + d * u + n * w; }
  float ground(float u) const { return doc::groundHeight(lot, plan(u)); }
  glm::vec3 at(float u, float y, float w = 0.0f) const {
    const glm::vec2 p = plan(u, w);
    return {p.x, y, p.y};
  }
};

/** One panel between two posts: heights above the straight line between the posts' feet, so panels rake with the ground. */
struct Panel {
  Kit& kit;
  const Run& run;
  float u0;
  float u1;
  float g0;
  float g1;

  float foot(float u) const { return glm::mix(g0, g1, u1 - u0 > 1e-4f ? (u - u0) / (u1 - u0) : 0.0f); }
  glm::vec3 at(float u, float y, float w = 0.0f) const { return run.at(u, foot(u) + y, w); }
  void rail(uint32_t finish, float y, float deep, float thick, float w = 0.0f) const { kit.beam(finish, at(u0, y, w), at(u1, y, w), thick, deep); }
  void upright(uint32_t finish, float u, float y0, float y1, float wide, float thick, float w = 0.0f) const {
    const glm::vec3 middle = at(u, (y0 + y1) * 0.5f, w);
    kit.solid(finish, middle, glm::vec3(run.d.x, 0.0f, run.d.y) * (wide * 0.5f), kUp * ((y1 - y0) * 0.5f), glm::vec3(run.n.x, 0.0f, run.n.y) * (thick * 0.5f));
  }
  void bar(uint32_t finish, float ua, float ya, float ub, float yb, float wide, float thick, float w = 0.0f) const {
    kit.beam(finish, at(ua, ya, w), at(ub, yb, w), thick, wide);
  }
};

void fill(const Panel& p, FenceKind kind, float h, uint32_t finish, uint32_t second, uint32_t seed) {
  Kit& kit = p.kit;
  const float width = p.u1 - p.u0;
  switch (kind) {
    case FenceKind::Picket: {
      const int count = countFor(width, 0.13f, 2);
      const float step = width / static_cast<float>(count);
      for (const float y : {0.22f, h - 0.28f}) p.rail(finish, y, 0.085f, 0.035f, -0.022f);
      for (int i = 0; i < count; ++i) {
        const float u = p.u0 + step * (static_cast<float>(i) + 0.5f);
        p.upright(finish, u, 0.06f, h - 0.05f, 0.075f, 0.02f);
        const glm::vec3 side = glm::vec3(p.run.d.x, 0.0f, p.run.d.y) * 0.0375f;
        const glm::vec3 deep = glm::vec3(p.run.n.x, 0.0f, p.run.n.y) * 0.01f;
        const glm::vec3 base = p.at(u, h - 0.05f);
        const glm::vec3 tip = p.at(u, h);
        const glm::vec3 out = glm::normalize(deep);
        for (const float f : {1.0f, -1.0f}) kit.triangle(finish, {base - side + deep * f, base + side + deep * f, tip + deep * f}, {out * f, out * f, out * f}, {glm::vec2(0.0f), glm::vec2(0.0f, 0.075f), glm::vec2(0.05f, 0.0375f)});
        for (const float f : {1.0f, -1.0f}) kit.face(finish, base + side * f - deep, base + side * f + deep, tip + deep, tip - deep, glm::normalize(side * f + kUp * 0.03f), {0.0f, 0.0f}, {0.0f, 0.02f}, {0.06f, 0.02f}, {0.06f, 0.0f});
      }
      break;
    }
    case FenceKind::Privacy:
    case FenceKind::LatticeTop: {
      const float top = kind == FenceKind::LatticeTop ? h - 0.38f : h - 0.03f;
      const int count = countFor(width, 0.14f, 2);
      const float step = width / static_cast<float>(count);
      for (const float y : {0.25f, top * 0.55f, top - 0.18f}) p.rail(finish, y, 0.085f, 0.038f, -0.03f);
      for (int i = 0; i < count; ++i) p.upright(finish, p.u0 + step * (static_cast<float>(i) + 0.5f), 0.04f, top + (kind == FenceKind::Privacy ? 0.012f * (kit::chance(seed + static_cast<uint32_t>(i)) - 0.5f) : 0.0f), step - 0.004f, 0.018f);
      if (kind == FenceKind::LatticeTop) {
        p.rail(finish, top + 0.02f, 0.05f, 0.06f);
        p.rail(finish, h - 0.025f, 0.05f, 0.06f);
        const float lo = top + 0.045f, hi = h - 0.05f, rise = hi - lo;
        const int bars = countFor(width, 0.1f, 4);
        for (int i = -3; i <= bars; ++i) {
          const float s = p.u0 + width * static_cast<float>(i) / static_cast<float>(bars);
          for (const bool flip : {false, true}) {
            float ua = s, ub = s + rise, ya = lo, yb = hi;
            if (ua < p.u0) { ya += p.u0 - ua; ua = p.u0; }
            if (ub > p.u1) { yb -= ub - p.u1; ub = p.u1; }
            if (ub - ua < 0.02f) continue;
            if (flip) p.bar(finish, p.u0 + p.u1 - ua, ya, p.u0 + p.u1 - ub, yb, 0.025f, 0.006f, -0.004f);
            else p.bar(finish, ua, ya, ub, yb, 0.025f, 0.006f, 0.004f);
          }
        }
      }
      break;
    }
    case FenceKind::Shadowbox: {
      const int count = countFor(width, 0.1f, 3);
      const float step = width / static_cast<float>(count);
      for (const float y : {0.25f, h - 0.25f}) p.rail(finish, y, 0.085f, 0.038f);
      for (int i = 0; i < count; ++i) p.upright(finish, p.u0 + step * (static_cast<float>(i) + 0.5f), 0.05f, h - 0.03f, 0.14f, 0.018f, i % 2 == 0 ? 0.03f : -0.03f);
      p.rail(finish, h - 0.012f, 0.024f, 0.12f);
      break;
    }
    case FenceKind::Horizontal: {
      const int count = countFor(h - 0.08f, 0.115f, 4);
      const float step = (h - 0.08f) / static_cast<float>(count);
      for (int i = 0; i < count; ++i) p.rail(finish, 0.08f + step * (static_cast<float>(i) + 0.5f), step - 0.015f, 0.022f, 0.025f);
      break;
    }
    case FenceKind::SplitRail: {
      for (int i = 0; i < 3; ++i) {
        const float y = h * (0.28f + 0.27f * static_cast<float>(i));
        const float wobble = (kit::chance(seed * 7u + static_cast<uint32_t>(i)) - 0.5f) * 0.06f;
        kit.cylinder(finish, p.at(p.u0 - 0.05f, y + wobble), p.at(p.u1 + 0.05f, y - wobble), 0.05f, 0.042f, 7);
      }
      break;
    }
    case FenceKind::Ranch:
      for (int i = 0; i < 4; ++i) p.rail(finish, h * (0.2f + 0.24f * static_cast<float>(i)), 0.14f, 0.028f, 0.04f);
      break;
    case FenceKind::Iron:
    case FenceKind::BrickPiers: {
      const int count = countFor(width, 0.12f, 3);
      const float step = width / static_cast<float>(count);
      for (const float y : {0.14f, h - 0.16f}) p.rail(finish, y, 0.035f, 0.03f);
      for (int i = 0; i < count; ++i) {
        const float u = p.u0 + step * (static_cast<float>(i) + 0.5f);
        p.upright(finish, u, 0.06f, h - 0.06f, 0.016f, 0.016f);
        kit.cylinder(finish, p.at(u, h - 0.06f), p.at(u, h), 0.016f, 0.001f, 4, false);
      }
      break;
    }
    case FenceKind::ChainLink: {
      kit.cylinder(finish, p.at(p.u0, h), p.at(p.u1, h), 0.02f, 0.02f, 8);
      const float cell = 0.09f;
      const int reach = static_cast<int>(h / cell) + 1;
      const int count = static_cast<int>(width / cell) + 1;
      for (int i = -reach; i <= count; ++i) {
        for (const bool flip : {false, true}) {
          float ua = p.u0 + cell * static_cast<float>(i), ub = ua + h - 0.05f, ya = 0.05f, yb = h;
          if (ua < p.u0) { ya += p.u0 - ua; ua = p.u0; }
          if (ub > p.u1) { yb -= ub - p.u1; ub = p.u1; }
          if (ub - ua < 0.01f) continue;
          if (flip) p.bar(finish, p.u0 + p.u1 - ua, ya, p.u0 + p.u1 - ub, yb, 0.004f, 0.004f);
          else p.bar(finish, ua, ya, ub, yb, 0.004f, 0.004f);
        }
      }
      break;
    }
    case FenceKind::Vinyl: {
      p.rail(finish, 0.12f, 0.14f, 0.045f);
      p.rail(finish, h - 0.07f, 0.14f, 0.045f);
      const int count = countFor(width, 0.15f, 2);
      const float step = width / static_cast<float>(count);
      for (int i = 0; i < count; ++i) p.upright(finish, p.u0 + step * (static_cast<float>(i) + 0.5f), 0.12f, h - 0.08f, step - 0.006f, 0.024f);
      break;
    }
    case FenceKind::Bamboo: {
      const int count = countFor(width, 0.045f, 6);
      const float step = width / static_cast<float>(count);
      for (int i = 0; i < count; ++i) {
        const auto s = seed * 31u + static_cast<uint32_t>(i);
        const float u = p.u0 + step * (static_cast<float>(i) + 0.5f);
        const float r = 0.017f + 0.006f * kit::chance(s);
        kit.cylinder(finish, p.at(u, 0.02f), p.at(u, h - 0.05f * kit::chance(s + 1u)), r, r * 0.92f, 7);
      }
      for (const float y : {h * 0.2f, h * 0.8f}) {
        p.rail(second, y, 0.05f, 0.02f, 0.03f);
        p.rail(second, y, 0.05f, 0.02f, -0.03f);
      }
      break;
    }
    case FenceKind::Cable:
      p.rail(finish, h - 0.02f, 0.04f, 0.06f);
      for (float y = 0.1f; y < h - 0.08f; y += 0.095f) kit.cylinder(finish, p.at(p.u0, y), p.at(p.u1, y), 0.0035f, 0.0035f, 5, false);
      break;
    case FenceKind::StoneWall: {
      const float thick = 0.32f;
      kit.beam(finish, p.at(p.u0, h * 0.5f - 0.15f), p.at(p.u1, h * 0.5f - 0.15f), thick, h + 0.2f);
      kit.beam(second, p.at(p.u0 - 0.02f, h - 0.02f), p.at(p.u1 + 0.02f, h - 0.02f), thick + 0.08f, 0.07f);
      break;
    }
    case FenceKind::Gabion: {
      kit.beam(finish, p.at(p.u0 + 0.01f, h * 0.5f - 0.05f), p.at(p.u1 - 0.01f, h * 0.5f - 0.05f), 0.4f, h + 0.06f);
      for (const float w : {-0.205f, 0.205f}) {
        for (float u = p.u0; u <= p.u1 + 0.01f; u += 0.1f) p.upright(second, std::min(u, p.u1), 0.0f, h, 0.005f, 0.005f, w);
        for (float y = 0.05f; y <= h + 0.01f; y += 0.1f) p.rail(second, std::min(y, h), 0.005f, 0.005f, w);
      }
      break;
    }
    case FenceKind::Hedge: break;
  }
}

float postSpacing(FenceKind kind) {
  switch (kind) {
    case FenceKind::SplitRail:
    case FenceKind::Ranch: return 2.7f;
    case FenceKind::BrickPiers: return 2.6f;
    case FenceKind::ChainLink: return 2.8f;
    case FenceKind::Gabion: return 1.0f;
    case FenceKind::StoneWall: return 1.5f;
    default: return 2.1f;
  }
}

void post(Kit& kit, const Run& run, FenceKind kind, float u, float h, uint32_t finish, uint32_t cap) {
  const float g = run.ground(u);
  const glm::vec3 foot = run.at(u, g);
  const glm::vec3 x(run.d.x, 0.0f, run.d.y);
  const glm::vec3 z(run.n.x, 0.0f, run.n.y);
  const auto block = [&](uint32_t f, float half, float y0, float y1) { kit.solid(f, foot + kUp * ((y0 + y1) * 0.5f), x * half, kUp * ((y1 - y0) * 0.5f), z * half); };
  switch (kind) {
    case FenceKind::StoneWall:
    case FenceKind::Gabion: return;
    case FenceKind::ChainLink:
      kit.cylinder(finish, foot - kUp * 0.2f, foot + kUp * (h + 0.05f), 0.028f, 0.028f, 10);
      return;
    case FenceKind::SplitRail:
      kit.cylinder(finish, foot - kUp * 0.2f, foot + kUp * (h + 0.05f), 0.085f, 0.075f, 9);
      return;
    case FenceKind::Iron:
    case FenceKind::Cable:
      block(finish, 0.028f, -0.2f, h + 0.05f);
      kit.ball(finish, foot + kUp * (h + 0.075f), glm::vec3(0.034f), 10);
      return;
    case FenceKind::BrickPiers:
      block(finish, 0.21f, -0.25f, h + 0.12f);
      block(cap, 0.25f, h + 0.12f, h + 0.19f);
      return;
    case FenceKind::Ranch:
      block(finish, 0.06f, -0.2f, h + 0.05f);
      return;
    default: {
      const float half = kind == FenceKind::Vinyl ? 0.064f : 0.05f;
      block(finish, half, -0.2f, h + 0.05f);
      block(finish, half + 0.014f, h + 0.05f, h + 0.075f);
      const glm::vec3 top = foot + kUp * (h + 0.12f);
      const std::array<glm::vec3, 4> c{x + z, x - z, -x - z, -x + z};
      for (size_t i = 0; i < 4; ++i) {
        const glm::vec3 a = foot + kUp * (h + 0.075f) + c[i] * half;
        const glm::vec3 b = foot + kUp * (h + 0.075f) + c[(i + 1) % 4] * half;
        const glm::vec3 normal = glm::normalize(c[i] + c[(i + 1) % 4] + kUp * 2.0f);
        kit.triangle(finish, {a, b, top}, {normal, normal, normal}, {glm::vec2(0.0f), glm::vec2(0.1f, 0.0f), glm::vec2(0.05f, 0.05f)});
      }
    }
  }
}

/** A clipped hedge: rounded boxes of leaves over a dark core, stepping with the ground. */
void hedge(Kit& kit, const Run& run, float from, float to, float h, uint32_t leaf, uint32_t bark, uint32_t seed) {
  const float half = std::clamp(h * 0.28f, 0.2f, 0.45f);
  const float yaw = glm::degrees(std::atan2(-run.d.y, run.d.x));
  const int count = countFor(to - from, 0.8f, 1);
  const float step = (to - from) / static_cast<float>(count);
  for (int i = 0; i < count; ++i) {
    const float u = from + step * static_cast<float>(i);
    const glm::vec3 foot = run.at(u, std::min(run.ground(u), run.ground(u + step)));
    Kit bush(foot, yaw);
    const float bump = 0.03f * (kit::chance(seed + static_cast<uint32_t>(i)) - 0.5f);
    // The core shows as shadow between the leaves.
    static const uint32_t shade = doc::defaultFinish("leaf-dark");
    bush.box(shade, {0.0f, 0.16f, -half * 0.8f}, {step, h - 0.07f, half * 0.8f});
    for (const float at : {0.25f, 0.75f}) bush.cylinder(bark, {step * at, -0.1f, 0.0f}, {step * at, 0.2f, 0.0f}, 0.03f, 0.025f, 6, false);
    bush.leaves(leaf, {-0.02f, 0.05f, -half}, {step + 0.02f, h + bump, half}, 520.0f, 0.075f, seed + static_cast<uint32_t>(i) * 13u);
    kit.add(bush);
  }
}

}

Geometry build(const Object& fence, const doc::Lot& lot, bool simple) {
  Geometry out;
  const float length = fence.length();
  if (length < 1e-3f) return out;
  const glm::vec2 d = (fence.b - fence.a) / length;
  const Run run{fence, lot, d, {-d.y, d.x}, length};
  const auto kind = static_cast<FenceKind>(fence.style);
  const float h = fence.size.y;
  std::vector<std::pair<float, float>> spans;
  const bool gate = fence.flags & doc::kFenceGate;
  const float g0 = fence.position.x - fence.size.x * 0.5f;
  const float g1 = fence.position.x + fence.size.x * 0.5f;
  if (gate) spans = {{0.0f, g0}, {g1, length}};
  else spans = {{0.0f, length}};
  for (const auto& [from, to] : spans) {
    if (to - from < 0.02f) continue;
    if (simple) {
      const Panel p{out.kit, run, from, to, run.ground(from), run.ground(to)};
      p.rail(fence.finish, h * 0.5f, h, 0.06f);
      continue;
    }
    if (kind == FenceKind::Hedge) {
      hedge(out.kit, run, from, to, h, fence.finish, fence.finish2, fence.id * 101u);
      continue;
    }
    const int bays = std::max(1, static_cast<int>(std::ceil((to - from) / postSpacing(kind) - 0.05f)));
    const float step = (to - from) / static_cast<float>(bays);
    for (int i = 0; i <= bays; ++i) post(out.kit, run, kind, from + step * static_cast<float>(i), h, fence.finish2, fence.finish2);
    for (int i = 0; i < bays; ++i) {
      const float u0 = from + step * static_cast<float>(i);
      const float u1 = u0 + step;
      fill(Panel{out.kit, run, u0, u1, run.ground(u0), run.ground(u1)}, kind, h, fence.finish, fence.finish2, fence.id * 53u + static_cast<uint32_t>(i));
    }
  }
  if (!gate || simple) return out;
  // The gate is the fence's own infill on a frame, in one leaf or (past 1.6 m) two that meet in the middle.
  const bool pair = fence.size.x > 1.6f;
  const float ground = (run.ground(g0) + run.ground(g1)) * 0.5f;
  const FenceKind leafKind = kind == FenceKind::StoneWall || kind == FenceKind::BrickPiers || kind == FenceKind::Hedge || kind == FenceKind::Gabion ? FenceKind::Iron : kind;
  static const uint32_t black = doc::defaultFinish("metal-black");
  const uint32_t finish = leafKind == kind ? fence.finish : black;
  const float tall = std::max(h, 0.9f);
  for (int side = 0; side < (pair ? 2 : 1); ++side) {
    const float hinge = side == 0 ? g0 + 0.07f : g1 - 0.07f;
    const float free = pair ? fence.position.x + (side == 0 ? -0.012f : 0.012f) : g1 - 0.07f;
    Gate leaf;
    const float lo = std::min(hinge, free);
    const float hi = std::max(hinge, free);
    const Panel p{leaf.kit, run, lo, hi, ground + 0.04f, ground + 0.04f};
    fill(p, leafKind, tall - 0.04f, finish, finish, fence.id * 59u + static_cast<uint32_t>(side));
    for (const float u : {lo + 0.025f, hi - 0.025f}) p.upright(finish, u, 0.04f, tall - 0.06f, 0.05f, 0.04f, leafKind == FenceKind::Iron ? 0.0f : -0.03f);
    if (leafKind != FenceKind::Iron) p.bar(finish, hinge, 0.2f, free, tall - 0.3f, 0.08f, 0.03f, -0.045f);
    p.upright(black, free + (free > hinge ? -0.07f : 0.07f), tall * 0.62f, tall * 0.62f + 0.1f, 0.03f, 0.1f);
    leaf.leaf.owner = fence.id;
    leaf.leaf.motion = arch::LeafMotion::Hinge;
    leaf.leaf.pivot = run.at(hinge, ground);
    leaf.leaf.along = glm::vec3(d.x, 0.0f, d.y) * (free > hinge ? 1.0f : -1.0f);
    leaf.leaf.normal = glm::vec3(run.n.x, 0.0f, run.n.y);
    leaf.leaf.width = hi - lo;
    leaf.leaf.angle = glm::radians(88.0f);
    out.gates.push_back(std::move(leaf));
  }
  return out;
}

}
