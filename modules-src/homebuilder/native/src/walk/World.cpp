#include "walk/World.h"

#include <algorithm>
#include <cmath>
#include <iterator>
#include <string_view>

#include <glm/gtc/constants.hpp>

#include "doc/Catalog.h"
#include "doc/Pool.h"
#include "doc/Polygon.h"
#include "doc/Terrain.h"

namespace hb::walk {

namespace {

constexpr float kBodyHeights[] = {0.62f, 0.95f, 1.28f, 1.5f};
constexpr float kSubstep = 0.08f;
constexpr float kLotMargin = 6.0f;

bool starts(std::string_view text, std::string_view with) { return text.substr(0, with.size()) == with; }

/** A box standing on `base`, turned by `yaw`, as triangles. */
void addBox(std::vector<Triangle>& out, glm::vec3 base, float yaw, glm::vec3 size, float back) {
  // Tall things also stop the camera; it looks over low ones.
  const uint32_t tag = base.y + size.y > 1.3f && size.y > 0.7f && size.x > 0.35f ? 1u : 0u;
  const float c = std::cos(yaw);
  const float s = std::sin(yaw);
  glm::vec3 p[8];
  for (int i = 0; i < 8; ++i) {
    const float x = (i & 1 ? 0.5f : -0.5f) * size.x;
    const float y = i & 2 ? size.y : 0.0f;
    const float z = ((i & 4 ? 0.5f : -0.5f) + back) * size.z;
    p[i] = base + glm::vec3(c * x + s * z, y, -s * x + c * z);
  }
  constexpr int quads[6][4] = {{0, 1, 3, 2}, {4, 5, 7, 6}, {0, 1, 5, 4}, {2, 3, 7, 6}, {0, 2, 6, 4}, {1, 3, 7, 5}};
  for (const auto& q : quads) {
    out.push_back({p[q[0]], p[q[1]], p[q[2]], tag});
    out.push_back({p[q[0]], p[q[2]], p[q[3]], tag});
  }
}

/** What an item takes up for someone walking: nothing for low plants, the trunk of a tree, most of a shrub, else its box. */
glm::vec3 solidSize(const doc::Object& item, const doc::ModelInfo& model) {
  const std::string_view key = model.key;
  if (starts(key, "flowers") || key == "fern" || key == "ornamental-grass" || key == "foliage-broad" || key == "sprinkler") return glm::vec3(0.0f);
  if (starts(key, "tree-") && key != "tree-stump") {
    const float trunk = std::clamp(item.size.y * 0.055f, 0.16f, 0.6f);
    return {trunk, item.size.y, trunk};
  }
  if (starts(key, "shrub")) return item.size * glm::vec3(0.6f, 1.0f, 0.6f);
  if (key == "street-lamp") return {0.25f, item.size.y, 0.25f};
  return item.size;
}

glm::vec2 flat(glm::vec3 v) { return {v.x, v.z}; }

}

void World::build(const doc::Document& document, const arch::Model& model) {
  std::vector<Triangle> building;
  for (uint32_t i = 0; i < model.parts.size(); ++i) {
    const arch::Part& part = model.parts[i];
    if (!(part.variants & arch::VariantFull) || part.leaf >= 0) continue;
    if (part.surface == static_cast<uint32_t>(pool::Surface::Water)) continue;
    const MeshData& mesh = part.mesh;
    for (size_t t = 0; t + 2 < mesh.indices.size(); t += 3) {
      building.push_back({mesh.vertices[mesh.indices[t]].position, mesh.vertices[mesh.indices[t + 1]].position, mesh.vertices[mesh.indices[t + 2]].position, i});
    }
  }
  building_.build(std::move(building));

  std::vector<Triangle> solids;
  for (const doc::Object& object : document.objects) {
    if (object.kind == doc::ObjectKind::Block) {
      addBox(solids, object.centre() - glm::vec3(0.0f, object.size.y * 0.5f, 0.0f), glm::radians(object.yawDegrees), object.size, 0.0f);
    } else if (object.kind == doc::ObjectKind::Item) {
      const doc::ItemPlacement placement = doc::placeItem(document, object);
      const doc::ModelInfo& info = doc::model(object.model);
      const glm::vec3 size = solidSize(object, info);
      if (!placement.valid || size.y < 0.12f || size.x <= 0.0f) continue;
      addBox(solids, placement.base, placement.yaw, size, info.mount == doc::ModelMount::Wall ? 0.5f : 0.0f);
    }
  }
  std::vector<Triangle> tall;
  std::copy_if(solids.begin(), solids.end(), std::back_inserter(tall), [](const Triangle& t) { return t.tag == 1; });
  tall_.build(std::move(tall));
  solids_.build(std::move(solids));

  leaves_ = model.leaves;
  rooms_ = model.rooms;
  pools_ = model.pools;
  lot_ = document.lot;
  std::vector<Door> next;
  for (const arch::Doorway& doorway : model.doorways) {
    Door door;
    door.doorway = doorway;
    float width = 0.0f;
    for (uint32_t i = 0; i < leaves_.size(); ++i) {
      if (leaves_[i].owner != doorway.owner) continue;
      door.leaves.push_back(i);
      if (leaves_[i].motion == arch::LeafMotion::Hinge) width = std::max(width, leaves_[i].width);
    }
    door.keep = doorway.garage ? 2.2f : std::max(0.85f, width);
    for (const Door& old : doors) {
      if (old.doorway.owner != doorway.owner) continue;
      door.open = old.open;
      door.swing = old.swing;
    }
    next.push_back(std::move(door));
  }
  doors = std::move(next);
  for (Door& door : doors) {
    const arch::Doorway& way = door.doorway;
    // The widest stretch of the doorway a body stands in without touching anything.
    constexpr float kStep = 0.05f;
    float from = 0.0f;
    float widest = -1.0f;
    bool inside = false;
    for (float u = -way.half; u <= way.half + kStep; u += kStep) {
      glm::vec3 at = way.middle + glm::vec3(way.along.x, 0.0f, way.along.y) * u;
      at.y = std::max(floorAt(at), way.middle.y - 0.3f);
      const bool clear = u <= way.half && fits(at, false);
      if (clear && !inside) from = u;
      if (!clear && inside && u - kStep - from > widest) {
        widest = u - kStep - from;
        door.passage = (from + u - kStep) * 0.5f;
      }
      inside = clear;
    }
  }
}

glm::vec2 World::guide(glm::vec3 at, glm::vec2 velocity) const {
  const float speed = glm::length(velocity);
  if (speed < 0.1f) return glm::vec2(0.0f);
  for (const Door& door : doors) {
    const arch::Doorway& way = door.doorway;
    if (!door.wanted || way.garage || std::abs(at.y - way.middle.y) > 0.8f) continue;
    const glm::vec2 normal(-way.along.y, way.along.x);
    if (std::abs(glm::dot(velocity, normal)) < speed * 0.35f) continue;
    const float off = door.passage - glm::dot(flat(at - way.middle), way.along);
    return way.along * std::clamp(off * 3.0f, -0.9f, 0.9f);
  }
  return glm::vec2(0.0f);
}

float World::ground(glm::vec2 point) const {
  if (arch::roomAt(rooms_, 0, point)) return kNoFloor;
  for (const std::vector<glm::vec2>& pool : pools_) {
    if (geom::contains(pool, point)) return kNoFloor;
  }
  return doc::groundHeight(lot_, point);
}

float World::floorAt(glm::vec3 at, float stepUp) const {
  constexpr glm::vec3 down(0.0f, -1.0f, 0.0f);
  const glm::vec3 from = at + glm::vec3(0.0f, stepUp, 0.0f);
  float best = kNoFloor;
  RayHit hit;
  if (building_.raycast(from, down, 12.0f, hit, 0.6f)) best = std::max(best, from.y - hit.t);
  if (solids_.raycast(from, down, 12.0f, hit, 0.6f)) best = std::max(best, from.y - hit.t);
  const float earth = ground(flat(at));
  if (earth <= from.y + 0.2f) best = std::max(best, earth);
  return best;
}

void World::push(glm::vec3& at, glm::vec3 from, bool shutDoors) const {
  for (int pass = 0; pass < 4; ++pass) {
    bool moved = false;
    for (const float height : kBodyHeights) {
      const auto out = [&](const Triangle& triangle) {
        const glm::vec3 centre = at + glm::vec3(0.0f, height, 0.0f);
        const glm::vec3 near = nearestOnTriangle(centre, triangle);
        const glm::vec3 gap = centre - near;
        const float away = glm::dot(gap, gap);
        if (away >= kRadius * kRadius) return;
        glm::vec3 normal = glm::cross(triangle.b - triangle.a, triangle.c - triangle.a);
        const float length = glm::length(normal);
        if (length < 1e-9f || std::abs(normal.y) > 0.75f * length) return;
        glm::vec2 side(gap.x, gap.z);
        const float across = glm::length(side);
        const float wanted = std::sqrt(std::max(kRadius * kRadius - gap.y * gap.y, 0.0f));
        if (across >= wanted) return;
        if (across > 1e-4f) {
          side /= across;
        } else {
          side = glm::vec2(normal.x, normal.z);
          const float reach = glm::length(side);
          if (reach < 1e-6f) return;
          side /= reach;
          if (glm::dot(side, flat(from - at)) < 0.0f) side = -side;
        }
        at.x += side.x * (wanted - across + 1e-4f);
        at.z += side.y * (wanted - across + 1e-4f);
        moved = true;
      };
      const glm::vec3 centre = at + glm::vec3(0.0f, height, 0.0f);
      building_.overlapping(centre - glm::vec3(kRadius), centre + glm::vec3(kRadius), out);
      solids_.overlapping(centre - glm::vec3(kRadius), centre + glm::vec3(kRadius), out);
    }
    for (const Door& door : doors) {
      if (!shutDoors) break;
      const arch::Doorway& way = door.doorway;
      if (door.passable() || door.leaves.empty() || at.y > way.middle.y + way.height || at.y + 1.7f < way.middle.y) continue;
      const glm::vec2 normal(-way.along.y, way.along.x);
      const glm::vec2 offset = flat(at - way.middle);
      const float across = glm::dot(offset, normal);
      constexpr float kGap = kRadius + 0.05f;
      if (std::abs(across) >= kGap || std::abs(glm::dot(offset, way.along)) > way.half + kRadius) continue;
      const float side = glm::dot(flat(from - way.middle), normal) >= 0.0f ? 1.0f : -1.0f;
      const glm::vec2 shift = normal * (side * kGap - across);
      at.x += shift.x;
      at.z += shift.y;
      moved = moved || glm::length(shift) > 1e-4f;
    }
    if (!moved) return;
  }
}

bool World::fits(glm::vec3 at, bool shutDoors) const {
  glm::vec3 moved = at;
  push(moved, at, shutDoors);
  return glm::length(flat(moved - at)) < 0.01f;
}

glm::vec3 World::walk(glm::vec3 at, glm::vec2 move) const {
  const float length = glm::length(move);
  if (length < 1e-6f) return at;
  const int steps = std::max(1, static_cast<int>(std::ceil(length / kSubstep)));
  const glm::vec2 each = move / static_cast<float>(steps);
  const glm::vec2 edge(lot_.width * 0.5f + kLotMargin, lot_.depth * 0.5f + kLotMargin);
  const auto attempt = [&](glm::vec3 from, glm::vec2 by, glm::vec3& out) {
    glm::vec3 to = from + glm::vec3(by.x, 0.0f, by.y);
    push(to, from);
    to.x = std::clamp(to.x, -edge.x, edge.x);
    to.z = std::clamp(to.z, -edge.y, edge.y);
    const float floor = floorAt(to);
    if (floor < from.y - kMaxDrop) return false;
    // Wedged between two things: stay put rather than be squeezed through.
    if (glm::length(flat(to - from)) > kSubstep * 3.0f || !fits(to)) return false;
    to.y = floor;
    out = to;
    return true;
  };
  for (int i = 0; i < steps; ++i) {
    if (attempt(at, each, at)) continue;
    if (attempt(at, {each.x, 0.0f}, at)) continue;
    if (attempt(at, {0.0f, each.y}, at)) continue;
    break;
  }
  return at;
}

float World::clearance(glm::vec3 from, glm::vec3 direction, float reach) const {
  RayHit hit;
  float best = reach;
  if (building_.raycast(from, direction, best, hit)) best = hit.t;
  if (tall_.raycast(from, direction, best, hit)) best = hit.t;
  for (const Door& door : doors) {
    if (door.open > 0.5f || door.leaves.empty()) continue;
    const arch::Doorway& way = door.doorway;
    const glm::vec3 normal(-way.along.y, 0.0f, way.along.x);
    const float toward = glm::dot(direction, normal);
    if (std::abs(toward) < 1e-4f) continue;
    const float t = glm::dot(way.middle - from, normal) / toward;
    if (t <= 0.0f || t >= best) continue;
    const glm::vec3 p = from + direction * t - way.middle;
    if (std::abs(glm::dot(flat(p), way.along)) < way.half + 0.05f && p.y > 0.0f && p.y < way.height) best = t;
  }
  // The ground: walk the ray down to it.
  if (direction.y < -1e-3f) {
    for (float t = 0.0f; t < best; t += 0.2f) {
      const glm::vec3 p = from + direction * t;
      if (p.y < ground(flat(p)) + 0.05f) {
        best = t;
        break;
      }
    }
  }
  return best;
}

int World::roomAt(glm::vec3 at) const {
  const int level = static_cast<int>(std::floor((at.y + 0.6f) / doc::kStoreyHeight));
  if (level < 0) return -1;
  const arch::Room* room = arch::roomAt(rooms_, static_cast<uint32_t>(level), flat(at));
  return room ? static_cast<int>(room - rooms_.data()) : -1;
}

void World::stepDoors(float dt, glm::vec3 mover, glm::vec2 velocity) {
  const float speed = glm::length(velocity);
  for (Door& door : doors) {
    const arch::Doorway& way = door.doorway;
    if (door.leaves.empty()) continue;
    const glm::vec2 normal(-way.along.y, way.along.x);
    const glm::vec2 offset = flat(mover - way.middle);
    const float across = glm::dot(offset, normal);
    const float along = glm::dot(offset, way.along);
    const float side = across >= 0.0f ? 1.0f : -1.0f;
    const bool storey = std::abs(mover.y - way.middle.y) < 0.8f;
    bool wanted = false;
    if (storey) {
      wanted = door.wanted && std::abs(across) < door.keep && std::abs(along) < way.half + 0.35f;
      const float toward = -side * glm::dot(velocity, normal);
      const float reach = way.garage ? 3.2f : 0.52f + speed * 0.3f;
      if (speed > 0.15f && toward > speed * 0.35f && std::abs(across) < reach) {
        const float meets = along + glm::dot(velocity, way.along) / toward * std::abs(across);
        wanted = wanted || std::abs(meets) < way.half + 0.25f;
      }
    }
    if (wanted && !door.wanted) {
      // Away from whoever opens it; a door still closing keeps the side it is on.
      if (door.open < 0.02f) door.swing = -side;
      door.wait = door.open < 0.02f && !way.garage ? 0.22f : 0.0f;
    }
    door.wanted = wanted;
    if (wanted && door.wait > 0.0f) {
      door.wait -= dt;
      continue;
    }
    const float rate = way.garage ? 1.0f / 2.2f : wanted ? 1.0f / 0.8f : 1.0f / 1.05f;
    door.open = std::clamp(door.open + (wanted ? rate : -rate) * dt, 0.0f, 1.0f);
  }
}

bool World::free(glm::vec3 wanted, glm::vec3& at) const {
  for (int ring = 0; ring < 24; ++ring) {
    const float radius = static_cast<float>(ring) * 0.35f;
    const int spots = ring == 0 ? 1 : 6 + ring * 3;
    for (int i = 0; i < spots; ++i) {
      const float a = glm::two_pi<float>() * static_cast<float>(i) / static_cast<float>(spots);
      glm::vec3 p = wanted + glm::vec3(std::sin(a) * radius, 0.0f, std::cos(a) * radius);
      if (std::abs(p.x) > lot_.width * 0.5f + kLotMargin || std::abs(p.z) > lot_.depth * 0.5f + kLotMargin) continue;
      const float floor = floorAt(p, 0.6f);
      if (floor < p.y - 2.0f) continue;
      p.y = floor;
      if (!fits(p) || clearance(p + glm::vec3(0.0f, 0.4f, 0.0f), glm::vec3(0.0f, 1.0f, 0.0f), 1.4f) < 1.35f) continue;
      at = p;
      return true;
    }
  }
  return false;
}

void World::start(glm::vec3 wanted, glm::vec3& at, float& yaw) const {
  const Door* front = nullptr;
  float outside = 1.0f;
  float best = -1.0f;
  for (const Door& door : doors) {
    const arch::Doorway& way = door.doorway;
    if (way.garage || way.level != 0 || way.height > 3.5f) continue;
    const glm::vec2 normal(-way.along.y, way.along.x);
    const bool plus = arch::roomAt(rooms_, 0, flat(way.middle) + normal * 0.6f) != nullptr;
    const bool minus = arch::roomAt(rooms_, 0, flat(way.middle) - normal * 0.6f) != nullptr;
    if (plus == minus) continue;
    // Houses are drawn with their front toward +z more often than not; the widest such door is the front one.
    const float score = way.half + (plus ? -normal.y : normal.y) * 0.3f;
    if (score <= best) continue;
    best = score;
    front = &door;
    outside = plus ? -1.0f : 1.0f;
  }
  if (front) {
    const arch::Doorway& way = front->doorway;
    const glm::vec2 normal = glm::vec2(-way.along.y, way.along.x) * outside;
    for (const float away : {3.2f, 2.4f, 1.7f, 1.2f}) {
      glm::vec3 p = way.middle + glm::vec3(normal.x, 0.0f, normal.y) * away;
      const float floor = floorAt(p, 1.0f);
      if (floor < way.middle.y - 2.0f) continue;
      p.y = floor;
      if (!fits(p)) continue;
      at = p;
      yaw = std::atan2(-normal.x, -normal.y);
      return;
    }
  }
  if (!free(wanted, at) && !free(glm::vec3(0.0f, 0.3f, lot_.depth * 0.5f), at)) {
    at = glm::vec3(0.0f, 0.0f, lot_.depth * 0.5f + 2.0f);
    at.y = std::max(floorAt(at, 3.0f), -8.0f);
  }
  const glm::vec2 home = rooms_.empty() ? glm::vec2(0.0f) : rooms_.front().label;
  const glm::vec2 to = home - flat(at);
  yaw = glm::length(to) > 0.5f ? std::atan2(to.x, to.y) : 0.0f;
}

}
