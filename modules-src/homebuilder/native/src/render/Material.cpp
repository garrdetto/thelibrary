#include "render/Material.h"

#include <algorithm>

namespace hb {

GpuMaterial applyGlossRule(const Material& material) {
  GpuMaterial out{};
  out.baseColor = glm::vec4(glm::clamp(material.baseColor, glm::vec3(0.0f), glm::vec3(1.0f)), material.meshMetres ? 3.0f : material.meshUv ? (material.cutout ? 2.0f : 1.0f) : 0.0f);
  const float roughness = std::clamp(material.roughness, 0.02f, 1.0f);
  switch (material.surface) {
    case SurfaceClass::Matte:
      out.roughness = std::max(roughness, kMatteMinRoughness);
      out.metallic = 0.0f;
      out.specular = 0.0f;
      break;
    case SurfaceClass::Glossy:
      out.roughness = 1.0f - kGlossShare * (1.0f - roughness);
      out.metallic = std::clamp(material.metallic, 0.0f, 1.0f);
      out.specular = 1.0f;
      break;
    case SurfaceClass::Clear:
      out.roughness = roughness;
      out.metallic = 0.0f;
      out.specular = 1.0f;
      break;
  }
  out.surface = static_cast<float>(material.surface);
  out.texture = glm::vec4(0.0f);
  out.tint = glm::vec4(1.0f, 1.0f, 1.0f, std::max(material.emissive, 0.0f));
  return out;
}

GpuMaterial packMaterial(const Material& material, const TextureSetInfo* set, bool loaded) {
  GpuMaterial out = applyGlossRule(material);
  if (!set || !loaded) return out;
  out.texture = glm::vec4(1.0f / std::max(set->metres, 0.05f), material.meshUv ? (material.foliage ? 1.0f : 0.0f) : set->height, material.recolour ? 2.0f : set->paint ? 1.0f : 0.0f, 1.0f);
  const glm::vec3 average = glm::max(set->average, glm::vec3(0.02f));
  if (material.recolour) {
    const float luma = std::max(glm::dot(average, glm::vec3(0.2126f, 0.7152f, 0.0722f)), 0.02f);
    out.tint = glm::vec4(glm::clamp(glm::vec3(out.baseColor) / luma, glm::vec3(0.0f), glm::vec3(8.0f)), out.tint.w);
    return out;
  }
  out.tint = glm::vec4(glm::clamp(glm::vec3(out.baseColor) / average, glm::vec3(0.0f), glm::vec3(8.0f)), out.tint.w);
  return out;
}

}
