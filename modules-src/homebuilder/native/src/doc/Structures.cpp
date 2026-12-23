#include "doc/Structures.h"

#include <algorithm>
#include <array>
#include <cmath>

#include <glm/gtc/constants.hpp>

#include "doc/Deck.h"
#include "doc/Placed.h"

namespace hb::structures {

namespace {

using doc::Object;
using doc::StructureStyle;
using kit::Kit;

constexpr float kPi = glm::pi<float>();
constexpr uint32_t kGlow = deck::kLampFinish;

int countFor(float length, float each, int least) { return std::max(least, static_cast<int>(std::lround(length / each))); }

struct Colours {
  uint32_t glass = doc::defaultFinish("glass-clear");
  uint32_t black = doc::defaultFinish("metal-black");
  uint32_t steel = doc::defaultFinish("metal-steel");
  uint32_t white = doc::defaultFinish("trim-white");
  uint32_t bark = doc::defaultFinish("bark");
  uint32_t leaf = doc::defaultFinish("leaf-dark");
};
const Colours& colours() {
  static const Colours all;
  return all;
}

/** One structure being built: its kit, record and half sizes. */
struct Maker {
  Kit& k;
  const Object& o;
  uint32_t f1, f2, f3;
  float w, h, d, x, z;
  uint32_t seed;

  bool lit() const { return o.flags & doc::kStructureLights; }
  bool vines() const { return o.flags & doc::kStructureVines; }

  void post(uint32_t f, glm::vec2 p, float y0, float y1, float half) const { k.box(f, {p.x - half, y0, p.y - half}, {p.x + half, y1, p.y + half}); }
  /** A string of small bulbs that sags between two points. */
  void bulbs(glm::vec3 a, glm::vec3 b, float sag) const {
    std::vector<glm::vec3> line;
    const int steps = std::clamp(static_cast<int>(glm::distance(a, b) / 0.22f), 4, 40);
    for (int i = 0; i <= steps; ++i) {
      const float t = static_cast<float>(i) / static_cast<float>(steps);
      line.push_back(glm::mix(a, b, t) - glm::vec3(0.0f, sag * 4.0f * t * (1.0f - t), 0.0f));
    }
    k.rod(colours().black, line, 0.004f, 4);
    for (int i = 1; i < steps; i += 2) {
      k.cylinder(colours().black, line[static_cast<size_t>(i)], line[static_cast<size_t>(i)] - glm::vec3(0.0f, 0.03f, 0.0f), 0.009f, 0.009f, 6);
      k.ball(kGlow, line[static_cast<size_t>(i)] - glm::vec3(0.0f, 0.052f, 0.0f), glm::vec3(0.02f, 0.026f, 0.02f), 8);
    }
  }
  /** A climbing plant: a wandering stem inside a rounded mass of leaves. */
  void climber(glm::vec3 lo, glm::vec3 hi, uint32_t salt, float density = 260.0f) const {
    k.leaves(f3, lo, hi, density, 0.075f, seed + salt);
    const glm::vec3 m = (lo + hi) * 0.5f;
    std::vector<glm::vec3> stem{{m.x, lo.y, m.z}};
    const int steps = std::max(2, static_cast<int>((hi.y - lo.y) / 0.25f));
    for (int i = 1; i <= steps; ++i) {
      const auto s = seed + salt * 31u + static_cast<uint32_t>(i);
      stem.push_back({glm::mix(lo.x, hi.x, 0.25f + 0.5f * kit::chance(s)), glm::mix(lo.y, hi.y, static_cast<float>(i) / static_cast<float>(steps)), glm::mix(lo.z, hi.z, 0.25f + 0.5f * kit::chance(s + 1u))});
    }
    k.rod(colours().bark, stem, 0.012f, 5);
  }
  /** A gable roof whose ridge runs along x: eaves at y0, ridge at y1, past the walls by `over`. */
  void gable(uint32_t roofing, uint32_t trim, float half, float deep, float y0, float y1, float over) const {
    const float slope = (y1 - y0) / deep;
    const float ez = deep + over;
    const float ey = y0 - slope * over;
    const float ex = half + over;
    const glm::vec3 lift(0.0f, 0.05f, 0.0f);
    for (const float s : {-1.0f, 1.0f}) {
      const glm::vec3 a(-ex, ey, s * ez), b(ex, ey, s * ez), c(ex, y1, 0.0f), e(-ex, y1, 0.0f);
      const glm::vec3 n = glm::normalize(glm::vec3(0.0f, deep, s * (y1 - y0)));
      const float run = glm::distance(a, e);
      k.face(roofing, a + lift, b + lift, c + lift, e + lift, n, {-ex, 0.0f}, {ex, 0.0f}, {ex, run}, {-ex, run});
      k.face(trim, a, b, c, e, -n, {-ex, 0.0f}, {ex, 0.0f}, {ex, run}, {-ex, run});
      k.face(trim, a - lift, b - lift, b + lift, a + lift, {0.0f, 0.0f, s}, {-ex, 0.0f}, {ex, 0.0f}, {ex, 0.1f}, {-ex, 0.1f});
      for (const float u : {-ex, ex}) k.beam(trim, {u, ey + 0.0f, s * ez}, {u, y1 + 0.0f, 0.0f}, 0.03f, 0.12f);
    }
    k.beam(roofing, {-ex, y1 + 0.055f, 0.0f}, {ex, y1 + 0.055f, 0.0f}, 0.2f, 0.025f);
  }
  /** The triangle of wall under a gable. */
  void gableEnd(uint32_t f, float u, float side, float deep, float y0, float y1) const {
    k.triangle(f, {glm::vec3(u, y0, -deep), glm::vec3(u, y0, deep), glm::vec3(u, y1, 0.0f)}, {glm::vec3(side, 0, 0), glm::vec3(side, 0, 0), glm::vec3(side, 0, 0)}, {glm::vec2(-deep, y0), glm::vec2(deep, y0), glm::vec2(0.0f, y1)});
  }
  /** Logs and flames. */
  void fire(glm::vec3 at, float r) const {
    for (int i = 0; i < 5; ++i) {
      const float a = kPi * static_cast<float>(i) / 5.0f + 0.3f;
      const glm::vec3 e(std::cos(a) * r, 0.0f, std::sin(a) * r);
      k.cylinder(colours().bark, at - e + glm::vec3(0.0f, 0.04f, 0.0f), at + e * 0.6f + glm::vec3(0.0f, 0.13f, 0.0f), r * 0.16f, r * 0.13f, 8);
    }
    if (!lit()) return;
    for (int i = 0; i < 9; ++i) {
      const auto s = seed + 40u + static_cast<uint32_t>(i) * 3u;
      const float a = kPi * 2.0f * static_cast<float>(i) / 9.0f;
      const float reach = r * 0.5f * kit::chance(s);
      const float tall = r * (0.7f + 0.8f * kit::chance(s + 1u));
      k.lathe(kGlow, at + glm::vec3(std::cos(a) * reach, 0.07f, std::sin(a) * reach), {{0.004f, 0.0f}, {r * 0.13f, tall * 0.25f}, {r * 0.07f, tall * 0.65f}, {0.001f, tall}}, 7);
    }
    k.light(at + glm::vec3(0.0f, r + 0.35f, 0.0f), 7.0f, 9.0f, {1.0f, 0.48f, 0.18f});
  }

