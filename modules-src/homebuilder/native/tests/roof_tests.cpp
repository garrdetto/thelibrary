#define DOCTEST_CONFIG_NO_EXCEPTIONS_BUT_WITH_ALL_ASSERTS
#include <doctest/doctest.h>

#include <cmath>
#include <string>
#include <vector>

#include "doc/Arch.h"
#include "doc/Document.h"
#include "doc/Editor.h"
#include "doc/Roof.h"

using namespace hb::doc;
namespace arch = hb::arch;

namespace {

Object roofObject(glm::vec3 position, float length, float span, RoofStyle style, float pitch, float overhang = 0.4f, float yaw = 0.0f,
  uint32_t flags = 0) {
  Object object;
  object.kind = ObjectKind::Roof;
  object.position = position;
  object.yawDegrees = yaw;
  object.size = {length, 0.0f, span};
  object.style = static_cast<uint32_t>(style);
  object.pitch = pitch;
  object.overhang = overhang;
  object.finish = defaultFinish("roof-charcoal");
  object.finish2 = defaultFinish("siding-grey");
  object.finish3 = defaultFinish("trim-white");
  object.flags = flags;
  return object;
}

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

void loop(Editor& editor, const std::vector<glm::vec2>& corners, uint32_t level = 0) {
  for (size_t i = 0; i < corners.size(); ++i) editor.create(wallObject(corners[i], corners[(i + 1) % corners.size()], level));
}

struct Triangle {
  glm::dvec3 centre;
  glm::dvec3 normal;
  double area;
  uint32_t finish;
  ObjectId owner;
};

std::vector<Triangle> roofTriangles(const arch::Model& model) {
  std::vector<Triangle> out;
  for (const arch::Part& part : model.parts) {
    if (part.role != arch::Role::Roof) continue;
    for (size_t i = 0; i + 2 < part.mesh.indices.size(); i += 3) {
      const glm::dvec3 a(part.mesh.vertices[part.mesh.indices[i]].position);
      const glm::dvec3 b(part.mesh.vertices[part.mesh.indices[i + 1]].position);
      const glm::dvec3 c(part.mesh.vertices[part.mesh.indices[i + 2]].position);
      out.push_back({(a + b + c) / 3.0, glm::dvec3(part.mesh.vertices[part.mesh.indices[i]].normal), 0.5 * glm::length(glm::cross(b - a, c - a)), part.finish,
        part.owner});
    }
  }
  return out;
}

bool strictlyInside(const arch::ConvexVolume& volume, glm::dvec3 p, double margin) {
  for (const arch::HalfSpace& h : volume) {
    if (glm::dot(h.n, p) - h.d > -margin) return false;
  }
  return true;
}

/** Whether p is well inside any core or slab of the roof with this id. */
bool insideRoof(const std::vector<arch::RoofSolid>& solids, ObjectId id, glm::dvec3 p, double margin = 0.01) {
  for (const arch::RoofSolid& solid : solids) {
    if (solid.object->id != id) continue;
    for (const arch::RoofPiece& piece : solid.pieces) {
      if (strictlyInside(piece.core, p, margin)) return true;
      for (const auto& slab : piece.slabs) {
        if (strictlyInside(slab, p, margin)) return true;
      }
    }
  }
  return false;
}

/** Area of the upward roofing faces of one roof. */
double roofingArea(const arch::Model& model, ObjectId id) {
  double area = 0.0;
  for (const Triangle& t : roofTriangles(model)) {
    if (t.owner == id && t.finish == defaultFinish("roof-charcoal") && t.normal.y > 0.05) area += t.area;
  }
  return area;
}

size_t roofingTriangles(const Document& document) {
  size_t count = 0;
  for (const Triangle& t : roofTriangles(arch::build(document))) {
    if (t.finish == defaultFinish("roof-charcoal")) count++;
  }
  return count;
}

void checkFinite(const arch::Model& model) {
  for (const arch::Part& part : model.parts) {
    CHECK(part.finish < finishCount());
    for (const auto& vertex : part.mesh.vertices) {
      CHECK(std::isfinite(vertex.position.x));
      CHECK(std::isfinite(vertex.position.y));
      CHECK(std::isfinite(vertex.position.z));
      CHECK(glm::length(vertex.normal) == doctest::Approx(1.0f).epsilon(0.001));
    }
    for (const uint32_t index : part.mesh.indices) CHECK(index < part.mesh.vertices.size());
  }
}

}

