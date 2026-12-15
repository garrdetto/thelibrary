#pragma once

#include <cstdint>

#include <glm/glm.hpp>

#include "doc/Document.h"

namespace hb::doc {

enum class PickKind : uint32_t { None = 0, Ground = 1, Object = 2 };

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
PickHit pick(const Document& document, const Ray& ray, uint32_t flags = 0, ObjectId exclude = kNoObject);

}
