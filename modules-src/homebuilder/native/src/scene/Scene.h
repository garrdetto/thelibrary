#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <entt/entity/registry.hpp>
#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>

#include "doc/Arch.h"
#include "doc/Document.h"
#include "doc/Terrain.h"
#include "render/Material.h"
#include "walk/Walker.h"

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
  // Pool water, drawn see-through after everything else; and surfaces under it, dimmed by the water and lit by its caustics.
  RenderWater = 1u << 2,
  RenderUnderwater = 1u << 3,
  RenderGhost = 1u << 4,
  // Casts a shadow but is not seen: the walking person when the camera looks through their eyes.
  RenderShadowOnly = 1u << 5,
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
  /** While someone walks the property the view is theirs: from `eye` along `look`, and the orbit values wait unchanged. */
  bool walking = false;
  glm::vec3 eye{0.0f};
  glm::vec3 look{0.0f, 0.0f, 1.0f};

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

/** Mesh ids from here on are model parts: kModelMeshBase + the part's index in doc::modelPart. */
constexpr uint32_t kModelMeshBase = 1u << 24;
/** And from here on the parts of the person walking: body, head and hair, skinned anew each frame. */
constexpr uint32_t kPersonMeshBase = 1u << 25;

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
  /** Items the current view leaves out (on a floor above, or on a wall that is cut down); picking skips them too. */
  const std::unordered_set<doc::ObjectId>& hiddenItems() const { return hiddenItems_; }
  /** Objects with a part the current view shows: only their lamps light the scene. */
  const std::unordered_set<doc::ObjectId>& shownOwners() const { return shownOwners_; }
  /** How many items use each catalog model, indexed like doc::model. */
  const std::vector<uint32_t>& modelUse() const { return modelUse_; }
  /** Lamps from the catalog that the view shows. */
  const std::vector<arch::Lamp>& itemLamps() const { return itemLamps_; }
  /** Changes whenever the building or a lamp in it does. */
  uint64_t lightVersion() const { return lightVersion_; }
  glm::vec3 finishColour(uint32_t finish) const { return materials_[finishBase_ + finish].baseColor; }
  void setSelected(doc::ObjectId id);
  doc::ObjectId selected() const { return selected_; }
  /** Draws one object half see-through and without shadows (a placement preview); kNoObject for none. */
  void setGhost(doc::ObjectId id);
  doc::ObjectId ghost() const { return ghost_; }
  void showLab(bool on);
  void frameLot(const doc::Lot& lot);
  /** The lot on the ground: min x, min z, max x, max z, in metres. */
  glm::vec4 lotRect() const { return lotRect_; }
  /** Takes the lot's lawn and grading: rebuilds the ground when the grading changed. */
  void syncLot(const doc::Document& document);
  const doc::Lawn& lawn() const { return lawn_; }
  const MeshData& groundMesh() const { return groundMesh_; }
  const doc::HeightMap& heightMap() const { return heightMap_; }
  /** The lowest and highest ground. */
  glm::vec2 groundRange() const { return groundRange_; }
  /** Changes whenever the ground mesh and height map do. */
  uint64_t groundVersion() const { return groundVersion_; }
  const doc::DigMap& digMap() const { return digMap_; }
  uint64_t digVersion() const { return digVersion_; }
  void setGroundOverlay(bool contours, glm::vec2 brush, float radius);
  /** Contours on (1) or off (0), then the grading brush's centre x, z and radius (0 when hidden). */
  glm::vec4 groundOverlay() const { return groundOverlay_; }

  /** Someone walks the property as `person`, starting near `near`; or goes on as them when already walking. */
  void startWalk(const doc::Document& document, uint32_t person, glm::vec3 near);
  void stopWalk();
  bool walking() const { return camera_.walking; }
  walk::Walker& walker() { return walker_; }
  const walk::World& walkWorld() const { return world_; }
  uint32_t walkPerson() const { return personIndex_; }
  void stepWalk(const walk::Controls& controls, float dt);
  /** The person whose file the walk still needs, or −1. */
  int32_t wantedPerson() const { return camera_.walking && !people_[personIndex_] ? static_cast<int32_t>(personIndex_) : -1; }
  bool givePerson(uint32_t index, const uint8_t* bytes, size_t size);
  const MeshData& personMesh(size_t part) const { return personMeshes_[part]; }
  /** Changes whenever the person's mesh does. */
  uint64_t personVersion() const { return personVersion_; }

