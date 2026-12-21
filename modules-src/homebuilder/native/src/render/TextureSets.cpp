#include "render/TextureSets.h"

#include <algorithm>
#include <bit>
#include <cstring>

#include <emscripten/emscripten.h>

#include "Shaders.inc"
#include "gpu/Gpu.h"

// The page keeps decoded ImageBitmaps in Module.hbBitmaps (id -> bitmap); this copies one into a texture the engine owns.
EM_JS(int, hb_js_copy_bitmap, (int id, WGPUDevice device, WGPUTexture texture), {
  const bitmaps = Module['hbBitmaps'];
  const bitmap = bitmaps && bitmaps.get(id);
  if (!bitmap) return 0;
  try {
    WebGPU.getJsObject(device).queue.copyExternalImageToTexture(
      { source: bitmap }, { texture: WebGPU.getJsObject(texture), premultipliedAlpha: false }, [bitmap.width, bitmap.height]);
  } catch (error) {
    console.warn('[homebuilder] texture copy failed', error);
    return 0;
  }
  return 1;
});

namespace hb {

namespace {

constexpr wgpu::TextureUsage kUsage = wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst | wgpu::TextureUsage::RenderAttachment;

uint32_t mipCount(uint32_t width, uint32_t height) {
  return static_cast<uint32_t>(std::bit_width(std::max(width, height)));
}

wgpu::Texture solid(const wgpu::Device& device, const char* label, wgpu::TextureFormat format, const uint8_t (&rgba)[4]) {
  wgpu::Texture texture = gpu::createTexture(device, label, 1, 1, 1, format, wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst);
  wgpu::TexelCopyTextureInfo destination{};
  destination.texture = texture;
  wgpu::TexelCopyBufferLayout layout{};
  layout.bytesPerRow = 4;
  layout.rowsPerImage = 1;
  const wgpu::Extent3D size{1, 1, 1};
  device.GetQueue().WriteTexture(&destination, rgba, 4, &layout, &size);
  return texture;
}

}

bool TextureSets::create(const wgpu::Device& device) {
  using Kind = gpu::LayoutEntry::Kind;
  const wgpu::ShaderStage fragment = wgpu::ShaderStage::Fragment;
  layout_ = gpu::createBindGroupLayout(device, "material textures", {
    {Kind::Texture, fragment},
    {Kind::Texture, fragment},
    {Kind::Sampler, fragment},
  });

  wgpu::SamplerDescriptor sampler{};
  sampler.label = "material repeat";
  sampler.addressModeU = wgpu::AddressMode::Repeat;
  sampler.addressModeV = wgpu::AddressMode::Repeat;
  sampler.addressModeW = wgpu::AddressMode::Repeat;
  sampler.magFilter = wgpu::FilterMode::Linear;
  sampler.minFilter = wgpu::FilterMode::Linear;
  sampler.mipmapFilter = wgpu::MipmapFilterMode::Linear;
  sampler.maxAnisotropy = 16;
  sampler_ = device.CreateSampler(&sampler);
  mipSampler_ = gpu::createSampler(device, "mip", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge);

  mipLayout_ = gpu::createBindGroupLayout(device, "mip", {{Kind::Texture, fragment}, {Kind::Sampler, fragment}});
  const wgpu::ShaderModule module = gpu::createShader(device, "mip", {shaders::k_mip});
  const wgpu::PipelineLayout pipelineLayout = gpu::createPipelineLayout(device, "mip", {mipLayout_});
  auto pipeline = [&](wgpu::TextureFormat format) {
    wgpu::ColorTargetState color{};
    color.format = format;
    wgpu::FragmentState fragmentState{};
    fragmentState.module = module;
    fragmentState.entryPoint = "fs_mip";
    fragmentState.targetCount = 1;
    fragmentState.targets = &color;
    wgpu::RenderPipelineDescriptor descriptor{};
    descriptor.label = "mip";
    descriptor.layout = pipelineLayout;
    descriptor.vertex.module = module;
    descriptor.vertex.entryPoint = "vs_mip";
    descriptor.fragment = &fragmentState;
    descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    return device.CreateRenderPipeline(&descriptor);
  };
  mipSrgb_ = pipeline(wgpu::TextureFormat::RGBA8UnormSrgb);
  mipLinear_ = pipeline(wgpu::TextureFormat::RGBA8Unorm);

  defaultAlbedo_ = solid(device, "default albedo", wgpu::TextureFormat::RGBA8UnormSrgb, {255, 255, 255, 128});
  defaultDetail_ = solid(device, "default detail", wgpu::TextureFormat::RGBA8Unorm, {128, 128, 128, 255});
  defaultGroup_ = gpu::createBindGroup(device, "default material textures", layout_, {
    gpu::bindView(defaultAlbedo_.CreateView()), gpu::bindView(defaultDetail_.CreateView()), gpu::bindSampler(sampler_),
  });
  for (Set& set : sets_) {
    set.albedo = nullptr;
    set.detail = nullptr;
    set.group = nullptr;
  }
  version_++;
  return mipSrgb_ && mipLinear_;
}

void TextureSets::define(uint32_t index, std::string key, const TextureSetInfo& info) {
  if (index >= kMaxSets) return;
  if (sets_.size() <= index) sets_.resize(index + 1);
  Set& set = sets_[index];
  if (set.key != key) {
    set.albedo = nullptr;
    set.detail = nullptr;
    set.group = nullptr;
  }
  set.key = std::move(key);
  set.info = info;
  version_++;
}

int TextureSets::find(const char* key) const {
  if (!key) return -1;
  for (size_t i = 0; i < sets_.size(); ++i) {
    if (sets_[i].key == key) return static_cast<int>(i);
  }
  return -1;
}

const TextureSetInfo* TextureSets::info(int index) const {
  return index >= 0 && static_cast<size_t>(index) < sets_.size() ? &sets_[index].info : nullptr;
}

bool TextureSets::loaded(int index) const {
  return index >= 0 && static_cast<size_t>(index) < sets_.size() && sets_[index].group;
}

const wgpu::BindGroup& TextureSets::group(int index) const {
  return loaded(index) ? sets_[index].group : defaultGroup_;
}

wgpu::Texture TextureSets::importBitmap(const wgpu::Device& device, int bitmap, uint32_t width, uint32_t height, wgpu::TextureFormat format,
  const char* label) {
  if (width == 0 || height == 0 || width > 16384 || height > 16384) return nullptr;
  const uint32_t mips = mipCount(width, height);
  wgpu::Texture texture = gpu::createTexture(device, label, width, height, 1, format, kUsage, mips);
  if (!hb_js_copy_bitmap(bitmap, device.Get(), texture.Get())) return nullptr;
  generateMips(device, texture, format, mips);
  return texture;
}

void TextureSets::generateMips(const wgpu::Device& device, const wgpu::Texture& texture, wgpu::TextureFormat format, uint32_t mips) {
  const wgpu::RenderPipeline& pipeline = format == wgpu::TextureFormat::RGBA8UnormSrgb ? mipSrgb_ : mipLinear_;
  wgpu::CommandEncoder encoder = device.CreateCommandEncoder();
  for (uint32_t mip = 1; mip < mips; ++mip) {
    const wgpu::BindGroup group = gpu::createBindGroup(device, "mip", mipLayout_, {
      gpu::bindView(gpu::createView(texture, wgpu::TextureViewDimension::e2D, mip - 1, 1)), gpu::bindSampler(mipSampler_),
    });
    wgpu::RenderPassColorAttachment color{};
    color.view = gpu::createView(texture, wgpu::TextureViewDimension::e2D, mip, 1);
    color.loadOp = wgpu::LoadOp::Clear;
    color.storeOp = wgpu::StoreOp::Store;
    wgpu::RenderPassDescriptor descriptor{};
    descriptor.colorAttachmentCount = 1;
    descriptor.colorAttachments = &color;
    wgpu::RenderPassEncoder pass = encoder.BeginRenderPass(&descriptor);
    pass.SetPipeline(pipeline);
    pass.SetBindGroup(0, group);
    pass.Draw(3);
    pass.End();
  }
  wgpu::CommandBuffer commands = encoder.Finish();
  device.GetQueue().Submit(1, &commands);
}

bool TextureSets::upload(const wgpu::Device& device, uint32_t index, uint32_t kind, int bitmap, uint32_t width, uint32_t height) {
  if (index >= sets_.size() || kind > Detail) return false;
  Set& set = sets_[index];
  const bool albedo = kind == Albedo;
  wgpu::Texture texture = importBitmap(device, bitmap, width, height,
    albedo ? wgpu::TextureFormat::RGBA8UnormSrgb : wgpu::TextureFormat::RGBA8Unorm, albedo ? "set albedo" : "set detail");
  if (!texture) return false;
  (albedo ? set.albedo : set.detail) = texture;
  if (set.albedo && set.detail) {
    set.group = gpu::createBindGroup(device, "material textures", layout_, {
      gpu::bindView(set.albedo.CreateView()), gpu::bindView(set.detail.CreateView()), gpu::bindSampler(sampler_),
    });
    version_++;
  }
  return true;
}

}
