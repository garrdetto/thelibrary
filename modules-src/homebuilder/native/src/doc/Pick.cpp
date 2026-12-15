#include "doc/Pick.h"

#include <cmath>
#include <limits>

#include <glm/gtc/constants.hpp>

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
  const float yaw = glm::radians(object.yawDegrees);
  const float c = std::cos(yaw);
  const float s = std::sin(yaw);
  const glm::vec3 offset = ray.origin - object.centre();
  const glm::vec3 localOrigin(c * offset.x - s * offset.z, offset.y, s * offset.x + c * offset.z);
  const glm::vec3 localDir(c * ray.direction.x - s * ray.direction.z, ray.direction.y, s * ray.direction.x + c * ray.direction.z);
  const glm::vec3 half = object.size * 0.5f;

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

PickHit pick(const Document& document, const Ray& ray, uint32_t flags, ObjectId exclude) {
  PickHit best;
  float bestDistance = std::numeric_limits<float>::infinity();

  if (!(flags & PickGroundOnly)) {
    for (const Object& object : document.objects) {
      if ((flags & PickExcludeObject) && object.id == exclude) continue;
      float distance = 0.0f;
      glm::vec3 normal;
      if (intersectObject(ray, object, distance, normal) && distance < bestDistance) {
        bestDistance = distance;
        best.kind = PickKind::Object;
        best.id = object.id;
        best.distance = distance;
        best.point = ray.origin + ray.direction * distance;
        best.normal = normal;
      }
    }
  }

  if (std::abs(ray.direction.y) > 1e-6f) {
    const float t = -ray.origin.y / ray.direction.y;
    if (t >= 0.0f && t < bestDistance) {
      const glm::vec3 point = ray.origin + ray.direction * t;
      const bool onLot = std::abs(point.x) <= document.lot.width * 0.5f && std::abs(point.z) <= document.lot.depth * 0.5f;
      if (onLot || (flags & PickGroundOnly)) {
        best.kind = PickKind::Ground;
        best.id = kNoObject;
        best.distance = t;
        best.point = point;
        best.normal = glm::vec3(0.0f, 1.0f, 0.0f);
      }
    }
  }
  return best;
}

}
