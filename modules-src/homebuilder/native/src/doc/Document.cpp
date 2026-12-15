#include "doc/Document.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <unordered_set>

#include <yyjson.h>

#include "doc/Finishes.h"

namespace hb::doc {

namespace {

constexpr FinishInfo kFinishes[] = {
  {"drywall-white", "Drywall, white", {{0.86f, 0.85f, 0.82f}, 0.9f, 0.0f, SurfaceClass::Matte}},
  {"brick-red", "Brick, red", {{0.55f, 0.25f, 0.18f}, 0.9f, 0.0f, SurfaceClass::Matte}},
  {"wood-oak", "Wood, oak", {{0.48f, 0.32f, 0.2f}, 0.8f, 0.0f, SurfaceClass::Matte}},
  {"concrete", "Concrete", {{0.42f, 0.41f, 0.39f}, 1.0f, 0.0f, SurfaceClass::Matte}},
  {"siding-grey", "Lap siding, grey", {{0.52f, 0.54f, 0.55f}, 0.85f, 0.0f, SurfaceClass::Matte}},
  {"paint-sage", "Painted, sage", {{0.42f, 0.5f, 0.4f}, 0.45f, 0.0f, SurfaceClass::Glossy}},
  {"metal-steel", "Metal, brushed steel", {{0.75f, 0.76f, 0.77f}, 0.35f, 1.0f, SurfaceClass::Glossy}},
  {"glass-clear", "Glass, clear", {{0.02f, 0.02f, 0.025f}, 0.05f, 0.0f, SurfaceClass::Clear}},
  {"tile-white", "Tile, white", {{0.9f, 0.9f, 0.88f}, 0.3f, 0.0f, SurfaceClass::Glossy}},
  {"roof-charcoal", "Roofing, charcoal", {{0.16f, 0.16f, 0.17f}, 0.95f, 0.0f, SurfaceClass::Matte}},
};

constexpr uint32_t kFinishCount = sizeof(kFinishes) / sizeof(kFinishes[0]);

bool finite(const glm::vec3& v) { return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z); }

void note(ValidationReport* report, std::string text) {
  if (!report) return;
  report->corrected++;
  if (report->notes.size() < 32) report->notes.push_back(std::move(text));
}

float clampTracked(float value, float lo, float hi, bool& changed) {
  const float out = std::isfinite(value) ? std::clamp(value, lo, hi) : lo;
  if (out != value) changed = true;
  return out;
}

double numberOr(yyjson_val* value, double fallback) {
  return value && yyjson_is_num(value) ? yyjson_get_num(value) : fallback;
}

glm::vec3 vec3Or(yyjson_val* value, glm::vec3 fallback) {
  if (!value || !yyjson_is_arr(value) || yyjson_arr_size(value) != 3) return fallback;
  return {static_cast<float>(numberOr(yyjson_arr_get(value, 0), fallback.x)), static_cast<float>(numberOr(yyjson_arr_get(value, 1), fallback.y)),
    static_cast<float>(numberOr(yyjson_arr_get(value, 2), fallback.z))};
}

void writeVec3(yyjson_mut_doc* doc, yyjson_mut_val* object, const char* key, const glm::vec3& v) {
  yyjson_mut_val* array = yyjson_mut_arr(doc);
  yyjson_mut_arr_add_real(doc, array, v.x);
  yyjson_mut_arr_add_real(doc, array, v.y);
  yyjson_mut_arr_add_real(doc, array, v.z);
  yyjson_mut_obj_add_val(doc, object, key, array);
}

// Control characters become spaces (they would also cost six bytes each in JSON), and the result is cut to
// kMaxNameBytes on a UTF-8 character boundary.
std::string cleanName(std::string_view text) {
  std::string out(text);
  for (char& c : out) {
    const auto byte = static_cast<unsigned char>(c);
    if (byte < 0x20 || byte == 0x7F) c = ' ';
  }
  if (out.size() > kMaxNameBytes) {
    size_t cut = kMaxNameBytes;
    while (cut > 0 && (static_cast<unsigned char>(out[cut]) & 0xC0) == 0x80) cut--;
    out.resize(cut);
  }
  return out;
}

}

const FinishInfo* finishTable(uint32_t& count) {
  count = kFinishCount;
  return kFinishes;
}

uint32_t finishCount() { return kFinishCount; }

std::string_view finishKey(uint32_t finish) { return finish < kFinishCount ? kFinishes[finish].key : kFinishes[0].key; }

std::optional<uint32_t> finishFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kFinishCount; ++i) {
    if (kFinishes[i].key == key) return i;
  }
  return std::nullopt;
}

bool Object::operator==(const Object& other) const {
  return id == other.id && kind == other.kind && name == other.name && position == other.position && yawDegrees == other.yawDegrees &&
    size == other.size && finish == other.finish;
}

Object* Document::find(ObjectId id) {
  for (Object& object : objects) {
    if (object.id == id) return &object;
  }
  return nullptr;
}

const Object* Document::find(ObjectId id) const { return const_cast<Document*>(this)->find(id); }

