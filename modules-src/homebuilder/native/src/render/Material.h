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
  /** Key of the photographic texture set (see scripts/homebuilder/asset-sources.json), or null for a flat colour. */
  const char* textureSet = nullptr;
  /** Model parts: textures follow the mesh's own UVs instead of world-planar metres. */
  bool meshUv = false;
  /** Model parts with see-through areas (leaves, fringe): texels below half opacity are cut out. */
  bool cutout = false;
  /** Lamps: how brightly the surface glows in its own colour, in the sun's radiance units. */
  float emissive = 0.0f;
  /** Decks: textures follow the mesh's UVs, which are in metres along the grain (not 0–1 like models). */
  bool meshMetres = false;
  /** Texture sets that carry their own colour (brick, stone) worn in the finish colour instead: their luminance times it. */
  bool recolour = false;
  /** Model parts that light passes through: leaves and blades. */
  bool foliage = false;
};

/** How a texture set dresses a material: its real-world size, whether the finish colour tints it, and its relief depth. */
struct TextureSetInfo {
  float metres = 1.0f;
  bool paint = false;
  float height = 0.0f;
  glm::vec3 average{0.5f};
};

struct GpuMaterial {
  /** rgb base colour; w how textures map: 0 world-planar metres, 1 the mesh's UVs, 2 the mesh's UVs with alpha cut-out, 3 the mesh's UVs in metres. */
  glm::vec4 baseColor;
  float roughness;
  float metallic;
  float specular;
  float surface;
  /** x 1 / metres (0: no texture), y relief depth in metres (model parts: 1 for leaves), z 1 when the finish colour tints the texture (2: recolours it by luminance), w 1 when loaded. */
  glm::vec4 texture;
  /** rgb the finish colour divided by the texture's average colour, for tinted sets; w how strongly the surface glows. */
  glm::vec4 tint;
};

static_assert(sizeof(GpuMaterial) == 64);

constexpr float kGlossShare = 0.15f;
constexpr float kMatteMinRoughness = 0.85f;

GpuMaterial applyGlossRule(const Material& material);

/** applyGlossRule plus the texture terms for a set that is (or is not yet) on the GPU. */
GpuMaterial packMaterial(const Material& material, const TextureSetInfo* set, bool loaded);

}
