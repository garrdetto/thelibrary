#include "render/Renderer.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include <glm/gtc/matrix_transform.hpp>

#include "Shaders.inc"
#include "doc/Catalog.h"
#include "gpu/Device.h"
#include "gpu/Gpu.h"
#include "render/Material.h"
#include "scene/Scene.h"

namespace hb {

namespace {

constexpr wgpu::TextureFormat kHdrFormat = wgpu::TextureFormat::RGBA16Float;
constexpr wgpu::TextureFormat kNormalFormat = wgpu::TextureFormat::RGBA16Float;
constexpr wgpu::TextureFormat kAoFormat = wgpu::TextureFormat::R8Unorm;
constexpr wgpu::TextureFormat kMaskFormat = wgpu::TextureFormat::R8Unorm;
constexpr wgpu::TextureFormat kDepthFormat = wgpu::TextureFormat::Depth32Float;
constexpr wgpu::TextureFormat kShadowFormat = wgpu::TextureFormat::Depth32Float;
constexpr uint64_t kCascadeStride = 256;
constexpr uint32_t kMaskSlot = Renderer::kMaxCascades;
constexpr uint32_t kMaskSize = 1024;
constexpr float kCasterMargin = 40.0f;
constexpr float kGrassTile = 2.0f;
constexpr uint32_t kGrassVertices = 9;
constexpr float kAnalyticAmbient = 1.35f;
constexpr float kExposure = 0.95f;
/** The mean light a room is brought up to when eyes adapt to it. */
constexpr float kRoomLight = 1.1f;

wgpu::VertexAttribute attribute(wgpu::VertexFormat format, uint64_t offset, uint32_t location) {
  wgpu::VertexAttribute out{};
  out.format = format;
  out.offset = offset;
  out.shaderLocation = location;
  return out;
}

wgpu::RenderPipeline fullscreenPipeline(const wgpu::Device& device, const char* label, const wgpu::ShaderModule& module,
  const char* fragment, const wgpu::PipelineLayout& layout, wgpu::TextureFormat format, bool withDepth) {
  wgpu::ColorTargetState color{};
  color.format = format;
  wgpu::FragmentState fragmentState{};
  fragmentState.module = module;
  fragmentState.entryPoint = fragment;
  fragmentState.targetCount = 1;
  fragmentState.targets = &color;
  wgpu::DepthStencilState depth{};
  depth.format = kDepthFormat;
  depth.depthWriteEnabled = wgpu::OptionalBool::False;
  depth.depthCompare = wgpu::CompareFunction::LessEqual;
  wgpu::RenderPipelineDescriptor descriptor{};
  descriptor.label = label;
  descriptor.layout = layout;
  descriptor.vertex.module = module;
  descriptor.vertex.entryPoint = "vs_fullscreen";
  descriptor.fragment = &fragmentState;
  descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
  if (withDepth) descriptor.depthStencil = &depth;
  return device.CreateRenderPipeline(&descriptor);
}

float halton(uint32_t index, uint32_t base) {
  float result = 0.0f;
  float fraction = 1.0f;
  while (index > 0) {
    fraction /= static_cast<float>(base);
    result += fraction * static_cast<float>(index % base);
    index /= base;
  }
  return result;
}

glm::vec2 jitterFor(uint32_t frame, uint32_t width, uint32_t height) {
  const uint32_t index = frame % 16 + 1;
  const glm::vec2 pixels(halton(index, 2) - 0.5f, halton(index, 3) - 0.5f);
  return glm::vec2(2.0f * pixels.x / static_cast<float>(std::max(width, 1u)), 2.0f * pixels.y / static_cast<float>(std::max(height, 1u)));
}

wgpu::RenderPassEncoder colorPass(wgpu::CommandEncoder& encoder, const wgpu::TextureView& view, const wgpu::Color& clear = {0.0, 0.0, 0.0, 1.0}) {
  wgpu::RenderPassColorAttachment color{};
  color.view = view;
  color.loadOp = wgpu::LoadOp::Clear;
  color.storeOp = wgpu::StoreOp::Store;
  color.clearValue = clear;
  wgpu::RenderPassDescriptor descriptor{};
  descriptor.colorAttachmentCount = 1;
  descriptor.colorAttachments = &color;
  return encoder.BeginRenderPass(&descriptor);
}

}

bool Renderer::create(const Device& device, const Scene& scene) {
  const wgpu::Device& gpu = device.device();
  surfaceFormat_ = device.format();
  meshes_.resize(static_cast<size_t>(BuiltinMesh::Count));
  groundVersion_ = 0;
  digVersion_ = 0;
  heightMap_ = nullptr;
  digMap_ = nullptr;
  meshes_[static_cast<size_t>(BuiltinMesh::Sphere)] = uploadMesh(gpu, makeSphere(1.0f, 96, 48), "sphere");
  meshes_[static_cast<size_t>(BuiltinMesh::Ground)] = uploadMesh(gpu, makePlane(80.0f, 80.0f, 2.0f), "ground");
  meshes_[static_cast<size_t>(BuiltinMesh::Box)] = uploadMesh(gpu, makeBox(glm::vec3(1.0f), 1.0f), "box");
  modelMeshes_.assign(doc::modelPartCount(), GpuMesh{});
  modelLoaded_.assign(doc::modelCount(), 0);

  if (!ibl_.create(gpu)) return false;
  indoor_.create(gpu);
  if (!textures_.create(gpu)) return false;
  linearClamp_ = gpu::createSampler(gpu, "linear clamp", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge);
  shadowSampler_ = gpu::createSampler(gpu, "shadow", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge, wgpu::CompareFunction::LessEqual);
  frameBuffer_ = gpu::createBuffer(gpu, "frame", sizeof(FrameUniforms), wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  cascadeBuffer_ = gpu::createBuffer(gpu, "cascades", kCascadeStride * (kMaxCascades + 1), wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  grassTileBuffer_ = gpu::createBuffer(gpu, "grass tiles", kMaxGrassTiles * sizeof(glm::vec4), wgpu::BufferUsage::Storage | wgpu::BufferUsage::CopyDst);
  grassMask_ = gpu::createTexture(gpu, "grass mask", kMaskSize, kMaskSize, 1, kMaskFormat,
    wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding);
  grassMaskView_ = grassMask_.CreateView();
  panorama_ = nullptr;
  panoramaView_ = nullptr;
  skyActive_ = false;

  createPipelines(device);
  createShadowMap(gpu);
  packMaterials(gpu, scene);
  return pbrPipeline_ && ghostPipeline_ && ghostModelPipeline_ && prepassPipeline_ && prepassModelPipeline_ && pbrModelPipeline_ && shadowModelPipeline_ && skyPipeline_ &&
    waterTransmitPipeline_ && waterSurfacePipeline_ && glassPipeline_ &&
    shadowPipeline_ && maskPipeline_ && gtaoPipeline_ && taaPipeline_ &&
    tonemapPipeline_ && grassPipeline_;
}

void Renderer::createPipelines(const Device& device) {
  using Kind = gpu::LayoutEntry::Kind;
  const wgpu::Device& gpu = device.device();
  const wgpu::ShaderStage vf = wgpu::ShaderStage::Vertex | wgpu::ShaderStage::Fragment;
  const wgpu::ShaderStage fragment = wgpu::ShaderStage::Fragment;
  const wgpu::ShaderStage vertex = wgpu::ShaderStage::Vertex;
  constexpr auto e2D = wgpu::TextureViewDimension::e2D;
  constexpr auto none = wgpu::TextureFormat::Undefined;

  sceneLayout_ = gpu::createBindGroupLayout(gpu, "scene", {
    {Kind::Uniform, vf, e2D, none, sizeof(FrameUniforms)},
    {Kind::Storage, vertex},
    {Kind::Storage, fragment},
    {Kind::UnfilterableTexture, vf},
    {Kind::UnfilterableTexture, vf},
  });
  lightingLayout_ = gpu::createBindGroupLayout(gpu, "lighting", {
    {Kind::DepthTexture, fragment, wgpu::TextureViewDimension::e2DArray},
    {Kind::ComparisonSampler, fragment},
    {Kind::Texture, fragment, wgpu::TextureViewDimension::Cube},
    {Kind::Texture, fragment, wgpu::TextureViewDimension::Cube},
    {Kind::Texture, fragment, e2D},
    {Kind::Sampler, fragment},
    {Kind::Texture, fragment, e2D},
    {Kind::Sampler, fragment},
    {Kind::Texture, fragment, e2D},
    {Kind::UintTexture, fragment, wgpu::TextureViewDimension::e2DArray},
    {Kind::UnfilterableTexture, fragment, wgpu::TextureViewDimension::e3D},
    {Kind::UnfilterableTexture, fragment, wgpu::TextureViewDimension::e3D},
    {Kind::UnfilterableTexture, fragment, wgpu::TextureViewDimension::e3D},
    {Kind::UintTexture, fragment, wgpu::TextureViewDimension::e3D},
  });
  shadowLayout_ = gpu::createBindGroupLayout(gpu, "shadow", {
    {Kind::UniformDynamic, vertex, e2D, none, 64},
    {Kind::Storage, vertex},
  });
  skyLayout_ = gpu::createBindGroupLayout(gpu, "sky", {
    {Kind::Uniform, vf, e2D, none, sizeof(FrameUniforms)},
    {Kind::Texture, fragment},
    {Kind::Sampler, fragment},
  });
  gtaoLayout_ = gpu::createBindGroupLayout(gpu, "gtao", {
    {Kind::Uniform, vf, e2D, none, sizeof(FrameUniforms)},
    {Kind::DepthTexture, fragment},
    {Kind::Texture, fragment},
  });
  taaLayout_ = gpu::createBindGroupLayout(gpu, "taa", {
    {Kind::Uniform, vf, e2D, none, sizeof(FrameUniforms)},
    {Kind::Texture, fragment},
    {Kind::Texture, fragment},
    {Kind::DepthTexture, fragment},
    {Kind::Sampler, fragment},
    {Kind::Uniform, fragment, e2D, none, 16},
  });
  tonemapLayout_ = gpu::createBindGroupLayout(gpu, "tonemap", {
    {Kind::Uniform, vf, e2D, none, sizeof(FrameUniforms)},
    {Kind::Texture, fragment},
  });
  grassLayout_ = gpu::createBindGroupLayout(gpu, "grass", {
    {Kind::Storage, vertex},
    {Kind::Texture, vertex},
    {Kind::Sampler, vertex},
  });

  const wgpu::VertexAttribute attributes[] = {
    attribute(wgpu::VertexFormat::Float32x3, 0, 0),
    attribute(wgpu::VertexFormat::Float32x3, 12, 1),
    attribute(wgpu::VertexFormat::Float32x2, 24, 2),
  };
  wgpu::VertexBufferLayout vertexLayout{};
  vertexLayout.arrayStride = sizeof(Vertex);
  vertexLayout.stepMode = wgpu::VertexStepMode::Vertex;
  vertexLayout.attributeCount = 3;
  vertexLayout.attributes = attributes;

  const wgpu::ShaderModule pbr = gpu::createShader(gpu, "pbr", {shaders::k_common, shaders::k_sky_model, shaders::k_lighting, shaders::k_pbr});
  auto meshPipeline = [&](const char* label, const char* entry, wgpu::TextureFormat format, const wgpu::PipelineLayout& layout, bool writeDepth,
                        wgpu::CompareFunction compare, wgpu::CullMode cull = wgpu::CullMode::Back, bool blend = false) {
    wgpu::ColorTargetState color{};
    color.format = format;
    wgpu::BlendState blendState{};
    blendState.color = {wgpu::BlendOperation::Add, wgpu::BlendFactor::SrcAlpha, wgpu::BlendFactor::OneMinusSrcAlpha};
    blendState.alpha = {wgpu::BlendOperation::Add, wgpu::BlendFactor::Zero, wgpu::BlendFactor::One};
    if (blend) color.blend = &blendState;
    wgpu::FragmentState fragmentState{};
    fragmentState.module = pbr;
    fragmentState.entryPoint = entry;
    fragmentState.targetCount = 1;
    fragmentState.targets = &color;
    wgpu::DepthStencilState depth{};
    depth.format = kDepthFormat;
    depth.depthWriteEnabled = writeDepth ? wgpu::OptionalBool::True : wgpu::OptionalBool::False;
    depth.depthCompare = compare;
    wgpu::RenderPipelineDescriptor descriptor{};
    descriptor.label = label;
    descriptor.layout = layout;
    descriptor.vertex.module = pbr;
    descriptor.vertex.entryPoint = "vs_main";
    descriptor.vertex.bufferCount = 1;
    descriptor.vertex.buffers = &vertexLayout;
    descriptor.fragment = &fragmentState;
    descriptor.depthStencil = &depth;
    descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    descriptor.primitive.cullMode = cull;
    descriptor.primitive.frontFace = wgpu::FrontFace::CCW;
    return gpu.CreateRenderPipeline(&descriptor);
  };
  prepassPipeline_ = meshPipeline("prepass", "fs_prepass", kNormalFormat, gpu::createPipelineLayout(gpu, "prepass", {sceneLayout_}), true,
    wgpu::CompareFunction::Less);
  pbrPipeline_ = meshPipeline("pbr", "fs_main", kHdrFormat,
    gpu::createPipelineLayout(gpu, "pbr", {sceneLayout_, lightingLayout_, textures_.layout()}), false, wgpu::CompareFunction::LessEqual);
  // Model parts are thin and two-sided (leaves, picture frames, upholstery shells), so they draw without culling.
  emptyLayout_ = gpu::createBindGroupLayout(gpu, "empty", {});
  emptyGroup_ = gpu::createBindGroup(gpu, "empty", emptyLayout_, {});
  prepassModelPipeline_ = meshPipeline("prepass model", "fs_prepass_model", kNormalFormat,
    gpu::createPipelineLayout(gpu, "prepass model", {sceneLayout_, emptyLayout_, textures_.layout()}), true, wgpu::CompareFunction::Less,
    wgpu::CullMode::None);
  pbrModelPipeline_ = meshPipeline("pbr model", "fs_model", kHdrFormat,
    gpu::createPipelineLayout(gpu, "pbr model", {sceneLayout_, lightingLayout_, textures_.layout()}), false, wgpu::CompareFunction::LessEqual,
    wgpu::CullMode::None);
  // Placement previews: drawn last, half see-through over the finished frame, writing no depth.
  ghostPipeline_ = meshPipeline("pbr ghost", "fs_main", kHdrFormat,
    gpu::createPipelineLayout(gpu, "pbr ghost", {sceneLayout_, lightingLayout_, textures_.layout()}), false, wgpu::CompareFunction::Less,
    wgpu::CullMode::Back, true);
  ghostModelPipeline_ = meshPipeline("pbr ghost model", "fs_model", kHdrFormat,
    gpu::createPipelineLayout(gpu, "pbr ghost model", {sceneLayout_, lightingLayout_, textures_.layout()}), false, wgpu::CompareFunction::Less,
    wgpu::CullMode::None, true);

  {
    const wgpu::PipelineLayout layout = gpu::createPipelineLayout(gpu, "water", {sceneLayout_, lightingLayout_, textures_.layout()});
    auto waterPipeline = [&](const char* label, const char* entry, wgpu::BlendFactor src, wgpu::BlendFactor dst, wgpu::CullMode cull = wgpu::CullMode::None) {
      wgpu::BlendState blend{};
      blend.color = {wgpu::BlendOperation::Add, src, dst};
      blend.alpha = {wgpu::BlendOperation::Add, wgpu::BlendFactor::Zero, wgpu::BlendFactor::One};
      wgpu::ColorTargetState color{};
      color.format = kHdrFormat;
      color.blend = &blend;
      wgpu::FragmentState fragmentState{};
      fragmentState.module = pbr;
      fragmentState.entryPoint = entry;
      fragmentState.targetCount = 1;
      fragmentState.targets = &color;
      wgpu::DepthStencilState depth{};
      depth.format = kDepthFormat;
      depth.depthWriteEnabled = wgpu::OptionalBool::False;
      depth.depthCompare = wgpu::CompareFunction::LessEqual;
      wgpu::RenderPipelineDescriptor descriptor{};
      descriptor.label = label;
      descriptor.layout = layout;
      descriptor.vertex.module = pbr;
      descriptor.vertex.entryPoint = "vs_main";
      descriptor.vertex.bufferCount = 1;
      descriptor.vertex.buffers = &vertexLayout;
      descriptor.fragment = &fragmentState;
      descriptor.depthStencil = &depth;
      descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
      descriptor.primitive.cullMode = cull;
      descriptor.primitive.frontFace = wgpu::FrontFace::CCW;
      return gpu.CreateRenderPipeline(&descriptor);
    };
    waterTransmitPipeline_ = waterPipeline("water transmit", "fs_water_transmit", wgpu::BlendFactor::Zero, wgpu::BlendFactor::Src);
    waterSurfacePipeline_ = waterPipeline("water surface", "fs_water_surface", wgpu::BlendFactor::One, wgpu::BlendFactor::One);
    glassPipeline_ = waterPipeline("glass", "fs_glass", wgpu::BlendFactor::One, wgpu::BlendFactor::OneMinusSrcAlpha, wgpu::CullMode::Back);
  }

  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "grass",
      {shaders::k_common, shaders::k_sky_model, shaders::k_lighting, shaders::k_grass});
    wgpu::ColorTargetState color{};
    color.format = kHdrFormat;
    wgpu::FragmentState fragmentState{};
    fragmentState.module = module;
    fragmentState.entryPoint = "fs_grass";
    fragmentState.targetCount = 1;
    fragmentState.targets = &color;
    wgpu::DepthStencilState depth{};
    depth.format = kDepthFormat;
    depth.depthWriteEnabled = wgpu::OptionalBool::True;
    depth.depthCompare = wgpu::CompareFunction::Less;
    wgpu::RenderPipelineDescriptor descriptor{};
    descriptor.label = "grass";
    descriptor.layout = gpu::createPipelineLayout(gpu, "grass", {sceneLayout_, lightingLayout_, textures_.layout(), grassLayout_});
    descriptor.vertex.module = module;
    descriptor.vertex.entryPoint = "vs_grass";
    descriptor.fragment = &fragmentState;
    descriptor.depthStencil = &depth;
    descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleStrip;
    descriptor.primitive.cullMode = wgpu::CullMode::None;
    grassPipeline_ = gpu.CreateRenderPipeline(&descriptor);
  }

  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "shadow", {shaders::k_shadow});
    wgpu::VertexBufferLayout positionLayout{};
    positionLayout.arrayStride = sizeof(Vertex);
    positionLayout.stepMode = wgpu::VertexStepMode::Vertex;
    positionLayout.attributeCount = 1;
    positionLayout.attributes = attributes;
    const wgpu::PipelineLayout layout = gpu::createPipelineLayout(gpu, "shadow", {shadowLayout_});
    wgpu::DepthStencilState depth{};
    depth.format = kShadowFormat;
    depth.depthWriteEnabled = wgpu::OptionalBool::True;
    depth.depthCompare = wgpu::CompareFunction::Less;
    depth.depthBias = 2;
    depth.depthBiasSlopeScale = 2.0f;
    wgpu::RenderPipelineDescriptor descriptor{};
    descriptor.label = "shadow";
    descriptor.layout = layout;
    descriptor.vertex.module = module;
    descriptor.vertex.entryPoint = "vs_shadow";
    descriptor.vertex.bufferCount = 1;
    descriptor.vertex.buffers = &positionLayout;
    descriptor.depthStencil = &depth;
    descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    descriptor.primitive.cullMode = wgpu::CullMode::None;
    shadowPipeline_ = gpu.CreateRenderPipeline(&descriptor);

