#include "render/Materials.h"

#include "gpu/Device.h"
#include "gpu/Gpu.h"

namespace fp {

namespace {

// Modes: see shaders/common.wgsl.
constexpr uint32_t kStandard = 0, kRoad = 1, kGlass = 2, kEmissive = 3, kFoliage = 4, kTerrain = 5, kSlabs = 6, kPaint = 7, kWater = 8;

// Gloss rule (owner): roads, concrete, ground, brick, stone, wood, roofing, cloth get no specular at all (spec 0);
// glossy finishes (metal, paint, plastic) get about 15 % of a normal highlight; glass is the exception.
GpuMaterial m(int32_t layer, float scale, float rough, float metal, float spec, uint32_t mode, float r = 1, float g = 1, float b = 1, float emissive = 0) {
  return {layer, layer, scale, rough, metal, spec, mode, emissive, {r, g, b, 1}};
}

}

const char* layerName(int32_t layer) {
  static const char* names[kLayerCount] = {"asphalt", "concrete", "grass", "dirt", "rock", "brick", "siding", "shingle", "stucco", "wood", "bark", "leaves"};
  return layer >= 0 && layer < kLayerCount ? names[layer] : "";
}

const std::array<GpuMaterial, MatCount>& materialTable() {
  static const std::array<GpuMaterial, MatCount> table = [] {
    std::array<GpuMaterial, MatCount> t{};
    // Tints are each finish's average linear albedo (the texture sets carry the colour once they arrive).
    t[MatAsphalt] = m(LayerAsphalt, 4.0f, 0.92f, 0, 0, kRoad, 0.075f, 0.075f, 0.08f);
    t[MatJunction] = m(LayerAsphalt, 4.0f, 0.92f, 0, 0, kStandard, 0.075f, 0.075f, 0.08f);
    t[MatConcrete] = m(LayerConcrete, 3.0f, 0.9f, 0, 0, kSlabs, 0.38f, 0.37f, 0.35f);
    t[MatCurb] = m(LayerConcrete, 1.5f, 0.85f, 0, 0, kStandard, 0.42f, 0.41f, 0.39f);
    t[MatPaint] = m(-1, 1.0f, 0.8f, 0, 0, kStandard, 0.75f, 0.75f, 0.72f);
    t[MatGrass] = m(LayerGrass, 3.0f, 0.95f, 0, 0, kStandard, 0.08f, 0.16f, 0.04f);
    t[MatTerrain] = m(LayerGrass, 3.0f, 0.95f, 0, 0, kTerrain, 0.08f, 0.16f, 0.04f);
    t[MatDirt] = m(LayerDirt, 4.0f, 0.95f, 0, 0, kStandard, 0.17f, 0.12f, 0.08f);
    t[MatRock] = m(LayerRock, 7.0f, 0.9f, 0, 0, kStandard, 0.24f, 0.23f, 0.21f);
    t[MatGravel] = m(LayerDirt, 1.6f, 0.95f, 0, 0, kStandard, 0.26f, 0.24f, 0.21f);
    t[MatBrick] = m(LayerBrick, 2.4f, 0.9f, 0, 0, kStandard, 0.6f, 0.56f, 0.53f);
    t[MatSiding] = m(LayerSiding, 2.4f, 0.8f, 0, 0, kStandard, 0.72f, 0.72f, 0.7f);
    t[MatShingle] = m(LayerShingle, 3.0f, 0.92f, 0, 0, kStandard, 0.32f, 0.32f, 0.33f);
    t[MatStucco] = m(LayerStucco, 3.0f, 0.92f, 0, 0, kStandard, 0.68f, 0.66f, 0.62f);
    t[MatTrim] = m(LayerWood, 2.0f, 0.75f, 0, 0, kStandard, 0.78f, 0.78f, 0.76f);
    t[MatWood] = m(LayerWood, 1.6f, 0.8f, 0, 0, kStandard, 0.5f, 0.42f, 0.33f);
    t[MatMetal] = m(-1, 1.0f, 0.45f, 0.9f, 0.15f, kStandard, 0.55f, 0.56f, 0.58f);
    t[MatGlass] = m(-1, 1.0f, 0.04f, 0, 1, kGlass, 0.04f, 0.05f, 0.06f);
    t[MatGlassDark] = m(-1, 1.0f, 0.04f, 0, 1, kGlass, 0.02f, 0.025f, 0.03f);
    t[MatBark] = m(LayerBark, 1.5f, 0.95f, 0, 0, kFoliage, 0.16f, 0.12f, 0.09f);
    t[MatLeaves] = m(LayerLeaves, 1.4f, 0.9f, 0, 0, kFoliage, 0.07f, 0.14f, 0.035f);
    t[MatConifer] = m(LayerLeaves, 1.0f, 0.9f, 0, 0, kFoliage, 0.035f, 0.08f, 0.035f);
    t[MatStone] = m(LayerConcrete, 2.0f, 0.88f, 0, 0, kStandard, 0.5f, 0.48f, 0.44f);
    t[MatRoofFlat] = m(LayerConcrete, 4.0f, 0.95f, 0, 0, kStandard, 0.22f, 0.22f, 0.23f);
    t[MatAwning] = m(LayerStucco, 1.0f, 0.95f, 0, 0, kStandard, 0.7f, 0.7f, 0.7f);
    t[MatLampGlow] = m(-1, 1.0f, 0.5f, 0, 0, kEmissive, 0.8f, 0.8f, 0.8f, 18.0f);
    t[MatSignRed] = m(-1, 1.0f, 0.4f, 0, 0.15f, kStandard, 0.8f, 0.8f, 0.8f);
    t[MatSignWhite] = m(-1, 1.0f, 0.4f, 0, 0.15f, kEmissive, 0.85f, 0.85f, 0.85f, 2.5f);
    t[MatCarPaint] = m(-1, 1.0f, 0.3f, 0.1f, 0.15f, kPaint, 1, 1, 1);
    t[MatChrome] = m(-1, 1.0f, 0.15f, 1.0f, 0.15f, kStandard, 0.9f, 0.9f, 0.9f);
    t[MatRubber] = m(-1, 1.0f, 0.95f, 0, 0, kStandard, 0.03f, 0.03f, 0.03f);
    t[MatPlastic] = m(-1, 1.0f, 0.5f, 0, 0.15f, kStandard, 1, 1, 1);
    // Lake water: deep green-brown body colour; the shader adds ripples, Fresnel reflection and the sky.
    t[MatWater] = m(-1, 1.0f, 0.05f, 0, 1, kWater, 0.012f, 0.022f, 0.02f);
    // Detail maps only where a texture set exists; flat materials use their tint alone.
    for (GpuMaterial& g : t) if (g.albedo < 0) g.detail = -1;
    return t;
  }();
  return table;
}

void TextureArrays::create(const wgpu::Device& device, uint32_t features) {
  format_ = (features & FeatureBC) ? GpuTexFormat::BC7 : (features & FeatureASTC) ? GpuTexFormat::ASTC4x4 : (features & FeatureETC2) ? GpuTexFormat::ETC2 : GpuTexFormat::RGBA8;
  auto formatOf = [&](bool srgb) {
    switch (format_) {
      case GpuTexFormat::BC7: return srgb ? wgpu::TextureFormat::BC7RGBAUnormSrgb : wgpu::TextureFormat::BC7RGBAUnorm;
      case GpuTexFormat::ASTC4x4: return srgb ? wgpu::TextureFormat::ASTC4x4UnormSrgb : wgpu::TextureFormat::ASTC4x4Unorm;
      case GpuTexFormat::ETC2: return srgb ? wgpu::TextureFormat::ETC2RGBA8UnormSrgb : wgpu::TextureFormat::ETC2RGBA8Unorm;
      default: return srgb ? wgpu::TextureFormat::RGBA8UnormSrgb : wgpu::TextureFormat::RGBA8Unorm;
    }
  };
  albedoTex_ = gpu::createTexture(device, "albedo layers", kLayerSize, kLayerSize, kLayerCount, formatOf(true), wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst, kLayerMips);
  detailTex_ = gpu::createTexture(device, "detail layers", kDetailSize, kDetailSize, kLayerCount, formatOf(false), wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst, kDetailMips);
  albedoView_ = gpu::createView(albedoTex_, wgpu::TextureViewDimension::e2DArray, 0, kLayerMips, 0, kLayerCount);
  detailView_ = gpu::createView(detailTex_, wgpu::TextureViewDimension::e2DArray, 0, kDetailMips, 0, kLayerCount);
  readyAlbedo_ = readyDetail_ = 0;
}

bool TextureArrays::upload(const wgpu::Queue& queue, int32_t layer, bool detail, const uint8_t* data, size_t size, std::string& error) {
  if (layer < 0 || layer >= kLayerCount) { error = "Unknown texture layer."; return false; }
  TexImage img;
  if (!transcodeKtx2(data, size, format_, img, error)) return false;
  const uint32_t side = detail ? kDetailSize : kLayerSize, mips = detail ? kDetailMips : kLayerMips;
  if (img.levels.empty() || img.levels[0].width != side || img.levels[0].height != side || img.levels.size() < mips) {
    error = "A texture set has the wrong size.";
    return false;
  }
  const bool block = format_ != GpuTexFormat::RGBA8;
  for (uint32_t mip = 0; mip < mips; ++mip) {
    const TexLevel& lv = img.levels[mip];
    wgpu::TexelCopyTextureInfo dst{};
    dst.texture = detail ? detailTex_ : albedoTex_;
    dst.mipLevel = mip;
    dst.origin = {0, 0, uint32_t(layer)};
    wgpu::TexelCopyBufferLayout layout{};
    layout.bytesPerRow = lv.bytesPerRow;
    layout.rowsPerImage = lv.rows;
    const uint32_t w = std::max(1u, side >> mip), h = std::max(1u, side >> mip);
    wgpu::Extent3D extent{block ? (w + 3) / 4 * 4 : w, block ? (h + 3) / 4 * 4 : h, 1};
    queue.WriteTexture(&dst, lv.data.data(), lv.data.size(), &layout, &extent);
  }
  (detail ? readyDetail_ : readyAlbedo_) |= 1u << uint32_t(layer);
  return true;
}

}
