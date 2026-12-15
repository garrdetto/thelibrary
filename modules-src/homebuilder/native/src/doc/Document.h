#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <glm/glm.hpp>

namespace hb::doc {

using ObjectId = uint32_t;

constexpr uint32_t kSchemaVersion = 1;
constexpr ObjectId kNoObject = 0;
// Largest id a document may hold (shared/project.ts allows ids up to this and nextId up to one more).
constexpr ObjectId kMaxObjectId = 4294967294u;
constexpr float kMinSize = 0.05f;
constexpr float kMaxSize = 100.0f;
constexpr float kMinLot = 4.0f;
constexpr float kMaxLot = 400.0f;
constexpr float kMinElevation = -20.0f;
constexpr float kMaxElevation = 60.0f;
// Every valid document must fit one D1 value (2,000,000 bytes) as compact JSON, so the object cap and the
// byte limit move together; doc_tests serialises a worst-case full document against kMaxDocumentBytes.
// The TypeScript side mirrors both (shared/project.ts MAX_OBJECTS, MAX_PROJECT_BYTES; a test checks parity).
constexpr size_t kMaxObjects = 5000;
constexpr size_t kMaxDocumentBytes = 1900000;
constexpr size_t kMaxNameBytes = 80;

enum class ObjectKind : uint32_t { Block = 1 };

struct Object {
  ObjectId id = kNoObject;
  ObjectKind kind = ObjectKind::Block;
  std::string name;
  glm::vec3 position{0.0f};
  float yawDegrees = 0.0f;
  glm::vec3 size{1.0f};
  uint32_t finish = 0;

  glm::vec3 centre() const { return position + glm::vec3(0.0f, size.y * 0.5f, 0.0f); }
  bool operator==(const Object& other) const;
};

struct Lot {
  float width = 30.0f;
  float depth = 24.0f;
  bool operator==(const Lot& other) const { return width == other.width && depth == other.depth; }
};

struct Document {
  uint32_t schema = kSchemaVersion;
  std::string name = "Untitled project";
  Lot lot;
  std::vector<Object> objects;
  ObjectId nextId = 1;

  Object* find(ObjectId id);
  const Object* find(ObjectId id) const;
};

struct ValidationReport {
  uint32_t corrected = 0;
  uint32_t removed = 0;
  std::vector<std::string> notes;
  bool clean() const { return corrected == 0 && removed == 0; }
};

uint32_t finishCount();
std::string_view finishKey(uint32_t finish);
std::optional<uint32_t> finishFromKey(std::string_view key);

float normalizeYaw(float degrees);
void sanitize(Object& object, const Lot& lot, ValidationReport* report = nullptr);
ValidationReport validate(Document& document);
/** The first id at or after document.nextId (wrapping within 1..kMaxObjectId) that no object uses. */
ObjectId allocateId(const Document& document);

struct LoadResult {
  bool ok = false;
  std::string error;
  ValidationReport report;
};

std::string toJson(const Document& document);
LoadResult fromJson(std::string_view json, Document& out);

}
