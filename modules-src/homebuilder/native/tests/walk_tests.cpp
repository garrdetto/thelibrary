#define DOCTEST_CONFIG_NO_EXCEPTIONS_BUT_WITH_ALL_ASSERTS
#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>

#include <glm/gtc/constants.hpp>

#include "core/Bvh.h"
#include "doc/Arch.h"
#include "doc/Catalog.h"
#include "doc/Document.h"
#include "doc/Editor.h"
#include "doc/Placed.h"
#include "doc/Stairs.h"
#include "walk/Person.h"
#include "walk/Walker.h"
#include "walk/World.h"

using namespace hb::doc;
namespace arch = hb::arch;
namespace walk = hb::walk;

namespace {

Object wallObject(glm::vec2 a, glm::vec2 b, uint32_t level = 0) {
  Object object;
  object.kind = ObjectKind::Wall;
  object.a = a;
  object.b = b;
  object.thickness = 0.2f;
  object.size = {0.0f, 3.0f, 0.0f};
  object.level = level;
  object.finish = defaultFinish("brick-red");
  object.finish2 = defaultFinish("drywall-white");
  return object;
}

/** A 6 by 6 m house round the origin with a 0.95 m door in its front (+z) wall; two storeys when asked. */
struct House {
  Editor editor;
  ObjectId front = kNoObject;
  ObjectId door = kNoObject;

  explicit House(uint32_t style = 0, bool upstairs = false, float width = 0.95f, float height = 2.1f) {
    EditStatus status = EditStatus::Ok;
    for (uint32_t level = 0; level < (upstairs ? 2u : 1u); ++level) {
      const ObjectId id = editor.create(wallObject({-3.0f, 3.0f}, {3.0f, 3.0f}, level), &status);
      if (level == 0) front = id;
      editor.create(wallObject({3.0f, 3.0f}, {3.0f, -3.0f}, level), &status);
      editor.create(wallObject({3.0f, -3.0f}, {-3.0f, -3.0f}, level), &status);
      editor.create(wallObject({-3.0f, -3.0f}, {-3.0f, 3.0f}, level), &status);
    }
    Object opening;
    opening.kind = ObjectKind::Door;
    opening.host = front;
    opening.style = style;
    opening.position = {3.0f, 0.0f, 0.0f};
    opening.size = {width, height, 0.0f};
    opening.finish = defaultFinish("trim-white");
    opening.finish2 = defaultFinish("paint-black");
    door = editor.create(opening, &status);
    REQUIRE(status == EditStatus::Ok);
  }