TEST_CASE("roof trim, features and every style round trip through JSON") {
  Editor editor;
  for (uint32_t style = 0; style < kRoofStyleCount; ++style) {
    Object roof = roofObject({style * 12.0f - 50.0f, 3.0f, 0.0f}, 10.0f, 7.0f, static_cast<RoofStyle>(style), 30.0f, 0.4f, 0.0f,
      kRoofRidgeCaps | (style % 2 ? kRoofGutters : 0u));
    roof.finish3 = defaultFinish("metal-black");
    editor.create(roof);
  }
  Object dormer = roofObject({0.0f, 5.0f, 10.0f}, 3.0f, 2.0f, RoofStyle::Gable, 40.0f, 0.2f, 0.0f, kRoofDormer | kRoofDormerWindow);
  editor.create(dormer);
  const std::string json = toJson(editor.document());
  CHECK(json.find("\"dutch-gable\"") != std::string::npos);
  CHECK(json.find("\"dormer-window\"") != std::string::npos);
  CHECK(json.find("\"trim\":\"metal-black\"") != std::string::npos);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  REQUIRE(loaded.objects.size() == editor.document().objects.size());
  for (size_t i = 0; i < loaded.objects.size(); ++i) CHECK(loaded.objects[i] == editor.document().objects[i]);
}

TEST_CASE("roofs from schema 7 open with white trim and ridge caps") {
  const std::string json = R"({"schema":7,"units":"m","lot":{"width":30,"depth":24},"objects":[{"id":1,"kind":"roof","level":0,
    "position":[0,3,0],"yaw":0,"length":8,"span":6,"style":"hip","pitch":30,"overhang":0.4,"finish":"roof-charcoal","gable":"siding-grey"}]})";
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  REQUIRE(loaded.objects.size() == 1);
  CHECK(loaded.objects[0].finish3 == defaultFinish("trim-white"));
  CHECK(loaded.objects[0].flags == kRoofRidgeCaps);
  CHECK(loaded.objects[0].style == static_cast<uint32_t>(RoofStyle::Hip));
}

TEST_CASE("sanitising keeps roof flags and trim to roofs") {
  Lot lot;
  Object roof = roofObject({0.0f, 3.0f, 0.0f}, 8.0f, 6.0f, RoofStyle::Gable, 30.0f);
  roof.flags = 0xffffffffu;
  roof.finish3 = 100000u;
  sanitize(roof, lot);
  CHECK(roof.flags == kRoofFlagMask);
  CHECK(roof.finish3 == 0u);
  roof.flags = kRoofDormerWindow | kRoofGutters;
  sanitize(roof, lot);
  CHECK(roof.flags == kRoofGutters);
  Object wall = wallObject({0.0f, 0.0f}, {4.0f, 0.0f});
  wall.flags = kRoofGutters;
  wall.finish3 = 3;
  sanitize(wall, lot);
  CHECK(wall.flags == 0u);
  CHECK(wall.finish3 == 0u);
}

