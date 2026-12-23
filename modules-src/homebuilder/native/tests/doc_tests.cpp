#define DOCTEST_CONFIG_IMPLEMENT_WITH_MAIN
#define DOCTEST_CONFIG_NO_EXCEPTIONS_BUT_WITH_ALL_ASSERTS
#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <string>

#include <glm/gtc/constants.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include "doc/Arch.h"
#include "doc/Catalog.h"
#include "doc/Deck.h"
#include "doc/Document.h"
#include "doc/Editor.h"
#include "doc/Path.h"
#include "doc/Pick.h"
#include "doc/Polygon.h"
#include "doc/Pool.h"
#include "doc/Terrain.h"

using namespace hb::doc;
namespace arch = hb::arch;
using hb::Vertex;

namespace {

/** Grades every sample of the lot to the widest number the file can hold. */
void fillTerrain(Lot& lot) {
  const TerrainGrid grid = terrainGrid(lot);
  lot.terrain.columns = grid.columns;
  lot.terrain.rows = grid.rows;
  lot.terrain.heights.assign(static_cast<size_t>(grid.columns) * grid.rows, kMinGrade + 0.001f);
}

Object block(glm::vec3 position, glm::vec3 size, float yaw = 0.0f, uint32_t finish = 0) {
  Object object;
  object.position = position;
  object.size = size;
  object.yawDegrees = yaw;
  object.finish = finish;
  return object;
}

Ray downAt(float x, float z) { return {{x, 50.0f, z}, {0.0f, -1.0f, 0.0f}}; }

Object wall(glm::vec2 a, glm::vec2 b, float thickness = 0.2f, float height = 3.0f, uint32_t level = 0) {
  Object object;
  object.kind = ObjectKind::Wall;
  object.a = a;
  object.b = b;
  object.thickness = thickness;
  object.size = {0.0f, height, 0.0f};
  object.level = level;
  object.finish = defaultFinish("siding-grey");
  object.finish2 = defaultFinish("drywall-white");
  return object;
}

Object opening(ObjectKind kind, ObjectId host, float offset, float width, float height, float sill = 0.0f) {
  Object object;
  object.kind = kind;
  object.host = host;
  object.position = {offset, sill, 0.0f};
  object.size = {width, height, 0.0f};
  object.finish = defaultFinish("trim-white");
  return object;
}

uint32_t modelIndex(std::string_view key) {
  const auto index = modelFromKey(key);
  REQUIRE(index.has_value());
  return *index;
}

Object item(std::string_view key, glm::vec3 position, float yaw = 0.0f, uint32_t level = 0) {
  Object object;
  object.kind = ObjectKind::Item;
  object.model = modelIndex(key);
  object.position = position;
  object.yawDegrees = yaw;
  object.level = level;
  object.size = model(object.model).size;
  return object;
}

Object wallItem(std::string_view key, ObjectId host, float offset, float elevation, float side = 1.0f) {
  Object object;
  object.kind = ObjectKind::Item;
  object.model = modelIndex(key);
  object.host = host;
  object.position = {offset, elevation, side};
  object.size = model(object.model).size;
  return object;
}

Object roof(glm::vec3 position, float length, float span, RoofStyle style, float pitch, float overhang = 0.3f) {
  Object object;
  object.kind = ObjectKind::Roof;
  object.position = position;
  object.size = {length, 0.0f, span};
  object.style = static_cast<uint32_t>(style);
  object.pitch = pitch;
  object.overhang = overhang;
  object.finish = defaultFinish("roof-charcoal");
  object.finish2 = defaultFinish("siding-grey");
  return object;
}

/** A 8 × 6 m room of 0.2 m walls, added straight to a document. */
std::vector<ObjectId> rectangleIds(Document& document, ObjectId& next) {
  std::vector<ObjectId> ids;
  const glm::vec2 corners[] = {{-4.0f, -3.0f}, {4.0f, -3.0f}, {4.0f, 3.0f}, {-4.0f, 3.0f}};
  for (size_t i = 0; i < 4; ++i) {
    Object side = wall(corners[i], corners[(i + 1) % 4], 0.2f);
    side.id = next++;
    ids.push_back(side.id);
    document.objects.push_back(side);
  }
  document.nextId = next;
  return ids;
}

std::vector<ObjectId> rectangle(Editor& editor, float width, float depth, uint32_t level = 0) {
  const float x = width * 0.5f;
  const float z = depth * 0.5f;
  return {editor.create(wall({-x, -z}, {x, -z}, 0.2f, 3.0f, level)), editor.create(wall({x, -z}, {x, z}, 0.2f, 3.0f, level)),
    editor.create(wall({x, z}, {-x, z}, 0.2f, 3.0f, level)), editor.create(wall({-x, z}, {-x, -z}, 0.2f, 3.0f, level))};
}

struct Bounds {
  glm::vec3 lo{1e9f};
  glm::vec3 hi{-1e9f};
  size_t triangles = 0;
};

Bounds boundsOf(const hb::arch::Model& model, hb::arch::Role role, uint32_t variant) {
  Bounds bounds;
  for (const hb::arch::Part& part : model.parts) {
    if (part.role != role || !(part.variants & variant)) continue;
    for (const auto& vertex : part.mesh.vertices) {
      bounds.lo = glm::min(bounds.lo, vertex.position);
      bounds.hi = glm::max(bounds.hi, vertex.position);
    }
    bounds.triangles += part.mesh.indices.size() / 3;
  }
  return bounds;
}

}

TEST_CASE("a new document is an empty lot with a schema and metres") {
  Document document;
  CHECK(document.schema == kSchemaVersion);
  CHECK(document.objects.empty());
  const std::string json = toJson(document);
  CHECK(json.find("\"schema\":10") != std::string::npos);
  CHECK(json.find("\"units\":\"m\"") != std::string::npos);
}

TEST_CASE("JSON round trip keeps every field exactly") {
  Editor editor;
  editor.create(block({1.25f, 0.0f, -2.5f}, {2.0f, 2.7f, 0.15f}, 37.5f, 1));
  editor.create(block({-3.0f, 0.5f, 4.0f}, {0.8f, 0.8f, 0.8f}, 359.0f, 6));
  editor.setName("Hillside test");
  const std::string first = toJson(editor.document());

  Document loaded;
  const LoadResult result = fromJson(first, loaded);
  REQUIRE(result.ok);
  CHECK(result.report.clean());
  CHECK(loaded.objects.size() == 2);
  CHECK(loaded.name == "Hillside test");
  CHECK(loaded.nextId == editor.document().nextId);
  for (size_t i = 0; i < loaded.objects.size(); ++i) CHECK(loaded.objects[i] == editor.document().objects[i]);
  CHECK(toJson(loaded) == first);
}

TEST_CASE("loading rejects garbage, newer schemas and other units") {
  Document out;
  CHECK_FALSE(fromJson("not json", out).ok);
  CHECK_FALSE(fromJson("[]", out).ok);
  CHECK_FALSE(fromJson("{\"objects\":[]}", out).ok);
  const LoadResult newer = fromJson("{\"schema\":99}", out);
  CHECK_FALSE(newer.ok);
  CHECK(newer.error.find("newer") != std::string::npos);
  CHECK_FALSE(fromJson("{\"schema\":1,\"units\":\"ft\"}", out).ok);
}

TEST_CASE("validation clamps, drops duplicates and repairs nextId") {
  const char* json = R"({"schema":1,"lot":{"width":1000,"depth":2},"nextId":1,"objects":[
    {"id":5,"kind":"block","position":[999,0,0],"yaw":-90,"size":[0,500,1],"finish":"no-such"},
    {"id":5,"kind":"block","position":[0,0,0],"size":[1,1,1]},
    {"id":0,"kind":"block"},
    {"id":7,"kind":"stair"},
    {"id":8,"kind":"block","position":[0,0,0],"size":[1,1,1],"finish":"brick-red"}]})";
  Document document;
  const LoadResult result = fromJson(json, document);
  REQUIRE(result.ok);
  CHECK(document.lot.width == kMaxLot);
  CHECK(document.lot.depth == kMinLot);
  REQUIRE(document.objects.size() == 2);
  const Object& first = document.objects[0];
  CHECK(first.position.x == doctest::Approx(kMaxLot * 0.5f));
  CHECK(first.yawDegrees == doctest::Approx(270.0f));
  CHECK(first.size.x == doctest::Approx(kMinSize));
  CHECK(first.size.y == doctest::Approx(kMaxSize));
  CHECK(first.finish == 0);
  CHECK(document.objects[1].finish == *finishFromKey("brick-red"));
  CHECK(document.nextId == 9);
  CHECK(result.report.removed >= 3);
  CHECK(result.report.corrected >= 2);
}

TEST_CASE("ids are stable and never reused after delete") {
  Editor editor;
  const ObjectId a = editor.create(block({0, 0, 0}, {1, 1, 1}));
  const ObjectId b = editor.create(block({2, 0, 0}, {1, 1, 1}));
  CHECK(a != b);
  editor.remove(b);
  const ObjectId c = editor.create(block({4, 0, 0}, {1, 1, 1}));
  CHECK(c != b);
  CHECK(c > b);
}

TEST_CASE("undo and redo restore exact objects") {
  Editor editor;
  const ObjectId id = editor.create(block({0, 0, 0}, {1, 1, 1}));
  Object moved = *editor.document().find(id);
  moved.position.x = 3.0f;
  editor.update(moved);
  editor.remove(id);
  CHECK(editor.document().objects.empty());
  CHECK(editor.undo());
  REQUIRE(editor.document().find(id));
  CHECK(editor.document().find(id)->position.x == doctest::Approx(3.0f));
  CHECK(editor.undo());
  CHECK(editor.document().find(id)->position.x == doctest::Approx(0.0f));
  CHECK(editor.undo());
  CHECK(editor.document().objects.empty());
  CHECK_FALSE(editor.undo());
  CHECK(editor.redo());
  CHECK(editor.redo());
  CHECK(editor.document().find(id)->position.x == doctest::Approx(3.0f));
  CHECK(editor.redo());
  CHECK(editor.document().objects.empty());
  CHECK_FALSE(editor.redo());
}

TEST_CASE("a transaction previews many updates and commits one undo step") {
  Editor editor;
  const ObjectId id = editor.create(block({0, 0, 0}, {1, 1, 1}));
  const size_t depth = editor.undoDepth();
  CHECK(editor.begin("Move") == EditStatus::Ok);
  CHECK(editor.begin("Again") == EditStatus::Busy);
  Object object = *editor.document().find(id);
  for (int step = 1; step <= 10; ++step) {
    object.position.z = static_cast<float>(step) * 0.5f;
    editor.update(object);
  }
  CHECK_FALSE(editor.canUndo());
  CHECK(editor.commit() == EditStatus::Ok);
  CHECK(editor.undoDepth() == depth + 1);
  CHECK(editor.document().find(id)->position.z == doctest::Approx(5.0f));
  editor.undo();
  CHECK(editor.document().find(id)->position.z == doctest::Approx(0.0f));
}

TEST_CASE("cancel puts everything back and adds no history") {
  Editor editor;
  const ObjectId id = editor.create(block({0, 0, 0}, {1, 1, 1}));
  const Object original = *editor.document().find(id);
  const size_t depth = editor.undoDepth();
  editor.begin("Drag");
  Object object = original;
  object.position.x = 4.0f;
  editor.update(object);
  const ObjectId added = editor.create(block({1, 0, 1}, {1, 1, 1}));
  editor.remove(id);
  CHECK(editor.cancel() == EditStatus::Ok);
  CHECK(editor.undoDepth() == depth);
  REQUIRE(editor.document().find(id));
  CHECK(*editor.document().find(id) == original);
  CHECK_FALSE(editor.document().find(added));
  CHECK(editor.cancel() == EditStatus::NoTransaction);
}

TEST_CASE("a transaction that ends where it started adds no history") {
  Editor editor;
  const ObjectId id = editor.create(block({0, 0, 0}, {1, 1, 1}));
  const size_t depth = editor.undoDepth();
  editor.begin("Wiggle");
  Object object = *editor.document().find(id);
  object.position.x = 2.0f;
  editor.update(object);
  object.position.x = 0.0f;
  editor.update(object);
  editor.commit();
  CHECK(editor.undoDepth() == depth);
}

TEST_CASE("a new edit clears redo") {
  Editor editor;
  const ObjectId id = editor.create(block({0, 0, 0}, {1, 1, 1}));
  editor.undo();
  CHECK(editor.canRedo());
  const ObjectId next = editor.create(block({1, 0, 0}, {1, 1, 1}));
  CHECK_FALSE(editor.canRedo());
  // Undo rolled nextId back, so the id is reused; nothing in history refers to the undone object any more.
  CHECK(next == id);
  REQUIRE(editor.document().find(next));
  CHECK(editor.document().find(next)->position.x == doctest::Approx(1.0f));
}

TEST_CASE("updates are sanitized against the lot") {
  Editor editor;
  const ObjectId id = editor.create(block({0, 0, 0}, {1, 1, 1}));
  Object object = *editor.document().find(id);
  object.position.x = 1e9f;
  object.size.y = -4.0f;
  object.yawDegrees = 725.0f;
  editor.update(object);
  const Object& stored = *editor.document().find(id);
  CHECK(stored.position.x == doctest::Approx(editor.document().lot.width * 0.5f));
  CHECK(stored.size.y == doctest::Approx(kMinSize));
  CHECK(stored.yawDegrees == doctest::Approx(5.0f));
}

TEST_CASE("dirty tracking reports touched ids once") {
  Editor editor;
  std::unordered_set<ObjectId> ids;
  bool all = false;
  editor.takeDirty(ids, all);
  CHECK(all);
  const ObjectId id = editor.create(block({0, 0, 0}, {1, 1, 1}));
  CHECK(editor.takeDirty(ids, all));
  CHECK_FALSE(all);
  CHECK(ids.count(id) == 1);
  CHECK_FALSE(editor.takeDirty(ids, all));
}

TEST_CASE("picking finds the nearest box and the ground") {
  Document document;
  Object low = block({0, 0, 0}, {2, 1, 2});
  low.id = 1;
  Object tall = block({0, 0, 0}, {1, 3, 1});
  tall.id = 2;
  document.objects = {low, tall};

  PickHit hit = pick(document, downAt(0.0f, 0.0f));
  CHECK(hit.kind == PickKind::Object);
  CHECK(hit.id == 2);
  CHECK(hit.point.y == doctest::Approx(3.0f));
  CHECK(hit.normal.y == doctest::Approx(1.0f));

  hit = pick(document, downAt(0.8f, 0.8f));
  CHECK(hit.id == 1);
  CHECK(hit.point.y == doctest::Approx(1.0f));

  hit = pick(document, downAt(5.0f, 5.0f));
  CHECK(hit.kind == PickKind::Ground);
  CHECK(hit.point.x == doctest::Approx(5.0f));

  hit = pick(document, downAt(0.0f, 0.0f), PickExcludeObject, 2);
  CHECK(hit.id == 1);
  hit = pick(document, downAt(0.0f, 0.0f), PickGroundOnly);
  CHECK(hit.kind == PickKind::Ground);

  hit = pick(document, downAt(500.0f, 0.0f));
  CHECK(hit.kind == PickKind::None);
}

TEST_CASE("picking respects yaw") {
  Document document;
  Object wall = block({0, 0, 0}, {4, 2, 0.2f}, 90.0f);
  wall.id = 1;
  document.objects = {wall};
  CHECK(pick(document, downAt(0.0f, 1.8f)).kind == PickKind::Object);
  CHECK(pick(document, downAt(1.8f, 0.0f)).kind == PickKind::Ground);

  Ray side{{10.0f, 1.0f, 1.0f}, {-1.0f, 0.0f, 0.0f}};
  PickHit hit = pick(document, side);
  REQUIRE(hit.kind == PickKind::Object);
  CHECK(hit.point.x == doctest::Approx(0.1f));
  CHECK(hit.normal.x == doctest::Approx(1.0f));
}

TEST_CASE("rays from the camera matrices hit what is under the cursor") {
  const glm::mat4 view = glm::lookAt(glm::vec3(0, 10, 10), glm::vec3(0), glm::vec3(0, 1, 0));
  const glm::mat4 projection = glm::perspective(0.8f, 16.0f / 9.0f, 0.05f, 600.0f);
  const glm::mat4 inv = glm::inverse(projection * view);
  const Ray ray = rayFromNdc(inv, 0.0f, 0.0f);
  Document document;
  const PickHit hit = pick(document, ray);
  CHECK(hit.kind == PickKind::Ground);
  CHECK(std::abs(hit.point.x) < 1e-3f);
  CHECK(std::abs(hit.point.z) < 1e-3f);
}

TEST_CASE("undo and redo restore the exact document, order and nextId included") {
  Editor editor;
  const ObjectId a = editor.create(block({0, 0, 0}, {2, 1, 2}));
  const ObjectId b = editor.create(block({0, 0, 0}, {2, 1, 2}));
  const std::string start = toJson(editor.document());
  // Overlapping, equal-height boxes: a tie that picking breaks by document order.
  CHECK(pick(editor.document(), downAt(0.0f, 0.0f)).id == a);

  editor.remove(a);
  const std::string afterDelete = toJson(editor.document());
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == start);
  CHECK(pick(editor.document(), downAt(0.0f, 0.0f)).id == a);
  CHECK(editor.redo());
  CHECK(toJson(editor.document()) == afterDelete);
  CHECK(editor.undo());

  editor.create(block({5, 0, 0}, {1, 1, 1}));
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == start);

  // A transaction that deletes one object, edits another and deletes it too, then is undone or cancelled.
  REQUIRE(editor.begin("mixed") == EditStatus::Ok);
  editor.remove(b);
  editor.create(block({7, 0, 0}, {1, 1, 1}));
  Object moved = *editor.document().find(a);
  moved.position.x = 4.0f;
  editor.update(moved);
  editor.remove(a);
  const std::string mixed = toJson(editor.document());
  REQUIRE(editor.commit() == EditStatus::Ok);
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == start);
  CHECK(editor.redo());
  CHECK(toJson(editor.document()) == mixed);
  CHECK(editor.undo());

  REQUIRE(editor.begin("cancelled") == EditStatus::Ok);
  editor.remove(a);
  editor.create(block({7, 0, 0}, {1, 1, 1}));
  REQUIRE(editor.cancel() == EditStatus::Ok);
  CHECK(toJson(editor.document()) == start);

  // Add and delete inside one edit leaves no history and no used id.
  REQUIRE(editor.begin("nothing") == EditStatus::Ok);
  const ObjectId temp = editor.create(block({9, 0, 0}, {1, 1, 1}));
  editor.remove(temp);
  REQUIRE(editor.commit() == EditStatus::Ok);
  CHECK(toJson(editor.document()) == start);
}

TEST_CASE("names lose control characters and are cut on a character boundary") {
  Document document;
  document.name = std::string("Caf\xC3\xA9");
  Object object = block({0, 0, 0}, {1, 1, 1});
  object.id = 1;
  object.name = std::string("a\tb\nc");
  document.objects = {object};
  validate(document);
  CHECK(document.name == "Caf\xC3\xA9");
  CHECK(document.objects[0].name == "a b c");
  Document loaded;
  REQUIRE(fromJson(toJson(document), loaded).ok);
  CHECK(loaded.name == "Caf\xC3\xA9");

  std::string longName;
  for (int i = 0; i < 40; i++) longName += "\xC3\xA9";  // 80 bytes of two-byte characters
  longName = "x" + longName;                             // 81 bytes: the cut must not split the last character
  document.name = longName;
  validate(document);
  CHECK(document.name.size() == 79);
  CHECK((static_cast<unsigned char>(document.name.back()) & 0xC0) == 0x80);
}