  walk::World world() const {
    walk::World out;
    out.build(editor.document(), arch::build(editor.document()));
    return out;
  }
};

struct Bytes {
  std::vector<uint8_t> data;
  template <typename T>
  void put(T value) {
    const size_t at = data.size();
    data.resize(at + sizeof(T));
    std::memcpy(data.data() + at, &value, sizeof(T));
  }
};

/** A stick figure: the 22 named bones, one triangle of skin per part, and two-frame movements. */
std::vector<uint8_t> stickFigure() {
  using walk::Bone;
  const int32_t parents[22] = {-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20};
  const glm::vec3 offsets[22] = {{0, 0, 0}, {0, 0.12f, 0}, {0, 0.12f, 0}, {0, 0.12f, 0}, {0, 0.14f, 0}, {0, 0.1f, 0},
    {0.05f, 0.1f, 0}, {0.12f, 0, 0}, {0, -0.28f, -0.01f}, {0, -0.25f, 0.02f}, {-0.05f, 0.1f, 0}, {-0.12f, 0, 0}, {0, -0.28f, -0.01f}, {0, -0.25f, 0.02f},
    {0.09f, 0, 0}, {0, -0.43f, 0.01f}, {0, -0.42f, -0.02f}, {0, -0.06f, 0.14f}, {-0.09f, 0, 0}, {0, -0.43f, 0.01f}, {0, -0.42f, -0.02f}, {0, -0.06f, 0.14f}};
  Bytes out;
  out.put<uint32_t>(0x31504248);
  out.put<uint32_t>(22);
  out.put<uint32_t>(3);
  out.put<uint32_t>(6);
  out.put<uint32_t>(22);
  for (uint32_t i = 0; i < 22; ++i) out.put<uint32_t>(i);
  std::vector<glm::vec3> rest(22);
  for (int b = 0; b < 22; ++b) {
    rest[b] = parents[b] < 0 ? glm::vec3(0.0f, 0.93f, 0.0f) : rest[parents[b]] + offsets[b];
    out.put<int32_t>(parents[b]);
    out.put(offsets[b]);
    for (int row = 0; row < 3; ++row) {
      for (int column = 0; column < 4; ++column) out.put<float>(column == 3 ? -rest[b][row] : column == row ? 1.0f : 0.0f);
    }
  }
  for (int p = 0; p < 3; ++p) {
    out.put<uint32_t>(3);
    out.put<uint32_t>(3);
  }
  const float strides[6] = {0.0f, 1.4f, 2.4f, 0.0f, 0.0f, 0.0f};
  for (int c = 0; c < 6; ++c) {
    out.put<uint32_t>(2);
    out.put<float>(1.0f);
    out.put<float>(strides[c]);
    out.put<uint32_t>(c < 3 ? 1 : 0);
  }
  for (int p = 0; p < 3; ++p) {
    for (int v = 0; v < 3; ++v) {
      out.put(glm::vec3(0.1f * static_cast<float>(v), 1.0f, 0.0f));
      out.put(glm::vec3(0.0f, 0.0f, 1.0f));
      out.put(glm::vec2(0.0f));
      out.put<uint32_t>(0);
      out.put<uint32_t>(255);
    }
    for (uint32_t i = 0; i < 3; ++i) out.put(i);
  }
  for (int c = 0; c < 6; ++c) {
    for (int f = 0; f < 2; ++f) {
      out.put(glm::vec3(0.0f, 0.93f, 0.0f));
      for (int b = 0; b < 22; ++b) {
        for (int k = 0; k < 4; ++k) out.put<int16_t>(k == 3 ? 32767 : 0);
      }
    }
  }
  return out.data;
}

constexpr float kDt = 1.0f / 60.0f;

/** Walks toward a point for up to `seconds`, turning the view to face it. */
void go(walk::Walker& walker, walk::World& world, glm::vec2 to, float seconds, bool jog = false) {
  for (float t = 0.0f; t < seconds; t += kDt) {
    const glm::vec2 off = to - glm::vec2(walker.feet().x, walker.feet().z);
    if (glm::length(off) < 0.12f) return;
    walk::Controls controls;
    const glm::vec3 look = walker.lookDirection();
    const float turn = std::atan2(off.x, off.y) - std::atan2(look.x, look.z);
    controls.look.x = -(turn - glm::two_pi<float>() * std::round(turn / glm::two_pi<float>()));
    controls.move = {0.0f, 1.0f};
    controls.jog = jog;
    walker.step(world, controls, kDt);
  }
}

}

TEST_CASE("rays find the nearest triangle, as a plain search does") {
  std::vector<hb::Triangle> triangles;
  uint32_t state = 7;
  const auto random = [&state] {
    state = state * 1664525u + 1013904223u;
    return static_cast<float>(state >> 8) / 16777216.0f;
  };
  const auto point = [&](float size) { return (glm::vec3(random(), random(), random()) - 0.5f) * size; };
  for (uint32_t i = 0; i < 400; ++i) {
    const glm::vec3 at = point(20.0f);
    triangles.push_back({at + point(2.0f), at + point(2.0f), at + point(2.0f), i});
  }
  hb::Bvh tree;
  tree.build(triangles);
  int hits = 0;
  for (int i = 0; i < 300; ++i) {
    const glm::vec3 from = point(24.0f);
    const glm::vec3 direction = glm::normalize(point(2.0f) + glm::vec3(1e-3f));
    float best = 30.0f;
    for (const hb::Triangle& t : triangles) {
      const glm::vec3 n = glm::cross(t.b - t.a, t.c - t.a);
      const float along = glm::dot(n, direction);
      if (std::abs(along) < 1e-9f) continue;
      const float d = glm::dot(t.a - from, n) / along;
      if (d < 0.0f || d >= best) continue;
      const glm::vec3 p = from + direction * d;
      const float a = glm::dot(glm::cross(t.b - t.a, p - t.a), n);
      const float b = glm::dot(glm::cross(t.c - t.b, p - t.b), n);
      const float c = glm::dot(glm::cross(t.a - t.c, p - t.c), n);
      if (a >= 0.0f && b >= 0.0f && c >= 0.0f) best = d;
    }
    hb::RayHit hit;
    const bool found = tree.raycast(from, direction, 30.0f, hit);
    CHECK(found == (best < 30.0f));
    if (found) {
      hits++;
      CHECK(hit.t == doctest::Approx(best).epsilon(0.001));
      CHECK(glm::dot(hit.normal, direction) <= 0.0f);
    }
    CHECK(tree.blocked(from, direction, 30.0f) == found);
  }
  CHECK(hits > 25);
}

