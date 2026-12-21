#include "doc/Terrain.h"

#include <algorithm>
#include <cmath>
#include <vector>

namespace hb::doc {

namespace {

float mm(float value) { return std::round(value * 1000.0f) / 1000.0f; }

float clampGrade(float value) { return std::isfinite(value) ? mm(std::clamp(value, kMinGrade, kMaxGrade)) : 0.0f; }

bool finite2(glm::vec2 v) { return std::isfinite(v.x) && std::isfinite(v.y); }

/** Full weight at the centre, easing to nothing at the brush's edge. */
float falloff(float distance, float radius) {
  const float t = distance / radius;
  if (t >= 1.0f) return 0.0f;
  const float s = 1.0f - t * t;
  return s * s;
}

/** Full weight over most of the brush, with a soft rim: for levelling pads and paths. */
float plateau(float distance, float radius) {
  const float t = std::clamp((1.0f - distance / radius) * 2.5f, 0.0f, 1.0f);
  return t * t * (3.0f - 2.0f * t);
}

float sampleAt(const Terrain& terrain, uint32_t column, uint32_t row) { return terrain.heights[static_cast<size_t>(row) * terrain.columns + column]; }

bool allZero(const std::vector<float>& heights) {
  return std::all_of(heights.begin(), heights.end(), [](float h) { return h == 0.0f; });
}

}

TerrainGrid terrainGrid(const Lot& lot) {
  TerrainGrid grid;
  const float span = std::max(lot.width, lot.depth);
  const float wanted = span / static_cast<float>(kMaxTerrainSamples - 1);
  grid.cell = std::max(kTerrainCell, std::ceil(wanted * 4.0f - 1e-4f) / 4.0f);
  grid.columns = std::clamp(static_cast<uint32_t>(std::ceil(lot.width / grid.cell - 1e-4f)) + 1u, 2u, kMaxTerrainSamples);
  grid.rows = std::clamp(static_cast<uint32_t>(std::ceil(lot.depth / grid.cell - 1e-4f)) + 1u, 2u, kMaxTerrainSamples);
  grid.origin = glm::vec2(-lot.width * 0.5f, -lot.depth * 0.5f);
  return grid;
}

bool sanitizeTerrain(Lot& lot) {
  Terrain& terrain = lot.terrain;
  if (terrain.heights.empty()) {
    const bool changed = terrain.columns != 0 || terrain.rows != 0;
    terrain = Terrain{};
    return changed;
  }
  const TerrainGrid grid = terrainGrid(lot);
  if (terrain.columns != grid.columns || terrain.rows != grid.rows || terrain.heights.size() != static_cast<size_t>(grid.columns) * grid.rows) {
    terrain = Terrain{};
    return true;
  }
  bool changed = false;
  for (float& height : terrain.heights) {
    const float clean = clampGrade(height);
    if (clean != height) changed = true;
    height = clean;
  }
  if (allZero(terrain.heights)) {
    terrain = Terrain{};
    return changed;
  }
  return changed;
}

void sanitizeLawn(Lawn& lawn) {
  if (static_cast<uint32_t>(lawn.pattern) >= kLawnPatternCount) lawn.pattern = LawnPattern::Stripes;
  lawn.length = std::isfinite(lawn.length) ? mm(std::clamp(lawn.length, kMinGrassLength, kMaxGrassLength)) : Lawn{}.length;
  lawn.stripe = std::isfinite(lawn.stripe) ? mm(std::clamp(lawn.stripe, kMinStripe, kMaxStripe)) : Lawn{}.stripe;
  float angle = std::isfinite(lawn.angle) ? std::fmod(lawn.angle, 180.0f) : 0.0f;
  if (angle > 90.0f) angle -= 180.0f;
  if (angle <= -90.0f) angle += 180.0f;
  lawn.angle = std::round(angle * 10.0f) / 10.0f;
  if (lawn.angle <= -90.0f) lawn.angle = 90.0f;
}

static float cellHeight(float h00, float h10, float h01, float h11, float fx, float fz) {
  // The same two triangles the ground mesh draws: split along the diagonal that bends least.
  if (splitsMainDiagonal(h00, h10, h01, h11)) {
    if (fx >= fz) return h00 + fx * (h10 - h00) + fz * (h11 - h10);
    return h00 + fz * (h01 - h00) + fx * (h11 - h01);
  }
  if (fx + fz <= 1.0f) return h00 + fx * (h10 - h00) + fz * (h01 - h00);
  return h11 + (1.0f - fx) * (h01 - h11) + (1.0f - fz) * (h10 - h11);
}

float groundHeight(const Lot& lot, glm::vec2 point) {
  const Terrain& terrain = lot.terrain;
  if (terrain.flat() || !finite2(point)) return 0.0f;
  const TerrainGrid grid = terrainGrid(lot);
  if (terrain.columns != grid.columns || terrain.rows != grid.rows) return 0.0f;
  const glm::vec2 last(static_cast<float>(grid.columns - 1), static_cast<float>(grid.rows - 1));
  const glm::vec2 inside = glm::clamp(point, grid.origin, grid.origin + last * grid.cell);
  const glm::vec2 local = glm::clamp((inside - grid.origin) / grid.cell, glm::vec2(0.0f), last);
  const uint32_t c0 = std::min(static_cast<uint32_t>(local.x), grid.columns - 2);
  const uint32_t r0 = std::min(static_cast<uint32_t>(local.y), grid.rows - 2);
  const float fx = local.x - static_cast<float>(c0);
  const float fz = local.y - static_cast<float>(r0);
  const float height = cellHeight(sampleAt(terrain, c0, r0), sampleAt(terrain, c0 + 1, r0), sampleAt(terrain, c0, r0 + 1),
    sampleAt(terrain, c0 + 1, r0 + 1), fx, fz);
  const float outside = glm::length(point - inside);
  if (outside <= 0.0f) return height;
  const float t = std::clamp(outside / kTerrainMargin, 0.0f, 1.0f);
  return height * (1.0f - t * t * (3.0f - 2.0f * t));
}

glm::vec2 groundRange(const Lot& lot) {
  glm::vec2 range(0.0f);
  for (const float height : lot.terrain.heights) range = glm::vec2(std::min(range.x, height), std::max(range.y, height));
  return range;
}

bool grade(Lot& lot, const GradeStroke& requested) {
  GradeStroke stroke = requested;
  if (static_cast<uint32_t>(stroke.mode) >= kGradeModeCount || !finite2(stroke.from) || !finite2(stroke.to) || !std::isfinite(stroke.radius) ||
      !std::isfinite(stroke.strength) || !std::isfinite(stroke.fromHeight) || !std::isfinite(stroke.toHeight)) {
    return false;
  }
  stroke.radius = std::clamp(stroke.radius, kMinBrush, kMaxBrush);
  stroke.strength = std::clamp(stroke.strength, 0.0f, 1.0f);
  stroke.fromHeight = std::clamp(stroke.fromHeight, kMinGrade, kMaxGrade);
  stroke.toHeight = std::clamp(stroke.toHeight, kMinGrade, kMaxGrade);
  if (stroke.strength <= 0.0f && stroke.mode != GradeMode::Level && stroke.mode != GradeMode::Slope) return false;
  const glm::vec2 path = stroke.to - stroke.from;
  const float pathLength = glm::length(path);
  if (stroke.mode == GradeMode::Slope && pathLength < 0.05f) return false;

  const TerrainGrid grid = terrainGrid(lot);
  // A brush always reaches the nearest sample, however coarse the grid of a large lot.
  stroke.radius = std::max(stroke.radius, grid.cell * 0.75f);
  // A dab that cannot reach the grid changes nothing, and costs nothing.
  {
    glm::vec2 reachLo = stroke.to - glm::vec2(stroke.radius);
    glm::vec2 reachHi = stroke.to + glm::vec2(stroke.radius);
    if (stroke.mode == GradeMode::Slope) {
      reachLo = glm::min(reachLo, stroke.from - glm::vec2(stroke.radius));
      reachHi = glm::max(reachHi, stroke.from + glm::vec2(stroke.radius));
    }
    const glm::vec2 gridHi = grid.origin + glm::vec2(static_cast<float>(grid.columns - 1), static_cast<float>(grid.rows - 1)) * grid.cell;
    if (reachHi.x < grid.origin.x || reachHi.y < grid.origin.y || reachLo.x > gridHi.x || reachLo.y > gridHi.y) return false;
  }
  Terrain next = lot.terrain;
  if (next.flat()) {
    next.columns = grid.columns;
    next.rows = grid.rows;
    next.heights.assign(static_cast<size_t>(grid.columns) * grid.rows, 0.0f);
  }
  const std::vector<float> source = next.heights;

  glm::vec2 lo = stroke.to - glm::vec2(stroke.radius);
  glm::vec2 hi = stroke.to + glm::vec2(stroke.radius);
  if (stroke.mode == GradeMode::Slope) {
    lo = glm::min(lo, stroke.from - glm::vec2(stroke.radius));
    hi = glm::max(hi, stroke.from + glm::vec2(stroke.radius));
  }
  const auto column = [&grid](float x) { return std::clamp(static_cast<int>(std::floor((x - grid.origin.x) / grid.cell)), 0, static_cast<int>(grid.columns) - 1); };
  const auto row = [&grid](float z) { return std::clamp(static_cast<int>(std::floor((z - grid.origin.y) / grid.cell)), 0, static_cast<int>(grid.rows) - 1); };
  const int c0 = column(lo.x);
  const int c1 = std::min(column(hi.x) + 1, static_cast<int>(grid.columns) - 1);
  const int r0 = row(lo.y);
  const int r1 = std::min(row(hi.y) + 1, static_cast<int>(grid.rows) - 1);

  bool changed = false;
  // The sample a dab most wants to move, and how far it could go: a dab too gentle to move any sample a whole
  // millimetre still moves that one, so a small brush on a coarse grid always makes progress.
  size_t keenest = source.size();
  float keenestWant = 0.0f;
  float keenestRoom = 0.0f;
  for (int r = r0; r <= r1; ++r) {
    for (int c = c0; c <= c1; ++c) {
      const glm::vec2 point = grid.origin + glm::vec2(static_cast<float>(c), static_cast<float>(r)) * grid.cell;
      const size_t index = static_cast<size_t>(r) * grid.columns + static_cast<size_t>(c);
      const float height = source[index];
      float result = height;
      switch (stroke.mode) {
        case GradeMode::Raise:
        case GradeMode::Lower: {
          const float amount = 0.1f * stroke.strength * falloff(glm::length(point - stroke.to), stroke.radius);
          result = height + (stroke.mode == GradeMode::Raise ? amount : -amount);
          break;
        }
        case GradeMode::Flatten:
          result = height + (stroke.fromHeight - height) * stroke.strength * falloff(glm::length(point - stroke.to), stroke.radius);
          break;
        case GradeMode::Level:
          result = height + (stroke.fromHeight - height) * plateau(glm::length(point - stroke.to), stroke.radius);
          break;
        case GradeMode::Smooth: {
          const float weight = stroke.strength * falloff(glm::length(point - stroke.to), stroke.radius);
          if (weight <= 0.0f) break;
          float sum = 0.0f;
          float count = 0.0f;
          for (int dr = -1; dr <= 1; ++dr) {
            for (int dc = -1; dc <= 1; ++dc) {
              const int rr = r + dr;
              const int cc = c + dc;
              if (rr < 0 || cc < 0 || rr >= static_cast<int>(grid.rows) || cc >= static_cast<int>(grid.columns)) continue;
              const float w = dr == 0 && dc == 0 ? 2.0f : 1.0f;
              sum += source[static_cast<size_t>(rr) * grid.columns + static_cast<size_t>(cc)] * w;
              count += w;
            }
          }
          result = height + (sum / count - height) * weight;
          break;
        }
        case GradeMode::Slope: {
          const float along = std::clamp(glm::dot(point - stroke.from, path) / (pathLength * pathLength), 0.0f, 1.0f);
          const float distance = glm::length(point - (stroke.from + path * along));
          const float target = stroke.fromHeight + (stroke.toHeight - stroke.fromHeight) * along;
          result = height + (target - height) * plateau(distance, stroke.radius);
          break;
        }
      }
      if (stroke.mode != GradeMode::Level && stroke.mode != GradeMode::Slope && std::isfinite(result) &&
          std::abs(result - height) > std::abs(keenestWant)) {
        keenest = index;
        keenestWant = result - height;
        keenestRoom = stroke.mode == GradeMode::Flatten ? stroke.fromHeight - height
          : stroke.mode == GradeMode::Smooth ? (keenestWant / std::max(stroke.strength * falloff(glm::length(point - stroke.to), stroke.radius), 1e-6f))
          : keenestWant * 1e6f;
      }
      result = clampGrade(result);
      if (result != height) {
        next.heights[index] = result;
        changed = true;
      }
    }
  }
  if (!changed && keenest < source.size() && std::abs(keenestRoom) >= 0.001f - 1e-6f) {
    const float nudged = clampGrade(source[keenest] + (keenestWant > 0.0f ? 0.001f : -0.001f));
    if (nudged != source[keenest]) {
      next.heights[keenest] = nudged;
      changed = true;
    }
  }
  if (!changed) return false;
  if (allZero(next.heights)) next = Terrain{};
  if (next == lot.terrain) return false;
  lot.terrain = std::move(next);
  return true;
}

namespace {

/** Grid lines along one axis: the lot's samples, then steps that widen through the margin, then the horizon. */
std::vector<float> lines(float origin, float cell, uint32_t samples) {
  constexpr float kHorizon = 4000.0f;
  std::vector<float> out;
  std::vector<float> before;
  float step = cell;
  for (float d = step; d < kTerrainMargin + 1e-3f; d += step) {
    before.push_back(origin - d);
    step = std::min(step * 1.3f, 4.0f);
  }
  out.push_back(-kHorizon);
  if (before.empty() || before.back() > origin - kTerrainMargin) before.push_back(origin - kTerrainMargin);
  for (auto it = before.rbegin(); it != before.rend(); ++it) out.push_back(*it);
  for (uint32_t i = 0; i < samples; ++i) out.push_back(origin + static_cast<float>(i) * cell);
  const float last = out.back();
  step = cell;
  float d = step;
  while (last + d < last + kTerrainMargin - 1e-3f) {
    out.push_back(last + d);
    step = std::min(step * 1.3f, 4.0f);
    d += step;
  }
  out.push_back(last + kTerrainMargin);
  out.push_back(kHorizon);
  return out;
}

}

GroundLines groundLines(const Lot& lot) {
  const TerrainGrid grid = terrainGrid(lot);
  return {lines(grid.origin.x, grid.cell, grid.columns), lines(grid.origin.y, grid.cell, grid.rows)};
}

MeshData groundMesh(const Lot& lot) {
  MeshData mesh;
  constexpr float kUvMetres = 2.0f;
  const glm::vec3 up(0.0f, 1.0f, 0.0f);
  if (lot.terrain.flat()) {
    constexpr float h = 4000.0f;
    mesh.vertices = {
      {{-h, 0.0f, -h}, up, {-h / kUvMetres, -h / kUvMetres}},
      {{h, 0.0f, -h}, up, {h / kUvMetres, -h / kUvMetres}},
      {{h, 0.0f, h}, up, {h / kUvMetres, h / kUvMetres}},
      {{-h, 0.0f, h}, up, {-h / kUvMetres, h / kUvMetres}},
    };
    mesh.indices = {0, 2, 1, 0, 3, 2};
    return mesh;
  }
  const TerrainGrid grid = terrainGrid(lot);
  const GroundLines lines = groundLines(lot);
  const std::vector<float>& xs = lines.xs;
  const std::vector<float>& zs = lines.zs;
  const float e = grid.cell * 0.5f;
  mesh.vertices.reserve(xs.size() * zs.size());
  for (const float z : zs) {
    for (const float x : xs) {
      const float y = groundHeight(lot, {x, z});
      const float dx = groundHeight(lot, {x + e, z}) - groundHeight(lot, {x - e, z});
      const float dz = groundHeight(lot, {x, z + e}) - groundHeight(lot, {x, z - e});
      mesh.vertices.push_back({{x, y, z}, glm::normalize(glm::vec3(-dx, 2.0f * e, -dz)), {x / kUvMetres, z / kUvMetres}});
    }
  }
  const uint32_t width = static_cast<uint32_t>(xs.size());
  mesh.indices.reserve((xs.size() - 1) * (zs.size() - 1) * 6);
  for (uint32_t r = 0; r + 1 < zs.size(); ++r) {
    for (uint32_t c = 0; c + 1 < width; ++c) {
      const uint32_t a = r * width + c;
      const uint32_t b = a + 1;
      const uint32_t d = a + width;
      const uint32_t f = d + 1;
      // Split each quad along the diagonal that bends least, so ridges and valleys keep their shape.
      if (splitsMainDiagonal(mesh.vertices[a].position.y, mesh.vertices[b].position.y, mesh.vertices[d].position.y, mesh.vertices[f].position.y)) mesh.indices.insert(mesh.indices.end(), {a, d, f, a, f, b});
      else mesh.indices.insert(mesh.indices.end(), {a, d, b, b, d, f});
    }
  }
  return mesh;
}

HeightMap groundHeightMap(const Lot& lot) {
  HeightMap map;
  if (lot.terrain.flat()) return map;
  const TerrainGrid grid = terrainGrid(lot);
  const uint32_t margin = static_cast<uint32_t>(std::ceil(kTerrainMargin / grid.cell)) + 1;
  map.cell = grid.cell;
  map.origin = grid.origin - glm::vec2(static_cast<float>(margin) * grid.cell);
  map.columns = grid.columns + 2 * margin;
  map.rows = grid.rows + 2 * margin;
  map.heights.resize(static_cast<size_t>(map.columns) * map.rows);
  for (uint32_t r = 0; r < map.rows; ++r) {
    for (uint32_t c = 0; c < map.columns; ++c) {
      const glm::vec2 point = map.origin + glm::vec2(static_cast<float>(c), static_cast<float>(r)) * map.cell;
      map.heights[static_cast<size_t>(r) * map.columns + c] = groundHeight(lot, point);
    }
  }
  return map;
}

DigMap excavation(const Lot& lot, const std::vector<arch::Room>& rooms, const std::vector<DigWall>& walls,
  const std::vector<std::vector<glm::vec2>>& pools) {
  DigMap map;
  bool any = false;
  for (const arch::Room& room : rooms) any = any || (room.level == 0 && room.polygon.size() >= 3);
  for (const auto& pool : pools) any = any || pool.size() >= 3;
  if (!any) return map;
  // The lot and a metre round it, and every pool (whose coping may reach past the lot's edge).
  glm::vec2 lo = glm::vec2(-lot.width * 0.5f, -lot.depth * 0.5f) - glm::vec2(1.0f);
  glm::vec2 hi = glm::vec2(lot.width * 0.5f, lot.depth * 0.5f) + glm::vec2(1.0f);
  for (const auto& pool : pools) {
    for (const glm::vec2& p : pool) {
      lo = glm::min(lo, p - glm::vec2(0.5f));
      hi = glm::max(hi, p + glm::vec2(0.5f));
    }
  }
  map.min = lo;
  map.size = hi - lo;
  map.width = std::clamp(static_cast<uint32_t>(std::ceil(map.size.x / kDigTexel)), 1u, kMaxDigTexels);
  map.height = std::clamp(static_cast<uint32_t>(std::ceil(map.size.y / kDigTexel)), 1u, kMaxDigTexels);
  map.texels.assign(static_cast<size_t>(map.width) * map.height, 0);
  const glm::vec2 texel = map.size / glm::vec2(static_cast<float>(map.width), static_cast<float>(map.height));
  constexpr float kSeam = 0.02f;
  const auto fill = [&](glm::vec2 lo, glm::vec2 hi, const auto& covered) {
    const int x0 = std::max(0, static_cast<int>(std::floor((lo.x - map.min.x) / texel.x)));
    const int x1 = std::min(static_cast<int>(map.width) - 1, static_cast<int>(std::ceil((hi.x - map.min.x) / texel.x)));
    const int y0 = std::max(0, static_cast<int>(std::floor((lo.y - map.min.y) / texel.y)));
    const int y1 = std::min(static_cast<int>(map.height) - 1, static_cast<int>(std::ceil((hi.y - map.min.y) / texel.y)));
    for (int y = y0; y <= y1; ++y) {
      for (int x = x0; x <= x1; ++x) {
        uint8_t& out = map.texels[static_cast<size_t>(y) * map.width + static_cast<size_t>(x)];
        if (out) continue;
        if (covered(map.min + (glm::vec2(static_cast<float>(x), static_cast<float>(y)) + 0.5f) * texel)) out = kDigRoom;
      }
    }
  };
  const auto segmentDistance = [](glm::vec2 p, glm::vec2 a, glm::vec2 b) {
    const glm::vec2 ab = b - a;
    const float t = std::clamp(glm::dot(p - a, ab) / std::max(glm::dot(ab, ab), 1e-8f), 0.0f, 1.0f);
    return glm::length(p - (a + ab * t));
  };
  for (const arch::Room& room : rooms) {
    if (room.level != 0 || room.polygon.size() < 3) continue;
    glm::vec2 lo = room.polygon.front();
    glm::vec2 hi = lo;
    for (const glm::vec2& p : room.polygon) {
      lo = glm::min(lo, p);
      hi = glm::max(hi, p);
    }
    fill(lo - glm::vec2(kSeam), hi + glm::vec2(kSeam), [&](glm::vec2 p) {
      bool inside = false;
      float nearest = 1e9f;
      const size_t n = room.polygon.size();
      for (size_t i = 0, j = n - 1; i < n; j = i++) {
        const glm::vec2 a = room.polygon[i];
        const glm::vec2 b = room.polygon[j];
        if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
        nearest = std::min(nearest, segmentDistance(p, a, b));
      }
      return inside || nearest <= kSeam;
    });
  }
  // Each wall digs only its own footprint, and only along a stretch that bounds a room: freestanding walls, and a
  // wall's run past the room, stand on the ground.
  const auto nearRoom = [&rooms, &segmentDistance](glm::vec2 p, float tolerance) {
    for (const arch::Room& room : rooms) {
      if (room.level != 0 || room.polygon.size() < 3) continue;
      const size_t n = room.polygon.size();
      for (size_t i = 0, j = n - 1; i < n; j = i++) {
        if (segmentDistance(p, room.polygon[i], room.polygon[j]) <= tolerance) return true;
      }
    }
    return false;
  };
  for (const DigWall& wall : walls) {
    const float reach = std::max(wall.half, 0.0f) + kSeam;
    const glm::vec2 along = wall.b - wall.a;
    const float lengthSquared = std::max(glm::dot(along, along), 1e-8f);
    fill(glm::min(wall.a, wall.b) - glm::vec2(reach), glm::max(wall.a, wall.b) + glm::vec2(reach), [&](glm::vec2 p) {
      if (segmentDistance(p, wall.a, wall.b) > reach) return false;
      const glm::vec2 centre = wall.a + along * std::clamp(glm::dot(p - wall.a, along) / lengthSquared, 0.0f, 1.0f);
      return nearRoom(centre, reach);
    });
  }
  for (const auto& pool : pools) {
    if (pool.size() < 3) continue;
    glm::vec2 lo = pool.front();
    glm::vec2 hi = lo;
    for (const glm::vec2& p : pool) {
      lo = glm::min(lo, p);
      hi = glm::max(hi, p);
    }
    const int x0 = std::max(0, static_cast<int>(std::floor((lo.x - map.min.x) / texel.x)));
    const int x1 = std::min(static_cast<int>(map.width) - 1, static_cast<int>(std::ceil((hi.x - map.min.x) / texel.x)));
    const int y0 = std::max(0, static_cast<int>(std::floor((lo.y - map.min.y) / texel.y)));
    const int y1 = std::min(static_cast<int>(map.height) - 1, static_cast<int>(std::ceil((hi.y - map.min.y) / texel.y)));
    const size_t n = pool.size();
    for (int y = y0; y <= y1; ++y) {
      for (int x = x0; x <= x1; ++x) {
        uint8_t& out = map.texels[static_cast<size_t>(y) * map.width + static_cast<size_t>(x)];
        if (out) continue;
        const glm::vec2 p = map.min + (glm::vec2(static_cast<float>(x), static_cast<float>(y)) + 0.5f) * texel;
        bool inside = false;
        for (size_t i = 0, j = n - 1; i < n; j = i++) {
          const glm::vec2 a = pool[i];
          const glm::vec2 b = pool[j];
          if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
        }
        if (inside) out = kDigPool;
      }
    }
  }
  return map;
}

uint8_t digAt(const DigMap& map, glm::vec2 point) {
  if (map.texels.size() != static_cast<size_t>(map.width) * map.height || map.size.x <= 0.0f || map.size.y <= 0.0f) return 0;
  const glm::vec2 uv = (point - map.min) / map.size;
  if (!(uv.x >= 0.0f && uv.y >= 0.0f && uv.x < 1.0f && uv.y < 1.0f)) return 0;
  const uint32_t x = std::min(static_cast<uint32_t>(uv.x * static_cast<float>(map.width)), map.width - 1);
  const uint32_t y = std::min(static_cast<uint32_t>(uv.y * static_cast<float>(map.height)), map.height - 1);
  return map.texels[static_cast<size_t>(y) * map.width + x];
}

bool dugOut(const DigMap& map, glm::vec2 point) { return digAt(map, point) != 0; }

std::string_view lawnPatternKey(LawnPattern pattern) {
  switch (pattern) {
    case LawnPattern::Plain: return "plain";
    case LawnPattern::Stripes: return "stripes";
    case LawnPattern::Diamonds: return "diamonds";
    case LawnPattern::Checker: return "checker";
  }
  return "stripes";
}

std::optional<LawnPattern> lawnPatternFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kLawnPatternCount; ++i) {
    if (lawnPatternKey(static_cast<LawnPattern>(i)) == key) return static_cast<LawnPattern>(i);
  }
  return std::nullopt;
}

}
