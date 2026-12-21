#pragma once

#include <cstdint>

#include <glm/glm.hpp>

#include <unordered_set>
#include <vector>

#include "doc/Arch.h"
#include "doc/Document.h"

namespace hb::doc {

struct DigMap;

enum class PickKind : uint32_t { None = 0, Ground = 1, Object = 2, Floor = 3 };

enum PickFlags : uint32_t {
  PickGroundOnly = 1u << 0,
  PickExcludeObject = 1u << 1,
};

struct Ray {
  glm::vec3 origin{0.0f};
  glm::vec3 direction{0.0f, 0.0f, -1.0f};
};

struct PickHit {
  PickKind kind = PickKind::None;
  ObjectId id = kNoObject;
  float distance = 0.0f;
  glm::vec3 point{0.0f};
  glm::vec3 normal{0.0f, 1.0f, 0.0f};
};

Ray rayFromNdc(const glm::mat4& invViewProj, float ndcX, float ndcY);
bool intersectObject(const Ray& ray, const Object& object, float& distance, glm::vec3& normal);
/** A box of half extents `half` around `centre`, turned by `yaw` radians counter-clockwise from above. */
bool intersectBox(const Ray& ray, const glm::vec3& centre, float yaw, const glm::vec3& half, float& distance, glm::vec3& normal);
/** An item's catalog-sized box in the world (false when a wall item has lost its wall). */
bool itemBox(const Document& document, const Object& item, glm::vec3& centre, float& yaw, glm::vec3& half);
bool intersectTriangle(const Ray& ray, const glm::vec3& a, const glm::vec3& b, const glm::vec3& c, float& distance);
/**
 * Nearest block, item, architecture part or lot ground under the ray. Parts are tested triangle by triangle, and only
 * those `visible` marks (one byte per part in `model`), so picking follows the wall view; objects in `hidden` (items the
 * view does not show) are skipped.
 */
PickHit pick(const Document& document, const Ray& ray, uint32_t flags = 0, ObjectId exclude = kNoObject, const arch::Model* model = nullptr,
  const std::vector<uint8_t>* visible = nullptr, const std::unordered_set<ObjectId>* hidden = nullptr, const DigMap* dig = nullptr);
/**
 * Where the ray first meets the lot's graded ground (or the level ground around it). Ground that `dig` marks as dug out
 * (inside ground-floor rooms, where it is not drawn) is passed through.
 */
bool intersectGround(const Lot& lot, const Ray& ray, float& distance, glm::vec3& normal, const DigMap* dig = nullptr);
/** Where the ray meets the horizontal plane at `height` (kind Ground), or kind None. */
PickHit pickPlane(const Ray& ray, float height);

}
