#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "world/MeshBuilder.h"

namespace fp {

/** An image the page decoded from the .glb (WebP, PNG or JPEG through createImageBitmap), RGBA8. */
struct DecodedImage {
  uint32_t width = 0, height = 0;
  std::vector<uint8_t> rgba;
};

struct GlbInfo {
  uint32_t primitives = 0;
  uint32_t meshoptViews = 0;
  uint32_t dracoPrimitives = 0;
  uint32_t triangles = 0;
  Aabb bounds;
};

/**
 * Loads a binary glTF 2.0 (.glb) into one static mesh in engine vertex format, node transforms baked. Supports
 * EXT_meshopt_compression (the site's model pipeline), KHR_draco_mesh_compression, KHR_mesh_quantization and
 * EXT_texture_webp / KHR_texture_basisu images handed over already decoded. Palette textures (one flat colour per cell,
 * as the site's models use) are baked into vertex colours, so a model draws in one call with no texture binds. Each
 * glTF material maps to an engine material: emissive → lamp glow, blended → glass, clearcoat → car paint (tinted per
 * instance), metallic → chrome, otherwise plastic; the gloss rule then applies through the engine's material table.
 */
bool loadGlb(const uint8_t* data, size_t size, const std::vector<DecodedImage>& images, Mesh& out, GlbInfo& info, std::string& error);

/** Image byte ranges inside the .glb's binary chunk (offset, length, mime type), for the page to decode. */
struct GlbImageRef { uint32_t offset, length; std::string mime; };
bool glbImages(const uint8_t* data, size_t size, std::vector<GlbImageRef>& out, std::string& error);

}
