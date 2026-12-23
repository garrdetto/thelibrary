#include "gpu/Gpu.h"

#include <vector>

namespace hb::gpu {

wgpu::Buffer createBuffer(const wgpu::Device& device, const char* label, uint64_t size, wgpu::BufferUsage usage, const void* data) {
  wgpu::BufferDescriptor descriptor{};
  descriptor.label = label;
  descriptor.size = alignUp(size < 4 ? 4 : size, 4);
  descriptor.usage = usage | (data ? wgpu::BufferUsage::CopyDst : wgpu::BufferUsage::None);
  wgpu::Buffer buffer = device.CreateBuffer(&descriptor);
  if (data) device.GetQueue().WriteBuffer(buffer, 0, data, alignUp(size, 4));
  return buffer;
}

wgpu::ShaderModule createShader(const wgpu::Device& device, const char* label, std::initializer_list<const char*> sources) {
  std::string code;
  for (const char* source : sources) {
    code += source;
    code += '\n';
  }
  wgpu::ShaderSourceWGSL wgsl{};
  wgsl.code = code.c_str();
  wgpu::ShaderModuleDescriptor descriptor{};
  descriptor.nextInChain = &wgsl;
  descriptor.label = label;
  return device.CreateShaderModule(&descriptor);
}

wgpu::Texture createTexture(const wgpu::Device& device, const char* label, uint32_t width, uint32_t height, uint32_t layers,
  wgpu::TextureFormat format, wgpu::TextureUsage usage, uint32_t mipLevels) {
  wgpu::TextureDescriptor descriptor{};
  descriptor.label = label;
  descriptor.size = {width, height, layers};
  descriptor.format = format;
  descriptor.usage = usage;
  descriptor.mipLevelCount = mipLevels;
  descriptor.dimension = wgpu::TextureDimension::e2D;
  return device.CreateTexture(&descriptor);
}

wgpu::TextureView createView(const wgpu::Texture& texture, wgpu::TextureViewDimension dimension, uint32_t baseMip,
  uint32_t mipCount, uint32_t baseLayer, uint32_t layerCount) {
  wgpu::TextureViewDescriptor descriptor{};
  descriptor.dimension = dimension;
  descriptor.baseMipLevel = baseMip;
  descriptor.mipLevelCount = mipCount;
  descriptor.baseArrayLayer = baseLayer;
  descriptor.arrayLayerCount = layerCount;
  return texture.CreateView(&descriptor);
}

wgpu::Sampler createSampler(const wgpu::Device& device, const char* label, wgpu::FilterMode filter, wgpu::AddressMode address,
  wgpu::CompareFunction compare) {
  wgpu::SamplerDescriptor descriptor{};
  descriptor.label = label;
  descriptor.addressModeU = address;
  descriptor.addressModeV = address;
  descriptor.addressModeW = address;
  descriptor.magFilter = filter;
  descriptor.minFilter = filter;
  descriptor.mipmapFilter = filter == wgpu::FilterMode::Linear ? wgpu::MipmapFilterMode::Linear : wgpu::MipmapFilterMode::Nearest;
  descriptor.compare = compare;
  return device.CreateSampler(&descriptor);
}

wgpu::BindGroupLayout createBindGroupLayout(const wgpu::Device& device, const char* label, std::initializer_list<LayoutEntry> entries) {
  std::vector<wgpu::BindGroupLayoutEntry> layoutEntries;
  uint32_t binding = 0;
  for (const LayoutEntry& entry : entries) {
    wgpu::BindGroupLayoutEntry out{};
    out.binding = binding++;
    out.visibility = entry.visibility;
    switch (entry.kind) {
      case LayoutEntry::Kind::Uniform:
        out.buffer.type = wgpu::BufferBindingType::Uniform;
        out.buffer.minBindingSize = entry.minBindingSize;
        break;
      case LayoutEntry::Kind::UniformDynamic:
        out.buffer.type = wgpu::BufferBindingType::Uniform;
        out.buffer.hasDynamicOffset = true;
        out.buffer.minBindingSize = entry.minBindingSize;
        break;
      case LayoutEntry::Kind::Storage:
        out.buffer.type = wgpu::BufferBindingType::ReadOnlyStorage;
        out.buffer.minBindingSize = entry.minBindingSize;
        break;
      case LayoutEntry::Kind::Texture:
        out.texture.sampleType = wgpu::TextureSampleType::Float;
        out.texture.viewDimension = entry.dimension;
        break;
      case LayoutEntry::Kind::UnfilterableTexture:
        out.texture.sampleType = wgpu::TextureSampleType::UnfilterableFloat;
        out.texture.viewDimension = entry.dimension;
        break;
      case LayoutEntry::Kind::UintTexture:
        out.texture.sampleType = wgpu::TextureSampleType::Uint;
        out.texture.viewDimension = entry.dimension;
        break;
      case LayoutEntry::Kind::DepthTexture:
        out.texture.sampleType = wgpu::TextureSampleType::Depth;
        out.texture.viewDimension = entry.dimension;
        break;
      case LayoutEntry::Kind::Sampler:
        out.sampler.type = wgpu::SamplerBindingType::Filtering;
        break;
      case LayoutEntry::Kind::ComparisonSampler:
        out.sampler.type = wgpu::SamplerBindingType::Comparison;
        break;
      case LayoutEntry::Kind::StorageTexture:
        out.storageTexture.access = wgpu::StorageTextureAccess::WriteOnly;
        out.storageTexture.format = entry.storageFormat;
        out.storageTexture.viewDimension = entry.dimension;
        break;
    }
    layoutEntries.push_back(out);
  }
  wgpu::BindGroupLayoutDescriptor descriptor{};
  descriptor.label = label;
  descriptor.entryCount = layoutEntries.size();
  descriptor.entries = layoutEntries.data();
  return device.CreateBindGroupLayout(&descriptor);
}

BindEntry bindBuffer(const wgpu::Buffer& buffer, uint64_t size) {
  BindEntry entry;
  entry.buffer = buffer;
  entry.size = size;
  return entry;
}

BindEntry bindView(const wgpu::TextureView& view) {
  BindEntry entry;
  entry.view = view;
  return entry;
}

BindEntry bindSampler(const wgpu::Sampler& sampler) {
  BindEntry entry;
  entry.sampler = sampler;
  return entry;
}

wgpu::BindGroup createBindGroup(const wgpu::Device& device, const char* label, const wgpu::BindGroupLayout& layout,
  std::initializer_list<BindEntry> entries) {
  std::vector<wgpu::BindGroupEntry> groupEntries;
  uint32_t binding = 0;
  for (const BindEntry& entry : entries) {
    wgpu::BindGroupEntry out{};
    out.binding = binding++;
    if (entry.buffer) {
      out.buffer = entry.buffer;
      out.size = entry.size ? entry.size : WGPU_WHOLE_SIZE;
    }
    if (entry.view) out.textureView = entry.view;
    if (entry.sampler) out.sampler = entry.sampler;
    groupEntries.push_back(out);
  }
  wgpu::BindGroupDescriptor descriptor{};
  descriptor.label = label;
  descriptor.layout = layout;
  descriptor.entryCount = groupEntries.size();
  descriptor.entries = groupEntries.data();
  return device.CreateBindGroup(&descriptor);
}

wgpu::PipelineLayout createPipelineLayout(const wgpu::Device& device, const char* label,
  std::initializer_list<wgpu::BindGroupLayout> layouts) {
  std::vector<wgpu::BindGroupLayout> list(layouts);
  wgpu::PipelineLayoutDescriptor descriptor{};
  descriptor.label = label;
  descriptor.bindGroupLayoutCount = list.size();
  descriptor.bindGroupLayouts = list.data();
  return device.CreatePipelineLayout(&descriptor);
}

wgpu::ComputePipeline createComputePipeline(const wgpu::Device& device, const char* label, const wgpu::ShaderModule& module,
  const char* entryPoint, const wgpu::PipelineLayout& layout) {
  wgpu::ComputePipelineDescriptor descriptor{};
  descriptor.label = label;
  descriptor.layout = layout;
  descriptor.compute.module = module;
  descriptor.compute.entryPoint = entryPoint;
  return device.CreateComputePipeline(&descriptor);
}

}
