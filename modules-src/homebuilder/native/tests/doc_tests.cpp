#define DOCTEST_CONFIG_IMPLEMENT_WITH_MAIN
#define DOCTEST_CONFIG_NO_EXCEPTIONS_BUT_WITH_ALL_ASSERTS
#include <doctest/doctest.h>

#include <cmath>
#include <string>

#include <glm/gtc/matrix_transform.hpp>

#include "doc/Document.h"
#include "doc/Editor.h"
#include "doc/Pick.h"

using namespace hb::doc;

namespace {

Object block(glm::vec3 position, glm::vec3 size, float yaw = 0.0f, uint32_t finish = 0) {
  Object object;
  object.position = position;
  object.size = size;
  object.yawDegrees = yaw;
  object.finish = finish;
  return object;
}

Ray downAt(float x, float z) { return {{x, 50.0f, z}, {0.0f, -1.0f, 0.0f}}; }

}

TEST_CASE("a new document is an empty lot with a schema and metres") {
  Document document;
  CHECK(document.schema == kSchemaVersion);
  CHECK(document.objects.empty());
  const std::string json = toJson(document);
  CHECK(json.find("\"schema\":1") != std::string::npos);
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
  validate(document);
  REQUIRE(document.objects.size() == kMaxObjects);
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