TEST_CASE("the largest valid document fits the shared byte limit") {
  Document document;
  document.name = std::string(kMaxNameBytes, '"');
  document.nextId = 4294967294u;
  for (size_t i = 0; i < kMaxObjects; i++) {
    Object object = block({-1.17549435e-38f, -19.876543f, 1.17549435e-38f}, {12.345679f, 59.876543f, 0.050000004f}, 1.17549435e-38f, 9);
    object.id = 4294967293u - static_cast<ObjectId>(i);
    object.name = std::string(kMaxNameBytes, '"');
    document.objects.push_back(object);
  }
  document.lot.width = 64.0f;
  document.lot.depth = 64.0f;
  fillTerrain(document.lot);
  document.lot.lawn = {LawnPattern::Diamonds, 0.123f, 1.234f, -89.9f};
  validate(document);
  REQUIRE(document.objects.size() == kMaxObjects);
  REQUIRE(document.lot.terrain.heights.size() == kMaxTerrainSamples * kMaxTerrainSamples);
  const std::string json = toJson(document);
  MESSAGE("worst-case document: " << json.size() << " bytes, " << json.size() / kMaxObjects << " per object");
  // 4 KiB headroom for the export file wrapper and the save request envelope.
  CHECK(json.size() + 4096 <= kMaxDocumentBytes);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(toJson(loaded) == json);

  Editor editor;
  editor.replace(document);
  EditStatus status = EditStatus::Ok;
  CHECK(editor.create(block({0, 0, 0}, {1, 1, 1}), &status) == kNoObject);
  CHECK(status == EditStatus::Full);
}

TEST_CASE("ids near the top of the range wrap to free ids and never overwrite") {
  Document document;
  Object low = block({0, 0, 0}, {1, 1, 1});
  low.id = 1;
  Object high = block({3, 0, 0}, {1, 1, 1});
  high.id = kMaxObjectId;
  document.objects = {low, high};
  validate(document);
  CHECK(document.nextId == 1);

  Editor editor;
  editor.replace(document);
  const std::string start = toJson(editor.document());
  const ObjectId a = editor.create(block({5, 0, 0}, {1, 1, 1}));
  const ObjectId b = editor.create(block({7, 0, 0}, {1, 1, 1}));
  CHECK(a == 2);
  CHECK(b == 3);
  CHECK(editor.document().objects.size() == 4);
  REQUIRE(editor.document().find(1));
  CHECK(editor.document().find(1)->position.x == doctest::Approx(0.0f));
  Document loaded;
  REQUIRE(fromJson(toJson(editor.document()), loaded).ok);
  CHECK(loaded.objects.size() == 4);
  CHECK(loaded.nextId == 4);
  CHECK(toJson(loaded) == toJson(editor.document()));
  CHECK(editor.undo());
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == start);

  // An id past the range is dropped on load rather than kept.
  Object bad = block({0, 0, 0}, {1, 1, 1});
  bad.id = kMaxObjectId + 1;
  Document overflow;
  overflow.objects = {bad};
  CHECK(validate(overflow).removed == 1);
}

TEST_CASE("a sparse wrapped id range reloads with the same cursor") {
  Document document;
  Object three = block({0, 0, 0}, {1, 1, 1});
  three.id = 3;
  Object top = block({3, 0, 0}, {1, 1, 1});
  top.id = kMaxObjectId;
  document.objects = {three, top};
  document.nextId = 2;
  validate(document);
  REQUIRE(document.nextId == 2);

  Editor editor;
  editor.replace(document);
  CHECK(editor.create(block({5, 0, 0}, {1, 1, 1})) == 2);
  CHECK(editor.document().nextId == 4);
  const std::string saved = toJson(editor.document());
  Document loaded;
  REQUIRE(fromJson(saved, loaded).ok);
  CHECK(loaded.nextId == 4);
  CHECK(toJson(loaded) == saved);
  Editor reopened;
  reopened.replace(loaded);
  CHECK(reopened.create(block({7, 0, 0}, {1, 1, 1})) == 4);
}

TEST_CASE("walls, openings and roofs round trip through JSON") {
  Editor editor;
  const auto walls = rectangle(editor, 8.0f, 6.0f);
  const ObjectId door = editor.create(opening(ObjectKind::Door, walls[0], 2.0f, 0.9f, 2.1f));
  const ObjectId window = editor.create(opening(ObjectKind::Window, walls[1], 3.0f, 1.2f, 1.2f, 0.9f));
  editor.create(roof({0.0f, 3.0f, 0.0f}, 8.0f, 6.0f, RoofStyle::Hip, 30.0f));
  REQUIRE(door != kNoObject);
  REQUIRE(window != kNoObject);
  const std::string first = toJson(editor.document());
  CHECK(first.find("\"kind\":\"wall\"") != std::string::npos);
  CHECK(first.find("\"style\":\"hip\"") != std::string::npos);
  Document loaded;
  const LoadResult result = fromJson(first, loaded);
  REQUIRE(result.ok);
  CHECK(result.report.clean());
  REQUIRE(loaded.objects.size() == editor.document().objects.size());
  for (size_t i = 0; i < loaded.objects.size(); ++i) CHECK(loaded.objects[i] == editor.document().objects[i]);
  CHECK(toJson(loaded) == first);
}

TEST_CASE("schema 1 blocks still load") {
  Document loaded;
  const LoadResult result = fromJson(R"({"schema":1,"units":"m","objects":[{"id":3,"position":[1,0,1],"size":[1,1,1]}]})", loaded);
  REQUIRE(result.ok);
  REQUIRE(loaded.objects.size() == 1);
  CHECK(loaded.objects[0].kind == ObjectKind::Block);
  CHECK(loaded.schema == kSchemaVersion);
}

TEST_CASE("openings need a wall, fit inside it and go when it goes") {
  Editor editor;
  const ObjectId block1 = editor.create(block({0, 0, 0}, {1, 1, 1}));
  EditStatus status = EditStatus::Ok;
  CHECK(editor.create(opening(ObjectKind::Door, block1, 0.5f, 0.9f, 2.1f), &status) == kNoObject);
  CHECK(status == EditStatus::Rejected);
  CHECK(editor.create(opening(ObjectKind::Door, 999, 0.5f, 0.9f, 2.1f), &status) == kNoObject);

  const ObjectId host = editor.create(wall({0, 0}, {4, 0}));
  const ObjectId door = editor.create(opening(ObjectKind::Door, host, 0.0f, 9.0f, 9.0f));
  REQUIRE(door != kNoObject);
  const Object& fitted = *editor.document().find(door);
  CHECK(fitted.size.x <= 4.0f - 0.1f + 1e-4f);
  CHECK(fitted.size.y <= 3.0f + 1e-4f);
  CHECK(fitted.position.x - fitted.size.x * 0.5f >= 0.05f - 1e-4f);

  const ObjectId window = editor.create(opening(ObjectKind::Window, host, 3.5f, 0.6f, 1.0f, 1.0f));
  REQUIRE(window != kNoObject);
  Object shorter = *editor.document().find(host);
  shorter.b = {2.0f, 0.0f};
  REQUIRE(editor.update(shorter) == EditStatus::Ok);
  const Object& moved = *editor.document().find(window);
  CHECK(moved.position.x + moved.size.x * 0.5f <= 2.0f - 0.05f + 1e-4f);

  const std::string before = toJson(editor.document());
  REQUIRE(editor.remove(host) == EditStatus::Ok);
  CHECK(editor.document().find(door) == nullptr);
  CHECK(editor.document().find(window) == nullptr);
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == before);
}

TEST_CASE("loading drops openings whose host is missing") {
  const char* json = R"({"schema":2,"objects":[
    {"id":1,"kind":"wall","a":[0,0],"b":[4,0],"height":3,"thickness":0.2},
    {"id":2,"kind":"door","host":1,"offset":1,"width":0.9,"height":2.1},
    {"id":3,"kind":"window","host":9,"offset":1,"width":0.9,"height":1}]})";
  Document document;
  const LoadResult result = fromJson(json, document);
  REQUIRE(result.ok);
  CHECK(document.objects.size() == 2);
  CHECK(result.report.removed == 1);
}

TEST_CASE("closed wall loops make rooms; T-walls split them and dangling walls do not") {
  Editor editor;
  rectangle(editor, 8.0f, 6.0f);
  auto rooms = hb::arch::findRooms(editor.document(), 0);
  REQUIRE(rooms.size() == 1);
  CHECK(rooms[0].area == doctest::Approx(48.0f));
  CHECK(rooms[0].label.x == doctest::Approx(0.0f).epsilon(0.01));

  editor.create(wall({0, -3}, {0, 3}));
  editor.create(wall({-4, 0}, {-6, 0}));
  rooms = hb::arch::findRooms(editor.document(), 0);
  REQUIRE(rooms.size() == 2);
  CHECK(rooms[0].area + rooms[1].area == doctest::Approx(48.0f));
  CHECK(hb::arch::findRooms(editor.document(), 1).empty());

  Editor open;
  open.create(wall({0, 0}, {4, 0}));
  open.create(wall({4, 0}, {4, 4}));
  open.create(wall({4, 4}, {0, 4}));
  CHECK(hb::arch::findRooms(open.document(), 0).empty());
}

TEST_CASE("mitred corners close the outline and openings cut the wall") {
  Editor editor;
  const auto walls = rectangle(editor, 8.0f, 6.0f);
  const hb::arch::Model solid = hb::arch::build(editor.document());
  const Bounds full = boundsOf(solid, hb::arch::Role::Wall, hb::arch::VariantFull);
  CHECK(full.lo.x == doctest::Approx(-4.1f));
  CHECK(full.hi.x == doctest::Approx(4.1f));
  CHECK(full.lo.z == doctest::Approx(-3.1f));
  CHECK(full.hi.y == doctest::Approx(3.0f));
  CHECK(boundsOf(solid, hb::arch::Role::Wall, hb::arch::VariantLow).hi.y == doctest::Approx(hb::arch::kLowCut));
  CHECK(boundsOf(solid, hb::arch::Role::Wall, hb::arch::VariantBase).hi.y == doctest::Approx(hb::arch::kBaseCut));
  REQUIRE(solid.rooms.size() == 1);
  CHECK(boundsOf(solid, hb::arch::Role::Floor, hb::arch::VariantAll).triangles >= 2);

  editor.create(opening(ObjectKind::Door, walls[0], 4.0f, 1.0f, 2.1f));
  const hb::arch::Model cut = hb::arch::build(editor.document());
  CHECK(boundsOf(cut, hb::arch::Role::Wall, hb::arch::VariantFull).triangles > full.triangles);
  CHECK(boundsOf(cut, hb::arch::Role::Opening, hb::arch::VariantFull).triangles > 0);
  // Through the doorway at knee height there is no wall; beside it there is.
  const Ray through{{0.0f, 0.5f, -10.0f}, {0.0f, 0.0f, 1.0f}};
  const Ray beside{{2.0f, 0.5f, -10.0f}, {0.0f, 0.0f, 1.0f}};
  std::vector<uint8_t> walls_only;
  for (const auto& part : cut.parts) walls_only.push_back(part.role == hb::arch::Role::Wall && (part.variants & hb::arch::VariantFull) ? 1 : 0);
  const PickHit hitThrough = pick(editor.document(), through, 0, kNoObject, &cut, &walls_only);
  const PickHit hitBeside = pick(editor.document(), beside, 0, kNoObject, &cut, &walls_only);
  CHECK(hitBeside.kind == PickKind::Object);
  CHECK(hitBeside.id == walls[0]);
  CHECK(hitBeside.point.z == doctest::Approx(-3.1f));
  CHECK((hitThrough.kind != PickKind::Object || hitThrough.id != walls[0] || hitThrough.point.z > 2.0f));
}

TEST_CASE("every vertex of a full house is finite and every part has a finish") {
  Editor editor;
  const auto walls = rectangle(editor, 10.0f, 7.0f);
  rectangle(editor, 10.0f, 7.0f, 1);
  editor.create(wall({0, -3.5f}, {0, 3.5f}));
  editor.create(opening(ObjectKind::Window, walls[1], 2.0f, 1.6f, 1.2f, 0.9f));
  for (uint32_t style = 0; style < kRoofStyleCount; ++style) {
    editor.create(roof({style * 0.0f, 6.0f, 0.0f}, 10.0f, 7.0f, static_cast<RoofStyle>(style), style == 3 ? 0.0f : 35.0f));
  }
  const hb::arch::Model model = hb::arch::build(editor.document());
  CHECK(model.rooms.size() == 3);
  size_t roofs = 0;
  for (const auto& part : model.parts) {
    CHECK(part.finish < finishCount());
    CHECK_FALSE(part.mesh.empty());
    if (part.role == hb::arch::Role::Roof) roofs++;
    for (const auto& vertex : part.mesh.vertices) {
      CHECK(std::isfinite(vertex.position.x));
      CHECK(std::isfinite(vertex.position.y));
      CHECK(std::isfinite(vertex.position.z));
      CHECK(glm::length(vertex.normal) == doctest::Approx(1.0f).epsilon(0.001));
    }
    for (const uint32_t index : part.mesh.indices) CHECK(index < part.mesh.vertices.size());
  }
  CHECK(roofs >= 4);
}

TEST_CASE("a gable roof's ridge stands at half the span times the pitch") {
  Editor editor;
  editor.create(roof({0.0f, 3.0f, 0.0f}, 10.0f, 6.0f, RoofStyle::Gable, 45.0f, 0.0f));
  const hb::arch::Model model = hb::arch::build(editor.document());
  const Bounds bounds = boundsOf(model, hb::arch::Role::Roof, hb::arch::VariantAll);
  CHECK(bounds.hi.y == doctest::Approx(6.0f).epsilon(0.001));
  CHECK(bounds.hi.x == doctest::Approx(5.0f).epsilon(0.001));
  CHECK(bounds.hi.z == doctest::Approx(3.0f).epsilon(0.001));
}

TEST_CASE("ear clipping covers a concave polygon exactly") {
  const std::vector<glm::vec2> shape{{0, 0}, {4, 0}, {4, 1}, {1, 1}, {1, 3}, {0, 3}};
  const auto triangles = hb::geom::triangulate(shape);
  CHECK(triangles.size() == 4);
  float area = 0.0f;
  for (const auto& t : triangles) {
    const glm::vec2 a = shape[t[0]];
    const glm::vec2 b = shape[t[1]];
    const glm::vec2 c = shape[t[2]];
    area += 0.5f * ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  }
  CHECK(area == doctest::Approx(hb::geom::signedArea(shape)));
  CHECK(hb::geom::signedArea(shape) == doctest::Approx(6.0f));
}

TEST_CASE("a full document of the largest records of any kind fits the byte limit") {
  uint32_t longestFinish = 0;
  for (uint32_t f = 0; f < finishCount(); ++f) {
    if (finishKey(f).size() > finishKey(longestFinish).size()) longestFinish = f;
  }
  for (const ObjectKind kind : {ObjectKind::Wall, ObjectKind::Door, ObjectKind::Roof, ObjectKind::Item, ObjectKind::Deck, ObjectKind::Path, ObjectKind::Pool}) {
    Document document;
    document.name = std::string(kMaxNameBytes, '"');
    document.nextId = 4294967294u;
    document.lot = {kMaxLot, kMaxLot};
    const ObjectId hostId = 4294967293u;
    for (size_t i = 0; i < kMaxObjects; i++) {
      Object object;
      if (kind == ObjectKind::Wall || i == 0) {
        object = wall({-199.876543f, -199.876543f}, {199.123457f, 199.123457f}, 0.123457f, 7.876543f, kMaxLevel);
        object.overhang = 6.876543f;
        object.style = longestFinish;
      } else if (kind == ObjectKind::Door) {
        object = opening(ObjectKind::Door, hostId, 100.123457f, 3.876543f, 3.876543f, 3.876543f);
        object.style = static_cast<uint32_t>(DoorStyle::GarageCarriage);
      } else if (kind == ObjectKind::Roof) {
        object = roof({-199.876543f, 59.876543f, -199.876543f}, 119.876543f, 119.876543f, RoofStyle::DutchGable, 59.876543f, 1.456789f);
        object.yawDegrees = 359.876543f;
        object.level = kMaxLevel;
        object.flags = kRoofFlagMask;
      } else if (kind == ObjectKind::Path) {
        object.kind = ObjectKind::Path;
        object.size = glm::vec3(0.0f);
        object.a = {-199.876543f, -199.876543f};
        object.b = {199.123457f, 198.123457f};
        object.thickness = 11.876543f;
        object.pitch = -199.876543f;
        object.style = static_cast<uint32_t>(PathEdging::Border);
      } else if (kind == ObjectKind::Pool) {
        // Rounded: the only shape that also stores its corner radius.
        object.kind = ObjectKind::Pool;
        object.style = static_cast<uint32_t>(PoolShape::Rounded);
        object.position = {-199.876543f, -2.876543f, -199.876543f};
        object.yawDegrees = 359.876543f;
        object.size = {29.876543f, 0.0f, 14.876543f};
        object.thickness = 1.876543f;
        object.pitch = 3.476543f;
        object.overhang = 0.776543f;
        object.a = {7.123457f, 14.123457f};
        object.flags = kPoolFlagMask;
      } else if (kind == ObjectKind::Deck) {
        object.kind = ObjectKind::Deck;
        object.host = hostId;
        object.position = {123.456789f, 5.876543f, -1.0f};
        object.size = {29.876543f, 0.0f, 19.876543f};
        object.pitch = 179.876543f;
        object.style = kDeckStyleMask;
        // Right-hand stairs: "right" is the longest side key, and a deck on a wall takes no back stairs.
        object.model = static_cast<uint32_t>(DeckSide::Right) + 1;
        object.a = {-1.876543f, 3.876543f};
      } else {
        size_t longest = 0;
        for (uint32_t m = 0; m < modelCount(); ++m) {
          if (model(m).mount != ModelMount::Wall && model(m).key.size() > model(static_cast<uint32_t>(longest)).key.size()) longest = m;
        }
        object = item(model(static_cast<uint32_t>(longest)).key, {-199.876543f, 19.876543f, -199.876543f}, 359.876543f, kMaxLevel);
        object.size = model(object.model).size * 1.876543f;
      }
      object.id = hostId - static_cast<ObjectId>(i);
      object.name = std::string(kMaxNameBytes, '"');
      object.finish = longestFinish;
      object.finish2 = longestFinish;
      object.finish3 = longestFinish;
      document.objects.push_back(object);
    }
    fillTerrain(document.lot);
    validate(document);
    REQUIRE(document.objects.size() == kMaxObjects);
    REQUIRE(!document.lot.terrain.flat());
    if (kind == ObjectKind::Deck) {
      // Every deck record keeps its stairs and lights through validation, so the size measured is the largest.
      CHECK(std::all_of(document.objects.begin() + 1, document.objects.end(), [](const Object& object) {
        return object.kind == ObjectKind::Deck && object.model == static_cast<uint32_t>(DeckSide::Right) + 1 && object.style == kDeckStyleMask;
      }));
    }
    const std::string json = toJson(document);
    MESSAGE(kindKey(kind) << " document: " << json.size() << " bytes");
    CHECK(json.size() + 4096 <= kMaxDocumentBytes);
    Document loaded;
    REQUIRE(fromJson(json, loaded).ok);
    CHECK(toJson(loaded) == json);
  }
}

TEST_CASE("the catalog is consistent: every model has parts, a size and a unique key") {
  REQUIRE(modelCount() > 0);
  uint32_t parts = 0;
  for (uint32_t m = 0; m < modelCount(); ++m) {
    const ModelInfo& info = model(m);
    CHECK(info.partCount > 0);
    CHECK(info.firstPart == parts);
    parts += info.partCount;
    CHECK(info.size.x > 0.0f);
    CHECK(info.size.y > 0.0f);
    CHECK(info.size.z > 0.0f);
    CHECK(modelFromKey(info.key) == m);
  }
  CHECK(parts == modelPartCount());
  CHECK(!modelFromKey("not-a-model").has_value());
}

