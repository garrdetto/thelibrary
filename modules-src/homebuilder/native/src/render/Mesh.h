#pragma once

#include <cstdint>
#include <vector>

#include <glm/glm.hpp>
#include <webgpu/webgpu_cpp.h>

namespace hb {

struct Vertex {
  glm::vec3 position;
  glm::vec3 normal;
  glm::vec2 uv;
};

static_assert(sizeof(Vertex) == 32);

struct MeshData {
  std::vector<Vertex> vertices;
  std::vector<uint32_t> indices;
};

struct GpuMesh {
  wgpu::Buffer vertices;
  wgpu::Buffer indices;
  uint32_t indexCount = 0;
  glm::vec3 boundsMin{0.0f};
  glm::vec3 boundsMax{0.0f};
};

MeshData makeSphere(float radius, uint32_t segments, uint32_t rings);
MeshData makePlane(float width, float depth, float uvMetres);
MeshData makeBox(glm::vec3 size, float uvMetres);

GpuMesh uploadMesh(const wgpu::Device& device, const MeshData& data, const char* label);

}
