#include "render/Material.h"

#include <algorithm>

namespace hb {

GpuMaterial applyGlossRule(const Material& material) {
  GpuMaterial out{};
  out.baseColor = glm::vec4(glm::clamp(material.baseColor, glm::vec3(0.0f), glm::vec3(1.0f)), 1.0f);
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
  return out;
}

}
