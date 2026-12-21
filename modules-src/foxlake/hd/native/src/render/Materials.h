#pragma once

#include <array>
#include <cstdint>
#include <string>

#include <webgpu/webgpu_cpp.h>

#include "asset/Ktx2.h"
#include "world/MeshBuilder.h"

namespace fp {

/** Texture layers: one albedo KTX2 (512²) and one detail KTX2 (normal XY, roughness, AO; 256²) per layer, each with a
 * full mip chain. Detail maps are half size: normals are noisy data that supercompress poorly, and they read fine at
 * 1-2 cm per texel. */
enum TexLayer : int32_t {
  LayerAsphalt, LayerConcrete, LayerGrass, LayerDirt, LayerRock, LayerBrick, LayerSiding, LayerShingle, LayerStucco,
  LayerWood, LayerBark, LayerLeaves, kLayerCount
};
constexpr uint32_t kLayerSize = 512;
constexpr uint32_t kLayerMips = 10;
constexpr uint32_t kDetailSize = 256;
constexpr uint32_t kDetailMips = 9;

const char* layerName(int32_t layer);

/** One entry of the GPU material table (WGSL struct Material, 48 bytes). */
struct GpuMaterial {
  int32_t albedo, detail;
  float scale, rough, metal, spec;
  uint32_t mode;
  float emissive;
  float tint[4];
};
static_assert(sizeof(GpuMaterial) == 48);

const std::array<GpuMaterial, MatCount>& materialTable();

/** The two texture arrays, created up front and filled layer by layer as the KTX2 files arrive. */
class TextureArrays {
 public:
  void create(const wgpu::Device& device, uint32_t features);
  /** Transcodes a KTX2 for a layer and uploads every mip. Returns false (and sets error) when it is unusable. */
  bool upload(const wgpu::Queue& queue, int32_t layer, bool detail, const uint8_t* data, size_t size, std::string& error);

  const wgpu::TextureView& albedo() const { return albedoView_; }
  const wgpu::TextureView& detail() const { return detailView_; }
  uint32_t readyAlbedo() const { return readyAlbedo_; }
  uint32_t readyDetail() const { return readyDetail_; }
  GpuTexFormat format() const { return format_; }

 private:
  GpuTexFormat format_ = GpuTexFormat::RGBA8;
  wgpu::Texture albedoTex_, detailTex_;
  wgpu::TextureView albedoView_, detailView_;
  uint32_t readyAlbedo_ = 0, readyDetail_ = 0;
};

}
