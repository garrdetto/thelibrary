#include "render/Renderer.h"

#include <cstring>

#include "Shaders.inc"
#include "gpu/Gpu.h"

namespace fp {

namespace {

using Kind = gpu::LayoutEntry::Kind;
constexpr wgpu::TextureFormat kHdr = wgpu::TextureFormat::RGBA16Float;
constexpr wgpu::TextureFormat kDepth = wgpu::TextureFormat::Depth32Float;
constexpr uint32_t kMsaa = 4;
constexpr uint32_t kEnvSize = 128, kEnvMips = 8, kIrradianceSize = 16, kSpecularSize = 64, kSpecularMips = 6, kBrdfSize = 128;
constexpr uint64_t kUniformStride = 256;
constexpr uint32_t kDepthViews = 5;  // four cascades and the camera

struct DepthViewUniform { Mat4 viewProj; float time[4]; };
struct EnvUniform { float sun[4]; uint32_t face; float roughness; float size; float pad; };
struct AoUniform { Mat4 invProj, proj; float size[4]; float params[4]; };
struct BloomUniform { float texel[4]; };
struct PostUniform { float exposure, bloomStrength, encodeSrgb, time; };

const gpu::LayoutEntry entry(Kind kind, wgpu::ShaderStage stage, wgpu::TextureViewDimension dim = wgpu::TextureViewDimension::e2D) {
  gpu::LayoutEntry e{};
  e.kind = kind;
  e.visibility = stage;
  e.dimension = dim;
  return e;
}

wgpu::VertexAttribute attr(wgpu::VertexFormat format, uint64_t offset, uint32_t location) {
  wgpu::VertexAttribute a{};
  a.format = format;
  a.offset = offset;
  a.shaderLocation = location;
  return a;
}

wgpu::RenderPassEncoder beginPass(wgpu::CommandEncoder& encoder, const wgpu::TextureView& color, const wgpu::TextureView* resolve,
                                  const wgpu::TextureView* depth, float depthClear, bool clearColor = true) {
  wgpu::RenderPassColorAttachment ca{};
  ca.view = color;
  if (resolve) ca.resolveTarget = *resolve;
  ca.loadOp = clearColor ? wgpu::LoadOp::Clear : wgpu::LoadOp::Load;
  ca.storeOp = resolve ? wgpu::StoreOp::Discard : wgpu::StoreOp::Store;
  ca.clearValue = {0, 0, 0, 1};
  wgpu::RenderPassDepthStencilAttachment da{};
  wgpu::RenderPassDescriptor d{};
  if (color) {
    d.colorAttachmentCount = 1;
    d.colorAttachments = &ca;
  }
  if (depth) {
    da.view = *depth;
    da.depthLoadOp = wgpu::LoadOp::Clear;
    da.depthStoreOp = wgpu::StoreOp::Store;
    da.depthClearValue = depthClear;
    d.depthStencilAttachment = &da;
  }
  return encoder.BeginRenderPass(&d);
}

}

bool Renderer::create(Device& device, std::string& error) {
  device_ = &device;
  gpu_ = device.device();
  queue_ = device.queue();

  linearClamp_ = gpu::createSampler(gpu_, "linear clamp", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge);
  {
    wgpu::SamplerDescriptor d{};
    d.label = "repeat";
    d.addressModeU = d.addressModeV = d.addressModeW = wgpu::AddressMode::Repeat;
    d.magFilter = d.minFilter = wgpu::FilterMode::Linear;
    d.mipmapFilter = wgpu::MipmapFilterMode::Linear;
    d.maxAnisotropy = 8;
    repeat_ = gpu_.CreateSampler(&d);
  }
  shadowCompare_ = gpu::createSampler(gpu_, "shadow", wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge, wgpu::CompareFunction::Less);

  frameBuffer_ = gpu::createBuffer(gpu_, "frame", sizeof(FrameUniforms), wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  const auto& table = materialTable();
  materialBuffer_ = gpu::createBuffer(gpu_, "materials", sizeof(GpuMaterial) * table.size(), wgpu::BufferUsage::Storage, table.data());
  depthViewBuffer_ = gpu::createBuffer(gpu_, "depth views", kUniformStride * kDepthViews, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  envBuffer_ = gpu::createBuffer(gpu_, "env params", kUniformStride * 64, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  aoBuffer_ = gpu::createBuffer(gpu_, "ao params", kUniformStride * 3, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  bloomBuffer_ = gpu::createBuffer(gpu_, "bloom params", kUniformStride * 16, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);
  postBuffer_ = gpu::createBuffer(gpu_, "post params", sizeof(PostUniform), wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst);

  textures_.create(gpu_, device.features());
  {
    // Neutral splat (wild grass) until the world's own arrives.
    splatTex_ = gpu::createTexture(gpu_, "splat", 4, 4, 1, wgpu::TextureFormat::RGBA8Unorm, wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst);
    std::vector<uint8_t> zero(64, 0);
    wgpu::TexelCopyTextureInfo dst{};
    dst.texture = splatTex_;
    wgpu::TexelCopyBufferLayout layout{};
    layout.bytesPerRow = 16;
    layout.rowsPerImage = 4;
    wgpu::Extent3D extent{4, 4, 1};
    queue_.WriteTexture(&dst, zero.data(), zero.size(), &layout, &extent);
    splatView_ = splatTex_.CreateView();
  }

  // IBL targets.
  envTex_ = gpu::createTexture(gpu_, "env", kEnvSize, kEnvSize, 6, kHdr, wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding, kEnvMips);
  envCubeView_ = gpu::createView(envTex_, wgpu::TextureViewDimension::Cube, 0, kEnvMips, 0, 6);
  irradianceTex_ = gpu::createTexture(gpu_, "irradiance", kIrradianceSize, kIrradianceSize, 6, kHdr, wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding);
  irradianceCubeView_ = gpu::createView(irradianceTex_, wgpu::TextureViewDimension::Cube, 0, 1, 0, 6);
  specularTex_ = gpu::createTexture(gpu_, "specular", kSpecularSize, kSpecularSize, 6, kHdr, wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding, kSpecularMips);
  specularCubeView_ = gpu::createView(specularTex_, wgpu::TextureViewDimension::Cube, 0, kSpecularMips, 0, 6);
  brdfTex_ = gpu::createTexture(gpu_, "brdf", kBrdfSize, kBrdfSize, 1, wgpu::TextureFormat::RG16Float, wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding);
  brdfView_ = brdfTex_.CreateView();

  // Layouts.
  const wgpu::ShaderStage F = wgpu::ShaderStage::Fragment, V = wgpu::ShaderStage::Vertex, VF = wgpu::ShaderStage::Vertex | wgpu::ShaderStage::Fragment;
  mainLayout_ = gpu::createBindGroupLayout(gpu_, "main", {
    entry(Kind::Uniform, VF), entry(Kind::Storage, F), entry(Kind::DepthTexture, F, wgpu::TextureViewDimension::e2DArray),
    entry(Kind::ComparisonSampler, F), entry(Kind::Texture, F, wgpu::TextureViewDimension::Cube), entry(Kind::Texture, F, wgpu::TextureViewDimension::Cube),
    entry(Kind::Texture, F), entry(Kind::Sampler, F), entry(Kind::Texture, F), entry(Kind::Texture, F),
    entry(Kind::Texture, F, wgpu::TextureViewDimension::e2DArray), entry(Kind::Texture, F, wgpu::TextureViewDimension::e2DArray), entry(Kind::Sampler, F)});
  {
    gpu::LayoutEntry e = entry(Kind::UniformDynamic, V);
    e.minBindingSize = sizeof(DepthViewUniform);
    depthLayout_ = gpu::createBindGroupLayout(gpu_, "depth", {e});
  }
  {
    gpu::LayoutEntry e = entry(Kind::UniformDynamic, F);
    e.minBindingSize = sizeof(EnvUniform);
    envLayout_ = gpu::createBindGroupLayout(gpu_, "env", {e, entry(Kind::Texture, F, wgpu::TextureViewDimension::Cube), entry(Kind::Sampler, F)});
  }
  aoLayout_ = gpu::createBindGroupLayout(gpu_, "ao", {entry(Kind::UniformDynamic, F), entry(Kind::DepthTexture, F), entry(Kind::UnfilterableTexture, F)});
  bloomLayout_ = gpu::createBindGroupLayout(gpu_, "bloom", {entry(Kind::UniformDynamic, F), entry(Kind::Texture, F), entry(Kind::Sampler, F)});
  postLayout_ = gpu::createBindGroupLayout(gpu_, "post", {entry(Kind::Uniform, F), entry(Kind::UnfilterableTexture, F), entry(Kind::Texture, F), entry(Kind::Sampler, F)});

  // Shader modules.
  using namespace shaders;
  const wgpu::ShaderModule pbr = gpu::createShader(gpu_, "pbr", {k_common, k_sky_model, k_lighting, k_pbr});
  const wgpu::ShaderModule skyM = gpu::createShader(gpu_, "sky", {k_common, k_sky_model, k_lighting, k_fullscreen, k_sky});
  const wgpu::ShaderModule depthM = gpu::createShader(gpu_, "depth", {k_common, k_depth});
  const wgpu::ShaderModule envM = gpu::createShader(gpu_, "env", {k_common, k_sky_model, k_fullscreen, k_env});
  const wgpu::ShaderModule aoM = gpu::createShader(gpu_, "ssao", {k_common, k_fullscreen, k_ssao});
  const wgpu::ShaderModule bloomM = gpu::createShader(gpu_, "bloom", {k_fullscreen, k_bloom});
  const wgpu::ShaderModule postM = gpu::createShader(gpu_, "post", {k_fullscreen, k_post});

  // Vertex layouts.
  static const wgpu::VertexAttribute vertexAttrs[] = {
    attr(wgpu::VertexFormat::Float32x3, 0, 0), attr(wgpu::VertexFormat::Float32x3, 12, 1), attr(wgpu::VertexFormat::Float32x2, 24, 2),
    attr(wgpu::VertexFormat::Unorm8x4, 32, 3), attr(wgpu::VertexFormat::Uint32, 36, 4)};
  static const wgpu::VertexAttribute depthVertexAttrs[] = {attr(wgpu::VertexFormat::Float32x3, 0, 0), attr(wgpu::VertexFormat::Uint32, 36, 4)};
  static const wgpu::VertexAttribute instanceAttrs[] = {
    attr(wgpu::VertexFormat::Float32x4, 0, 5), attr(wgpu::VertexFormat::Float32, 16, 6), attr(wgpu::VertexFormat::Unorm8x4, 20, 7), attr(wgpu::VertexFormat::Float32, 24, 8)};
  static const wgpu::VertexAttribute depthInstanceAttrs[] = {attr(wgpu::VertexFormat::Float32x4, 0, 5), attr(wgpu::VertexFormat::Float32, 16, 6), attr(wgpu::VertexFormat::Float32, 24, 8)};
  auto vbl = [](const wgpu::VertexAttribute* a, size_t n, uint64_t stride, wgpu::VertexStepMode step) {
    wgpu::VertexBufferLayout l{};
    l.arrayStride = stride;
    l.stepMode = step;
    l.attributeCount = n;
    l.attributes = a;
    return l;
  };
  const wgpu::VertexBufferLayout mainBuffers[2] = {vbl(vertexAttrs, 5, sizeof(Vertex), wgpu::VertexStepMode::Vertex), vbl(instanceAttrs, 4, sizeof(Instance), wgpu::VertexStepMode::Instance)};
  const wgpu::VertexBufferLayout depthBuffers[2] = {vbl(depthVertexAttrs, 2, sizeof(Vertex), wgpu::VertexStepMode::Vertex), vbl(depthInstanceAttrs, 3, sizeof(Instance), wgpu::VertexStepMode::Instance)};

  const wgpu::PipelineLayout mainPL = gpu::createPipelineLayout(gpu_, "main", {mainLayout_});
  const wgpu::PipelineLayout depthPL = gpu::createPipelineLayout(gpu_, "depth", {depthLayout_});

  auto meshPipeline = [&](const char* label, const wgpu::ShaderModule& module, const char* vs, const char* fs, const wgpu::PipelineLayout& layout,
                          const wgpu::VertexBufferLayout* buffers, bool instanced, wgpu::TextureFormat color, uint32_t samples, wgpu::CompareFunction compare,
                          bool shadowBias) {
    wgpu::DepthStencilState depth{};
    depth.format = kDepth;
    depth.depthWriteEnabled = true;
    depth.depthCompare = compare;
    if (shadowBias) {
      depth.depthBias = 2;
      depth.depthBiasSlopeScale = 2.0f;
    }
    wgpu::ColorTargetState target{};
    target.format = color;
    wgpu::FragmentState frag{};
    frag.module = module;
    frag.entryPoint = fs;
    frag.targetCount = 1;
    frag.targets = &target;
    wgpu::RenderPipelineDescriptor d{};
    d.label = label;
    d.layout = layout;
    d.vertex.module = module;
    d.vertex.entryPoint = vs;
    d.vertex.bufferCount = instanced ? 2 : 1;
    d.vertex.buffers = buffers;
    if (fs) d.fragment = &frag;
    d.depthStencil = &depth;
    d.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    d.primitive.cullMode = wgpu::CullMode::Back;
    d.primitive.frontFace = wgpu::FrontFace::CCW;
    d.multisample.count = samples;
    return gpu_.CreateRenderPipeline(&d);
  };
  mainStatic_ = meshPipeline("main static", pbr, "vs_static", "fs_main", mainPL, mainBuffers, false, kHdr, kMsaa, wgpu::CompareFunction::Greater, false);
  mainInstanced_ = meshPipeline("main instanced", pbr, "vs_instanced", "fs_main", mainPL, mainBuffers, true, kHdr, kMsaa, wgpu::CompareFunction::Greater, false);
  prepassStatic_ = meshPipeline("prepass static", depthM, "vs_depth_static", nullptr, depthPL, depthBuffers, false, kHdr, 1, wgpu::CompareFunction::Greater, false);
  prepassInstanced_ = meshPipeline("prepass instanced", depthM, "vs_depth_instanced", nullptr, depthPL, depthBuffers, true, kHdr, 1, wgpu::CompareFunction::Greater, false);
  shadowStatic_ = meshPipeline("shadow static", depthM, "vs_depth_static", nullptr, depthPL, depthBuffers, false, kHdr, 1, wgpu::CompareFunction::Less, true);
  shadowInstanced_ = meshPipeline("shadow instanced", depthM, "vs_depth_instanced", nullptr, depthPL, depthBuffers, true, kHdr, 1, wgpu::CompareFunction::Less, true);

  auto fullscreen = [&](const char* label, const wgpu::ShaderModule& module, const char* vs, const char* fs, const wgpu::BindGroupLayout& layout,
                        wgpu::TextureFormat format, bool additive = false, uint32_t samples = 1, bool skyDepth = false) {
    wgpu::BlendState blend{};
    blend.color = {wgpu::BlendOperation::Add, wgpu::BlendFactor::One, wgpu::BlendFactor::One};
    blend.alpha = {wgpu::BlendOperation::Add, wgpu::BlendFactor::One, wgpu::BlendFactor::One};
    wgpu::ColorTargetState target{};
    target.format = format;
    if (additive) target.blend = &blend;
    wgpu::FragmentState frag{};
    frag.module = module;
    frag.entryPoint = fs;
    frag.targetCount = 1;
    frag.targets = &target;
    wgpu::DepthStencilState depth{};
    depth.format = kDepth;
    depth.depthWriteEnabled = false;
    depth.depthCompare = wgpu::CompareFunction::Equal;
    wgpu::RenderPipelineDescriptor d{};
    d.label = label;
    d.layout = gpu::createPipelineLayout(gpu_, label, {layout});
    d.vertex.module = module;
    d.vertex.entryPoint = vs;
    d.fragment = &frag;
    if (skyDepth) d.depthStencil = &depth;
    d.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
    d.multisample.count = samples;
    return gpu_.CreateRenderPipeline(&d);
  };
  sky_pipeline_ = fullscreen("sky", skyM, "vs_sky", "fs_sky", mainLayout_, kHdr, false, kMsaa, true);
  envPipeline_ = fullscreen("env", envM, "vs_fullscreen", "fs_env", envLayout_, kHdr);
  irradiancePipeline_ = fullscreen("irradiance", envM, "vs_fullscreen", "fs_irradiance", envLayout_, kHdr);
  prefilterPipeline_ = fullscreen("prefilter", envM, "vs_fullscreen", "fs_prefilter", envLayout_, kHdr);
  brdfPipeline_ = fullscreen("brdf", envM, "vs_fullscreen", "fs_brdf", envLayout_, wgpu::TextureFormat::RG16Float);
  ssaoPipeline_ = fullscreen("ssao", aoM, "vs_fullscreen", "fs_ssao", aoLayout_, wgpu::TextureFormat::R8Unorm);
  blurPipeline_ = fullscreen("ssao blur", aoM, "vs_fullscreen", "fs_blur", aoLayout_, wgpu::TextureFormat::R8Unorm);
  bloomPrefilter_ = fullscreen("bloom prefilter", bloomM, "vs_fullscreen", "fs_bloom_prefilter", bloomLayout_, kHdr);
  bloomDown_ = fullscreen("bloom down", bloomM, "vs_fullscreen", "fs_bloom_down", bloomLayout_, kHdr);
  bloomUp_ = fullscreen("bloom up", bloomM, "vs_fullscreen", "fs_bloom_up", bloomLayout_, kHdr, true);
  tonemap_ = fullscreen("tonemap", postM, "vs_fullscreen", "fs_tonemap", postLayout_, device.format());

  envGroup_ = gpu::createBindGroup(gpu_, "env", envLayout_, {gpu::bindBuffer(envBuffer_, sizeof(EnvUniform)), gpu::bindView(envCubeView_), gpu::bindSampler(linearClamp_)});
  depthGroup_ = gpu::createBindGroup(gpu_, "depth", depthLayout_, {gpu::bindBuffer(depthViewBuffer_, sizeof(DepthViewUniform))});

  // Procedural prop meshes.
  for (uint32_t k = 0; k < kFirstModelProp; ++k)
    for (int l = 0; l < kPropLods; ++l) {
      if (propLodDistance(PropKind(k), l) <= 0) continue;
      Mesh m;
      buildPropMesh(PropKind(k), l, m);
      props_[k][l] = upload(m, "prop");
    }

  createShadowMap();
  (void)error;
  return true;
}

Renderer::GpuMesh Renderer::upload(const Mesh& mesh, const char* label) {
  GpuMesh g;
  if (mesh.empty()) return g;
  g.vb = gpu::createBuffer(gpu_, label, mesh.vertices.size() * sizeof(Vertex), wgpu::BufferUsage::Vertex, mesh.vertices.data());
  g.ib = gpu::createBuffer(gpu_, label, mesh.indices.size() * sizeof(uint32_t), wgpu::BufferUsage::Index, mesh.indices.data());
  g.indices = uint32_t(mesh.indices.size());
  g.bytes = mesh.vertices.size() * sizeof(Vertex) + mesh.indices.size() * 4;
  return g;
}

void Renderer::uploadChunk(ChunkMesh& cm) {
  if (cm.chunk < 0) return;
  if (size_t(cm.chunk) >= chunks_.size()) chunks_.resize(size_t(cm.chunk) + 1);
  GpuMesh& slot = chunks_[size_t(cm.chunk)][size_t(cm.lod)];
  if (slot.vb) { slot.vb.Destroy(); slot.ib.Destroy(); }
  slot = upload(cm.mesh, "chunk");
}

void Renderer::releaseChunk(int chunk, int lod) {
  if (chunk < 0 || size_t(chunk) >= chunks_.size()) return;
  GpuMesh& slot = chunks_[size_t(chunk)][size_t(lod)];
  if (slot.vb) { slot.vb.Destroy(); slot.ib.Destroy(); }
  slot = GpuMesh{};
}

void Renderer::setPropMesh(PropKind kind, int lod, const Mesh& mesh) {
  GpuMesh& slot = props_[kind][size_t(lod)];
  if (slot.vb) { slot.vb.Destroy(); slot.ib.Destroy(); }
  slot = upload(mesh, "model");
}

void Renderer::setSplat(const std::vector<uint8_t>& rgba, uint32_t size) {
  splatTex_ = gpu::createTexture(gpu_, "splat", size, size, 1, wgpu::TextureFormat::RGBA8Unorm, wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst);
  wgpu::TexelCopyTextureInfo dst{};
  dst.texture = splatTex_;
  wgpu::TexelCopyBufferLayout layout{};
  layout.bytesPerRow = size * 4;
  layout.rowsPerImage = size;
  wgpu::Extent3D extent{size, size, 1};
  queue_.WriteTexture(&dst, rgba.data(), rgba.size(), &layout, &extent);
  splatView_ = splatTex_.CreateView();
  if (hdr_) createBindGroups();
}

bool Renderer::uploadTexture(int32_t layer, bool detail, const uint8_t* data, size_t size, std::string& error) {
  return textures_.upload(queue_, layer, detail, data, size, error);
}

void Renderer::setQuality(Quality q) {
  if (q == quality_ && shadowTex_) return;
  quality_ = q;
  createShadowMap();
  if (hdr_) createBindGroups();
}

void Renderer::createShadowMap() {
  shadowSize_ = quality_ == Quality::Low ? 1024 : quality_ == Quality::High ? 2048 : 4096;
  shadowSize_ = std::min(shadowSize_, device_->maxTexture());
  cascadeCount_ = quality_ == Quality::Low ? 2 : 4;
  shadowDistance_ = quality_ == Quality::Low ? 150.0f : quality_ == Quality::High ? 280.0f : 420.0f;
  shadowTex_ = gpu::createTexture(gpu_, "shadow", shadowSize_, shadowSize_, 4, kDepth, wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::TextureBinding);
  shadowArrayView_ = gpu::createView(shadowTex_, wgpu::TextureViewDimension::e2DArray, 0, 1, 0, 4);
  for (uint32_t i = 0; i < 4; ++i) shadowLayerViews_[i] = gpu::createView(shadowTex_, wgpu::TextureViewDimension::e2D, 0, 1, i, 1);
}

void Renderer::resize(uint32_t width, uint32_t height) {
  if (width == 0 || height == 0) return;
  if (!device_->configure(width, height)) return;
  width = device_->width();
  height = device_->height();
  if (width == width_ && height == height_ && hdr_) return;
  width_ = width;
  height_ = height;
  createTargets();
  createBindGroups();
}

void Renderer::createTargets() {
  auto make = [&](const char* label, wgpu::TextureFormat format, wgpu::TextureUsage usage, uint32_t samples, uint32_t w, uint32_t h, uint32_t mips = 1) {
    wgpu::TextureDescriptor d{};
    d.label = label;
    d.size = {w, h, 1};
    d.format = format;
    d.usage = usage;
    d.sampleCount = samples;
    d.mipLevelCount = mips;
    return gpu_.CreateTexture(&d);
  };
  const wgpu::TextureUsage RA = wgpu::TextureUsage::RenderAttachment, TB = wgpu::TextureUsage::TextureBinding;
  msaaColor_ = make("msaa color", kHdr, RA, kMsaa, width_, height_);
  msaaDepth_ = make("msaa depth", kDepth, RA, kMsaa, width_, height_);
  hdr_ = make("hdr", kHdr, RA | TB, 1, width_, height_);
  prepassDepth_ = make("prepass depth", kDepth, RA | TB, 1, width_, height_);
  const uint32_t aoW = quality_ == Quality::Low ? std::max(1u, width_ / 2) : width_, aoH = quality_ == Quality::Low ? std::max(1u, height_ / 2) : height_;
  aoA_ = make("ao a", wgpu::TextureFormat::R8Unorm, RA | TB, 1, aoW, aoH);
  aoB_ = make("ao b", wgpu::TextureFormat::R8Unorm, RA | TB, 1, aoW, aoH);
  const uint32_t bw = std::max(1u, width_ / 2), bh = std::max(1u, height_ / 2);
  bloomLevels_ = 1;
  while (bloomLevels_ < 6 && (bw >> bloomLevels_) >= 4 && (bh >> bloomLevels_) >= 4) ++bloomLevels_;
  bloom_ = make("bloom", kHdr, RA | TB, 1, bw, bh, bloomLevels_);
  msaaColorView_ = msaaColor_.CreateView();
  msaaDepthView_ = msaaDepth_.CreateView();
  hdrView_ = hdr_.CreateView();
  prepassDepthView_ = prepassDepth_.CreateView();
  aoAView_ = aoA_.CreateView();
  aoBView_ = aoB_.CreateView();
  bloomView_ = gpu::createView(bloom_, wgpu::TextureViewDimension::e2D, 0, 1);
  bloomMips_.clear();
  for (uint32_t i = 0; i < bloomLevels_; ++i) bloomMips_.push_back(gpu::createView(bloom_, wgpu::TextureViewDimension::e2D, i, 1));
}

void Renderer::createBindGroups() {
  mainGroup_ = gpu::createBindGroup(gpu_, "main", mainLayout_, {
    gpu::bindBuffer(frameBuffer_), gpu::bindBuffer(materialBuffer_), gpu::bindView(shadowArrayView_), gpu::bindSampler(shadowCompare_),
    gpu::bindView(irradianceCubeView_), gpu::bindView(specularCubeView_), gpu::bindView(brdfView_), gpu::bindSampler(linearClamp_),
    gpu::bindView(aoAView_), gpu::bindView(splatView_), gpu::bindView(textures_.albedo()), gpu::bindView(textures_.detail()), gpu::bindSampler(repeat_)});
  aoGroup_ = gpu::createBindGroup(gpu_, "ssao", aoLayout_, {gpu::bindBuffer(aoBuffer_, sizeof(AoUniform)), gpu::bindView(prepassDepthView_), gpu::bindView(aoBView_)});
  blurGroupA_ = gpu::createBindGroup(gpu_, "blur a", aoLayout_, {gpu::bindBuffer(aoBuffer_, sizeof(AoUniform)), gpu::bindView(prepassDepthView_), gpu::bindView(aoAView_)});
  blurGroupB_ = gpu::createBindGroup(gpu_, "blur b", aoLayout_, {gpu::bindBuffer(aoBuffer_, sizeof(AoUniform)), gpu::bindView(prepassDepthView_), gpu::bindView(aoBView_)});
  bloomGroups_.clear();
  bloomGroups_.push_back(gpu::createBindGroup(gpu_, "bloom src", bloomLayout_, {gpu::bindBuffer(bloomBuffer_, sizeof(BloomUniform)), gpu::bindView(hdrView_), gpu::bindSampler(linearClamp_)}));
  for (uint32_t i = 0; i < bloomLevels_; ++i)
    bloomGroups_.push_back(gpu::createBindGroup(gpu_, "bloom mip", bloomLayout_, {gpu::bindBuffer(bloomBuffer_, sizeof(BloomUniform)), gpu::bindView(bloomMips_[i]), gpu::bindSampler(linearClamp_)}));
  postGroup_ = gpu::createBindGroup(gpu_, "post", postLayout_, {gpu::bindBuffer(postBuffer_), gpu::bindView(hdrView_), gpu::bindView(bloomView_), gpu::bindSampler(linearClamp_)});
}

void Renderer::renderIbl(wgpu::CommandEncoder& encoder) {
  // Uniform slots: [0..48) faces × passes; written once per regeneration.
  std::vector<uint8_t> data(kUniformStride * 64, 0);
  auto slot = [&](uint32_t index, uint32_t face, float rough, float size) {
    EnvUniform u{{sky_.sunDir.x, sky_.sunDir.y, sky_.sunDir.z, 0}, face, rough, size, 0};
    std::memcpy(&data[index * kUniformStride], &u, sizeof u);
    return uint32_t(index * kUniformStride);
  };
  std::vector<uint32_t> offsets;
  for (uint32_t face = 0; face < 6; ++face) offsets.push_back(slot(face, face, 0, kEnvSize));
  for (uint32_t face = 0; face < 6; ++face)
    for (uint32_t mip = 0; mip < kSpecularMips; ++mip) offsets.push_back(slot(6 + face * kSpecularMips + mip, face, float(mip) / (kSpecularMips - 1), kEnvSize));
  queue_.WriteBuffer(envBuffer_, 0, data.data(), data.size());

  auto facePass = [&](const wgpu::Texture& tex, uint32_t mip, uint32_t face, const wgpu::RenderPipeline& pipeline, uint32_t offset, bool sampleEnv) {
    const wgpu::TextureView view = gpu::createView(tex, wgpu::TextureViewDimension::e2D, mip, 1, face, 1);
    wgpu::RenderPassEncoder pass = beginPass(encoder, view, nullptr, nullptr, 0);
    pass.SetPipeline(pipeline);
    // The env pass itself does not sample the cube, but the layout is shared; bind a group that doesn't alias the target.
    pass.SetBindGroup(0, sampleEnv ? envGroup_ : envSampleGroup_, 1, &offset);
    pass.Draw(3);
    pass.End();
  };
  if (!envSampleGroup_) {
    // Bound while rendering into the env cube itself: samples the (unused) irradiance cube instead.
    envSampleGroup_ = gpu::createBindGroup(gpu_, "env write", envLayout_, {gpu::bindBuffer(envBuffer_, sizeof(EnvUniform)), gpu::bindView(irradianceCubeView_), gpu::bindSampler(linearClamp_)});
  }
  for (uint32_t face = 0; face < 6; ++face)
    for (uint32_t mip = 0; mip < kEnvMips; ++mip) facePass(envTex_, mip, face, envPipeline_, offsets[face], false);
  for (uint32_t face = 0; face < 6; ++face) facePass(irradianceTex_, 0, face, irradiancePipeline_, offsets[face], true);
  for (uint32_t face = 0; face < 6; ++face)
    for (uint32_t mip = 0; mip < kSpecularMips; ++mip) facePass(specularTex_, mip, face, prefilterPipeline_, offsets[6 + face * kSpecularMips + mip], true);
  if (!brdfReady_) {
    wgpu::RenderPassEncoder pass = beginPass(encoder, brdfView_, nullptr, nullptr, 0);
    pass.SetPipeline(brdfPipeline_);
    const uint32_t offset = 0;
    pass.SetBindGroup(0, envGroup_, 1, &offset);
    pass.Draw(3);
    pass.End();
    brdfReady_ = true;
  }
}

void Renderer::computeCascades(const Camera& camera, const Mat4& view, float aspect, FrameUniforms& f, std::array<Mat4, 4>& lightVP, std::array<Frustum, 4>& frusta) {
  const float nearZ = 0.3f, farZ = shadowDistance_;
  float splits[4] = {0, 0, 0, 0};
  for (uint32_t i = 0; i < cascadeCount_; ++i) {
    const float p = float(i + 1) / cascadeCount_;
    const float logS = nearZ * std::pow(farZ / nearZ, p), linS = nearZ + (farZ - nearZ) * p;
    splits[i] = lerp(linS, logS, 0.82f);
  }
  const Mat4 invView = view.inverse();
  const float tanY = std::tan(camera.fovY * 0.5f), tanX = tanY * aspect;
  const Vec3 l = sky_.sunDir;
  const Vec3 up = std::fabs(l.y) > 0.99f ? Vec3{1, 0, 0} : Vec3{0, 1, 0};
  const Mat4 lightRot = Mat4::lookAt({0, 0, 0}, -l, up);
  float prev = nearZ;
  for (uint32_t i = 0; i < 4; ++i) {
    if (i >= cascadeCount_) { f.cascades[i] = Mat4{}; continue; }
    const float n = prev, fz = splits[i];
    prev = fz;
    // Bounding sphere of the frustum slice (stable size across rotations).
    const float mid = (n + fz) * 0.5f;
    const Vec3 centreView{0, 0, -mid};
    Vec3 corners[8];
    int k = 0;
    for (float z : {n, fz})
      for (float sy : {-1.0f, 1.0f})
        for (float sx : {-1.0f, 1.0f}) corners[k++] = Vec3{sx * tanX * z, sy * tanY * z, -z};
    float radius = 0;
    for (const Vec3& c : corners) radius = std::max(radius, length(c - centreView));
    radius = std::ceil(radius * 16.0f) / 16.0f;
    Vec3 centre = invView.point(centreView);
    // Snap the centre to whole shadow texels in light space so the cascade doesn't shimmer as the camera moves.
    const float texel = 2 * radius / shadowSize_;
    Vec3 ls = lightRot.point(centre);
    ls.x = std::floor(ls.x / texel) * texel;
    ls.y = std::floor(ls.y / texel) * texel;
    centre = lightRot.inverse().point(ls);
    const float back = 320.0f;
    const Mat4 lv = Mat4::lookAt(centre + l * (radius + back), centre, up);
    const Mat4 lp = Mat4::ortho(-radius, radius, -radius, radius, 0.5f, 2 * radius + back);
    lightVP[i] = lp * lv;
    frusta[i] = Frustum::fromViewProj(lightVP[i], false);
    f.cascades[i] = lightVP[i];
    f.splits[i] = fz;
    f.cascadeTexel[i] = texel;
  }
}

void Renderer::render(const StreamWorld& world, const Camera& camera, float time) {
  if (!hdr_ || !mainGroup_) return;
  stats_ = RenderStats{};
  const float aspect = float(width_) / float(height_);
  const Vec3 eye = camera.position;
  const Mat4 view = Mat4::lookAt(eye, eye + camera.forward(), {0, 1, 0});
  const Mat4 proj = Mat4::perspectiveReverseZ(camera.fovY, aspect, 0.15f, 6000.0f);
  const Mat4 viewProj = proj * view;
  const Frustum frustum = Frustum::fromViewProj(viewProj, true);

  FrameUniforms f{};
  f.viewProj = viewProj;
  f.view = view;
  f.proj = proj;
  f.invViewProj = viewProj.inverse();
  f.invProj = proj.inverse();
  std::array<Mat4, 4> lightVP{};
  std::array<Frustum, 4> lightFrusta{};
  computeCascades(camera, view, aspect, f, lightVP, lightFrusta);
  auto set4 = [](float* dst, float a, float b, float c, float d) { dst[0] = a; dst[1] = b; dst[2] = c; dst[3] = d; };
  set4(f.cameraPos, eye.x, eye.y, eye.z, time);
  set4(f.sunDir, sky_.sunDir.x, sky_.sunDir.y, sky_.sunDir.z, sky_.sunIlluminance);
  set4(f.sunColor, sky_.sunColor.x, sky_.sunColor.y, sky_.sunColor.z, sky_.exposure);
  set4(f.fog, sky_.fogDensity, 0.012f, 0.0f, 0.92f);
  set4(f.fogColor, sky_.fogColor.x, sky_.fogColor.y, sky_.fogColor.z, 0.35f);
  set4(f.screen, float(width_), float(height_), 1.0f / width_, 1.0f / height_);
  set4(f.params, float(cascadeCount_), 0, 1.0f, sky_.night);
  set4(f.ambient, sky_.ambient.x, sky_.ambient.y, sky_.ambient.z, 1.0f);
  f.texReady[0] = textures_.readyAlbedo();
  f.texReady[1] = textures_.readyDetail();
  f.texReady[2] = uint32_t(textures_.format());
  f.texReady[3] = vertexSplat_ ? 1u : 0u;
  queue_.WriteBuffer(frameBuffer_, 0, &f, sizeof f);

  // Depth views: cascades 0..3, camera 4.
  {
    std::vector<uint8_t> data(kUniformStride * kDepthViews, 0);
    for (uint32_t i = 0; i < kDepthViews; ++i) {
      DepthViewUniform u{i < 4 ? lightVP[i] : viewProj, {time, 0, 0, 0}};
      std::memcpy(&data[i * kUniformStride], &u, sizeof u);
    }
    queue_.WriteBuffer(depthViewBuffer_, 0, data.data(), data.size());
  }

  // Visible chunks (camera) and shadow casters (per cascade), each at its level of detail.
  std::vector<const GpuMesh*> camDraws;
  std::array<std::vector<const GpuMesh*>, 4> shadowDraws;
  std::vector<const Chunk*> propChunks;
  for (const Chunk& c : world.chunks()) {
    if (size_t(c.id) >= chunks_.size()) continue;
    const int lod = world.drawLod(c, eye);
    if (lod < 0) continue;
    const GpuMesh& mesh = chunks_[size_t(c.id)][size_t(lod)];
    if (!mesh.vb) continue;
    const bool visible = frustum.intersects(c.bounds);
    if (visible) { camDraws.push_back(&mesh); stats_.chunksDrawn++; }
    for (uint32_t i = 0; i < cascadeCount_; ++i) {
      if (!lightFrusta[i].intersects(c.bounds)) continue;
      // Far cascades cast with the coarsest ready level.
      const GpuMesh* caster = &mesh;
      if (i >= 2) for (int l = kLods - 1; l > lod; --l) if (chunks_[size_t(c.id)][size_t(l)].vb) { caster = &chunks_[size_t(c.id)][size_t(l)]; break; }
      shadowDraws[i].push_back(caster);
    }
    const float dx = std::max({c.x0 - eye.x, 0.0f, eye.x - (c.x0 + c.size)}), dz = std::max({c.z0 - eye.z, 0.0f, eye.z - (c.z0 + c.size)});
    if (visible || dx * dx + dz * dz < 120.0f * 120.0f) propChunks.push_back(&c);
  }

  // Instances: one contiguous run per prop kind and level of detail.
  struct Run { uint32_t kind, lod, first, count; };
  std::vector<Run> runs;
  instanceScratch_.clear();
  for (uint32_t k = 0; k < PropCount; ++k) {
    const float d0 = propLodDistance(PropKind(k), 0), d1 = propLodDistance(PropKind(k), 1), d2 = propLodDistance(PropKind(k), 2);
    const float far = std::max({d0, d1, d2});
    std::array<std::vector<Instance>, kPropLods> byLod;
    for (const Chunk* c : propChunks)
      for (const Instance& inst : c->props[k]) {
        const float dx = inst.x - eye.x, dz = inst.z - eye.z;
        const float d = std::sqrt(dx * dx + dz * dz);
        if (d > far) continue;
        int lod = d < d0 ? 0 : (d1 > 0 && d < d1) ? 1 : 2;
        if (k >= kFirstModelProp) lod = 0;
        while (lod > 0 && !props_[k][size_t(lod)].vb) --lod;
        if (!props_[k][size_t(lod)].vb) continue;
        byLod[size_t(lod)].push_back(inst);
      }
    for (int l = 0; l < kPropLods; ++l) {
      if (byLod[size_t(l)].empty()) continue;
      runs.push_back({k, uint32_t(l), uint32_t(instanceScratch_.size()), uint32_t(byLod[size_t(l)].size())});
      instanceScratch_.insert(instanceScratch_.end(), byLod[size_t(l)].begin(), byLod[size_t(l)].end());
    }
  }
  const uint64_t instBytes = std::max<uint64_t>(64, instanceScratch_.size() * sizeof(Instance));
  if (instBytes > instanceCapacity_) {
    instanceCapacity_ = std::max<uint64_t>(instBytes * 3 / 2, 1 << 20);
    instanceBuffer_ = gpu::createBuffer(gpu_, "instances", instanceCapacity_, wgpu::BufferUsage::Vertex | wgpu::BufferUsage::CopyDst);
  }
  if (!instanceScratch_.empty()) queue_.WriteBuffer(instanceBuffer_, 0, instanceScratch_.data(), instanceScratch_.size() * sizeof(Instance));
  stats_.instances = uint32_t(instanceScratch_.size());

  wgpu::CommandEncoder encoder = gpu_.CreateCommandEncoder();
  if (iblDirty_) {
    renderIbl(encoder);
    iblDirty_ = false;
  }

  auto drawStatic = [&](wgpu::RenderPassEncoder& pass, const std::vector<const GpuMesh*>& list) {
    for (const GpuMesh* m : list) {
      pass.SetVertexBuffer(0, m->vb);
      pass.SetIndexBuffer(m->ib, wgpu::IndexFormat::Uint32);
      pass.DrawIndexed(m->indices);
      stats_.draws++;
      stats_.triangles += m->indices / 3;
    }
  };
  auto drawInstances = [&](wgpu::RenderPassEncoder& pass, bool shadowPass) {
    for (const Run& r : runs) {
      if (shadowPass && (r.kind == PropFence || r.kind == PropMailbox || r.kind == PropHydrant)) continue;
      const GpuMesh& m = props_[r.kind][r.lod];
      pass.SetVertexBuffer(0, m.vb);
      pass.SetVertexBuffer(1, instanceBuffer_, uint64_t(r.first) * sizeof(Instance), uint64_t(r.count) * sizeof(Instance));
      pass.SetIndexBuffer(m.ib, wgpu::IndexFormat::Uint32);
      pass.DrawIndexed(m.indices, r.count);
      stats_.draws++;
      stats_.triangles += m.indices / 3 * r.count;
    }
  };

  // 1. Shadow cascades.
  for (uint32_t i = 0; i < cascadeCount_ && sky_.sunDir.y > -0.05f; ++i) {
    wgpu::TextureView none;
    wgpu::RenderPassEncoder pass = beginPass(encoder, none, nullptr, &shadowLayerViews_[i], 1.0f);
    const uint32_t offset = uint32_t(i * kUniformStride);
    pass.SetBindGroup(0, depthGroup_, 1, &offset);
    pass.SetPipeline(shadowStatic_);
    drawStatic(pass, shadowDraws[i]);
    if (i < 3) {
      pass.SetPipeline(shadowInstanced_);
      drawInstances(pass, true);
    }
    pass.End();
  }

  // 2. Depth prepass for SSAO.
  {
    wgpu::TextureView none;
    wgpu::RenderPassEncoder pass = beginPass(encoder, none, nullptr, &prepassDepthView_, 0.0f);
    const uint32_t offset = uint32_t(4 * kUniformStride);
    pass.SetBindGroup(0, depthGroup_, 1, &offset);
    pass.SetPipeline(prepassStatic_);
    drawStatic(pass, camDraws);
    pass.SetPipeline(prepassInstanced_);
    drawInstances(pass, false);
    pass.End();
  }

  // 3. SSAO and its two blur passes.
  {
    const uint32_t aoW = quality_ == Quality::Low ? std::max(1u, width_ / 2) : width_, aoH = quality_ == Quality::Low ? std::max(1u, height_ / 2) : height_;
    std::vector<uint8_t> data(kUniformStride * 3, 0);
    for (uint32_t i = 0; i < 3; ++i) {
      AoUniform u{f.invProj, proj, {float(aoW), float(aoH), 1.0f / aoW, 1.0f / aoH}, {0.9f, 1.15f, i == 1 ? 1.0f : 0.0f, i == 2 ? 1.0f : 0.0f}};
      std::memcpy(&data[i * kUniformStride], &u, sizeof u);
    }
    queue_.WriteBuffer(aoBuffer_, 0, data.data(), data.size());
    // SSAO writes A, a horizontal blur writes B, a vertical blur writes A again; the main pass samples A.
    {
      wgpu::RenderPassEncoder pass = beginPass(encoder, aoAView_, nullptr, nullptr, 0);
      pass.SetPipeline(ssaoPipeline_);
      const uint32_t off = 0;
      pass.SetBindGroup(0, blurGroupB_, 1, &off);
      pass.Draw(3);
      pass.End();
    }
    {
      wgpu::RenderPassEncoder pass = beginPass(encoder, aoBView_, nullptr, nullptr, 0);
      pass.SetPipeline(blurPipeline_);
      const uint32_t off = uint32_t(kUniformStride);
      pass.SetBindGroup(0, blurGroupA_, 1, &off);
      pass.Draw(3);
      pass.End();
    }
    {
      wgpu::RenderPassEncoder pass = beginPass(encoder, aoAView_, nullptr, nullptr, 0);
      pass.SetPipeline(blurPipeline_);
      const uint32_t off = uint32_t(2 * kUniformStride);
      pass.SetBindGroup(0, blurGroupB_, 1, &off);
      pass.Draw(3);
      pass.End();
    }
  }

  // 4. Main forward pass (4× MSAA, resolved into the HDR target), then the sky where nothing was drawn.
  {
    wgpu::RenderPassEncoder pass = beginPass(encoder, msaaColorView_, &hdrView_, &msaaDepthView_, 0.0f);
    pass.SetBindGroup(0, mainGroup_);
    pass.SetPipeline(mainStatic_);
    drawStatic(pass, camDraws);
    pass.SetPipeline(mainInstanced_);
    drawInstances(pass, false);
    pass.SetPipeline(sky_pipeline_);
    pass.Draw(3);
    pass.End();
  }

  // 5. Bloom.
  {
    std::vector<uint8_t> data(kUniformStride * 16, 0);
    const uint32_t bw = std::max(1u, width_ / 2), bh = std::max(1u, height_ / 2);
    auto put = [&](uint32_t slot, float tx, float ty) {
      BloomUniform u{{tx, ty, 2.2f, 1.2f}};
      std::memcpy(&data[slot * kUniformStride], &u, sizeof u);
    };
    put(0, 1.0f / width_, 1.0f / height_);
    for (uint32_t i = 0; i < bloomLevels_; ++i) put(1 + i, 1.0f / std::max(1u, bw >> i), 1.0f / std::max(1u, bh >> i));
    queue_.WriteBuffer(bloomBuffer_, 0, data.data(), data.size());
    auto pass = [&](const wgpu::TextureView& target, const wgpu::RenderPipeline& pipeline, const wgpu::BindGroup& group, uint32_t slot, bool clear) {
      wgpu::RenderPassEncoder p = beginPass(encoder, target, nullptr, nullptr, 0, clear);
      p.SetPipeline(pipeline);
      const uint32_t off = uint32_t(slot * kUniformStride);
      p.SetBindGroup(0, group, 1, &off);
      p.Draw(3);
      p.End();
    };
    pass(bloomMips_[0], bloomPrefilter_, bloomGroups_[0], 0, true);
    for (uint32_t i = 1; i < bloomLevels_; ++i) pass(bloomMips_[i], bloomDown_, bloomGroups_[i], i, true);
    for (uint32_t i = bloomLevels_ - 1; i > 0; --i) pass(bloomMips_[i - 1], bloomUp_, bloomGroups_[i + 1], i + 1, false);
  }

  // 6. Tone mapping into the canvas.
  wgpu::TextureView swap;
  if (device_->acquire(swap)) {
    const bool srgbTarget = device_->format() == wgpu::TextureFormat::BGRA8UnormSrgb || device_->format() == wgpu::TextureFormat::RGBA8UnormSrgb;
    PostUniform pu{sky_.exposure, 0.045f, srgbTarget ? 0.0f : 1.0f, time};
    queue_.WriteBuffer(postBuffer_, 0, &pu, sizeof pu);
    wgpu::RenderPassEncoder pass = beginPass(encoder, swap, nullptr, nullptr, 0);
    pass.SetPipeline(tonemap_);
    pass.SetBindGroup(0, postGroup_);
    pass.Draw(3);
    pass.End();
  }
  wgpu::CommandBuffer commands = encoder.Finish();
  queue_.Submit(1, &commands);

  for (const auto& lods : chunks_) for (const GpuMesh& m : lods) if (m.vb) { stats_.gpuMeshes++; stats_.gpuBytes += m.bytes; }
}

}
