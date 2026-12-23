#define DOCTEST_CONFIG_NO_EXCEPTIONS_BUT_WITH_ALL_ASSERTS
#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <string>
#include <vector>

#include <glm/gtc/constants.hpp>

#include "doc/Arch.h"
#include "doc/Area.h"
#include "doc/Catalog.h"
#include "doc/Document.h"
#include "doc/Editor.h"
#include "doc/Garden.h"
#include "doc/Placed.h"
#include "doc/Polygon.h"
#include "doc/Stairs.h"

using namespace hb::doc;
namespace arch = hb::arch;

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

Object openingObject(ObjectKind kind, ObjectId host, uint32_t style, float offset, float width, float sill, float height, uint32_t flags = 0) {
  Object object;
  object.kind = kind;
  object.host = host;
  object.style = style;
  object.position = {offset, sill, 0.0f};
  object.size = {width, height, 0.0f};
  object.flags = flags;
  object.finish = defaultFinish("trim-white");
  object.finish2 = defaultFinish("paint-black");
  return object;
}

Object placed(ObjectKind kind, uint32_t style, glm::vec2 at, uint32_t flags, uint32_t level = 0) {
  const PlacedStyle& info = placedStyle(kind, style);
  Object object;
  object.kind = kind;
  object.style = style;
  object.position = {at.x, 0.0f, at.y};
  object.yawDegrees = 30.0f;
  object.size = info.size;
  object.finish = defaultFinish(info.finish);
  object.finish2 = defaultFinish(info.finish2);
  object.finish3 = defaultFinish(info.finish3);
  object.flags = flags;
  object.level = level;
  return object;
}

void house(Editor& editor, uint32_t level = 0) {
  const std::vector<glm::vec2> corners{{-5.0f, -4.0f}, {5.0f, -4.0f}, {5.0f, 4.0f}, {-5.0f, 4.0f}};
  for (size_t i = 0; i < 4; ++i) editor.create(wallObject(corners[i], corners[(i + 1) % 4], level));
}

bool sound(const arch::Model& model) {
  const uint32_t finishes = finishCount();
  for (const arch::Part& part : model.parts) {
    if (part.mesh.empty() || part.mesh.indices.size() % 3 != 0) return false;
    if (part.finish >= finishes && part.finish < 0xFFFFFF00u) return false;
    if (part.leaf >= static_cast<int32_t>(model.leaves.size())) return false;
    for (const uint32_t index : part.mesh.indices) {
      if (index >= part.mesh.vertices.size()) return false;
    }
    for (const hb::Vertex& v : part.mesh.vertices) {
      if (!std::isfinite(v.position.x + v.position.y + v.position.z + v.normal.x + v.normal.y + v.normal.z + v.uv.x + v.uv.y)) return false;
      if (std::abs(glm::length(v.normal) - 1.0f) > 0.02f) return false;
    }
  }
  return true;
}

struct Extent {
  glm::vec3 lo{1e9f};
  glm::vec3 hi{-1e9f};
  size_t vertices = 0;
};

Extent extentOf(const arch::Model& model, ObjectId owner, bool leavesOnly = false) {
  Extent out;
  for (const arch::Part& part : model.parts) {
    if (part.owner != owner || (leavesOnly && part.leaf < 0)) continue;
    for (const hb::Vertex& v : part.mesh.vertices) {
      out.lo = glm::min(out.lo, v.position);
      out.hi = glm::max(out.hi, v.position);
    }
    out.vertices += part.mesh.vertices.size();
  }
  return out;
}

bool same(const glm::mat4& a, const glm::mat4& b) {
  for (int c = 0; c < 4; ++c) {
    for (int r = 0; r < 4; ++r) {
      if (std::abs(a[c][r] - b[c][r]) > 1e-4f) return false;
    }
  }
  return true;
}

}

