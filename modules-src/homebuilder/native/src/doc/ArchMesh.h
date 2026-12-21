#pragma once

#include <cmath>
#include <map>
#include <utility>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Arch.h"
#include "doc/Polygon.h"
#include "render/MeshData.h"

namespace hb::arch::mesh {

constexpr glm::vec3 kUp(0.0f, 1.0f, 0.0f);

/** Appends triangles to a mesh, winding each one to face the given normal; UVs are in metres. */
class Builder {
public:
  explicit Builder(MeshData& mesh) : mesh_(mesh) {}

  void triangle(glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 normal) {
    const glm::vec3 face = glm::cross(b - a, c - a);
    if (glm::dot(face, face) < 1e-12f) return;
    if (glm::dot(face, normal) < 0.0f) std::swap(b, c);
    glm::vec3 tangent = std::abs(normal.y) > 0.9f ? glm::vec3(1.0f, 0.0f, 0.0f) : glm::normalize(glm::cross(kUp, normal));
    const glm::vec3 bitangent = glm::cross(normal, tangent);
    const uint32_t base = static_cast<uint32_t>(mesh_.vertices.size());
    for (const glm::vec3& p : {a, b, c}) mesh_.vertices.push_back({p, normal, {glm::dot(p, tangent), glm::dot(p, bitangent)}});
    mesh_.indices.insert(mesh_.indices.end(), {base, base + 1, base + 2});
  }

  void quad(glm::vec3 p, glm::vec3 u, glm::vec3 v, glm::vec3 normal) {
    triangle(p, p + u, p + u + v, normal);
    triangle(p, p + u + v, p + v, normal);
  }

  void polygon(const std::vector<glm::vec3>& points, glm::vec3 normal) {
    if (points.size() < 3) return;
    const glm::vec3 tangent = std::abs(normal.y) > 0.9f ? glm::vec3(1.0f, 0.0f, 0.0f) : glm::normalize(glm::cross(kUp, normal));
    const glm::vec3 bitangent = glm::cross(normal, tangent);
    std::vector<glm::vec2> flat;
    flat.reserve(points.size());
    for (const glm::vec3& p : points) flat.push_back({glm::dot(p, tangent), glm::dot(p, bitangent)});
    for (const auto& t : geom::triangulate(flat)) triangle(points[t[0]], points[t[1]], points[t[2]], normal);
  }

  /** A box in a frame: world = origin + axisU·u + up·y + axisW·w, for lo ≤ (u, y, w) ≤ hi. */
  void box(glm::vec3 origin, glm::vec3 axisU, glm::vec3 axisW, glm::vec3 lo, glm::vec3 hi) {
    if (hi.x - lo.x < 1e-4f || hi.y - lo.y < 1e-4f || hi.z - lo.z < 1e-4f) return;
    const auto at = [&](float u, float y, float w) { return origin + axisU * u + kUp * y + axisW * w; };
    const glm::vec3 U = axisU * (hi.x - lo.x);
    const glm::vec3 Y = kUp * (hi.y - lo.y);
    const glm::vec3 W = axisW * (hi.z - lo.z);
    quad(at(lo.x, lo.y, lo.z), Y, W, -axisU);
    quad(at(hi.x, lo.y, lo.z), Y, W, axisU);
    quad(at(lo.x, lo.y, lo.z), U, W, -kUp);
    quad(at(lo.x, hi.y, lo.z), U, W, kUp);
    quad(at(lo.x, lo.y, lo.z), U, Y, -axisW);
    quad(at(lo.x, lo.y, hi.z), U, Y, axisW);
  }

private:
  MeshData& mesh_;
};

/** Meshes keyed by finish, flushed into parts that share everything else. */
struct PartSet {
  std::map<uint32_t, MeshData> meshes;

  Builder operator[](uint32_t finish) { return Builder(meshes[finish]); }

  void flush(Model& model, const Part& prototype) {
    for (auto& [finish, mesh] : meshes) {
      if (mesh.empty()) continue;
      Part part = prototype;
      part.finish = finish;
      part.mesh = std::move(mesh);
      model.parts.push_back(std::move(part));
    }
    meshes.clear();
  }
};

}