TEST_CASE("walls stop someone walking, and they slide along them") {
  House house;
  walk::World world = house.world();
  walk::Walker walker;
  walker.place(world, {-1.5f, 0.02f, 0.0f}, 0.0f);
  go(walker, world, {-1.5f, 9.0f}, 6.0f);
  CHECK(walker.feet().z < 3.0f - 0.1f - walk::kRadius + 0.02f);
  CHECK(walker.feet().z > 2.5f);
  walker.place(world, {-2.5f, 0.02f, 0.0f}, 0.0f);
  go(walker, world, {-1.0f, 9.0f}, 1.8f, true);
  CHECK(walker.feet().z < 2.7f);
  walker.place(world, {0.0f, 0.02f, 0.0f}, 0.0f);
  go(walker, world, {9.0f, -9.0f}, 8.0f, true);
  CHECK(std::abs(walker.feet().x) < 2.7f);
  CHECK(std::abs(walker.feet().z) < 2.7f);
}

TEST_CASE("a hinged door opens for someone, away from them, and shuts behind them") {
  House house;
  walk::World world = house.world();
  REQUIRE(world.doors.size() == 1);
  walk::Walker walker;
  walker.start(world, glm::vec3(0.0f));
  CHECK(walker.feet().z > 4.0f);
  CHECK(std::abs(walker.feet().x) < 0.1f);
  CHECK(walker.lookDirection().z < -0.9f);
  CHECK(world.doors[0].open == 0.0f);
  float widest = 0.0f;
  for (int i = 0; i < 60 * 6 && walker.feet().z > 0.5f; ++i) {
    walk::Controls controls;
    controls.move = {0.0f, 1.0f};
    walker.step(world, controls, kDt);
    widest = std::max(widest, world.doors[0].open);
    const float across = walker.feet().z - 3.0f;
    if (std::abs(across) < walk::kRadius) CHECK(world.doors[0].passable());
  }
  CHECK(widest == doctest::Approx(1.0f));
  CHECK(walker.feet().z <= 0.5f);
  const arch::Leaf& leaf = world.leaves()[world.doors[0].leaves[0]];
  const glm::vec3 tip = glm::vec3(arch::leafPose(leaf, 1.0f, world.doors[0].swing) * glm::vec4(leaf.pivot + leaf.along * leaf.width, 1.0f));
  CHECK(tip.z < 2.6f);
  for (int i = 0; i < 90; ++i) walker.step(world, {}, kDt);
  CHECK(world.doors[0].open == 0.0f);
  go(walker, world, {0.0f, 6.0f}, 8.0f);
  CHECK(walker.feet().z > 5.8f);
  const glm::vec3 other = glm::vec3(arch::leafPose(leaf, 1.0f, world.doors[0].swing) * glm::vec4(leaf.pivot + leaf.along * leaf.width, 1.0f));
  CHECK(other.z > 3.4f);
}

TEST_CASE("a door stays shut for someone passing by, and open for someone standing in it") {
  House house;
  walk::World world = house.world();
  walk::Walker walker;
  walker.place(world, {-2.4f, 0.0f, 3.9f}, 0.0f);
  go(walker, world, {2.4f, 3.9f}, 6.0f);
  CHECK(world.doors[0].open == 0.0f);
  walker.place(world, {0.0f, 0.0f, 4.6f}, glm::pi<float>());
  go(walker, world, {0.0f, 3.0f}, 5.0f);
  for (int i = 0; i < 180; ++i) walker.step(world, {}, kDt);
  CHECK(world.doors[0].passable());
}

TEST_CASE("every door style lets someone through") {
  for (uint32_t style = 0; style < kDoorStyleCount; ++style) {
    CAPTURE(style);
    // The usual sizes, as openingWidth and openingHeight in client/editor/plan.ts give them.
    const auto is = [style](std::initializer_list<DoorStyle> styles) {
      return std::any_of(styles.begin(), styles.end(), [style](DoorStyle s) { return static_cast<uint32_t>(s) == style; });
    };
    const float width = style >= static_cast<uint32_t>(DoorStyle::GarageRaised) ? 2.7f
      : is({DoorStyle::Sliding, DoorStyle::SliderWide, DoorStyle::FoldingWall, DoorStyle::Sidelights, DoorStyle::SidelightsTransom, DoorStyle::French, DoorStyle::DoublePanel, DoorStyle::Bifold}) ? 1.75f : 0.95f;
    House house(style, false, width, is({DoorStyle::TransomEntry, DoorStyle::SidelightsTransom, DoorStyle::Pivot}) ? 2.5f : 2.1f);
    walk::World world = house.world();
    walk::Walker walker;
    walker.place(world, {0.0f, 0.02f, 1.0f}, 0.0f);
    go(walker, world, {0.0f, 6.0f}, 12.0f);
    CHECK(walker.feet().z > 5.5f);
  }
}