TEST_CASE("free items keep to the lot and to the catalog's size range") {
  Editor editor;
  Object big = item("sofa-carved", {999.0f, -5.0f, 999.0f}, -30.0f, 9);
  const glm::vec3 native = big.size;
  big.size = native * 10.0f;
  const ObjectId id = editor.create(big);
  REQUIRE(id != kNoObject);
  const Object& placed = *editor.document().find(id);
  CHECK(placed.position.x <= editor.document().lot.width * 0.5f + 1e-4f);
  CHECK(placed.position.y == 0.0f);
  CHECK(placed.yawDegrees == doctest::Approx(330.0f));
  CHECK(placed.level == kMaxLevel);
  CHECK(placed.size.x == doctest::Approx(native.x * kMaxItemScale).epsilon(0.001));
  Object tiny = placed;
  tiny.size = {0.0f, 0.001f, 0.001f};
  REQUIRE(editor.update(tiny) == EditStatus::Ok);
  const Object& shrunk = *editor.document().find(id);
  CHECK(shrunk.size.x == doctest::Approx(native.x).epsilon(0.001));
  CHECK(shrunk.size.y == doctest::Approx(native.y * kMinItemScale).epsilon(0.001));
  Object stray = shrunk;
  stray.model = 100000;
  REQUIRE(editor.update(stray) == EditStatus::Ok);
  CHECK(editor.document().find(id)->model == 0);
}

TEST_CASE("wall items need a wall, stay on it, follow it and go with it") {
  Editor editor;
  const ObjectId block1 = editor.create(block({0, 0, 0}, {1, 1, 1}));
  EditStatus status = EditStatus::Ok;
  CHECK(editor.create(wallItem("picture-landscape", block1, 1.0f, 1.2f), &status) == kNoObject);
  CHECK(status == EditStatus::Rejected);

  const ObjectId host = editor.create(wall({0, 0}, {4, 0}, 0.2f, 3.0f, 1));
  const ObjectId picture = editor.create(wallItem("picture-landscape", host, 9.0f, 9.0f, -1.0f));
  REQUIRE(picture != kNoObject);
  const Object& fitted = *editor.document().find(picture);
  CHECK(fitted.level == 1);
  CHECK(fitted.position.x + fitted.size.x * 0.5f <= 4.0f + 1e-4f);
  CHECK(fitted.position.y + fitted.size.y <= 3.0f + 1e-4f);
  CHECK(fitted.position.z == -1.0f);

  const ItemPlacement placement = placeItem(editor.document(), fitted);
  REQUIRE(placement.valid);
  // Side -1 of a wall running +x hangs on the -z... the +n side is (-d.y, d.x) = (0, 1) in (x, z), so -1 faces -z.
  CHECK(placement.base.z == doctest::Approx(-0.1f));
  CHECK(placement.base.y == doctest::Approx(levelElevation(1) + fitted.position.y));
  CHECK(std::sin(placement.yaw) == doctest::Approx(0.0f).epsilon(1e-4));
  CHECK(std::cos(placement.yaw) == doctest::Approx(-1.0f));

  Object moved = *editor.document().find(host);
  moved.a = {0.0f, 2.0f};
  moved.b = {2.0f, 2.0f};
  REQUIRE(editor.update(moved) == EditStatus::Ok);
  const Object& refit = *editor.document().find(picture);
  CHECK(refit.position.x + refit.size.x * 0.5f <= 2.0f + 1e-4f);
  CHECK(placeItem(editor.document(), refit).base.z == doctest::Approx(1.9f));

  const std::string before = toJson(editor.document());
  REQUIRE(editor.remove(host) == EditStatus::Ok);
  CHECK(editor.document().find(picture) == nullptr);
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == before);
}

TEST_CASE("items round trip through JSON; unknown models are skipped") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {4, 0}));
  REQUIRE(editor.create(item("dining-table", {1.25f, 0.0f, -2.5f}, 90.0f)) != kNoObject);
  REQUIRE(editor.create(item("vase", {1.25f, 0.88f, -2.5f})) != kNoObject);
  REQUIRE(editor.create(wallItem("wall-sconce", host, 2.0f, 1.7f, -1.0f)) != kNoObject);
  const std::string first = toJson(editor.document());
  CHECK(first.find("\"kind\":\"item\"") != std::string::npos);
  CHECK(first.find("\"model\":\"wall-sconce\"") != std::string::npos);
  CHECK(first.find("\"side\":-1") != std::string::npos);
  Document loaded;
  const LoadResult result = fromJson(first, loaded);
  REQUIRE(result.ok);
  CHECK(result.report.clean());
  REQUIRE(loaded.objects.size() == editor.document().objects.size());
  for (size_t i = 0; i < loaded.objects.size(); ++i) CHECK(loaded.objects[i] == editor.document().objects[i]);
  CHECK(toJson(loaded) == first);

  Document partial;
  const LoadResult skipped = fromJson(R"({"schema":3,"objects":[
    {"id":1,"kind":"item","model":"vase","position":[0,0,0],"size":[0.2,0.4,0.2]},
    {"id":2,"kind":"item","model":"spaceship","position":[0,0,0]},
    {"id":3,"kind":"item","model":"mirror","host":7,"offset":1,"elevation":1,"side":1}]})",
    partial);
  REQUIRE(skipped.ok);
  CHECK(partial.objects.size() == 1);
  CHECK(!skipped.report.clean());
}

TEST_CASE("picking finds items by their catalog box and skips hidden ones") {
  Editor editor;
  const ObjectId table = editor.create(item("dining-table", {0.0f, 0.0f, 0.0f}));
  REQUIRE(table != kNoObject);
  const PickHit hit = pick(editor.document(), downAt(0.5f, 0.3f));
  CHECK(hit.kind == PickKind::Object);
  CHECK(hit.id == table);
  CHECK(hit.point.y == doctest::Approx(model(modelIndex("dining-table")).size.y).epsilon(0.001));
  const std::unordered_set<ObjectId> hidden{table};
  CHECK(pick(editor.document(), downAt(0.5f, 0.3f), 0, kNoObject, nullptr, nullptr, &hidden).kind == PickKind::Ground);

  const ObjectId host = editor.create(wall({-4, 3}, {4, 3}));
  const ObjectId mirror = editor.create(wallItem("mirror", host, 4.0f, 1.0f, -1.0f));
  REQUIRE(mirror != kNoObject);
  const Ray toWall{{0.0f, 1.3f, 0.0f}, {0.0f, 0.0f, 1.0f}};
  const PickHit onMirror = pick(editor.document(), toWall);
  CHECK(onMirror.id == mirror);
  CHECK(onMirror.point.z < 2.9f);
}

TEST_CASE("every catalog size range stays inside half to twice the model, in whole millimetres") {
  Editor editor;
  for (uint32_t m = 0; m < modelCount(); ++m) {
    const glm::vec3 native = model(m).size;
    for (const float scale : {1e-6f, 1e6f}) {
      if (model(m).mount == ModelMount::Wall) continue;
      Object object = item(model(m).key, {0, 0, 0});
      object.size = native * scale;
      const ObjectId id = editor.create(object);
      REQUIRE(id != kNoObject);
      const Object& made = *editor.document().find(id);
      for (int axis = 0; axis < 3; ++axis) {
        CHECK(made.size[axis] >= native[axis] * kMinItemScale - 1e-6f);
        CHECK(made.size[axis] <= native[axis] * kMaxItemScale + 1e-6f);
        CHECK(std::round(made.size[axis] * 1000.0f) == doctest::Approx(made.size[axis] * 1000.0f).epsilon(1e-5));
      }
      editor.remove(id);
    }
  }
  const SizeRange depth = itemSizeRange(modelIndex("picture-portrait"), 2);
  CHECK(depth.hi <= model(modelIndex("picture-portrait")).size.z * kMaxItemScale + 1e-6f);
}

TEST_CASE("wall models hang only on walls, and floor and ceiling models never do") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {4, 0}));
  EditStatus status = EditStatus::Ok;
  CHECK(editor.create(item("picture-portrait", {0, 1, 0}), &status) == kNoObject);
  CHECK(status == EditStatus::Rejected);
  CHECK(editor.create(wallItem("sofa-carved", host, 2.0f, 0.0f), &status) == kNoObject);
  CHECK(status == EditStatus::Rejected);
  const ObjectId picture = editor.create(wallItem("picture-portrait", host, 2.0f, 1.2f));
  REQUIRE(picture != kNoObject);
  Object loose = *editor.document().find(picture);
  loose.host = kNoObject;
  CHECK(editor.update(loose) == EditStatus::Rejected);

  Document imported;
  const LoadResult result = fromJson(R"({"schema":3,"objects":[
    {"id":1,"kind":"item","model":"picture-portrait","level":0,"position":[0,1,0],"yaw":0,"size":[0.5,0.7,0.02]},
    {"id":2,"kind":"wall","level":0,"a":[0,0],"b":[4,0],"height":3,"thickness":0.2,"finish":"drywall-white","inside":"drywall-white"},
    {"id":3,"kind":"item","model":"sofa-carved","host":2,"offset":2,"elevation":0,"side":1,"size":[2,1,1]}]})",
    imported);
  REQUIRE(result.ok);
  REQUIRE(imported.objects.size() == 1);
  CHECK(imported.objects[0].kind == ObjectKind::Wall);
}

TEST_CASE("a wall item shrinks with a shorter or lower wall and goes with one too small for it") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {2, 0}, 0.2f, 3.0f));
  const ObjectId picture = editor.create(wallItem("picture-landscape", host, 1.0f, 1.2f));
  REQUIRE(picture != kNoObject);
  const glm::vec3 native = model(modelIndex("picture-landscape")).size;
  const SizeRange width = itemSizeRange(modelIndex("picture-landscape"), 0);

  Object shorter = *editor.document().find(host);
  const float length = (native.x + width.lo) * 0.5f;
  shorter.b = {length, 0.0f};
  REQUIRE(editor.update(shorter) == EditStatus::Ok);
  const Object& narrowed = *editor.document().find(picture);
  const float actual = editor.document().find(host)->length();
  CHECK(actual < native.x);
  CHECK(narrowed.size.x <= actual + 1e-5f);
  CHECK(narrowed.position.x - narrowed.size.x * 0.5f >= -1e-3f);
  CHECK(narrowed.position.x + narrowed.size.x * 0.5f <= actual + 1e-3f);

  Object lower = *editor.document().find(host);
  lower.size.y = std::max(kMinWallHeight, native.y * 0.75f);
  REQUIRE(editor.update(lower) == EditStatus::Ok);
  const Object& shortened = *editor.document().find(picture);
  CHECK(shortened.position.y + shortened.size.y <= lower.size.y + 1e-5f);

  const std::string before = toJson(editor.document());
  Object tiny = *editor.document().find(host);
  tiny.b = {width.lo * 0.5f, 0.0f};
  REQUIRE(editor.update(tiny) == EditStatus::Ok);
  CHECK(editor.document().find(picture) == nullptr);
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == before);
}

TEST_CASE("model mesh files are checked before anything is allocated or uploaded") {
  const uint32_t index = modelIndex("vase");
  const uint32_t parts = model(index).partCount;
  const auto file = [&](uint32_t vertices, uint32_t indices, uint32_t magic = 0x314D4248) {
    std::vector<uint8_t> bytes(32 + parts * 8, 0);
    const auto put = [&](size_t at, uint32_t value) { std::memcpy(bytes.data() + at, &value, 4); };
    put(0, magic);
    put(4, parts);
    for (uint32_t p = 0; p < parts; ++p) {
      put(32 + p * 8, vertices);
      put(36 + p * 8, indices);
    }
    for (uint32_t p = 0; p < parts; ++p) {
      std::vector<Vertex> vertexData(vertices, Vertex{glm::vec3(0.1f), glm::vec3(0, 1, 0), glm::vec2(0.5f)});
      const uint8_t* raw = reinterpret_cast<const uint8_t*>(vertexData.data());
      bytes.insert(bytes.end(), raw, raw + vertexData.size() * sizeof(Vertex));
      for (uint32_t i = 0; i < indices; ++i) {
        const uint32_t value = i % std::max(vertices, 1u);
        const uint8_t* v = reinterpret_cast<const uint8_t*>(&value);
        bytes.insert(bytes.end(), v, v + 4);
      }
    }
    return bytes;
  };
  const std::vector<uint8_t> good = file(3, 3);
  const auto parsed = parseModelMesh(index, good.data(), good.size());
  REQUIRE(parsed.has_value());
  CHECK(parsed->size() == parts);
  CHECK((*parsed)[0].indices.size() == 3);

  std::vector<uint8_t> wrapped = file(0, 0);
  const uint32_t huge = 134217728u;
  std::memcpy(wrapped.data() + 32, &huge, 4);
  CHECK(!parseModelMesh(index, wrapped.data(), wrapped.size()).has_value());
  std::vector<uint8_t> wrappedIndices = file(0, 0);
  const uint32_t hugeIndices = 0x40000002u;
  std::memcpy(wrappedIndices.data() + 36, &hugeIndices, 4);
  CHECK(!parseModelMesh(index, wrappedIndices.data(), wrappedIndices.size()).has_value());

  const std::vector<uint8_t> badMagic = file(3, 3, 0x12345678);
  CHECK(!parseModelMesh(index, badMagic.data(), badMagic.size()).has_value());
  std::vector<uint8_t> shortFile = good;
  shortFile.pop_back();
  CHECK(!parseModelMesh(index, shortFile.data(), shortFile.size()).has_value());
  std::vector<uint8_t> outOfRange = good;
  const uint32_t far = 7;
  std::memcpy(outOfRange.data() + 32 + parts * 8 + 3 * sizeof(Vertex), &far, 4);
  CHECK(!parseModelMesh(index, outOfRange.data(), outOfRange.size()).has_value());
  std::vector<uint8_t> notFinite = good;
  const float nan = std::numeric_limits<float>::quiet_NaN();
  std::memcpy(notFinite.data() + 32 + parts * 8, &nan, 4);
  CHECK(!parseModelMesh(index, notFinite.data(), notFinite.size()).has_value());
  std::vector<uint8_t> notTriangles = file(3, 2);
  CHECK(!parseModelMesh(index, notTriangles.data(), notTriangles.size()).has_value());
}

TEST_CASE("ceilings are the underside of the floor above, else the room's lowest wall") {
  Editor editor;
  const auto square = [&](uint32_t level, float height, float size) {
    editor.create(wall({0, 0}, {size, 0}, 0.2f, height, level));
    editor.create(wall({size, 0}, {size, size}, 0.2f, height, level));
    editor.create(wall({size, size}, {0, size}, 0.2f, height, level));
    editor.create(wall({0, size}, {0, 0}, 0.2f, height, level));
  };
  square(0, 3.0f, 8.0f);
  square(1, 2.6f, 4.0f);
  const arch::Model built = arch::build(editor.document());
  CHECK(arch::ceilingAt(built, 0, {2.0f, 2.0f}) == doctest::Approx(kStoreyHeight - kSlabThickness));
  CHECK(arch::ceilingAt(built, 0, {6.0f, 6.0f}) == doctest::Approx(3.0f));
  CHECK(arch::ceilingAt(built, 1, {2.0f, 2.0f}) == doctest::Approx(2.6f));
  CHECK(arch::ceilingAt(built, 0, {20.0f, 20.0f}) < 0.0f);
}

TEST_CASE("dragging a wall in and back out leaves what hangs on it exactly as it was") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {3, 0}));
  const ObjectId picture = editor.create(wallItem("picture-landscape", host, 2.4f, 1.2f));
  const ObjectId later = editor.create(block({5, 0, 5}, {1, 1, 1}));
  REQUIRE(picture != kNoObject);
  REQUIRE(later != kNoObject);
  const std::string before = toJson(editor.document());
  const size_t history = editor.undoDepth();

  REQUIRE(editor.begin("Drag") == EditStatus::Ok);
  Object dragged = *editor.document().find(host);
  for (const float end : {2.0f, 1.0f, 0.2f, 1.5f, 3.0f}) {
    dragged.b = {end, 0.0f};
    REQUIRE(editor.update(dragged) == EditStatus::Ok);
    if (end == 0.2f) CHECK(editor.document().find(picture) == nullptr);
  }
  REQUIRE(editor.commit() == EditStatus::Ok);
  CHECK(toJson(editor.document()) == before);
  CHECK(editor.undoDepth() == history);

  REQUIRE(editor.begin("Drag") == EditStatus::Ok);
  dragged.b = {0.2f, 0.0f};
  REQUIRE(editor.update(dragged) == EditStatus::Ok);
  REQUIRE(editor.cancel() == EditStatus::Ok);
  CHECK(toJson(editor.document()) == before);
}

TEST_CASE("a wall item removed by a shorter wall comes back in its place on undo, and goes again on redo") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {3, 0}));
  const ObjectId first = editor.create(wallItem("picture-landscape", host, 0.8f, 1.2f));
  const ObjectId second = editor.create(wallItem("mirror", host, 2.2f, 1.2f));
  const ObjectId later = editor.create(block({5, 0, 5}, {1, 1, 1}));
  REQUIRE((first && second && later));
  const std::string before = toJson(editor.document());
  Object tiny = *editor.document().find(host);
  tiny.b = {0.2f, 0.0f};
  REQUIRE(editor.update(tiny) == EditStatus::Ok);
  CHECK(editor.document().find(first) == nullptr);
  CHECK(editor.document().find(second) == nullptr);
  const std::string after = toJson(editor.document());
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == before);
  CHECK(editor.redo());
  CHECK(toJson(editor.document()) == after);
}

TEST_CASE("a room's ceiling with no floor above is its lowest wall, even one merged into a longer outline edge") {
  Editor editor;
  editor.create(wall({0, 0}, {1, 0}, 0.2f, 2.4f));
  editor.create(wall({1, 0}, {6, 0}, 0.2f, 3.0f));
  editor.create(wall({6, 0}, {6, 4}, 0.2f, 3.0f));
  editor.create(wall({6, 4}, {0, 4}, 0.2f, 3.0f));
  editor.create(wall({0, 4}, {0, 0}, 0.2f, 3.0f));
  const arch::Model built = arch::build(editor.document());
  REQUIRE(built.rooms.size() == 1);
  CHECK(arch::ceilingAt(built, 0, {3.0f, 2.0f}) == doctest::Approx(2.4f));
}