    const wgpu::VertexAttribute modelAttributes[] = {attributes[0], attributes[2]};
    wgpu::VertexBufferLayout modelLayout = positionLayout;
    modelLayout.attributeCount = 2;
    modelLayout.attributes = modelAttributes;
    wgpu::FragmentState cutout{};
    cutout.module = module;
    cutout.entryPoint = "fs_shadow_model";
    cutout.targetCount = 0;
    wgpu::RenderPipelineDescriptor model = descriptor;
    model.label = "shadow model";
    model.layout = gpu::createPipelineLayout(gpu, "shadow model", {shadowLayout_, textures_.layout()});
    model.vertex.entryPoint = "vs_shadow_model";
    model.vertex.buffers = &modelLayout;
    model.fragment = &cutout;
    shadowModelPipeline_ = gpu.CreateRenderPipeline(&model);

    wgpu::ColorTargetState color{};
    color.format = kMaskFormat;
    wgpu::FragmentState fragmentState{};
    fragmentState.module = module;
    fragmentState.entryPoint = "fs_mask";
    fragmentState.targetCount = 1;
    fragmentState.targets = &color;
    wgpu::RenderPipelineDescriptor mask{};
    mask.label = "grass mask";
    mask.layout = layout;
    mask.vertex.module = module;
    mask.vertex.entryPoint = "vs_shadow";
    mask.vertex.bufferCount = 1;
    mask.vertex.buffers = &positionLayout;
    mask.fragment = &fragmentState;
    mask.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    mask.primitive.cullMode = wgpu::CullMode::None;
    maskPipeline_ = gpu.CreateRenderPipeline(&mask);
  }

  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "sky", {shaders::k_common, shaders::k_sky_model, shaders::k_fullscreen, shaders::k_sky});
    skyPipeline_ = fullscreenPipeline(gpu, "sky", module, "fs_sky", gpu::createPipelineLayout(gpu, "sky", {skyLayout_}), kHdrFormat, true);
  }
  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "gtao", {shaders::k_common, shaders::k_fullscreen, shaders::k_gtao});
    gtaoPipeline_ = fullscreenPipeline(gpu, "gtao", module, "fs_gtao", gpu::createPipelineLayout(gpu, "gtao", {gtaoLayout_}), kAoFormat, false);
  }
  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "taa", {shaders::k_common, shaders::k_fullscreen, shaders::k_taa});
    taaPipeline_ = fullscreenPipeline(gpu, "taa", module, "fs_taa", gpu::createPipelineLayout(gpu, "taa", {taaLayout_}), kHdrFormat, false);
  }
  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "tonemap", {shaders::k_common, shaders::k_fullscreen, shaders::k_tonemap});
    tonemapPipeline_ = fullscreenPipeline(gpu, "tonemap", module, "fs_tonemap", gpu::createPipelineLayout(gpu, "tonemap", {tonemapLayout_}),
      surfaceFormat_, false);
  }
}

