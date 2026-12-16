#pragma once

#include <cstdint>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <entt/entity/registry.hpp>
#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>

#include "doc/Arch.h"
#include "doc/Document.h"
#include "render/Material.h"

namespace hb {

struct Transform {
  glm::vec3 position{0.0f};
  glm::quat rotation{1.0f, 0.0f, 0.0f, 0.0f};
  glm::vec3 scale{1.0f};

  glm::mat4 matrix() const;
};

enum RenderFlags : uint32_t {
  RenderHighlight = 1u << 0,
  RenderGround = 1u << 1,
};

struct MeshRenderer {
  uint32_t mesh = 0;
  uint32_t material = 0;
  bool castsShadow = true;
  bool visible = true;
  uint32_t flags = 0;
};

struct LabPart {};

struct DocObject {
  doc::ObjectId id = doc::kNoObject;
};

struct OrbitCamera {
  glm::vec3 target{0.0f, 0.6f, 0.0f};
  float yaw = 0.55f;
  float pitch = 0.32f;
  float distance = 9.0f;
  float fovY = 0.75f;
  float nearPlane = 0.05f;
  float farPlane = 4200.0f;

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

/** How walls on the active level show: all up, cut down on the camera's side, cut down, or only a footprint. */
enum class WallView : uint32_t { Full = 0, Cutaway = 1, Low = 2, Hidden = 3 };

struct ArchPartRef {
  uint32_t index = 0;
};

class Scene {
public:
  Scene();

  entt::registry& registry() { return registry_; }
  OrbitCamera& camera() { return camera_; }
  const OrbitCamera& camera() const { return camera_; }
  Sun& sun() { return sun_; }
  const Sun& sun() const { return sun_; }
  const std::vector<Material>& materials() const { return materials_; }

  void syncDocument(const doc::Document& document, const std::unordered_set<doc::ObjectId>& dirty, bool all);
  void setView(WallView view, uint32_t level);
  WallView wallView() const { return view_; }
  uint32_t activeLevel() const { return level_; }
  /** Chooses each architecture part's visibility for the current view and camera. Call before drawing or picking. */
  void updateVisibility();
  const arch::Model& arch() const { return arch_; }
  const std::vector<uint8_t>& partVisible() const { return partVisible_; }
  /** Generated meshes, one per architecture part; a version changes whenever that part's mesh does. */
  const std::vector<uint64_t>& dynamicVersions() const { return dynamicVersions_; }
  const MeshData& dynamicMesh(size_t index) const { return arch_.parts[index].mesh; }
  void setSelected(doc::ObjectId id);
  doc::ObjectId selected() const { return selected_; }
  void showLab(bool on);
  void frameLot(const doc::Lot& lot);
  /** The lot on the ground: min x, min z, max x, max z, in metres. */
  glm::vec4 lotRect() const { return lotRect_; }

private:
  uint32_t addMaterial(const Material& material);
  entt::entity add(BuiltinMesh mesh, uint32_t material, const Transform& transform, bool castsShadow = true);
  void buildMaterialTestScene();
  void applyObject(entt::entity entity, const doc::Object& object);
  void rebuildArch(const doc::Document& document);
  void applyArchHighlight();

  entt::registry registry_;
  OrbitCamera camera_;
  Sun sun_;
  std::vector<Material> materials_;
  std::unordered_map<doc::ObjectId, entt::entity> objects_;
  doc::ObjectId selected_ = doc::kNoObject;
  entt::entity ground_ = entt::null;
  uint32_t lawnMaterial_ = 0;
  glm::vec4 lotRect_{-10.0f, -10.0f, 10.0f, 10.0f};
  uint32_t finishBase_ = 0;
  bool labVisible_ = false;

  arch::Model arch_;
  std::vector<entt::entity> archEntities_;
  std::vector<uint64_t> dynamicVersions_;
  uint64_t dynamicCounter_ = 0;
  std::vector<uint8_t> partVisible_;
  std::unordered_set<doc::ObjectId> archIds_;
  WallView view_ = WallView::Cutaway;
  uint32_t level_ = 0;
};

}
