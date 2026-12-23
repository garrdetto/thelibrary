#include "scene/Scene.h"

#include <algorithm>
#include <cmath>

#include <glm/gtc/constants.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include "doc/Catalog.h"
#include "doc/Deck.h"
#include "doc/Finishes.h"
#include "doc/Lamps.h"
#include "doc/Pool.h"

namespace hb {

namespace {

/** Rooms are seen from inside while walking, so the view is wider than the orbit camera's. */
constexpr float kWalkFov = 1.02f;

}

glm::mat4 Transform::matrix() const {
  return glm::translate(glm::mat4(1.0f), position) * glm::mat4_cast(rotation) * glm::scale(glm::mat4(1.0f), scale);
}

glm::vec3 OrbitCamera::position() const {
  if (walking) return eye;
  const float cp = std::cos(pitch);
  return target + distance * glm::vec3(cp * std::sin(yaw), std::sin(pitch), cp * std::cos(yaw));
}

glm::mat4 OrbitCamera::view() const {
  return glm::lookAt(position(), walking ? eye + look : target, glm::vec3(0.0f, 1.0f, 0.0f));
}

glm::mat4 OrbitCamera::projection(float aspect) const {
  return glm::perspective(fovY, aspect, nearPlane, farPlane);
}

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
  // Decks lay each finish along their boards' grain: the same finishes again, mapped by the mesh's UVs in metres.
  deckFinishBase_ = static_cast<uint32_t>(materials_.size());
  for (uint32_t i = 0; i < count; ++i) {
    Material material = finishes[i].material;
    material.meshMetres = true;
    addMaterial(material);
  }
  lampMaterial_ = addMaterial({{1.0f, 0.82f, 0.6f}, 0.3f, 0.0f, SurfaceClass::Glossy, nullptr, false, false, 3.0f});
  poolLampMaterial_ = addMaterial({{0.72f, 0.9f, 1.0f}, 0.3f, 0.0f, SurfaceClass::Glossy, nullptr, false, false, 3.0f});
  // Pool water: the water pass shades it with its own optics; the material only gives it a slot.
  waterMaterial_ = addMaterial({{0.02f, 0.05f, 0.06f}, 0.02f, 0.0f, SurfaceClass::Clear});
  lawnMaterial_ = addMaterial({{0.2f, 0.27f, 0.11f}, 1.0f, 0.0f, SurfaceClass::Matte, "lawn"});
  modelMaterialBase_ = static_cast<uint32_t>(materials_.size());
  for (uint32_t i = 0; i < doc::modelPartCount(); ++i) {
    const doc::ModelPart& part = doc::modelPart(i);
    Material material{glm::vec3(1.0f), 1.0f, part.metallic, part.surface, part.set};
    material.meshUv = true;
    material.cutout = part.cutout;
    const std::string_view key(part.set);
    const std::string_view model = key.substr(0, key.find('/'));
    material.foliage = part.cutout && doc::isFoliage(model);
    const std::optional<uint32_t> index = doc::modelFromKey(model);
    const doc::LampInfo* lamp = doc::lampInfo(model);
    if (lamp && index && (lamp->glows >> (i - doc::model(*index).firstPart) & 1u)) material.emissive = 1.4f;
    addMaterial(material);
  }
  modelUse_.assign(doc::modelCount(), 0);
  people_.resize(walk::personCount());
  personMaterialBase_ = static_cast<uint32_t>(materials_.size());
  for (uint32_t i = 0; i < walk::personCount(); ++i) {
    for (uint32_t p = 0; p < walk::kPersonParts; ++p) {
      Material material{glm::vec3(1.0f), 1.0f, 0.0f, SurfaceClass::Matte, walk::person(i).sets[p]};
      material.meshUv = true;
      material.cutout = p == 2;
      addMaterial(material);
    }
  }
  for (uint32_t p = 0; p < walk::kPersonParts; ++p) {
    personEntities_[p] = registry_.create();
    registry_.emplace<Transform>(personEntities_[p]);
    registry_.emplace<MeshRenderer>(personEntities_[p], kPersonMeshBase + p, personMaterialBase_ + p, true, false, 0u);
  }