void Renderer::createShadowMap(const wgpu::Device& device) {
  shadowMap_ = gpu::createTexture(device, "shadow map", shadowSize_, shadowSize_, kMaxCascades, kShadowFormat,
    wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding);
  shadowArrayView_ = gpu::createView(shadowMap_, wgpu::TextureViewDimension::e2DArray, 0, 1, 0, kMaxCascades);
  for (uint32_t i = 0; i < kMaxCascades; ++i) {
    shadowLayerViews_[i] = gpu::createView(shadowMap_, wgpu::TextureViewDimension::e2D, 0, 1, i, 1);
  }
  groupsDirty_ = true;
}

void Renderer::setQuality(const Device& device, Quality quality) {
  quality_ = quality;
  const uint32_t size = quality == Quality::Low ? 2048 : 4096;
  cascadeCount_ = quality == Quality::Low ? 3 : 4;
  shadowDistance_ = quality == Quality::Low ? 50.0f : quality == Quality::High ? 90.0f : 140.0f;
  parallaxSteps_ = quality == Quality::Low ? 0.0f : quality == Quality::High ? 16.0f : 32.0f;
  aoSlices_ = quality == Quality::Low ? 2.0f : quality == Quality::High ? 3.0f : 4.0f;
  grassBlades_ = quality == Quality::Low ? 1600 : quality == Quality::High ? 3000 : 4500;
  grassRadius_ = quality == Quality::Low ? 14.0f : quality == Quality::High ? 20.0f : 26.0f;
  if (size != shadowSize_) {
    shadowSize_ = size;
    createShadowMap(device.device());
  }
}