TEST_CASE("stairs of every shape lead up a storey and back down") {
  for (uint32_t style = 0; style <= static_cast<uint32_t>(StairShape::Spiral); ++style) {
    CAPTURE(style);
    House house(0, true);
    const PlacedStyle& info = placedStyle(ObjectKind::Stairs, style);
    Object stairs;
    stairs.kind = ObjectKind::Stairs;
    stairs.style = style;
    stairs.size = info.size;
    stairs.finish = defaultFinish(info.finish);
    stairs.finish2 = defaultFinish(info.finish2);
    stairs.finish3 = defaultFinish(info.finish3);
    EditStatus status = EditStatus::Ok;
    const ObjectId id = house.editor.create(stairs, &status);
    REQUIRE(status == EditStatus::Ok);
    walk::World world = house.world();
    std::vector<glm::vec2> route;
    for (const hb::stairs::Tread& tread : hb::stairs::layout(*house.editor.document().find(id)).treads) {
      glm::vec2 middle(0.0f);
      for (const glm::vec2 p : tread.outline) middle += p / static_cast<float>(tread.outline.size());
      route.push_back(middle);
    }
    const glm::vec2 last = route.back() + glm::normalize(route.back() - route[route.size() - 2]) * 0.75f;
    const glm::vec2 first = route.front() - glm::normalize(route[1] - route.front()) * 0.6f;
    walk::Walker walker;
    walker.place(world, {first.x, 0.02f, first.y}, 0.0f);
    CHECK(walker.feet().y < 0.1f);
    for (const glm::vec2 p : route) go(walker, world, p, 3.0f);
    go(walker, world, last, 3.0f);
    CHECK(walker.feet().y == doctest::Approx(kStoreyHeight).epsilon(0.02));
    std::reverse(route.begin(), route.end());
    for (const glm::vec2 p : route) go(walker, world, p, 3.0f);
    go(walker, world, first, 3.0f);
    CHECK(walker.feet().y < 0.1f);
  }
}

TEST_CASE("furniture is solid, and nobody walks off a floor's edge") {
  House house;
  const std::optional<uint32_t> table = modelFromKey("dining-table");
  REQUIRE(table);
  Object item;
  item.kind = ObjectKind::Item;
  item.model = *table;
  item.size = model(*table).size;
  item.position = {0.0f, 0.0f, 0.0f};
  EditStatus status = EditStatus::Ok;
  house.editor.create(item, &status);
  REQUIRE(status == EditStatus::Ok);
  walk::World world = house.world();
  walk::Walker walker;
  walker.place(world, {0.0f, 0.02f, 2.2f}, glm::pi<float>());
  go(walker, world, {0.0f, -2.2f}, 3.0f);
  CHECK(walker.feet().z > item.size.z * 0.5f + 0.2f);

  Editor deck;
  Object platform;
  platform.kind = ObjectKind::Block;
  platform.position = {0.0f, 0.0f, 0.0f};
  platform.size = {3.0f, 1.5f, 3.0f};
  deck.create(platform, &status);
  walk::World high;
  high.build(deck.document(), arch::build(deck.document()));
  walker.place(high, {0.0f, 1.5f, 0.0f}, 0.0f);
  CHECK(walker.feet().y == doctest::Approx(1.5f));
  go(walker, high, {5.0f, 0.4f}, 4.0f);
  CHECK(walker.feet().x < 1.6f);
  CHECK(walker.feet().y == doctest::Approx(1.5f));
}

TEST_CASE("the camera stays inside the room with the person") {
  House house;
  walk::World world = house.world();
  walk::Walker walker;
  walker.place(world, {0.0f, 0.02f, -2.4f}, 0.0f);
  for (int i = 0; i < 240; ++i) {
    walk::Controls controls;
    controls.look.x = 0.05f;
    controls.look.y = i < 60 ? -0.02f : 0.01f;
    walker.step(world, controls, kDt);
    CHECK(std::abs(walker.eye().x) < 2.96f);
    CHECK(std::abs(walker.eye().z) < 2.96f);
    CHECK(walker.eye().y > 0.02f);
  }
}

