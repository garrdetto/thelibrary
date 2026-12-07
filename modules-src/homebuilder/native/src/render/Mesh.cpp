#include "render/Mesh.h"

#include <glm/gtc/constants.hpp>

#include "gpu/Gpu.h"

namespace hb {

MeshData makeSphere(float radius, uint32_t segments, uint32_t rings) {
  MeshData mesh;
  for (uint32_t ring = 0; ring <= rings; ++ring) {
    const float v = static_cast<float>(ring) / static_cast<float>(rings);
    const float theta = v * glm::pi<float>();
    for (uint32_t segment = 0; segment <= segments; ++segment) {
      const float u = static_cast<float>(segment) / static_cast<float>(segments);
      const float phi = u * glm::two_pi<float>();
      const glm::vec3 normal(std::sin(theta) * std::cos(phi), std::cos(theta), std::sin(theta) * std::sin(phi));
      mesh.vertices.push_back({normal * radius, normal, {u, v}});
    }
  }
  const uint32_t stride = segments + 1;
  for (uint32_t ring = 0; ring < rings; ++ring) {
    for (uint32_t segment = 0; segment < segments; ++segment) {
      const uint32_t a = ring * stride + segment;
      const uint32_t b = a + stride;
      mesh.indices.insert(mesh.indices.end(), {a, a + 1, b, a + 1, b + 1, b});
    }
  }
  return mesh;
}

MeshData makePlane(float width, float depth, float uvMetres) {
  MeshData mesh;
  const float hx = width * 0.5f;
  const float hz = depth * 0.5f;
  const glm::vec3 up(0.0f, 1.0f, 0.0f);
  mesh.vertices = {
    {{-hx, 0.0f, -hz}, up, {0.0f, 0.0f}},
    {{hx, 0.0f, -hz}, up, {width / uvMetres, 0.0f}},
    {{hx, 0.0f, hz}, up, {width / uvMetres, depth / uvMetres}},
    {{-hx, 0.0f, hz}, up, {0.0f, depth / uvMetres}},
  };
  mesh.indices = {0, 2, 1, 0, 3, 2};
  return mesh;
}

MeshData makeBox(glm::vec3 size, float uvMetres) {
  MeshData mesh;
  const glm::vec3 h = size * 0.5f;
  struct Face {
    glm::vec3 normal, u, v;
  };
  const Face faces[] = {
    {{1, 0, 0}, {0, 0, -1}, {0, 1, 0}},
    {{-1, 0, 0}, {0, 0, 1}, {0, 1, 0}},
    {{0, 1, 0}, {1, 0, 0}, {0, 0, -1}},
    {{0, -1, 0}, {1, 0, 0}, {0, 0, 1}},
    {{0, 0, 1}, {1, 0, 0}, {0, 1, 0}},
    {{0, 0, -1}, {-1, 0, 0}, {0, 1, 0}},
  };
  for (const Face& face : faces) {
    const uint32_t base = static_cast<uint32_t>(mesh.vertices.size());
    const glm::vec3 centre = face.normal * h;
    const glm::vec3 du = face.u * glm::abs(glm::dot(face.u, h));
    const glm::vec3 dv = face.v * glm::abs(glm::dot(face.v, h));
    const float su = 2.0f * glm::length(du) / uvMetres;
    const float sv = 2.0f * glm::length(dv) / uvMetres;
    mesh.vertices.push_back({centre - du - dv, face.normal, {0.0f, sv}});
    mesh.vertices.push_back({centre + du - dv, face.normal, {su, sv}});
    mesh.vertices.push_back({centre + du + dv, face.normal, {su, 0.0f}});
    mesh.vertices.push_back({centre - du + dv, face.normal, {0.0f, 0.0f}});
    mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
  }
  return mesh;
}

GpuMesh uploadMesh(const wgpu::Device& device, const MeshData& data, const char* label) {
  GpuMesh mesh;
  mesh.vertices = gpu::createBuffer(device, label, data.vertices.size() * sizeof(Vertex), wgpu::BufferUsage::Vertex, data.vertices.data());
  mesh.indices = gpu::createBuffer(device, label, data.indices.size() * sizeof(uint32_t), wgpu::BufferUsage::Index, data.indices.data());
  mesh.indexCount = static_cast<uint32_t>(data.indices.size());
  if (!data.vertices.empty()) {
    mesh.boundsMin = mesh.boundsMax = data.vertices.front().position;
    for (const Vertex& vertex : data.vertices) {
      mesh.boundsMin = glm::min(mesh.boundsMin, vertex.position);
      mesh.boundsMax = glm::max(mesh.boundsMax, vertex.position);
    }
  }
  return mesh;
}

}