TEST_CASE("crossing gables merge: neither roof shows inside the other") {
  Editor editor;
  const ObjectId main = editor.create(roofObject({0.0f, 3.0f, 0.0f}, 14.0f, 8.0f, RoofStyle::Gable, 30.0f));
  const ObjectId wing = editor.create(roofObject({3.0f, 3.0f, 4.0f}, 8.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.4f, 90.0f));
  const arch::Model model = arch::build(editor.document());
  checkFinite(model);
  const auto solids = arch::roofSolids(editor.document());
  size_t checked = 0;
  for (const Triangle& t : roofTriangles(model)) {
    if (t.area < 1e-5) continue;
    const ObjectId other = t.owner == main ? wing : main;
    CHECK_FALSE(insideRoof(solids, other, t.centre));
    checked++;
  }
  CHECK(checked > 20);
  // Alone, each roof is larger than what is left of it once they merge.
  Editor alone;
  const ObjectId mainAlone = alone.create(roofObject({0.0f, 3.0f, 0.0f}, 14.0f, 8.0f, RoofStyle::Gable, 30.0f));
  const ObjectId wingAlone = alone.create(roofObject({3.0f, 3.0f, 4.0f}, 8.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.4f, 90.0f));
  const arch::Model separate = arch::build(alone.document());
  (void)separate;
  Editor mainOnly;
  mainOnly.create(roofObject({0.0f, 3.0f, 0.0f}, 14.0f, 8.0f, RoofStyle::Gable, 30.0f));
  Editor wingOnly;
  wingOnly.create(roofObject({3.0f, 3.0f, 4.0f}, 8.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.4f, 90.0f));
  const double mainFull = roofingArea(arch::build(mainOnly.document()), mainOnly.document().objects[0].id);
  const double wingFull = roofingArea(arch::build(wingOnly.document()), wingOnly.document().objects[0].id);
  const double mainCut = roofingArea(model, main);
  const double wingCut = roofingArea(model, wing);
  CHECK(mainCut < mainFull - 1.0);
  CHECK(wingCut < wingFull - 1.0);
  CHECK(mainCut > mainFull * 0.6);
  CHECK(wingCut > wingFull * 0.3);
  CHECK(mainAlone != wingAlone);
}

TEST_CASE("the wing's gable wall inside the main roof is cut away") {
  Editor editor;
  const ObjectId main = editor.create(roofObject({0.0f, 3.0f, 0.0f}, 14.0f, 8.0f, RoofStyle::Gable, 30.0f));
  const ObjectId wing = editor.create(roofObject({3.0f, 3.0f, 4.0f}, 8.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.4f, 90.0f));
  const arch::Model model = arch::build(editor.document());
  const auto solids = arch::roofSolids(editor.document());
  size_t walls = 0;
  for (const Triangle& t : roofTriangles(model)) {
    if (t.owner != wing || t.finish != defaultFinish("siding-grey") || t.area < 1e-5) continue;
    walls++;
    CHECK_FALSE(insideRoof(solids, main, t.centre));
  }
  // The outer gable end stays.
  CHECK(walls >= 2);
}

TEST_CASE("ridge and hip caps follow each ridge unbroken") {
  const auto capTriangles = [](std::vector<Object> roofs) {
    Editor with;
    Editor without;
    for (Object roof : roofs) {
      roof.flags |= kRoofRidgeCaps;
      with.create(roof);
      roof.flags &= ~kRoofRidgeCaps;
      without.create(roof);
    }
    return roofingTriangles(with.document()) - roofingTriangles(without.document());
  };
  // Each cap is two strips, two lips and two end pieces: 14 triangles.
  CHECK(capTriangles({roofObject({0.0f, 3.0f, 0.0f}, 10.0f, 6.0f, RoofStyle::Gable, 35.0f)}) == 14);
  CHECK(capTriangles({roofObject({0.0f, 3.0f, 0.0f}, 10.0f, 6.0f, RoofStyle::Hip, 35.0f)}) == 5 * 14);
  CHECK(capTriangles({roofObject({0.0f, 3.0f, 0.0f}, 10.0f, 6.0f, RoofStyle::Shed, 20.0f)}) == 0);
  CHECK(capTriangles({roofObject({0.0f, 3.0f, 0.0f}, 10.0f, 6.0f, RoofStyle::Butterfly, 10.0f)}) == 0);
  // Cutting the main roof for a crossing wing splits its faces, but each ridge keeps one cap.
  CHECK(capTriangles({roofObject({0.0f, 3.0f, 0.0f}, 14.0f, 8.0f, RoofStyle::Gable, 30.0f),
          roofObject({3.0f, 3.0f, 4.0f}, 8.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.4f, 90.0f)}) == 2 * 14);
  // Two roofs end to end along one ridge line each keep their own cap.
  CHECK(capTriangles({roofObject({-3.0f, 3.0f, 0.0f}, 6.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.0f),
          roofObject({3.0f, 3.0f, 0.0f}, 6.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.0f)}) == 2 * 14);
}