TEST_CASE("every door style builds, with leaves that open and hang closed") {
  for (uint32_t style = 0; style < kDoorStyleCount; ++style) {
    CAPTURE(std::string(doorStyleKey(style)));
    for (const uint32_t flags : {0u, kOpeningMirror | kOpeningShutters | kOpeningCap}) {
      Editor editor;
      house(editor);
      const bool garage = style >= kFirstGarageStyle;
      const ObjectId id = editor.create(openingObject(ObjectKind::Door, 1, style, 5.0f, garage ? 3.0f : style == 24 || style == 25 ? 3.2f : 1.0f, 0.0f, garage ? 2.2f : 2.1f, flags));
      REQUIRE(id != kNoObject);
      const arch::Model model = arch::build(editor.document());
      CHECK(sound(model));
      REQUIRE(model.doorways.size() == 1);
      CHECK(model.doorways[0].owner == id);
      CHECK(model.doorways[0].garage == garage);
      CHECK(model.leaves.size() >= 1);
      size_t moving = 0;
      for (const arch::Part& part : model.parts) moving += part.leaf >= 0 ? 1 : 0;
      CHECK(moving > 0);
      for (const arch::Leaf& leaf : model.leaves) {
        CHECK(same(arch::leafPose(leaf, 0.0f, 1.0f), glm::mat4(1.0f)));
        CHECK(!same(arch::leafPose(leaf, 1.0f, 1.0f), glm::mat4(1.0f)));
      }
    }
  }
}

TEST_CASE("a hinged leaf swings to the side asked for, mirrored or not") {
  for (const uint32_t flags : {0u, kOpeningMirror}) {
    Editor editor;
    house(editor);
    editor.create(openingObject(ObjectKind::Door, 1, 0, 5.0f, 0.9f, 0.0f, 2.05f, flags));
    const arch::Model model = arch::build(editor.document());
    REQUIRE(model.leaves.size() == 1);
    const arch::Leaf& leaf = model.leaves[0];
    CHECK(leaf.along.x == doctest::Approx(flags ? -1.0f : 1.0f));
    const glm::vec3 free = leaf.pivot + leaf.along * leaf.width;
    for (const float swing : {1.0f, -1.0f}) {
      const glm::vec3 open = glm::vec3(arch::leafPose(leaf, 1.0f, swing) * glm::vec4(free, 1.0f));
      CHECK(glm::dot(open - leaf.pivot, leaf.normal) * swing > leaf.width * 0.9f);
    }
  }
}

TEST_CASE("folding leaves stay joined and rolled sections end up under the ceiling") {
  Editor editor;
  house(editor);
  editor.create(openingObject(ObjectKind::Door, 1, static_cast<uint32_t>(DoorStyle::FoldingWall), 5.0f, 3.2f, 0.0f, 2.2f));
  const arch::Model folding = arch::build(editor.document());
  REQUIRE(folding.leaves.size() == 4);
  for (const float open : {0.3f, 0.7f, 1.0f}) {
    for (size_t i = 0; i + 1 < 4; ++i) {
      const arch::Leaf& a = folding.leaves[i];
      const glm::vec3 joint = folding.leaves[0].pivot + a.along * (a.width * static_cast<float>(i + 1));
      const glm::vec3 p = glm::vec3(arch::leafPose(a, open, 1.0f) * glm::vec4(joint, 1.0f));
      const glm::vec3 q = glm::vec3(arch::leafPose(folding.leaves[i + 1], open, 1.0f) * glm::vec4(joint, 1.0f));
      CHECK(glm::distance(p, q) < 0.001f);
    }
  }
  Editor other;
  house(other);
  other.create(openingObject(ObjectKind::Door, 1, static_cast<uint32_t>(DoorStyle::GarageRaised), 5.0f, 3.0f, 0.0f, 2.2f));
  const arch::Model rolling = arch::build(other.document());
  REQUIRE(rolling.leaves.size() >= 3);
  for (const arch::Leaf& leaf : rolling.leaves) {
    const glm::vec3 foot = leaf.pivot + glm::vec3(0.0f, leaf.y0, 0.0f);
    const glm::vec3 up = glm::vec3(arch::leafPose(leaf, 1.0f, 1.0f) * glm::vec4(foot, 1.0f));
    CHECK(up.y - leaf.pivot.y > 1.75f);
    // The doors roll inward: the house lies toward +z from its first wall.
    CHECK(up.z >= foot.z - 1e-3f);
  }
}

