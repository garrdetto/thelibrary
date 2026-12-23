#include "doc/Kit.h"

#include <algorithm>
#include <cmath>
#include <string_view>

#include <glm/gtc/constants.hpp>

#include "doc/Document.h"
#include "doc/Finishes.h"
#include "doc/Polygon.h"

namespace hb::kit {

namespace {

constexpr glm::vec3 kUp(0.0f, 1.0f, 0.0f);

glm::vec3 across(glm::vec3 n) {
  return std::abs(n.y) > 0.95f ? glm::normalize(glm::vec3(1.0f, 0.0f, 0.0f) - n * n.x) : glm::normalize(glm::cross(kUp, n));
}

}

bool hasGrain(uint32_t finish) {
  if (finish >= doc::finishCount()) return false;
  uint32_t count = 0;
  const char* set = doc::finishTable(count)[finish].material.textureSet;
  if (!set) return false;
  const std::string_view key(set);
  for (const std::string_view wood : {"decking", "oak", "maple", "oak-wide", "walnut-boards", "hickory", "mahogany", "dark-boards", "grey-boards", "cedar-boards"}) {
    if (key == wood) return true;
  }
  return false;
}

float chance(uint32_t seed) {
  uint32_t x = seed * 0x9E3779B9u + 0x7F4A7C15u;
  x = (x ^ (x >> 15)) * 0x85EBCA6Bu;
  x = (x ^ (x >> 13)) * 0xC2B2AE35u;
  x ^= x >> 16;
  return static_cast<float>(x & 0xFFFFFFu) / 16777216.0f;
}

std::vector<glm::vec2> ellipse(glm::vec2 centre, glm::vec2 radii, int sides, float turn) {
  std::vector<glm::vec2> out;
  for (int i = 0; i < sides; ++i) {
    const float a = turn + glm::two_pi<float>() * static_cast<float>(i) / static_cast<float>(sides);
    out.push_back(centre + glm::vec2(std::cos(a) * radii.x, std::sin(a) * radii.y));
  }
  return out;
}

Kit::Kit(glm::vec3 origin, float yawDegrees) : origin_(origin) {
  const float yaw = glm::radians(yawDegrees);
  x_ = {std::cos(yaw), 0.0f, -std::sin(yaw)};
  z_ = {std::sin(yaw), 0.0f, std::cos(yaw)};
}

size_t Kit::vertexCount() const {
  size_t count = water.vertices.size();
  for (const auto& entry : meshes) count += entry.second.vertices.size();
  return count;
}

void Kit::triangle(uint32_t finish, const std::array<glm::vec3, 3>& points, const std::array<glm::vec3, 3>& normals, const std::array<glm::vec2, 3>& uvs) {
  const glm::vec3 turned = glm::cross(points[1] - points[0], points[2] - points[0]);
  if (glm::dot(turned, turned) < 1e-14f) return;
  const bool flip = glm::dot(turned, normals[0] + normals[1] + normals[2]) < 0.0f;
  MeshData& mesh = meshes[finish];
  const auto base = static_cast<uint32_t>(mesh.vertices.size());
  for (int i : {0, flip ? 2 : 1, flip ? 1 : 2}) mesh.vertices.push_back({world(points[i]), turn(normals[i]), uvs[i]});
  mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2});
}

void Kit::face(uint32_t finish, glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d, glm::vec3 normal, glm::vec2 uvA, glm::vec2 uvB, glm::vec2 uvC, glm::vec2 uvD) {
  const glm::vec3 turned = glm::cross(b - a, c - a) + glm::cross(c - a, d - a);
  if (glm::dot(turned, turned) < 1e-14f) return;
  MeshData& mesh = meshes[finish];
  const auto base = static_cast<uint32_t>(mesh.vertices.size());
  const glm::vec3 n = turn(normal);
  mesh.vertices.push_back({world(a), n, uvA});
  mesh.vertices.push_back({world(b), n, uvB});
  mesh.vertices.push_back({world(c), n, uvC});
  mesh.vertices.push_back({world(d), n, uvD});
  if (glm::dot(turned, normal) >= 0.0f) mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
  else mesh.indices.insert(mesh.indices.end(), {base, base + 2, base + 1, base, base + 3, base + 2});
}

