#pragma once

#include <cstdint>
#include <vector>

#include <entt/entity/registry.hpp>
#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>

#include "render/Material.h"

namespace hb {

struct Transform {
  glm::vec3 position{0.0f};
  glm::quat rotation{1.0f, 0.0f, 0.0f, 0.0f};
  glm::vec3 scale{1.0f};

  glm::mat4 matrix() const;
};

struct MeshRenderer {
  uint32_t mesh = 0;
  uint32_t material = 0;
  bool castsShadow = true;
};

struct OrbitCamera {
  glm::vec3 target{0.0f, 0.6f, 0.0f};
  float yaw = 0.55f;
  float pitch = 0.32f;
  float distance = 9.0f;
  float fovY = 0.75f;
  float nearPlane = 0.05f;
  float farPlane = 600.0f;

  glm::vec3 position() const;
  glm::mat4 view() const;
  glm::mat4 projection(float aspect) const;
  void orbit(float dx, float dy);
  void pan(float dx, float dy);
  void zoom(float amount);
};

struct Sun {
  float azimuth = 0.9f;
  float elevation = 0.75f;
  float intensity = 4.2f;
  glm::vec3 color{1.0f, 0.96f, 0.9f};

  glm::vec3 direction() const;
  glm::vec3 radianceColor() const;
};

enum class BuiltinMesh : uint32_t { Sphere = 0, Ground = 1, Box = 2, Count = 3 };

class Scene {
public:
  Scene();

  entt::registry& registry() { return registry_; }
  OrbitCamera& camera() { return camera_; }
  const OrbitCamera& camera() const { return camera_; }
  Sun& sun() { return sun_; }
  const Sun& sun() const { return sun_; }
  const std::vector<Material>& materials() const { return materials_; }

private:
  uint32_t addMaterial(const Material& material);
  void add(BuiltinMesh mesh, uint32_t material, const Transform& transform, bool castsShadow = true);
  void buildMaterialTestScene();

  entt::registry registry_;
  OrbitCamera camera_;
  Sun sun_;
  std::vector<Material> materials_;
};

}