TEST_CASE("every window style builds, plain and with its trimmings") {
  for (uint32_t style = 0; style < kWindowStyleCount; ++style) {
    CAPTURE(std::string(windowStyleKey(style)));
    for (const uint32_t flags : {0u, kOpeningShutters | kOpeningBox | kOpeningCap}) {
      Editor editor;
      house(editor);
      const ObjectId id = editor.create(openingObject(ObjectKind::Window, 1, style, 5.0f, 1.4f, 0.9f, 1.3f, flags));
      REQUIRE(id != kNoObject);
      const arch::Model model = arch::build(editor.document());
      CHECK(sound(model));
      const uint32_t glass = defaultFinish("glass-clear");
      const bool glazed = std::any_of(model.parts.begin(), model.parts.end(), [&](const arch::Part& part) { return part.owner == id && part.finish == glass; });
      CHECK((glazed || style == static_cast<uint32_t>(WindowStyle::GlassBlock)));
    }
  }
}

TEST_CASE("a shaped window leaves no gap between its curve and the wall") {
  // The wall's outer face plus the opening's own shape must cover the whole face.
  for (const WindowStyle style : {WindowStyle::Arched, WindowStyle::Gothic, WindowStyle::Round, WindowStyle::Octagon}) {
    Editor plain;
    house(plain);
    Editor shaped;
    house(shaped);
    shaped.create(openingObject(ObjectKind::Window, 1, static_cast<uint32_t>(style), 5.0f, 1.2f, 0.9f, 1.2f));
    const auto faceArea = [](const arch::Model& model) {
      double area = 0.0;
      for (const arch::Part& part : model.parts) {
        if (part.owner != 1 || !(part.variants & arch::VariantFull) || part.finish != defaultFinish("brick-red")) continue;
        for (size_t i = 0; i < part.mesh.indices.size(); i += 3) {
          const glm::vec3 a = part.mesh.vertices[part.mesh.indices[i]].position;
          const glm::vec3 b = part.mesh.vertices[part.mesh.indices[i + 1]].position;
          const glm::vec3 c = part.mesh.vertices[part.mesh.indices[i + 2]].position;
          area += 0.5 * static_cast<double>(glm::length(glm::cross(b - a, c - a)));
        }
      }
      return area;
    };
    const double missing = faceArea(arch::build(plain.document())) - faceArea(arch::build(shaped.document()));
    const double full = 1.2 * 1.2;
    const double expected = style == WindowStyle::Round ? full * glm::pi<double>() / 4.0 : style == WindowStyle::Octagon ? full * 0.8284
      : style == WindowStyle::Arched ? 1.2 * 0.6 + 0.5 * glm::pi<double>() * 0.36 : -1.0;
    if (expected > 0.0) CHECK(missing == doctest::Approx(expected).epsilon(0.015));
    else CHECK((missing > full * 0.5 && missing < full * 0.95));
  }
}

