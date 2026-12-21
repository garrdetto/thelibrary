#pragma once

#include <vector>

#include <glm/glm.hpp>
#include <webgpu/webgpu_cpp.h>

namespace hb {

/** The sky as the shaders see it (common.wgsl SkyParams): x 1 for a panorama, y its turn in radians, z sin of its lowest
 * elevation, w haze density per metre; the log range of each colour channel; the radiance below the panorama (rgb) and the
 * share of the panorama's height that the image covers (w). */
struct SkyParams {
  glm::vec4 control{0.0f, 0.0f, -0.17f, 0.00025f};
  glm::vec4 logLo{0.0f};
  glm::vec4 logHi{1.0f};
  glm::vec4 ground{0.05f, 0.06f, 0.04f, 1.0f};
};

class SkyIbl {
public:
  static constexpr uint32_t kEnvironmentSize = 256;
  static constexpr uint32_t kEnvironmentMips = 9;
  static constexpr uint32_t kIrradianceSize = 32;
  static constexpr uint32_t kPrefilterSize = 128;
  static constexpr uint32_t kPrefilterMips = 6;
  static constexpr uint32_t kBrdfLutSize = 128;

  bool create(const wgpu::Device& device);
  /** Regenerates the environment from the analytic sky, or from the panorama when sky.control.x is set. */
  void update(const wgpu::Device& device, const glm::vec3& sunDirection, const SkyParams& sky, const wgpu::TextureView& panorama, float panoramaLod);
  const wgpu::TextureView& placeholderPanorama() const { return placeholderPanorama_; }
  const wgpu::Sampler& panoramaSampler() const { return panoramaSampler_; }

  const wgpu::TextureView& irradianceView() const { return irradianceCube_; }
  const wgpu::TextureView& prefilterView() const { return prefilterCube_; }
  const wgpu::TextureView& brdfLutView() const { return brdfLutView_; }
  float prefilterMaxMip() const { return static_cast<float>(kPrefilterMips - 1); }

private:
  struct Params {
    glm::vec4 sunDir;
    glm::vec4 size;
    SkyParams sky;
  };

  void dispatch(wgpu::CommandEncoder& encoder, const wgpu::Device& device, const wgpu::ComputePipeline& pipeline,
    const wgpu::TextureView& source, const wgpu::TextureView& target, uint32_t size, const Params& params, const wgpu::TextureView& panorama);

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
  wgpu::Texture placeholderPanoramaTexture_;
  wgpu::TextureView placeholderPanorama_;
  wgpu::Sampler panoramaSampler_;
  std::vector<wgpu::Buffer> uniforms_;
  size_t uniformCursor_ = 0;
};

}
