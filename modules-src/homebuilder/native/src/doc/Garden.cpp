#include "doc/Garden.h"

#include <algorithm>
#include <array>
#include <cmath>

#include <glm/gtc/constants.hpp>

#include "doc/Arch.h"
#include "doc/Catalog.h"
#include "doc/Placed.h"
#include "doc/Polygon.h"
#include "doc/Structures.h"
#include "doc/Terrain.h"

namespace hb::garden {

namespace {

using doc::BedShape;
using doc::Object;
using doc::ObjectKind;
using doc::RugShape;
using kit::Kit;

constexpr glm::vec3 kUp(0.0f, 1.0f, 0.0f);

glm::vec2 toWorld(const Object& object, glm::vec2 local) {
  const float yaw = glm::radians(object.yawDegrees);
  const float c = std::cos(yaw);
  const float s = std::sin(yaw);
  return {object.position.x + c * local.x + s * local.y, object.position.z - s * local.x + c * local.y};
}

std::vector<glm::vec2> rounded(glm::vec2 half, float radius, int steps) {
  std::vector<glm::vec2> out;
  radius = std::min(radius, std::min(half.x, half.y));
  const std::array<glm::vec2, 4> signs{glm::vec2(1.0f, 1.0f), glm::vec2(-1.0f, 1.0f), glm::vec2(-1.0f, -1.0f), glm::vec2(1.0f, -1.0f)};
  for (size_t i = 0; i < 4; ++i) {
    for (int k = 0; k <= steps; ++k) {
      const float a = glm::half_pi<float>() * (static_cast<float>(i) + static_cast<float>(k) / static_cast<float>(steps));
      out.push_back(signs[i] * (half - radius) + glm::vec2(std::cos(a), std::sin(a)) * radius);
    }
  }
  return out;
}

/** An outline with points no further apart than `step`. */
std::vector<glm::vec2> resample(const std::vector<glm::vec2>& outline, float step) {
  std::vector<glm::vec2> out;
  for (size_t i = 0; i < outline.size(); ++i) {
    const glm::vec2 a = outline[i];
    const glm::vec2 b = outline[(i + 1) % outline.size()];
    const float length = glm::distance(a, b);
    if (length < 1e-4f) continue;
    const int count = std::max(1, static_cast<int>(std::ceil(length / step)));
    for (int k = 0; k < count; ++k) out.push_back(glm::mix(a, b, static_cast<float>(k) / static_cast<float>(count)));
  }
  return out;
}

struct Planting {
  std::string_view key;
  float perSquareMetre;
  float lo;
  float hi;
};

std::vector<Planting> recipe(uint32_t planting) {
  switch (planting) {
    case 1: return {{"shrub-round", 0.12f, 0.35f, 0.5f}, {"ornamental-grass", 0.5f, 0.7f, 1.0f}, {"flowers-gazania", 0.9f, 0.6f, 0.9f}, {"flowers-ursinia", 0.8f, 0.6f, 0.9f}, {"flowers-periwinkle", 0.8f, 0.5f, 0.8f}};
    case 2: return {{"shrub-bright", 0.3f, 0.45f, 0.75f}, {"foliage-broad", 0.4f, 0.7f, 1.0f}, {"ornamental-grass", 0.4f, 0.7f, 1.0f}, {"flowers-ursinia", 0.9f, 0.7f, 1.0f}, {"flowers-periwinkle", 0.9f, 0.6f, 0.9f}, {"flowers-gazania", 0.6f, 0.7f, 1.0f}};
    case 3: return {{"shrub-tall", 0.15f, 0.45f, 0.65f}, {"shrub-round", 0.4f, 0.45f, 0.7f}, {"shrub-bright", 0.4f, 0.45f, 0.7f}, {"shrub-evergreen-small", 0.4f, 0.6f, 0.9f}};
    case 4: return {{"shrub-evergreen", 0.45f, 0.55f, 0.85f}, {"shrub-evergreen-small", 1.0f, 0.6f, 1.0f}};
    case 5: return {{"ornamental-grass", 3.0f, 0.75f, 1.25f}};
    case 6: return {{"rock-mossy-small", 0.3f, 0.5f, 0.9f}, {"foliage-broad", 0.4f, 0.7f, 1.0f}, {"fern", 2.0f, 0.7f, 1.15f}};
    case 7: return {{"boulder-round", 0.25f, 0.3f, 0.55f}, {"rock-mossy", 0.25f, 0.4f, 0.7f}, {"boulder-flat", 0.3f, 0.3f, 0.55f}, {"rock-mossy-small", 0.7f, 0.5f, 0.9f}, {"fern", 0.4f, 0.5f, 0.8f}, {"flowers-periwinkle", 0.6f, 0.4f, 0.7f}};
    case 8: return {{"ornamental-grass", 0.9f, 0.6f, 1.0f}, {"flowers-buttercup", 1.2f, 0.8f, 1.2f}, {"flowers-dandelion", 0.9f, 0.8f, 1.2f}, {"flowers-ursinia", 0.6f, 0.7f, 1.0f}};
    default: return {};
  }
}

Kit buildBed(const Object& bed, const doc::Document& document, bool simple) {
  Kit kit({bed.position.x, 0.0f, bed.position.z}, bed.yawDegrees);
  const doc::Lot& lot = document.lot;
  const auto ground = [&](glm::vec2 local) { return doc::groundHeight(lot, toWorld(bed, local)); };
  const std::vector<glm::vec2> outline = bedOutline(bed);
  const std::vector<glm::vec2> rim = resample(outline, simple ? 2.0f : 0.35f);
  const float reach = std::min(bed.size.x, bed.size.z) * 0.5f;
  const int rings = simple ? 1 : std::clamp(static_cast<int>(std::ceil(std::max(bed.size.x, bed.size.z) * 0.5f / 0.45f)), 2, 24);
  // The soil mounds a little toward the middle. Beds are star-shaped about their centre, so rings of the outline fill them.
  const float mound = std::min(0.14f, reach * 0.12f);
  const auto surface = [&](glm::vec2 local, float inward) { return ground(local) + 0.035f + mound * glm::smoothstep(0.0f, 0.8f, inward); };
  const auto at = [&](size_t i, int ring) {
    const float inward = static_cast<float>(ring) / static_cast<float>(rings);
    const glm::vec2 p = rim[i % rim.size()] * (1.0f - inward);
    return glm::vec3(p.x, surface(p, inward), p.y);
  };
  const auto normalAt = [&](size_t i, int ring) {
    const float inward = static_cast<float>(ring) / static_cast<float>(rings);
    const glm::vec2 p = rim[i % rim.size()] * (1.0f - inward);
    const float e = 0.15f;
    glm::vec3 n(ground(p - glm::vec2(e, 0.0f)) - ground(p + glm::vec2(e, 0.0f)), 2.0f * e, ground(p - glm::vec2(0.0f, e)) - ground(p + glm::vec2(0.0f, e)));
    const glm::vec2 out = glm::length(p) > 1e-3f ? glm::normalize(p) : glm::vec2(0.0f);
    n += glm::vec3(out.x, 0.0f, out.y) * (2.0f * e * mound / std::max(reach, 0.2f) * (inward < 0.8f ? 1.0f : 0.0f));
    return glm::normalize(n);
  };
  for (int r = 0; r < rings; ++r) {
    for (size_t i = 0; i < rim.size(); ++i) {
      const std::array<glm::vec3, 4> p{at(i, r), at(i + 1, r), at(i + 1, r + 1), at(i, r + 1)};
      const std::array<glm::vec3, 4> n{normalAt(i, r), normalAt(i + 1, r), normalAt(i + 1, r + 1), normalAt(i, r + 1)};
      const auto uv = [](glm::vec3 v) { return glm::vec2(v.x, v.z); };
      kit.triangle(bed.finish, {p[0], p[1], p[2]}, {n[0], n[1], n[2]}, {uv(p[0]), uv(p[1]), uv(p[2])});
      kit.triangle(bed.finish, {p[0], p[2], p[3]}, {n[0], n[2], n[3]}, {uv(p[0]), uv(p[2]), uv(p[3])});
    }
  }
  for (size_t i = 0; i < rim.size(); ++i) {
    const glm::vec2 a = rim[i];
    const glm::vec2 b = rim[(i + 1) % rim.size()];
    const glm::vec2 out(b.y - a.y, a.x - b.x);
    if (glm::length(out) < 1e-4f) continue;
    const glm::vec2 n = glm::normalize(out);
    const float ga = ground(a), gb = ground(b), l = glm::distance(a, b);
    kit.face(bed.finish, {a.x, ga - 0.05f, a.y}, {b.x, gb - 0.05f, b.y}, {b.x, gb + 0.036f, b.y}, {a.x, ga + 0.036f, a.y}, {n.x, 0.0f, n.y}, {0.0f, 0.0f}, {l, 0.0f}, {l, 0.086f}, {0.0f, 0.086f});
  }
  if (simple) return kit;
  if (bed.flags & doc::kBedEdging) {
    // Separate edging stones, each set by hand.
    const float perimeter = [&] {
      float sum = 0.0f;
      for (size_t i = 0; i < outline.size(); ++i) sum += glm::distance(outline[i], outline[(i + 1) % outline.size()]);
      return sum;
    }();
    const float each = std::max(0.22f, perimeter / 600.0f);
    const std::vector<glm::vec2> stones = resample(outline, each);
    for (size_t i = 0; i < stones.size(); ++i) {
      const glm::vec2 a = stones[i];
      const glm::vec2 b = stones[(i + 1) % stones.size()];
      const float length = glm::distance(a, b);
      if (length < 0.03f) continue;
      const glm::vec2 d = (b - a) / length;
      const glm::vec2 m = (a + b) * 0.5f;
      const uint32_t seed = bed.id * 97u + static_cast<uint32_t>(i);
      const float turn = (kit::chance(seed) - 0.5f) * 0.1f;
      const glm::vec3 u = glm::normalize(glm::vec3(d.x - d.y * turn, 0.0f, d.y + d.x * turn));
      const glm::vec3 w(-u.z, 0.0f, u.x);
      const float tall = 0.095f + 0.02f * kit::chance(seed + 7u);
      kit.solid(bed.finish2, {m.x, ground(m) + tall * 0.5f - 0.03f, m.y}, u * (length * 0.5f - 0.004f), kUp * (tall * 0.5f + 0.03f), w * (0.055f + 0.008f * kit::chance(seed + 3u)));
    }
  }
  // Plants, the largest first, by dart throwing: each keeps its own room from the ones before it.
  const float area = std::abs(geom::signedArea(outline));
  const float density = bed.flags & doc::kBedDense ? 1.7f : 1.0f;
  struct Standing {
    glm::vec2 at;
    float radius;
  };
  std::vector<Standing> standing;
  uint32_t seed = bed.id * 6151u + 11u;
  const float narrow = std::min(bed.size.x, bed.size.z);
  for (const Planting& plant : recipe(bed.model)) {
    const auto model = doc::modelFromKey(plant.key);
    if (!model) continue;
    const glm::vec3 size = doc::model(*model).size;
    const float wide = std::max(size.x, size.z);
    const int count = std::max(1, static_cast<int>(std::lround(area * plant.perSquareMetre * density)));
    for (int i = 0; i < count && standing.size() < kMaxBedPlants; ++i) {
      for (int attempt = 0; attempt < 14; ++attempt) {
        const glm::vec2 p((kit::chance(seed) - 0.5f) * bed.size.x, (kit::chance(seed + 1u) - 0.5f) * bed.size.z);
        const float scale = std::max(std::min(glm::mix(plant.lo, plant.hi, kit::chance(seed + 2u)), narrow * 0.95f / wide), 0.2f);
        const float yaw = kit::chance(seed + 3u) * 360.0f;
        seed += 5u;
        const float radius = wide * scale * 0.5f;
        if (!geom::contains(outline, p * (1.0f + std::min(radius * 0.7f, reach * 0.5f) / reach))) continue;
        const float spacing = bed.flags & doc::kBedDense ? 0.55f : 0.72f;
        const bool clear = std::all_of(standing.begin(), standing.end(), [&](const Standing& s) { return glm::distance(s.at, p) > (s.radius + radius) * spacing; });
        if (!clear) continue;
        standing.push_back({p, radius});
        const float inward = 1.0f - std::min(1.0f, glm::length(p) / std::max(reach, 0.1f));
        const glm::vec2 w = toWorld(bed, p);
        kit.plants.push_back({*model, {w.x, surface(p, inward) - 0.03f, w.y}, yaw, scale});
        break;
      }
    }
  }
  return kit;
}

Kit buildRug(const Object& rug, const doc::Document& document, const std::vector<arch::Room>& rooms) {
  const glm::vec2 centre(rug.position.x, rug.position.z);
  float y = doc::levelElevation(rug.level);
  if (rug.level == 0) {
    y = arch::roomAt(rooms, 0, centre) ? arch::kGroundFloorHeight : footHeight(document, centre);
  }
  Kit kit({rug.position.x, y + 0.0005f * static_cast<float>(rug.id % 7u), rug.position.z}, rug.yawDegrees);
  constexpr float kPile = 0.011f;
  const auto shape = static_cast<RugShape>(rug.style);
  const glm::vec2 half(rug.size.x * 0.5f, rug.size.z * 0.5f);
  const bool border = rug.flags & doc::kRugBorder;
  const float band = border ? std::min(0.14f, std::min(half.x, half.y) * 0.22f) : 0.0f;
  kit.prism(border ? rug.finish2 : rug.finish, rugOutline(rug), 0.0f, kPile);
  if (border) {
    kit.prism(rug.finish, rugOutline(rug, band * 0.45f), kPile, kPile + 0.0012f);
    kit.prism(rug.finish2, rugOutline(rug, band * 0.75f), kPile, kPile + 0.0024f);
    kit.prism(rug.finish, rugOutline(rug, band), kPile, kPile + 0.0036f);
  }
  const float top = kPile + 0.0036f;
  if (rug.flags & doc::kRugStripes) {
    const std::vector<glm::vec2> inner = rugOutline(rug, band + 0.03f);
    const int count = std::max(2, static_cast<int>(std::lround(rug.size.z / 0.32f)));
    const float step = rug.size.z / static_cast<float>(count);
    for (int i = 0; i < count; ++i) {
      const float z = -half.y + step * (static_cast<float>(i) + 0.5f);
      std::vector<glm::vec2> stripe = geom::clipHalfPlane(inner, {0.0f, z - step * 0.18f}, {0.0f, 1.0f});
      stripe = geom::clipHalfPlane(stripe, {0.0f, z + step * 0.18f}, {0.0f, -1.0f});
      if (stripe.size() >= 3) kit.prism(rug.finish2, stripe, top, top + 0.0012f);
    }
  }
  if (rug.flags & doc::kRugMedallion) {
    const float r = std::min(half.x, half.y) - band;
    const glm::vec2 stretch(half.x > half.y ? 1.35f : 1.0f, half.y > half.x ? 1.35f : 1.0f);
    float y0 = top + 0.0014f;
    for (const auto& [scale, main] : {std::pair{0.62f, false}, std::pair{0.54f, true}, std::pair{0.34f, false}, std::pair{0.14f, true}}) {
      // An eight-pointed star between two sizes.
      std::vector<glm::vec2> star;
      for (int i = 0; i < 16; ++i) {
        const float a = glm::two_pi<float>() * static_cast<float>(i) / 16.0f;
        star.push_back(glm::vec2(std::cos(a), std::sin(a)) * stretch * (r * scale * (i % 2 == 0 ? 1.0f : 0.8f)));
      }
      kit.prism(main ? rug.finish : rug.finish2, star, y0, y0 + 0.0012f);
      y0 += 0.0012f;
    }
  }
  if ((rug.flags & doc::kRugFringe) && (shape == RugShape::Rectangle || shape == RugShape::Runner)) {
    const bool ends = rug.size.z >= rug.size.x;
    const float across = ends ? half.x : half.y;
    const float end = ends ? half.y : half.x;
    const int count = std::min(260, static_cast<int>(across * 2.0f / 0.018f));
    for (int i = 0; i < count; ++i) {
      const float s = -across + (static_cast<float>(i) + 0.5f) * across * 2.0f / static_cast<float>(count);
      for (const float side : {-1.0f, 1.0f}) {
        const float slant = (kit::chance(rug.id * 31u + static_cast<uint32_t>(i) + (side > 0.0f ? 977u : 0u)) - 0.5f) * 0.016f;
        const auto point = [&](float along, float out, float lift) { return ends ? glm::vec3(along, lift, side * (end + out)) : glm::vec3(side * (end + out), lift, along); };
        kit.beam(rug.finish2, point(s, -0.005f, 0.006f), point(s + slant, 0.055f, 0.003f), 0.006f, 0.004f);
      }
    }
  }
  return kit;
}

}

float footHeight(const doc::Document& document, glm::vec2 point) {
  float y = doc::groundHeight(document.lot, point);
  for (const Object& object : document.objects) {
    if (object.kind != ObjectKind::Deck || object.level != 0) continue;
    const Object* wall = object.host != doc::kNoObject ? document.find(object.host) : nullptr;
    if (object.host != doc::kNoObject && !wall) continue;
    const deck::Frame frame = deck::frame(object, wall);
    bool inside = false;
    if (object.traced()) {
      const glm::vec2 local(glm::dot(point - frame.centre, frame.x), glm::dot(point - frame.centre, frame.z));
      inside = geom::contains(object.outline, local);
    } else {
      const auto corners = deck::corners(object, frame);
      inside = geom::contains({corners.begin(), corners.end()}, point);
    }
    if (inside) y = std::max(y, frame.elevation);
  }
  return y;
}

std::vector<glm::vec2> bedOutline(const Object& bed) {
  const glm::vec2 half(bed.size.x * 0.5f, bed.size.z * 0.5f);
  switch (static_cast<BedShape>(bed.style)) {
    case BedShape::Rounded: return rounded(half, std::min(half.x, half.y) * 0.6f, 6);
    case BedShape::Oval: return kit::ellipse({0.0f, 0.0f}, half, 36);
    case BedShape::Kidney: {
      // An oval with a bay pressed into its near side.
      std::vector<glm::vec2> out;
      for (int i = 0; i < 48; ++i) {
        const float a = glm::two_pi<float>() * static_cast<float>(i) / 48.0f;
        const float bay = std::exp(-std::pow((a - glm::pi<float>() * 1.5f) / 0.55f, 2.0f));
        out.push_back(glm::vec2(std::cos(a), std::sin(a)) * half * (1.0f - 0.5f * bay));
      }
      return out;
    }
    case BedShape::Corner: {
      // A quarter round that fills a corner at its back left.
      std::vector<glm::vec2> out{-half, {half.x, -half.y}};
      for (int i = 1; i < 16; ++i) {
        const float a = glm::half_pi<float>() * static_cast<float>(i) / 16.0f;
        out.push_back(-half + glm::vec2(std::cos(a), std::sin(a)) * half * 2.0f);
      }
      out.push_back({-half.x, half.y});
      return out;
    }
    default: return {-half, {half.x, -half.y}, half, {-half.x, half.y}};
  }
}

std::vector<glm::vec2> bedFootprint(const Object& bed) {
  std::vector<glm::vec2> out;
  for (const glm::vec2 p : bedOutline(bed)) out.push_back(toWorld(bed, p));
  return out;
}

std::vector<glm::vec2> rugOutline(const Object& rug, float inset) {
  const glm::vec2 half = glm::max(glm::vec2(rug.size.x * 0.5f, rug.size.z * 0.5f) - inset, glm::vec2(0.05f));
  switch (static_cast<RugShape>(rug.style)) {
    case RugShape::Round:
    case RugShape::Oval: return kit::ellipse({0.0f, 0.0f}, half, 48);
    case RugShape::Octagon: return kit::ellipse({0.0f, 0.0f}, half, 8, glm::pi<float>() / 8.0f);
    default: return {-half, {half.x, -half.y}, half, {-half.x, half.y}};
  }
}

Kit build(const Object& object, const doc::Document& document, const std::vector<arch::Room>& rooms, bool simple) {
  if (object.kind == ObjectKind::Bed) return buildBed(object, document, simple);
  if (object.kind == ObjectKind::Rug) return buildRug(object, document, rooms);
  const float y = footHeight(document, {object.position.x, object.position.z});
  Kit kit({object.position.x, y, object.position.z}, object.yawDegrees);
  if (simple) kit.box(object.finish, {-object.size.x * 0.5f, 0.0f, -object.size.z * 0.5f}, {object.size.x * 0.5f, object.size.y, object.size.z * 0.5f});
  else structures::build(kit, object);
  return kit;
}

}