TEST_CASE("every stair, bed, structure, rug and fence style builds soundly, near where it was put") {
  for (const ObjectKind kind : {ObjectKind::Stairs, ObjectKind::Bed, ObjectKind::Structure, ObjectKind::Rug}) {
    for (uint32_t style = 0; style < placedStyleCount(kind); ++style) {
      for (const uint32_t flags : {placedStyle(kind, style).options, 0u, placedOptionMask(kind)}) {
        CAPTURE(std::string(kindKey(kind)));
        CAPTURE(std::string(placedStyle(kind, style).key));
        CAPTURE(flags);
        Editor editor;
        Object object = placed(kind, style, {2.0f, -3.0f}, flags);
        if (kind == ObjectKind::Bed) object.model = style % 9;
        const ObjectId id = editor.create(object);
        REQUIRE(id != kNoObject);
        const arch::Model model = arch::build(editor.document());
        CHECK(sound(model));
        const Extent extent = extentOf(model, id);
        CHECK(extent.vertices > 0);
        CHECK(extent.vertices < 400000);
        const float reach = glm::length(glm::vec2(object.size.x, object.size.z)) * 0.5f + (kind == ObjectKind::Stairs ? 2.6f : 0.9f);
        CHECK(extent.lo.x > 2.0f - reach);
        CHECK(extent.hi.x < 2.0f + reach);
        CHECK(extent.lo.z > -3.0f - reach);
        CHECK(extent.hi.z < -3.0f + reach);
        CHECK(extent.lo.y > -0.6f);
        if (kind == ObjectKind::Structure) CHECK(extent.hi.y < object.size.y + 1.0f);
      }
    }
  }
  for (uint32_t style = 0; style < fenceStyleCount(); ++style) {
    for (const uint32_t flags : {0u, kFenceGate}) {
      CAPTURE(std::string(fenceStyle(style).key));
      Editor editor;
      Object fence;
      fence.kind = ObjectKind::Fence;
      fence.style = style;
      fence.a = {-4.0f, 1.0f};
      fence.b = {4.0f, 3.0f};
      fence.size = {1.2f, fenceStyle(style).height, 0.0f};
      fence.position = {4.0f, 0.0f, 0.0f};
      fence.finish = defaultFinish(fenceStyle(style).finish);
      fence.finish2 = defaultFinish(fenceStyle(style).posts);
      fence.flags = flags;
      const ObjectId id = editor.create(fence);
      REQUIRE(id != kNoObject);
      const arch::Model model = arch::build(editor.document());
      CHECK(sound(model));
      CHECK(extentOf(model, id).vertices > 0);
      CHECK(model.leaves.size() == (flags ? 1u : 0u));
      CHECK(model.doorways.size() == (flags ? 1u : 0u));
    }
  }
}

TEST_CASE("beds are planted with catalog plants inside their edge") {
  for (uint32_t style = 0; style < 5; ++style) {
    for (uint32_t planting = 0; planting < kPlantingCount; ++planting) {
      CAPTURE(std::string(plantingKey(planting)));
      Editor editor;
      Object bed = placed(ObjectKind::Bed, style, {1.0f, 1.0f}, kBedEdging | kBedDense);
      bed.model = planting;
      const ObjectId id = editor.create(bed);
      const arch::Model model = arch::build(editor.document());
      CHECK((planting == 0) == model.plants.empty());
      const auto outline = hb::garden::bedFootprint(*editor.document().find(id));
      for (const arch::Plant& plant : model.plants) {
        CHECK(plant.model < modelCount());
        CHECK(hb::geom::contains(outline, {plant.position.x, plant.position.z}));
      }
    }
  }
}

