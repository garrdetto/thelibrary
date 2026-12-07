#pragma once

#include <vector>

#include <glm/glm.hpp>
#include <webgpu/webgpu_cpp.h>

namespace hb {

class SkyIbl {
public:
  static constexpr uint32_t kEnvironmentSize = 256;
  static constexpr uint32_t kEnvironmentMips = 9;
  static constexpr uint32_t kIrradianceSize = 32;
  static constexpr uint32_t kPrefilterSize = 128;
  static constexpr uint32_t kPrefilterMips = 6;
  static constexpr uint32_t kBrdfLutSize = 128;

  bool create(const wgpu::Device& device);
  void update(const wgpu::Device& device, const glm::vec3& sunDirection);

  const wgpu::TextureView& irradianceView() const { return irradianceCube_; }
  const wgpu::TextureView& prefilterView() const { return prefilterCube_; }
  const wgpu::TextureView& brdfLutView() const { return brdfLutView_; }
  float prefilterMaxMip() const { return static_cast<float>(kPrefilterMips - 1); }

private:
  struct Params {
    glm::vec4 sunDir;
    glm::vec4 size;
  };

  void dispatch(wgpu::CommandEncoder& encoder, const wgpu::Device& device, const wgpu::ComputePipeline& pipeline,
    const wgpu::TextureView& source, const wgpu::TextureView& target, uint32_t size, const Params& params);

  wgpu::BindGroupLayout layout_;
  wgpu::ComputePipeline environmentPipeline_;
  wgpu::ComputePipeline downsamplePipeline_;
  wgpu::ComputePipeline irradiancePipeline_;
  wgpu::ComputePipeline prefilterPipeline_;
  wgpu::Sampler sampler_;
  wgpu::Texture environment_;
  wgpu::Texture irradiance_;
  wgpu::Texture prefilter_;
  wgpu::Texture brdfLut_;
  wgpu::TextureView environmentCube_;
  wgpu::TextureView irradianceCube_;
  wgpu::TextureView prefilterCube_;
  wgpu::TextureView brdfLutView_;
  wgpu::Texture placeholder_;
  wgpu::TextureView placeholderCube_;
  std::vector<wgpu::Buffer> uniforms_;
  size_t uniformCursor_ = 0;
};

}