void Kit::solid(uint32_t finish, glm::vec3 centre, glm::vec3 u, glm::vec3 v, glm::vec3 w) {
  const float lu = glm::length(u);
  const float lv = glm::length(v);
  const float lw = glm::length(w);
  if (std::min({lu, lv, lw}) < 1e-5f) return;
  const bool grain = hasGrain(finish);
  const glm::vec3 along = lu >= lv && lu >= lw ? u / lu : lv >= lw ? v / lv : w / lw;
  const uint32_t seed = static_cast<uint32_t>(static_cast<int32_t>(centre.x * 911.0f) * 73856093) ^ static_cast<uint32_t>(static_cast<int32_t>(centre.y * 911.0f) * 19349663) ^
    static_cast<uint32_t>(static_cast<int32_t>(centre.z * 911.0f) * 83492791);
  // Each board shows another stretch of the grain, so neighbours never repeat.
  const glm::vec2 shift = grain ? glm::vec2(chance(seed), chance(seed + 1u)) * 3.0f : glm::vec2(0.0f);
  const std::array<std::array<glm::vec3, 3>, 3> axes{{{u, v, w}, {v, w, u}, {w, u, v}}};
  for (const auto& [out, p, q] : axes) {
    const glm::vec3 n = glm::normalize(out);
    glm::vec3 s = glm::normalize(p);
    glm::vec3 t = glm::normalize(q);
    // Grain (or the horizontal) runs along the texture's u.
    const bool swap = grain ? std::abs(glm::dot(t, along)) > std::abs(glm::dot(s, along)) : std::abs(s.y) > std::abs(t.y);
    if (swap) std::swap(s, t);
    for (const float side : {1.0f, -1.0f}) {
      const glm::vec3 m = centre + out * side;
      const std::array<glm::vec3, 4> corner{m - p - q, m + p - q, m + p + q, m - p + q};
      const auto uv = [&](glm::vec3 at) { return grain ? glm::vec2(glm::dot(at - centre, s), glm::dot(at - centre, t)) + shift : glm::vec2(glm::dot(at, s), glm::dot(at, t)); };
      face(finish, corner[0], corner[1], corner[2], corner[3], n * side, uv(corner[0]), uv(corner[1]), uv(corner[2]), uv(corner[3]));
    }
  }
}

void Kit::box(uint32_t finish, glm::vec3 lo, glm::vec3 hi) {
  const glm::vec3 half = (hi - lo) * 0.5f;
  solid(finish, (lo + hi) * 0.5f, {half.x, 0.0f, 0.0f}, {0.0f, half.y, 0.0f}, {0.0f, 0.0f, half.z});
}

void Kit::beam(uint32_t finish, glm::vec3 a, glm::vec3 b, float width, float depth, glm::vec3 up) {
  const glm::vec3 span = b - a;
  const float length = glm::length(span);
  if (length < 1e-4f) return;
  const glm::vec3 along = span / length;
  if (std::abs(glm::dot(along, up)) > 0.98f) up = std::abs(along.x) < 0.9f ? glm::vec3(1.0f, 0.0f, 0.0f) : glm::vec3(0.0f, 0.0f, 1.0f);
  const glm::vec3 side = glm::normalize(glm::cross(along, up));
  solid(finish, (a + b) * 0.5f, span * 0.5f, side * (width * 0.5f), glm::cross(side, along) * (depth * 0.5f));
}

