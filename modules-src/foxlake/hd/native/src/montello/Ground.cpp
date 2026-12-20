#include "montello/Ground.h"

#include <algorithm>
#include <cmath>

namespace fp {

namespace {

/** How far the ground sinks under pavement (Tello sinks it 5 to 21 cm; ribbons sit a few centimetres up). */
constexpr float kPaveSink = 0.22f;

/** Splat weights for one node: R lawn, G dirt, B paving, A forest floor (meadow is the base, all zero). */
void splatOf(uint8_t cover, float canopy, float& r, float& g, float& b, float& a) {
  r = g = b = 0;
  a = saturate(canopy * 1.3f);
  switch (cover) {
    case CoverLawn: r = 1; break;
    case CoverWoods: a = std::max(a, 0.85f); break;
    case CoverMarsh: g = 0.45f; break;
    case CoverBare: g = 0.65f; break;
    case CoverLot: b = 1; break;
    case CoverField: g = 0.3f; r = 0.45f; break;
    case CoverWater: g = 0.8f; break;
    default: break;
  }
}

}

void MontelloGround::build(const MontelloMap& map) {
  map_ = &map;
  paved_.assign(size_t(map.width) * size_t(map.height), 0);
  // Mark grid nodes covered by road ribbons (walks and trails stay grass-edged and unsunk).
  for (const MRoad& road : map.roads) {
    if (road.kind == RoadKind::Walk || road.kind == RoadKind::Trail) continue;
    const float half = road.width * 0.5f + 0.6f;
    for (size_t k = 0; k + 1 < road.points.size(); ++k) {
      const Vec3 a = road.points[k], b = road.points[k + 1];
      // Skip bridge spans: the ground under a deck is not paved.
      if (a.y - map.groundAt(a.x, a.z) > 1.2f && b.y - map.groundAt(b.x, b.z) > 1.2f) continue;
      const float minX = std::min(a.x, b.x) - half, maxX = std::max(a.x, b.x) + half;
      const float minZ = std::min(a.z, b.z) - half, maxZ = std::max(a.z, b.z) + half;
      const int i0 = std::max(0, int(std::ceil((minX - map.x0) / map.cell))), i1 = std::min(map.width - 1, int(std::floor((maxX - map.x0) / map.cell)));
      const int r0 = std::max(0, int(std::ceil((minZ - map.z0) / map.cell))), r1 = std::min(map.height - 1, int(std::floor((maxZ - map.z0) / map.cell)));
      const float dx = b.x - a.x, dz = b.z - a.z, len2 = std::max(1e-6f, dx * dx + dz * dz);
      for (int r = r0; r <= r1; ++r)
        for (int i = i0; i <= i1; ++i) {
          const float px = map.x0 + float(i) * map.cell, pz = map.z0 + float(r) * map.cell;
          const float t = std::clamp(((px - a.x) * dx + (pz - a.z) * dz) / len2, 0.0f, 1.0f);
          const float ex = a.x + dx * t - px, ez = a.z + dz * t - pz;
          if (ex * ex + ez * ez <= half * half) paved_[size_t(r) * size_t(map.width) + size_t(i)] = 1;
        }
    }
  }
}

void MontelloGround::range(float x0, float z0, float size, float& lo, float& hi) const {
  const MontelloMap& m = *map_;
  lo = 1e9f;
  hi = -1e9f;
  const int i0 = int(std::floor((x0 - m.x0) / m.cell)), i1 = int(std::ceil((x0 + size - m.x0) / m.cell));
  const int r0 = int(std::floor((z0 - m.z0) / m.cell)), r1 = int(std::ceil((z0 + size - m.z0) / m.cell));
  const int stride = std::max(1, (i1 - i0) / 16);
  for (int r = r0; r <= r1; r += stride)
    for (int i = i0; i <= i1; i += stride) {
      const float h = m.groundNode(i, r);
      lo = std::min(lo, h);
      hi = std::max(hi, std::max(h, m.waterNode(i, r)));
    }
}

void MontelloGround::terrainMesh(float x0, float z0, float size, int step, Mesh& out) const {
  const MontelloMap& m = *map_;
  const int ci0 = int(std::lround((x0 - m.x0) / m.cell)), cr0 = int(std::lround((z0 - m.z0) / m.cell));
  const int cells = int(std::lround(size / m.cell));
  const int n = cells / step;
  const float spacing = m.cell * float(step);
  const size_t first = out.vertices.size();
  // Heights on the grid plus a one-step border for normals.
  const int g = n + 3;
  std::vector<float> H(size_t(g) * size_t(g));
  auto height = [&](int i, int r) {
    float h = m.groundNode(i, r);
    if (paved(i, r)) h -= kPaveSink;
    return h;
  };
  for (int k = 0; k < g; ++k)
    for (int j = 0; j < g; ++j) H[size_t(k) * size_t(g) + size_t(j)] = height(ci0 + (j - 1) * step, cr0 + (k - 1) * step);
  auto at = [&](int j, int k) { return H[size_t(k + 1) * size_t(g) + size_t(j + 1)]; };
  for (int k = 0; k <= n; ++k)
    for (int j = 0; j <= n; ++j) {
      const int i = ci0 + j * step, r = cr0 + k * step;
      const float x = m.x0 + float(i) * m.cell, z = m.z0 + float(r) * m.cell;
      const Vec3 nrm = normalize(Vec3{at(j - 1, k) - at(j + 1, k), 2 * spacing, at(j, k - 1) - at(j, k + 1)});
      // Splat from the node's own cover; coarser levels average a 3x3 neighbourhood so fields don't shimmer.
      float sr = 0, sg = 0, sb = 0, sa = 0;
      const int reach = step > 1 ? 1 : 0;
      int count = 0;
      for (int dz = -reach; dz <= reach; ++dz)
        for (int dx = -reach; dx <= reach; ++dx) {
          float a, b, c, d;
          splatOf(m.coverNode(i + dx * step / 2, r + dz * step / 2), m.canopyNode(i + dx * step / 2, r + dz * step / 2), a, b, c, d);
          sr += a; sg += b; sb += c; sa += d;
          ++count;
        }
      const float inv = 1.0f / float(count);
      // Packed linear (the terrain shader reads the weights straight from the vertex colour).
      const uint32_t color = uint32_t(std::lround(saturate(sr * inv) * 255)) | uint32_t(std::lround(saturate(sg * inv) * 255)) << 8 |
                             uint32_t(std::lround(saturate(sb * inv) * 255)) << 16 | uint32_t(std::lround(saturate(sa * inv) * 255)) << 24;
      out.vertex({x, at(j, k), z}, nrm, {x, z}, color, MatTerrain);
    }
  const uint32_t row = uint32_t(n + 1);
  for (int k = 0; k < n; ++k)
    for (int j = 0; j < n; ++j) {
      const uint32_t a = uint32_t(first) + uint32_t(k) * row + uint32_t(j);
      // Counter-clockwise seen from above (+y): a, a+row, a+row+1, a+1 with z growing along rows.
      out.tri(a, a + row, a + 1);
      out.tri(a + 1, a + row, a + row + 1);
    }
  // Skirts hide cracks between neighbours at other levels.
  const float drop = 1.0f + spacing * 0.25f;
  auto skirt = [&](uint32_t va, uint32_t vb, Vec3 outward) {
    const Vertex A = out.vertices[va], B = out.vertices[vb];
    const uint32_t a2 = out.vertex({A.px, A.py - drop, A.pz}, outward, {A.u, A.v}, A.color, MatTerrain);
    const uint32_t b2 = out.vertex({B.px, B.py - drop, B.pz}, outward, {B.u, B.v}, B.color, MatTerrain);
    const Vec3 pa{A.px, A.py, A.pz}, pb{B.px, B.py, B.pz}, pa2{A.px, A.py - drop, A.pz};
    if (dot(cross(pb - pa, pa2 - pa), outward) >= 0) out.tri(va, vb, a2), out.tri(vb, b2, a2);
    else out.tri(va, a2, vb), out.tri(vb, a2, b2);
  };
  const uint32_t base = uint32_t(first);
  for (int j = 0; j < n; ++j) {
    skirt(base + uint32_t(j), base + uint32_t(j + 1), {0, 0, -1});
    skirt(base + uint32_t(n) * row + uint32_t(j), base + uint32_t(n) * row + uint32_t(j + 1), {0, 0, 1});
    skirt(base + uint32_t(j) * row, base + uint32_t(j + 1) * row, {-1, 0, 0});
    skirt(base + uint32_t(j) * row + uint32_t(n), base + uint32_t(j + 1) * row + uint32_t(n), {1, 0, 0});
  }
}

void MontelloGround::waterMesh(float x0, float z0, float size, int step, Mesh& out) const {
  const MontelloMap& m = *map_;
  const int ci0 = int(std::lround((x0 - m.x0) / m.cell)), cr0 = int(std::lround((z0 - m.z0) / m.cell));
  const int n = int(std::lround(size / m.cell)) / step;
  const float spacing = m.cell * float(step);
  const uint32_t white = packColor({1, 1, 1});
  for (int k = 0; k < n; ++k) {
    int j = 0;
    while (j < n) {
      const int i = ci0 + j * step, r = cr0 + k * step;
      float w00 = m.waterNode(i, r), w10 = m.waterNode(i + step, r), w01 = m.waterNode(i, r + step), w11 = m.waterNode(i + step, r + step);
      // A cell with any wet corner carries the surface on to its dry corners at the wettest level, so the terrain,
      // not the grid, draws the shoreline.
      const float top = std::max({w00, w10, w01, w11});
      if (top == 0) { ++j; continue; }
      if (w00 == 0) w00 = top;
      if (w10 == 0) w10 = top;
      if (w01 == 0) w01 = top;
      if (w11 == 0) w11 = top;
      // Only cells where the water is above at least one corner of the bed.
      const float g = std::min({m.groundNode(i, r), m.groundNode(i + step, r), m.groundNode(i, r + step), m.groundNode(i + step, r + step)});
      if (top <= g) { ++j; continue; }
      // Merge a run of flat cells (same level at every corner) into one quad.
      int end = j + 1;
      const bool flat = std::fabs(w00 - w10) < 0.005f && std::fabs(w00 - w01) < 0.005f && std::fabs(w00 - w11) < 0.005f;
      if (flat) {
        while (end < n) {
          const int ii = ci0 + end * step;
          const float a = m.waterNode(ii + step, r), b = m.waterNode(ii + step, r + step);
          if (std::fabs(a - w00) > 0.005f || std::fabs(b - w00) > 0.005f) break;
          if (std::min(m.groundNode(ii + step, r), m.groundNode(ii + step, r + step)) > w00) break;
          ++end;
        }
      }
      const float xa = m.x0 + float(i) * m.cell, xb = xa + spacing * float(end - j);
      const float za = m.z0 + float(r) * m.cell, zb = za + spacing;
      const float e10 = flat ? w00 : w10, e11 = flat ? w00 : w11;
      const Vec3 up{0, 1, 0};
      const uint32_t a = out.vertex({xa, w00, za}, up, {xa, za}, white, MatWater);
      const uint32_t b = out.vertex({xb, e10, za}, up, {xb, za}, white, MatWater);
      const uint32_t c = out.vertex({xb, e11, zb}, up, {xb, zb}, white, MatWater);
      const uint32_t d = out.vertex({xa, w01, zb}, up, {xa, zb}, white, MatWater);
      out.tri(a, d, b);
      out.tri(b, d, c);
      j = end;
    }
  }
}

}
