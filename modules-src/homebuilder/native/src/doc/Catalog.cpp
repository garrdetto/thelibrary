#include "doc/Catalog.h"

#include <cmath>

#include "doc/Document.h"

namespace hb::doc {

namespace {

#include "doc/Catalog.inc"

constexpr uint32_t kModelCount = sizeof(kModels) / sizeof(kModels[0]);
constexpr uint32_t kPartCount = sizeof(kModelParts) / sizeof(kModelParts[0]);

}

uint32_t modelCount() { return kModelCount; }

const ModelInfo& model(uint32_t index) { return kModels[index < kModelCount ? index : 0]; }

uint32_t modelPartCount() { return kPartCount; }

const ModelPart& modelPart(uint32_t index) { return kModelParts[index < kPartCount ? index : 0]; }

std::optional<uint32_t> modelFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kModelCount; ++i) {
    if (kModels[i].key == key) return i;
  }
  return std::nullopt;
}

ItemPlacement placeItem(const Document& document, const Object& item) {
  ItemPlacement out;
  if (item.kind != ObjectKind::Item) return out;
  if (item.host == kNoObject) {
    out.base = glm::vec3(item.position.x, levelElevation(item.level) + item.position.y, item.position.z);
    out.yaw = glm::radians(item.yawDegrees);
    out.valid = true;
    return out;
  }
  const Object* wall = document.find(item.host);
  if (!wall || wall->kind != ObjectKind::Wall) return out;
  const glm::vec2 along = wall->b - wall->a;
  const float length = glm::length(along);
  if (length < 1e-4f) return out;
  const glm::vec2 direction = along / length;
  const float side = item.position.z < 0.0f ? -1.0f : 1.0f;
  // The wall's +n side, as Arch.cpp has it: n = (−d.y, d.x).
  const glm::vec2 normal = glm::vec2(-direction.y, direction.x) * side;
  const glm::vec2 foot = wall->a + direction * item.position.x + normal * (wall->thickness * 0.5f);
  out.base = glm::vec3(foot.x, levelElevation(wall->level) + item.position.y, foot.y);
  out.yaw = std::atan2(normal.x, normal.y);
  out.valid = true;
  return out;
}

}