  void pergola() const;
  void arbor() const;
  void gazebo() const;
  void pavilion() const;
  void trellis(float x0, float x1, float y0, float y1, float zAt, float bar) const;
  void planter() const;
  void firePit() const;
  void fireplace() const;
  void kitchen() const;
  void pond() const;
  void fountain() const;
  void swings() const;
  void hotTub() const;
  void shed() const;
  void greenhouse() const;
  void woodpile() const;
  void mailbox() const;
  void lampPost() const;
  void pathLight() const;
  void footbridge() const;
  void hammock() const;
  void hoop() const;
  void clothesline() const;
};

void Maker::pergola() const {
  const float px = x - 0.16f, pz = z - 0.16f;
  const int bays = countFor(2.0f * px, 3.4f, 1);
  for (int i = 0; i <= bays; ++i) {
    const float u = -px + 2.0f * px * static_cast<float>(i) / static_cast<float>(bays);
    for (const float s : {-1.0f, 1.0f}) {
      post(f1, {u, s * pz}, -0.2f, h - 0.32f, 0.07f);
      post(f1, {u, s * pz}, 0.0f, 0.12f, 0.09f);
      k.beam(f1, {u, h - 0.8f, s * pz}, {u, h - 0.36f, s * (pz - 0.42f)}, 0.07f, 0.07f);
      if (u > -px + 0.1f) k.beam(f1, {u, h - 0.8f, s * pz}, {u - 0.42f, h - 0.36f, s * pz}, 0.07f, 0.07f);
      if (u < px - 0.1f) k.beam(f1, {u, h - 0.8f, s * pz}, {u + 0.42f, h - 0.36f, s * pz}, 0.07f, 0.07f);
    }
  }
  for (const float s : {-1.0f, 1.0f}) {
    for (const float off : {-0.09f, 0.09f}) k.beam(f1, {-x, h - 0.24f, s * pz + off}, {x, h - 0.24f, s * pz + off}, 0.04f, 0.19f);
  }
  const int rafters = countFor(w, 0.42f, 4);
  for (int i = 0; i <= rafters; ++i) {
    const float u = -x + 0.05f + (w - 0.1f) * static_cast<float>(i) / static_cast<float>(rafters);
    k.beam(f2, {u, h - 0.11f, -z}, {u, h - 0.11f, z}, 0.04f, 0.14f);
  }
  const int laths = countFor(d, 0.3f, 4);
  for (int i = 0; i <= laths; ++i) {
    const float v = -z + 0.1f + (d - 0.2f) * static_cast<float>(i) / static_cast<float>(laths);
    k.beam(f2, {-x, h - 0.02f, v}, {x, h - 0.02f, v}, 0.04f, 0.04f);
  }
  if (vines()) {
    climber({-px - 0.13f, 0.0f, -pz - 0.13f}, {-px + 0.13f, h - 0.2f, -pz + 0.13f}, 1u);
    climber({px - 0.13f, 0.0f, -pz - 0.13f}, {px + 0.13f, h - 0.2f, -pz + 0.13f}, 2u);
    k.leaves(f3, {-x, h - 0.08f, -z}, {x, h + 0.08f, -z + d * 0.45f}, 130.0f, 0.085f, seed + 3u);
  }
  if (lit()) {
    const int lines = countFor(d, 1.1f, 2);
    for (int i = 0; i <= lines; ++i) {
      const float v = -pz + 2.0f * pz * static_cast<float>(i) / static_cast<float>(lines);
      bulbs({-px, h - 0.36f, v}, {px, h - 0.36f, v}, 0.16f);
    }
    k.light({0.0f, h - 0.6f, 0.0f}, 5.0f, 7.0f);
  }
}

void Maker::arbor() const {
  const float px = x - 0.06f, pz = z - 0.05f;
  for (const float s : {-1.0f, 1.0f}) {
    for (const float t : {-1.0f, 1.0f}) post(f1, {s * px, t * pz}, -0.15f, h - 0.3f, 0.04f);
    const int rungs = countFor(h - 0.6f, 0.24f, 4);
    for (int i = 0; i <= rungs; ++i) k.beam(f1, {s * px, 0.2f + (h - 0.7f) * static_cast<float>(i) / static_cast<float>(rungs), -pz}, {s * px, 0.2f + (h - 0.7f) * static_cast<float>(i) / static_cast<float>(rungs), pz}, 0.02f, 0.035f);
  }
  const auto arc = [&](float t, float inset) { return glm::vec2(-std::cos(kPi * t) * (px - inset), h - 0.32f + std::sin(kPi * t) * (0.3f - inset)); };
  constexpr int kSteps = 14;
  for (const float t : {-1.0f, 1.0f}) {
    for (int i = 0; i < kSteps; ++i) {
      const glm::vec2 a = arc(static_cast<float>(i) / kSteps, 0.0f), b = arc(static_cast<float>(i + 1) / kSteps, 0.0f);
      k.beam(f1, {a.x, a.y, t * pz}, {b.x, b.y, t * pz}, 0.05f, 0.08f);
    }
  }
  for (int i = 1; i < kSteps; ++i) {
    const glm::vec2 a = arc(static_cast<float>(i) / kSteps, -0.04f);
    k.beam(f2, {a.x, a.y, -z}, {a.x, a.y, z}, 0.035f, 0.025f);
  }
  if (vines()) {
    for (const float s : {-1.0f, 1.0f}) climber({s * px - 0.1f, 0.0f, -z}, {s * px + 0.1f, h - 0.2f, z}, s > 0.0f ? 1u : 2u, 200.0f);
    k.leaves(f3, {-px * 0.8f, h - 0.12f, -z}, {px * 0.8f, h + 0.05f, z}, 230.0f, 0.075f, seed + 5u);
  }
  if (lit()) {
    bulbs({-px, h - 0.4f, pz}, {px, h - 0.4f, pz}, -0.24f);
    k.light({0.0f, h - 0.4f, 0.0f}, 2.5f, 5.0f);
  }
}

void Maker::gazebo() const {
  constexpr int kSides = 8;
  const auto corner = [&](int i, float scale) {
    const float a = kPi * 2.0f * (static_cast<float>(i) + 0.5f) / kSides;
    return glm::vec2(std::cos(a) * x, std::sin(a) * z) * scale;
  };
  const float floor = 0.18f;
  const float eave = h * 0.66f;
  std::vector<glm::vec2> base;
  for (int i = 0; i < kSides; ++i) base.push_back(corner(i, 0.97f));
  k.prism(f1, base, -0.1f, floor - 0.03f);
  std::vector<glm::vec2> deckEdge;
  for (int i = 0; i < kSides; ++i) deckEdge.push_back(corner(i, 1.0f));
  k.prism(f3, deckEdge, floor - 0.03f, floor);
  k.box(f3, {-0.55f, 0.0f, z * 0.9f}, {0.55f, floor * 0.5f, z * 0.9f + 0.32f});
  for (int i = 0; i < kSides; ++i) {
    const glm::vec2 a = corner(i, 0.92f), b = corner(i + 1, 0.92f);
    post(f1, a, floor, eave, 0.05f);
    k.beam(f1, {a.x, eave - 0.06f, a.y}, {b.x, eave - 0.06f, b.y}, 0.05f, 0.14f);
    k.beam(f1, {a.x, eave - 0.3f, a.y}, {b.x, eave - 0.3f, b.y}, 0.035f, 0.035f);
    const glm::vec2 e = b - a;
    const float length = glm::length(e);
    const int spindles = countFor(length, 0.11f, 4);
    for (int j = 1; j < spindles; ++j) {
      const glm::vec2 p = a + e * (static_cast<float>(j) / static_cast<float>(spindles));
      post(f1, p, eave - 0.29f, eave - 0.12f, 0.009f);
    }
    // The way in is the side facing +z.
    if (i == 1) continue;
    k.beam(f1, {a.x, floor + 0.9f, a.y}, {b.x, floor + 0.9f, b.y}, 0.07f, 0.04f);
    k.beam(f1, {a.x, floor + 0.12f, a.y}, {b.x, floor + 0.12f, b.y}, 0.04f, 0.04f);
    for (int j = 1; j < spindles; ++j) {
      const glm::vec2 p = a + e * (static_cast<float>(j) / static_cast<float>(spindles));
      post(f1, p, floor + 0.13f, floor + 0.89f, 0.014f);
    }
  }
  const float drip = eave - 0.12f;
  const glm::vec3 peak(0.0f, h - 0.25f, 0.0f);
  for (int i = 0; i < kSides; ++i) {
    const glm::vec2 a = corner(i, 1.12f), b = corner(i + 1, 1.12f);
    const glm::vec3 p(a.x, drip, a.y), q(b.x, drip, b.y);
    glm::vec3 n = glm::normalize(glm::cross(q - p, peak - p));
    if (n.y < 0.0f) n = -n;
    const float half = glm::distance(p, q) * 0.5f;
    const float run = glm::distance((p + q) * 0.5f, peak);
    const std::array<glm::vec2, 3> uv{glm::vec2(-half, 0.0f), glm::vec2(half, 0.0f), glm::vec2(0.0f, run)};
    k.triangle(f2, {p + n * 0.04f, q + n * 0.04f, peak + n * 0.04f}, {n, n, n}, uv);
    k.triangle(f1, {p, q, peak}, {-n, -n, -n}, uv);
    k.beam(f1, p + glm::vec3(0.0f, 0.0f, 0.0f), q, 0.03f, 0.13f);
    k.beam(f2, p + n * 0.05f, peak + n * 0.05f, 0.09f, 0.03f);
  }
  k.lathe(f1, peak, {{0.1f, 0.0f}, {0.07f, 0.08f}, {0.025f, 0.12f}, {0.045f, 0.17f}, {0.02f, 0.21f}, {0.001f, 0.3f}}, 14);
  if (lit()) {
    for (int i = 0; i < kSides; ++i) {
      const glm::vec2 a = corner(i, 0.9f), b = corner(i + 1, 0.9f);
      bulbs({a.x, eave - 0.32f, a.y}, {b.x, eave - 0.32f, b.y}, 0.1f);
    }
    k.light({0.0f, eave - 0.25f, 0.0f}, 5.0f, 7.0f);
  }
  if (vines()) {
    for (const int i : {4, 6}) {
      const glm::vec2 a = corner(i, 0.92f);
      climber({a.x - 0.12f, floor, a.y - 0.12f}, {a.x + 0.12f, eave, a.y + 0.12f}, static_cast<uint32_t>(i));
    }
  }
}

void Maker::pavilion() const {
  const float px = x - 0.3f, pz = z - 0.3f;
  const float eave = h - std::min(z * 0.62f, h * 0.36f);
  k.box(f3, {-x, -0.15f, -z}, {x, 0.04f, z});
  const int bays = countFor(2.0f * px, 3.4f, 1);
  for (int i = 0; i <= bays; ++i) {
    const float u = -px + 2.0f * px * static_cast<float>(i) / static_cast<float>(bays);
    for (const float s : {-1.0f, 1.0f}) {
      post(f1, {u, s * pz}, 0.04f, eave - 0.2f, 0.09f);
      post(f1, {u, s * pz}, 0.04f, 0.2f, 0.12f);
      if (u > -px + 0.1f) k.beam(f1, {u, eave - 0.8f, s * pz}, {u - 0.5f, eave - 0.25f, s * pz}, 0.09f, 0.09f);
      if (u < px - 0.1f) k.beam(f1, {u, eave - 0.8f, s * pz}, {u + 0.5f, eave - 0.25f, s * pz}, 0.09f, 0.09f);
    }
    k.beam(f1, {u, eave - 0.1f, -pz}, {u, eave - 0.1f, pz}, 0.1f, 0.2f);
    const float ridge = h - 0.14f;
    k.beam(f1, {u, eave - 0.05f, 0.0f}, {u, ridge - 0.1f, 0.0f}, 0.09f, 0.09f);
    for (const float s : {-1.0f, 1.0f}) k.beam(f1, {u, eave, s * pz}, {u, ridge - 0.06f, 0.0f}, 0.08f, 0.14f);
  }
  for (const float s : {-1.0f, 1.0f}) k.beam(f1, {-x, eave - 0.1f, s * pz}, {x, eave - 0.1f, s * pz}, 0.12f, 0.2f);
  gable(f2, f1, x - 0.05f, pz, eave + 0.06f, h, 0.3f);
  if (lit()) {
    k.rod(colours().black, {{0.0f, h - 0.15f, 0.0f}, {0.0f, eave - 0.35f, 0.0f}}, 0.008f, 6);
    k.lathe(colours().black, {0.0f, eave - 0.55f, 0.0f}, {{0.2f, 0.0f}, {0.19f, 0.03f}, {0.05f, 0.16f}, {0.02f, 0.22f}}, 20);
    k.ball(kGlow, {0.0f, eave - 0.52f, 0.0f}, glm::vec3(0.05f), 12);
    k.light({0.0f, eave - 0.65f, 0.0f}, 9.0f, 9.0f);
  }
  if (vines()) climber({-px - 0.15f, 0.04f, -pz - 0.15f}, {-px + 0.15f, eave, -pz + 0.15f}, 3u);
}

void Maker::trellis(float x0, float x1, float y0, float y1, float zAt, float bar) const {
  const int cols = countFor(x1 - x0, 0.16f, 2);
  const int rows = countFor(y1 - y0, 0.2f, 3);
  for (int i = 0; i <= cols; ++i) {
    const float u = glm::mix(x0 + bar * 0.5f, x1 - bar * 0.5f, static_cast<float>(i) / static_cast<float>(cols));
    k.beam(f1, {u, y0, zAt}, {u, y1, zAt}, bar, bar * 0.6f, {0.0f, 0.0f, 1.0f});
  }
  for (int i = 0; i <= rows; ++i) {
    const float y = glm::mix(y0 + 0.08f, y1 - 0.05f, static_cast<float>(i) / static_cast<float>(rows));
    k.beam(f2, {x0, y, zAt + bar * 0.6f}, {x1, y, zAt + bar * 0.6f}, bar * 0.6f, bar);
  }
}

void Maker::planter() const {
  const float t = 0.035f;
  const int boards = countFor(h, 0.15f, 1);
  const float each = h / static_cast<float>(boards);
  for (int i = 0; i < boards; ++i) {
    const float y0 = each * static_cast<float>(i), y1 = y0 + each - 0.004f;
    k.box(f1, {-x, y0, z - t}, {x, y1, z});
    k.box(f1, {-x, y0, -z}, {x, y1, -z + t});
    k.box(f1, {-x, y0, -z + t}, {-x + t, y1, z - t});
    k.box(f1, {x - t, y0, -z + t}, {x, y1, z - t});
  }
  for (const float a : {-1.0f, 1.0f}) {
    for (const float b : {-1.0f, 1.0f}) post(f1, {a * (x - t - 0.03f), b * (z - t - 0.03f)}, 0.0f, h, 0.03f);
  }
  const float cap = 0.05f;
  for (const float s : {-1.0f, 1.0f}) {
    k.box(f1, {-x - 0.015f, h, std::min(s * (z + 0.015f), s * (z - cap))}, {x + 0.015f, h + 0.025f, std::max(s * (z + 0.015f), s * (z - cap))});
    k.box(f1, {std::min(s * (x + 0.015f), s * (x - cap)), h, -z + cap}, {std::max(s * (x + 0.015f), s * (x - cap)), h + 0.025f, z - cap});
  }
  k.box(f2, {-x + t, h - 0.12f, -z + t}, {x - t, h - 0.05f, z - t});
  if (vines()) {
    // Rows of leafy vegetables.
    const int cols = countFor(w - 0.2f, 0.34f, 1), rows = countFor(d - 0.2f, 0.34f, 1);
    for (int i = 0; i < cols; ++i) {
      for (int j = 0; j < rows; ++j) {
        const auto s = seed + static_cast<uint32_t>(i * 31 + j);
        const glm::vec3 at(-x + 0.1f + (w - 0.2f) * (static_cast<float>(i) + 0.5f) / static_cast<float>(cols), h - 0.05f, -z + 0.1f + (d - 0.2f) * (static_cast<float>(j) + 0.5f) / static_cast<float>(rows));
        const float r = 0.09f + 0.05f * kit::chance(s), tall = 0.12f + 0.2f * kit::chance(s + 9u);
        k.leaves(f3, at - glm::vec3(r, 0.0f, r), at + glm::vec3(r, tall, r), 420.0f, 0.085f, s);
      }
    }
  }
}

void Maker::firePit() const {
  const float r = 0.5f * std::min(w, d);
  const std::vector<glm::vec2> outline = kit::ellipse({0.0f, 0.0f}, {x, z}, 36);
  k.lathe(f1, {0.0f, 0.0f, 0.0f}, {{r, -0.1f}, {r, h - 0.05f}}, 36);
  k.lathe(f2, {0.0f, 0.0f, 0.0f}, {{r * 0.66f, h - 0.05f}, {r + 0.03f, h - 0.05f}, {r + 0.03f, h}, {r * 0.68f, h}, {r * 0.68f, h * 0.35f}}, 36);
  k.prism(f3, kit::ellipse({0.0f, 0.0f}, glm::vec2(r * 0.7f), 28), h * 0.35f, h * 0.36f);
  fire({0.0f, h * 0.36f, 0.0f}, r * 0.5f);
}

void Maker::fireplace() const {
  const float body = h * 0.52f, open = std::min(w * 0.52f, 1.1f) * 0.5f, sill = 0.38f, lintel = std::min(body - 0.18f, sill + 0.75f);
  k.box(f1, {-x, -0.1f, -z}, {x, sill, z * 0.25f});
  k.box(f2, {-x - 0.03f, sill - 0.06f, z * 0.25f}, {x + 0.03f, sill, z});
  k.box(f1, {-x, -0.1f, z * 0.25f}, {x, sill - 0.06f, z - 0.03f});
  k.box(f1, {-x, sill, -z}, {-open, body, z * 0.25f});
  k.box(f1, {open, sill, -z}, {x, body, z * 0.25f});
  k.box(f1, {-open, lintel, -z}, {open, body, z * 0.25f});
  k.box(f3, {-open, sill, -z}, {open, lintel, -z + 0.12f});
  k.box(f3, {-open - 0.001f, sill, -z + 0.1f}, {-open + 0.05f, lintel, z * 0.25f - 0.02f});
  k.box(f3, {open - 0.05f, sill, -z + 0.1f}, {open + 0.001f, lintel, z * 0.25f - 0.02f});
  k.box(f2, {-x - 0.05f, body, -z - 0.02f}, {x + 0.05f, body + 0.07f, z * 0.25f + 0.1f});
  const float neck = x * 0.46f, deep = z * 0.55f;
  const float shoulder = body + (h - body) * 0.4f;
  const glm::vec3 lo(-x * 0.92f, body + 0.07f, -z), hi(x * 0.92f, body + 0.07f, z * 0.2f);
  const std::array<glm::vec3, 4> a{glm::vec3(lo.x, lo.y, lo.z), glm::vec3(hi.x, lo.y, lo.z), glm::vec3(hi.x, lo.y, hi.z), glm::vec3(lo.x, lo.y, hi.z)};
  const std::array<glm::vec3, 4> b{glm::vec3(-neck, shoulder, -z), glm::vec3(neck, shoulder, -z), glm::vec3(neck, shoulder, -z + deep), glm::vec3(-neck, shoulder, -z + deep)};
  const std::array<glm::vec3, 4> n{glm::vec3(0, 0, -1), glm::normalize(glm::vec3(1, 0.6f, 0)), glm::normalize(glm::vec3(0, 0.6f, 1)), glm::normalize(glm::vec3(-1, 0.6f, 0))};
  for (size_t i = 0; i < 4; ++i) {
    const size_t j = (i + 1) % 4;
    const bool sideways = i % 2 == 1;
    const auto uv = [&](glm::vec3 p) { return glm::vec2(sideways ? p.z : p.x, p.y); };
    k.face(f1, a[i], a[j], b[j], b[i], n[i], uv(a[i]), uv(a[j]), uv(b[j]), uv(b[i]));
  }
  k.box(f1, {-neck, shoulder, -z}, {neck, h - 0.08f, -z + deep});
  k.box(f2, {-neck - 0.05f, h - 0.08f, -z - 0.03f}, {neck + 0.05f, h, -z + deep + 0.05f});
  fire({0.0f, sill, -z * 0.35f}, std::min(open * 0.5f, 0.24f));
}

void Maker::kitchen() const {
  const float top = h - 0.045f;
  k.box(f1, {-x + 0.03f, -0.1f, -z + 0.02f}, {x - 0.03f, top, z - 0.04f});
  const float grill = std::min(0.42f, w * 0.18f), gx = -x + w * 0.32f, sx = x - w * 0.18f;
  k.box(f2, {-x, top, -z}, {gx - grill, h, z});
  k.box(f2, {gx + grill, top, -z}, {x, h, z});
  k.box(f2, {gx - grill, top, -z}, {gx + grill, h, -z + 0.09f});
  k.box(f3, {gx - grill, top - 0.22f, -z + 0.09f}, {gx + grill, h + 0.03f, z + 0.015f});
  // The hood: a quarter-round lid with a bar handle.
  const float r = std::min(0.3f, d * 0.4f);
  constexpr int kArc = 9;
  const auto lid = [&](float u, int i) {
    const float a = kPi * 0.94f * static_cast<float>(i) / kArc;
    return glm::vec3(u, h + 0.03f + std::sin(a) * r, -z + 0.12f + r - std::cos(a) * r);
  };
  for (int i = 0; i < kArc; ++i) {
    const glm::vec3 p = lid(-grill + gx, i), q = lid(-grill + gx, i + 1), across(grill * 2.0f, 0.0f, 0.0f);
    const float a0 = kPi * 0.94f * static_cast<float>(i) / kArc, a1 = kPi * 0.94f * static_cast<float>(i + 1) / kArc;
    const glm::vec3 n0(0.0f, std::sin(a0), -std::cos(a0)), n1(0.0f, std::sin(a1), -std::cos(a1));
    k.triangle(f3, {p, p + across, q + across}, {n0, n0, n1}, {glm::vec2(0.0f), glm::vec2(0.8f, 0.0f), glm::vec2(0.8f, 0.1f)});
    k.triangle(f3, {p, q + across, q}, {n0, n1, n1}, {glm::vec2(0.0f), glm::vec2(0.8f, 0.1f), glm::vec2(0.0f, 0.1f)});
    const glm::vec3 mid(gx - grill, h + 0.03f, -z + 0.12f + r);
    for (const float s : {0.0f, 1.0f}) {
      const glm::vec3 e = across * s, n(s * 2.0f - 1.0f, 0.0f, 0.0f);
      k.triangle(f3, {mid + e, p + e, q + e}, {n, n, n}, {glm::vec2(0.0f), glm::vec2(0.1f, 0.0f), glm::vec2(0.1f, 0.1f)});
    }
  }
  const glm::vec3 grip = lid(gx, kArc - 1) + glm::vec3(0.0f, 0.03f, 0.06f);
  k.cylinder(f3, grip - glm::vec3(grill * 0.7f, 0.0f, 0.0f), grip + glm::vec3(grill * 0.7f, 0.0f, 0.0f), 0.012f, 0.012f, 8);
  for (int i = 0; i < 4; ++i) k.cylinder(colours().black, {gx - grill * 0.66f + grill * 0.44f * static_cast<float>(i), top - 0.1f, z + 0.015f}, {gx - grill * 0.66f + grill * 0.44f * static_cast<float>(i), top - 0.1f, z + 0.05f}, 0.024f, 0.02f, 12);
  // Doors below, a sink with a tap, and a drawer stack.
  const auto door = [&](float a, float b, float y0, float y1) {
    k.box(f3, {a + 0.01f, y0, z - 0.045f}, {b - 0.01f, y1, z - 0.02f});
    k.cylinder(f3, {a + 0.06f, y1 - 0.06f, z + 0.005f}, {b - 0.06f, y1 - 0.06f, z + 0.005f}, 0.008f, 0.008f, 8);
  };
  door(gx - grill, gx, 0.12f, top - 0.26f);
  door(gx, gx + grill, 0.12f, top - 0.26f);
  for (int i = 0; i < 3; ++i) door(sx - 0.24f, sx + 0.24f, 0.12f + 0.22f * static_cast<float>(i), 0.32f + 0.22f * static_cast<float>(i));
  k.box(f3, {sx - 0.2f, h, -0.16f}, {sx + 0.2f, h + 0.004f, 0.18f});
  k.box(colours().black, {sx - 0.18f, h + 0.004f, -0.14f}, {sx + 0.18f, h + 0.005f, 0.16f});
  k.rod(f3, {{sx, h, -0.2f}, {sx, h + 0.24f, -0.2f}, {sx, h + 0.29f, -0.16f}, {sx, h + 0.29f, -0.08f}, {sx, h + 0.24f, -0.04f}}, 0.011f, 8);
  if (lit()) {
    k.box(kGlow, {-x + 0.1f, top - 0.012f, z - 0.035f}, {x - 0.1f, top - 0.004f, z - 0.025f});
    k.light({0.0f, h + 0.5f, z}, 3.0f, 5.0f);
  }
}

void Maker::pond() const {
  // An irregular basin ringed with stones, water a little below them.
  std::vector<glm::vec2> outline;
  constexpr int kSides = 40;
  for (int i = 0; i < kSides; ++i) {
    const float a = kPi * 2.0f * static_cast<float>(i) / kSides;
    const float r = 0.88f + 0.07f * std::sin(a * 2.0f + 0.8f) + 0.05f * std::sin(a * 3.0f + 2.0f);
    outline.push_back(glm::vec2(std::cos(a) * x, std::sin(a) * z) * r);
  }
  std::vector<glm::vec2> inner;
  for (const glm::vec2 p : outline) inner.push_back(p * 0.98f);
  k.prism(f1, inner, 0.0f, 0.035f);
  k.pool(inner, 0.1f, std::min(h, 1.2f));
  const float perimeter = kPi * (x + z);
  const int stones = std::min(110, countFor(perimeter, 0.3f, 12));
  for (int ring = 0; ring < 2; ++ring) {
    for (int i = 0; i < stones; ++i) {
      const auto s = seed + static_cast<uint32_t>(i * 7 + ring * 1000);
      const float a = kPi * 2.0f * (static_cast<float>(i) + 0.4f * kit::chance(s) + 0.5f * static_cast<float>(ring)) / static_cast<float>(stones);
      const float r = 0.88f + 0.07f * std::sin(a * 2.0f + 0.8f) + 0.05f * std::sin(a * 3.0f + 2.0f);
      const glm::vec2 p = glm::vec2(std::cos(a) * x, std::sin(a) * z) * r;
      const float size = 0.12f + 0.09f * kit::chance(s + 1u);
      const glm::vec2 out = glm::normalize(p) * (static_cast<float>(ring) * 0.14f);
      k.ball(f2, {p.x + out.x, 0.05f - 0.05f * static_cast<float>(ring), p.y + out.y}, {size, size * (0.55f + 0.3f * kit::chance(s + 2u)), size * (0.75f + 0.3f * kit::chance(s + 3u))}, 9);
    }
  }
  // Lily pads.
  for (int i = 0; i < 9; ++i) {
    const auto s = seed + 5000u + static_cast<uint32_t>(i) * 3u;
    const float a = kPi * 2.0f * kit::chance(s), r = 0.25f + 0.4f * kit::chance(s + 1u);
    const glm::vec2 at(std::cos(a) * x * r, std::sin(a) * z * r);
    const float size = 0.07f + 0.07f * kit::chance(s + 2u);
    std::vector<glm::vec2> pad{at};
    for (int j = 0; j <= 14; ++j) {
      const float b = a + 0.25f + (kPi * 2.0f - 0.5f) * static_cast<float>(j) / 14.0f;
      pad.push_back(at + glm::vec2(std::cos(b), std::sin(b)) * size);
    }
    k.prism(colours().leaf, pad, 0.104f, 0.108f);
  }
  if (lit()) k.light({0.0f, 0.5f, 0.0f}, 2.0f, 4.0f, {0.8f, 0.9f, 1.0f});
}

void Maker::fountain() const {
  const float r = std::min(x, z);
  const float rim = std::min(0.42f, h * 0.3f);
  k.lathe(f1, {0.0f, 0.0f, 0.0f}, {{r, -0.1f}, {r, 0.08f}, {r * 0.94f, 0.11f}, {r * 0.92f, rim - 0.08f}, {r, rim - 0.05f}, {r, rim}, {r * 0.86f, rim}, {r * 0.86f, 0.08f}, {0.0f, 0.08f}}, 40);
  k.pool(kit::ellipse({0.0f, 0.0f}, glm::vec2(r * 0.865f), 40), rim - 0.07f, rim - 0.12f);
  const float b1 = rim + (h - rim) * 0.42f, b2 = rim + (h - rim) * 0.8f;
  k.lathe(f2, {0.0f, 0.0f, 0.0f}, {{r * 0.2f, 0.08f}, {r * 0.17f, rim}, {r * 0.09f, rim + (b1 - rim) * 0.3f}, {r * 0.12f, b1 - 0.1f}, {r * 0.3f, b1 - 0.06f}, {r * 0.55f, b1 + 0.02f}, {r * 0.57f, b1 + 0.05f}, {r * 0.5f, b1 + 0.045f}, {r * 0.12f, b1 - 0.02f}, {r * 0.07f, b1 + 0.08f}, {r * 0.06f, b2 - 0.08f}, {r * 0.28f, b2}, {r * 0.3f, b2 + 0.03f}, {r * 0.25f, b2 + 0.025f}, {r * 0.05f, b2 - 0.01f}, {r * 0.04f, h - 0.12f}, {r * 0.07f, h - 0.07f}, {0.001f, h}}, 32);
  k.pool(kit::ellipse({0.0f, 0.0f}, glm::vec2(r * 0.51f), 32), b1 + 0.03f, 0.08f);
  k.pool(kit::ellipse({0.0f, 0.0f}, glm::vec2(r * 0.26f), 24), b2 + 0.015f, 0.05f);
  // Threads of water falling from bowl to bowl.
  const auto fall = [&](float from, float y, float to, float foot, int count) {
    for (int i = 0; i < count; ++i) {
      const float a = kPi * 2.0f * (static_cast<float>(i) + 0.3f * kit::chance(seed + static_cast<uint32_t>(i))) / static_cast<float>(count);
      std::vector<glm::vec3> path;
      for (int j = 0; j <= 6; ++j) {
        const float t = static_cast<float>(j) / 6.0f;
        const float at = glm::mix(from, to, std::sqrt(t));
        path.push_back({std::cos(a) * at, glm::mix(y, foot, t * t * 0.85f + t * 0.15f), std::sin(a) * at});
      }
      k.rod(colours().glass, path, 0.004f, 5);
    }
  };
  fall(r * 0.57f, b1 + 0.045f, r * 0.68f, rim - 0.07f, 26);
  fall(r * 0.3f, b2 + 0.025f, r * 0.38f, b1 + 0.03f, 16);
  if (lit()) k.light({0.0f, rim + 0.5f, r * 0.6f}, 3.0f, 5.0f, {0.9f, 0.92f, 1.0f});
}

void Maker::swings() const {
  const float top = h - 0.1f;
  for (const float s : {-1.0f, 1.0f}) {
    for (const float t : {-1.0f, 1.0f}) k.beam(f1, {s * x, -0.1f, t * z}, {s * (x - 0.14f), top, t * 0.05f}, 0.09f, 0.09f);
    k.beam(f1, {s * (x - 0.07f), top * 0.45f, -z * 0.58f}, {s * (x - 0.07f), top * 0.45f, z * 0.58f}, 0.045f, 0.09f);
  }
  k.beam(f1, {-x + 0.05f, h - 0.06f, 0.0f}, {x - 0.05f, h - 0.06f, 0.0f}, 0.1f, 0.14f);
  const int seats = countFor(w - 0.8f, 1.1f, 1);
  for (int i = 0; i < seats; ++i) {
    const float u = -x + 0.4f + (w - 0.8f) * (static_cast<float>(i) + 0.5f) / static_cast<float>(seats);
    const float lean = 0.12f * (kit::chance(seed + static_cast<uint32_t>(i)) - 0.5f);
    for (const float s : {-0.23f, 0.23f}) k.cylinder(f3, {u + s, h - 0.12f, 0.0f}, {u + s, 0.48f, lean}, 0.006f, 0.006f, 5);
    k.box(f2, {u - 0.25f, 0.45f, lean - 0.09f}, {u + 0.25f, 0.48f, lean + 0.09f});
  }
}

void Maker::hotTub() const {
  const std::vector<glm::vec2> shell{{-x, -z}, {x, -z}, {x, z}, {-x, z}};
  const float rim = 0.17f;
  k.box(f2, {-x + 0.05f, 0.0f, -z + 0.05f}, {x - 0.05f, h * 0.35f, z - 0.05f});
  const auto side = [&](glm::vec3 a, glm::vec3 b) {
    const int boards = countFor(glm::distance(a, b), 0.11f, 6);
    const glm::vec3 e = (b - a) / static_cast<float>(boards);
    const glm::vec3 up(0.0f, 1.0f, 0.0f), n = glm::normalize(glm::cross(up, e));
    for (int i = 0; i < boards; ++i) k.solid(f1, a + e * (static_cast<float>(i) + 0.5f) + up * ((h - 0.05f) * 0.5f) - n * 0.0f, e * 0.48f, up * ((h - 0.05f) * 0.5f), n * 0.015f);
  };
  side({-x, 0.0f, z}, {x, 0.0f, z});
  side({x, 0.0f, z}, {x, 0.0f, -z});
  side({x, 0.0f, -z}, {-x, 0.0f, -z});
  side({-x, 0.0f, -z}, {-x, 0.0f, z});
  for (const float s : {-1.0f, 1.0f}) {
    k.box(f2, {-x - 0.02f, h - 0.07f, std::min(s * (z + 0.02f), s * (z - rim))}, {x + 0.02f, h, std::max(s * (z + 0.02f), s * (z - rim))});
    k.box(f2, {std::min(s * (x + 0.02f), s * (x - rim)), h - 0.07f, -z + rim}, {std::max(s * (x + 0.02f), s * (x - rim)), h, z - rim});
    k.box(f2, {-x + 0.05f, h * 0.35f, std::min(s * (z - rim), s * (z - rim - 0.02f))}, {x - 0.05f, h - 0.05f, std::max(s * (z - rim), s * (z - rim - 0.02f))});
    k.box(f2, {std::min(s * (x - rim), s * (x - rim - 0.02f)), h * 0.35f, -z + rim}, {std::max(s * (x - rim), s * (x - rim - 0.02f)), h - 0.05f, z - rim});
    k.box(colours().black, {std::min(s * (x - rim), s * (x - rim * 0.3f)), h, -0.16f}, {std::max(s * (x - rim), s * (x - rim * 0.3f)), h + 0.03f, 0.16f});
  }
  k.pool({{-x + rim, -z + rim}, {x - rim, -z + rim}, {x - rim, z - rim}, {-x + rim, z - rim}}, h - 0.12f, h * 0.55f);
  k.box(f1, {-0.35f, 0.0f, z + 0.03f}, {0.35f, h * 0.24f, z + 0.55f});
  k.box(f1, {-0.35f, 0.0f, z + 0.03f}, {0.35f, h * 0.48f, z + 0.29f});
  if (lit()) k.light({0.0f, h + 0.25f, 0.0f}, 3.0f, 5.0f, {0.45f, 0.75f, 1.0f});
}

void Maker::shed() const {
  const float eave = h - std::min(z * 0.75f, h * 0.32f), wx = x - 0.15f, wz = z - 0.15f;
  k.box(f3, {-wx, -0.12f, -wz}, {wx, 0.08f, wz});
  k.box(f1, {-wx, 0.08f, -wz}, {wx, eave, wz});
  for (const float s : {-1.0f, 1.0f}) {
    gableEnd(f1, s * wx, s, wz, eave, h - 0.02f);
    for (const float t : {-1.0f, 1.0f}) post(f3, {s * wx, t * wz}, 0.05f, eave, 0.045f);
  }
  gable(f2, f3, wx, wz, eave, h - 0.05f, 0.15f);
  // Double doors with braces, and a window each side when there's room.
  const float dw = std::min(0.75f, wx * 0.45f), dh = std::min(1.95f, eave - 0.1f);
  const float front = wz + 0.005f;
  k.box(f3, {-dw - 0.08f, 0.05f, front}, {-dw, dh + 0.08f, front + 0.03f});
  k.box(f3, {dw, 0.05f, front}, {dw + 0.08f, dh + 0.08f, front + 0.03f});
  k.box(f3, {-dw, dh, front}, {dw, dh + 0.08f, front + 0.03f});
  for (const float s : {-1.0f, 1.0f}) {
    const float a = s > 0.0f ? 0.004f : -dw, b = s > 0.0f ? dw : -0.004f;
    k.box(f1, {a, 0.08f, front}, {b, dh, front + 0.02f});
    for (const float y : {0.1f, dh * 0.5f - 0.04f, dh - 0.1f}) k.box(f3, {a, y, front + 0.02f}, {b, y + 0.08f, front + 0.035f});
    for (const float u : {a, b - 0.08f}) k.box(f3, {u, 0.1f, front + 0.02f}, {u + 0.08f, dh - 0.02f, front + 0.034f});
    k.beam(f3, {s > 0.0f ? a + 0.06f : b - 0.06f, 0.2f, front + 0.026f}, {s > 0.0f ? b - 0.06f : a + 0.06f, dh * 0.5f - 0.05f, front + 0.026f}, 0.012f, 0.08f);
    k.box(colours().black, {s > 0.0f ? 0.05f : -0.075f, dh * 0.5f - 0.02f, front + 0.036f}, {s > 0.0f ? 0.075f : -0.05f, dh * 0.5f + 0.16f, front + 0.06f});
    if (wx - dw > 0.65f) {
      const float m = s * (dw + 0.08f + (wx - dw - 0.08f) * 0.5f), half = std::min(0.3f, (wx - dw) * 0.3f), y0 = 1.1f, y1 = std::min(1.7f, eave - 0.25f);
      k.box(f3, {m - half - 0.06f, y0 - 0.06f, front}, {m + half + 0.06f, y1 + 0.06f, front + 0.02f});
      k.box(colours().glass, {m - half, y0, front + 0.02f}, {m + half, y1, front + 0.024f});
      k.box(f3, {m - 0.012f, y0, front + 0.02f}, {m + 0.012f, y1, front + 0.032f});
      k.box(f3, {m - half, (y0 + y1) * 0.5f - 0.012f, front + 0.02f}, {m + half, (y0 + y1) * 0.5f + 0.012f, front + 0.032f});
    }
  }
  if (lit()) {
    k.box(colours().black, {-0.06f, dh + 0.12f, front}, {0.06f, dh + 0.2f, front + 0.09f});
    k.ball(kGlow, {0.0f, dh + 0.1f, front + 0.06f}, glm::vec3(0.035f), 10);
    k.light({0.0f, dh + 0.02f, front + 0.25f}, 4.0f, 6.0f);
  }
}

void Maker::greenhouse() const {
  const float base = 0.45f, eave = h - std::min(z * 0.7f, h * 0.35f);
  k.box(f3, {-x + 0.05f, -0.1f, -z + 0.05f}, {x - 0.05f, 0.03f, z - 0.05f});
  const float t = 0.1f, door = std::min(0.45f, z * 0.45f);
  k.box(f2, {-x, -0.1f, -z}, {x, base, -z + t});
  k.box(f2, {-x, -0.1f, z - t}, {x, base, z});
  k.box(f2, {-x, -0.1f, -z + t}, {-x + t, base, z - t});
  k.box(f2, {x - t, -0.1f, -z + t}, {x, base, -door});
  k.box(f2, {x - t, -0.1f, door}, {x, base, z - t});
  const float b = 0.028f;
  const auto pane = [&](glm::vec3 p, glm::vec3 q, glm::vec3 r, glm::vec3 s) { k.sheet(colours().glass, p, q, r, s); };
  const int bays = countFor(w, 0.62f, 2);
  for (int i = 0; i <= bays; ++i) {
    const float u = -x + 0.03f + (w - 0.06f) * static_cast<float>(i) / static_cast<float>(bays);
    for (const float s : {-1.0f, 1.0f}) {
      k.beam(f1, {u, base, s * (z - 0.05f)}, {u, eave, s * (z - 0.05f)}, b, b);
      k.beam(f1, {u, eave, s * (z - 0.05f)}, {u, h - 0.03f, 0.0f}, b, b * 1.4f);
    }
  }
  for (const float s : {-1.0f, 1.0f}) {
    const float v = s * (z - 0.05f), e = s * (x - 0.03f);
    k.beam(f1, {-x, eave, v}, {x, eave, v}, 0.045f, 0.045f);
    k.beam(f1, {-x, base + 0.02f, v}, {x, base + 0.02f, v}, 0.05f, 0.04f);
    pane({-x + 0.03f, base, v}, {x - 0.03f, base, v}, {x - 0.03f, eave, v}, {-x + 0.03f, eave, v});
    pane({-x + 0.03f, eave, v}, {x - 0.03f, eave, v}, {x - 0.03f, h - 0.03f, 0.0f}, {-x + 0.03f, h - 0.03f, 0.0f});
    k.beam(f1, {e, eave, -z + 0.05f}, {e, eave, z - 0.05f}, 0.04f, 0.04f);
    for (const float side : {-1.0f, 1.0f}) {
      const glm::vec3 n(side, 0.0f, 0.0f);
      k.triangle(colours().glass, {glm::vec3(e, eave, -z + 0.05f) + n * 0.002f, glm::vec3(e, eave, z - 0.05f) + n * 0.002f, glm::vec3(e, h - 0.03f, 0.0f) + n * 0.002f}, {n, n, n}, {glm::vec2(0.0f), glm::vec2(1.0f, 0.0f), glm::vec2(0.5f, 1.0f)});
    }
    if (s < 0.0f) {
      pane({e, base, -z + 0.05f}, {e, base, z - 0.05f}, {e, eave, z - 0.05f}, {e, eave, -z + 0.05f});
      for (const float m : {-0.33f, 0.33f}) k.beam(f1, {e, base, m * z}, {e, eave, m * z}, b, b);
    } else {
      pane({e, base, -z + 0.05f}, {e, base, -door}, {e, eave, -door}, {e, eave, -z + 0.05f});
      pane({e, base, door}, {e, base, z - 0.05f}, {e, eave, z - 0.05f}, {e, eave, door});
      for (const float m : {-door, door}) k.beam(f1, {e, 0.0f, m}, {e, eave, m}, 0.045f, 0.045f);
      const float top = std::min(1.95f, eave - 0.03f);
      pane({e, 0.06f, -door + 0.03f}, {e, 0.06f, door - 0.03f}, {e, top, door - 0.03f}, {e, top, -door + 0.03f});
      for (const float y : {0.08f, top * 0.45f, top}) k.beam(f1, {e, y, -door}, {e, y, door}, 0.03f, 0.05f);
    }
  }
  k.beam(f1, {-x, h - 0.02f, 0.0f}, {x, h - 0.02f, 0.0f}, 0.06f, 0.05f);
  // A slatted bench of seedlings along the back.
  static const uint32_t wood = doc::defaultFinish("cedar-boards");
  for (int i = 0; i < 5; ++i) k.beam(wood, {-x + 0.15f, 0.8f, -z + 0.18f + 0.1f * static_cast<float>(i)}, {x - 0.2f, 0.8f, -z + 0.18f + 0.1f * static_cast<float>(i)}, 0.08f, 0.02f);
  for (float u = -x + 0.2f; u < x - 0.2f; u += 0.9f) k.box(wood, {u, 0.03f, -z + 0.16f}, {u + 0.05f, 0.79f, -z + 0.6f});
  static const uint32_t clay = doc::defaultFinish("terracotta"), green = doc::defaultFinish("leaf-green");
  const int pots = countFor(w - 0.5f, 0.32f, 2);
  for (int i = 0; i < pots; ++i) {
    const glm::vec3 at(-x + 0.3f + (w - 0.6f) * static_cast<float>(i) / static_cast<float>(std::max(1, pots - 1)), 0.81f, -z + 0.38f);
    k.lathe(clay, at, {{0.05f, 0.0f}, {0.075f, 0.12f}, {0.08f, 0.12f}, {0.08f, 0.145f}, {0.0f, 0.13f}}, 14);
    k.leaves(green, at + glm::vec3(-0.08f, 0.13f, -0.08f), at + glm::vec3(0.08f, 0.26f + 0.15f * kit::chance(seed + static_cast<uint32_t>(i)), 0.08f), 420.0f, 0.07f, seed + static_cast<uint32_t>(i));
  }
  if (lit()) k.light({0.0f, eave, 0.0f}, 4.0f, 6.0f);
}

void Maker::woodpile() const {
  for (const float s : {-1.0f, 1.0f}) {
    for (const float t : {-1.0f, 1.0f}) post(f1, {s * (x - 0.02f), t * (z * 0.6f)}, 0.0f, h, 0.02f);
    k.beam(f1, {s * (x - 0.02f), h - 0.02f, -z * 0.6f}, {s * (x - 0.02f), h - 0.02f, z * 0.6f}, 0.04f, 0.04f);
  }
  for (const float t : {-1.0f, 1.0f}) k.beam(f1, {-x, 0.1f, t * z * 0.6f}, {x, 0.1f, t * z * 0.6f}, 0.04f, 0.04f);
  const float r = std::max(0.065f, std::sqrt(w * h / 420.0f));
  float y = 0.12f + r;
  for (int row = 0; y < h - r; ++row, y += r * 1.74f) {
    for (float u = -x + 0.05f + r + (row % 2 == 0 ? 0.0f : r); u < x - 0.04f - r * 0.6f; u += r * 2.02f) {
      const auto s = seed + static_cast<uint32_t>(row * 101) + static_cast<uint32_t>((u + x) * 97.0f);
      const float size = r * (0.86f + 0.14f * kit::chance(s)), out = 0.03f * (kit::chance(s + 1u) - 0.5f);
      k.cylinder(f2, {u, y, -z + out}, {u, y, z + out}, size, size, 9, false);
      for (const float e : {-1.0f, 1.0f}) k.cylinder(f3, {u, y, e * (z - 0.004f) + out}, {u, y, e * z + out + e * 0.001f}, size * 0.96f, size * 0.95f, 9);
    }
  }
}

void Maker::mailbox() const {
  const float body = h - 0.24f, r = x * 0.8f;
  post(f1, {0.0f, 0.0f}, -0.2f, body, 0.045f);
  k.box(f1, {-0.03f, body - 0.03f, -z * 0.8f}, {0.03f, body, z * 0.8f});
  k.beam(f1, {0.0f, body - 0.32f, 0.03f}, {0.0f, body - 0.03f, z * 0.6f}, 0.04f, 0.04f);
  // A box with a rounded top.
  constexpr int kArc = 10;
  std::vector<glm::vec2> section{{-r, 0.0f}, {r, 0.0f}};
  for (int i = 0; i <= kArc; ++i) section.push_back({std::cos(kPi * static_cast<float>(i) / kArc) * r, 0.12f + std::sin(kPi * static_cast<float>(i) / kArc) * r});
  for (size_t i = 0; i < section.size(); ++i) {
    const glm::vec2 a = section[i], b = section[(i + 1) % section.size()];
    const glm::vec2 n = glm::length(b - a) > 1e-4f ? glm::normalize(glm::vec2(b.y - a.y, a.x - b.x)) : glm::vec2(0.0f, 1.0f);
    k.face(f2, {a.x, body + a.y, -z}, {b.x, body + b.y, -z}, {b.x, body + b.y, z}, {a.x, body + a.y, z}, {n.x, n.y, 0.0f}, {0.0f, 0.0f}, {0.0f, 0.05f}, {d, 0.05f}, {d, 0.0f});
    for (const float s : {-1.0f, 1.0f}) {
      const glm::vec3 m(0.0f, 0.0f, s);
      k.triangle(f2, {glm::vec3(0.0f, body + 0.08f, s * z), glm::vec3(a.x, body + a.y, s * z), glm::vec3(b.x, body + b.y, s * z)}, {m, m, m}, {glm::vec2(0.0f), a, b});
    }
  }
  k.box(f2, {-0.02f, body + 0.13f, z}, {0.02f, body + 0.16f, z + 0.025f});
  k.box(f3, {r, body + 0.1f, -z * 0.1f}, {r + 0.012f, body + 0.24f, -z * 0.1f + 0.02f});
  k.box(f3, {r, body + 0.18f, -z * 0.1f}, {r + 0.012f, body + 0.24f, -z * 0.1f + 0.1f});
}

void Maker::lampPost() const {
  const float r = std::min(x, z);
  const float head = std::min(0.42f, h * 0.2f), y = h - head;
  k.lathe(f1, {0.0f, 0.0f, 0.0f}, {{r * 0.7f, -0.05f}, {r * 0.7f, 0.06f}, {r * 0.5f, 0.1f}, {r * 0.42f, 0.26f}, {r * 0.26f, 0.32f}, {r * 0.2f, 0.4f}, {r * 0.15f, y - 0.14f}, {r * 0.3f, y - 0.1f}, {r * 0.18f, y - 0.06f}, {r * 0.45f, y}}, 18);
  k.cylinder(f2, {0.0f, y, 0.0f}, {0.0f, y + 0.02f, 0.0f}, r * 0.55f, r * 0.55f, 6);
  const float lo = r * 0.5f, hi = r * 0.72f, top = y + head * 0.66f;
  for (int i = 0; i < 6; ++i) {
    const float a = kPi * 2.0f * static_cast<float>(i) / 6.0f, b = kPi * 2.0f * static_cast<float>(i + 1) / 6.0f;
    const glm::vec3 p(std::cos(a) * lo, y + 0.02f, std::sin(a) * lo), q(std::cos(a) * hi, top, std::sin(a) * hi);
    const glm::vec3 p1(std::cos(b) * lo, y + 0.02f, std::sin(b) * lo), q1(std::cos(b) * hi, top, std::sin(b) * hi);
    k.beam(f2, p, q, 0.012f, 0.012f);
    k.beam(f2, q, q1, 0.014f, 0.014f);
    k.sheet(colours().glass, p, p1, q1, q);
  }
  k.lathe(f2, {0.0f, top, 0.0f}, {{hi * 1.12f, 0.0f}, {hi * 1.1f, 0.012f}, {hi * 0.4f, head * 0.22f}, {0.02f, head * 0.26f}, {0.026f, head * 0.31f}, {0.001f, head * 0.34f}}, 12);
  k.cylinder(f2, {0.0f, y + 0.02f, 0.0f}, {0.0f, y + 0.07f, 0.0f}, 0.02f, 0.02f, 8);
  k.ball(lit() ? kGlow : colours().white, {0.0f, y + 0.13f, 0.0f}, {0.035f, 0.055f, 0.035f}, 12);
  if (lit()) k.light({0.0f, y + 0.15f, 0.0f}, 13.0f, 12.0f);
}

void Maker::pathLight() const {
  const float r = std::min(x, z);
  k.cylinder(f1, {0.0f, -0.1f, 0.0f}, {0.0f, h - 0.13f, 0.0f}, 0.012f, 0.012f, 8);
  k.cylinder(f1, {0.0f, h - 0.13f, 0.0f}, {0.0f, h - 0.115f, 0.0f}, r * 0.6f, r * 0.6f, 14);
  k.cylinder(lit() ? kGlow : colours().white, {0.0f, h - 0.115f, 0.0f}, {0.0f, h - 0.055f, 0.0f}, r * 0.42f, r * 0.42f, 14);
  k.lathe(f2, {0.0f, h - 0.055f, 0.0f}, {{r, 0.0f}, {r * 0.98f, 0.01f}, {r * 0.3f, 0.045f}, {0.001f, 0.055f}}, 18);
  k.lathe(f2, {0.0f, h - 0.0555f, 0.0f}, {{0.001f, 0.0f}, {r, 0.0f}}, 18);
  if (lit()) k.light({0.0f, h - 0.02f, 0.0f}, 1.6f, 3.2f);
}

void Maker::footbridge() const {
  const float rise = std::min(0.32f, d * 0.09f);
  const int boards = countFor(d, 0.13f, 8);
  const auto y = [&](float v) { return 0.1f + rise * (1.0f - (v / z) * (v / z)); };
  for (const float s : {-1.0f, 1.0f}) {
    constexpr int kSteps = 12;
    for (int i = 0; i < kSteps; ++i) {
      const float a = -z + d * static_cast<float>(i) / kSteps, b = -z + d * static_cast<float>(i + 1) / kSteps;
      k.beam(f1, {s * (x - 0.1f), y(a) - 0.11f, a}, {s * (x - 0.1f), y(b) - 0.11f, b}, 0.06f, 0.17f);
      k.beam(f2, {s * (x - 0.04f), y(a) + h - rise - 0.12f, a}, {s * (x - 0.04f), y(b) + h - rise - 0.12f, b}, 0.07f, 0.045f);
      k.beam(f2, {s * (x - 0.04f), y(a) + (h - rise) * 0.45f, a}, {s * (x - 0.04f), y(b) + (h - rise) * 0.45f, b}, 0.04f, 0.045f);
    }
    const int posts = countFor(d, 0.9f, 2);
    for (int i = 0; i <= posts; ++i) {
      const float v = -z + 0.05f + (d - 0.1f) * static_cast<float>(i) / static_cast<float>(posts);
      post(f2, {s * (x - 0.04f), v}, y(v) - 0.2f, y(v) + h - rise - 0.13f, 0.038f);
    }
  }
  for (int i = 0; i < boards; ++i) {
    const float v = -z + d * (static_cast<float>(i) + 0.5f) / static_cast<float>(boards);
    const float slope = -2.0f * rise * v / (z * z);
    const glm::vec3 along = glm::normalize(glm::vec3(0.0f, slope, 1.0f));
    k.solid(f3, {0.0f, y(v), v}, {x, 0.0f, 0.0f}, glm::cross(along, glm::vec3(1.0f, 0.0f, 0.0f)) * 0.0125f, along * (d / static_cast<float>(boards) * 0.5f - 0.004f));
  }
}

void Maker::hammock() const {
  // A curved timber stand and a cloth slung between its ends.
  const auto stand = [&](float t) { return glm::vec3((t * 2.0f - 1.0f) * x, 0.1f + (h - 0.12f) * std::pow(std::abs(t * 2.0f - 1.0f), 2.6f), 0.0f); };
  constexpr int kSteps = 18;
  for (int i = 0; i < kSteps; ++i) k.beam(f1, stand(static_cast<float>(i) / kSteps), stand(static_cast<float>(i + 1) / kSteps), 0.08f, 0.09f);
  for (const float s : {-1.0f, 1.0f}) k.beam(f1, {s * x * 0.45f, 0.05f, -z}, {s * x * 0.45f, 0.05f, z}, 0.09f, 0.08f);
  const float end = x * 0.68f, droop = h * 0.36f, high = h * 0.72f, half = z * 0.62f;
  const auto cloth = [&](float u, float v) { return glm::vec3(u * end, high - droop * (1.0f - u * u) - 0.06f * (1.0f - v * v), v * half * (0.75f + 0.25f * (1.0f - u * u))); };
  constexpr int kAlong = 20, kAcross = 6;
  for (int i = 0; i < kAlong; ++i) {
    for (int j = 0; j < kAcross; ++j) {
      const float u0 = -1.0f + 2.0f * static_cast<float>(i) / kAlong, u1 = -1.0f + 2.0f * static_cast<float>(i + 1) / kAlong;
      const float v0 = -1.0f + 2.0f * static_cast<float>(j) / kAcross, v1 = -1.0f + 2.0f * static_cast<float>(j + 1) / kAcross;
      k.sheet(f2, cloth(u0, v0), cloth(u1, v0), cloth(u1, v1), cloth(u0, v1));
    }
  }
  for (const float s : {-1.0f, 1.0f}) {
    k.beam(f1, cloth(s, -1.0f), cloth(s, 1.0f), 0.03f, 0.03f);
    const glm::vec3 hook = stand(s > 0.0f ? 0.985f : 0.015f);
    for (int j = 0; j <= 6; ++j) k.cylinder(f3, cloth(s, -1.0f + static_cast<float>(j) / 3.0f), hook, 0.003f, 0.003f, 4, false);
  }
}

void Maker::hoop() const {
  const float rim = std::min(3.05f, h * 0.78f), board = z * 0.1f;
  k.beam(f1, {0.0f, -0.1f, -z + 0.08f}, {0.0f, rim + 0.2f, -z + 0.08f}, 0.12f, 0.12f);
  for (const float y : {rim - 0.1f, rim + 0.45f}) k.beam(f1, {0.0f, y, -z + 0.08f}, {0.0f, y + 0.1f, board - 0.03f}, 0.05f, 0.06f);
  const float bw = std::min(x, 0.9f), b0 = rim - 0.15f, b1 = std::min(rim + 0.9f, h);
  k.box(f2, {-bw, b0, board - 0.03f}, {bw, b1, board});
  const auto line = [&](float a, float b, float y0, float y1) {
    for (const float u : {a, b - 0.04f}) k.box(f3, {u, y0, board}, {u + 0.04f, y1, board + 0.003f});
    for (const float y : {y0, y1 - 0.04f}) k.box(f3, {a, y, board}, {b, y + 0.04f, board + 0.003f});
  };
  line(-bw, bw, b0, b1);
  line(-0.3f, 0.3f, rim + 0.12f, rim + 0.57f);
  const glm::vec3 centre(0.0f, rim, board + 0.38f);
  k.box(f3, {-0.06f, rim - 0.07f, board}, {0.06f, rim + 0.02f, board + 0.16f});
  std::vector<glm::vec3> ring;
  for (int i = 0; i <= 24; ++i) ring.push_back(centre + glm::vec3(std::cos(kPi * 2.0f * static_cast<float>(i) / 24.0f), 0.0f, std::sin(kPi * 2.0f * static_cast<float>(i) / 24.0f)) * 0.225f);
  k.rod(f3, ring, 0.01f, 7);
  for (int i = 0; i < 12; ++i) {
    const auto at = [&](int step, float level) {
      const float a = kPi * 2.0f * (static_cast<float>(step)) / 24.0f, r = glm::mix(0.22f, 0.12f, level);
      return centre + glm::vec3(std::cos(a) * r, -0.42f * level, std::sin(a) * r);
    };
    for (int level = 0; level < 4; ++level) {
      const float l0 = static_cast<float>(level) / 4.0f, l1 = static_cast<float>(level + 1) / 4.0f;
      const int s = i * 2 + level % 2;
      k.cylinder(colours().white, at(s, l0), at(s + 1, l1), 0.003f, 0.003f, 4, false);
      k.cylinder(colours().white, at(s, l0), at(s - 1, l1), 0.003f, 0.003f, 4, false);
    }
  }
}

void Maker::clothesline() const {
  for (const float s : {-1.0f, 1.0f}) {
    k.cylinder(f1, {s * x, -0.2f, 0.0f}, {s * x, h, 0.0f}, 0.03f, 0.03f, 12);
    k.cylinder(f1, {s * x, h - 0.06f, -z}, {s * x, h - 0.06f, z}, 0.02f, 0.02f, 10);
  }
  const int lines = countFor(d, 0.35f, 2);
  const auto y = [&](float u) { return h - 0.05f - 0.06f * (1.0f - (u / x) * (u / x)); };
  for (int i = 0; i <= lines; ++i) {
    const float v = -z + 0.04f + (d - 0.08f) * static_cast<float>(i) / static_cast<float>(lines);
    std::vector<glm::vec3> line;
    for (int j = 0; j <= 10; ++j) line.push_back({-x + w * static_cast<float>(j) / 10.0f, y(-x + w * static_cast<float>(j) / 10.0f), v});
    k.rod(colours().white, line, 0.003f, 4);
    if (i % 2 == 1) continue;
    // Washing hung out to dry, each piece with a fold in it.
    float u = -x + 0.25f;
    for (uint32_t n = 0; u < x - 0.5f; ++n) {
      const auto s = seed + static_cast<uint32_t>(i) * 77u + n * 5u;
      const float wide = 0.45f + 0.5f * kit::chance(s), tall = std::min(0.55f + 0.7f * kit::chance(s + 1u), h - 0.5f);
      if (u + wide > x - 0.15f) break;
      constexpr int kFolds = 10;
      const uint32_t cloth = kit::chance(s + 2u) > 0.45f ? f2 : f3;
      for (int j = 0; j < kFolds; ++j) {
        const auto edge = [&](int e) { return u + wide * static_cast<float>(e) / kFolds; };
        const auto wave = [&](int e, float amount) { return v + std::sin(static_cast<float>(e) * 1.7f + static_cast<float>(n)) * amount; };
        k.sheet(cloth, {edge(j), y(edge(j)), wave(j, 0.004f)}, {edge(j + 1), y(edge(j + 1)), wave(j + 1, 0.004f)}, {edge(j + 1), y(u) - tall, wave(j + 1, 0.03f)}, {edge(j), y(u) - tall, wave(j, 0.03f)});
      }
      u += wide + 0.12f + 0.2f * kit::chance(s + 3u);
    }
  }
}

}

void build(Kit& kit, const Object& o) {
  const Maker m{kit, o, o.finish, o.finish2, o.finish3, o.size.x, o.size.y, o.size.z, o.size.x * 0.5f, o.size.z * 0.5f, o.id * 7001u + 3u};
  switch (static_cast<StructureStyle>(o.style)) {
    case StructureStyle::Pergola: m.pergola(); break;
    case StructureStyle::Arbor: m.arbor(); break;
    case StructureStyle::Gazebo: m.gazebo(); break;
    case StructureStyle::Pavilion: m.pavilion(); break;
    case StructureStyle::Trellis:
      m.trellis(-m.x, m.x, 0.0f, m.h, -m.z * 0.3f, 0.03f);
      if (m.vines()) m.climber({-m.x * 0.85f, 0.0f, -m.z}, {m.x * 0.85f, m.h * 0.92f, m.z}, 1u, 170.0f);
      break;
    case StructureStyle::RaisedPlanter: m.planter(); break;
    case StructureStyle::FirePit: m.firePit(); break;
    case StructureStyle::Fireplace: m.fireplace(); break;
    case StructureStyle::OutdoorKitchen: m.kitchen(); break;
    case StructureStyle::Pond: m.pond(); break;
    case StructureStyle::Fountain: m.fountain(); break;
    case StructureStyle::Birdbath: {
      const float r = std::min(m.x, m.z), h = m.h;
      kit.lathe(m.f1, {0.0f, 0.0f, 0.0f}, {{r * 0.62f, -0.03f}, {r * 0.62f, 0.05f}, {r * 0.4f, 0.09f}, {r * 0.24f, h * 0.3f}, {r * 0.3f, h * 0.5f}, {r * 0.2f, h * 0.7f}, {r * 0.35f, h * 0.84f}}, 28);
      kit.lathe(m.f2, {0.0f, 0.0f, 0.0f}, {{r * 0.3f, h * 0.84f}, {r * 0.85f, h * 0.93f}, {r, h}, {r * 0.9f, h}, {r * 0.7f, h * 0.95f}, {0.001f, h * 0.92f}}, 32);
      kit.pool(kit::ellipse({0.0f, 0.0f}, glm::vec2(r * 0.8f), 28), h * 0.975f, 0.05f);
      break;
    }
    case StructureStyle::SwingSet: m.swings(); break;
    case StructureStyle::Sandbox: {
      const float t = 0.09f;
      for (const float s : {-1.0f, 1.0f}) {
        kit.box(m.f1, {-m.x, -0.05f, std::min(s * m.z, s * (m.z - t))}, {m.x, m.h, std::max(s * m.z, s * (m.z - t))});
        kit.box(m.f1, {std::min(s * m.x, s * (m.x - t)), -0.05f, -m.z + t}, {std::max(s * m.x, s * (m.x - t)), m.h, m.z - t});
        for (const float v : {-1.0f, 1.0f}) kit.prism(m.f1, {{s * m.x, v * m.z}, {s * (m.x - 0.42f), v * m.z}, {s * m.x, v * (m.z - 0.42f)}}, m.h, m.h + 0.025f);
      }
      constexpr int kGrid = 14;
      const auto sand = [&](int i, int j) {
        const float u = -m.x + t + (m.w - 2.0f * t) * static_cast<float>(i) / kGrid, v = -m.z + t + (m.d - 2.0f * t) * static_cast<float>(j) / kGrid;
        return glm::vec3(u, m.h * 0.62f + 0.03f * std::sin(u * 5.0f + 1.0f) * std::cos(v * 4.0f) + 0.05f * std::exp(-((u - 0.2f) * (u - 0.2f) + (v + 0.1f) * (v + 0.1f)) * 9.0f), v);
      };
      const auto normal = [&](int i, int j) {
        const glm::vec3 a = sand(i + 1, j) - sand(i - 1, j), b = sand(i, j + 1) - sand(i, j - 1);
        return glm::normalize(glm::cross(b, a));
      };
      for (int i = 0; i < kGrid; ++i) {
        for (int j = 0; j < kGrid; ++j) {
          const std::array<glm::vec3, 4> p{sand(i, j), sand(i + 1, j), sand(i + 1, j + 1), sand(i, j + 1)};
          const std::array<glm::vec3, 4> n{normal(i, j), normal(i + 1, j), normal(i + 1, j + 1), normal(i, j + 1)};
          const auto uv = [](glm::vec3 q) { return glm::vec2(q.x, q.z); };
          kit.triangle(m.f2, {p[0], p[1], p[2]}, {n[0], n[1], n[2]}, {uv(p[0]), uv(p[1]), uv(p[2])});
          kit.triangle(m.f2, {p[0], p[2], p[3]}, {n[0], n[2], n[3]}, {uv(p[0]), uv(p[2]), uv(p[3])});
        }
      }
      break;
    }
    case StructureStyle::HotTub: m.hotTub(); break;
    case StructureStyle::Shed: m.shed(); break;
    case StructureStyle::Greenhouse: m.greenhouse(); break;
    case StructureStyle::Woodpile: m.woodpile(); break;
    case StructureStyle::Mailbox: m.mailbox(); break;
    case StructureStyle::LampPost: m.lampPost(); break;
    case StructureStyle::PathLight: m.pathLight(); break;
    case StructureStyle::Footbridge: m.footbridge(); break;
    case StructureStyle::Hammock: m.hammock(); break;
    case StructureStyle::Hoop: m.hoop(); break;
    case StructureStyle::Clothesline: m.clothesline(); break;
  }
}

}
