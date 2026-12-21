#include "doc/Catalog.h"

#include <cmath>
#include <cstring>

#include "doc/Document.h"

#include <algorithm>

namespace hb::doc {

namespace {

#include "doc/Catalog.inc"

constexpr uint32_t kModelCount = sizeof(kModels) / sizeof(kModels[0]);
constexpr uint32_t kPartCount = sizeof(kModelParts) / sizeof(kModelParts[0]);

}

uint32_t modelCount() { return kModelCount; }

const ModelInfo& model(uint32_t index) { return kModels[index < kModelCount ? index : 0]; }

uint32_t modelPartCount() { return kPartCount; }

const ModelPart& modelPart(uint32_t index) { return kModelParts[index < kPartCount ? index : 0]; }

std::optional<uint32_t> modelFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kModelCount; ++i) {
    if (kModels[i].key == key) return i;
  }
  return std::nullopt;
}

SizeRange itemSizeRange(uint32_t index, int axis) {
  const float native = model(index).size[axis];
  SizeRange range;
  range.lo = std::max(0.001f, std::ceil(native * kMinItemScale * 1000.0f - 1e-3f) / 1000.0f);
  range.hi = std::floor(native * kMaxItemScale * 1000.0f + 1e-3f) / 1000.0f;
  if (range.hi < range.lo) range.hi = range.lo;
  return range;
}

std::optional<std::vector<MeshData>> parseModelMesh(uint32_t index, const uint8_t* bytes, size_t size) {
  constexpr uint32_t kMagic = 0x314D4248;
  constexpr uint64_t kMaxPartVertices = 1u << 20;
  constexpr uint64_t kMaxPartIndices = 3u << 20;
  constexpr uint64_t kMaxModelBytes = 64u << 20;
  if (index >= modelCount() || !bytes || size < 32 || size > kMaxModelBytes) return std::nullopt;
  const ModelInfo& info = model(index);
  const auto readU32 = [&](size_t offset) {
    uint32_t value = 0;
    std::memcpy(&value, bytes + offset, 4);
    return value;
  };
  if (readU32(0) != kMagic || readU32(4) != info.partCount) return std::nullopt;
  const uint64_t header = 32 + static_cast<uint64_t>(info.partCount) * 8;
  if (size < header) return std::nullopt;
  std::vector<std::pair<uint32_t, uint32_t>> counts;
  uint64_t total = header;
  for (uint32_t p = 0; p < info.partCount; ++p) {
    const uint32_t vertices = readU32(32 + p * 8);
    const uint32_t indices = readU32(36 + p * 8);
    if (indices % 3 != 0 || vertices > kMaxPartVertices || indices > kMaxPartIndices) return std::nullopt;
    counts.emplace_back(vertices, indices);
    total += static_cast<uint64_t>(vertices) * sizeof(Vertex) + static_cast<uint64_t>(indices) * 4;
    if (total > size) return std::nullopt;
  }
  if (total != size) return std::nullopt;
  std::vector<MeshData> parts(info.partCount);
  size_t offset = static_cast<size_t>(header);
  for (uint32_t p = 0; p < info.partCount; ++p) {
    MeshData& data = parts[p];
    data.vertices.resize(counts[p].first);
    data.indices.resize(counts[p].second);
    std::memcpy(data.vertices.data(), bytes + offset, data.vertices.size() * sizeof(Vertex));
    offset += data.vertices.size() * sizeof(Vertex);
    std::memcpy(data.indices.data(), bytes + offset, data.indices.size() * 4);
    offset += data.indices.size() * 4;
    for (const uint32_t vertexIndex : data.indices) {
      if (vertexIndex >= data.vertices.size()) return std::nullopt;
    }
    for (const Vertex& vertex : data.vertices) {
      const glm::vec3 a = vertex.position;
      const glm::vec3 b = vertex.normal;
      if (!std::isfinite(a.x + a.y + a.z + b.x + b.y + b.z + vertex.uv.x + vertex.uv.y)) return std::nullopt;
    }
  }
  return parts;
}

ItemPlacement placeItem(const Document& document, const Object& item) {
  ItemPlacement out;
  if (item.kind != ObjectKind::Item) return out;
  if (item.host == kNoObject) {
    out.base = glm::vec3(item.position.x, levelElevation(item.level) + item.position.y, item.position.z);
    out.yaw = glm::radians(item.yawDegrees);
    out.valid = true;
    return out;
  }
  const Object* wall = document.find(item.host);
  if (!wall || wall->kind != ObjectKind::Wall) return out;
  const glm::vec2 along = wall->b - wall->a;
  const float length = glm::length(along);
  if (length < 1e-4f) return out;
  const glm::vec2 direction = along / length;
  const float side = item.position.z < 0.0f ? -1.0f : 1.0f;
  // The wall's +n side, as Arch.cpp has it: n = (−d.y, d.x).
  const glm::vec2 normal = glm::vec2(-direction.y, direction.x) * side;
  const glm::vec2 foot = wall->a + direction * item.position.x + normal * (wall->thickness * 0.5f);
  out.base = glm::vec3(foot.x, levelElevation(wall->level) + item.position.y, foot.y);
  out.yaw = std::atan2(normal.x, normal.y);
  out.valid = true;
  return out;
}

}
