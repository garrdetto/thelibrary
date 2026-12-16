#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <vector>

#include <webgpu/webgpu_cpp.h>

#include "render/Material.h"

namespace hb {

/**
 * Photographic material textures. The page decodes each image with the browser (createImageBitmap) and hands the bitmap's id
 * to the engine, which copies it into a texture of its own and builds the mip chain on the GPU. A set has two images:
 * albedo (sRGB colour, height in alpha) and detail (normal X/Y, roughness, ambient occlusion); it binds as group 2 of the
 * PBR pipeline once both are in.
 */
class TextureSets {
public:
  static constexpr uint32_t kMaxSets = 256;
  enum Kind : uint32_t { Albedo = 0, Detail = 1 };

  bool create(const wgpu::Device& device);
  void define(uint32_t index, std::string key, const TextureSetInfo& info);
  /** Index of the set with this key, or -1. */
  int find(const char* key) const;
  const TextureSetInfo* info(int index) const;
  bool loaded(int index) const;
  bool upload(const wgpu::Device& device, uint32_t index, uint32_t kind, int bitmap, uint32_t width, uint32_t height);
  const wgpu::BindGroupLayout& layout() const { return layout_; }
  const wgpu::BindGroup& group(int index) const;
  /** Changes whenever a set is defined or finishes loading, so materials can be repacked. */
  uint64_t version() const { return version_; }
  uint32_t count() const { return static_cast<uint32_t>(sets_.size()); }

  /** Copies a decoded bitmap into a new texture of the given format with a full mip chain. Returns null on failure. */
  wgpu::Texture importBitmap(const wgpu::Device& device, int bitmap, uint32_t width, uint32_t height, wgpu::TextureFormat format, const char* label);
  const wgpu::Sampler& repeatSampler() const { return sampler_; }

private:
  struct Set {
    std::string key;
    TextureSetInfo info;
    wgpu::Texture albedo;
    wgpu::Texture detail;
    wgpu::BindGroup group;
  };

  void generateMips(const wgpu::Device& device, const wgpu::Texture& texture, wgpu::TextureFormat format, uint32_t mips);

  std::vector<Set> sets_;
  wgpu::BindGroupLayout layout_;
  wgpu::BindGroupLayout mipLayout_;
  wgpu::RenderPipeline mipSrgb_;
  wgpu::RenderPipeline mipLinear_;
  wgpu::Sampler sampler_;
  wgpu::Sampler mipSampler_;
  wgpu::Texture defaultAlbedo_;
  wgpu::Texture defaultDetail_;
  wgpu::BindGroup defaultGroup_;
  uint64_t version_ = 1;
};

}
