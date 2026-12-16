#include "render/SkyIbl.h"

#include "Shaders.inc"
#include "gpu/Gpu.h"

namespace hb {

namespace {

constexpr wgpu::TextureFormat kFormat = wgpu::TextureFormat::RGBA16Float;
constexpr wgpu::TextureUsage kUsage = wgpu::TextureUsage::StorageBinding | wgpu::TextureUsage::TextureBinding;

}

bool SkyIbl::create(const wgpu::Device& device) {
  using Kind = gpu::LayoutEntry::Kind;
  const wgpu::ShaderStage compute = wgpu::ShaderStage::Compute;
  layout_ = gpu::createBindGroupLayout(device, "ibl", {
    {Kind::Uniform, compute},
    {Kind::Texture, compute, wgpu::TextureViewDimension::Cube},
    {Kind::Sampler, compute},
    {Kind::StorageTexture, compute, wgpu::TextureViewDimension::e2DArray, kFormat},
    {Kind::Texture, compute},
    {Kind::Sampler, compute},
  });
  {
    wgpu::SamplerDescriptor panorama{};
    panorama.label = "panorama";
    panorama.addressModeU = wgpu::AddressMode::Repeat;
    panorama.addressModeV = wgpu::AddressMode::ClampToEdge;
    panorama.magFilter = wgpu::FilterMode::Linear;
    panorama.minFilter = wgpu::FilterMode::Linear;
    panorama.mipmapFilter = wgpu::MipmapFilterMode::Linear;
    panoramaSampler_ = device.CreateSampler(&panorama);
    placeholderPanoramaTexture_ = gpu::createTexture(device, "panorama placeholder", 1, 1, 1, wgpu::TextureFormat::RGBA8Unorm,
      wgpu::TextureUsage::TextureBinding);
    placeholderPanorama_ = placeholderPanoramaTexture_.CreateView();
  }
  const wgpu::PipelineLayout pipelineLayout = gpu::createPipelineLayout(device, "ibl", {layout_});
  const wgpu::ShaderModule module = gpu::createShader(device, "ibl", {shaders::k_common, shaders::k_sky_model, shaders::k_ibl});
  environmentPipeline_ = gpu::createComputePipeline(device, "ibl environment", module, "environment", pipelineLayout);
  downsamplePipeline_ = gpu::createComputePipeline(device, "ibl downsample", module, "downsample", pipelineLayout);
  irradiancePipeline_ = gpu::createComputePipeline(device, "ibl irradiance", module, "irradiance", pipelineLayout);
  prefilterPipeline_ = gpu::createComputePipeline(device, "ibl prefilter", module, "prefilter", pipelineLayout);
  sampler_ = gpu::createSampler(device, "ibl", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge);

  environment_ = gpu::createTexture(device, "environment", kEnvironmentSize, kEnvironmentSize, 6, kFormat, kUsage, kEnvironmentMips);
  irradiance_ = gpu::createTexture(device, "irradiance", kIrradianceSize, kIrradianceSize, 6, kFormat, kUsage);
  prefilter_ = gpu::createTexture(device, "prefilter", kPrefilterSize, kPrefilterSize, 6, kFormat, kUsage, kPrefilterMips);
  placeholder_ = gpu::createTexture(device, "ibl placeholder", 1, 1, 6, kFormat, wgpu::TextureUsage::TextureBinding);
  environmentCube_ = gpu::createView(environment_, wgpu::TextureViewDimension::Cube, 0, kEnvironmentMips, 0, 6);
  irradianceCube_ = gpu::createView(irradiance_, wgpu::TextureViewDimension::Cube, 0, 1, 0, 6);
  prefilterCube_ = gpu::createView(prefilter_, wgpu::TextureViewDimension::Cube, 0, kPrefilterMips, 0, 6);
  placeholderCube_ = gpu::createView(placeholder_, wgpu::TextureViewDimension::Cube, 0, 1, 0, 6);

  brdfLut_ = gpu::createTexture(device, "brdf lut", kBrdfLutSize, kBrdfLutSize, 1, kFormat, kUsage);
  brdfLutView_ = gpu::createView(brdfLut_, wgpu::TextureViewDimension::e2D);
  const wgpu::BindGroupLayout lutLayout = gpu::createBindGroupLayout(device, "brdf lut", {
    {Kind::StorageTexture, compute, wgpu::TextureViewDimension::e2D, kFormat},
  });
  const wgpu::ShaderModule lutModule = gpu::createShader(device, "brdf lut", {shaders::k_common, shaders::k_brdf_lut});
  const wgpu::ComputePipeline lutPipeline = gpu::createComputePipeline(device, "brdf lut", lutModule, "integrate",
    gpu::createPipelineLayout(device, "brdf lut", {lutLayout}));
  const wgpu::BindGroup lutGroup = gpu::createBindGroup(device, "brdf lut", lutLayout, {gpu::bindView(brdfLutView_)});
  wgpu::CommandEncoder encoder = device.CreateCommandEncoder();
  wgpu::ComputePassEncoder pass = encoder.BeginComputePass();
  pass.SetPipeline(lutPipeline);
  pass.SetBindGroup(0, lutGroup);
  pass.DispatchWorkgroups(kBrdfLutSize / 8, kBrdfLutSize / 8, 1);
  pass.End();
  wgpu::CommandBuffer commands = encoder.Finish();
  device.GetQueue().Submit(1, &commands);
  return environmentPipeline_ && irradiancePipeline_ && prefilterPipeline_ && lutPipeline;
}

void SkyIbl::dispatch(wgpu::CommandEncoder& encoder, const wgpu::Device& device, const wgpu::ComputePipeline& pipeline,
  const wgpu::TextureView& source, const wgpu::TextureView& target, uint32_t size, const Params& params, const wgpu::TextureView& panorama) {
  if (uniformCursor_ >= uniforms_.size()) {
    uniforms_.push_back(gpu::createBuffer(device, "ibl params", sizeof(Params), wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst));
  }
  const wgpu::Buffer& uniform = uniforms_[uniformCursor_++];
  device.GetQueue().WriteBuffer(uniform, 0, &params, sizeof(params));
  const wgpu::BindGroup group = gpu::createBindGroup(device, "ibl", layout_, {
    gpu::bindBuffer(uniform), gpu::bindView(source), gpu::bindSampler(sampler_), gpu::bindView(target), gpu::bindView(panorama),
    gpu::bindSampler(panoramaSampler_),
  });
  wgpu::ComputePassEncoder pass = encoder.BeginComputePass();
  pass.SetPipeline(pipeline);
  pass.SetBindGroup(0, group);
  const uint32_t groups = (size + 7) / 8;
  pass.DispatchWorkgroups(groups, groups, 6);
  pass.End();
}

void SkyIbl::update(const wgpu::Device& device, const glm::vec3& sunDirection, const SkyParams& sky, const wgpu::TextureView& panoramaView,
  float panoramaLod) {
  uniformCursor_ = 0;
  const glm::vec4 sun(glm::normalize(sunDirection), 0.0f);
  const wgpu::TextureView& panorama = panoramaView ? panoramaView : placeholderPanorama_;
  wgpu::CommandEncoder encoder = device.CreateCommandEncoder();

  dispatch(encoder, device, environmentPipeline_, placeholderCube_,
    gpu::createView(environment_, wgpu::TextureViewDimension::e2DArray, 0, 1, 0, 6), kEnvironmentSize,
    {sun, glm::vec4(static_cast<float>(kEnvironmentSize), panoramaLod, 0.0f, 0.0f), sky}, panorama);

  for (uint32_t mip = 1; mip < kEnvironmentMips; ++mip) {
    const uint32_t size = kEnvironmentSize >> mip;
    dispatch(encoder, device, downsamplePipeline_,
      gpu::createView(environment_, wgpu::TextureViewDimension::Cube, mip - 1, 1, 0, 6),
      gpu::createView(environment_, wgpu::TextureViewDimension::e2DArray, mip, 1, 0, 6), size,
      {sun, glm::vec4(static_cast<float>(size), 0.0f, 0.0f, 0.0f), sky}, panorama);
  }

  dispatch(encoder, device, irradiancePipeline_, environmentCube_,
    gpu::createView(irradiance_, wgpu::TextureViewDimension::e2DArray, 0, 1, 0, 6), kIrradianceSize,
    {sun, glm::vec4(static_cast<float>(kIrradianceSize), 0.0f, 4.0f, static_cast<float>(kEnvironmentSize)), sky}, panorama);

  for (uint32_t mip = 0; mip < kPrefilterMips; ++mip) {
    const uint32_t size = kPrefilterSize >> mip;
    const float roughness = static_cast<float>(mip) / static_cast<float>(kPrefilterMips - 1);
    dispatch(encoder, device, prefilterPipeline_, environmentCube_,
      gpu::createView(prefilter_, wgpu::TextureViewDimension::e2DArray, mip, 1, 0, 6), size,
      {sun, glm::vec4(static_cast<float>(size), roughness, static_cast<float>(kEnvironmentMips - 1), static_cast<float>(kEnvironmentSize)), sky},
      panorama);
  }

  wgpu::CommandBuffer commands = encoder.Finish();
  device.GetQueue().Submit(1, &commands);
}

}