void Kit::cylinder(uint32_t finish, glm::vec3 a, glm::vec3 b, float r0, float r1, int sides, bool caps) {
  const glm::vec3 span = b - a;
  const float length = glm::length(span);
  if (length < 1e-5f) return;
  const glm::vec3 axis = span / length;
  const glm::vec3 s = std::abs(axis.y) > 0.95f ? glm::vec3(1.0f, 0.0f, 0.0f) : glm::normalize(glm::cross(kUp, axis));
  const glm::vec3 t = glm::cross(axis, s);
  const bool grain = hasGrain(finish);
  const float lean = (r0 - r1) / length;
  for (int i = 0; i < sides; ++i) {
    const float a0 = glm::two_pi<float>() * static_cast<float>(i) / static_cast<float>(sides);
    const float a1 = glm::two_pi<float>() * static_cast<float>(i + 1) / static_cast<float>(sides);
    const glm::vec3 d0 = s * std::cos(a0) + t * std::sin(a0);
    const glm::vec3 d1 = s * std::cos(a1) + t * std::sin(a1);
    const glm::vec3 n0 = glm::normalize(d0 + axis * lean);
    const glm::vec3 n1 = glm::normalize(d1 + axis * lean);
    const float round = std::max(r0, r1);
    const auto uv = [&](float angle, float height) { return grain ? glm::vec2(height, angle * round) : glm::vec2(angle * round, height); };
    const std::array<glm::vec3, 4> p{a + d0 * r0, a + d1 * r0, b + d1 * r1, b + d0 * r1};
    triangle(finish, {p[0], p[1], p[2]}, {n0, n1, n1}, {uv(a0, 0.0f), uv(a1, 0.0f), uv(a1, length)});
    triangle(finish, {p[0], p[2], p[3]}, {n0, n1, n0}, {uv(a0, 0.0f), uv(a1, length), uv(a0, length)});
    if (!caps) continue;
    const auto flat = [&](glm::vec3 at) { return glm::vec2(glm::dot(at, s), glm::dot(at, t)); };
    triangle(finish, {b, p[3], p[2]}, {axis, axis, axis}, {flat(b), flat(p[3]), flat(p[2])});
    triangle(finish, {a, p[0], p[1]}, {-axis, -axis, -axis}, {flat(a), flat(p[0]), flat(p[1])});
  }
}

void Kit::lathe(uint32_t finish, glm::vec3 base, const std::vector<glm::vec2>& profile, int sides) {
  float run = 0.0f;
  for (size_t k = 0; k + 1 < profile.size(); ++k) {
    const glm::vec2 p = profile[k];
    const glm::vec2 q = profile[k + 1];
    const float length = glm::distance(p, q);
    if (length < 1e-5f) continue;
    const glm::vec2 slope = (q - p) / length;
    const float widest = std::max({p.x, q.x, 0.02f});
    for (int i = 0; i < sides; ++i) {
      const float a0 = glm::two_pi<float>() * static_cast<float>(i) / static_cast<float>(sides);
      const float a1 = glm::two_pi<float>() * static_cast<float>(i + 1) / static_cast<float>(sides);
      const glm::vec3 d0(std::cos(a0), 0.0f, std::sin(a0));
      const glm::vec3 d1(std::cos(a1), 0.0f, std::sin(a1));
      // The outside of a profile drawn upward lies to its right.
      const glm::vec3 n0 = d0 * slope.y - kUp * slope.x;
      const glm::vec3 n1 = d1 * slope.y - kUp * slope.x;
      const std::array<glm::vec3, 4> c{base + d0 * p.x + kUp * p.y, base + d1 * p.x + kUp * p.y, base + d1 * q.x + kUp * q.y, base + d0 * q.x + kUp * q.y};
      const std::array<glm::vec2, 4> uv{glm::vec2(a0 * widest, run), glm::vec2(a1 * widest, run), glm::vec2(a1 * widest, run + length), glm::vec2(a0 * widest, run + length)};
      triangle(finish, {c[0], c[1], c[2]}, {n0, n1, n1}, {uv[0], uv[1], uv[2]});
      triangle(finish, {c[0], c[2], c[3]}, {n0, n1, n0}, {uv[0], uv[2], uv[3]});
    }
    run += length;
  }
}

