#include "scene/Scene.h"

#include <algorithm>

#include <glm/gtc/constants.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include "doc/Finishes.h"

namespace hb {

glm::mat4 Transform::matrix() const {
  return glm::translate(glm::mat4(1.0f), position) * glm::mat4_cast(rotation) * glm::scale(glm::mat4(1.0f), scale);
}

glm::vec3 OrbitCamera::position() const {
  const float cp = std::cos(pitch);
  return target + distance * glm::vec3(cp * std::sin(yaw), std::sin(pitch), cp * std::cos(yaw));
}

glm::mat4 OrbitCamera::view() const { return glm::lookAt(position(), target, glm::vec3(0.0f, 1.0f, 0.0f)); }

glm::mat4 OrbitCamera::projection(float aspect) const { return glm::perspective(fovY, aspect, nearPlane, farPlane); }

void OrbitCamera::orbit(float dx, float dy) {
  yaw -= dx;
  pitch = std::clamp(pitch + dy, -0.15f, 1.45f);
}

void OrbitCamera::pan(float dx, float dy) {
  const glm::vec3 forward = glm::normalize(target - position());
  const glm::vec3 right = glm::normalize(glm::cross(forward, glm::vec3(0.0f, 1.0f, 0.0f)));
  const glm::vec3 up = glm::cross(right, forward);
  target += (-right * dx + up * dy) * distance;
  target.y = std::max(target.y, 0.0f);
}

void OrbitCamera::zoom(float amount) { distance = std::clamp(distance * std::exp(amount), 1.2f, 120.0f); }

glm::vec3 Sun::direction() const {
  const float ce = std::cos(elevation);
  return glm::normalize(glm::vec3(ce * std::sin(azimuth), std::sin(elevation), ce * std::cos(azimuth)));
}

glm::vec3 Sun::radianceColor() const {
  const float height = std::clamp(std::sin(elevation), 0.0f, 1.0f);
  const glm::vec3 low(1.0f, 0.55f, 0.28f);
  const float warm = std::pow(1.0f - height, 4.0f);
  const float fade = std::clamp(height * 6.0f, 0.0f, 1.0f);
  return glm::mix(color, low, warm) * fade;
}

Scene::Scene() {
  uint32_t count = 0;
  const doc::FinishInfo* finishes = doc::finishTable(count);
  finishBase_ = static_cast<uint32_t>(materials_.size());
  for (uint32_t i = 0; i < count; ++i) addMaterial(finishes[i].material);
  lotMaterial_ = addMaterial({{0.36f, 0.42f, 0.27f}, 1.0f, 0.0f, SurfaceClass::Matte});
  surroundMaterial_ = addMaterial({{0.26f, 0.31f, 0.2f}, 1.0f, 0.0f, SurfaceClass::Matte});

  Transform surround;
  surround.scale = glm::vec3(6.0f, 1.0f, 6.0f);
  surround.position.y = -0.02f;
  surround_ = add(BuiltinMesh::Ground, surroundMaterial_, surround, false);
  lot_ = add(BuiltinMesh::Box, lotMaterial_, Transform{}, false);

  buildMaterialTestScene();
  showLab(false);
  frameLot(doc::Lot{});
}

void Scene::frameLot(const doc::Lot& lot) {
  camera_.target = glm::vec3(0.0f, 0.5f, 0.0f);
  camera_.distance = std::clamp(std::max(lot.width, lot.depth) * 1.1f, 6.0f, 110.0f);
  camera_.yaw = 0.6f;
  camera_.pitch = 0.62f;
}

void Scene::showLab(bool on) {
  labVisible_ = on;
  registry_.view<MeshRenderer, LabPart>().each([on](MeshRenderer& renderer, LabPart&) { renderer.visible = on; });
}

void Scene::applyObject(entt::entity entity, const doc::Object& object) {
  Transform& transform = registry_.get<Transform>(entity);
  transform.position = object.centre();
  transform.rotation = glm::angleAxis(glm::radians(object.yawDegrees), glm::vec3(0.0f, 1.0f, 0.0f));
  transform.scale = object.size;
  MeshRenderer& renderer = registry_.get<MeshRenderer>(entity);
  renderer.material = finishBase_ + std::min(object.finish, doc::finishCount() - 1);
  renderer.flags = object.id == selected_ ? RenderHighlight : 0;
}

void Scene::syncDocument(const doc::Document& document, const std::unordered_set<doc::ObjectId>& dirty, bool all) {
  if (all) {
    for (auto& [id, entity] : objects_) registry_.destroy(entity);
    objects_.clear();
    Transform& lot = registry_.get<Transform>(lot_);
    lot.scale = glm::vec3(document.lot.width, 0.04f, document.lot.depth);
    lot.position = glm::vec3(0.0f, -0.02f, 0.0f);
    for (const doc::Object& object : document.objects) {
      const entt::entity entity = add(BuiltinMesh::Box, 0, Transform{});
      registry_.emplace<DocObject>(entity, object.id);
      objects_[object.id] = entity;
      applyObject(entity, object);
    }
    return;
  }
  for (const doc::ObjectId id : dirty) {
    const doc::Object* object = document.find(id);
    auto it = objects_.find(id);
    if (!object) {
      if (it != objects_.end()) {
        registry_.destroy(it->second);
        objects_.erase(it);
      }
      continue;
    }
    if (it == objects_.end()) {
      const entt::entity entity = add(BuiltinMesh::Box, 0, Transform{});
      registry_.emplace<DocObject>(entity, id);
      it = objects_.emplace(id, entity).first;
    }
    applyObject(it->second, *object);
  }
}

void Scene::setSelected(doc::ObjectId id) {
  if (auto it = objects_.find(selected_); it != objects_.end()) registry_.get<MeshRenderer>(it->second).flags &= ~RenderHighlight;
  selected_ = id;
  if (auto it = objects_.find(selected_); it != objects_.end()) registry_.get<MeshRenderer>(it->second).flags |= RenderHighlight;
}

uint32_t Scene::addMaterial(const Material& material) {
  materials_.push_back(material);
  return static_cast<uint32_t>(materials_.size() - 1);
}

entt::entity Scene::add(BuiltinMesh mesh, uint32_t material, const Transform& transform, bool castsShadow) {
  const entt::entity entity = registry_.create();
  registry_.emplace<Transform>(entity, transform);
  registry_.emplace<MeshRenderer>(entity, static_cast<uint32_t>(mesh), material, castsShadow, true, 0u);
  return entity;
}

void Scene::buildMaterialTestScene() {
  const auto lab = [this](BuiltinMesh mesh, uint32_t material, const Transform& transform) {
    registry_.emplace<LabPart>(add(mesh, material, transform));
  };

  const int columns = 7;
  const float spacing = 1.25f;
  const float startX = -spacing * (columns - 1) * 0.5f;
  for (int i = 0; i < columns; ++i) {
    const float t = static_cast<float>(i) / static_cast<float>(columns - 1);
    const float x = startX + spacing * static_cast<float>(i);
    const uint32_t paint = addMaterial({{0.62f, 0.07f, 0.05f}, t, 0.0f, SurfaceClass::Glossy});
    const uint32_t metal = addMaterial({{0.95f, 0.78f, 0.42f}, t, 1.0f, SurfaceClass::Glossy});
    const uint32_t matte = addMaterial({glm::mix(glm::vec3(0.55f, 0.3f, 0.2f), glm::vec3(0.75f, 0.72f, 0.66f), t), t, 0.0f, SurfaceClass::Matte});
    Transform sphere;
    sphere.scale = glm::vec3(0.5f);
    sphere.position = {x, 0.5f, -1.6f};
    lab(BuiltinMesh::Sphere, matte, sphere);
    sphere.position = {x, 0.5f, 0.0f};
    lab(BuiltinMesh::Sphere, paint, sphere);
    sphere.position = {x, 0.5f, 1.6f};
    lab(BuiltinMesh::Sphere, metal, sphere);
  }

  const uint32_t glass = addMaterial({{0.02f, 0.02f, 0.025f}, 0.05f, 0.0f, SurfaceClass::Clear});
  Transform clearSphere;
  clearSphere.scale = glm::vec3(0.7f);
  clearSphere.position = {startX - 2.2f, 0.7f, 0.0f};
  lab(BuiltinMesh::Sphere, glass, clearSphere);

  const uint32_t brick = addMaterial({{0.55f, 0.25f, 0.18f}, 0.9f, 0.0f, SurfaceClass::Matte});
  const uint32_t drywall = addMaterial({{0.86f, 0.85f, 0.82f}, 0.9f, 0.0f, SurfaceClass::Matte});
  const uint32_t wood = addMaterial({{0.48f, 0.32f, 0.2f}, 0.8f, 0.0f, SurfaceClass::Matte});
  Transform wall;
  wall.position = {0.0f, 1.25f, -3.4f};
  wall.scale = {10.0f, 2.5f, 0.25f};
  lab(BuiltinMesh::Box, brick, wall);
  Transform pillar;
  pillar.position = {-startX + 2.2f, 1.5f, -0.6f};
  pillar.scale = {0.6f, 3.0f, 0.6f};
  lab(BuiltinMesh::Box, drywall, pillar);
  Transform crate;
  crate.position = {-startX + 2.4f, 0.4f, 1.3f};
  crate.scale = glm::vec3(0.8f);
  crate.rotation = glm::angleAxis(0.5f, glm::vec3(0.0f, 1.0f, 0.0f));
  lab(BuiltinMesh::Box, wood, crate);
}

}