TEST_CASE("a dormer cuts its hole in the roof below and walls it in, with a window") {
  Editor editor;
  const ObjectId main = editor.create(roofObject({0.0f, 3.0f, 0.0f}, 10.0f, 8.0f, RoofStyle::Gable, 40.0f));
  // Ridge across the main roof's, its front (+x of its own frame) facing +z.
  const ObjectId dormer =
    editor.create(roofObject({0.0f, 4.2f, 2.0f}, 3.0f, 1.8f, RoofStyle::Gable, 40.0f, 0.15f, -90.0f, kRoofDormer | kRoofDormerWindow));
  const arch::Model model = arch::build(editor.document());
  checkFinite(model);
  const auto solids = arch::roofSolids(editor.document());
  REQUIRE(solids.size() == 2);
  CHECK(solids[1].foot == doctest::Approx(3.0));
  REQUIRE(solids[1].window.size() == 4);
  const double sill = solids[1].window[0].y;
  const double mainAtFront = arch::roofSurfaceAt(solids, {solids[1].window[0].x, solids[1].window[0].z}, solids[1].object);
  CHECK(sill > mainAtFront);
  size_t glass = 0;
  size_t dormerWalls = 0;
  for (const Triangle& t : roofTriangles(model)) {
    if (t.area < 1e-5) continue;
    if (t.finish == defaultFinish("glass-clear")) glass++;
    if (t.owner == main && t.finish == defaultFinish("roof-charcoal") && t.normal.y > 0.05) CHECK_FALSE(insideRoof(solids, dormer, t.centre));
    if (t.owner == dormer && t.finish == defaultFinish("siding-grey")) {
      dormerWalls++;
      CHECK_FALSE(insideRoof(solids, main, t.centre));
    }
  }
  CHECK(glass >= 2);
  CHECK(dormerWalls > 4);
  // The hole: less main roofing than without the dormer.
  Editor plain;
  const ObjectId alone = plain.create(roofObject({0.0f, 3.0f, 0.0f}, 10.0f, 8.0f, RoofStyle::Gable, 40.0f));
  CHECK(roofingArea(model, main) < roofingArea(arch::build(plain.document()), alone) - 1.0);
}

TEST_CASE("every roof style builds a closed, finite roof over its footprint") {
  for (uint32_t style = 0; style < kRoofStyleCount; ++style) {
    CAPTURE(style);
    Editor editor;
    const float pitch = style == static_cast<uint32_t>(RoofStyle::Flat) ? 0.0f : 30.0f;
    const ObjectId id = editor.create(roofObject({0.0f, 3.0f, 0.0f}, 12.0f, 8.0f, static_cast<RoofStyle>(style), pitch, 0.4f, 0.0f, kRoofGutters));
    const arch::Model model = arch::build(editor.document());
    checkFinite(model);
    // The roofing seen from above covers the footprint with its overhang (12.8 × 8.8 m) once.
    double plan = 0.0;
    for (const Triangle& t : roofTriangles(model)) {
      if (t.owner == id && t.finish == defaultFinish("roof-charcoal") && t.normal.y > 0.05) plan += t.area * t.normal.y;
    }
    CHECK(plan == doctest::Approx(12.8 * 8.8).epsilon(0.03));
  }
}