void Kit::ball(uint32_t finish, glm::vec3 centre, glm::vec3 radii, int sides) {
  const int rings = std::max(4, sides / 2);
  const auto at = [&](int ring, int side) {
    const float v = glm::pi<float>() * static_cast<float>(ring) / static_cast<float>(rings);
    const float u = glm::two_pi<float>() * static_cast<float>(side) / static_cast<float>(sides);
    return glm::vec3(std::sin(v) * std::cos(u), std::cos(v), std::sin(v) * std::sin(u));
  };
  for (int r = 0; r < rings; ++r) {
    for (int s = 0; s < sides; ++s) {
      const std::array<glm::vec3, 4> d{at(r, s), at(r + 1, s), at(r + 1, s + 1), at(r, s + 1)};
      const auto uv = [&](int ring, int side) { return glm::vec2(static_cast<float>(side) / static_cast<float>(sides) * glm::two_pi<float>() * radii.x, static_cast<float>(ring) / static_cast<float>(rings) * glm::pi<float>() * radii.y); };
      const auto n = [&](glm::vec3 v) { return glm::normalize(v / radii); };
      triangle(finish, {centre + d[0] * radii, centre + d[1] * radii, centre + d[2] * radii}, {n(d[0]), n(d[1]), n(d[2])}, {uv(r, s), uv(r + 1, s), uv(r + 1, s + 1)});
      triangle(finish, {centre + d[0] * radii, centre + d[2] * radii, centre + d[3] * radii}, {n(d[0]), n(d[2]), n(d[3])}, {uv(r, s), uv(r + 1, s + 1), uv(r, s + 1)});
    }
  }
}

void Kit::prism(uint32_t finish, const std::vector<glm::vec2>& outline, float y0, float y1) {
  if (outline.size() < 3) return;
  for (const auto& t : geom::triangulate(outline)) {
    const std::array<glm::vec2, 3> p{outline[t[0]], outline[t[1]], outline[t[2]]};
    triangle(finish, {glm::vec3(p[0].x, y1, p[0].y), glm::vec3(p[1].x, y1, p[1].y), glm::vec3(p[2].x, y1, p[2].y)}, {kUp, kUp, kUp}, {p[0], p[1], p[2]});
  }
  if (y1 - y0 < 1e-4f) return;
  const float turned = geom::signedArea(outline) >= 0.0f ? 1.0f : -1.0f;
  float run = 0.0f;
  for (size_t i = 0; i < outline.size(); ++i) {
    const glm::vec2 a = outline[i];
    const glm::vec2 b = outline[(i + 1) % outline.size()];
    const float length = glm::distance(a, b);
    if (length < 1e-5f) continue;
    const glm::vec2 out = glm::vec2(b.y - a.y, a.x - b.x) / length * turned;
    face(finish, {a.x, y0, a.y}, {b.x, y0, b.y}, {b.x, y1, b.y}, {a.x, y1, a.y}, {out.x, 0.0f, out.y}, {run, y0}, {run + length, y0}, {run + length, y1}, {run, y1});
    run += length;
  }
}

void Kit::underside(uint32_t finish, const std::vector<glm::vec2>& outline, float y) {
  for (const auto& t : geom::triangulate(outline)) {
    const std::array<glm::vec2, 3> p{outline[t[0]], outline[t[1]], outline[t[2]]};
    triangle(finish, {glm::vec3(p[0].x, y, p[0].y), glm::vec3(p[1].x, y, p[1].y), glm::vec3(p[2].x, y, p[2].y)}, {-kUp, -kUp, -kUp}, {p[0], p[1], p[2]});
  }
}

void Kit::add(const Kit& other) {
  const auto append = [](MeshData& into, const MeshData& from) {
    const auto base = static_cast<uint32_t>(into.vertices.size());
    into.vertices.insert(into.vertices.end(), from.vertices.begin(), from.vertices.end());
    for (const uint32_t index : from.indices) into.indices.push_back(base + index);
  };
  for (const auto& [finish, mesh] : other.meshes) append(meshes[finish], mesh);
  append(water, other.water);
  lights.insert(lights.end(), other.lights.begin(), other.lights.end());
  plants.insert(plants.end(), other.plants.begin(), other.plants.end());
}

void Kit::sheet(uint32_t finish, glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d) {
  const glm::vec3 turned = glm::cross(b - a, d - a) + glm::cross(b - c, d - c) * -1.0f;
  if (glm::dot(turned, turned) < 1e-14f) return;
  const glm::vec3 n = glm::normalize(turned);
  const float wide = glm::distance(a, b);
  const float tall = glm::distance(a, d);
  const glm::vec3 lift = n * 0.0015f;
  face(finish, a + lift, b + lift, c + lift, d + lift, n, {0.0f, 0.0f}, {wide, 0.0f}, {wide, tall}, {0.0f, tall});
  face(finish, a - lift, b - lift, c - lift, d - lift, -n, {0.0f, 0.0f}, {wide, 0.0f}, {wide, tall}, {0.0f, tall});
}