void Renderer::ensureTargets(const wgpu::Device& gpu, Targets& targets, uint32_t width, uint32_t height) {
  if (width == targets.width && height == targets.height && targets.hdr) return;
  targets.width = width;
  targets.height = height;
  const wgpu::TextureUsage usage = wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding;
  targets.hdr = gpu::createTexture(gpu, "hdr", width, height, 1, kHdrFormat, usage);
  targets.depth = gpu::createTexture(gpu, "depth", width, height, 1, kDepthFormat, usage);
  targets.normal = gpu::createTexture(gpu, "normals", width, height, 1, kNormalFormat, usage);
  targets.ao = gpu::createTexture(gpu, "ambient occlusion", width, height, 1, kAoFormat, usage);
  for (uint32_t i = 0; i < 2; ++i) {
    targets.history[i] = gpu::createTexture(gpu, "history", width, height, 1, kHdrFormat, usage);
    targets.historyView[i] = targets.history[i].CreateView();
  }
  targets.hdrView = targets.hdr.CreateView();
  targets.depthView = targets.depth.CreateView();
  targets.normalView = targets.normal.CreateView();
  targets.aoView = targets.ao.CreateView();
  if (!targets.taaBuffer) targets.taaBuffer = gpu::createBuffer(gpu, "taa", 16, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  targets.historyValid = false;
  targets.groupsDirty = true;
}

void Renderer::packMaterials(const wgpu::Device& device, const Scene& scene) {
  std::vector<GpuMaterial> packed;
  materialSets_.clear();
  packed.reserve(scene.materials().size());
  for (const Material& material : scene.materials()) {
    const int set = textures_.find(material.textureSet);
    materialSets_.push_back(set);
    packed.push_back(packMaterial(material, textures_.info(set), textures_.loaded(set)));
  }
  if (packed.empty()) {
    packed.push_back(applyGlossRule(Material{}));
    materialSets_.push_back(-1);
  }
  materialBuffer_ = gpu::createBuffer(device, "materials", packed.size() * sizeof(GpuMaterial), wgpu::BufferUsage::Storage, packed.data());
  materialCount_ = static_cast<uint32_t>(packed.size());
  packedTextureVersion_ = textures_.version();
  groupsDirty_ = true;
}

uint32_t Renderer::wantedTextures(uint32_t word) const {
  if (word >= usedSets_.size()) return 0;
  uint32_t mask = 0;
  for (uint32_t bit = 0; bit < 32; ++bit) {
    const uint32_t set = word * 32 + bit;
    if ((usedSets_[word] & (1u << bit)) && !textures_.loaded(static_cast<int>(set))) mask |= 1u << bit;
  }
  return mask;
}

uint32_t Renderer::wantedModels(const Scene& scene, uint32_t word) const {
  const std::vector<uint32_t>& use = scene.modelUse();
  uint32_t mask = 0;
  for (uint32_t bit = 0; bit < 32; ++bit) {
    const uint32_t model = word * 32 + bit;
    if (model < use.size() && use[model] > 0 && !modelLoaded(model)) mask |= 1u << bit;
  }
  return mask;
}

bool Renderer::uploadModel(const Device& device, uint32_t model, const uint8_t* bytes, size_t size) {
  if (model >= doc::modelCount()) return false;
  const doc::ModelInfo& info = doc::model(model);
  const std::optional<std::vector<MeshData>> parts = doc::parseModelMesh(model, bytes, size);
  if (!parts) return false;
  std::vector<GpuMesh> uploaded;
  uploaded.reserve(info.partCount);
  for (const MeshData& data : *parts) uploaded.push_back(data.empty() ? GpuMesh{} : uploadMesh(device.device(), data, "model"));
  for (uint32_t p = 0; p < info.partCount; ++p) {
    GpuMesh& slot = modelMeshes_[info.firstPart + p];
    if (slot.vertices) slot.vertices.Destroy();
    if (slot.indices) slot.indices.Destroy();
    slot = uploaded[p];
  }
  modelLoaded_[model] = 1;
  return true;
}

const GpuMesh* Renderer::meshFor(uint32_t id) const {
  if (id >= kPersonMeshBase) {
    const uint32_t part = id - kPersonMeshBase;
    return part < personMeshes_.size() && personMeshes_[part].indexCount > 0 ? &personMeshes_[part] : nullptr;
  }
  if (id >= kModelMeshBase) {
    const uint32_t part = id - kModelMeshBase;
    return part < modelMeshes_.size() && modelMeshes_[part].indexCount > 0 ? &modelMeshes_[part] : nullptr;
  }
  return id < meshes_.size() && meshes_[id].indexCount > 0 ? &meshes_[id] : nullptr;
}

void Renderer::defineSky(const SkyDefinition& sky) {
  skyDefinition_ = sky;
  skyDefined_ = true;
  lightingDirty_ = true;
}

bool Renderer::setSkyPanorama(const Device& device, int bitmap, uint32_t width, uint32_t height) {
  if (!skyDefined_) return false;
  wgpu::Texture texture = textures_.importBitmap(device.device(), bitmap, width, height, wgpu::TextureFormat::RGBA8Unorm, "sky panorama");
  if (!texture) return false;
  panorama_ = texture;
  panoramaView_ = texture.CreateView();
  panoramaWidth_ = width;
  skyActive_ = true;
  lightingDirty_ = true;
  groupsDirty_ = true;
  return true;
}

void Renderer::clearSky() {
  panorama_ = nullptr;
  panoramaView_ = nullptr;
  panoramaWidth_ = 0;
  skyDefined_ = false;
  skyActive_ = false;
  lightingDirty_ = true;
  groupsDirty_ = true;
}

const wgpu::TextureView& Renderer::panoramaView() const {
  return skyActive_ && panoramaView_ ? panoramaView_ : ibl_.placeholderPanorama();
}

SkyParams Renderer::skyParams(float sunAzimuth) const {
  SkyParams params;
  if (!skyActive_) return params;
  const glm::vec3& sun = skyDefinition_.sunDirection;
  const float low = glm::radians(skyDefinition_.lowElevationDegrees);
  params.control = glm::vec4(1.0f, sunAzimuth - std::atan2(sun.x, sun.z), std::sin(low), params.control.w);
  params.logLo = glm::vec4(skyDefinition_.logLo, 0.0f);
  params.logHi = glm::vec4(skyDefinition_.logHi, 0.0f);
  params.ground = glm::vec4(skyDefinition_.groundRadiance, (90.0f - skyDefinition_.lowElevationDegrees) / 180.0f);
  return params;
}

light::Daylight Renderer::daylight(const Scene& scene) const {
  light::Daylight out;
  out.sunDirection = scene.sun().direction();
  if (skyActive_) {
    out.sunIrradiance = skyDefinition_.sunIrradiance;
    // Clear skies are blue; a sky that gives nearly all the light is overcast, and grey.
    const float sun = glm::dot(skyDefinition_.sunIrradiance, glm::vec3(0.3333f)) * std::max(out.sunDirection.y, 0.0f);
    const float blue = std::clamp(sun / std::max(sun + skyDefinition_.skyIrradiance, 1e-4f), 0.0f, 1.0f);
    out.skyIrradiance = skyDefinition_.skyIrradiance * glm::mix(glm::vec3(1.0f), glm::vec3(0.86f, 0.99f, 1.24f), blue);
    out.groundRadiance = skyDefinition_.groundRadiance;
  } else {
    const float day = glm::smoothstep(-0.12f, 0.25f, out.sunDirection.y);
    out.sunIrradiance = scene.sun().radianceColor() * scene.sun().intensity;
    out.skyIrradiance = glm::mix(glm::vec3(0.04f, 0.05f, 0.08f), glm::vec3(1.5f, 1.9f, 2.5f), day) * kAnalyticAmbient;
    out.groundRadiance = glm::mix(glm::vec3(0.02f), glm::vec3(0.2f, 0.22f, 0.13f), day);
  }
  return out;
}

glm::vec3 Renderer::sunDirection(const Scene& scene) const { return scene.sun().direction(); }

wgpu::Buffer Renderer::ensureStorage(const wgpu::Device& device, wgpu::Buffer& buffer, uint64_t& capacity, uint64_t bytes, const char* label) {
  if (bytes > capacity || !buffer) {
    capacity = std::max<uint64_t>(bytes * 2, 64 * sizeof(InstanceData));
    buffer = gpu::createBuffer(device, label, capacity, wgpu::BufferUsage::Storage | wgpu::BufferUsage::CopyDst);
    groupsDirty_ = true;
  }
  return buffer;
}

namespace {

template <typename T>
wgpu::Texture uploadMap(const wgpu::Device& device, const char* label, wgpu::TextureFormat format, uint32_t width, uint32_t height, const std::vector<T>& texels) {
  wgpu::Texture texture = gpu::createTexture(device, label, width, height, 1, format, wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst);
  wgpu::TexelCopyTextureInfo destination{};
  destination.texture = texture;
  wgpu::TexelCopyBufferLayout layout{};
  layout.bytesPerRow = width * static_cast<uint32_t>(sizeof(T));
  layout.rowsPerImage = height;
  const wgpu::Extent3D size{width, height, 1};
  device.GetQueue().WriteTexture(&destination, texels.data(), texels.size() * sizeof(T), &layout, &size);
  return texture;
}

}

void Renderer::syncGround(const wgpu::Device& device, const Scene& scene) {
  if (scene.groundVersion() != groundVersion_ || !heightMap_) {
    GpuMesh& slot = meshes_[static_cast<size_t>(BuiltinMesh::Ground)];
    if (slot.vertices) slot.vertices.Destroy();
    if (slot.indices) slot.indices.Destroy();
    slot = uploadMesh(device, scene.groundMesh(), "ground");
    const doc::HeightMap& map = scene.heightMap();
    if (heightMap_) heightMap_.Destroy();
    heightMap_ = uploadMap(device, "ground heights", wgpu::TextureFormat::R32Float, map.columns, map.rows, map.heights);
    heightMapView_ = heightMap_.CreateView();
    heightMapRect_ = glm::vec4(map.origin, map.cell, map.heights.size() > 1 ? 1.0f : 0.0f);
    groundVersion_ = scene.groundVersion();
    groupsDirty_ = true;
  }
  if (scene.digVersion() != digVersion_ || !digMap_) {
    const doc::DigMap& map = scene.digMap();
    if (digMap_) digMap_.Destroy();
    digMap_ = uploadMap(device, "ground dig", wgpu::TextureFormat::R8Unorm, map.width, map.height, map.texels);
    digMapView_ = digMap_.CreateView();
    digRect_ = glm::vec4(map.min, 1.0f / map.size.x, 1.0f / map.size.y);
    digVersion_ = scene.digVersion();
    groupsDirty_ = true;
  }
}

void Renderer::syncPerson(const wgpu::Device& device, const Scene& scene) {
  if (scene.personVersion() == personVersion_) return;
  personVersion_ = scene.personVersion();
  for (size_t p = 0; p < personMeshes_.size(); ++p) {
    const MeshData& data = scene.personMesh(p);
    GpuMesh& slot = personMeshes_[p];
    const uint64_t bytes = data.vertices.size() * sizeof(Vertex);
    if (slot.vertices && slot.vertices.GetSize() == bytes && slot.indexCount == data.indices.size()) {
      if (bytes > 0) device.GetQueue().WriteBuffer(slot.vertices, 0, data.vertices.data(), bytes);
      continue;
    }
    if (slot.vertices) slot.vertices.Destroy();
    if (slot.indices) slot.indices.Destroy();
    slot = GpuMesh{};
    if (data.empty()) continue;
    slot.vertices = gpu::createBuffer(device, "person", bytes, wgpu::BufferUsage::Vertex | wgpu::BufferUsage::CopyDst, data.vertices.data());
    slot.indices = gpu::createBuffer(device, "person", data.indices.size() * sizeof(uint32_t), wgpu::BufferUsage::Index, data.indices.data());
    slot.indexCount = static_cast<uint32_t>(data.indices.size());
  }
}

void Renderer::syncDynamicMeshes(const wgpu::Device& device, const Scene& scene) {
  syncGround(device, scene);
  syncPerson(device, scene);
  const size_t base = static_cast<size_t>(BuiltinMesh::Count);
  const std::vector<uint64_t>& versions = scene.dynamicVersions();
  for (size_t i = base + versions.size(); i < meshes_.size(); ++i) {
    if (meshes_[i].vertices) meshes_[i].vertices.Destroy();
    if (meshes_[i].indices) meshes_[i].indices.Destroy();
  }
  meshes_.resize(base + versions.size());
  dynamicVersions_.resize(versions.size(), 0);
  for (size_t i = 0; i < versions.size(); ++i) {
    if (dynamicVersions_[i] == versions[i]) continue;
    GpuMesh& slot = meshes_[base + i];
    if (slot.vertices) slot.vertices.Destroy();
    if (slot.indices) slot.indices.Destroy();
    const MeshData& data = scene.dynamicMesh(i);
    slot = data.empty() ? GpuMesh{} : uploadMesh(device, data, "architecture");
    dynamicVersions_[i] = versions[i];
  }
}

void Renderer::buildInstances(const wgpu::Device& device, const Scene& scene) {
  struct Item {
    uint32_t mesh;
    int set;
    bool casts;
    bool model;
    bool water;
    bool glass;
    InstanceData data;
  };
  std::vector<Item> items;
  usedSets_.fill(0);
  const std::vector<Material>& sceneMaterials = scene.materials();
  auto view = const_cast<Scene&>(scene).registry().view<const Transform, const MeshRenderer>();
  for (auto [entity, transform, renderer] : view.each()) {
    if (!renderer.visible || !meshFor(renderer.mesh)) continue;
    const uint32_t material = std::min(renderer.material, materialCount_ - 1);
    const int wanted = materialSets_[material];
    if (wanted >= 0 && static_cast<uint32_t>(wanted) < TextureSets::kMaxSets) usedSets_[wanted / 32] |= 1u << (wanted % 32);
    const int set = textures_.loaded(wanted) ? wanted : -1;
    const bool model = renderer.mesh >= kModelMeshBase;
    const bool cutout = model && material < sceneMaterials.size() && sceneMaterials[material].cutout && set >= 0;
    const bool water = (renderer.flags & RenderWater) != 0;
    const bool glass = !model && !water && !(renderer.flags & RenderGhost) && material < sceneMaterials.size() && sceneMaterials[material].surface == SurfaceClass::Clear;
    items.push_back({renderer.mesh, set, renderer.castsShadow && !water && !glass, model, water, glass,
      {transform.matrix(), glm::uvec4(material, renderer.flags, cutout ? 1u : 0u, 0)}});
  }
  std::stable_sort(items.begin(), items.end(), [](const Item& a, const Item& b) {
    if (a.water != b.water) return !a.water;
    if (a.glass != b.glass) return !a.glass;
    const bool ghostA = (a.data.material.y & RenderGhost) != 0;
    const bool ghostB = (b.data.material.y & RenderGhost) != 0;
    if (ghostA != ghostB) return !ghostA;
    if (a.model != b.model) return !a.model;
    return a.set != b.set ? a.set < b.set : a.mesh < b.mesh;
  });

  std::vector<InstanceData> all;
  std::vector<InstanceData> casters;
  drawRanges_.clear();
  shadowRanges_.clear();
  waterRanges_.clear();
  ghostRanges_.clear();
  glassRanges_.clear();
  for (const Item& item : items) {
    if (item.water) {
      waterRanges_.push_back({item.mesh, -1, static_cast<uint32_t>(all.size()), 1, false});
      all.push_back(item.data);
      continue;
    }
    if (item.glass) {
      glassRanges_.push_back({item.mesh, -1, static_cast<uint32_t>(all.size()), 1, false});
      all.push_back(item.data);
      continue;
    }
    const bool ghost = (item.data.material.y & RenderGhost) != 0;
    if (!(item.data.material.y & RenderShadowOnly)) {
      std::vector<DrawRange>& ranges = ghost ? ghostRanges_ : drawRanges_;
      if (ranges.empty() || ranges.back().mesh != item.mesh || ranges.back().set != item.set || ranges.back().model != item.model) {
        ranges.push_back({item.mesh, item.set, static_cast<uint32_t>(all.size()), 0, item.model});
      }
      ranges.back().count++;
      all.push_back(item.data);
    }
    if (item.casts && !ghost) {
      // Model parts keep their texture set in the shadow pass, for the cut-out test.
      const int shadowSet = item.model ? item.set : -1;
      if (shadowRanges_.empty() || shadowRanges_.back().mesh != item.mesh || shadowRanges_.back().set != shadowSet) {
        shadowRanges_.push_back({item.mesh, shadowSet, static_cast<uint32_t>(casters.size()), 0, item.model});
      }
      shadowRanges_.back().count++;
      casters.push_back(item.data);
    }
  }
  if (all.empty()) all.push_back({glm::mat4(1.0f), glm::uvec4(0)});
  if (casters.empty()) casters.push_back({glm::mat4(1.0f), glm::uvec4(0)});
  ensureStorage(device, instanceBuffer_, instanceCapacity_, all.size() * sizeof(InstanceData), "instances");
  ensureStorage(device, shadowInstanceBuffer_, shadowInstanceCapacity_, casters.size() * sizeof(InstanceData), "shadow instances");
  device.GetQueue().WriteBuffer(instanceBuffer_, 0, all.data(), all.size() * sizeof(InstanceData));
  device.GetQueue().WriteBuffer(shadowInstanceBuffer_, 0, casters.data(), casters.size() * sizeof(InstanceData));
}

void Renderer::buildGrassTiles(const wgpu::Device& device, const Scene& scene, const glm::mat4& viewProj) {
  grassTileCount_ = 0;
  const glm::vec3 eye = scene.camera().position();
  const float radius = grassRadius_;
  const glm::vec2 range = scene.groundRange();
  // Height above the highest ground: grass is near enough to draw only when the eye is near the lawn.
  const float above = std::max(eye.y - range.y, 0.0f);
  if (above > radius) return;
  const float bottom = range.x;
  const float top = range.y + 0.5f;
  std::vector<glm::vec4> tiles;
  tiles.reserve(kMaxGrassTiles);
  const int x0 = static_cast<int>(std::floor((eye.x - radius) / kGrassTile));
  const int x1 = static_cast<int>(std::floor((eye.x + radius) / kGrassTile));
  const int z0 = static_cast<int>(std::floor((eye.z - radius) / kGrassTile));
  const int z1 = static_cast<int>(std::floor((eye.z + radius) / kGrassTile));
  for (int z = z0; z <= z1; ++z) {
    for (int x = x0; x <= x1; ++x) {
      const glm::vec2 corner(static_cast<float>(x) * kGrassTile, static_cast<float>(z) * kGrassTile);
      const glm::vec2 centre = corner + glm::vec2(kGrassTile * 0.5f);
      const glm::vec2 nearest = glm::clamp(glm::vec2(eye.x, eye.z), corner, corner + glm::vec2(kGrassTile));
      const float distance = std::sqrt(glm::dot(nearest - glm::vec2(eye.x, eye.z), nearest - glm::vec2(eye.x, eye.z)) + above * above);
      if (distance > radius) continue;
      bool outside[6] = {true, true, true, true, true, true};
      for (int corner3 = 0; corner3 < 8; ++corner3) {
        const glm::vec4 p = viewProj * glm::vec4(corner.x + ((corner3 & 1) ? kGrassTile : 0.0f), (corner3 & 4) ? top : bottom,
          corner.y + ((corner3 & 2) ? kGrassTile : 0.0f), 1.0f);
        outside[0] = outside[0] && p.x < -p.w;
        outside[1] = outside[1] && p.x > p.w;
        outside[2] = outside[2] && p.y < -p.w;
        outside[3] = outside[3] && p.y > p.w;
        outside[4] = outside[4] && p.z < 0.0f;
        outside[5] = outside[5] && p.z > p.w;
      }
      if (std::any_of(std::begin(outside), std::end(outside), [](bool v) { return v; })) continue;
      const float centreDistance = std::sqrt(glm::dot(centre - glm::vec2(eye.x, eye.z), centre - glm::vec2(eye.x, eye.z)) + above * above);
      const float t = std::clamp((centreDistance - radius * 0.3f) / (radius * 0.7f), 0.0f, 1.0f);
      const float density = 1.0f - t * t * (3.0f - 2.0f * t);
      if (density <= 0.01f) continue;
      tiles.emplace_back(corner.x, corner.y, density, 0.0f);
      if (tiles.size() >= kMaxGrassTiles) break;
    }
    if (tiles.size() >= kMaxGrassTiles) break;
  }
  if (tiles.empty()) return;
  device.GetQueue().WriteBuffer(grassTileBuffer_, 0, tiles.data(), tiles.size() * sizeof(glm::vec4));
  grassTileCount_ = static_cast<uint32_t>(tiles.size());
}

void Renderer::fitCascades(const Scene& scene, float aspect, FrameUniforms& frame) {
  const OrbitCamera& camera = scene.camera();
  const glm::vec3 lightDir = scene.sun().direction();
  const glm::mat4 invView = glm::inverse(camera.view());
  const float nearPlane = camera.nearPlane;
  const float farPlane = std::min(shadowDistance_, camera.farPlane);
  const float tanY = std::tan(camera.fovY * 0.5f);
  const float tanX = tanY * aspect;
  const glm::vec3 up = std::abs(lightDir.y) > 0.99f ? glm::vec3(0.0f, 0.0f, 1.0f) : glm::vec3(0.0f, 1.0f, 0.0f);
  const glm::mat4 lightRotation = glm::lookAt(glm::vec3(0.0f), -lightDir, up);
  const glm::mat4 invLightRotation = glm::inverse(lightRotation);

  float previous = nearPlane;
  for (uint32_t i = 0; i < kMaxCascades; ++i) {
    if (i >= cascadeCount_) {
      frame.cascadeSplits[i] = 0.0f;
      frame.cascadeTexel[i] = 0.0f;
      frame.cascadeViewProj[i] = glm::mat4(1.0f);
      continue;
    }
    const float t = static_cast<float>(i + 1) / static_cast<float>(cascadeCount_);
    const float logSplit = nearPlane * std::pow(farPlane / nearPlane, t);
    const float linearSplit = nearPlane + (farPlane - nearPlane) * t;
    const float split = glm::mix(linearSplit, logSplit, 0.8f);

    glm::vec3 corners[8];
    int index = 0;
    for (float depth : {previous, split}) {
      for (float sy : {-1.0f, 1.0f}) {
        for (float sx : {-1.0f, 1.0f}) {
          corners[index++] = glm::vec3(invView * glm::vec4(sx * tanX * depth, sy * tanY * depth, -depth, 1.0f));
        }
      }
    }
    glm::vec3 centre(0.0f);
    for (const glm::vec3& corner : corners) centre += corner;
    centre /= 8.0f;
    float radius = 0.0f;
    for (const glm::vec3& corner : corners) radius = std::max(radius, glm::length(corner - centre));
    radius = std::ceil(radius * 16.0f) / 16.0f;

    const float texel = 2.0f * radius / static_cast<float>(shadowSize_);
    glm::vec3 lightSpace = glm::vec3(lightRotation * glm::vec4(centre, 1.0f));
    lightSpace.x = std::floor(lightSpace.x / texel) * texel;
    lightSpace.y = std::floor(lightSpace.y / texel) * texel;
    const glm::vec3 snapped = glm::vec3(invLightRotation * glm::vec4(lightSpace, 1.0f));

    const glm::vec3 eye = snapped + lightDir * (radius + kCasterMargin);
    const glm::mat4 lightView = glm::lookAt(eye, snapped, up);
    const glm::mat4 lightProjection = glm::ortho(-radius, radius, -radius, radius, 0.0f, 2.0f * radius + kCasterMargin);
    frame.cascadeViewProj[i] = lightProjection * lightView;
    frame.cascadeSplits[i] = split;
    frame.cascadeTexel[i] = texel;
    previous = split;
  }
}

RenderStats Renderer::render(const Device& device, const Scene& scene, const wgpu::TextureView& target) {
  const uint32_t width = device.width();
  const uint32_t height = device.height();
  const glm::vec2 jitter = jitterFor(main_.frameIndex, width, height);
  return renderTo(device, scene, target, main_, width, height, main_.historyValid ? HistoryMode::Blend : HistoryMode::Reset, 0.0f, jitter);
}

RenderStats Renderer::renderOffscreen(const Device& device, const Scene& scene, const wgpu::TextureView& target, uint32_t width, uint32_t height,
  uint32_t samples) {
  RenderStats stats;
  samples = std::max(samples, 1u);
  for (uint32_t i = 0; i < samples; ++i) {
    const glm::vec2 jitter = samples > 1 ? jitterFor(i, width, height) : glm::vec2(0.0f);
    stats = renderTo(device, scene, target, offscreen_, width, height, i == 0 ? HistoryMode::Reset : HistoryMode::Accumulate,
      1.0f / static_cast<float>(i + 1), jitter);
  }
  offscreen_ = Targets{};
  return stats;
}

RenderStats Renderer::renderTo(const Device& device, const Scene& scene, const wgpu::TextureView& target, Targets& targets, uint32_t targetWidth,
  uint32_t targetHeight, HistoryMode mode, float weight, glm::vec2 jitter) {
  const wgpu::Device& gpu = device.device();
  RenderStats stats;
  ensureTargets(gpu, targets, targetWidth, targetHeight);
  if (!targets.historyValid) mode = HistoryMode::Reset;

  const Sun& sun = scene.sun();
  const glm::vec3 sunDirection = sun.direction();
  const SkyParams sky = skyParams(sun.azimuth);
  if (lightingDirty_ || glm::length(sunDirection - lastSunDirection_) > 1e-4f) {
    const float lod = panoramaWidth_ > 0 ? std::max(std::log2(static_cast<float>(panoramaWidth_) / (4.0f * SkyIbl::kEnvironmentSize)), 0.0f) : 0.0f;
    ibl_.update(gpu, sunDirection, sky, panoramaView(), lod);
    lastSunDirection_ = sunDirection;
    lightingDirty_ = false;
  }

  if (textures_.version() != packedTextureVersion_) packMaterials(gpu, scene);
  syncDynamicMeshes(gpu, scene);
  buildInstances(gpu, scene);

  // A still waits for the light to be finished; the live view takes a little of it each frame.
  const bool live = &targets == &main_;
  if (indoor_.update(gpu, scene, daylight(scene), live ? (indoor_.ready() ? 4.0 : 9.0) : 0.0)) groupsDirty_ = true;

  const int lawnSet = textures_.find("lawn");
  const bool grass = textures_.loaded(lawnSet);

  if (groupsDirty_) {
    sceneGroup_ = gpu::createBindGroup(gpu, "scene", sceneLayout_, {
      gpu::bindBuffer(frameBuffer_), gpu::bindBuffer(instanceBuffer_), gpu::bindBuffer(materialBuffer_), gpu::bindView(heightMapView_),
      gpu::bindView(digMapView_),
    });
    shadowGroup_ = gpu::createBindGroup(gpu, "shadow", shadowLayout_, {
      gpu::bindBuffer(cascadeBuffer_, 64), gpu::bindBuffer(shadowInstanceBuffer_),
    });
    maskGroup_ = gpu::createBindGroup(gpu, "grass mask", shadowLayout_, {
      gpu::bindBuffer(cascadeBuffer_, 64), gpu::bindBuffer(instanceBuffer_),
    });
    skyGroup_ = gpu::createBindGroup(gpu, "sky", skyLayout_, {
      gpu::bindBuffer(frameBuffer_), gpu::bindView(panoramaView()), gpu::bindSampler(ibl_.panoramaSampler()),
    });
    grassGroup_ = gpu::createBindGroup(gpu, "grass", grassLayout_, {
      gpu::bindBuffer(grassTileBuffer_), gpu::bindView(grassMaskView_), gpu::bindSampler(linearClamp_),
    });
    groupsDirty_ = false;
    main_.groupsDirty = true;
    offscreen_.groupsDirty = true;
  }
  if (targets.groupsDirty) {
    targets.lightingGroup = gpu::createBindGroup(gpu, "lighting", lightingLayout_, {
      gpu::bindView(shadowArrayView_), gpu::bindSampler(shadowSampler_), gpu::bindView(ibl_.irradianceView()),
      gpu::bindView(ibl_.prefilterView()), gpu::bindView(ibl_.brdfLutView()), gpu::bindSampler(linearClamp_),
      gpu::bindView(panoramaView()), gpu::bindSampler(ibl_.panoramaSampler()), gpu::bindView(targets.aoView),
      gpu::bindView(indoor_.roomView()), gpu::bindView(indoor_.probeView(0)), gpu::bindView(indoor_.probeView(1)), gpu::bindView(indoor_.probeView(2)),
      gpu::bindView(indoor_.probeRoomView()),
    });
    targets.gtaoGroup = gpu::createBindGroup(gpu, "gtao", gtaoLayout_, {
      gpu::bindBuffer(frameBuffer_), gpu::bindView(targets.depthView), gpu::bindView(targets.normalView),
    });
    for (uint32_t i = 0; i < 2; ++i) {
      targets.taaGroups[i] = gpu::createBindGroup(gpu, "taa", taaLayout_, {
        gpu::bindBuffer(frameBuffer_), gpu::bindView(targets.hdrView), gpu::bindView(targets.historyView[1 - i]),
        gpu::bindView(targets.depthView), gpu::bindSampler(linearClamp_), gpu::bindBuffer(targets.taaBuffer),
      });
      targets.tonemapGroups[i] = gpu::createBindGroup(gpu, "tonemap", tonemapLayout_, {
        gpu::bindBuffer(frameBuffer_), gpu::bindView(targets.historyView[i]),
      });
    }
    targets.groupsDirty = false;
  }

  const float aspect = static_cast<float>(targetWidth) / static_cast<float>(std::max(targetHeight, 1u));
  const OrbitCamera& camera = scene.camera();
  const glm::mat4 view = camera.view();
  const glm::mat4 projection = camera.projection(aspect);
  glm::mat4 jittered = projection;
  jittered[2][0] = -jitter.x;
  jittered[2][1] = -jitter.y;
  const glm::mat4 viewProj = jittered * view;
  const glm::mat4 cleanViewProj = projection * view;

  const glm::vec4 lot = scene.lotRect();
  const glm::vec2 maskMin = glm::vec2(lot.x, lot.y) - glm::vec2(3.0f);
  const glm::vec2 maskMax = glm::vec2(lot.z, lot.w) + glm::vec2(3.0f);
  const glm::vec2 maskSize = glm::max(maskMax - maskMin, glm::vec2(1.0f));
  grassMaskRect_ = glm::vec4(maskMin, 1.0f / maskSize.x, 1.0f / maskSize.y);

  FrameUniforms frame{};
  frame.viewProj = viewProj;
  frame.invViewProj = glm::inverse(viewProj);
  frame.view = view;
  frame.prevViewProj = targets.historyValid ? targets.prevViewProj : cleanViewProj;
  float gain = 1.0f;
  {
    // Rooms are far darker than the open air. Eyes in a room open up to it; seen from outside with the walls cut away, the rooms are drawn brighter instead.
    const light::ProbeGrid& grid = indoor_.grid();
    const auto opening = [](float light) { return std::clamp(std::pow(kRoomLight / std::max(light, 1e-4f), 0.85f), 1.0f, 10.0f); };
    float wanted = 1.0f;
    if (indoor_.ready()) {
      const glm::vec3 eye = camera.position();
      const bool inside = scene.wallView() == WallView::Full || camera.walking ? grid.roomAt(eye) != 0 : false;
      if (inside) wanted = opening(glm::dot(grid.sample(eye).mean(), glm::vec3(0.2126f, 0.7152f, 0.0722f)));
      else gain = camera.walking || scene.wallView() == WallView::Full ? std::sqrt(opening(grid.average())) : opening(grid.average());
    }
    const float elapsed = std::clamp(timeSeconds_ - adaptedAt_, 0.0f, 0.1f);
    adaptedAt_ = timeSeconds_;
    if (!live || !targets.historyValid) adapted_ = wanted;
    else adapted_ = glm::mix(adapted_, wanted, 1.0f - std::exp(-elapsed / 0.45f));
    gain = std::max(gain / adapted_, 1.0f);
  }
  frame.indoor = indoor_.uniforms(gain);
  frame.cameraPos = glm::vec4(camera.position(), kExposure * adapted_ * std::exp2(exposureEv_));
  if (skyActive_) {
    const glm::vec3 irradiance = skyDefinition_.sunIrradiance;
    const float intensity = std::max({irradiance.r, irradiance.g, irradiance.b, 1e-6f});
    frame.sunDir = glm::vec4(sunDirection, intensity);
    frame.sunColor = glm::vec4(irradiance / intensity, 0.0f);
  } else {
    frame.sunDir = glm::vec4(sunDirection, sun.intensity);
    frame.sunColor = glm::vec4(sun.radianceColor(), 0.0f);
  }
  fitCascades(scene, aspect, frame);
  frame.shadowParams = glm::vec4(static_cast<float>(cascadeCount_), 0.0f, ibl_.prefilterMaxMip(), 0.0004f);
  frame.viewport = glm::vec4(static_cast<float>(targetWidth), static_cast<float>(targetHeight), 1.0f / static_cast<float>(targetWidth),
    1.0f / static_cast<float>(targetHeight));
  frame.lighting = glm::vec4(skyActive_ ? 1.0f : kAnalyticAmbient, 1.0f, parallaxSteps_, aoSlices_);
  frame.jitter = glm::vec4(jitter, static_cast<float>(targets.frameIndex % 1024), 0.0f);
  frame.projection = glm::vec4(projection[0][0], projection[1][1], projection[2][2], projection[3][2]);
  frame.lot = lot;
  frame.grass = grassMaskRect_;
  const TextureSetInfo* lawnInfo = textures_.info(lawnSet);
  frame.lawn = glm::vec4(timeSeconds_, 1.0f, static_cast<float>(grassBlades_), 1.0f / std::max(lawnInfo ? lawnInfo->metres : 1.4f, 0.05f));
  frame.terrain = heightMapRect_;
  frame.dig = digRect_;
  const doc::Lawn& lawn = scene.lawn();
  frame.mow = glm::vec4(static_cast<float>(lawn.pattern), lawn.stripe, glm::radians(lawn.angle), lawn.length);
  frame.overlay = scene.groundOverlay();
  frame.sky = sky;
  {
    // The lamps of the objects in view nearest the camera, lit by a dusk sensor: off while the sun is well up.
    std::vector<arch::Lamp> lamps = scene.arch().lamps;
    lamps.insert(lamps.end(), scene.itemLamps().begin(), scene.itemLamps().end());
    std::vector<uint32_t> order;
    order.reserve(lamps.size());
    for (uint32_t i = 0; i < lamps.size(); ++i) {
      const bool item = i >= scene.arch().lamps.size();
      if (item ? !scene.hiddenItems().count(lamps[i].owner) : scene.shownOwners().count(lamps[i].owner) > 0) order.push_back(i);
    }
    const glm::vec3 eye = camera.position();
    const auto distance = [&](uint32_t i) { return glm::distance(lamps[i].position, eye); };
    if (order.size() > kMaxLamps) {
      std::partial_sort(order.begin(), order.begin() + kMaxLamps, order.end(), [&](uint32_t a, uint32_t b) { return distance(a) < distance(b); });
      order.resize(kMaxLamps);
    }
    const float on = 1.0f - glm::smoothstep(0.06f, 0.26f, sunDirection.y);
    for (size_t i = 0; i < order.size(); ++i) {
      const arch::Lamp& lamp = lamps[order[i]];
      // Lamps in rooms are always on and light only their own room.
      const uint32_t room = indoor_.ready() ? indoor_.grid().roomAt(lamp.position) : 0;
      frame.lamps[i] = {glm::vec4(lamp.position, lamp.range), glm::vec4(lamp.colour * lamp.intensity * (room != 0 ? 1.0f : on), static_cast<float>(room))};
    }
    frame.lampState = glm::vec4(static_cast<float>(order.size()), on, 0.0f, 0.0f);
  }
  gpu.GetQueue().WriteBuffer(frameBuffer_, 0, &frame, sizeof(frame));

  std::array<uint8_t, kCascadeStride * (kMaxCascades + 1)> cascadeData{};
  for (uint32_t i = 0; i < kMaxCascades; ++i) std::memcpy(cascadeData.data() + i * kCascadeStride, &frame.cascadeViewProj[i], sizeof(glm::mat4));
  {
    const glm::vec2 centre = (maskMin + maskMax) * 0.5f;
    const glm::vec2 half = maskSize * 0.5f;
    const glm::mat4 maskView = glm::lookAt(glm::vec3(centre.x, 5.0f, centre.y), glm::vec3(centre.x, 0.0f, centre.y), glm::vec3(0.0f, 0.0f, -1.0f));
    const glm::mat4 maskMatrix = glm::ortho(-half.x, half.x, -half.y, half.y, 4.4f, 6.0f) * maskView;
    std::memcpy(cascadeData.data() + kMaskSlot * kCascadeStride, &maskMatrix, sizeof(glm::mat4));
  }
  gpu.GetQueue().WriteBuffer(cascadeBuffer_, 0, cascadeData.data(), cascadeData.size());

  const glm::vec4 taaParams(mode == HistoryMode::Blend ? 0.0f : mode == HistoryMode::Reset ? 1.0f : 2.0f, weight, 0.0f, 0.0f);
  gpu.GetQueue().WriteBuffer(targets.taaBuffer, 0, &taaParams, sizeof(taaParams));

  if (grass) buildGrassTiles(gpu, scene, viewProj);
  else grassTileCount_ = 0;

  wgpu::CommandEncoder encoder = gpu.CreateCommandEncoder();

  auto drawMeshes = [&](wgpu::RenderPassEncoder& pass, const std::vector<DrawRange>& ranges, const PassPipelines& pipelines) {
    int boundSet = -2;
    int boundGroup = -1;
    int mode = -1;
    for (const DrawRange& range : ranges) {
      if (pipelines.skipGround && range.mesh == static_cast<uint32_t>(BuiltinMesh::Ground)) continue;
      const GpuMesh* mesh = meshFor(range.mesh);
      if (!mesh) continue;
      if (mode != (range.model ? 1 : 0)) {
        mode = range.model ? 1 : 0;
        pass.SetPipeline(range.model ? pipelines.model : pipelines.normal);
        boundSet = -2;
      }
      const int group = range.model ? pipelines.modelSetGroup : pipelines.normalSetGroup;
      if (group >= 0 && (range.set != boundSet || group != boundGroup)) {
        pass.SetBindGroup(static_cast<uint32_t>(group), textures_.group(range.set));
        boundSet = range.set;
        boundGroup = group;
      }
      pass.SetVertexBuffer(0, mesh->vertices);
      pass.SetIndexBuffer(mesh->indices, wgpu::IndexFormat::Uint32);
      pass.DrawIndexed(mesh->indexCount, range.count, 0, 0, range.first);
      stats.draws++;
      if (pipelines.count) stats.triangles += mesh->indexCount / 3 * range.count;
    }
  };

  for (uint32_t cascade = 0; cascade < cascadeCount_; ++cascade) {
    wgpu::RenderPassDepthStencilAttachment depth{};
    depth.view = shadowLayerViews_[cascade];
    depth.depthLoadOp = wgpu::LoadOp::Clear;
    depth.depthStoreOp = wgpu::StoreOp::Store;
    depth.depthClearValue = 1.0f;
    wgpu::RenderPassDescriptor descriptor{};
    descriptor.depthStencilAttachment = &depth;
    wgpu::RenderPassEncoder pass = encoder.BeginRenderPass(&descriptor);
    const uint32_t offset = static_cast<uint32_t>(cascade * kCascadeStride);
    pass.SetPipeline(shadowPipeline_);
    pass.SetBindGroup(0, shadowGroup_, 1, &offset);
    drawMeshes(pass, shadowRanges_, {shadowPipeline_, shadowModelPipeline_, -1, 1, false, false});
    pass.End();
  }

  {
    wgpu::RenderPassColorAttachment color{};
    color.view = targets.normalView;
    color.loadOp = wgpu::LoadOp::Clear;
    color.storeOp = wgpu::StoreOp::Store;
    color.clearValue = {0.0, 0.0, 1.0, 0.0};
    wgpu::RenderPassDepthStencilAttachment depth{};
    depth.view = targets.depthView;
    depth.depthLoadOp = wgpu::LoadOp::Clear;
    depth.depthStoreOp = wgpu::StoreOp::Store;
    depth.depthClearValue = 1.0f;
    wgpu::RenderPassDescriptor descriptor{};
    descriptor.colorAttachmentCount = 1;
    descriptor.colorAttachments = &color;
    descriptor.depthStencilAttachment = &depth;
    wgpu::RenderPassEncoder pass = encoder.BeginRenderPass(&descriptor);
    pass.SetPipeline(prepassPipeline_);
    pass.SetBindGroup(0, sceneGroup_);
    pass.SetBindGroup(1, emptyGroup_);
    drawMeshes(pass, drawRanges_, {prepassPipeline_, prepassModelPipeline_, -1, 2, false, false});
    pass.End();
  }

  if (grass) {
    wgpu::RenderPassEncoder pass = colorPass(encoder, grassMaskView_);
    pass.SetPipeline(maskPipeline_);
    const uint32_t offset = static_cast<uint32_t>(kMaskSlot * kCascadeStride);
    pass.SetBindGroup(0, maskGroup_, 1, &offset);
    drawMeshes(pass, drawRanges_, {maskPipeline_, maskPipeline_, -1, -1, true, false});
    pass.End();
  }

  {
    wgpu::RenderPassEncoder pass = colorPass(encoder, targets.aoView, {1.0, 1.0, 1.0, 1.0});
    if (aoSlices_ > 0.0f) {
      pass.SetPipeline(gtaoPipeline_);
      pass.SetBindGroup(0, targets.gtaoGroup);
      pass.Draw(3);
      stats.draws++;
    }
    pass.End();
  }

  {
    wgpu::RenderPassColorAttachment color{};
    color.view = targets.hdrView;
    color.loadOp = wgpu::LoadOp::Clear;
    color.storeOp = wgpu::StoreOp::Store;
    color.clearValue = {0.0, 0.0, 0.0, 1.0};
    wgpu::RenderPassDepthStencilAttachment depth{};
    depth.view = targets.depthView;
    depth.depthLoadOp = wgpu::LoadOp::Load;
    depth.depthStoreOp = wgpu::StoreOp::Store;
    depth.depthClearValue = 1.0f;
    wgpu::RenderPassDescriptor descriptor{};
    descriptor.colorAttachmentCount = 1;
    descriptor.colorAttachments = &color;
    descriptor.depthStencilAttachment = &depth;
    wgpu::RenderPassEncoder pass = encoder.BeginRenderPass(&descriptor);
    pass.SetPipeline(pbrPipeline_);
    pass.SetBindGroup(0, sceneGroup_);
    pass.SetBindGroup(1, targets.lightingGroup);
    drawMeshes(pass, drawRanges_, {pbrPipeline_, pbrModelPipeline_, 2, 2, false, true});
    if (grass && grassTileCount_ > 0) {
      pass.SetPipeline(grassPipeline_);
      pass.SetBindGroup(0, sceneGroup_);
      pass.SetBindGroup(1, targets.lightingGroup);
      pass.SetBindGroup(2, textures_.group(lawnSet));
      pass.SetBindGroup(3, grassGroup_);
      const uint32_t blades = grassTileCount_ * grassBlades_;
      pass.Draw(kGrassVertices, blades, 0, 0);
      stats.draws++;
      stats.triangles += blades * (kGrassVertices - 2);
    }
    pass.SetPipeline(skyPipeline_);
    pass.SetBindGroup(0, skyGroup_);
    pass.Draw(3);
    stats.draws++;
    if (!waterRanges_.empty()) {
      for (const wgpu::RenderPipeline* pipeline : {&waterTransmitPipeline_, &waterSurfacePipeline_}) {
        pass.SetPipeline(*pipeline);
        pass.SetBindGroup(0, sceneGroup_);
        pass.SetBindGroup(1, targets.lightingGroup);
        pass.SetBindGroup(2, textures_.group(-1));
        for (const DrawRange& range : waterRanges_) {
          const GpuMesh* mesh = meshFor(range.mesh);
          if (!mesh) continue;
          pass.SetVertexBuffer(0, mesh->vertices);
          pass.SetIndexBuffer(mesh->indices, wgpu::IndexFormat::Uint32);
          pass.DrawIndexed(mesh->indexCount, range.count, 0, 0, range.first);
          stats.draws++;
          if (pipeline == &waterSurfacePipeline_) stats.triangles += mesh->indexCount / 3 * range.count;
        }
      }
    }
    if (!glassRanges_.empty()) {
      pass.SetPipeline(glassPipeline_);
      pass.SetBindGroup(0, sceneGroup_);
      pass.SetBindGroup(1, targets.lightingGroup);
      pass.SetBindGroup(2, textures_.group(-1));
      drawMeshes(pass, glassRanges_, {glassPipeline_, glassPipeline_, -1, -1, false, true});
    }
    if (!ghostRanges_.empty()) {
      pass.SetPipeline(ghostPipeline_);
      pass.SetBindGroup(0, sceneGroup_);
      pass.SetBindGroup(1, targets.lightingGroup);
      drawMeshes(pass, ghostRanges_, {ghostPipeline_, ghostModelPipeline_, 2, 2, false, true});
    }
    pass.End();
  }

  const uint32_t write = targets.historyIndex;
  {
    wgpu::RenderPassEncoder pass = colorPass(encoder, targets.historyView[write]);
    pass.SetPipeline(taaPipeline_);
    pass.SetBindGroup(0, targets.taaGroups[write]);
    pass.Draw(3);
    pass.End();
    stats.draws++;
  }
  {
    wgpu::RenderPassEncoder pass = colorPass(encoder, target);
    pass.SetPipeline(tonemapPipeline_);
    pass.SetBindGroup(0, targets.tonemapGroups[write]);
    pass.Draw(3);
    pass.End();
    stats.draws++;
  }

  wgpu::CommandBuffer commands = encoder.Finish();
  gpu.GetQueue().Submit(1, &commands);

  targets.prevViewProj = cleanViewProj;
  targets.historyIndex = 1 - write;
  targets.historyValid = true;
  targets.frameIndex++;
  return stats;
}

}
