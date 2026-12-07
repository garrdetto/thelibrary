#pragma once

#include <entt/entity/registry.hpp>
#include <glm/glm.hpp>

namespace hb {

struct Transform2D {
  glm::vec2 position{0.0f};
  float angle = 0.0f;
  float scale = 1.0f;
};

struct Spin {
  float radiansPerSecond = 0.6f;
};

struct Tint {
  glm::vec4 color{1.0f};
};

class Scene {
public:
  Scene();
  void update(float seconds, bool spinning);
  entt::registry& registry() { return registry_; }
  entt::entity hero() const { return hero_; }

private:
  entt::registry registry_;
  entt::entity hero_ = entt::null;
};

}
