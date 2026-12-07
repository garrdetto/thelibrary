#include "scene/Scene.h"

#include <glm/gtc/constants.hpp>

namespace hb {

Scene::Scene() {
  hero_ = registry_.create();
  registry_.emplace<Transform2D>(hero_);
  registry_.emplace<Spin>(hero_);
  registry_.emplace<Tint>(hero_);
}

void Scene::update(float seconds, bool spinning) {
  if (!spinning) return;
  auto view = registry_.view<Transform2D, const Spin>();
  for (auto [entity, transform, spin] : view.each()) {
    transform.angle += spin.radiansPerSecond * seconds;
    if (transform.angle > glm::two_pi<float>()) transform.angle -= glm::two_pi<float>();
  }
}

}
