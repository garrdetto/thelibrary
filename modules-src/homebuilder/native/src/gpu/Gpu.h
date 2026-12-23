#pragma once

#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <string>

#include <webgpu/webgpu_cpp.h>

namespace hb::gpu {

wgpu::Buffer createBuffer(const wgpu::Device& device, const char* label, uint64_t size, wgpu::BufferUsage usage, const void* data = nullptr);

wgpu::ShaderModule createShader(const wgpu::Device& device, const char* label, std::initializer_list<const char*> sources);

wgpu::Texture createTexture(const wgpu::Device& device, const char* label, uint32_t width, uint32_t height, uint32_t layers,
  wgpu::TextureFormat format, wgpu::TextureUsage usage, uint32_t mipLevels = 1);

wgpu::TextureView createView(const wgpu::Texture& texture, wgpu::TextureViewDimension dimension, uint32_t baseMip = 0,
  uint32_t mipCount = 1, uint32_t baseLayer = 0, uint32_t layerCount = 1);

wgpu::Sampler createSampler(const wgpu::Device& device, const char* label, wgpu::FilterMode filter, wgpu::AddressMode address,
  wgpu::CompareFunction compare = wgpu::CompareFunction::Undefined);

struct LayoutEntry {
  enum class Kind { Uniform, UniformDynamic, Storage, Texture, DepthTexture, UnfilterableTexture, UintTexture, Sampler, ComparisonSampler, StorageTexture };
  Kind kind;
  wgpu::ShaderStage visibility;
  wgpu::TextureViewDimension dimension = wgpu::TextureViewDimension::e2D;
  wgpu::TextureFormat storageFormat = wgpu::TextureFormat::Undefined;
  uint64_t minBindingSize = 0;
};

wgpu::BindGroupLayout createBindGroupLayout(const wgpu::Device& device, const char* label, std::initializer_list<LayoutEntry> entries);

struct BindEntry {
  wgpu::Buffer buffer;
  uint64_t size = 0;
  wgpu::TextureView view;
  wgpu::Sampler sampler;
};

BindEntry bindBuffer(const wgpu::Buffer& buffer, uint64_t size = 0);
BindEntry bindView(const wgpu::TextureView& view);
BindEntry bindSampler(const wgpu::Sampler& sampler);

wgpu::BindGroup createBindGroup(const wgpu::Device& device, const char* label, const wgpu::BindGroupLayout& layout,
  std::initializer_list<BindEntry> entries);

wgpu::PipelineLayout createPipelineLayout(const wgpu::Device& device, const char* label,
  std::initializer_list<wgpu::BindGroupLayout> layouts);

wgpu::ComputePipeline createComputePipeline(const wgpu::Device& device, const char* label, const wgpu::ShaderModule& module,
  const char* entryPoint, const wgpu::PipelineLayout& layout);

constexpr uint64_t alignUp(uint64_t value, uint64_t alignment) { return (value + alignment - 1) / alignment * alignment; }

}