TEST_CASE("refits inside one edit start from each item's last deliberate state") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {4, 0}));
  const ObjectId other = editor.create(wall({0, 3}, {4, 3}));
  const ObjectId picture = editor.create(wallItem("picture-landscape", host, 1.0f, 1.2f));
  REQUIRE(picture != kNoObject);
  REQUIRE(editor.begin("Drag") == EditStatus::Ok);
  Object moved = *editor.document().find(picture);
  moved.position.x = 3.4f;
  REQUIRE(editor.update(moved) == EditStatus::Ok);
  const Object deliberate = *editor.document().find(picture);
  Object wallEdit = *editor.document().find(host);
  wallEdit.b = {2.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  CHECK(editor.document().find(picture)->position.x < 2.0f);
  wallEdit.b = {4.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  CHECK(*editor.document().find(picture) == deliberate);

  Object rehung = *editor.document().find(picture);
  rehung.host = other;
  REQUIRE(editor.update(rehung) == EditStatus::Ok);
  wallEdit.b = {3.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  CHECK(editor.document().find(picture)->host == other);
  REQUIRE(editor.commit() == EditStatus::Ok);
}

TEST_CASE("an item made in the same edit comes back when its wall grows again; one deleted on purpose does not") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {3, 0}));
  REQUIRE(editor.begin("Edit") == EditStatus::Ok);
  const ObjectId fresh = editor.create(wallItem("picture-landscape", host, 1.5f, 1.2f));
  REQUIRE(fresh != kNoObject);
  const Object made = *editor.document().find(fresh);
  Object wallEdit = *editor.document().find(host);
  wallEdit.b = {0.2f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  CHECK(editor.document().find(fresh) == nullptr);
  wallEdit.b = {3.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  REQUIRE(editor.document().find(fresh) != nullptr);
  CHECK(*editor.document().find(fresh) == made);

  wallEdit.b = {1.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  REQUIRE(editor.remove(fresh) == EditStatus::Ok);
  wallEdit.b = {3.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  CHECK(editor.document().find(fresh) == nullptr);
  REQUIRE(editor.commit() == EditStatus::Ok);
}

TEST_CASE("an item waiting to come back keeps its place in the object limit") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {3, 0}));
  const ObjectId picture = editor.create(wallItem("picture-landscape", host, 1.5f, 1.2f));
  REQUIRE(picture != kNoObject);
  while (editor.document().objects.size() < kMaxObjects) {
    REQUIRE(editor.create(block({0, 0, 0}, {1, 1, 1})) != kNoObject);
  }
  REQUIRE(editor.begin("Edit") == EditStatus::Ok);
  Object wallEdit = *editor.document().find(host);
  wallEdit.b = {0.2f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  REQUIRE(editor.document().find(picture) == nullptr);
  EditStatus status = EditStatus::Ok;
  CHECK(editor.create(block({1, 0, 1}, {1, 1, 1}), &status) == kNoObject);
  CHECK(status == EditStatus::Full);
  wallEdit.b = {3.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  CHECK(editor.document().find(picture) != nullptr);
  CHECK(editor.document().objects.size() == kMaxObjects);
  REQUIRE(editor.commit() == EditStatus::Ok);
}

TEST_CASE("a low wall that bounds two rooms in part sets both rooms' ceilings") {
  Editor editor;
  editor.create(wall({0, 0}, {10, 0}, 0.2f, 2.4f));
  editor.create(wall({10, 0}, {10, 4}, 0.2f, 3.0f));
  editor.create(wall({10, 4}, {0, 4}, 0.2f, 3.0f));
  editor.create(wall({0, 4}, {0, 0}, 0.2f, 3.0f));
  editor.create(wall({2, 0}, {2, 4}, 0.2f, 3.0f));
  const arch::Model built = arch::build(editor.document());
  REQUIRE(built.rooms.size() == 2);
  CHECK(arch::ceilingAt(built, 0, {1.0f, 2.0f}) == doctest::Approx(2.4f));
  CHECK(arch::ceilingAt(built, 0, {6.0f, 2.0f}) == doctest::Approx(2.4f));
}

TEST_CASE("ids of items waiting off a too-small wall are never given to new objects") {
  Editor editor;
  const ObjectId host = editor.create(wall({0, 0}, {3, 0}));
  const ObjectId picture = editor.create(wallItem("picture-landscape", host, 1.5f, 1.2f));
  REQUIRE(picture != kNoObject);
  Document wrapped = editor.document();
  Object top = block({4, 0, 4}, {1, 1, 1});
  top.id = kMaxObjectId;
  wrapped.objects.push_back(top);
  wrapped.nextId = picture;
  editor.replace(wrapped);
  REQUIRE(editor.document().find(picture) != nullptr);
  const std::string before = toJson(editor.document());

  const auto shrinkThenAdd = [&]() {
    REQUIRE(editor.begin("Edit") == EditStatus::Ok);
    Object wallEdit = *editor.document().find(host);
    wallEdit.b = {0.2f, 0.0f};
    REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
    REQUIRE(editor.document().find(picture) == nullptr);
    const ObjectId first = editor.create(block({6, 0, 6}, {1, 1, 1}));
    const ObjectId second = editor.create(block({8, 0, 8}, {1, 1, 1}));
    CHECK(first != picture);
    CHECK(second != picture);
    CHECK(editor.document().nextId != picture);
    wallEdit.b = {3.0f, 0.0f};
    REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
    REQUIRE(editor.document().find(picture) != nullptr);
    CHECK(editor.document().find(picture)->kind == ObjectKind::Item);
    CHECK(editor.document().find(first)->kind == ObjectKind::Block);
    CHECK(editor.document().find(second)->kind == ObjectKind::Block);
  };
  shrinkThenAdd();
  REQUIRE(editor.cancel() == EditStatus::Ok);
  CHECK(toJson(editor.document()) == before);
  shrinkThenAdd();
  REQUIRE(editor.commit() == EditStatus::Ok);
  const std::string after = toJson(editor.document());
  CHECK(editor.undo());
  CHECK(toJson(editor.document()) == before);
  CHECK(editor.redo());
  CHECK(toJson(editor.document()) == after);

  Document reloaded;
  REQUIRE(fromJson(after, reloaded).ok);
  CHECK(toJson(reloaded) == after);
}

TEST_CASE("a low angled partition ending on a thick wall still sets both rooms' ceilings") {
  Editor editor;
  editor.create(wall({0, 0}, {10, 0}, 0.6f, 3.0f));
  editor.create(wall({10, 0}, {10, 6}, 0.6f, 3.0f));
  editor.create(wall({10, 6}, {0, 6}, 0.6f, 3.0f));
  editor.create(wall({0, 6}, {0, 0}, 0.6f, 3.0f));
  editor.create(wall({4.0f, 0.25f}, {6.0f, 5.75f}, 0.1f, 2.2f));
  const arch::Model built = arch::build(editor.document());
  REQUIRE(built.rooms.size() == 2);
  CHECK(arch::ceilingAt(built, 0, {1.0f, 3.0f}) == doctest::Approx(2.2f));
  CHECK(arch::ceilingAt(built, 0, {9.0f, 3.0f}) == doctest::Approx(2.2f));
}

TEST_CASE("the id cursor steps over a waiting item's id") {
  Document document;
  Object host = wall({0, 0}, {3, 0});
  host.id = 5;
  Object picture = wallItem("picture-landscape", 5, 1.5f, 1.2f);
  picture.id = 4;
  // With the top id in use the ids have wrapped, so loading keeps a free cursor below the others where it is.
  Object top = block({4, 0, 4}, {1, 1, 1});
  top.id = kMaxObjectId;
  document.objects = {host, picture, top};
  document.nextId = 3;
  Editor editor;
  editor.replace(document);
  REQUIRE(editor.document().nextId == 3);
  REQUIRE(editor.begin("Edit") == EditStatus::Ok);
  Object wallEdit = *editor.document().find(5);
  wallEdit.b = {0.2f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  REQUIRE(editor.document().find(4) == nullptr);
  CHECK(editor.create(block({6, 0, 6}, {1, 1, 1})) == 3);
  CHECK(editor.document().nextId == 6);
  CHECK(editor.create(block({8, 0, 8}, {1, 1, 1})) == 6);
  wallEdit.b = {3.0f, 0.0f};
  REQUIRE(editor.update(wallEdit) == EditStatus::Ok);
  CHECK(editor.document().find(4)->kind == ObjectKind::Item);
  REQUIRE(editor.commit() == EditStatus::Ok);
}

TEST_CASE("the lawn and the lot's grading save and reload exactly, and bad values are corrected") {
  Document document;
  document.lot.lawn = {LawnPattern::Checker, 0.15f, 2.5f, 30.0f};
  GradeStroke stroke;
  stroke.mode = GradeMode::Raise;
  stroke.to = {2.0f, -3.0f};
  stroke.radius = 3.0f;
  stroke.strength = 1.0f;
  for (int i = 0; i < 5; ++i) REQUIRE(grade(document.lot, stroke));
  validate(document);
  const std::string json = toJson(document);
  CHECK(json.find("\"pattern\":\"checker\"") != std::string::npos);
  CHECK(json.find("\"terrain\"") != std::string::npos);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(loaded.lot == document.lot);
  CHECK(toJson(loaded) == json);
  CHECK(groundHeight(loaded.lot, {2.0f, -3.0f}) == doctest::Approx(0.5f).epsilon(0.01));

  // A schema 3 file has no lawn or grading: it loads flat, with the default lawn.
  Document old;
  REQUIRE(fromJson(R"({"schema":3,"units":"m","lot":{"width":30,"depth":24},"objects":[]})", old).ok);
  CHECK(old.lot.terrain.flat());
  CHECK(old.lot.lawn == Lawn{});

  Document wild;
  const LoadResult result = fromJson(
    R"({"schema":4,"lot":{"width":30,"depth":24,"lawn":{"pattern":"zigzag","length":3,"stripe":-1,"angle":135},)"
    R"("terrain":{"columns":5,"rows":5,"heights":[1,2,3]}},"objects":[]})", wild);
  REQUIRE(result.ok);
  CHECK(wild.lot.lawn.pattern == LawnPattern::Stripes);
  CHECK(wild.lot.lawn.length == kMaxGrassLength);
  CHECK(wild.lot.lawn.stripe == kMinStripe);
  CHECK(wild.lot.lawn.angle == doctest::Approx(-45.0f));
  CHECK(wild.lot.terrain.flat());
  CHECK(result.report.corrected > 0);

  // A grid of the wrong shape for the lot, or heights past the limits, are corrected by validate.
  Document shaped;
  shaped.lot.terrain = {3, 3, std::vector<float>(9, 1.0f)};
  validate(shaped);
  CHECK(shaped.lot.terrain.flat());
  fillTerrain(shaped.lot);
  shaped.lot.terrain.heights[0] = 100.0f;
  shaped.lot.terrain.heights[1] = std::numeric_limits<float>::quiet_NaN();
  validate(shaped);
  CHECK(shaped.lot.terrain.heights[0] == kMaxGrade);
  CHECK(shaped.lot.terrain.heights[1] == 0.0f);
}

TEST_CASE("grading tools: raise, lower, flatten, level, smooth and slope") {
  Lot lot;
  const TerrainGrid grid = terrainGrid(lot);
  CHECK(grid.cell == kTerrainCell);
  CHECK(grid.columns == 61);
  CHECK(grid.rows == 49);

  GradeStroke raise;
  raise.mode = GradeMode::Raise;
  raise.to = {0.0f, 0.0f};
  raise.radius = 4.0f;
  raise.strength = 1.0f;
  REQUIRE(grade(lot, raise));
  CHECK(groundHeight(lot, {0.0f, 0.0f}) == doctest::Approx(0.1f));
  CHECK(groundHeight(lot, {2.0f, 0.0f}) < 0.1f);
  CHECK(groundHeight(lot, {2.0f, 0.0f}) > 0.0f);
  CHECK(groundHeight(lot, {5.0f, 0.0f}) == 0.0f);

  GradeStroke lower = raise;
  lower.mode = GradeMode::Lower;
  REQUIRE(grade(lot, lower));
  CHECK(lot.terrain.flat());

  GradeStroke level;
  level.mode = GradeMode::Level;
  level.to = {-5.0f, 4.0f};
  level.fromHeight = 1.2f;
  level.radius = 3.0f;
  REQUIRE(grade(lot, level));
  CHECK(groundHeight(lot, {-5.0f, 4.0f}) == doctest::Approx(1.2f));
  CHECK(groundHeight(lot, {-4.0f, 4.0f}) == doctest::Approx(1.2f));
  CHECK(groundHeight(lot, {-9.0f, 4.0f}) == 0.0f);

  GradeStroke flatten = level;
  flatten.mode = GradeMode::Flatten;
  flatten.fromHeight = 0.0f;
  flatten.strength = 0.5f;
  REQUIRE(grade(lot, flatten));
  CHECK(groundHeight(lot, {-5.0f, 4.0f}) == doctest::Approx(0.6f));

  GradeStroke smooth = level;
  smooth.mode = GradeMode::Smooth;
  smooth.to = {-2.0f, 4.0f};
  smooth.strength = 1.0f;
  const float edge = groundHeight(lot, {-2.0f, 4.0f});
  REQUIRE(grade(lot, smooth));
  CHECK(groundHeight(lot, {-2.0f, 4.0f}) > edge);

  GradeStroke slope;
  slope.mode = GradeMode::Slope;
  slope.from = {8.0f, -8.0f};
  slope.to = {8.0f, 2.0f};
  slope.fromHeight = 0.0f;
  slope.toHeight = -2.5f;
  slope.radius = 2.0f;
  REQUIRE(grade(lot, slope));
  CHECK(groundHeight(lot, {8.0f, -8.0f}) == doctest::Approx(0.0f));
  CHECK(groundHeight(lot, {8.0f, -3.0f}) == doctest::Approx(-1.25f));
  CHECK(groundHeight(lot, {8.0f, 2.0f}) == doctest::Approx(-2.5f));
  CHECK(groundRange(lot).x == doctest::Approx(-2.5f));

  // Past the lot's edge the ground eases back to level.
  GradeStroke corner = level;
  corner.to = {15.0f, 12.0f};
  corner.fromHeight = 2.0f;
  REQUIRE(grade(lot, corner));
  CHECK(groundHeight(lot, {15.0f, 12.0f}) == doctest::Approx(2.0f));
  CHECK(groundHeight(lot, {15.0f + kTerrainMargin * 0.5f, 12.0f}) == doctest::Approx(1.0f));
  CHECK(groundHeight(lot, {15.0f + kTerrainMargin, 12.0f}) == 0.0f);

  GradeStroke nonsense = slope;
  nonsense.to = nonsense.from;
  CHECK(!grade(lot, nonsense));
  nonsense = raise;
  nonsense.radius = std::numeric_limits<float>::infinity();
  CHECK(!grade(lot, nonsense));
  nonsense = raise;
  nonsense.mode = static_cast<GradeMode>(99);
  CHECK(!grade(lot, nonsense));
}

TEST_CASE("a grading stroke is one undo step, and lawn changes undo too") {
  Editor editor;
  editor.replace(Document{});
  CHECK(editor.takeLotDirty());
  GradeStroke dab;
  dab.mode = GradeMode::Raise;
  dab.radius = 3.0f;
  dab.strength = 1.0f;
  REQUIRE(editor.begin("Grade") == EditStatus::Ok);
  for (int i = 0; i < 10; ++i) {
    dab.to = {static_cast<float>(i) * 0.5f, 0.0f};
    CHECK(editor.grade(dab) == EditStatus::Ok);
  }
  REQUIRE(editor.commit() == EditStatus::Ok);
  CHECK(editor.takeLotDirty());
  CHECK(editor.undoDepth() == 1);
  const Lot graded = editor.document().lot;
  CHECK(!graded.terrain.flat());
  REQUIRE(editor.undo());
  CHECK(editor.document().lot.terrain.flat());
  CHECK(editor.takeLotDirty());
  REQUIRE(editor.redo());
  CHECK(editor.document().lot == graded);

  // A cancelled stroke leaves the ground as it was; a stroke that changes nothing leaves no step.
  REQUIRE(editor.begin("Grade") == EditStatus::Ok);
  dab.to = {-6.0f, -6.0f};
  editor.grade(dab);
  REQUIRE(editor.cancel() == EditStatus::Ok);
  CHECK(editor.document().lot == graded);
  REQUIRE(editor.begin("Grade") == EditStatus::Ok);
  GradeStroke idle = dab;
  idle.strength = 0.0f;
  editor.grade(idle);
  REQUIRE(editor.commit() == EditStatus::Ok);
  CHECK(editor.undoDepth() == 1);

  Lawn lawn;
  lawn.pattern = LawnPattern::Diamonds;
  lawn.length = 0.25f;
  CHECK(editor.setLawn(lawn) == EditStatus::Ok);
  CHECK(editor.document().lot.lawn.pattern == LawnPattern::Diamonds);
  CHECK(editor.undoDepth() == 2);
  REQUIRE(editor.undo());
  CHECK(editor.document().lot.lawn == Lawn{});
  CHECK(editor.document().lot.terrain == graded.terrain);
}

TEST_CASE("picking finds graded ground, and its slope") {
  Document document;
  GradeStroke level;
  level.mode = GradeMode::Level;
  level.to = {0.0f, 0.0f};
  level.fromHeight = 1.5f;
  level.radius = 4.0f;
  REQUIRE(grade(document.lot, level));
  Ray down;
  down.origin = {0.0f, 20.0f, 0.0f};
  down.direction = {0.0f, -1.0f, 0.0f};
  PickHit hit = pick(document, down, PickGroundOnly);
  REQUIRE(hit.kind == PickKind::Ground);
  CHECK(hit.point.y == doctest::Approx(1.5f).epsilon(0.001));
  CHECK(hit.normal.y == doctest::Approx(1.0f));

  // A low ray along the ground meets the side of the mound, not the level ground behind it.
  Ray across;
  across.origin = {-12.0f, 0.5f, 0.0f};
  across.direction = glm::normalize(glm::vec3(1.0f, -0.001f, 0.0f));
  hit = pick(document, across, PickGroundOnly);
  REQUIRE(hit.kind == PickKind::Ground);
  CHECK(hit.point.x < -2.0f);
  CHECK(hit.point.x > -5.0f);
  CHECK(hit.normal.x < -0.1f);

  // Beyond the mound the ray from above meets level ground at 0.
  down.origin = {10.0f, 20.0f, 0.0f};
  hit = pick(document, down, PickGroundOnly);
  CHECK(hit.point.y == doctest::Approx(0.0f));
}

TEST_CASE("the ground's height lies on the triangles the ground mesh draws") {
  Lot lot;
  const TerrainGrid grid = terrainGrid(lot);
  lot.terrain.columns = grid.columns;
  lot.terrain.rows = grid.rows;
  lot.terrain.heights.assign(static_cast<size_t>(grid.columns) * grid.rows, 0.0f);
  // One corner of a cell at 4 m, the other three level: the mesh bends along the other diagonal, so the cell's
  // centre is on level ground, not the bilinear 1 m.
  const uint32_t c = grid.columns / 2;
  const uint32_t r = grid.rows / 2;
  lot.terrain.heights[static_cast<size_t>(r) * grid.columns + c] = 4.0f;
  const glm::vec2 corner = grid.origin + glm::vec2(static_cast<float>(c), static_cast<float>(r)) * grid.cell;
  CHECK(groundHeight(lot, corner) == doctest::Approx(4.0f));
  CHECK(groundHeight(lot, corner + glm::vec2(grid.cell * 0.5f)) == doctest::Approx(0.0f).epsilon(1e-5));

  // A rough graded lot: every triangle of the mesh inside the lot agrees with groundHeight across its face.
  GradeStroke dab;
  for (int i = 0; i < 12; ++i) {
    dab.mode = i % 3 == 0 ? GradeMode::Lower : GradeMode::Raise;
    dab.to = {static_cast<float>((i * 7) % 20) - 10.0f, static_cast<float>((i * 5) % 16) - 8.0f};
    dab.radius = 0.6f + static_cast<float>(i % 4);
    dab.strength = 1.0f;
    grade(lot, dab);
  }
  const hb::MeshData mesh = groundMesh(lot);
  const glm::vec2 half(lot.width * 0.5f, lot.depth * 0.5f);
  size_t tested = 0;
  float worst = 0.0f;
  for (size_t i = 0; i + 2 < mesh.indices.size(); i += 3) {
    const glm::vec3 a = mesh.vertices[mesh.indices[i]].position;
    const glm::vec3 b = mesh.vertices[mesh.indices[i + 1]].position;
    const glm::vec3 d = mesh.vertices[mesh.indices[i + 2]].position;
    const auto inside = [&half](const glm::vec3& p) { return std::abs(p.x) <= half.x && std::abs(p.z) <= half.y; };
    if (!inside(a) || !inside(b) || !inside(d)) continue;
    for (const glm::vec3 weights : {glm::vec3(1.0f / 3.0f), glm::vec3(0.6f, 0.3f, 0.1f), glm::vec3(0.1f, 0.2f, 0.7f)}) {
      const glm::vec3 p = a * weights.x + b * weights.y + d * weights.z;
      worst = std::max(worst, std::abs(groundHeight(lot, glm::vec2(p.x, p.z)) - p.y));
    }
    ++tested;
  }
  CHECK(tested > 1000);
  CHECK(worst < 1e-3f);
}

TEST_CASE("clicks pass through ground dug out inside rooms; grading still reaches it") {
  Document document;
  const float x = 4.0f;
  const float z = 3.0f;
  ObjectId next = 1;
  for (const auto& [a, b] : {std::pair{glm::vec2(-x, -z), glm::vec2(x, -z)}, std::pair{glm::vec2(x, -z), glm::vec2(x, z)},
         std::pair{glm::vec2(x, z), glm::vec2(-x, z)}, std::pair{glm::vec2(-x, z), glm::vec2(-x, -z)}}) {
    Object side = wall(a, b, 0.2f);
    side.id = next++;
    document.objects.push_back(side);
  }
  Object stool = block({0.0f, 0.0f, 0.0f}, {0.5f, 0.5f, 0.5f});
  stool.id = next++;
  document.objects.push_back(stool);
  document.nextId = next;
  GradeStroke bank;
  bank.mode = GradeMode::Level;
  bank.to = {0.0f, 0.0f};
  bank.fromHeight = 2.0f;
  bank.radius = 10.0f;
  REQUIRE(grade(document.lot, bank));
  const arch::Model model = arch::build(document);
  std::vector<DigWall> walls;
  for (const Object& object : document.objects) {
    if (object.kind == ObjectKind::Wall) walls.push_back({object.a, object.b, object.thickness * 0.5f});
  }
  const DigMap dig = excavation(document.lot, model.rooms, walls);
  CHECK(dugOut(dig, {0.0f, 0.0f}));
  CHECK_FALSE(dugOut(dig, {x + 0.5f, 0.0f}));

  // Without the dig map the buried ground 2 m up would hide the stool; with it the click finds the stool.
  CHECK(pick(document, downAt(0.0f, 0.0f), 0, kNoObject, &model).kind == PickKind::Ground);
  const PickHit hit = pick(document, downAt(0.0f, 0.0f), 0, kNoObject, &model, nullptr, nullptr, &dig);
  CHECK(hit.kind == PickKind::Object);
  CHECK(hit.id == stool.id);
  // Grading picks the ground itself, dug out or not, and outside the room the bank is picked as usual.
  const PickHit grading = pick(document, downAt(0.0f, 0.0f), PickGroundOnly, kNoObject, &model, nullptr, nullptr, &dig);
  CHECK(grading.kind == PickKind::Ground);
  CHECK(grading.point.y == doctest::Approx(2.0f).epsilon(0.001));
  const PickHit outside = pick(document, downAt(x + 1.0f, 0.0f), 0, kNoObject, &model, nullptr, nullptr, &dig);
  CHECK(outside.kind == PickKind::Ground);
  CHECK(outside.point.y == doctest::Approx(2.0f).epsilon(0.001));
}

TEST_CASE("walls dig only their own footprint along a room; freestanding walls stand on the ground") {
  Document document;
  ObjectId next = 1;
  const float x = 4.0f;
  const float z = 3.0f;
  const std::pair<glm::vec2, glm::vec2> sides[] = {{{-x, -z}, {x, -z}}, {{x, -z}, {x, z}}, {{x, z}, {-x, z}}, {{-x, z}, {-x, -z}}};
  for (size_t i = 0; i < 4; ++i) {
    Object side = wall(sides[i].first, sides[i].second, i == 1 ? 1.0f : 0.1f);
    side.id = next++;
    document.objects.push_back(side);
  }
  Object freestanding = wall({8.0f, -6.0f}, {12.0f, -6.0f}, 1.0f);
  freestanding.id = next++;
  document.objects.push_back(freestanding);
  document.nextId = next;
  const arch::Model model = arch::build(document);
  REQUIRE_FALSE(model.rooms.empty());
  std::vector<DigWall> walls;
  for (const Object& object : document.objects) walls.push_back({object.a, object.b, object.thickness * 0.5f});
  const DigMap dig = excavation(document.lot, model.rooms, walls);
  CHECK(dugOut(dig, {0.0f, 0.0f}));
  CHECK(dugOut(dig, {x + 0.45f, 0.0f}));
  CHECK(dugOut(dig, {0.0f, z + 0.04f}));
  CHECK_FALSE(dugOut(dig, {0.0f, z + 0.3f}));
  CHECK_FALSE(dugOut(dig, {10.0f, -6.0f}));
  CHECK_FALSE(dugOut(dig, {10.0f, -6.4f}));
}

namespace {

/** The nearest hit on any triangle of the ground mesh that the shader draws: what picking must agree with. */
bool meshGround(const Lot& lot, const Ray& ray, const DigMap* dig, float& nearest) {
  const hb::MeshData mesh = groundMesh(lot);
  nearest = std::numeric_limits<float>::max();
  for (size_t i = 0; i + 2 < mesh.indices.size(); i += 3) {
    float t = 0.0f;
    if (!intersectTriangle(ray, mesh.vertices[mesh.indices[i]].position, mesh.vertices[mesh.indices[i + 1]].position,
          mesh.vertices[mesh.indices[i + 2]].position, t)) {
      continue;
    }
    const glm::vec3 p = ray.origin + ray.direction * t;
    // The mesh is drawn kGroundDrop lower; the shader decides in world space.
    if (dig && groundDiscarded(digAt(*dig, glm::vec2(p.x, p.z)), p.y - kGroundDrop)) continue;
    nearest = std::min(nearest, t);
  }
  return nearest < std::numeric_limits<float>::max();
}

void checkAgainstMesh(const Lot& lot, const Ray& ray, const DigMap* dig = nullptr) {
  float expected = 0.0f;
  const bool meshHit = meshGround(lot, ray, dig, expected);
  float distance = 0.0f;
  glm::vec3 normal(0.0f);
  const bool hit = intersectGround(lot, ray, distance, normal, dig);
  CAPTURE(ray.origin);
  CAPTURE(ray.direction);
  REQUIRE(hit == meshHit);
  if (hit) CHECK(distance == doctest::Approx(expected).epsilon(1e-4).scale(1.0));
}

}

TEST_CASE("picking meets the ground exactly where the mesh draws it, ridges and grazing rays included") {
  Lot lot;
  const TerrainGrid grid = terrainGrid(lot);
  lot.terrain.columns = grid.columns;
  lot.terrain.rows = grid.rows;
  lot.terrain.heights.assign(static_cast<size_t>(grid.columns) * grid.rows, 0.0f);
  // A ridge one sample wide and 8 m high: a ray just under its crest must still be stopped by it.
  const uint32_t ridge = grid.columns / 2;
  for (uint32_t r = 0; r < grid.rows; ++r) lot.terrain.heights[static_cast<size_t>(r) * grid.columns + ridge] = 8.0f;
  const float crest = grid.origin.x + static_cast<float>(ridge) * grid.cell;
  for (const float below : {0.05f, 0.5f, 2.0f}) {
    Ray grazing{{crest - 30.0f, 8.0f - below, 0.3f}, glm::normalize(glm::vec3(1.0f, 0.0f, 0.013f))};
    float distance = 0.0f;
    glm::vec3 normal(0.0f);
    REQUIRE(intersectGround(lot, grazing, distance, normal));
    const glm::vec3 p = grazing.origin + grazing.direction * distance;
    CHECK(p.x < crest);
    CHECK(p.x > crest - grid.cell);
    checkAgainstMesh(lot, grazing);
  }
  // Rough ground and many rays from every side, steep and shallow.
  GradeStroke dab;
  for (int i = 0; i < 16; ++i) {
    dab.mode = i % 3 == 0 ? GradeMode::Lower : GradeMode::Raise;
    dab.to = {static_cast<float>((i * 7) % 26) - 13.0f, static_cast<float>((i * 5) % 20) - 10.0f};
    dab.radius = 0.6f + static_cast<float>(i % 4);
    dab.strength = 1.0f;
    grade(lot, dab);
  }
  uint32_t seed = 12345;
  const auto random = [&seed](float lo, float hi) {
    seed = seed * 1664525u + 1013904223u;
    return lo + (hi - lo) * static_cast<float>(seed >> 8) / static_cast<float>(1u << 24);
  };
  for (int i = 0; i < 150; ++i) {
    const glm::vec3 origin(random(-30.0f, 30.0f), random(0.5f, 25.0f), random(-30.0f, 30.0f));
    const glm::vec3 target(random(-16.0f, 16.0f), random(-2.0f, 2.0f), random(-13.0f, 13.0f));
    checkAgainstMesh(lot, Ray{origin, glm::normalize(target - origin)});
  }
}

TEST_CASE("on a lot that is not whole cells wide, the last cell's height, mesh and picking agree") {
  Lot lot;
  lot.width = 30.25f;
  lot.depth = 24.3f;
  const TerrainGrid grid = terrainGrid(lot);
  REQUIRE(grid.origin.x + static_cast<float>(grid.columns - 1) * grid.cell > lot.width * 0.5f);
  lot.terrain.columns = grid.columns;
  lot.terrain.rows = grid.rows;
  lot.terrain.heights.assign(static_cast<size_t>(grid.columns) * grid.rows, 0.0f);
  for (uint32_t r = 0; r < grid.rows; ++r) {
    lot.terrain.heights[static_cast<size_t>(r) * grid.columns + grid.columns - 1] = 8.0f;
    lot.terrain.heights[static_cast<size_t>(grid.rows - 1) * grid.columns + (r % grid.columns)] = -6.0f;
  }
  const hb::MeshData mesh = groundMesh(lot);
  const glm::vec2 far = grid.origin + glm::vec2(static_cast<float>(grid.columns - 1), static_cast<float>(grid.rows - 1)) * grid.cell;
  size_t tested = 0;
  float worst = 0.0f;
  for (size_t i = 0; i + 2 < mesh.indices.size(); i += 3) {
    const glm::vec3 a = mesh.vertices[mesh.indices[i]].position;
    const glm::vec3 b = mesh.vertices[mesh.indices[i + 1]].position;
    const glm::vec3 d = mesh.vertices[mesh.indices[i + 2]].position;
    const auto onGrid = [&](const glm::vec3& p) {
      return p.x >= grid.origin.x - 1e-4f && p.z >= grid.origin.y - 1e-4f && p.x <= far.x + 1e-4f && p.z <= far.y + 1e-4f;
    };
    if (!onGrid(a) || !onGrid(b) || !onGrid(d)) continue;
    const glm::vec3 p = (a + b + d) / 3.0f;
    worst = std::max(worst, std::abs(groundHeight(lot, glm::vec2(p.x, p.z)) - p.y));
    ++tested;
  }
  CHECK(tested > 5000);
  CHECK(worst < 1e-3f);
  for (const float z : {-5.0f, 0.0f, 7.0f}) {
    checkAgainstMesh(lot, Ray{{lot.width * 0.5f - 0.1f, 30.0f, z}, {0.0f, -1.0f, 0.0f}});
    checkAgainstMesh(lot, Ray{{0.0f, 3.0f, z}, glm::normalize(glm::vec3(1.0f, -0.02f, 0.01f))});
  }
}

TEST_CASE("an oblique click through a dug-out room finds the ground the shader draws, not the room's edge") {
  Document document;
  ObjectId next = 1;
  const float x = 4.0f;
  const float z = 3.0f;
  for (const auto& [a, b] : {std::pair{glm::vec2(-x, -z), glm::vec2(x, -z)}, std::pair{glm::vec2(x, -z), glm::vec2(x, z)},
         std::pair{glm::vec2(x, z), glm::vec2(-x, z)}, std::pair{glm::vec2(-x, z), glm::vec2(-x, -z)}}) {
    Object side = wall(a, b, 0.2f);
    side.id = next++;
    document.objects.push_back(side);
  }
  document.nextId = next;
  GradeStroke bank;
  bank.mode = GradeMode::Level;
  bank.to = {0.0f, 0.0f};
  bank.fromHeight = 2.0f;
  bank.radius = 12.0f;
  REQUIRE(grade(document.lot, bank));
  const arch::Model model = arch::build(document);
  std::vector<DigWall> walls;
  for (const Object& object : document.objects) walls.push_back({object.a, object.b, object.thickness * 0.5f});
  const DigMap dig = excavation(document.lot, model.rooms, walls);
  // From inside the room, below the bank, looking out and down: the ray leaves the dug-out area under the bank.
  for (const glm::vec3 direction : {glm::vec3(1.0f, -0.05f, 0.1f), glm::vec3(-0.3f, -0.08f, 1.0f), glm::vec3(1.0f, 0.02f, 0.3f)}) {
    const Ray ray{{0.0f, 1.0f, 0.0f}, glm::normalize(direction)};
    checkAgainstMesh(document.lot, ray, &dig);
    float distance = 0.0f;
    glm::vec3 normal(0.0f);
    if (intersectGround(document.lot, ray, distance, normal, &dig)) {
      const glm::vec3 p = ray.origin + ray.direction * distance;
      CHECK_FALSE(dugOut(dig, glm::vec2(p.x, p.z)));
    }
  }
  // From above at a low angle across the room onto the bank beyond it.
  for (int i = 0; i < 40; ++i) {
    const float angle = static_cast<float>(i) * 0.157f;
    const glm::vec3 origin(std::cos(angle) * 14.0f, 6.0f, std::sin(angle) * 14.0f);
    checkAgainstMesh(document.lot, Ray{origin, glm::normalize(glm::vec3(-origin.x, -3.5f, -origin.z))}, &dig);
  }
}

TEST_CASE("a small, gentle brush still grades a large lot's coarse grid") {
  Lot lot;
  lot.width = 400.0f;
  lot.depth = 400.0f;
  const TerrainGrid grid = terrainGrid(lot);
  REQUIRE(grid.cell > 3.0f);
  GradeStroke dab;
  dab.to = grid.origin + glm::vec2(grid.cell * 60.5f);
  dab.radius = 0.5f;
  // The page's default strength for one frame.
  dab.strength = 0.1f;
  const auto total = [&lot] {
    float sum = 0.0f;
    for (const float height : lot.terrain.heights) sum += height;
    return sum;
  };
  // Each dab moves the ground at least a millimetre, in the brush's direction.
  dab.mode = GradeMode::Raise;
  for (int i = 0; i < 5; ++i) CHECK(grade(lot, dab));
  CHECK(total() >= 0.005f - 1e-6f);
  dab.mode = GradeMode::Lower;
  const float raised = total();
  for (int i = 0; i < 3; ++i) CHECK(grade(lot, dab));
  CHECK(total() <= raised - 0.003f + 1e-6f);
  // Flatten moves toward its height but never past it.
  dab.mode = GradeMode::Flatten;
  dab.fromHeight = 0.0f;
  for (int i = 0; i < 50; ++i) grade(lot, dab);
  CHECK(groundRange(lot).x == doctest::Approx(0.0f));
  CHECK(groundRange(lot).y == doctest::Approx(0.0f));
  CHECK_FALSE(grade(lot, dab));
}

TEST_CASE("ground graded just below the floor inside a room is drawn, and so is picked") {
  Document document;
  ObjectId next = 1;
  for (const ObjectId id : rectangleIds(document, next)) (void)id;
  GradeStroke dip;
  dip.mode = GradeMode::Level;
  dip.to = {0.0f, 0.0f};
  dip.fromHeight = -0.018f;
  dip.radius = 12.0f;
  REQUIRE(grade(document.lot, dip));
  const arch::Model model = arch::build(document);
  std::vector<DigWall> walls;
  for (const Object& object : document.objects) walls.push_back({object.a, object.b, object.thickness * 0.5f});
  const DigMap dig = excavation(document.lot, model.rooms, walls);
  REQUIRE(dugOut(dig, {0.0f, 0.0f}));
  // -18 mm graded is drawn at -23 mm, below the shader's cut, so it shows (under the floor) and the ground pick meets it.
  float distance = 0.0f;
  glm::vec3 normal(0.0f);
  CHECK(intersectGround(document.lot, downAt(0.0f, 0.0f), distance, normal, &dig));
  CHECK(distance == doctest::Approx(50.018f));
  checkAgainstMesh(document.lot, downAt(0.5f, 0.5f), &dig);
}

TEST_CASE("flatten reaches a target a millimetre away, however the floats round") {
  Lot lot;
  const TerrainGrid grid = terrainGrid(lot);
  lot.terrain.columns = grid.columns;
  lot.terrain.rows = grid.rows;
  lot.terrain.heights.assign(static_cast<size_t>(grid.columns) * grid.rows, 1.0f);
  const uint32_t c = grid.columns / 2;
  const uint32_t r = grid.rows / 2;
  lot.terrain.heights[static_cast<size_t>(r) * grid.columns + c] = 0.999f;
  GradeStroke flatten;
  flatten.mode = GradeMode::Flatten;
  flatten.to = grid.origin + glm::vec2(static_cast<float>(c), static_cast<float>(r)) * grid.cell;
  flatten.fromHeight = 1.0f;
  flatten.radius = 0.25f;
  flatten.strength = 0.1f;
  CHECK(grade(lot, flatten));
  CHECK(lot.terrain.heights[static_cast<size_t>(r) * grid.columns + c] == doctest::Approx(1.0f));
  CHECK_FALSE(grade(lot, flatten));
}

TEST_CASE("a dab that cannot reach the grid changes nothing") {
  Lot lot;
  GradeStroke far;
  far.mode = GradeMode::Raise;
  far.to = {5000.0f, -3000.0f};
  far.radius = 2.0f;
  far.strength = 1.0f;
  CHECK_FALSE(grade(lot, far));
  CHECK(lot.terrain.flat());
  far.mode = GradeMode::Slope;
  far.from = {900.0f, 900.0f};
  far.to = {950.0f, 900.0f};
  far.toHeight = 3.0f;
  CHECK_FALSE(grade(lot, far));
  CHECK(lot.terrain.flat());
}

namespace {

Object deckOn(ObjectId host, float offset, float side, float width, float depth, float elevation) {
  Object object;
  object.kind = ObjectKind::Deck;
  object.host = host;
  object.position = {offset, elevation, side};
  object.size = {width, 0.0f, depth};
  object.finish = defaultFinish("deck-cedar");
  object.finish2 = defaultFinish("trim-white");
  return object;
}

Object freeDeck(glm::vec2 centre, float yaw, float width, float depth, float elevation) {
  Object object = deckOn(kNoObject, 0.0f, 1.0f, width, depth, elevation);
  object.position = {centre.x, elevation, centre.y};
  object.yawDegrees = yaw;
  return object;
}

float meshTop(const hb::MeshData& mesh) {
  float top = -1e9f;
  for (const Vertex& v : mesh.vertices) top = std::max(top, v.position.y);
  return top;
}

}

TEST_CASE("decks save and reload exactly, attached or free, with railings, stairs and lights") {
  Document document;
  document.objects.push_back(wall({-4.0f, 0.0f}, {4.0f, 0.0f}));
  document.objects.back().id = 1;
  Object attached = deckOn(1, 3.5f, -1.0f, 5.0f, 3.6f, 0.9f);
  attached.id = 2;
  attached.pitch = 45.0f;
  attached.style = 0b0111u | kDeckPostLights | kDeckStairLights;
  attached.model = 1;
  attached.a = {0.4f, 1.2f};
  Object free = freeDeck({6.0f, 5.0f}, 30.0f, 3.0f, 2.5f, 0.45f);
  free.id = 3;
  free.model = 3;
  free.a = {-0.2f, 1.0f};
  document.objects.push_back(attached);
  document.objects.push_back(free);
  document.nextId = 4;
  const ValidationReport report = validate(document);
  CHECK(report.clean());
  const std::string json = toJson(document);
  CHECK(json.find("\"kind\":\"deck\"") != std::string::npos);
  CHECK(json.find("\"railings\":[\"front\",\"left\",\"right\"]") != std::string::npos);
  CHECK(json.find("\"lights\":[\"posts\",\"stairs\"]") != std::string::npos);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(loaded.objects == document.objects);
  CHECK(toJson(loaded) == json);
}

TEST_CASE("deck values are clamped, and sanitizing twice changes nothing") {
  Lot lot;
  Object deck = freeDeck({1000.0f, -1000.0f}, -30.0f, 100.0f, 0.1f, 50.0f);
  deck.pitch = -45.0f;
  deck.style = 0xFFFFFFFFu;
  deck.model = 9;
  sanitize(deck, lot);
  CHECK(deck.size.x == kMaxDeckWidth);
  CHECK(deck.size.z == kMinDeckSide);
  CHECK(deck.position.y == kMaxDeckElevation);
  CHECK(deck.pitch == doctest::Approx(135.0f));
  CHECK(deck.yawDegrees == doctest::Approx(330.0f));
  CHECK(deck.style == kDeckStyleMask);
  CHECK(deck.model == kNoStairs);
  Object stairs = freeDeck({0.0f, 0.0f}, 0.0f, 2.0f, 3.0f, 1.0f);
  stairs.model = 2;
  stairs.a = {5.0f, 9.0f};
  sanitize(stairs, lot);
  // Left-side stairs fit the deck's 3 m depth, kept within that side.
  CHECK(stairs.a.y == doctest::Approx(3.0f));
  CHECK(stairs.a.x == doctest::Approx(0.0f));
  for (Object object : {deck, stairs}) {
    const Object once = object;
    sanitize(object, lot);
    CHECK(object == once);
  }
}

TEST_CASE("an attached deck follows its wall, refits when it shrinks, and stands free where it was when the wall goes") {
  Editor editor;
  const ObjectId wallId = editor.create(wall({-4.0f, 0.0f}, {4.0f, 0.0f}));
  const ObjectId deckId = editor.create(deckOn(wallId, 6.0f, 1.0f, 4.0f, 3.0f, 0.8f));
  REQUIRE(deckId != kNoObject);
  const Object* deck = editor.document().find(deckId);
  const hb::deck::Frame before = hb::deck::frame(*deck, editor.document().find(wallId));
  // The ledger sits on the wall's outside face: half its 0.2 m thickness out, the deck's middle another 1.5 m.
  CHECK(before.centre.x == doctest::Approx(2.0f));
  CHECK(before.centre.y == doctest::Approx(1.6f));

  Object moved = *editor.document().find(wallId);
  moved.a.y = moved.b.y = 2.0f;
  REQUIRE(editor.update(moved) == EditStatus::Ok);
  const hb::deck::Frame after = hb::deck::frame(*editor.document().find(deckId), editor.document().find(wallId));
  CHECK(after.centre.y == doctest::Approx(3.6f));

  // Shrinking the wall within one edit pulls the ledger's middle onto it; growing it back restores the offset.
  editor.begin("Drag");
  Object shrunk = *editor.document().find(wallId);
  shrunk.b.x = -1.0f;
  REQUIRE(editor.update(shrunk) == EditStatus::Ok);
  CHECK(editor.document().find(deckId)->position.x == doctest::Approx(3.0f));
  Object grown = shrunk;
  grown.b.x = 4.0f;
  REQUIRE(editor.update(grown) == EditStatus::Ok);
  editor.commit();
  CHECK(editor.document().find(deckId)->position.x == doctest::Approx(6.0f));

  const hb::deck::Frame standing = hb::deck::frame(*editor.document().find(deckId), editor.document().find(wallId));
  REQUIRE(editor.remove(wallId) == EditStatus::Ok);
  const Object* left = editor.document().find(deckId);
  REQUIRE(left);
  CHECK(left->host == kNoObject);
  const hb::deck::Frame freed = hb::deck::frame(*left, nullptr);
  CHECK(freed.centre.x == doctest::Approx(standing.centre.x));
  CHECK(freed.centre.y == doctest::Approx(standing.centre.y));
  CHECK(glm::dot(freed.z, standing.z) == doctest::Approx(1.0f));
  CHECK(left->position.y == doctest::Approx(0.8f));
  // Undo puts the wall back and the deck on it.
  REQUIRE(editor.undo());
  REQUIRE(editor.document().find(wallId));
  CHECK(editor.document().find(deckId)->host == wallId);
}

TEST_CASE("a deck whose wall is missing from the file is dropped; one on something else is refused") {
  Document document;
  Object orphan = deckOn(42, 1.0f, 1.0f, 3.0f, 2.0f, 0.6f);
  orphan.id = 1;
  document.objects.push_back(orphan);
  document.nextId = 2;
  const ValidationReport report = validate(document);
  CHECK(document.objects.empty());
  CHECK(report.removed == 1);

  Editor editor;
  const ObjectId blockId = editor.create(block({0, 0, 0}, {1, 1, 1}));
  EditStatus status = EditStatus::Ok;
  CHECK(editor.create(deckOn(blockId, 0.5f, 1.0f, 3.0f, 2.0f, 0.6f), &status) == kNoObject);
  CHECK(status == EditStatus::Rejected);
}

TEST_CASE("deck stairs land on the graded ground with even risers no taller than the code allows") {
  Document document;
  GradeStroke dig;
  dig.mode = GradeMode::Lower;
  dig.to = {0.0f, 4.0f};
  dig.radius = 3.0f;
  dig.strength = 1.0f;
  for (int i = 0; i < 3; ++i) REQUIRE(grade(document.lot, dig));
  Object deck = freeDeck({0.0f, 0.0f}, 0.0f, 4.0f, 3.0f, 1.2f);
  deck.id = 1;
  deck.model = 1;
  deck.a = {0.0f, 1.2f};
  sanitize(deck, document.lot);
  const hb::deck::Frame frame = hb::deck::frame(deck, nullptr);
  const hb::deck::Stairs run = hb::deck::stairs(deck, frame, document.lot);
  REQUIRE(run.risers > 0);
  CHECK(run.rise <= hb::deck::kMaxRise + 1e-5f);
  CHECK(run.rise * static_cast<float>(run.risers) == doctest::Approx(1.2f - run.foot).epsilon(1e-4));
  // The foot is the ground where the bottom tread lands, which the dig lowered below the deck's own ground.
  const float reach = static_cast<float>(run.risers - 1) * run.run + run.run * 0.5f;
  // The foot is the highest ground under the pad, so the pad is never buried.
  CHECK(run.foot >= groundHeight(document.lot, {0.0f, 1.5f + reach}) - 1e-4f);
  CHECK(run.foot < groundHeight(document.lot, {0.0f, 1.5f}));
  const hb::deck::Stairs flat = hb::deck::stairs(deck, frame, Lot{});
  CHECK(flat.risers < run.risers);
  CHECK(flat.rise * static_cast<float>(flat.risers) == doctest::Approx(1.2f));
}

TEST_CASE("a deck builds boards at its surface, posts down to the ground, and lamps only when it has lights") {
  Document document;
  Object deck = freeDeck({0.0f, 0.0f}, 20.0f, 4.0f, 3.0f, 1.5f);
  deck.id = 1;
  deck.style = kDeckRailingMask;
  deck.model = 1;
  deck.a = {0.0f, 1.2f};
  document.objects.push_back(deck);
  document.nextId = 2;
  validate(document);
  arch::Model model = arch::build(document);
  bool boards = false, framing = false;
  float lowest = 1e9f;
  for (const arch::Part& part : model.parts) {
    CHECK(part.owner == 1);
    CHECK(part.role == arch::Role::Deck);
    CHECK(part.meshUv);
    if (part.finish == deck.finish) {
      boards = true;
      CHECK(meshTop(part.mesh) == doctest::Approx(1.5f).epsilon(1e-4));
    }
    if (part.finish == defaultFinish("lumber-treated")) {
      framing = true;
      // Under the deck itself (the stairs' stringers run on out past its front).
      const hb::deck::Frame frame = hb::deck::frame(deck, nullptr);
      for (const Vertex& v : part.mesh.vertices) {
        const glm::vec2 p = glm::vec2(v.position.x, v.position.z) - frame.centre;
        if (glm::dot(p, frame.z) < 1.5f) lowest = std::min(lowest, v.position.y);
      }
    }
  }
  CHECK(boards);
  CHECK(framing);
  // Posts stand on footings just above the ground (flat here).
  CHECK(lowest == doctest::Approx(0.05f).epsilon(1e-3));
  CHECK(model.lamps.empty());
  document.objects[0].style |= kDeckPostLights | kDeckStairLights;
  model = arch::build(document);
  CHECK(!model.lamps.empty());
  bool lens = false;
  for (const arch::Part& part : model.parts) {
    if (part.finish == hb::deck::kLampFinish) {
      lens = true;
      CHECK_FALSE(part.castsShadow);
    }
  }
  CHECK(lens);
}

TEST_CASE("deck boards run at their angle and their UVs follow the grain along each board") {
  Document document;
  Object deck = freeDeck({0.0f, 0.0f}, 0.0f, 3.0f, 3.0f, 0.6f);
  deck.id = 1;
  deck.pitch = 90.0f;
  document.objects.push_back(deck);
  document.nextId = 2;
  validate(document);
  const arch::Model model = arch::build(document);
  const arch::Part* boards = nullptr;
  for (const arch::Part& part : model.parts) {
    if (part.finish == deck.finish) boards = &part;
  }
  REQUIRE(boards);
  // On the top faces, u (the grain) changes along z for boards at 90°, and v not at all along z.
  int checked = 0;
  const auto& vertices = boards->mesh.vertices;
  const auto& indices = boards->mesh.indices;
  for (size_t t = 0; t + 2 < indices.size(); t += 3) {
    const Vertex& a = vertices[indices[t]];
    if (a.normal.y < 0.99f) continue;
    for (int k = 1; k < 3; ++k) {
      const Vertex& b = vertices[indices[t + k]];
      const glm::vec3 dp = b.position - a.position;
      const glm::vec2 duv = b.uv - a.uv;
      if (std::abs(dp.x) < 1e-4f && std::abs(dp.z) > 0.1f) {
        CHECK(std::abs(duv.x) == doctest::Approx(std::abs(dp.z)).epsilon(1e-3));
        CHECK(std::abs(duv.y) < 1e-3f);
        checked++;
      }
    }
  }
  CHECK(checked > 10);
}

TEST_CASE("deck stairs settle on a riser count that fits where they land, even where the ground rises toward them") {
  // Flat for a metre past the deck's front edge (z = 1.5), then up 0.4 m over the next half metre: guessing the landing from
  // the riser count used to swing between four and six risers and leave the last guess buried.
  Lot lot;
  const TerrainGrid grid = terrainGrid(lot);
  lot.terrain.columns = grid.columns;
  lot.terrain.rows = grid.rows;
  lot.terrain.heights.assign(static_cast<size_t>(grid.columns) * grid.rows, 0.0f);
  for (uint32_t row = 0; row < grid.rows; ++row) {
    const float z = grid.origin.y + static_cast<float>(row) * grid.cell;
    const float height = z <= 2.5f ? 0.0f : 0.4f;
    for (uint32_t column = 0; column < grid.columns; ++column) lot.terrain.heights[row * grid.columns + column] = height;
  }
  Object deck = freeDeck({0.0f, 0.0f}, 0.0f, 4.0f, 3.0f, 1.0f);
  deck.id = 1;
  deck.model = 1;
  deck.a = {0.0f, 1.2f};
  sanitize(deck, lot);
  const hb::deck::Frame frame = hb::deck::frame(deck, nullptr);
  const hb::deck::Stairs run = hb::deck::stairs(deck, frame, lot);
  REQUIRE(run.risers > 0);
  CHECK(run.rise <= hb::deck::kMaxRise + 1e-5f);
  const float reach = static_cast<float>(run.risers - 1) * run.run + run.run * 0.5f;
  // The foot is the highest ground under the pad, so the pad is never buried.
  CHECK(run.foot >= groundHeight(lot, {0.0f, 1.5f + reach}) - 1e-4f);
  CHECK(run.rise * static_cast<float>(run.risers) == doctest::Approx(1.0f - run.foot).epsilon(1e-4));
  for (int tread = 1; tread < run.risers; ++tread) {
    const float at = 1.5f + static_cast<float>(tread - 1) * run.run + run.run * 0.5f;
    CHECK(groundHeight(lot, {0.0f, at}) <= 1.0f - run.rise * static_cast<float>(tread) + 0.02f);
  }
  // Ground falling away steeper than a stair: the run goes on down to where the slope levels out, its foot on the ground.
  Lot cliff;
  cliff.terrain = lot.terrain;
  for (uint32_t row = 0; row < grid.rows; ++row) {
    const float z = grid.origin.y + static_cast<float>(row) * grid.cell;
    for (uint32_t column = 0; column < grid.columns; ++column) cliff.terrain.heights[row * grid.columns + column] = z <= 1.5f ? 0.0f : std::max(-8.0f, -(z - 1.5f));
  }
  const hb::deck::Stairs down = hb::deck::stairs(deck, frame, cliff);
  REQUIRE(down.risers > 0);
  CHECK(down.rise <= hb::deck::kMaxRise + 1e-5f);
  const float downReach = static_cast<float>(down.risers - 1) * down.run + down.run * 0.5f;
  // The foot is the highest ground under the pad, so the pad is never buried.
  CHECK(down.foot >= groundHeight(cliff, {0.0f, 1.5f + downReach}) - 1e-4f);
}

TEST_CASE("a deck on a wall at the lot's edge keeps its place when the wall goes, through undo, redo and reload") {
  Editor editor;
  const ObjectId wallId = editor.create(wall({-4.0f, 11.0f}, {4.0f, 11.0f}));
  // Out toward +z, past the 24 m lot's edge at z = 12.
  const ObjectId deckId = editor.create(deckOn(wallId, 4.0f, 1.0f, 4.0f, 4.0f, 0.8f));
  REQUIRE(deckId != kNoObject);
  const auto cornersOf = [&]() {
    const Object* deck = editor.document().find(deckId);
    const Object* host = deck->host != kNoObject ? editor.document().find(deck->host) : nullptr;
    return hb::deck::corners(*deck, hb::deck::frame(*deck, host));
  };
  const auto standing = cornersOf();
  CHECK(std::max({standing[0].y, standing[1].y, standing[2].y, standing[3].y}) == doctest::Approx(15.1f));
  const auto same = [&](const std::array<glm::vec2, 4>& corners) {
    // The corner order follows the deck's own frame, which detaching keeps.
    for (int i = 0; i < 4; ++i) {
      if (glm::distance(corners[i], standing[i]) > 2e-3f) return false;
    }
    return true;
  };
  REQUIRE(editor.remove(wallId) == EditStatus::Ok);
  CHECK(same(cornersOf()));
  const std::string json = toJson(editor.document());
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(toJson(loaded) == json);
  REQUIRE(editor.undo());
  CHECK(editor.document().find(deckId)->host == wallId);
  CHECK(same(cornersOf()));
  REQUIRE(editor.redo());
  CHECK(same(cornersOf()));
}

TEST_CASE("a deck on a wall takes no stairs on its back, the wall's side") {
  Lot lot;
  Object deck = deckOn(1, 2.0f, 1.0f, 3.0f, 2.0f, 1.0f);
  deck.id = 2;
  deck.model = static_cast<uint32_t>(DeckSide::Back) + 1;
  sanitize(deck, lot);
  CHECK(deck.model == kNoStairs);
  Object free = freeDeck({0.0f, 0.0f}, 0.0f, 3.0f, 2.0f, 1.0f);
  free.model = static_cast<uint32_t>(DeckSide::Back) + 1;
  sanitize(free, lot);
  CHECK(free.model == static_cast<uint32_t>(DeckSide::Back) + 1);
}

TEST_CASE("a deck or item that names a host must name a valid one, or the record is dropped") {
  for (const char* host : {"-1", "2.5", "\"3\"", "null", "0"}) {
    const std::string json = std::string(R"({"schema":5,"units":"m","name":"x","lot":{"width":30,"depth":24},"nextId":4,"objects":[)") +
      R"({"id":1,"kind":"wall","level":0,"a":[-4,0],"b":[4,0],"height":3,"thickness":0.2,"finish":"siding-grey","inside":"drywall-white"},)" +
      R"({"id":2,"kind":"deck","level":0,"host":)" + host + R"(,"offset":3,"side":1,"elevation":0.6,"width":3,"depth":2,"boards":0,"railings":[],"lights":[],"finish":"deck-cedar","railing":"trim-white"},)" +
      R"({"id":3,"kind":"item","model":"armchair-classic","level":0,"host":)" + host + R"(,"offset":2,"elevation":1,"side":1}]})";
    Document loaded;
    const LoadResult result = fromJson(json, loaded);
    CAPTURE(host);
    REQUIRE(result.ok);
    CHECK(loaded.objects.size() == 1);
    CHECK(loaded.objects[0].kind == ObjectKind::Wall);
  }
}

TEST_CASE("decks past the document's geometry budget are drawn as plain slabs, so the largest documents stay in memory") {
  Document document;
  for (uint32_t i = 0; i < 400; ++i) {
    Object deck = freeDeck({0.0f, 0.0f}, 0.0f, kMaxDeckWidth, kMaxDeckDepth, 2.0f);
    deck.id = i + 1;
    deck.style = 0b1111u | kDeckPostLights | kDeckStairLights;
    deck.model = 1;
    deck.a = {0.0f, kMaxStairWidth};
    document.objects.push_back(deck);
  }
  document.nextId = 401;
  const hb::arch::Model model = hb::arch::build(document);
  size_t vertices = 0;
  std::unordered_set<ObjectId> owners;
  for (const hb::arch::Part& part : model.parts) {
    vertices += part.mesh.vertices.size();
    owners.insert(part.owner);
  }
  CHECK(vertices <= hb::deck::kMaxDeckVertices + 400 * 24);
  // Every deck is still drawn.
  CHECK(owners.size() == 400);
}

namespace {

Object pathFrom(glm::vec2 a, glm::vec2 b, float width, float bend = 0.0f, PathEdging edging = PathEdging::None) {
  Object object;
  object.kind = ObjectKind::Path;
  object.size = glm::vec3(0.0f);
  object.a = a;
  object.b = b;
  object.thickness = width;
  object.pitch = bend;
  object.style = static_cast<uint32_t>(edging);
  object.finish = defaultFinish("asphalt");
  object.finish2 = defaultFinish("pavers-brick");
  return object;
}

Lot gradedLot() {
  Lot lot;
  GradeStroke slope;
  slope.mode = GradeMode::Slope;
  slope.from = {-10.0f, 0.0f};
  slope.to = {10.0f, 0.0f};
  slope.fromHeight = 0.0f;
  slope.toHeight = 1.5f;
  slope.radius = 20.0f;
  REQUIRE(grade(lot, slope));
  GradeStroke bump;
  bump.mode = GradeMode::Raise;
  bump.to = {2.0f, 3.0f};
  bump.radius = 3.0f;
  bump.strength = 1.0f;
  REQUIRE(grade(lot, bump));
  return lot;
}

}

TEST_CASE("paths save and reload exactly, straight or curved, with their edging") {
  Document document;
  Object drive = pathFrom({-12.0f, -10.0f}, {-2.0f, -4.0f}, 3.6f, 2.5f, PathEdging::Curb);
  drive.id = 1;
  Object walk = pathFrom({-2.0f, -4.0f}, {3.0f, -4.0f}, 1.2f, 0.0f, PathEdging::Border);
  walk.id = 2;
  walk.finish = defaultFinish("flagstone");
  walk.finish2 = defaultFinish("concrete");
  document.objects = {drive, walk};
  document.nextId = 3;
  const ValidationReport report = validate(document);
  for (const std::string& note : report.notes) INFO(note);
  CHECK_MESSAGE(report.clean(), (report.notes.empty() ? std::string() : report.notes[0]));
  const std::string json = toJson(document);
  CHECK(json.find("\"kind\":\"path\"") != std::string::npos);
  CHECK(json.find("\"edging\":\"curb\"") != std::string::npos);
  CHECK(json.find("\"bend\":2.5") != std::string::npos);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(loaded.objects == document.objects);
  CHECK(toJson(loaded) == json);
}

TEST_CASE("path values are clamped: inside the lot, a sane width, and a bend that never folds; sanitizing twice changes nothing") {
  Lot lot;
  Object wild = pathFrom({-100.0f, 3.0f}, {100.0f, 3.0f}, 40.0f, 500.0f);
  wild.style = 9;
  wild.level = 2;
  sanitize(wild, lot);
  CHECK(wild.a.x == doctest::Approx(-15.0f));
  CHECK(wild.b.x == doctest::Approx(15.0f));
  CHECK(wild.thickness == doctest::Approx(kMaxPathWidth));
  CHECK(wild.pitch <= hb::path::maxBend(30.0f, kMaxPathWidth) + 1e-4f);
  CHECK(wild.style == 0);
  CHECK(wild.level == 0);
  // A short, wide segment may only bend until its inside edge would meet itself.
  Object tight = pathFrom({0.0f, 0.0f}, {2.0f, 0.0f}, 6.0f, -1.0f);
  sanitize(tight, lot);
  const float limit = hb::path::maxBend(2.0f, 6.0f);
  CHECK(limit < 1.0f);
  CHECK(tight.pitch == doctest::Approx(-std::floor(limit * 1000.0f) / 1000.0f));
  Object again = tight;
  ValidationReport report;
  sanitize(again, lot, &report);
  CHECK(again == tight);
  CHECK(report.clean());
  Object stub = pathFrom({1.0f, 1.0f}, {1.0f, 1.0f}, 1.0f);
  sanitize(stub, lot);
  CHECK(glm::length(stub.b - stub.a) >= kMinPathLength - 1e-4f);
}

TEST_CASE("a bent path runs on a circular arc from a to b, bulging to the left by its bend") {
  const Object bent = pathFrom({0.0f, 0.0f}, {8.0f, 0.0f}, 2.0f, 2.0f);
  const hb::path::Centreline line = hb::path::centreline(bent, 0.25f);
  REQUIRE(line.points.size() > 10);
  CHECK(glm::length(line.points.front() - bent.a) < 1e-5f);
  CHECK(glm::length(line.points.back() - bent.b) < 1e-5f);
  // The left of a → b along +x is +z here (y in plan), so the middle bulges to z = +2.
  const glm::vec2 middle = line.points[line.points.size() / 2];
  CHECK(middle.x == doctest::Approx(4.0f).epsilon(0.01));
  CHECK(middle.y == doctest::Approx(2.0f).epsilon(0.01));
  for (size_t i = 0; i < line.points.size(); ++i) {
    CHECK(glm::length(line.tangents[i]) == doctest::Approx(1.0f));
    CHECK(hb::path::distanceToCentreline(bent, line.points[i]) < 1e-3f);
  }
  // Radius (16/4 + 4) / 4 = 2 + ... : every point is the same distance from the centre.
  const float radius = (16.0f + 4.0f) / 4.0f;
  const glm::vec2 centre(4.0f, 2.0f - radius);
  for (const glm::vec2& p : line.points) CHECK(glm::length(p - centre) == doctest::Approx(radius).epsilon(0.001));
  CHECK(hb::path::covers(bent, {4.0f, 1.5f}));
  CHECK_FALSE(hb::path::covers(bent, {4.0f, 0.0f}));
  CHECK_FALSE(hb::path::covers(bent, {-1.0f, 0.0f}));
}

TEST_CASE("a half-circle bend bulges to the side its sign says, and a shallow bend on a long path keeps its shape") {
  for (const float bend : {4.0f, -4.0f}) {
    const Object half = pathFrom({0.0f, 0.0f}, {8.0f, 0.0f}, 2.0f, bend);
    CHECK(hb::path::distanceToCentreline(half, {4.0f, bend}) < 1e-4f);
    CHECK(hb::path::covers(half, {4.0f, bend}));
    CHECK_FALSE(hb::path::covers(half, {4.0f, -bend}));
  }
  // A 400 m path 1 mm off straight: its circle is 20 km across, and every point stays within a millimetre of where it should be.
  const Object shallow = pathFrom({-200.0f, 1.0f}, {200.0f, 1.0f}, 2.0f, 0.002f);
  const hb::path::Centreline line = hb::path::centreline(shallow, 2.0f);
  for (size_t i = 0; i < line.points.size(); ++i) {
    const double x = line.points[i].x;
    const double radius = (200.0 * 200.0 + 0.002 * 0.002) / (2.0 * 0.002);
    const double expected = 1.0 + 0.002 - radius + std::sqrt(radius * radius - x * x);
    CHECK(std::abs(line.points[i].y - expected) < 1e-3);
  }
  CHECK(hb::path::covers(shallow, {0.0f, 1.5f}));
  CHECK(hb::path::distanceToCentreline(shallow, {0.0f, 1.002f}) < 1e-3f);
}

TEST_CASE("a coarse path costs a bounded number of vertices however long and bent it is") {
  Lot lot;
  lot.width = 400.0f;
  lot.depth = 400.0f;
  const Object longest = pathFrom({-200.0f, -200.0f}, {200.0f, 200.0f}, 12.0f, 282.0f, PathEdging::Curb);
  const hb::path::Geometry geometry = hb::path::build(longest, {}, lot, true);
  size_t vertices = 0;
  for (const auto& entry : geometry.meshes) vertices += entry.second.vertices.size();
  CHECK(vertices > 0);
  CHECK(vertices <= hb::path::kMaxCoarseVertices);
}

TEST_CASE("paving lies just above the graded ground everywhere, and its sides reach into it") {
  const Lot lot = gradedLot();
  const Object drive = pathFrom({-12.0f, -6.0f}, {8.0f, 5.0f}, 4.0f, 3.0f, PathEdging::Curb);
  const hb::path::Context none;
  const hb::path::Geometry geometry = hb::path::build(drive, none, lot);
  REQUIRE(geometry.meshes.size() == 2);
  const hb::MeshData& paving = geometry.meshes[0].second;
  REQUIRE(!paving.empty());
  size_t onTop = 0;
  for (const Vertex& v : paving.vertices) {
    const glm::vec2 p(v.position.x, v.position.z);
    const float ground = groundHeight(lot, p);
    CHECK(v.position.y >= ground - hb::path::kSkirt - 1e-4f);
    CHECK(v.position.y <= hb::path::surfaceHeight(lot, drive.finish, p) + 1e-4f);
    if (v.normal.y > 0.5f) {
      CHECK(v.position.y == doctest::Approx(hb::path::surfaceHeight(lot, drive.finish, p)).epsilon(1e-4));
      onTop++;
    }
  }
  CHECK(onTop > 100);
  // Between the vertices the top stays above the ground: sample the middle of every upward triangle.
  for (size_t i = 0; i + 2 < paving.indices.size(); i += 3) {
    const Vertex& a = paving.vertices[paving.indices[i]];
    const Vertex& b = paving.vertices[paving.indices[i + 1]];
    const Vertex& c = paving.vertices[paving.indices[i + 2]];
    const glm::vec3 face = glm::cross(b.position - a.position, c.position - a.position);
    if (face.y <= 0.0f) continue;
    const glm::vec3 middle = (a.position + b.position + c.position) / 3.0f;
    CHECK(middle.y > groundHeight(lot, {middle.x, middle.z}) + 0.005f);
  }
  // The curb stands above the paving.
  const hb::MeshData& curb = geometry.meshes[1].second;
  CHECK(geometry.meshes[1].first == drive.finish2);
  float highest = -1e9f;
  for (const Vertex& v : curb.vertices) highest = std::max(highest, v.position.y - hb::path::surfaceHeight(lot, drive.finish, {v.position.x, v.position.z}));
  CHECK(highest == doctest::Approx(hb::path::kCurbHeight).epsilon(0.01));
}

TEST_CASE("joined path ends meet round, and the lower-numbered path draws the edging around the joint") {
  Object first = pathFrom({-6.0f, 0.0f}, {0.0f, 0.0f}, 2.0f, 0.0f, PathEdging::Border);
  first.id = 4;
  Object second = pathFrom({0.0f, 0.0f}, {0.0f, 6.0f}, 2.0f, 0.0f, PathEdging::Border);
  second.id = 9;
  const std::vector<const Object*> paths = {&first, &second};
  const hb::path::Context a = hb::path::context(first, paths);
  const hb::path::Context b = hb::path::context(second, paths);
  CHECK_FALSE(a.joinedA);
  CHECK(a.joinedB);
  CHECK(a.rimB);
  CHECK(b.joinedA);
  CHECK_FALSE(b.rimA);
  CHECK_FALSE(b.joinedB);
  // The outer corner of the turn (behind the first path's end, away from the second) is paved by the round join.
  const Lot lot;
  const hb::path::Geometry geometry = hb::path::build(first, a, lot);
  bool reachesCorner = false;
  for (const Vertex& v : geometry.meshes[0].second.vertices) {
    if (v.normal.y > 0.5f && v.position.x > 0.9f && v.position.z < -0.1f) reachesCorner = true;
  }
  CHECK(reachesCorner);
  // The round join stays off the second path's paving: nothing of the first lies past its end on the second's side.
  for (const Vertex& v : geometry.meshes[0].second.vertices) {
    CHECK_FALSE((v.position.x > 0.35f && v.position.z > 0.35f));
  }
  // No edging lies on the other path's paving.
  REQUIRE(geometry.meshes.size() == 2);
  const hb::MeshData& border = geometry.meshes[1].second;
  for (size_t i = 0; i + 2 < border.indices.size(); i += 3) {
    const glm::vec3 middle = (border.vertices[border.indices[i]].position + border.vertices[border.indices[i + 1]].position +
                              border.vertices[border.indices[i + 2]].position) / 3.0f;
    CHECK_FALSE(hb::path::covers(second, {middle.x, middle.z}, 0.08f));
  }
}

TEST_CASE("paths are built into the model, rebuilt as the ground is graded, and kept within the geometry budget") {
  Document document;
  Object walk = pathFrom({-5.0f, 2.0f}, {5.0f, 2.0f}, 1.2f);
  walk.id = 1;
  document.objects.push_back(walk);
  document.nextId = 2;
  const hb::arch::Model flat = hb::arch::build(document);
  REQUIRE(std::any_of(flat.parts.begin(), flat.parts.end(), [](const hb::arch::Part& part) { return part.role == hb::arch::Role::Path && part.owner == 1; }));
  document.lot = gradedLot();
  const hb::arch::Model graded = hb::arch::build(document);
  float flatTop = -1e9f, gradedTop = -1e9f;
  for (const auto& part : flat.parts) flatTop = std::max(flatTop, meshTop(part.mesh));
  for (const auto& part : graded.parts) gradedTop = std::max(gradedTop, meshTop(part.mesh));
  CHECK(gradedTop > flatTop + 0.3f);

  Document crowded;
  for (uint32_t i = 0; i < 300; ++i) {
    const float shift = static_cast<float>(i % 100) * 0.08f;
    Object big = pathFrom({-15.0f, -12.0f + shift}, {15.0f, 12.0f - shift}, kMaxPathWidth, 0.0f, PathEdging::Curb);
    big.id = i + 1;
    crowded.objects.push_back(big);
  }
  crowded.nextId = 301;
  validate(crowded);
  const hb::arch::Model model = hb::arch::build(crowded);
  size_t vertices = 0;
  std::unordered_set<ObjectId> owners;
  for (const hb::arch::Part& part : model.parts) {
    vertices += part.mesh.vertices.size();
    owners.insert(part.owner);
  }
  CHECK(vertices <= hb::path::kMaxPathVertices + 300 * 200);
  CHECK(owners.size() == 300);
}

TEST_CASE("a path is created, edited and undone like any other object") {
  Editor editor;
  const ObjectId id = editor.create(pathFrom({-3.0f, 0.0f}, {3.0f, 0.0f}, 1.5f));
  REQUIRE(id != kNoObject);
  Object changed = *editor.document().find(id);
  changed.pitch = 1.0f;
  changed.style = static_cast<uint32_t>(PathEdging::Curb);
  CHECK(editor.update(changed) == EditStatus::Ok);
  CHECK(editor.document().find(id)->pitch == doctest::Approx(1.0f));
  CHECK(editor.undo());
  CHECK(editor.document().find(id)->pitch == doctest::Approx(0.0f));
  CHECK(editor.undo());
  CHECK(editor.document().find(id) == nullptr);
}

TEST_CASE("walls keep a wainscot and openings keep their style through JSON, and the geometry uses them") {
  Document document;
  Object outer = wall({0.0f, 0.0f}, {6.0f, 0.0f});
  outer.id = 1;
  outer.finish = defaultFinish("siding-white");
  outer.style = defaultFinish("brick-grey");
  outer.overhang = 1.0f;
  Object garage = opening(ObjectKind::Door, 1, 3.0f, 2.6f, 2.2f);
  garage.id = 2;
  garage.style = static_cast<uint32_t>(DoorStyle::GarageRaised);
  Object window = opening(ObjectKind::Window, 1, 1.0f, 0.8f, 1.0f, 1.0f);
  window.id = 3;
  window.style = static_cast<uint32_t>(WindowStyle::Colonial);
  document.objects = {outer, garage, window};
  document.nextId = 4;
  CHECK(validate(document).clean());
  const std::string json = toJson(document);
  CHECK(json.find("\"wainscot\":{\"finish\":\"brick-grey\",\"height\":1") != std::string::npos);
  CHECK(json.find("\"style\":\"garage-raised\"") != std::string::npos);
  CHECK(json.find("\"style\":\"colonial\"") != std::string::npos);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(toJson(loaded) == json);
  CHECK(loaded.objects[0].style == defaultFinish("brick-grey"));
  CHECK(loaded.objects[1].style == static_cast<uint32_t>(DoorStyle::GarageRaised));

  const hb::arch::Model model = hb::arch::build(loaded);
  bool brick = false;
  size_t garageVertices = 0;
  for (const auto& part : model.parts) {
    if (part.owner == 1 && part.finish == defaultFinish("brick-grey")) brick = true;
    if (part.owner == 2 && (part.variants & hb::arch::VariantFull)) garageVertices += part.mesh.vertices.size();
  }
  CHECK(brick);
  CHECK(garageVertices > 200);

  Object bad = outer;
  bad.overhang = 50.0f;
  bad.style = 100000;
  sanitize(bad, document.lot);
  CHECK(bad.overhang == 0.0f);
  CHECK(bad.style == 0);
  Object tall = outer;
  tall.overhang = 50.0f;
  sanitize(tall, document.lot);
  CHECK(tall.overhang == doctest::Approx(tall.size.y));
  Object odd = garage;
  odd.style = kDoorStyleCount;
  sanitize(odd, document.lot);
  CHECK(odd.style == 0);
}

TEST_CASE("every door, garage door and window style builds finite geometry and keeps its key through JSON") {
  for (const ObjectKind kind : {ObjectKind::Door, ObjectKind::Window}) {
    const uint32_t count = kind == ObjectKind::Door ? kDoorStyleCount : kWindowStyleCount;
    for (uint32_t style = 0; style < count; ++style) {
      Document document;
      Object host = wall({0.0f, 0.0f}, {8.0f, 0.0f});
      host.id = 1;
      const bool garage = kind == ObjectKind::Door && style >= kFirstGarageStyle;
      Object object = kind == ObjectKind::Door ? opening(kind, 1, 4.0f, garage ? 2.75f : 1.6f, garage ? 2.15f : 2.1f)
                                               : opening(kind, 1, 4.0f, 1.4f, 1.3f, 0.9f);
      object.id = 2;
      object.style = style;
      document.objects = {host, object};
      document.nextId = 3;
      REQUIRE(validate(document).clean());
      Document loaded;
      REQUIRE(fromJson(toJson(document), loaded).ok);
      CHECK(loaded.objects[1].style == style);
      const hb::arch::Model model = hb::arch::build(loaded);
      size_t vertices = 0;
      bool finite = true;
      for (const auto& part : model.parts) {
        if (part.owner != 2 || !(part.variants & hb::arch::VariantFull)) continue;
        vertices += part.mesh.vertices.size();
        for (const auto& vertex : part.mesh.vertices) {
          for (int i = 0; i < 3; ++i) finite = finite && std::isfinite(vertex.position[i]);
        }
      }
      INFO("kind " << static_cast<int>(kind) << " style " << style);
      CHECK(vertices > 24);
      CHECK(finite);
    }
  }
}

TEST_CASE("the history names the latest steps, newest first") {
  Editor editor;
  const ObjectId first = editor.create(wall({0.0f, 0.0f}, {4.0f, 0.0f}));
  editor.create(opening(ObjectKind::Window, first, 2.0f, 1.0f, 1.0f, 1.0f));
  Object moved = *editor.document().find(first);
  moved.a += glm::vec2(0.0f, 1.0f);
  moved.b += glm::vec2(0.0f, 1.0f);
  editor.update(moved);
  Object recoloured = *editor.document().find(first);
  recoloured.finish = defaultFinish("siding-navy");
  editor.update(recoloured);
  const std::vector<std::string> history = editor.history(10);
  REQUIRE(history.size() == 4);
  CHECK(history[0] == "Change wall");
  CHECK(history[1] == "Move wall");
  CHECK(history[2] == "Add window");
  CHECK(history[3] == "Add wall");
  CHECK(editor.history(2).size() == 2);
}

namespace {

Object poolAt(glm::vec2 centre, PoolShape shape = PoolShape::Rectangle, float length = 8.0f, float width = 4.0f, uint32_t flags = kPoolSteps | kPoolLights) {
  Object object;
  object.kind = ObjectKind::Pool;
  object.style = static_cast<uint32_t>(shape);
  object.position = {centre.x, 0.05f, centre.y};
  object.size = {length, 0.0f, width};
  object.thickness = 1.1f;
  object.pitch = 1.8f;
  object.overhang = 0.3f;
  object.a = {1.0f, 1.8f};
  object.flags = flags;
  object.finish = defaultFinish("plaster-white");
  object.finish2 = defaultFinish("travertine");
  object.finish3 = defaultFinish("tile-blue");
  return object;
}

void meshBounds(const hb::MeshData& mesh, glm::vec3& lo, glm::vec3& hi) {
  for (const Vertex& v : mesh.vertices) {
    lo = glm::min(lo, v.position);
    hi = glm::max(hi, v.position);
  }
}

/** A free deck traced as an L around a house corner: the house fills the (+u, -w) quarter. */
Object lDeck() {
  Object deck = freeDeck({2.0f, 1.0f}, 0.0f, 6.0f, 5.0f, 0.9f);
  deck.outline = {{-3.0f, -2.5f}, {0.0f, -2.5f}, {0.0f, 0.0f}, {3.0f, 0.0f}, {3.0f, 2.5f}, {-3.0f, 2.5f}};
  // Edges 1 (up the house's side) and 2 (along its front) lie against the walls.
  deck.flags = (1u << 1) | (1u << 2);
  deck.style = 1u | kDeckPostLights;
  return deck;
}

bool insideOrOn(const std::vector<glm::vec2>& ring, glm::vec2 p, float margin) {
  if (hb::geom::contains(ring, p)) return true;
  for (size_t i = 0; i < ring.size(); ++i) {
    const glm::vec2 a = ring[i];
    const glm::vec2 b = ring[(i + 1) % ring.size()];
    const float t = std::clamp(glm::dot(p - a, b - a) / glm::dot(b - a, b - a), 0.0f, 1.0f);
    if (glm::distance(p, a + (b - a) * t) <= margin) return true;
  }
  return false;
}

}

TEST_CASE("pools save and reload exactly in every shape, with their features and finishes") {
  Document document;
  const PoolShape shapes[] = {PoolShape::Rectangle, PoolShape::Rounded, PoolShape::Oval, PoolShape::Kidney};
  for (uint32_t i = 0; i < 4; ++i) {
    Object pool = poolAt({-9.0f + 6.0f * static_cast<float>(i), 3.0f}, shapes[i], 5.0f, 3.0f, i == 3 ? kPoolFlagMask : kPoolSteps);
    pool.id = i + 1;
    pool.yawDegrees = 30.0f * static_cast<float>(i);
    pool.a = {shapes[i] == PoolShape::Rounded ? 0.8f : 0.0f, 1.5f};
    document.objects.push_back(pool);
  }
  document.objects[2].finish3 = defaultFinish("tile-navy");
  document.nextId = 5;
  const ValidationReport report = validate(document);
  CHECK_MESSAGE(report.clean(), (report.notes.empty() ? std::string() : report.notes[0]));
  const std::string json = toJson(document);
  CHECK(json.find("\"kind\":\"pool\"") != std::string::npos);
  CHECK(json.find("\"shape\":\"kidney\"") != std::string::npos);
  CHECK(json.find("\"features\":[\"steps\",\"lights\",\"ladder\"]") != std::string::npos);
  CHECK(json.find("\"tile\":\"tile-navy\"") != std::string::npos);
  CHECK(json.find("\"corner\":0.8") != std::string::npos);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(loaded.objects == document.objects);
  CHECK(toJson(loaded) == json);
}

TEST_CASE("traced decks save and reload exactly with their outline, house edges, railings and stairs") {
  Document document;
  Object deck = lDeck();
  deck.id = 1;
  deck.model = 5;
  deck.a = {0.5f, 1.2f};
  document.objects.push_back(deck);
  document.nextId = 2;
  CHECK(validate(document).clean());
  CHECK(document.objects[0].traced());
  CHECK(document.objects[0].size.x == doctest::Approx(6.0f));
  CHECK(document.objects[0].size.z == doctest::Approx(5.0f));
  const std::string json = toJson(document);
  CHECK(json.find("\"outline\":[[-3.0,-2.5],[0.0,-2.5],[0.0,0.0],[3.0,0.0],[3.0,2.5],[-3.0,2.5]]") != std::string::npos);
  CHECK(json.find("\"house\":[1,2]") != std::string::npos);
  CHECK(json.find("\"railings\":[\"open\"]") != std::string::npos);
  CHECK(json.find("\"stairs\":{\"edge\":4,") != std::string::npos);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(loaded.objects == document.objects);
  CHECK(toJson(loaded) == json);
}

TEST_CASE("pool values are clamped to a buildable pool, and sanitizing twice changes nothing") {
  Lot lot;
  Object wild = poolAt({100.0f, -100.0f}, PoolShape::Kidney, 3.0f, 9.0f, 0xFFu);
  wild.thickness = 0.1f;
  wild.pitch = 9.0f;
  wild.overhang = 4.0f;
  wild.a = {3.0f, 0.1f};
  wild.level = 2;
  wild.position.y = 40.0f;
  sanitize(wild, lot);
  CHECK(wild.position.x == doctest::Approx(15.0f));
  CHECK(wild.position.z == doctest::Approx(-12.0f));
  CHECK(wild.position.y == doctest::Approx(kMaxPoolElevation));
  CHECK(wild.size.x == doctest::Approx(kMinKidneyLength));
  CHECK(wild.size.z <= wild.size.x);
  CHECK(wild.thickness == doctest::Approx(kMinPoolDepth));
  CHECK(wild.pitch <= wild.thickness + wild.size.x * kPoolSlopeShare + 1e-4f);
  CHECK(wild.overhang == doctest::Approx(kMaxCoping));
  CHECK(wild.flags == kPoolFlagMask);
  CHECK(wild.a.x == 0.0f);
  CHECK(wild.a.y == doctest::Approx(kMinPoolSteps));
  CHECK(wild.level == 0);
  Object again = wild;
  ValidationReport report;
  sanitize(again, lot, &report);
  CHECK(again == wild);
  CHECK(report.clean());

  Object round = poolAt({0.0f, 0.0f}, PoolShape::Rounded, 6.0f, 3.0f, 0);
  round.a = {5.0f, 2.0f};
  sanitize(round, lot);
  CHECK(round.a.x == doctest::Approx(1.5f));
  CHECK(round.a.y == 0.0f);
}

TEST_CASE("pool steps rise evenly from the shallow floor, never taller than a step should be, and stop below the coping") {
  const Object pool = poolAt({0.0f, 0.0f});
  const hb::pool::Steps s = hb::pool::steps(pool);
  REQUIRE(s.count > 0);
  CHECK(s.rise <= hb::pool::kMaxStepRise + 1e-5f);
  CHECK(s.tread >= hb::pool::kMinTread);
  CHECK(static_cast<float>(s.count + 1) * s.rise == doctest::Approx(pool.thickness + hb::pool::kWaterDrop));
  CHECK(static_cast<float>(s.count) * s.tread <= hb::pool::kShallowShare * pool.size.x + 1e-4f);
  // A short pool has no room for a stair's treads; one without the feature has none.
  CHECK(hb::pool::steps(poolAt({0.0f, 0.0f}, PoolShape::Rectangle, 2.0f, 1.5f)).count == 0);
  CHECK(hb::pool::steps(poolAt({0.0f, 0.0f}, PoolShape::Rectangle, 8.0f, 4.0f, 0)).count == 0);
}

TEST_CASE("a pool's floor runs shallow to deep, the water lies below the coping, and lights become lamps") {
  Lot lot;
  for (const PoolShape shape : {PoolShape::Rectangle, PoolShape::Rounded, PoolShape::Oval, PoolShape::Kidney}) {
    INFO("shape " << static_cast<int>(shape));
    Object pool = poolAt({1.0f, -2.0f}, shape, 9.0f, 4.5f, kPoolFlagMask);
    pool.yawDegrees = 25.0f;
    sanitize(pool, lot);
    const hb::pool::Geometry geometry = hb::pool::build(pool, lot);
    const float water = hb::pool::waterLevel(pool);
    bool hasWater = false;
    glm::vec3 lo(1e9f), hi(-1e9f);
    for (const hb::pool::Piece& piece : geometry.pieces) {
      REQUIRE(!piece.mesh.empty());
      for (const Vertex& v : piece.mesh.vertices) {
        REQUIRE(std::isfinite(v.position.x));
        REQUIRE(std::isfinite(v.position.y));
        REQUIRE(std::isfinite(v.position.z));
      }
      meshBounds(piece.mesh, lo, hi);
      if (piece.surface == hb::pool::Surface::Water) {
        hasWater = true;
        for (const Vertex& v : piece.mesh.vertices) {
          CHECK(v.position.y == doctest::Approx(water));
          CHECK(v.uv.x >= -1e-4f);
          CHECK(v.uv.x <= pool.pitch + 1e-4f);
        }
      } else if (piece.surface == hb::pool::Surface::Underwater) {
        for (const Vertex& v : piece.mesh.vertices) CHECK(v.uv.x == doctest::Approx(water));
      }
    }
    CHECK(hasWater);
    CHECK(lo.y == doctest::Approx(water - pool.pitch - 0.05f).epsilon(0.01));
    CHECK(hi.y > pool.position.y);
    CHECK(geometry.lights.size() == 2);
    for (const hb::pool::Light& light : geometry.lights) CHECK(light.position.y < water);
    // The water's area is the pool's: within a few per cent of the shape's own area.
    double area = 0.0;
    for (const hb::pool::Piece& piece : geometry.pieces) {
      if (piece.surface != hb::pool::Surface::Water) continue;
      for (size_t i = 0; i + 2 < piece.mesh.indices.size(); i += 3) {
        const glm::vec3 a = piece.mesh.vertices[piece.mesh.indices[i]].position;
        const glm::vec3 b = piece.mesh.vertices[piece.mesh.indices[i + 1]].position;
        const glm::vec3 c = piece.mesh.vertices[piece.mesh.indices[i + 2]].position;
        area += 0.5 * std::abs(glm::cross(b - a, c - a).y);
      }
    }
    const double box = static_cast<double>(pool.size.x) * pool.size.z;
    CHECK(area > box * 0.5);
    CHECK(area < box * 1.03);
  }
}

TEST_CASE("the ground is dug out inside a pool at every height, and under a room only above its floor") {
  Lot lot;
  const Object pool = poolAt({6.0f, 4.0f});
  const std::vector<std::vector<glm::vec2>> pools{hb::pool::digOutline(pool)};
  const DigMap dig = excavation(lot, {}, {}, pools);
  REQUIRE(dig.width > 0);
  CHECK(digAt(dig, {6.0f, 4.0f}) == kDigPool);
  CHECK(digAt(dig, {6.0f + 3.9f, 4.0f}) == kDigPool);
  CHECK(digAt(dig, {6.0f + 4.4f, 4.0f}) == 0);
  CHECK(groundDiscarded(kDigPool, -1.5f));
  CHECK(groundDiscarded(kDigPool, 0.5f));
  CHECK_FALSE(groundDiscarded(kDigRoom, -0.5f));
  CHECK(groundDiscarded(kDigRoom, 0.1f));
  CHECK_FALSE(groundDiscarded(0, 0.1f));
  // A pool past the lot's edge widens the map to reach it.
  const Object outside = poolAt({16.0f, 0.0f});
  const DigMap wide = excavation(lot, {}, {}, {hb::pool::digOutline(outside)});
  CHECK(digAt(wide, {19.5f, 0.0f}) == kDigPool);
}

TEST_CASE("pools are built into the model with their dig outlines, and kept within the geometry budget") {
  Document document;
  Object pool = poolAt({0.0f, 0.0f}, PoolShape::Kidney, 10.0f, 5.0f, kPoolFlagMask);
  pool.id = 1;
  document.objects.push_back(pool);
  document.nextId = 2;
  validate(document);
  const hb::arch::Model model = hb::arch::build(document);
  CHECK(model.pools.size() == 1);
  CHECK(std::count_if(model.parts.begin(), model.parts.end(), [](const hb::arch::Part& part) {
    return part.role == hb::arch::Role::Pool && part.surface == static_cast<uint32_t>(hb::pool::Surface::Water) && !part.castsShadow;
  }) == 1);
  CHECK(std::count_if(model.lamps.begin(), model.lamps.end(), [](const hb::arch::Lamp& lamp) { return lamp.owner == 1; }) == 2);

  Document crowded;
  for (uint32_t i = 0; i < 400; ++i) {
    Object big = poolAt({0.0f, 0.0f}, PoolShape::Kidney, 30.0f, 15.0f, kPoolFlagMask);
    big.id = i + 1;
    crowded.objects.push_back(big);
  }
  crowded.nextId = 401;
  validate(crowded);
  const hb::arch::Model heavy = hb::arch::build(crowded);
  size_t vertices = 0;
  std::unordered_set<ObjectId> owners;
  for (const hb::arch::Part& part : heavy.parts) {
    vertices += part.mesh.vertices.size();
    owners.insert(part.owner);
  }
  MESSAGE("400 largest kidney pools: " << vertices << " vertices");
  CHECK(vertices <= hb::pool::kMaxPoolVertices + 400 * 4000);
  CHECK(owners.size() == 400);
}

TEST_CASE("a pool is created, edited and undone like any other object") {
  Editor editor;
  const ObjectId id = editor.create(poolAt({2.0f, 2.0f}));
  REQUIRE(id != kNoObject);
  Object changed = *editor.document().find(id);
  changed.style = static_cast<uint32_t>(PoolShape::Oval);
  changed.flags |= kPoolLadder;
  CHECK(editor.update(changed) == EditStatus::Ok);
  CHECK(editor.document().find(id)->style == static_cast<uint32_t>(PoolShape::Oval));
  CHECK(editor.undo());
  CHECK(editor.document().find(id)->style == static_cast<uint32_t>(PoolShape::Rectangle));
  CHECK(editor.undo());
  CHECK(editor.document().find(id) == nullptr);
}

TEST_CASE("a traced outline is cleaned: wound counter-clockwise, straight corners dropped, and bad outlines become rectangles") {
  Lot lot;
  Object reversed = lDeck();
  std::reverse(reversed.outline.begin(), reversed.outline.end());
  // Reversed, edge i runs from corner i to i + 1 of the reversed list: the house edges are now 2 and 3.
  reversed.flags = (1u << 2) | (1u << 3);
  reversed.model = 1;
  sanitize(reversed, lot);
  REQUIRE(reversed.traced());
  CHECK(hb::geom::signedArea(reversed.outline) > 0.0f);
  uint32_t houseEdges = 0;
  for (size_t i = 0; i < reversed.outline.size(); ++i) {
    if (!(reversed.flags & (1u << i))) continue;
    houseEdges++;
    const glm::vec2 a = reversed.outline[i];
    const glm::vec2 b = reversed.outline[(i + 1) % reversed.outline.size()];
    // Both house edges touch the inner corner (0, 0).
    CHECK(std::min(glm::length(a), glm::length(b)) < 1e-4f);
  }
  CHECK(houseEdges == 2);
  // The winding turned, so the stairs' edge number no longer holds.
  CHECK(reversed.model == kNoStairs);

  Object straight = lDeck();
  straight.outline.insert(straight.outline.begin() + 1, glm::vec2(-1.5f, -2.5f));
  straight.outline.insert(straight.outline.begin() + 1, glm::vec2(-1.5f, -2.5f));
  sanitize(straight, lot);
  CHECK(straight.outline == lDeck().outline);

  Object crossed = lDeck();
  std::swap(crossed.outline[0], crossed.outline[1]);
  crossed.model = 5;
  sanitize(crossed, lot);
  CHECK_FALSE(crossed.traced());
  CHECK(crossed.flags == 0);
  CHECK(crossed.model == kNoStairs);

  Object huge = lDeck();
  huge.outline[4] = {16.0f, 2.5f};
  sanitize(huge, lot);
  CHECK_FALSE(huge.traced());

  Object attached = lDeck();
  attached.host = 7;
  sanitize(attached, lot);
  CHECK_FALSE(attached.traced());

  Object onHouse = lDeck();
  onHouse.model = 2;
  onHouse.a = {0.0f, 1.0f};
  sanitize(onHouse, lot);
  CHECK(onHouse.model == kNoStairs);

  for (Object object : {reversed, straight, crossed, huge, attached, onHouse, lDeck()}) {
    sanitize(object, lot);
    const Object once = object;
    sanitize(object, lot);
    CHECK(object == once);
  }
}

TEST_CASE("a traced deck's boards fill its outline and stay inside it, with railings only along its open edges") {
  Document document;
  Object deck = lDeck();
  deck.id = 1;
  deck.model = 5;
  deck.a = {0.0f, 1.2f};
  document.objects.push_back(deck);
  document.nextId = 2;
  REQUIRE(validate(document).clean());
  const Object& kept = document.objects[0];
  const hb::deck::Frame frame = hb::deck::frame(kept, nullptr);
  std::vector<glm::vec2> world;
  for (const glm::vec2& p : kept.outline) world.push_back(frame.world(p.x, p.y));
  const hb::arch::Model model = hb::arch::build(document);
  float boardArea = 0.0f;
  bool railing = false, stairsBuilt = false;
  for (const hb::arch::Part& part : model.parts) {
    if (part.finish == kept.finish) {
      for (size_t i = 0; i + 2 < part.mesh.indices.size(); i += 3) {
        const glm::vec3 a = part.mesh.vertices[part.mesh.indices[i]].position;
        const glm::vec3 b = part.mesh.vertices[part.mesh.indices[i + 1]].position;
        const glm::vec3 c = part.mesh.vertices[part.mesh.indices[i + 2]].position;
        const glm::vec3 n = glm::cross(b - a, c - a);
        if (n.y > 0.0f && std::abs(a.y - 0.9f) < 1e-3f && std::abs(b.y - 0.9f) < 1e-3f && std::abs(c.y - 0.9f) < 1e-3f) {
          const glm::vec2 centre = (glm::vec2(a.x, a.z) + glm::vec2(b.x, b.z) + glm::vec2(c.x, c.z)) / 3.0f;
          if (insideOrOn(world, centre, 1e-3f)) boardArea += glm::length(n) * 0.5f;
        }
      }
      for (const Vertex& v : part.mesh.vertices) {
        if (v.position.y > 0.85f) CHECK(insideOrOn(world, {v.position.x, v.position.z}, 2e-3f));
        else stairsBuilt = true;
      }
    }
    if (part.finish == kept.finish2) {
      for (const Vertex& v : part.mesh.vertices) {
        if (v.position.y < 1.9f) continue;
        railing = true;
        // No guard runs along the house: rail tops stay off the two house edges by at least the post's half width.
        const glm::vec2 local = glm::vec2(glm::dot(glm::vec2(v.position.x, v.position.z) - frame.centre, frame.x),
                                          glm::dot(glm::vec2(v.position.x, v.position.z) - frame.centre, frame.z));
        CHECK_FALSE((local.x > 0.06f && local.y < -0.06f));
      }
    }
  }
  // 22.5 m² of outline, less the 5 mm gaps between 140 mm boards.
  CHECK(boardArea == doctest::Approx(22.5f * hb::deck::kBoardWidth / (hb::deck::kBoardWidth + hb::deck::kBoardGap)).epsilon(0.03));
  CHECK(railing);
  CHECK(stairsBuilt);
  CHECK(hb::deck::stairs(kept, frame, document.lot).risers > 0);
}

TEST_CASE("traced corners are capped across the document, so a full document still fits") {
  Document document;
  const size_t traced = kMaxOutlinePoints / kMaxDeckOutline;
  for (size_t i = 0; i < traced + 3; i++) {
    Object deck = freeDeck({0.0f, 0.0f}, 0.0f, 4.0f, 4.0f, 0.5f);
    deck.id = static_cast<ObjectId>(i + 1);
    for (size_t k = 0; k < kMaxDeckOutline; k++) {
      const float angle = glm::two_pi<float>() * static_cast<float>(k) / static_cast<float>(kMaxDeckOutline);
      deck.outline.push_back({std::round(2000.0f * std::cos(angle)) / 1000.0f, std::round(2000.0f * std::sin(angle)) / 1000.0f});
    }
    document.objects.push_back(deck);
  }
  document.nextId = static_cast<ObjectId>(traced + 4);
  validate(document);
  size_t points = 0, outlines = 0;
  for (const Object& object : document.objects) {
    points += object.outline.size();
    outlines += object.traced() ? 1 : 0;
  }
  CHECK(points <= kMaxOutlinePoints);
  CHECK(outlines == traced);
  CHECK_FALSE(document.objects.back().traced());

  Editor editor;
  editor.replace(document);
  Object more = document.objects.front();
  more.id = 0;
  EditStatus status = EditStatus::Ok;
  CHECK(editor.create(more, &status) == kNoObject);
  CHECK(status == EditStatus::Rejected);
}

TEST_CASE("a full document of the largest traced decks fits the byte limit") {
  Document document;
  document.name = std::string(kMaxNameBytes, '"');
  document.nextId = 4294967294u;
  document.lot = {kMaxLot, kMaxLot};
  uint32_t longestFinish = 0;
  for (uint32_t f = 0; f < finishCount(); ++f) {
    if (finishKey(f).size() > finishKey(longestFinish).size()) longestFinish = f;
  }
  const ObjectId hostId = 4294967293u;
  for (size_t i = 0; i < kMaxObjects; i++) {
    Object object;
    if (i == 0) {
      object = wall({-199.876543f, -199.876543f}, {199.123457f, 199.123457f}, 0.123457f, 7.876543f, kMaxLevel);
      object.overhang = 6.876543f;
      object.style = longestFinish;
    } else if (i <= kMaxOutlinePoints / kMaxDeckOutline) {
      object = freeDeck({-210.123457f, -210.123457f}, 359.876543f, 29.0f, 19.0f, 5.876543f);
      for (size_t k = 0; k < kMaxDeckOutline; k++) {
        const float angle = glm::two_pi<float>() * static_cast<float>(k) / static_cast<float>(kMaxDeckOutline);
        object.outline.push_back({-14.123456f * std::cos(angle), -9.123456f * std::sin(angle) - 0.000321f});
      }
      object.flags = 0x7FFFFFFFu;
      object.model = kMaxDeckOutline;
      object.a = {-1.876543f, 3.876543f};
      object.pitch = 179.876543f;
      object.style = kDeckStyleMask;
    } else {
      object.kind = ObjectKind::Deck;
      object.host = hostId;
      object.position = {123.456789f, 5.876543f, -1.0f};
      object.size = {29.876543f, 0.0f, 19.876543f};
      object.pitch = 179.876543f;
      object.style = kDeckStyleMask;
      object.model = static_cast<uint32_t>(DeckSide::Right) + 1;
      object.a = {-1.876543f, 3.876543f};
    }
    object.id = hostId - static_cast<ObjectId>(i);
    object.name = std::string(kMaxNameBytes, '"');
    object.finish = longestFinish;
    object.finish2 = longestFinish;
    document.objects.push_back(object);
  }
  fillTerrain(document.lot);
  validate(document);
  REQUIRE(document.objects.size() == kMaxObjects);
  size_t traced = 0;
  for (const Object& object : document.objects) traced += object.traced() && object.model == kMaxDeckOutline ? 1 : 0;
  CHECK(traced == kMaxOutlinePoints / kMaxDeckOutline);
  const std::string json = toJson(document);
  MESSAGE("traced deck document: " << json.size() << " bytes");
  CHECK(json.size() + 4096 <= kMaxDocumentBytes);
  Document loaded;
  REQUIRE(fromJson(json, loaded).ok);
  CHECK(toJson(loaded) == json);
}