float normalizeYaw(float degrees) {
  if (!std::isfinite(degrees)) return 0.0f;
  float out = std::fmod(degrees, 360.0f);
  if (out < 0.0f) out += 360.0f;
  if (out >= 360.0f) out = 0.0f;
  return out;
}

void sanitize(Object& object, const Lot& lot, ValidationReport* report) {
  bool changed = false;
  object.size.x = clampTracked(object.size.x, kMinSize, kMaxSize, changed);
  object.size.y = clampTracked(object.size.y, kMinSize, kMaxSize, changed);
  object.size.z = clampTracked(object.size.z, kMinSize, kMaxSize, changed);
  const float halfW = lot.width * 0.5f;
  const float halfD = lot.depth * 0.5f;
  object.position.x = clampTracked(object.position.x, -halfW, halfW, changed);
  object.position.y = clampTracked(object.position.y, kMinElevation, kMaxElevation, changed);
  object.position.z = clampTracked(object.position.z, -halfD, halfD, changed);
  const float yaw = normalizeYaw(object.yawDegrees);
  if (yaw != object.yawDegrees) changed = true;
  object.yawDegrees = yaw;
  if (object.finish >= kFinishCount) {
    object.finish = 0;
    changed = true;
  }
  if (object.kind != ObjectKind::Block) {
    object.kind = ObjectKind::Block;
    changed = true;
  }
  if (std::string clean = cleanName(object.name); clean != object.name) {
    object.name = std::move(clean);
    changed = true;
  }
  if (changed) note(report, "Object " + std::to_string(object.id) + " had out-of-range values and was corrected.");
}

ValidationReport validate(Document& document) {
  ValidationReport report;
  bool lotChanged = false;
  document.lot.width = clampTracked(document.lot.width, kMinLot, kMaxLot, lotChanged);
  document.lot.depth = clampTracked(document.lot.depth, kMinLot, kMaxLot, lotChanged);
  if (lotChanged) note(&report, "The lot size was out of range and was corrected.");
  document.name = cleanName(document.name);
  if (document.name.empty()) document.name = "Untitled project";

  std::unordered_set<ObjectId> seen;
  std::vector<Object> kept;
  kept.reserve(std::min(document.objects.size(), kMaxObjects));
  ObjectId maxId = 0;
  for (Object& object : document.objects) {
    if (object.id == kNoObject || object.id > kMaxObjectId || seen.count(object.id) || kept.size() >= kMaxObjects || !finite(object.position) || !finite(object.size)) {
      report.removed++;
      continue;
    }
    seen.insert(object.id);
    sanitize(object, document.lot, &report);
    maxId = std::max(maxId, object.id);
    kept.push_back(std::move(object));
  }
  document.objects = std::move(kept);
  // Ids normally grow: a cursor at or below the largest id is repaired to follow it. Once the largest possible id
  // is in use, allocation has wrapped, so an in-range unused cursor is kept and the document reloads exactly.
  // allocateId skips ids in use either way.
  const bool wrapped = maxId >= kMaxObjectId;
  const bool invalid = document.nextId == kNoObject || document.nextId > kMaxObjectId || seen.count(document.nextId);
  if (invalid || (!wrapped && document.nextId <= maxId)) document.nextId = wrapped ? 1 : maxId + 1;
  return report;
}

ObjectId allocateId(const Document& document) {
  ObjectId candidate = document.nextId == kNoObject || document.nextId > kMaxObjectId ? 1 : document.nextId;
  if (!document.find(candidate)) return candidate;
  std::unordered_set<ObjectId> used;
  used.reserve(document.objects.size());
  for (const Object& object : document.objects) used.insert(object.id);
  // At most objects.size() + 1 probes: there are fewer objects than ids.
  while (used.count(candidate)) candidate = candidate >= kMaxObjectId ? 1 : candidate + 1;
  return candidate;
}

std::string toJson(const Document& document) {
  yyjson_mut_doc* doc = yyjson_mut_doc_new(nullptr);
  yyjson_mut_val* root = yyjson_mut_obj(doc);
  yyjson_mut_doc_set_root(doc, root);
  yyjson_mut_obj_add_uint(doc, root, "schema", document.schema);
  yyjson_mut_obj_add_str(doc, root, "units", "m");
  yyjson_mut_obj_add_strn(doc, root, "name", document.name.data(), document.name.size());
  yyjson_mut_val* lot = yyjson_mut_obj(doc);
  yyjson_mut_obj_add_real(doc, lot, "width", document.lot.width);
  yyjson_mut_obj_add_real(doc, lot, "depth", document.lot.depth);
  yyjson_mut_obj_add_val(doc, root, "lot", lot);
  yyjson_mut_obj_add_uint(doc, root, "nextId", document.nextId);
  yyjson_mut_val* objects = yyjson_mut_arr(doc);
  for (const Object& object : document.objects) {
    yyjson_mut_val* item = yyjson_mut_obj(doc);
    yyjson_mut_obj_add_uint(doc, item, "id", object.id);
    yyjson_mut_obj_add_str(doc, item, "kind", "block");
    if (!object.name.empty()) yyjson_mut_obj_add_strn(doc, item, "name", object.name.data(), object.name.size());
    writeVec3(doc, item, "position", object.position);
    yyjson_mut_obj_add_real(doc, item, "yaw", object.yawDegrees);
    writeVec3(doc, item, "size", object.size);
    const std::string_view finish = finishKey(object.finish);
    yyjson_mut_obj_add_strn(doc, item, "finish", finish.data(), finish.size());
    yyjson_mut_arr_append(objects, item);
  }
  yyjson_mut_obj_add_val(doc, root, "objects", objects);
  size_t length = 0;
  char* text = yyjson_mut_write(doc, YYJSON_WRITE_FP_TO_FLOAT, &length);
  std::string out = text ? std::string(text, length) : std::string("{}");
  std::free(text);
  yyjson_mut_doc_free(doc);
  return out;
}