TEST_CASE("a person file is read exactly, and damaged ones are refused") {
  const std::vector<uint8_t> bytes = stickFigure();
  const std::optional<walk::Person> person = walk::parsePerson(bytes.data(), bytes.size());
  REQUIRE(person);
  CHECK(person->joints.size() == 22);
  CHECK(person->movement(walk::Clip::Walk).stride == doctest::Approx(1.4f));
  for (const size_t size : {size_t{0}, size_t{3}, size_t{20}, bytes.size() / 2, bytes.size() - 1}) CHECK_FALSE(walk::parsePerson(bytes.data(), size));
  std::vector<uint8_t> longer = bytes;
  longer.push_back(0);
  CHECK_FALSE(walk::parsePerson(longer.data(), longer.size()));
  uint32_t state = 5;
  for (int i = 0; i < 400; ++i) {
    std::vector<uint8_t> broken = bytes;
    state = state * 1664525u + 1013904223u;
    broken[(state >> 8) % broken.size()] ^= static_cast<uint8_t>(1u + (state >> 3) % 255u);
    if (const std::optional<walk::Person> odd = walk::parsePerson(broken.data(), broken.size())) {
      for (const auto& part : odd->parts) {
        for (const uint32_t index : part.indices) CHECK(index < part.vertices.size());
      }
    }
  }
}

TEST_CASE("the rest pose leaves the skin where it was, and limbs reach what they can") {
  const std::vector<uint8_t> bytes = stickFigure();
  const walk::Person person = *walk::parsePerson(bytes.data(), bytes.size());
  walk::Rig rig;
  walk::Pose pose = person.sample(walk::Clip::Idle, 0.3f);
  rig.solve(person, pose);
  std::array<hb::MeshData, walk::kPersonParts> meshes;
  walk::skin(person, rig, meshes);
  for (size_t v = 0; v < 3; ++v) CHECK(glm::distance(meshes[0].vertices[v].position, person.parts[0].vertices[v].position) < 1e-4f);

  const glm::vec3 target = rig.places[person.bone(walk::Bone::LFoot)] + glm::vec3(0.0f, 0.2f, 0.12f);
  rig.reach(person, pose, walk::Bone::LThigh, walk::Bone::LCalf, walk::Bone::LFoot, target, 1.0f);
  CHECK(glm::distance(rig.places[person.bone(walk::Bone::LFoot)], target) < 0.005f);
  const glm::vec3 far(3.0f, 1.2f, 0.0f);
  rig.reach(person, pose, walk::Bone::LUpperArm, walk::Bone::LForearm, walk::Bone::LHand, far, 1.0f);
  const float arm = glm::distance(rig.places[person.bone(walk::Bone::LHand)], rig.places[person.bone(walk::Bone::LUpperArm)]);
  CHECK(arm < 0.54f);
  CHECK(arm > 0.5f);
}

TEST_CASE("a hand takes the door's handle on the way through") {
  const std::vector<uint8_t> bytes = stickFigure();
  const walk::Person person = *walk::parsePerson(bytes.data(), bytes.size());
  House house;
  walk::World world = house.world();
  walk::Walker walker;
  walker.start(world, glm::vec3(0.0f));
  float nearest = 10.0f;
  for (int i = 0; i < 60 * 6 && walker.feet().z > 0.5f; ++i) {
    walk::Controls controls;
    controls.move = {0.0f, 1.0f};
    walker.step(world, controls, kDt);
    walker.animate(world, person, kDt);
    const arch::Leaf& leaf = world.leaves()[world.doors[0].leaves[0]];
    const glm::vec3 grip = glm::vec3(arch::leafPose(leaf, world.doors[0].eased(), world.doors[0].swing) *
      glm::vec4(leaf.pivot + leaf.along * (leaf.width - 0.09f) + glm::vec3(0.0f, 0.95f, 0.0f), 1.0f));
    for (const walk::Bone hand : {walk::Bone::LHand, walk::Bone::RHand}) {
      const glm::vec3 local = walker.rig().places[person.bone(hand)];
      const float c = std::cos(walker.heading());
      const float s = std::sin(walker.heading());
      nearest = std::min(nearest, glm::distance(grip, walker.position() + glm::vec3(c * local.x + s * local.z, local.y, -s * local.x + c * local.z)));
    }
    for (const glm::vec3& place : walker.rig().places) CHECK(std::isfinite(place.x + place.y + place.z));
  }
  CHECK(nearest < 0.2f);
}
