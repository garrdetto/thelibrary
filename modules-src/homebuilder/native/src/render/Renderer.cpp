#include "render/Renderer.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include <glm/gtc/matrix_transform.hpp>

#include "Shaders.inc"
#include "gpu/Device.h"
#include "gpu/Gpu.h"
#include "render/Material.h"
#include "scene/Scene.h"

namespace hb {

namespace {

constexpr wgpu::TextureFormat kHdrFormat = wgpu::TextureFormat::RGBA16Float;
constexpr wgpu::TextureFormat kDepthFormat = wgpu::TextureFormat::Depth32Float;
constexpr wgpu::TextureFormat kLdrFormat = wgpu::TextureFormat::RGBA8Unorm;
constexpr wgpu::TextureFormat kShadowFormat = wgpu::TextureFormat::Depth32Float;
constexpr uint64_t kCascadeStride = 256;
constexpr float kCasterMargin = 40.0f;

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

}

bool Renderer::create(const Device& device, const Scene& scene) {
  const wgpu::Device& gpu = device.device();
  surfaceFormat_ = device.format();
  meshes_.resize(static_cast<size_t>(BuiltinMesh::Count));
  meshes_[static_cast<size_t>(BuiltinMesh::Sphere)] = uploadMesh(gpu, makeSphere(1.0f, 96, 48), "sphere");
  meshes_[static_cast<size_t>(BuiltinMesh::Ground)] = uploadMesh(gpu, makePlane(80.0f, 80.0f, 2.0f), "ground");
  meshes_[static_cast<size_t>(BuiltinMesh::Box)] = uploadMesh(gpu, makeBox(glm::vec3(1.0f), 1.0f), "box");

  if (!ibl_.create(gpu)) return false;
  linearClamp_ = gpu::createSampler(gpu, "linear clamp", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge);
  shadowSampler_ = gpu::createSampler(gpu, "shadow", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge, wgpu::CompareFunction::LessEqual);
  frameBuffer_ = gpu::createBuffer(gpu, "frame", sizeof(FrameUniforms), wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  cascadeBuffer_ = gpu::createBuffer(gpu, "cascades", kCascadeStride * kMaxCascades, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);

  createPipelines(device);
  createShadowMap(gpu);
  uploadMaterials(gpu, scene);
  return pbrPipeline_ && skyPipeline_ && shadowPipeline_ && tonemapPipeline_ && fxaaPipeline_;
}

void Renderer::createPipelines(const Device& device) {
  using Kind = gpu::LayoutEntry::Kind;
  const wgpu::Device& gpu = device.device();
  const wgpu::ShaderStage vf = wgpu::ShaderStage::Vertex | wgpu::ShaderStage::Fragment;
  const wgpu::ShaderStage fragment = wgpu::ShaderStage::Fragment;

  sceneLayout_ = gpu::createBindGroupLayout(gpu, "scene", {
    {Kind::Uniform, vf, wgpu::TextureViewDimension::e2D, wgpu::TextureFormat::Undefined, sizeof(FrameUniforms)},
    {Kind::Storage, wgpu::ShaderStage::Vertex},
    {Kind::Storage, fragment},
  });
  lightingLayout_ = gpu::createBindGroupLayout(gpu, "lighting", {
    {Kind::DepthTexture, fragment, wgpu::TextureViewDimension::e2DArray},
    {Kind::ComparisonSampler, fragment},
    {Kind::Texture, fragment, wgpu::TextureViewDimension::Cube},
    {Kind::Texture, fragment, wgpu::TextureViewDimension::Cube},
    {Kind::Texture, fragment, wgpu::TextureViewDimension::e2D},
    {Kind::Sampler, fragment},
  });
  shadowLayout_ = gpu::createBindGroupLayout(gpu, "shadow", {
    {Kind::UniformDynamic, wgpu::ShaderStage::Vertex, wgpu::TextureViewDimension::e2D, wgpu::TextureFormat::Undefined, 64},
    {Kind::Storage, wgpu::ShaderStage::Vertex},
  });
  postLayout_ = gpu::createBindGroupLayout(gpu, "post", {
    {Kind::Uniform, vf, wgpu::TextureViewDimension::e2D, wgpu::TextureFormat::Undefined, sizeof(FrameUniforms)},
    {Kind::Texture, fragment},
    {Kind::Sampler, fragment},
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

  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "pbr", {shaders::k_common, shaders::k_pbr});
    wgpu::ColorTargetState color{};
    color.format = kHdrFormat;
    wgpu::FragmentState fragmentState{};
    fragmentState.module = module;
    fragmentState.entryPoint = "fs_main";
    fragmentState.targetCount = 1;
    fragmentState.targets = &color;
    wgpu::DepthStencilState depth{};
    depth.format = kDepthFormat;
    depth.depthWriteEnabled = wgpu::OptionalBool::True;
    depth.depthCompare = wgpu::CompareFunction::Less;
    wgpu::RenderPipelineDescriptor descriptor{};
    descriptor.label = "pbr";
    descriptor.layout = gpu::createPipelineLayout(gpu, "pbr", {sceneLayout_, lightingLayout_});
    descriptor.vertex.module = module;
    descriptor.vertex.entryPoint = "vs_main";
    descriptor.vertex.bufferCount = 1;
    descriptor.vertex.buffers = &vertexLayout;
    descriptor.fragment = &fragmentState;
    descriptor.depthStencil = &depth;
    descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    descriptor.primitive.cullMode = wgpu::CullMode::Back;
    descriptor.primitive.frontFace = wgpu::FrontFace::CCW;
    pbrPipeline_ = gpu.CreateRenderPipeline(&descriptor);
  }

  {
    const wgpu::ShaderModule module = gpu::createShader(gpu, "shadow", {shaders::k_shadow});
    wgpu::VertexBufferLayout positionLayout{};
    positionLayout.arrayStride = sizeof(Vertex);
    positionLayout.stepMode = wgpu::VertexStepMode::Vertex;
    positionLayout.attributeCount = 1;
    positionLayout.attributes = attributes;
    wgpu::DepthStencilState depth{};
    depth.format = kShadowFormat;
    depth.depthWriteEnabled = wgpu::OptionalBool::True;
    depth.depthCompare = wgpu::CompareFunction::Less;
    depth.depthBias = 2;
    depth.depthBiasSlopeScale = 2.0f;
    wgpu::RenderPipelineDescriptor descriptor{};
    descriptor.label = "shadow";
    descriptor.layout = gpu::createPipelineLayout(gpu, "shadow", {shadowLayout_});
    descriptor.vertex.module = module;
    descriptor.vertex.entryPoint = "vs_shadow";
    descriptor.vertex.bufferCount = 1;
    descriptor.vertex.buffers = &positionLayout;
    descriptor.depthStencil = &depth;
    descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    descriptor.primitive.cullMode = wgpu::CullMode::None;
    shadowPipeline_ = gpu.CreateRenderPipeline(&descriptor);
  }

  const wgpu::ShaderModule post = gpu::createShader(gpu, "post", {shaders::k_common, shaders::k_sky_model, shaders::k_post});
  const wgpu::PipelineLayout postPipelineLayout = gpu::createPipelineLayout(gpu, "post", {postLayout_});
  skyPipeline_ = fullscreenPipeline(gpu, "sky", post, "fs_sky", postPipelineLayout, kHdrFormat, true);
  tonemapPipeline_ = fullscreenPipeline(gpu, "tonemap", post, "fs_tonemap", postPipelineLayout, kLdrFormat, false);
  fxaaPipeline_ = fullscreenPipeline(gpu, "fxaa", post, "fs_fxaa", postPipelineLayout, surfaceFormat_, false);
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
  const uint32_t size = quality == Quality::Low ? 1024 : quality == Quality::High ? 2048 : 4096;
  cascadeCount_ = quality == Quality::Low ? 2 : 4;
  shadowDistance_ = quality == Quality::Low ? 40.0f : quality == Quality::High ? 80.0f : 120.0f;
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
  targets.ldr = gpu::createTexture(gpu, "ldr", width, height, 1, kLdrFormat, usage);
  targets.hdrView = targets.hdr.CreateView();
  targets.depthView = targets.depth.CreateView();
  targets.ldrView = targets.ldr.CreateView();
  targets.groupsDirty = true;
}

void Renderer::uploadMaterials(const wgpu::Device& device, const Scene& scene) {
  std::vector<GpuMaterial> packed;
  packed.reserve(scene.materials().size());
  for (const Material& material : scene.materials()) packed.push_back(applyGlossRule(material));
  if (packed.empty()) packed.push_back(applyGlossRule(Material{}));
  materialBuffer_ = gpu::createBuffer(device, "materials", packed.size() * sizeof(GpuMaterial), wgpu::BufferUsage::Storage, packed.data());
  materialCount_ = static_cast<uint32_t>(packed.size());
  groupsDirty_ = true;
}

wgpu::Buffer Renderer::ensureStorage(const wgpu::Device& device, wgpu::Buffer& buffer, uint64_t& capacity, uint64_t bytes, const char* label) {
  if (bytes > capacity || !buffer) {
    capacity = std::max<uint64_t>(bytes * 2, 64 * sizeof(InstanceData));
    buffer = gpu::createBuffer(device, label, capacity, wgpu::BufferUsage::Storage | wgpu::BufferUsage::CopyDst);
    groupsDirty_ = true;
  }
  return buffer;
}

void Renderer::syncDynamicMeshes(const wgpu::Device& device, const Scene& scene) {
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
    bool casts;
    InstanceData data;
  };
  std::vector<Item> items;
  auto view = const_cast<Scene&>(scene).registry().view<const Transform, const MeshRenderer>();
  for (auto [entity, transform, renderer] : view.each()) {
    if (!renderer.visible || renderer.mesh >= meshes_.size() || meshes_[renderer.mesh].indexCount == 0) continue;
    const uint32_t material = std::min(renderer.material, materialCount_ - 1);
    items.push_back({renderer.mesh, renderer.castsShadow, {transform.matrix(), glm::uvec4(material, renderer.flags, 0, 0)}});
  }
  std::stable_sort(items.begin(), items.end(), [](const Item& a, const Item& b) { return a.mesh < b.mesh; });

  std::vector<InstanceData> all;
  std::vector<InstanceData> casters;
  drawRanges_.clear();
  shadowRanges_.clear();
  for (const Item& item : items) {
    if (drawRanges_.empty() || drawRanges_.back().mesh != item.mesh) drawRanges_.push_back({item.mesh, static_cast<uint32_t>(all.size()), 0});
    drawRanges_.back().count++;
    all.push_back(item.data);
    if (item.casts) {
      if (shadowRanges_.empty() || shadowRanges_.back().mesh != item.mesh) shadowRanges_.push_back({item.mesh, static_cast<uint32_t>(casters.size()), 0});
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
  return renderTo(device, scene, target, main_, device.width(), device.height());
}

RenderStats Renderer::renderOffscreen(const Device& device, const Scene& scene, const wgpu::TextureView& target, uint32_t width, uint32_t height) {
  RenderStats stats = renderTo(device, scene, target, offscreen_, width, height);
  offscreen_ = Targets{};
  return stats;
}

RenderStats Renderer::renderTo(const Device& device, const Scene& scene, const wgpu::TextureView& target, Targets& targets, uint32_t targetWidth, uint32_t targetHeight) {
  const wgpu::Device& gpu = device.device();
  RenderStats stats;
  ensureTargets(gpu, targets, targetWidth, targetHeight);

  const glm::vec3 sunDirection = scene.sun().direction();
  if (lightingDirty_ || glm::length(sunDirection - lastSunDirection_) > 1e-4f) {
    ibl_.update(gpu, sunDirection);
    lastSunDirection_ = sunDirection;
    lightingDirty_ = false;
  }

  syncDynamicMeshes(gpu, scene);
  buildInstances(gpu, scene);

  if (groupsDirty_) {
    sceneGroup_ = gpu::createBindGroup(gpu, "scene", sceneLayout_, {
      gpu::bindBuffer(frameBuffer_), gpu::bindBuffer(instanceBuffer_), gpu::bindBuffer(materialBuffer_),
    });
    shadowGroup_ = gpu::createBindGroup(gpu, "shadow", shadowLayout_, {
      gpu::bindBuffer(cascadeBuffer_, 64), gpu::bindBuffer(shadowInstanceBuffer_),
    });
    lightingGroup_ = gpu::createBindGroup(gpu, "lighting", lightingLayout_, {
      gpu::bindView(shadowArrayView_), gpu::bindSampler(shadowSampler_), gpu::bindView(ibl_.irradianceView()),
      gpu::bindView(ibl_.prefilterView()), gpu::bindView(ibl_.brdfLutView()), gpu::bindSampler(linearClamp_),
    });
    groupsDirty_ = false;
    main_.groupsDirty = true;
    offscreen_.groupsDirty = true;
  }
  if (targets.groupsDirty) {
    targets.skyGroup = gpu::createBindGroup(gpu, "sky", postLayout_, {gpu::bindBuffer(frameBuffer_), gpu::bindView(targets.ldrView), gpu::bindSampler(linearClamp_)});
    targets.tonemapGroup = gpu::createBindGroup(gpu, "tonemap", postLayout_, {gpu::bindBuffer(frameBuffer_), gpu::bindView(targets.hdrView), gpu::bindSampler(linearClamp_)});
    targets.fxaaGroup = gpu::createBindGroup(gpu, "fxaa", postLayout_, {gpu::bindBuffer(frameBuffer_), gpu::bindView(targets.ldrView), gpu::bindSampler(linearClamp_)});
    targets.groupsDirty = false;
  }

  const float aspect = static_cast<float>(targetWidth) / static_cast<float>(std::max(targetHeight, 1u));
  const OrbitCamera& camera = scene.camera();
  const glm::mat4 view = camera.view();
  const glm::mat4 viewProj = camera.projection(aspect) * view;
  const Sun& sun = scene.sun();

  FrameUniforms frame{};
  frame.viewProj = viewProj;
  frame.invViewProj = glm::inverse(viewProj);
  frame.view = view;
  frame.cameraPos = glm::vec4(camera.position(), 0.6f * std::exp2(exposureEv_));
  frame.sunDir = glm::vec4(sunDirection, sun.intensity);
  frame.sunColor = glm::vec4(sun.radianceColor(), 0.0f);
  fitCascades(scene, aspect, frame);
  frame.shadowParams = glm::vec4(static_cast<float>(cascadeCount_), 0.0f, ibl_.prefilterMaxMip(), 0.0004f);
  frame.viewport = glm::vec4(static_cast<float>(targetWidth), static_cast<float>(targetHeight), 1.0f / static_cast<float>(targetWidth),
    1.0f / static_cast<float>(targetHeight));
  frame.lighting = glm::vec4(1.35f, 1.0f, 0.0f, 0.0f);
  gpu.GetQueue().WriteBuffer(frameBuffer_, 0, &frame, sizeof(frame));

  std::array<uint8_t, kCascadeStride * kMaxCascades> cascadeData{};
  for (uint32_t i = 0; i < kMaxCascades; ++i) std::memcpy(cascadeData.data() + i * kCascadeStride, &frame.cascadeViewProj[i], sizeof(glm::mat4));
  gpu.GetQueue().WriteBuffer(cascadeBuffer_, 0, cascadeData.data(), cascadeData.size());

  wgpu::CommandEncoder encoder = gpu.CreateCommandEncoder();

  for (uint32_t cascade = 0; cascade < cascadeCount_; ++cascade) {
    wgpu::RenderPassDepthStencilAttachment depth{};
    depth.view = shadowLayerViews_[cascade];
    depth.depthLoadOp = wgpu::LoadOp::Clear;
    depth.depthStoreOp = wgpu::StoreOp::Store;
    depth.depthClearValue = 1.0f;
    wgpu::RenderPassDescriptor descriptor{};
    descriptor.depthStencilAttachment = &depth;
    wgpu::RenderPassEncoder pass = encoder.BeginRenderPass(&descriptor);
    pass.SetPipeline(shadowPipeline_);
    const uint32_t offset = static_cast<uint32_t>(cascade * kCascadeStride);
    pass.SetBindGroup(0, shadowGroup_, 1, &offset);
    for (const DrawRange& range : shadowRanges_) {
      const GpuMesh& mesh = meshes_[range.mesh];
      pass.SetVertexBuffer(0, mesh.vertices);
      pass.SetIndexBuffer(mesh.indices, wgpu::IndexFormat::Uint32);
      pass.DrawIndexed(mesh.indexCount, range.count, 0, 0, range.first);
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
    depth.depthLoadOp = wgpu::LoadOp::Clear;
    depth.depthStoreOp = wgpu::StoreOp::Store;
    depth.depthClearValue = 1.0f;
    wgpu::RenderPassDescriptor descriptor{};
    descriptor.colorAttachmentCount = 1;
    descriptor.colorAttachments = &color;
    descriptor.depthStencilAttachment = &depth;
    wgpu::RenderPassEncoder pass = encoder.BeginRenderPass(&descriptor);
    pass.SetPipeline(pbrPipeline_);
    pass.SetBindGroup(0, sceneGroup_);
    pass.SetBindGroup(1, lightingGroup_);
    for (const DrawRange& range : drawRanges_) {
      const GpuMesh& mesh = meshes_[range.mesh];
      pass.SetVertexBuffer(0, mesh.vertices);
      pass.SetIndexBuffer(mesh.indices, wgpu::IndexFormat::Uint32);
      pass.DrawIndexed(mesh.indexCount, range.count, 0, 0, range.first);
      stats.draws++;
      stats.triangles += mesh.indexCount / 3 * range.count;
    }
    pass.SetPipeline(skyPipeline_);
    pass.SetBindGroup(0, targets.skyGroup);
    pass.Draw(3);
    stats.draws++;
    pass.End();
  }

  auto fullscreen = [&](const wgpu::TextureView& view, const wgpu::RenderPipeline& pipeline, const wgpu::BindGroup& group) {
    wgpu::RenderPassColorAttachment color{};
    color.view = view;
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
    stats.draws++;
  };
  fullscreen(targets.ldrView, tonemapPipeline_, targets.tonemapGroup);
  fullscreen(target, fxaaPipeline_, targets.fxaaGroup);

  wgpu::CommandBuffer commands = encoder.Finish();
  gpu.GetQueue().Submit(1, &commands);
  return stats;
}

}