TEST_CASE("stairs climb one storey in even steps and open the floor above") {
  for (uint32_t style = 0; style < 4; ++style) {
    for (const uint32_t mirror : {0u, kStairMirror}) {
      CAPTURE(style);
      const Object object = placed(ObjectKind::Stairs, style, {0.0f, 0.0f}, mirror);
      const auto layout = hb::stairs::layout(object);
      REQUIRE(layout.treads.size() == static_cast<size_t>(hb::stairs::kRisers - 1));
      for (size_t i = 0; i < layout.treads.size(); ++i) CHECK(layout.treads[i].top == doctest::Approx(hb::stairs::kRise * static_cast<float>(i + 1)));
      Editor editor;
      house(editor, 0);
      house(editor, 1);
      const auto floorArea = [](const arch::Model& model) {
        float area = 0.0f;
        for (const arch::Part& part : model.parts) {
          if (part.role != arch::Role::Floor || part.level != 1) continue;
          for (size_t i = 0; i < part.mesh.indices.size(); i += 3) {
            const glm::vec3 a = part.mesh.vertices[part.mesh.indices[i]].position;
            const glm::vec3 b = part.mesh.vertices[part.mesh.indices[i + 1]].position;
            const glm::vec3 c = part.mesh.vertices[part.mesh.indices[i + 2]].position;
            if (part.mesh.vertices[part.mesh.indices[i]].normal.y > 0.5f) area += 0.5f * glm::length(glm::cross(b - a, c - a));
          }
        }
        return area;
      };
      const float before = floorArea(arch::build(editor.document()));
      CHECK(before == doctest::Approx(80.0f));
      editor.create(object);
      const float after = floorArea(arch::build(editor.document()));
      float opening = 0.0f;
      for (const auto& region : hb::geom::unite(hb::stairs::openings(object))) opening += std::abs(hb::geom::signedArea(region.front()));
      CHECK(opening > 1.0f);
      CHECK(before - after == doctest::Approx(opening).epsilon(0.02));
    }
  }
}

TEST_CASE("each room wears its own floor, ceiling and walls") {
  Editor editor;
  house(editor);
  editor.create(wallObject({0.0f, -4.0f}, {0.0f, 4.0f}));
  Object room;
  room.kind = ObjectKind::Room;
  room.position = {-2.5f, 0.0f, 0.0f};
  room.flags = kRoomFloor | kRoomWalls;
  room.finish = defaultFinish("carpet-navy");
  room.finish2 = defaultFinish("drywall-white");
  room.finish3 = defaultFinish("paint-sage");
  REQUIRE(editor.create(room) != kNoObject);
  const arch::Model model = arch::build(editor.document());
  CHECK(sound(model));
  float carpet = 0.0f;
  float painted = 0.0f;
  bool leaked = false;
  for (const arch::Part& part : model.parts) {
    if (!(part.variants & arch::VariantFull)) continue;
    for (size_t i = 0; i < part.mesh.indices.size(); i += 3) {
      const glm::vec3 a = part.mesh.vertices[part.mesh.indices[i]].position;
      const glm::vec3 b = part.mesh.vertices[part.mesh.indices[i + 1]].position;
      const glm::vec3 c = part.mesh.vertices[part.mesh.indices[i + 2]].position;
      const float area = 0.5f * glm::length(glm::cross(b - a, c - a));
      if (part.finish == room.finish) carpet += area;
      if (part.finish == room.finish3) {
        painted += area;
        leaked = leaked || std::max({a.x, b.x, c.x}) > 0.11f;
      }
    }
  }
  CHECK(carpet == doctest::Approx(40.0f));
  // Four walls round 4.8 × 7.8 m, 3 m high.
  CHECK(painted == doctest::Approx((4.8f + 7.8f) * 2.0f * 3.0f).epsilon(0.01));
  CHECK(!leaked);
}

