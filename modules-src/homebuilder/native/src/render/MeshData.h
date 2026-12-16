#pragma once

#include <cstdint>
#include <vector>

#include <glm/glm.hpp>

namespace hb {

struct Vertex {
  glm::vec3 position;
  glm::vec3 normal;
  glm::vec2 uv;

  bool operator==(const Vertex& other) const { return position == other.position && normal == other.normal && uv == other.uv; }
};

static_assert(sizeof(Vertex) == 32);

struct MeshData {
  std::vector<Vertex> vertices;
  std::vector<uint32_t> indices;

  bool empty() const { return indices.empty(); }
  bool operator==(const MeshData& other) const { return vertices == other.vertices && indices == other.indices; }
};

}
