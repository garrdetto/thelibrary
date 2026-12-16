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
  // The shader's own test: ground at or above the floor inside a ground-floor room is not drawn.
  const auto discarded = [dig](const glm::vec3& p) { return dig && groundDiscarded(dugOut(*dig, glm::vec2(p.x, p.z)), p.y - kGroundDrop); };
  if (lot.terrain.flat()) {
    if (std::abs(ray.direction.y) <= 1e-6f) return false;
    distance = -ray.origin.y / ray.direction.y;
    return distance >= 0.0f && !discarded(ray.origin + ray.direction * distance);
  }
  // Walk the mesh's cells in the order the ray crosses them and test the two triangles each one draws.
  const GroundLines lines = groundLines(lot);
  const std::vector<float>& xs = lines.xs;
  const std::vector<float>& zs = lines.zs;
  const glm::vec2 range = groundRange(lot);
  const glm::vec3 lo(xs.front(), range.x - 0.01f, zs.front());
  const glm::vec3 hi(xs.back(), range.y + 0.01f, zs.back());
  float t0 = 0.0f;
  float t1 = std::numeric_limits<float>::max();
  for (int axis = 0; axis < 3; ++axis) {
    const float o = ray.origin[axis];
    const float d = ray.direction[axis];
    if (std::abs(d) <= 1e-9f) {
      if (o < lo[axis] || o > hi[axis]) return false;
      continue;
    }
    float a = (lo[axis] - o) / d;
    float b = (hi[axis] - o) / d;
    if (a > b) std::swap(a, b);
    t0 = std::max(t0, a);
    t1 = std::min(t1, b);
  }
  if (t0 > t1) return false;
  const glm::vec3 entry = ray.origin + ray.direction * t0;
  const auto cellOf = [](const std::vector<float>& at, float value) {
    const auto it = std::upper_bound(at.begin(), at.end(), value);
    return static_cast<int>(std::clamp<std::ptrdiff_t>((it - at.begin()) - 1, 0, static_cast<std::ptrdiff_t>(at.size()) - 2));
  };
  int column = cellOf(xs, entry.x);
  int row = cellOf(zs, entry.z);
  const int stepX = ray.direction.x > 0.0f ? 1 : (ray.direction.x < 0.0f ? -1 : 0);
  const int stepZ = ray.direction.z > 0.0f ? 1 : (ray.direction.z < 0.0f ? -1 : 0);
  const int columns = static_cast<int>(xs.size()) - 1;
  const int rows = static_cast<int>(zs.size()) - 1;
  const auto vertex = [&lot](float x, float z) { return glm::vec3(x, groundHeight(lot, glm::vec2(x, z)), z); };
  for (int guard = columns + rows + 2; guard > 0 && column >= 0 && column < columns && row >= 0 && row < rows; --guard) {
    const glm::vec3 a = vertex(xs[column], zs[row]);
    const glm::vec3 b = vertex(xs[column + 1], zs[row]);
    const glm::vec3 d = vertex(xs[column], zs[row + 1]);
    const glm::vec3 f = vertex(xs[column + 1], zs[row + 1]);
    const bool main = splitsMainDiagonal(a.y, b.y, d.y, f.y);
    const glm::vec3 triangles[2][3] = {{a, d, main ? f : b}, {main ? a : b, main ? f : d, main ? b : f}};
    float best = std::numeric_limits<float>::max();
    for (const auto& triangle : triangles) {
      float t = 0.0f;
      if (!intersectTriangle(ray, triangle[0], triangle[1], triangle[2], t) || t >= best) continue;
      if (discarded(ray.origin + ray.direction * t)) continue;
      best = t;
      normal = glm::normalize(glm::cross(triangle[1] - triangle[0], triangle[2] - triangle[0]));
      if (normal.y < 0.0f) normal = -normal;
    }
    // A triangle lies inside its cell, so the first cell with a hit holds the nearest one.
    if (best < std::numeric_limits<float>::max()) {
      distance = best;
      return true;
    }
    const float nextX = stepX > 0 ? (xs[column + 1] - ray.origin.x) / ray.direction.x
      : stepX < 0 ? (xs[column] - ray.origin.x) / ray.direction.x : std::numeric_limits<float>::max();
    const float nextZ = stepZ > 0 ? (zs[row + 1] - ray.origin.z) / ray.direction.z
      : stepZ < 0 ? (zs[row] - ray.origin.z) / ray.direction.z : std::numeric_limits<float>::max();
    if (std::min(nextX, nextZ) > t1) break;
    if (nextX <= nextZ) column += stepX;
    if (nextZ <= nextX) row += stepZ;
  }
  normal = glm::vec3(0.0f, 1.0f, 0.0f);
  return false;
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