TEST_CASE("gutters hang on the eaves and their downspouts reach the ground") {
  Editor editor;
  editor.create(roofObject({0.0f, 3.0f, 0.0f}, 10.0f, 6.0f, RoofStyle::Gable, 30.0f, 0.4f, 0.0f, kRoofGutters));
  const arch::Model model = arch::build(editor.document());
  float lowest = 1e9f;
  for (const arch::Part& part : model.parts) {
    if (part.finish != defaultFinish("trim-white")) continue;
    for (const auto& vertex : part.mesh.vertices) lowest = std::min(lowest, vertex.position.y);
  }
  CHECK(lowest == doctest::Approx(0.0f).epsilon(0.001));
}

TEST_CASE("auto roof covers a rectangle with one roof to the walls' outer faces") {
  Editor editor;
  loop(editor, {{-5.0f, -3.5f}, {5.0f, -3.5f}, {5.0f, 3.5f}, {-5.0f, 3.5f}});
  const arch::Model model = arch::build(editor.document());
  const auto roofs = arch::autoRoofs(editor.document(), model, 0, static_cast<uint32_t>(RoofStyle::Gable));
  REQUIRE(roofs.size() == 1);
  CHECK(roofs[0].size.x == doctest::Approx(10.2f).epsilon(0.001));
  CHECK(roofs[0].size.z == doctest::Approx(7.2f).epsilon(0.001));
  CHECK(roofs[0].position.y == doctest::Approx(3.0f));
  CHECK(std::abs(roofs[0].position.x) < 1e-3f);
  CHECK(roofs[0].finish2 == defaultFinish("brick-red"));
  CHECK(roofs[0].flags == (kRoofRidgeCaps | kRoofGutters));
  CHECK(arch::autoRoofs(editor.document(), model, 1, 0).empty());
}

TEST_CASE("auto roof splits an L into a main roof and a wing that runs into it") {
  Editor editor;
  // Centred on the default 30 × 24 m lot: x from -6 to 6, z from -7 to 7.
  loop(editor, {{-6.0f, -7.0f}, {6.0f, -7.0f}, {6.0f, 1.0f}, {0.0f, 1.0f}, {0.0f, 7.0f}, {-6.0f, 7.0f}});
  const arch::Model model = arch::build(editor.document());
  auto roofs = arch::autoRoofs(editor.document(), model, 0, static_cast<uint32_t>(RoofStyle::Gable));
  REQUIRE(roofs.size() == 2);
  for (Object& roof : roofs) editor.create(roof);
  const auto solids = arch::roofSolids(editor.document());
  // Every point of the floor is under a roof.
  for (float x = -5.5f; x < 6.0f; x += 1.0f) {
    for (float z = -6.5f; z < 7.0f; z += 1.0f) {
      if (x > 0.0f && z > 1.0f) continue;
      CHECK(arch::roofSurfaceAt(solids, {x, z}) > 3.0);
    }
  }
  // The wing's ridge crosses the main roof's and stops at it.
  const float yaw0 = std::fmod(roofs[0].yawDegrees, 180.0f);
  const float yaw1 = std::fmod(roofs[1].yawDegrees, 180.0f);
  CHECK(std::abs(std::abs(yaw0 - yaw1) - 90.0f) < 1e-3f);
  const arch::Model merged = arch::build(editor.document());
  checkFinite(merged);
}