LoadResult fromJson(std::string_view json, Document& out) {
  LoadResult result;
  yyjson_read_err error{};
  yyjson_doc* doc = yyjson_read_opts(const_cast<char*>(json.data()), json.size(), YYJSON_READ_NOFLAG, nullptr, &error);
  if (!doc) {
    result.error = std::string("The project file is not valid JSON (") + (error.msg ? error.msg : "unknown error") + ").";
    return result;
  }
  yyjson_val* root = yyjson_doc_get_root(doc);
  if (!yyjson_is_obj(root)) {
    yyjson_doc_free(doc);
    result.error = "The project file has no project in it.";
    return result;
  }
  const double schema = numberOr(yyjson_obj_get(root, "schema"), 0);
  if (schema < 1 || schema != std::floor(schema)) {
    yyjson_doc_free(doc);
    result.error = "The project file has no schema version.";
    return result;
  }
  if (schema > kSchemaVersion) {
    yyjson_doc_free(doc);
    result.error = "This project was saved by a newer Home Builder. Reload the page to update, then open it again.";
    return result;
  }
  yyjson_val* units = yyjson_obj_get(root, "units");
  if (units && (!yyjson_is_str(units) || std::string_view(yyjson_get_str(units)) != "m")) {
    yyjson_doc_free(doc);
    result.error = "The project file uses units other than metres.";
    return result;
  }

  Document loaded;
  loaded.schema = kSchemaVersion;
  if (yyjson_val* name = yyjson_obj_get(root, "name"); name && yyjson_is_str(name)) {
    loaded.name = cleanName(std::string_view(yyjson_get_str(name), yyjson_get_len(name)));
  }
  if (yyjson_val* lot = yyjson_obj_get(root, "lot"); lot && yyjson_is_obj(lot)) {
    loaded.lot.width = static_cast<float>(numberOr(yyjson_obj_get(lot, "width"), loaded.lot.width));
    loaded.lot.depth = static_cast<float>(numberOr(yyjson_obj_get(lot, "depth"), loaded.lot.depth));
  }
  const double nextId = numberOr(yyjson_obj_get(root, "nextId"), 1);
  loaded.nextId = nextId >= 1 && nextId < 4294967295.0 ? static_cast<ObjectId>(nextId) : 1;

  uint32_t skipped = 0;
  uint32_t unknownFinishes = 0;
  if (yyjson_val* objects = yyjson_obj_get(root, "objects"); objects && yyjson_is_arr(objects)) {
    size_t index = 0;
    size_t count = 0;
    yyjson_val* item = nullptr;
    yyjson_arr_foreach(objects, index, count, item) {
      if (!yyjson_is_obj(item)) {
        skipped++;
        continue;
      }
      yyjson_val* kind = yyjson_obj_get(item, "kind");
      if (kind && (!yyjson_is_str(kind) || std::string_view(yyjson_get_str(kind)) != "block")) {
        skipped++;
        continue;
      }
      const double id = numberOr(yyjson_obj_get(item, "id"), 0);
      if (id < 1 || id >= 4294967295.0 || id != std::floor(id)) {
        skipped++;
        continue;
      }
      Object object;
      object.id = static_cast<ObjectId>(id);
      if (yyjson_val* name = yyjson_obj_get(item, "name"); name && yyjson_is_str(name)) {
        object.name = std::string(yyjson_get_str(name), yyjson_get_len(name));
      }
      object.position = vec3Or(yyjson_obj_get(item, "position"), object.position);
      object.yawDegrees = static_cast<float>(numberOr(yyjson_obj_get(item, "yaw"), 0));
      object.size = vec3Or(yyjson_obj_get(item, "size"), object.size);
      if (yyjson_val* finish = yyjson_obj_get(item, "finish"); finish && yyjson_is_str(finish)) {
        const auto resolved = finishFromKey(std::string_view(yyjson_get_str(finish), yyjson_get_len(finish)));
        object.finish = resolved.value_or(0);
        if (!resolved) unknownFinishes++;
      }
      loaded.objects.push_back(std::move(object));
    }
  }
  yyjson_doc_free(doc);

  result.report = validate(loaded);
  result.report.removed += skipped;
  result.report.corrected += unknownFinishes;
  out = std::move(loaded);
  result.ok = true;
  return result;
}

}