void Kit::rod(uint32_t finish, const std::vector<glm::vec3>& points, float radius, int sides) {
  for (size_t i = 0; i + 1 < points.size(); ++i) cylinder(finish, points[i], points[i + 1], radius, radius, sides, i == 0 || i + 2 == points.size());
}

void Kit::leaves(uint32_t finish, glm::vec3 lo, glm::vec3 hi, float perSquareMetre, float size, uint32_t seed) {
  const glm::vec3 d = hi - lo;
  const std::array<float, 5> area{d.y * d.z, d.y * d.z, d.x * d.y, d.x * d.y, d.x * d.z};
  uint32_t next = seed * 7919u + 17u;
  const auto roll = [&next] { return chance(next++); };
  for (size_t side = 0; side < area.size(); ++side) {
    const int count = static_cast<int>(area[side] * perSquareMetre);
    for (int i = 0; i < count; ++i) {
      const float a = roll();
      const float b = roll();
      glm::vec3 at;
      glm::vec3 n;
      if (side < 2) {
        n = {side == 0 ? -1.0f : 1.0f, 0.0f, 0.0f};
        at = {side == 0 ? lo.x : hi.x, lo.y + a * d.y, lo.z + b * d.z};
      } else if (side < 4) {
        n = {0.0f, 0.0f, side == 2 ? -1.0f : 1.0f};
        at = {lo.x + a * d.x, lo.y + b * d.y, side == 2 ? lo.z : hi.z};
      } else {
        n = kUp;
        at = {lo.x + a * d.x, hi.y, lo.z + b * d.z};
      }
      const glm::vec3 jitter = glm::vec3(roll(), roll(), roll()) - 0.5f;
      const glm::vec3 out = glm::normalize(n + jitter * 1.3f + kUp * 0.25f);
      at += n * (roll() - 0.45f) * size * 1.6f;
      const glm::vec3 seedAxis = glm::normalize(jitter + glm::vec3(0.01f, 0.02f, 0.03f));
      const glm::vec3 s = glm::normalize(glm::cross(out, std::abs(glm::dot(seedAxis, out)) > 0.95f ? across(out) : seedAxis));
      const glm::vec3 t = glm::cross(out, s);
      const float length = size * (0.7f + 0.6f * roll());
      const float width = length * 0.55f;
      const glm::vec3 tip = at + s * length * 0.5f;
      const glm::vec3 stem = at - s * length * 0.5f;
      const glm::vec3 fold = out * width * 0.16f;
      // A leaf is a kite folded along its rib, lit as part of the round hedge rather than as a flat card.
      const glm::vec3 soft = glm::normalize(out + n);
      const float shade = roll();
      for (const float turned : {1.0f, -1.0f}) {
        const glm::vec3 edge = at + t * width * 0.5f * turned - fold;
        triangle(finish, {stem, edge, tip}, {soft, soft, soft}, {glm::vec2(shade, 0.0f), glm::vec2(shade, 0.01f), glm::vec2(shade + 0.01f, 0.0f)});
      }
    }
  }
}

void Kit::pool(const std::vector<glm::vec2>& outline, float y, float depth) {
  for (const auto& t : geom::triangulate(outline)) {
    const auto base = static_cast<uint32_t>(water.vertices.size());
    std::array<glm::vec3, 3> p;
    for (int i = 0; i < 3; ++i) p[i] = {outline[t[i]].x, y, outline[t[i]].y};
    const bool flip = glm::cross(p[1] - p[0], p[2] - p[0]).y < 0.0f;
    for (const int i : {0, flip ? 2 : 1, flip ? 1 : 2}) water.vertices.push_back({world(p[i]), kUp, {depth, 0.0f}});
    water.indices.insert(water.indices.end(), {base, base + 1, base + 2});
  }
}

void Kit::light(glm::vec3 at, float intensity, float range, glm::vec3 colour) { lights.push_back({world(at), colour, intensity, range}); }

}
