#include "doc/Pick.h"
#include "doc/Terrain.h"

#include <algorithm>
#include <cmath>
#include <limits>

#include <glm/gtc/constants.hpp>

#include "doc/Catalog.h"

namespace hb::doc {

Ray rayFromNdc(const glm::mat4& invViewProj, float ndcX, float ndcY) {
  const glm::vec4 nearPoint = invViewProj * glm::vec4(ndcX, ndcY, 0.0f, 1.0f);
  const glm::vec4 farPoint = invViewProj * glm::vec4(ndcX, ndcY, 1.0f, 1.0f);
  Ray ray;
  ray.origin = glm::vec3(nearPoint) / nearPoint.w;
  ray.direction = glm::normalize(glm::vec3(farPoint) / farPoint.w - ray.origin);
  return ray;
}

bool intersectObject(const Ray& ray, const Object& object, float& distance, glm::vec3& normal) {
  return intersectBox(ray, object.centre(), glm::radians(object.yawDegrees), object.size * 0.5f, distance, normal);
}

bool itemBox(const Document& document, const Object& item, glm::vec3& centre, float& yaw, glm::vec3& half) {
  const ItemPlacement placement = placeItem(document, item);
  if (!placement.valid) return false;
  const bool wall = item.host != kNoObject;
  // The box's centre in the item's own frame: wall items stand out from the wall (+z), the rest are centred on their pivot.
  const glm::vec3 local(0.0f, item.size.y * 0.5f, wall ? item.size.z * 0.5f : 0.0f);
  const float c = std::cos(placement.yaw);
  const float s = std::sin(placement.yaw);
  centre = placement.base + glm::vec3(c * local.x + s * local.z, local.y, -s * local.x + c * local.z);
  yaw = placement.yaw;
  half = item.size * 0.5f;
  return true;
}

bool intersectBox(const Ray& ray, const glm::vec3& centre, float yaw, const glm::vec3& half, float& distance, glm::vec3& normal) {
  const float c = std::cos(yaw);
  const float s = std::sin(yaw);
  const glm::vec3 offset = ray.origin - centre;
  const glm::vec3 localOrigin(c * offset.x - s * offset.z, offset.y, s * offset.x + c * offset.z);
  const glm::vec3 localDir(c * ray.direction.x - s * ray.direction.z, ray.direction.y, s * ray.direction.x + c * ray.direction.z);

  float tNear = -std::numeric_limits<float>::infinity();
  float tFar = std::numeric_limits<float>::infinity();
  int nearAxis = -1;
  float nearSign = 0.0f;
  for (int axis = 0; axis < 3; ++axis) {
    const float o = localOrigin[axis];
    const float d = localDir[axis];
    if (std::abs(d) < 1e-9f) {
      if (o < -half[axis] || o > half[axis]) return false;
      continue;
    }
    float t1 = (-half[axis] - o) / d;
    float t2 = (half[axis] - o) / d;
    float sign = -1.0f;
    if (t1 > t2) {
      std::swap(t1, t2);
      sign = 1.0f;
    }
    if (t1 > tNear) {
      tNear = t1;
      nearAxis = axis;
      nearSign = sign;
    }
    tFar = std::min(tFar, t2);
    if (tNear > tFar) return false;
  }
  if (tFar < 0.0f || nearAxis < 0) return false;
  if (tNear < 0.0f) return false;
  distance = tNear;
  glm::vec3 localNormal(0.0f);
  localNormal[nearAxis] = nearSign;
  normal = glm::vec3(c * localNormal.x + s * localNormal.z, localNormal.y, -s * localNormal.x + c * localNormal.z);
  return true;
}

PickHit pick(const Document& document, const Ray& ray, uint32_t flags, ObjectId exclude, const arch::Model* model,
  const std::vector<uint8_t>* visible, const std::unordered_set<ObjectId>* hidden, const DigMap* dig) {
  PickHit best;
  float bestDistance = std::numeric_limits<float>::infinity();

  if (!(flags & PickGroundOnly)) {
    for (const Object& object : document.objects) {
      if (object.kind != ObjectKind::Block && object.kind != ObjectKind::Item) continue;
      if ((flags & PickExcludeObject) && object.id == exclude) continue;
      if (hidden && hidden->count(object.id)) continue;
      float distance = 0.0f;
      glm::vec3 normal;
      bool hit = false;
      if (object.kind == ObjectKind::Block) {
        hit = intersectObject(ray, object, distance, normal);
      } else {
        glm::vec3 centre;
        glm::vec3 half;
        float yaw = 0.0f;
        hit = itemBox(document, object, centre, yaw, half) && intersectBox(ray, centre, yaw, half, distance, normal);
      }
      if (hit && distance < bestDistance) {
        bestDistance = distance;
        best.kind = PickKind::Object;
        best.id = object.id;
        best.distance = distance;
        best.point = ray.origin + ray.direction * distance;
        best.normal = normal;
      }
    }
  }

  if (!(flags & PickGroundOnly) && model) {
    for (size_t index = 0; index < model->parts.size(); ++index) {
      if (visible && (index >= visible->size() || !(*visible)[index])) continue;
      const arch::Part& part = model->parts[index];
      if ((flags & PickExcludeObject) && part.owner != kNoObject && part.owner == exclude) continue;
      const auto& vertices = part.mesh.vertices;
      const auto& indices = part.mesh.indices;
      for (size_t i = 0; i + 2 < indices.size(); i += 3) {
        float distance = 0.0f;
        const glm::vec3& a = vertices[indices[i]].position;
        const glm::vec3& b = vertices[indices[i + 1]].position;
        const glm::vec3& c = vertices[indices[i + 2]].position;
        if (!intersectTriangle(ray, a, b, c, distance) || distance >= bestDistance) continue;
        bestDistance = distance;
        best.kind = part.owner == kNoObject ? PickKind::Floor : PickKind::Object;
        best.id = part.owner;
        best.distance = distance;
        best.point = ray.origin + ray.direction * distance;
        glm::vec3 normal = glm::normalize(glm::cross(b - a, c - a));
        if (glm::dot(normal, ray.direction) > 0.0f) normal = -normal;
        best.normal = normal;
      }
    }
  }

  float groundT = 0.0f;
  glm::vec3 groundNormal(0.0f, 1.0f, 0.0f);
  // Grading reaches the ground everywhere; every other pick sees only the ground that is drawn.
  if (intersectGround(document.lot, ray, groundT, groundNormal, (flags & PickGroundOnly) ? nullptr : dig)) {
    const float t = groundT;
    if (t >= 0.0f && t < bestDistance) {
      const glm::vec3 point = ray.origin + ray.direction * t;
      const bool onLot = std::abs(point.x) <= document.lot.width * 0.5f && std::abs(point.z) <= document.lot.depth * 0.5f;
      if (onLot || (flags & PickGroundOnly)) {
        best.kind = PickKind::Ground;
        best.id = kNoObject;
        best.distance = t;
        best.point = point;
        best.normal = groundNormal;
      }
    }
  }
  return best;
}

bool intersectGround(const Lot& lot, const Ray& ray, float& distance, glm::vec3& normal, const DigMap* dig) {
  normal = glm::vec3(0.0f, 1.0f, 0.0f);
  if (lot.terrain.flat()) {
    if (std::abs(ray.direction.y) <= 1e-6f) return false;
    distance = -ray.origin.y / ray.direction.y;
    if (distance < 0.0f) return false;
    const glm::vec3 p = ray.origin + ray.direction * distance;
    return !(dig && dugOut(*dig, glm::vec2(p.x, p.z)));
  }
  const glm::vec2 range = groundRange(lot);
  constexpr float kFar = 4000.0f;
  float t0 = 0.0f;
  float t1 = kFar;
  if (std::abs(ray.direction.y) > 1e-6f) {
    float a = (range.x - 0.01f - ray.origin.y) / ray.direction.y;
    float b = (range.y + 0.01f - ray.origin.y) / ray.direction.y;
    if (a > b) std::swap(a, b);
    t0 = std::max(a, 0.0f);
    t1 = std::min(b, kFar);
  } else if (ray.origin.y < range.x - 0.01f || ray.origin.y > range.y + 0.01f) {
    return false;
  }
  if (t0 > t1) return false;
  const auto above = [&lot, &ray, dig](float t) {
    const glm::vec3 p = ray.origin + ray.direction * t;
    if (dig && dugOut(*dig, glm::vec2(p.x, p.z))) return 1.0f;
    return p.y - groundHeight(lot, glm::vec2(p.x, p.z));
  };
  const float horizontal = std::max(glm::length(glm::vec2(ray.direction.x, ray.direction.z)), 1e-3f);
  const float step = std::max(terrainGrid(lot).cell * 0.4f / horizontal, (t1 - t0) / 20000.0f);
  float previous = t0;
  if (above(previous) <= 0.0f) {
    distance = previous;
  } else {
    bool found = false;
    for (float t = t0 + step; previous < t1; t += step) {
      const float clamped = std::min(t, t1);
      if (above(clamped) <= 0.0f) {
        float lo = previous;
        float hi = clamped;
        for (int i = 0; i < 24; ++i) {
          const float mid = (lo + hi) * 0.5f;
          if (above(mid) > 0.0f) lo = mid;
          else hi = mid;
        }
        distance = hi;
        found = true;
        break;
      }
      previous = clamped;
    }
    if (!found) return false;
  }
  const glm::vec3 p = ray.origin + ray.direction * distance;
  constexpr float e = 0.05f;
  const float dx = groundHeight(lot, glm::vec2(p.x + e, p.z)) - groundHeight(lot, glm::vec2(p.x - e, p.z));
  const float dz = groundHeight(lot, glm::vec2(p.x, p.z + e)) - groundHeight(lot, glm::vec2(p.x, p.z - e));
  normal = glm::normalize(glm::vec3(-dx, 2.0f * e, -dz));
  return true;
}

bool intersectTriangle(const Ray& ray, const glm::vec3& a, const glm::vec3& b, const glm::vec3& c, float& distance) {
  const glm::vec3 e1 = b - a;
  const glm::vec3 e2 = c - a;
  const glm::vec3 p = glm::cross(ray.direction, e2);
  const float det = glm::dot(e1, p);
  if (std::abs(det) < 1e-10f) return false;
  const float inv = 1.0f / det;
  const glm::vec3 s = ray.origin - a;
  const float u = glm::dot(s, p) * inv;
  if (u < 0.0f || u > 1.0f) return false;
  const glm::vec3 q = glm::cross(s, e1);
  const float v = glm::dot(ray.direction, q) * inv;
  if (v < 0.0f || u + v > 1.0f) return false;
  const float t = glm::dot(e2, q) * inv;
  if (t < 0.0f) return false;
  distance = t;
  return true;
}

PickHit pickPlane(const Ray& ray, float height) {
  PickHit hit;
  if (std::abs(ray.direction.y) < 1e-6f) return hit;
  const float t = (height - ray.origin.y) / ray.direction.y;
  if (t < 0.0f) return hit;
  hit.kind = PickKind::Ground;
  hit.distance = t;
  hit.point = ray.origin + ray.direction * t;
  return hit;
}

}
