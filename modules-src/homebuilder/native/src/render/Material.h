#pragma once

#include <cstdint>

#include <glm/glm.hpp>

namespace hb {

enum class SurfaceClass : uint32_t {
  Matte = 0,
  Glossy = 1,
  Clear = 2,
};

struct Material {
  glm::vec3 baseColor{0.8f};
  float roughness = 0.5f;
  float metallic = 0.0f;
  SurfaceClass surface = SurfaceClass::Matte;
};

struct GpuMaterial {
  glm::vec4 baseColor;
  float roughness;
  float metallic;
  float specular;
  float surface;
};

static_assert(sizeof(GpuMaterial) == 32);

constexpr float kGlossShare = 0.15f;
constexpr float kMatteMinRoughness = 0.85f;

GpuMaterial applyGlossRule(const Material& material);

}