  Transform ground;
  ground.position.y = -doc::kGroundDrop;
  groundMesh_ = doc::groundMesh(doc::Lot{});
  ground_ = add(BuiltinMesh::Ground, lawnMaterial_, ground, false);
  registry_.get<MeshRenderer>(ground_).flags = RenderGround;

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

void Scene::syncLot(const doc::Document& document) {
  lawn_ = document.lot.lawn;
  const glm::vec2 size(document.lot.width, document.lot.depth);
  if (document.lot.terrain == terrain_ && size == lotSize_) return;
  const bool terrainChanged = !(document.lot.terrain == terrain_);
  terrain_ = document.lot.terrain;
  lotSize_ = size;
  groundMesh_ = doc::groundMesh(document.lot);
  heightMap_ = doc::groundHeightMap(document.lot);
  groundRange_ = doc::groundRange(document.lot);
  groundVersion_++;
  updateDig(document);
  // Deck posts and stairs reach down to the ground, and paths lie on it: regrading moves them.
  if (terrainChanged && std::any_of(document.objects.begin(), document.objects.end(), [](const doc::Object& object) {
        return object.kind == doc::ObjectKind::Deck || object.kind == doc::ObjectKind::Path || object.kind == doc::ObjectKind::Pool ||
          object.kind == doc::ObjectKind::Fence || object.kind == doc::ObjectKind::Bed || object.kind == doc::ObjectKind::Structure || object.kind == doc::ObjectKind::Rug;
      })) {
    rebuildArch(document);
  }
}

void Scene::updateDig(const doc::Document& document) {
  std::vector<std::vector<glm::vec2>> rooms;
  for (const arch::Room& room : arch_.rooms) {
    if (room.level == 0) rooms.push_back(room.polygon);
  }
  std::vector<doc::DigWall> walls;
  for (const doc::Object& object : document.objects) {
    if (object.kind == doc::ObjectKind::Wall && object.level == 0) walls.push_back({object.a, object.b, object.thickness * 0.5f});
  }
  const glm::vec2 lot(document.lot.width, document.lot.depth);
  if (rooms == dugRooms_ && walls == dugWalls_ && lot == dugLot_ && arch_.pools == dugPools_ && digBuilt_) return;
  dugRooms_ = std::move(rooms);
  dugWalls_ = walls;
  dugLot_ = lot;
  dugPools_ = arch_.pools;
  digBuilt_ = true;
  digMap_ = doc::excavation(document.lot, arch_.rooms, walls, arch_.pools);
  digVersion_++;
}

void Scene::setGroundOverlay(bool contours, glm::vec2 brush, float radius) {
  const bool finite = std::isfinite(brush.x) && std::isfinite(brush.y) && std::isfinite(radius);
  groundOverlay_ = glm::vec4(contours ? 1.0f : 0.0f, finite ? brush.x : 0.0f, finite ? brush.y : 0.0f, finite ? std::clamp(radius, 0.0f, 50.0f) : 0.0f);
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
  renderer.flags = flagsFor(object.id);
}

void Scene::removeItem(doc::ObjectId id) {
  auto it = items_.find(id);
  if (it == items_.end()) return;
  for (const entt::entity entity : it->second.parts) registry_.destroy(entity);
  if (it->second.model < modelUse_.size() && modelUse_[it->second.model] > 0) modelUse_[it->second.model]--;
  items_.erase(it);
}

void Scene::applyItem(ItemState& state, const doc::Object& object, const doc::Document& document) {
  const doc::ModelInfo& model = doc::model(object.model);
  if (state.parts.size() != model.partCount || state.model != object.model) {
    for (const entt::entity entity : state.parts) registry_.destroy(entity);
    state.parts.clear();
    if (state.model < modelUse_.size() && modelUse_[state.model] > 0 && state.placed) modelUse_[state.model]--;
    for (uint32_t p = 0; p < model.partCount; ++p) {
      const entt::entity entity = registry_.create();
      registry_.emplace<Transform>(entity);
      registry_.emplace<MeshRenderer>(entity);
      registry_.emplace<DocObject>(entity, object.id);
      state.parts.push_back(entity);
    }
    state.model = object.model;
    modelUse_[state.model]++;
    state.placed = true;
  }
  const doc::ItemPlacement placement = doc::placeItem(document, object);
  state.level = object.level;
  state.host = object.host;
  state.elevation = object.position.y;
  state.height = object.size.y;
  state.valid = placement.valid;
  Transform transform;
  transform.position = placement.base;
  transform.rotation = glm::angleAxis(placement.yaw, glm::vec3(0.0f, 1.0f, 0.0f));
  transform.scale = object.size / glm::max(model.size, glm::vec3(1e-3f));
  for (uint32_t p = 0; p < state.parts.size(); ++p) {
    registry_.get<Transform>(state.parts[p]) = transform;
    MeshRenderer& renderer = registry_.get<MeshRenderer>(state.parts[p]);
    const uint32_t part = model.firstPart + p;
    renderer.mesh = kModelMeshBase + part;
    renderer.material = modelMaterialBase_ + part;
    renderer.castsShadow = true;
    renderer.visible = placement.valid;
  }
  state.lamp.reset();
  if (const doc::LampInfo* lamp = placement.valid ? doc::lampInfo(model.key) : nullptr) {
    const glm::vec3 offset = transform.rotation * (lamp->at * object.size);
    state.lamp = arch::Lamp{object.id, placement.base + offset, lamp->colour, lamp->intensity, lamp->range};
  }
  setItemFlags(object.id);
}

void Scene::gatherLamps() {
  std::vector<arch::Lamp> lamps;
  for (const auto& [id, state] : items_) {
    if (state.lamp) lamps.push_back(*state.lamp);
  }
  std::sort(lamps.begin(), lamps.end(), [](const arch::Lamp& a, const arch::Lamp& b) { return a.owner < b.owner; });
  const bool same = lamps.size() == itemLamps_.size() && std::equal(lamps.begin(), lamps.end(), itemLamps_.begin(), [](const arch::Lamp& a, const arch::Lamp& b) {
    return a.owner == b.owner && a.position == b.position && a.intensity == b.intensity && a.colour == b.colour;
  });
  if (same) return;
  itemLamps_ = std::move(lamps);
  lightVersion_++;
}

void Scene::setItemFlags(doc::ObjectId id) {
  auto it = items_.find(id);
  if (it == items_.end()) return;
  for (const entt::entity entity : it->second.parts) {
    MeshRenderer& renderer = registry_.get<MeshRenderer>(entity);
    renderer.flags = flagsFor(id);
  }
}

void Scene::syncDocument(const doc::Document& document, const std::unordered_set<doc::ObjectId>& dirty, bool all) {
  if (all) {
    for (auto& [id, entity] : objects_) registry_.destroy(entity);
    objects_.clear();
    while (!items_.empty()) removeItem(items_.begin()->first);
    lotRect_ = glm::vec4(-document.lot.width * 0.5f, -document.lot.depth * 0.5f, document.lot.width * 0.5f, document.lot.depth * 0.5f);
    for (const doc::Object& object : document.objects) {
      if (object.kind == doc::ObjectKind::Item) {
        applyItem(items_[object.id], object, document);
        continue;
      }
      if (object.kind != doc::ObjectKind::Block) continue;
      const entt::entity entity = add(BuiltinMesh::Box, 0, Transform{});
      registry_.emplace<DocObject>(entity, object.id);
      objects_[object.id] = entity;
      applyObject(entity, object);
    }
    gatherLamps();
    rebuildArch(document);
    return;
  }
  bool archDirty = false;
  for (const doc::ObjectId id : dirty) {
    const doc::Object* object = document.find(id);
    if (object && object->kind == doc::ObjectKind::Item) {
      applyItem(items_[id], *object, document);
      continue;
    }
    if (!object) removeItem(id);
    if (archIds_.count(id) || (object && object->kind != doc::ObjectKind::Block)) archDirty = true;
    if (object && object->kind != doc::ObjectKind::Block) object = nullptr;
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
  gatherLamps();
  if (archDirty) {
    // Wall items follow their wall, so a wall edit moves them even though their own records did not change.
    for (auto& [id, state] : items_) {
      if (state.host == doc::kNoObject) continue;
      if (const doc::Object* object = document.find(id)) applyItem(state, *object, document);
    }
    rebuildArch(document);
  } else {
    updateVisibility();
  }
}

void Scene::rebuildArch(const doc::Document& document) {
  arch::Model next = arch::build(document);
  archIds_.clear();
  for (const doc::Object& object : document.objects) {
    if (object.kind != doc::ObjectKind::Block && object.kind != doc::ObjectKind::Item) archIds_.insert(object.id);
  }
  std::vector<uint64_t> versions(next.parts.size());
  for (size_t i = 0; i < next.parts.size(); ++i) {
    const bool same = i < arch_.parts.size() && i < dynamicVersions_.size() && arch_.parts[i].mesh == next.parts[i].mesh;
    versions[i] = same ? dynamicVersions_[i] : ++dynamicCounter_;
  }
  arch_ = std::move(next);
  lightVersion_++;
  dynamicVersions_ = std::move(versions);
  updateDig(document);
  while (archEntities_.size() > arch_.parts.size()) {
    registry_.destroy(archEntities_.back());
    archEntities_.pop_back();
  }
  while (archEntities_.size() < arch_.parts.size()) {
    const entt::entity entity = registry_.create();
    registry_.emplace<Transform>(entity);
    registry_.emplace<MeshRenderer>(entity);
    registry_.emplace<ArchPartRef>(entity, static_cast<uint32_t>(archEntities_.size()));
    archEntities_.push_back(entity);
  }
  const uint32_t lastFinish = doc::finishCount() - 1;
  for (size_t i = 0; i < arch_.parts.size(); ++i) {
    MeshRenderer& renderer = registry_.get<MeshRenderer>(archEntities_[i]);
    renderer.mesh = static_cast<uint32_t>(BuiltinMesh::Count) + static_cast<uint32_t>(i);
    const arch::Part& part = arch_.parts[i];
    if (part.finish == deck::kLampFinish) renderer.material = lampMaterial_;
    else if (part.finish == pool::kPoolLampFinish) renderer.material = poolLampMaterial_;
    else if (part.finish == pool::kWaterFinish) renderer.material = waterMaterial_;
    else renderer.material = (part.meshUv ? deckFinishBase_ : finishBase_) + std::min(part.finish, lastFinish);
    renderer.castsShadow = part.castsShadow;
  }
  partVisible_.assign(arch_.parts.size(), 0);
  if (camera_.walking) world_.build(document, arch_);
  poseLeaves();
  placePlants();
  applyArchHighlight();
  updateVisibility();
}

void Scene::applyArchHighlight() {
  for (size_t i = 0; i < archEntities_.size(); ++i) {
    MeshRenderer& renderer = registry_.get<MeshRenderer>(archEntities_[i]);
    const doc::ObjectId owner = arch_.parts[i].owner;
    const uint32_t surface = arch_.parts[i].surface;
    const uint32_t base = surface == static_cast<uint32_t>(pool::Surface::Water) ? RenderWater
      : surface == static_cast<uint32_t>(pool::Surface::Underwater) ? RenderUnderwater : 0u;
    renderer.flags = base | flagsFor(owner);
  }
  for (const auto& [entity, owner] : plantEntities_) registry_.get<MeshRenderer>(entity).flags = flagsFor(owner);
}

void Scene::placePlants() {
  const auto same = [](const arch::Plant& p, const arch::Plant& q) {
    return p.owner == q.owner && p.model == q.model && p.position == q.position && p.yaw == q.yaw && p.scale == q.scale;
  };
  if (std::equal(plants_.begin(), plants_.end(), arch_.plants.begin(), arch_.plants.end(), same)) return;
  for (const arch::Plant& plant : plants_) {
    if (plant.model < modelUse_.size() && modelUse_[plant.model] > 0) modelUse_[plant.model]--;
  }
  for (const auto& [entity, owner] : plantEntities_) registry_.destroy(entity);
  plantEntities_.clear();
  plants_ = arch_.plants;
  for (const arch::Plant& plant : plants_) {
    if (plant.model >= modelUse_.size()) continue;
    modelUse_[plant.model]++;
    const doc::ModelInfo& model = doc::model(plant.model);
    Transform transform;
    transform.position = plant.position;
    transform.rotation = glm::angleAxis(glm::radians(plant.yaw), glm::vec3(0.0f, 1.0f, 0.0f));
    transform.scale = glm::vec3(plant.scale);
    for (uint32_t p = 0; p < model.partCount; ++p) {
      const entt::entity entity = registry_.create();
      registry_.emplace<Transform>(entity, transform);
      registry_.emplace<MeshRenderer>(entity, kModelMeshBase + model.firstPart + p, modelMaterialBase_ + model.firstPart + p, true, true, 0u);
      plantEntities_.emplace_back(entity, plant.owner);
    }
  }
}

void Scene::poseLeaves() {
  for (size_t i = 0; i < archEntities_.size() && i < arch_.parts.size(); ++i) {
    const int32_t leaf = arch_.parts[i].leaf;
    Transform& transform = registry_.get<Transform>(archEntities_[i]);
    transform = Transform{};
    if (!camera_.walking || leaf < 0 || static_cast<size_t>(leaf) >= arch_.leaves.size()) continue;
    for (const walk::Door& door : world_.doors) {
      if (door.doorway.owner != arch_.leaves[static_cast<size_t>(leaf)].owner) continue;
      const glm::mat4 pose = arch::leafPose(arch_.leaves[static_cast<size_t>(leaf)], door.eased(), door.swing);
      transform.position = glm::vec3(pose[3]);
      transform.rotation = glm::quat_cast(glm::mat3(pose));
      break;
    }
  }
}

void Scene::startWalk(const doc::Document& document, uint32_t person, glm::vec3 near) {
  personIndex_ = std::min(person, walk::personCount() - 1);
  personMeshes_ = {};
  personVersion_++;
  if (camera_.walking) return;
  world_ = walk::World{};
  world_.build(document, arch_);
  walker_ = walk::Walker{};
  walker_.start(world_, near);
  camera_.walking = true;
  camera_.fovY = kWalkFov;
  stepWalk({}, 0.0f);
}

void Scene::stopWalk() {
  camera_.walking = false;
  camera_.fovY = OrbitCamera{}.fovY;
  for (const entt::entity entity : personEntities_) registry_.get<MeshRenderer>(entity).visible = false;
  poseLeaves();
}

void Scene::stepWalk(const walk::Controls& controls, float dt) {
  if (!camera_.walking) return;
  walker_.step(world_, controls, dt);
  camera_.eye = walker_.eye();
  camera_.look = walker_.lookDirection();
  poseLeaves();
  posePerson(dt);
}

bool Scene::givePerson(uint32_t index, const uint8_t* bytes, size_t size) {
  if (index >= people_.size()) return false;
  people_[index] = walk::parsePerson(bytes, size);
  return people_[index].has_value();
}

void Scene::posePerson(float dt) {
  const std::optional<walk::Person>& person = people_[personIndex_];
  if (person) {
    walker_.animate(world_, *person, dt);
    walk::skin(*person, walker_.rig(), personMeshes_);
    personVersion_++;
  }
  for (uint32_t p = 0; p < walk::kPersonParts; ++p) {
    MeshRenderer& renderer = registry_.get<MeshRenderer>(personEntities_[p]);
    renderer.visible = person.has_value();
    renderer.material = personMaterialBase_ + personIndex_ * walk::kPersonParts + p;
    renderer.flags = walker_.bodyShown() ? 0u : static_cast<uint32_t>(RenderShadowOnly);
    Transform& transform = registry_.get<Transform>(personEntities_[p]);
    transform.position = walker_.position();
    transform.rotation = glm::angleAxis(walker_.heading(), glm::vec3(0.0f, 1.0f, 0.0f));
  }
}

void Scene::setView(WallView view, uint32_t level) {
  view_ = view;
  level_ = std::min(level, doc::kMaxLevel);
  updateVisibility();
}

void Scene::updateVisibility() {
  const glm::vec3 eye = camera_.position();
  const glm::vec2 camera(eye.x, eye.z);
  glm::vec2 centre(0.0f);
  uint32_t count = 0;
  for (const arch::WallSummary& wall : arch_.walls) {
    if (wall.level != level_) continue;
    centre += (wall.a + wall.b) * 0.5f;
    count++;
  }
  if (count) centre /= static_cast<float>(count);
  std::unordered_set<doc::ObjectId> cut;
  if (view_ == WallView::Cutaway && count && !camera_.walking) {
    const glm::vec2 toCamera = camera - centre;
    const float reach = glm::length(toCamera);
    for (const arch::WallSummary& wall : arch_.walls) {
      if (wall.level != level_) continue;
      const glm::vec2 offset = (wall.a + wall.b) * 0.5f - centre;
      // Cut the walls on the camera's side of the level, so the rooms behind them show.
      if (reach > 1e-3f && glm::dot(offset, toCamera / reach) > 0.25f) cut.insert(wall.id);
    }
  }
  partVisible_.resize(arch_.parts.size());
  shownOwners_.clear();
  for (size_t i = 0; i < arch_.parts.size(); ++i) {
    const arch::Part& part = arch_.parts[i];
    bool show = false;
    if (view_ == WallView::Full || camera_.walking) {
      show = part.variants & arch::VariantFull;
    } else if (part.role == arch::Role::Roof || part.level > level_) {
      show = false;
    } else if (part.role == arch::Role::Floor || part.role == arch::Role::Ceiling) {
      show = true;
    } else {
      uint32_t variant = arch::VariantFull;
      if (part.level == level_) {
        if (view_ == WallView::Low) variant = arch::VariantLow;
        else if (view_ == WallView::Hidden) variant = arch::VariantBase;
        else if (cut.count(part.wall)) variant = arch::VariantLow;
      }
      show = part.variants & variant;
    }
    partVisible_[i] = show ? 1 : 0;
    if (show) shownOwners_.insert(part.owner);
    if (i < archEntities_.size()) registry_.get<MeshRenderer>(archEntities_[i]).visible = show;
  }

  // Items follow the view like the walls: nothing above the active floor, nothing on a wall the view cuts down past the cut, and in
  // the low and plan views nothing that hangs above the cut.
  hiddenItems_.clear();
  for (auto& [id, state] : items_) {
    bool hidden = false;
    if (view_ != WallView::Full && !camera_.walking) {
      if (state.level > level_) {
        hidden = true;
      } else if (state.level == level_) {
        const float top = state.elevation + state.height;
        const bool lowView = view_ == WallView::Low || view_ == WallView::Hidden;
        if (state.host != doc::kNoObject) {
          hidden = view_ == WallView::Hidden || ((lowView || cut.count(state.host)) && top > arch::kLowCut);
        } else {
          hidden = lowView && state.elevation > arch::kLowCut;
        }
      }
    }
    if (hidden) hiddenItems_.insert(id);
    for (const entt::entity entity : state.parts) {
      MeshRenderer& renderer = registry_.get<MeshRenderer>(entity);
      renderer.visible = !hidden && state.valid;
    }
  }
}

uint32_t Scene::flagsFor(doc::ObjectId id) const {
  if (id == doc::kNoObject) return 0;
  return (id == selected_ ? RenderHighlight : 0u) | (id == ghost_ ? RenderGhost : 0u);
}

void Scene::applyFlags() {
  for (auto& [id, entity] : objects_) registry_.get<MeshRenderer>(entity).flags = flagsFor(id);
  for (auto& [itemId, state] : items_) setItemFlags(itemId);
  applyArchHighlight();
}

void Scene::setSelected(doc::ObjectId id) {
  if (selected_ == id) {
    if (auto it = objects_.find(selected_); it != objects_.end()) registry_.get<MeshRenderer>(it->second).flags = flagsFor(id);
    return;
  }
  selected_ = id;
  applyFlags();
}

void Scene::setGhost(doc::ObjectId id) {
  if (ghost_ == id) return;
  ghost_ = id;
  applyFlags();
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