private:
  void posePerson(float dt);
  void poseLeaves();
  uint32_t addMaterial(const Material& material);
  entt::entity add(BuiltinMesh mesh, uint32_t material, const Transform& transform, bool castsShadow = true);
  void buildMaterialTestScene();
  void applyObject(entt::entity entity, const doc::Object& object);
  void rebuildArch(const doc::Document& document);
  void applyArchHighlight();
  void placePlants();
  uint32_t flagsFor(doc::ObjectId id) const;
  void applyFlags();

  struct ItemState {
    uint32_t model = 0;
    uint32_t level = 0;
    doc::ObjectId host = doc::kNoObject;
    float elevation = 0.0f;
    float height = 0.0f;
    bool placed = false;
    bool valid = false;
    std::optional<arch::Lamp> lamp;
    std::vector<entt::entity> parts;
  };
  void applyItem(ItemState& state, const doc::Object& object, const doc::Document& document);
  void removeItem(doc::ObjectId id);
  void gatherLamps();
  void setItemFlags(doc::ObjectId id);

  entt::registry registry_;
  OrbitCamera camera_;
  Sun sun_;
  std::vector<Material> materials_;
  std::unordered_map<doc::ObjectId, entt::entity> objects_;
  doc::ObjectId selected_ = doc::kNoObject;
  doc::ObjectId ghost_ = doc::kNoObject;
  entt::entity ground_ = entt::null;
  uint32_t lawnMaterial_ = 0;
  uint32_t deckFinishBase_ = 0;
  uint32_t lampMaterial_ = 0;
  uint32_t poolLampMaterial_ = 0;
  uint32_t waterMaterial_ = 0;
  glm::vec4 lotRect_{-10.0f, -10.0f, 10.0f, 10.0f};
  doc::Lawn lawn_;
  doc::Terrain terrain_;
  glm::vec2 lotSize_{0.0f};
  MeshData groundMesh_;
  doc::HeightMap heightMap_;
  glm::vec2 groundRange_{0.0f};
  uint64_t groundVersion_ = 1;
  doc::DigMap digMap_;
  uint64_t digVersion_ = 1;
  std::vector<std::vector<glm::vec2>> dugRooms_;
  std::vector<doc::DigWall> dugWalls_;
  std::vector<std::vector<glm::vec2>> dugPools_;
  glm::vec2 dugLot_{0.0f};
  bool digBuilt_ = false;
  glm::vec4 groundOverlay_{0.0f};
  void updateDig(const doc::Document& document);
  uint32_t finishBase_ = 0;
  uint32_t modelMaterialBase_ = 0;
  std::unordered_map<doc::ObjectId, ItemState> items_;
  std::unordered_set<doc::ObjectId> hiddenItems_;
  std::unordered_set<doc::ObjectId> shownOwners_;
  std::vector<uint32_t> modelUse_;
  std::vector<arch::Lamp> itemLamps_;
  uint64_t lightVersion_ = 1;
  bool labVisible_ = false;

  arch::Model arch_;
  std::vector<entt::entity> archEntities_;
  std::vector<uint64_t> dynamicVersions_;
  uint64_t dynamicCounter_ = 0;
  std::vector<uint8_t> partVisible_;
  /** The plants standing in beds: which are drawn, and one entity per part of each. */
  std::vector<arch::Plant> plants_;
  std::vector<std::pair<entt::entity, doc::ObjectId>> plantEntities_;
  std::unordered_set<doc::ObjectId> archIds_;
  WallView view_ = WallView::Cutaway;
  uint32_t level_ = 0;

  walk::World world_;
  walk::Walker walker_;
  std::vector<std::optional<walk::Person>> people_;
  uint32_t personIndex_ = 0;
  uint32_t personMaterialBase_ = 0;
  std::array<entt::entity, walk::kPersonParts> personEntities_{};
  std::array<MeshData, walk::kPersonParts> personMeshes_;
  uint64_t personVersion_ = 0;
};

}