TEST_CASE("a full document of the largest new records fits the byte limit") {
  uint32_t longest = 0;
  for (uint32_t f = 0; f < finishCount(); ++f) {
    if (finishKey(f).size() > finishKey(longest).size()) longest = f;
  }
  for (const ObjectKind kind : {ObjectKind::Window, ObjectKind::Fence, ObjectKind::Room, ObjectKind::Stairs, ObjectKind::Bed, ObjectKind::Structure, ObjectKind::Rug}) {
    Document document;
    document.name = std::string(kMaxNameBytes, '"');
    document.nextId = 4294967294u;
    document.lot = {kMaxLot, kMaxLot};
    const ObjectId hostId = 4294967293u;
    for (size_t i = 0; i < kMaxObjects; ++i) {
      Object object;
      if (i == 0) object = wallObject({-199.876543f, -199.876543f}, {199.123457f, 199.123457f});
      else if (kind == ObjectKind::Window) object = openingObject(kind, hostId, static_cast<uint32_t>(WindowStyle::FrenchCasement), 100.123457f, 3.876543f, 0.876543f, 1.876543f, kOpeningFlagMask);
      else if (kind == ObjectKind::Fence) {
        object.kind = kind;
        object.style = static_cast<uint32_t>(FenceKind::LatticeTop);
        object.a = {-199.876543f, -199.876543f};
        object.b = {199.123457f, 198.123457f};
        object.size = {3.876543f, 1.876543f, 0.0f};
        object.position = {123.456789f, 0.0f, 0.0f};
        object.flags = kFenceGate;
      } else if (kind == ObjectKind::Room) {
        object.kind = kind;
        object.position = {-199.876543f, 0.0f, -199.876543f};
        object.flags = kRoomFlagMask;
        object.level = kMaxLevel;
      } else {
        uint32_t style = 0;
        for (uint32_t s = 0; s < placedStyleCount(kind); ++s) {
          if (placedStyle(kind, s).key.size() > placedStyle(kind, style).key.size()) style = s;
        }
        object = placed(kind, style, {-199.876543f, -199.876543f}, placedOptionMask(kind));
        object.yawDegrees = 359.876543f;
        object.size = glm::max(placedStyle(kind, style).lo, placedStyle(kind, style).hi - 0.123457f);
        object.model = 1;
      }
      object.id = hostId - static_cast<ObjectId>(i);
      object.name = std::string(kMaxNameBytes, '"');
      object.finish = object.finish2 = object.finish3 = longest;
      document.objects.push_back(object);
    }
    validate(document);
    REQUIRE(document.objects.size() == kMaxObjects);
    // A full terrain grid takes the rest: at most 129 × 129 heights of six characters.
    const size_t bytes = toJson(document).size();
    CAPTURE(std::string(kindKey(kind)));
    MESSAGE(kindKey(kind) << " document: " << bytes << " bytes");
    CHECK(bytes + 129 * 129 * 7 < kMaxDocumentBytes);
  }
}

TEST_CASE("the new records survive a save and reload") {
  Editor editor;
  house(editor);
  Object window = openingObject(ObjectKind::Window, 1, static_cast<uint32_t>(WindowStyle::Bay), 5.0f, 2.0f, 0.5f, 1.5f, kOpeningShutters | kOpeningBox);
  REQUIRE(editor.create(window) != kNoObject);
  for (const ObjectKind kind : {ObjectKind::Stairs, ObjectKind::Bed, ObjectKind::Structure, ObjectKind::Rug}) {
    for (uint32_t style = 0; style < placedStyleCount(kind); ++style) {
      Object object = placed(kind, style, {static_cast<float>(style) * 0.5f, 5.0f}, placedStyle(kind, style).options);
      if (kind == ObjectKind::Bed) object.model = 3;
      REQUIRE(editor.create(object) != kNoObject);
    }
  }
  Object fence;
  fence.kind = ObjectKind::Fence;
  fence.a = {-8.0f, 8.0f};
  fence.b = {8.0f, 8.0f};
  fence.size = {1.0f, 1.1f, 0.0f};
  fence.position = {3.0f, 0.0f, 0.0f};
  fence.flags = kFenceGate;
  REQUIRE(editor.create(fence) != kNoObject);
  Object room;
  room.kind = ObjectKind::Room;
  room.flags = kRoomFloor | kRoomCeiling | kRoomVaulted;
  room.finish = defaultFinish("carpet-navy");
  REQUIRE(editor.create(room) != kNoObject);
  const std::string first = toJson(editor.document());
  Document loaded;
  REQUIRE(fromJson(first, loaded).ok);
  CHECK(loaded.objects.size() == editor.document().objects.size());
  CHECK(loaded.objects == editor.document().objects);
  CHECK(toJson(loaded) == first);
}