TEST_CASE("auto roof wings stay under the main roof in every style") {
  for (uint32_t style = 0; style < kRoofStyleCount; ++style) {
    CAPTURE(style);
    Editor editor;
    loop(editor, {{-6.0f, -7.0f}, {6.0f, -7.0f}, {6.0f, 1.0f}, {0.0f, 1.0f}, {0.0f, 7.0f}, {-6.0f, 7.0f}});
    const arch::Model model = arch::build(editor.document());
    const auto roofs = arch::autoRoofs(editor.document(), model, 0, style);
    REQUIRE(roofs.size() == 2);
    for (const Object& roof : roofs) editor.create(roof);
    const auto solids = arch::roofSolids(editor.document());
    REQUIRE(solids.size() == 2);
    // Just inside the wing's end that runs into the main roof, the main roof is on top: no ridge or gable pokes through.
    const Object* wing = solids[1].object;
    const float yaw = glm::radians(wing->yawDegrees);
    const glm::vec2 along(std::cos(yaw), -std::sin(yaw));
    const glm::vec2 across(std::sin(yaw), std::cos(yaw));
    const glm::vec2 centre(wing->position.x, wing->position.z);
    const glm::vec2 inward = along.y > 0.0f ? along : -along;
    const glm::vec2 end = centre - inward * (wing->size.x * 0.5f - 0.05f);
    for (float t = -0.5f; t <= 0.5f; t += 0.05f) {
      const glm::vec2 point = end + across * (t * wing->size.z * 0.98f);
      CHECK(arch::roofSurfaceAt(solids, point) <= arch::roofSurfaceAt(solids, point, wing) + 1e-6);
    }
    for (float x = -5.9f; x < 0.0f; x += 0.25f) {
      for (float z = 1.1f; z < 7.0f; z += 0.25f) CHECK(arch::roofSurfaceAt(solids, {x, z}) > 3.0);
    }
  }
}

TEST_CASE("a wing flush with the main roof's gable end has no eave under that gable") {
  Editor editor;
  loop(editor, {{-6.0f, -7.0f}, {6.0f, -7.0f}, {6.0f, 1.0f}, {0.0f, 1.0f}, {0.0f, 7.0f}, {-6.0f, 7.0f}});
  const arch::Model walls = arch::build(editor.document());
  for (const Object& roof : arch::autoRoofs(editor.document(), walls, 0, static_cast<uint32_t>(RoofStyle::Gable))) editor.create(roof);
  const auto solids = arch::roofSolids(editor.document());
  REQUIRE(solids.size() == 2);
  const ObjectId wing = solids[1].object->id;
  const arch::Model model = arch::build(editor.document());
  size_t wingVertices = 0;
  for (const arch::Part& part : model.parts) {
    if (part.owner != wing || part.role != arch::Role::Roof) continue;
    for (const auto& vertex : part.mesh.vertices) {
      ++wingVertices;
      CHECK_FALSE((vertex.position.x < -6.05f && vertex.position.z < 0.9f));
    }
  }
  CHECK(wingVertices > 0);
}

TEST_CASE("auto roof lines up with a house turned on the lot") {
  Editor editor;
  const float angle = glm::radians(30.0f);
  const glm::vec2 u(std::cos(angle), -std::sin(angle));
  const glm::vec2 w(std::sin(angle), std::cos(angle));
  const auto at = [&](float a, float b) { return u * a + w * b; };
  loop(editor, {at(-5.0f, -3.0f), at(5.0f, -3.0f), at(5.0f, 3.0f), at(-5.0f, 3.0f)});
  const arch::Model model = arch::build(editor.document());
  const auto roofs = arch::autoRoofs(editor.document(), model, 0, static_cast<uint32_t>(RoofStyle::Hip));
  REQUIRE(roofs.size() == 1);
  CHECK(std::fmod(roofs[0].yawDegrees + 360.0f, 90.0f) == doctest::Approx(30.0f).epsilon(0.001));
  CHECK(std::max(roofs[0].size.x, roofs[0].size.z) == doctest::Approx(10.2f).epsilon(0.001));
  CHECK(std::min(roofs[0].size.x, roofs[0].size.z) == doctest::Approx(6.2f).epsilon(0.001));
}
