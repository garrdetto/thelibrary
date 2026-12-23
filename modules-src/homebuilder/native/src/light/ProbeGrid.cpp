#include "light/ProbeGrid.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <unordered_map>

#include <glm/gtc/constants.hpp>

namespace hb::light {

namespace {

constexpr uint32_t kRays = 80;
constexpr uint32_t kBounces = 4;
constexpr uint32_t kMaxProbes = 12000;
constexpr uint32_t kMaxMapEdge = 384;
constexpr int kPaneRays = 3;
constexpr int kSpotRays = 4;
constexpr float kReach = 60.0f;
constexpr float kPi = glm::pi<float>();
constexpr float kLift = 0.01f;
constexpr glm::vec3 kLuminance(0.2126f, 0.7152f, 0.0722f);
/** Finishes from here on are lamp lenses and water (deck::kLampFinish and its neighbours), which stop no light. */
constexpr uint32_t kGlowing = 0xFFFFFFF0u;

/** Directions spread evenly over the sphere, turned by an angle of the point's own. */
glm::vec3 sphereDirection(uint32_t i, uint32_t count, float turn) {
  const float y = 1.0f - (2.0f * static_cast<float>(i) + 1.0f) / static_cast<float>(count);
  const float r = std::sqrt(std::max(1.0f - y * y, 0.0f));
  const float a = static_cast<float>(i) * 2.39996323f + turn;
  return {r * std::cos(a), y, r * std::sin(a)};
}

float hash(uint32_t v) {
  v = v * 747796405u + 2891336453u;
  v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  return static_cast<float>(((v >> 22u) ^ v) >> 8u) / 16777216.0f;
}

}

glm::vec3 Probe::facing(glm::vec3 n) const {
  // A curve through the same mean that never goes negative beside a bright window (Hazel's reconstruction for Geomerics).
  const auto one = [&](const glm::vec4& c) {
    const glm::vec3 lean(c.y, c.z, c.w);
    const float length = glm::length(lean);
    if (c.x < 1e-7f || length < 1e-7f) return c.x;
    const float ratio = std::min(length / c.x, 1.0f);
    const float q = 0.5f + 0.5f * glm::dot(lean, n) / length;
    const float p = 1.0f + 2.0f * ratio;
    const float a = (1.0f - ratio) / (1.0f + ratio);
    return c.x * (a + (1.0f - a) * (p + 1.0f) * std::pow(std::max(q, 0.0f), p));
  };
  return {one(r), one(g), one(b)};
}

void Probe::add(glm::vec3 radiance, glm::vec3 direction, float share) {
  const glm::vec4 basis(1.0f, direction);
  r += basis * (radiance.r * share);
  g += basis * (radiance.g * share);
  b += basis * (radiance.b * share);
}

glm::vec3 ProbeGrid::outside(glm::vec3 direction) const {
  if (direction.y < 0.0f) return daylight_.groundRadiance;
  // Skies are brighter toward the horizon than overhead.
  return daylight_.skyIrradiance / kPi * (1.25f - 0.4f * direction.y);
}

void ProbeGrid::makeMap(const arch::Model& model) {
  glm::vec2 lo(1e9f);
  glm::vec2 hi(-1e9f);
  for (const arch::Room& room : rooms_) {
    for (const glm::vec2& p : room.polygon) {
      lo = glm::min(lo, p);
      hi = glm::max(hi, p);
    }
  }
  map_ = RoomMap{};
  for (uint32_t level = 0; level < RoomMap::kLayers; ++level) map_.floors[level] = doc::levelElevation(level);
  if (rooms_.empty()) {
    map_.texels.assign(RoomMap::kLayers * 2, 0);
    return;
  }
  lo -= glm::vec2(0.2f);
  hi += glm::vec2(0.2f);
  const glm::vec2 extent = hi - lo;
  map_.texel = std::max(0.06f, std::max(extent.x, extent.y) / static_cast<float>(kMaxMapEdge - 1));
  map_.min = lo;
  map_.width = static_cast<uint32_t>(std::ceil(extent.x / map_.texel));
  map_.height = static_cast<uint32_t>(std::ceil(extent.y / map_.texel));
  map_.texels.assign(static_cast<size_t>(map_.width) * map_.height * RoomMap::kLayers * 2, 0);
  std::vector<float> crossings;
  for (size_t r = 0; r < rooms_.size(); ++r) {
    const arch::Room& room = rooms_[r];
    if (room.level >= RoomMap::kLayers) continue;
    const uint8_t number = static_cast<uint8_t>(std::min<size_t>(r + 1, 255));
    float ceiling = arch::ceilingAt(model, room.level, room.label);
    if (ceiling <= 0.0f) ceiling = 2.7f;
    const uint8_t high = static_cast<uint8_t>(std::clamp(ceiling / RoomMap::kHeightStep, 1.0f, 255.0f));
    uint8_t* layer = map_.texels.data() + static_cast<size_t>(room.level) * map_.width * map_.height * 2;
    for (uint32_t y = 0; y < map_.height; ++y) {
      const float z = map_.min.y + (static_cast<float>(y) + 0.5f) * map_.texel;
      crossings.clear();
      for (size_t i = 0; i < room.polygon.size(); ++i) {
        const glm::vec2 a = room.polygon[i];
        const glm::vec2 b = room.polygon[(i + 1) % room.polygon.size()];
        if ((a.y <= z) != (b.y <= z)) crossings.push_back(a.x + (z - a.y) / (b.y - a.y) * (b.x - a.x));
      }
      std::sort(crossings.begin(), crossings.end());
      for (size_t c = 0; c + 1 < crossings.size(); c += 2) {
        const int from = std::max(static_cast<int>(std::ceil((crossings[c] - map_.min.x) / map_.texel - 0.5f)), 0);
        const int to = std::min(static_cast<int>(std::floor((crossings[c + 1] - map_.min.x) / map_.texel - 0.5f)), static_cast<int>(map_.width) - 1);
        for (int x = from; x <= to; ++x) {
          uint8_t* texel = layer + (static_cast<size_t>(y) * map_.width + static_cast<size_t>(x)) * 2;
          texel[0] = number;
          texel[1] = high;
        }
      }
    }
  }
}

uint32_t ProbeGrid::roomAt(glm::vec3 point, float aboveCeiling) const {
  if (rooms_.empty()) return 0;
  const glm::vec2 local = (glm::vec2(point.x, point.z) - map_.min) / map_.texel;
  if (local.x < 0.0f || local.y < 0.0f) return 0;
  const uint32_t x = static_cast<uint32_t>(local.x);
  const uint32_t y = static_cast<uint32_t>(local.y);
  if (x >= map_.width || y >= map_.height) return 0;
  for (uint32_t level = RoomMap::kLayers; level-- > 0;) {
    const float above = point.y - map_.floors[level];
    if (above < -0.05f) continue;
    const uint8_t* texel = map_.texels.data() + ((static_cast<size_t>(level) * map_.height + y) * map_.width + x) * 2;
    if (texel[0] != 0 && above <= static_cast<float>(texel[1]) * RoomMap::kHeightStep + aboveCeiling) return texel[0];
  }
  return 0;
}

void ProbeGrid::makePanes(const arch::Model& model, uint32_t clearFinish) {
  panes_.clear();
  for (const arch::Part& part : model.parts) {
    if (part.role != arch::Role::Opening || part.finish != clearFinish || !(part.variants & arch::VariantFull) || part.mesh.empty()) continue;
    // The way most of the glass faces.
    std::vector<std::pair<glm::vec3, float>> ways;
    const std::vector<Vertex>& v = part.mesh.vertices;
    for (size_t t = 0; t + 2 < part.mesh.indices.size(); t += 3) {
      const glm::vec3 a = v[part.mesh.indices[t]].position;
      const glm::vec3 turned = glm::cross(v[part.mesh.indices[t + 1]].position - a, v[part.mesh.indices[t + 2]].position - a);
      const float area = glm::length(turned);
      if (area < 1e-8f || std::abs(turned.y) > 0.5f * area) continue;
      const glm::vec3 n = glm::normalize(glm::vec3(turned.x, 0.0f, turned.z));
      const auto same = std::find_if(ways.begin(), ways.end(), [&](const auto& way) { return std::abs(glm::dot(way.first, n)) > 0.95f; });
      if (same != ways.end()) same->second += area;
      else ways.push_back({n, area});
    }
    if (ways.empty()) continue;
    const glm::vec3 n = std::max_element(ways.begin(), ways.end(), [](const auto& a, const auto& b) { return a.second < b.second; })->first;
    const glm::vec3 across = glm::normalize(glm::cross(glm::vec3(0.0f, 1.0f, 0.0f), n));
    glm::vec3 lo(1e9f);
    glm::vec3 hi(-1e9f);
    for (const Vertex& vertex : v) {
      const glm::vec3 q(glm::dot(vertex.position, across), vertex.position.y, glm::dot(vertex.position, n));
      lo = glm::min(lo, q);
      hi = glm::max(hi, q);
    }
    const glm::vec3 half = (hi - lo) * 0.5f;
    if (half.x < 0.03f || half.y < 0.03f) continue;
    const glm::vec3 mid = (hi + lo) * 0.5f;
    Pane pane;
    pane.centre = across * mid.x + glm::vec3(0.0f, mid.y, 0.0f) + n * mid.z;
    pane.across = across * half.x;
    pane.up = glm::vec3(0.0f, half.y, 0.0f);
    pane.normal = n;
    pane.area = 4.0f * half.x * half.y;
    panes_.push_back(pane);
  }
}

void ProbeGrid::makeSpots() {
  spots_.clear();
  const glm::vec3 sun = daylight_.sunDirection;
  if (sun.y <= 0.02f) return;
  for (const Pane& pane : panes_) {
    const float facing = std::abs(glm::dot(pane.normal, sun));
    if (facing < 0.05f) continue;
    const glm::vec3 power = daylight_.sunIrradiance * (facing * pane.area / static_cast<float>(kSpotRays * kSpotRays));
    for (int y = 0; y < kSpotRays; ++y) {
      for (int x = 0; x < kSpotRays; ++x) {
        const float u = (static_cast<float>(x) + 0.5f) / kSpotRays * 2.0f - 1.0f;
        const float w = (static_cast<float>(y) + 0.5f) / kSpotRays * 2.0f - 1.0f;
        const glm::vec3 at = pane.centre + pane.across * u + pane.up * w;
        if (bvh_.blocked(at + sun * 0.02f, sun, kReach)) continue;
        RayHit hit;
        if (!bvh_.raycast(at - sun * 0.02f, -sun, kReach, hit)) continue;
        const glm::vec3 place = at - sun * (0.02f + hit.t) + hit.normal * kLift;
        if (roomAt(place) == 0) continue;
        const glm::vec3 colour = albedo_[bvh_.triangles()[hit.triangle].tag];
        spots_.push_back({place, hit.normal, power * colour});
      }
    }
  }
}

void ProbeGrid::begin(const arch::Model& model, const std::vector<glm::vec3>& albedo, uint32_t clearFinish, const Daylight& daylight,
  const std::vector<RoomLamp>& lamps, float least) {
  least_ = least;
  daylight_ = daylight;
  lamps_ = lamps;
  rooms_ = model.rooms;
  makeMap(model);
  seen_.clear();
  active_.clear();
  phase_ = Phase::Idle;
  if (rooms_.empty()) {
    size_ = glm::ivec3(0);
    probes_.clear();
    probeRooms_.clear();
    average_ = 0.0f;
    return;
  }

  albedo_ = albedo;
  if (albedo_.empty()) albedo_.push_back(glm::vec3(0.6f));
  const uint32_t last = static_cast<uint32_t>(albedo_.size() - 1);
  std::vector<Triangle> triangles;
  for (const arch::Part& part : model.parts) {
    if (!(part.variants & arch::VariantFull) || part.finish == clearFinish || part.finish >= kGlowing) continue;
    const uint32_t tag = std::min(part.finish, last);
    for (size_t t = 0; t + 2 < part.mesh.indices.size(); t += 3) {
      triangles.push_back({part.mesh.vertices[part.mesh.indices[t]].position, part.mesh.vertices[part.mesh.indices[t + 1]].position,
        part.mesh.vertices[part.mesh.indices[t + 2]].position, tag});
    }
  }
  bvh_.build(std::move(triangles));
  makePanes(model, clearFinish);
  makeSpots();
  lampRooms_.clear();
  for (const RoomLamp& lamp : lamps_) lampRooms_.push_back(roomAt(lamp.position));

  float low = 1e9f;
  float high = -1e9f;
  for (const arch::Room& room : rooms_) {
    const float floor = doc::levelElevation(room.level);
    const float ceiling = arch::ceilingAt(model, room.level, room.label);
    low = std::min(low, floor);
    high = std::max(high, floor + (ceiling > 0.0f ? ceiling : 2.7f));
  }
  origin_ = glm::vec3(map_.min.x + 0.2f, low + 0.12f, map_.min.y + 0.2f);
  const glm::vec3 extent(static_cast<float>(map_.width) * map_.texel - 0.4f, high - low - 0.12f, static_cast<float>(map_.height) * map_.texel - 0.4f);
  cell_ = glm::vec3(0.5f, 0.6f, 0.5f);
  for (;;) {
    size_ = glm::ivec3(glm::ceil(extent / cell_)) + glm::ivec3(1);
    if (static_cast<uint64_t>(size_.x) * size_.y * size_.z <= kMaxProbes && glm::all(glm::lessThanEqual(size_, glm::ivec3(255)))) break;
    cell_ *= glm::vec3(1.12f, 1.06f, 1.12f);
  }
  const uint32_t count = static_cast<uint32_t>(size_.x * size_.y * size_.z);
  probeRooms_.assign(count, 0);
  buried_.assign(count, 0);
  for (uint32_t i = 0; i < count; ++i) {
    probeRooms_[i] = static_cast<uint8_t>(roomAt(position(i), -0.06f));
    if (probeRooms_[i] != 0) active_.push_back(i);
  }
  direct_.assign(count, Probe{});
  work_.assign(count, Probe{});
  next_.assign(count, Probe{});
  if (probes_.size() != count) probes_.assign(count, Probe{});
  firstSeen_.assign(active_.size() + 1, 0);
  seen_.reserve(active_.size() * kRays);
  cursor_ = 0;
  bounce_ = 0;
  phase_ = Phase::Trace;
}

glm::vec3 ProbeGrid::position(uint32_t index) const {
  const uint32_t x = index % static_cast<uint32_t>(size_.x);
  const uint32_t y = index / static_cast<uint32_t>(size_.x) % static_cast<uint32_t>(size_.y);
  const uint32_t z = index / static_cast<uint32_t>(size_.x * size_.y);
  return origin_ + glm::vec3(x, y, z) * cell_;
}

uint32_t ProbeGrid::nearestProbe(glm::vec3 point) const {
  const uint32_t room = roomAt(point);
  if (room == 0) return ~0u;
  const glm::vec3 local = (point - origin_) / cell_;
  const glm::ivec3 base = glm::clamp(glm::ivec3(glm::floor(local)), glm::ivec3(0), size_ - 1);
  uint32_t best = ~0u;
  float nearest = 1e9f;
  for (int c = 0; c < 8; ++c) {
    const glm::ivec3 q = glm::min(base + glm::ivec3(c & 1, c >> 1 & 1, c >> 2 & 1), size_ - 1);
    const uint32_t index = static_cast<uint32_t>((q.z * size_.y + q.y) * size_.x + q.x);
    if (probeRooms_[index] != room) continue;
    const float d = glm::length((glm::vec3(q) - local) * cell_);
    if (d < nearest) {
      nearest = d;
      best = index;
    }
  }
  return best;
}

void ProbeGrid::see(uint32_t index, glm::vec3 origin, glm::vec3 direction, float share, const RayHit& hit) {
  const glm::vec3 colour = albedo_[bvh_.triangles()[hit.triangle].tag];
  const glm::vec3 place = origin + direction * hit.t + hit.normal * 0.1f;
  const uint32_t probe = nearestProbe(place);
  if (probe == ~0u) {
    // Something outdoors, seen through a window: lit by open sky and some sun.
    if (roomAt(place) == 0) {
      const float up = hit.normal.y * 0.5f + 0.5f;
      const float sun = std::max(glm::dot(hit.normal, daylight_.sunDirection), 0.0f) * 0.6f;
      direct_[index].add(colour / kPi * (daylight_.skyIrradiance * up + daylight_.sunIrradiance * sun) + colour * daylight_.groundRadiance * (1.0f - up), direction, share);
    }
    return;
  }
  const glm::vec3 lit = lampLight(place, hit.normal, probeRooms_[probe]);
  direct_[index].add(colour / kPi * lit, direction, share);
  seen_.push_back({direction, share, hit.normal, probe, colour});
}

glm::vec3 ProbeGrid::lampLight(glm::vec3 position, glm::vec3 normal, uint32_t room) const {
  glm::vec3 total(0.0f);
  for (size_t i = 0; i < lamps_.size(); ++i) {
    if (lampRooms_[i] != room) continue;
    const glm::vec3 to = lamps_[i].position - position;
    const float d2 = std::max(glm::dot(to, to), 0.12f);
    const float window = std::clamp(1.0f - d2 * d2 / (lamps_[i].range * lamps_[i].range * lamps_[i].range * lamps_[i].range), 0.0f, 1.0f);
    total += lamps_[i].colour * (std::max(glm::dot(normal, to), 0.0f) / std::sqrt(d2) * window * window / d2);
  }
  return total;
}

void ProbeGrid::traceProbe(uint32_t index) {
  const glm::vec3 at = position(index);
  const float turn = hash(index) * 2.0f * kPi;
  uint32_t inside = 0;
  Probe& out = direct_[index];
  out = Probe{};
  std::vector<const Pane*> near;
  std::vector<float> angles;
  for (const Pane& pane : panes_) {
    const glm::vec3 to = pane.centre - at;
    const float d2 = std::max(glm::dot(to, to), 0.02f);
    if (pane.area * std::abs(glm::dot(pane.normal, to)) / (d2 * std::sqrt(d2)) < 0.004f && d2 > 1.0f) continue;
    near.push_back(&pane);
  }
  constexpr float kShare = 1.0f / static_cast<float>(kRays);
  for (uint32_t i = 0; i < kRays; ++i) {
    const glm::vec3 direction = sphereDirection(i, kRays, turn);
    RayHit hit;
    const bool struck = bvh_.raycast(at, direction, kReach, hit);
    if (struck) {
      const Triangle& t = bvh_.triangles()[hit.triangle];
      if (glm::dot(glm::cross(t.b - t.a, t.c - t.a), direction) > 0.0f) inside++;
    }
    // What lies beyond a pane is sampled through that pane below.
    bool through = false;
    for (const Pane* pane : near) {
      const float along = glm::dot(direction, pane->normal);
      if (std::abs(along) < 1e-5f) continue;
      const float t = glm::dot(pane->centre - at, pane->normal) / along;
      if (t <= 0.0f || (struck && hit.t < t)) continue;
      const glm::vec3 p = at + direction * t - pane->centre;
      if (std::abs(glm::dot(p, pane->across)) <= glm::dot(pane->across, pane->across) && std::abs(glm::dot(p, pane->up)) <= glm::dot(pane->up, pane->up)) {
        through = true;
        break;
      }
    }
    if (through) continue;
    if (struck) see(index, at, direction, kShare, hit);
    else out.add(outside(direction), direction, kShare);
  }
  if (inside * 4 > kRays) {
    buried_[index] = 1;
    return;
  }
  for (const Pane* pane : near) {
    for (int y = 0; y < kPaneRays; ++y) {
      for (int x = 0; x < kPaneRays; ++x) {
        const float u = (static_cast<float>(x) + 0.5f) / kPaneRays * 2.0f - 1.0f;
        const float w = (static_cast<float>(y) + 0.5f) / kPaneRays * 2.0f - 1.0f;
        const glm::vec3 to = pane->centre + pane->across * u + pane->up * w - at;
        const float d2 = std::max(glm::dot(to, to), 1e-4f);
        const float d = std::sqrt(d2);
        const glm::vec3 direction = to / d;
        const float patch = pane->area / static_cast<float>(kPaneRays * kPaneRays);
        const float cosine = std::abs(glm::dot(direction, pane->normal));
        const float solid = patch * cosine / std::max(d2, patch * 0.35f);
        const float share = std::min(solid / (4.0f * kPi), 0.5f / static_cast<float>(kPaneRays * kPaneRays));
        if (share < 1e-6f) continue;
        RayHit hit;
        if (!bvh_.raycast(at, direction, kReach, hit)) out.add(outside(direction), direction, share);
        else if (hit.t > d) see(index, at, direction, share, hit);
      }
    }
  }
  for (const Spot& spot : spots_) {
    const glm::vec3 to = spot.position - at;
    const float d2 = std::max(glm::dot(to, to), 0.09f);
    const float d = std::sqrt(glm::dot(to, to));
    if (d < 1e-3f) continue;
    const glm::vec3 direction = to / d;
    const float cosine = -glm::dot(direction, spot.normal);
    if (cosine <= 0.0f) continue;
    const float share = cosine / d2 / (4.0f * kPi);
    if (std::max({spot.power.r, spot.power.g, spot.power.b}) * share < 1e-5f) continue;
    if (bvh_.blocked(at, direction, d - 0.03f)) continue;
    out.add(spot.power / kPi, direction, share);
  }
}

void ProbeGrid::bounceProbe(uint32_t index) {
  const uint32_t probe = active_[index];
  if (buried_[probe]) return;
  Probe out = direct_[probe];
  for (uint32_t i = firstSeen_[index]; i < firstSeen_[index + 1]; ++i) {
    const Seen& seen = seen_[i];
    out.add(seen.albedo * work_[seen.probe].facing(seen.normal), seen.direction, seen.share);
  }
  next_[probe] = out;
}

/** Points buried in walls take the light of the points beside them in the same room. */
void ProbeGrid::fillGaps() {
  for (int pass = 0; pass < 3; ++pass) {
    std::vector<uint32_t> filled;
    for (const uint32_t index : active_) {
      if (!buried_[index]) continue;
      const int x = static_cast<int>(index) % size_.x;
      const int y = static_cast<int>(index) / size_.x % size_.y;
      const int z = static_cast<int>(index) / (size_.x * size_.y);
      Probe sum;
      float weight = 0.0f;
      for (int dz = -1; dz <= 1; ++dz) {
        for (int dy = -1; dy <= 1; ++dy) {
          for (int dx = -1; dx <= 1; ++dx) {
            const glm::ivec3 q(x + dx, y + dy, z + dz);
            if (glm::any(glm::lessThan(q, glm::ivec3(0))) || glm::any(glm::greaterThanEqual(q, size_))) continue;
            const uint32_t other = static_cast<uint32_t>((q.z * size_.y + q.y) * size_.x + q.x);
            if (buried_[other] || probeRooms_[other] != probeRooms_[index]) continue;
            const float w = 1.0f / static_cast<float>(1 + std::abs(dx) + std::abs(dy) * 2 + std::abs(dz));
            sum.r += next_[other].r * w;
            sum.g += next_[other].g * w;
            sum.b += next_[other].b * w;
            weight += w;
          }
        }
      }
      if (weight <= 0.0f) continue;
      next_[index] = {sum.r / weight, sum.g / weight, sum.b / weight};
      filled.push_back(index);
    }
    if (filled.empty()) break;
    for (const uint32_t index : filled) buried_[index] = 0;
  }
}

/** Evens out the grain of a few dozen rays: each point leans toward its neighbours in the same room, one axis at a time. */
void ProbeGrid::soften() {
  const std::array<uint32_t, 3> strides{1, static_cast<uint32_t>(size_.x), static_cast<uint32_t>(size_.x * size_.y)};
  for (int axis = 0; axis < 3; ++axis) {
    work_ = next_;
    for (const uint32_t index : active_) {
      const uint32_t along = index / strides[axis] % static_cast<uint32_t>(size_[axis]);
      Probe sum{work_[index].r * 2.0f, work_[index].g * 2.0f, work_[index].b * 2.0f};
      float weight = 2.0f;
      const auto take = [&](uint32_t other) {
        if (probeRooms_[other] != probeRooms_[index]) return;
        sum.r += work_[other].r;
        sum.g += work_[other].g;
        sum.b += work_[other].b;
        weight += 1.0f;
      };
      if (along > 0) take(index - strides[axis]);
      if (along + 1 < static_cast<uint32_t>(size_[axis])) take(index + strides[axis]);
      next_[index] = {sum.r / weight, sum.g / weight, sum.b / weight};
    }
  }
}

void ProbeGrid::lightDimRooms() {
  if (least_ <= 0.0f) return;
  std::array<double, 256> light{};
  std::array<uint32_t, 256> points{};
  for (const uint32_t index : active_) {
    light[probeRooms_[index]] += glm::dot(next_[index].mean(), kLuminance);
    points[probeRooms_[index]]++;
  }
  const glm::vec4 shape(1.0f, 0.0f, 0.3f, 0.0f);
  const glm::vec3 tone = glm::vec3(1.0f, 0.95f, 0.87f) / glm::dot(glm::vec3(1.0f, 0.95f, 0.87f), kLuminance);
  for (const uint32_t index : active_) {
    const uint8_t room = probeRooms_[index];
    const float missing = least_ - static_cast<float>(light[room] / points[room]);
    if (missing <= 0.0f) continue;
    next_[index].r += shape * (tone.r * missing);
    next_[index].g += shape * (tone.g * missing);
    next_[index].b += shape * (tone.b * missing);
  }
}

bool ProbeGrid::step(double milliseconds) {
  if (phase_ == Phase::Idle) return false;
  const auto started = std::chrono::steady_clock::now();
  const auto spent = [&] {
    return milliseconds > 0.0 && std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count() >= milliseconds;
  };
  const uint32_t count = static_cast<uint32_t>(active_.size());
  const auto settle = [&] {
    std::vector<uint8_t> walls = buried_;
    fillGaps();
    buried_ = std::move(walls);
    work_ = next_;
    cursor_ = 0;
  };
  while (phase_ == Phase::Trace) {
    if (cursor_ >= count) {
      firstSeen_[count] = static_cast<uint32_t>(seen_.size());
      phase_ = Phase::Bounce;
      next_ = direct_;
      settle();
      break;
    }
    firstSeen_[cursor_] = static_cast<uint32_t>(seen_.size());
    traceProbe(active_[cursor_++]);
    if ((cursor_ & 7u) == 0 && spent()) return false;
  }
  while (phase_ == Phase::Bounce) {
    if (cursor_ >= count) {
      settle();
      if (++bounce_ >= kBounces) phase_ = Phase::Finish;
      continue;
    }
    bounceProbe(cursor_++);
    if ((cursor_ & 63u) == 0 && spent()) return false;
  }
  soften();
  lightDimRooms();
  probes_ = next_;
  double sum = 0.0;
  for (const uint32_t index : active_) sum += glm::dot(probes_[index].mean(), kLuminance);
  average_ = count > 0 ? static_cast<float>(sum / count) : 0.0f;
  seen_.clear();
  seen_.shrink_to_fit();
  phase_ = Phase::Idle;
  return true;
}

Probe ProbeGrid::sample(glm::vec3 point) const {
  Probe out;
  const uint32_t room = roomAt(point);
  if (room == 0 || probes_.empty() || probes_.size() != probeRooms_.size()) return out;
  const glm::vec3 local = glm::clamp((point - origin_) / cell_, glm::vec3(0.0f), glm::vec3(size_ - 1));
  const glm::ivec3 base = glm::ivec3(glm::floor(local));
  const glm::vec3 f = local - glm::vec3(base);
  float total = 0.0f;
  for (int c = 0; c < 8; ++c) {
    const glm::ivec3 o(c & 1, c >> 1 & 1, c >> 2 & 1);
    const glm::ivec3 q = glm::min(base + o, size_ - 1);
    const uint32_t index = static_cast<uint32_t>((q.z * size_.y + q.y) * size_.x + q.x);
    if (probeRooms_[index] != room) continue;
    const float w = (o.x ? f.x : 1.0f - f.x) * (o.y ? f.y : 1.0f - f.y) * (o.z ? f.z : 1.0f - f.z) + 1e-4f;
    out.r += probes_[index].r * w;
    out.g += probes_[index].g * w;
    out.b += probes_[index].b * w;
    total += w;
  }
  if (total <= 0.0f) return out;
  return {out.r / total, out.g / total, out.b / total};
}

}
