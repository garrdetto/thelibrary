#include "gpu.h"
#include <cstdio>
#include <cstdlib>
#include <algorithm>
#include <memory>

extern "C" {
void qjs_load_qtx(const char* url, WGPUDevice dev, int srgb, void (*cb)(WGPUTexture, int, int, int, int, void*), void* user);
void qjs_fetch(const char* url, void (*cb)(uint8_t*, int, void*), void* user);
void qjs_hook_errors(WGPUDevice d);
}

namespace gpu {

wgpu::Instance instance;
wgpu::Device device;
wgpu::Queue queue;
static int g_pending = 0;

static void (*g_onReady)() = nullptr;
static wgpu::Adapter g_adapter;

void init(void (*onReady)()) {
    g_onReady = onReady;
    instance = wgpu::CreateInstance(nullptr);   // must outlive the device
    wgpu::RequestAdapterOptions opts{.powerPreference = wgpu::PowerPreference::HighPerformance};
    instance.RequestAdapter(&opts, wgpu::CallbackMode::AllowSpontaneous,
        [](wgpu::RequestAdapterStatus st, wgpu::Adapter a, wgpu::StringView msg) {
            if (st != wgpu::RequestAdapterStatus::Success) {
                printf("RequestAdapter failed: %.*s\n", (int)msg.length, msg.data);
                return;
            }
            g_adapter = a;
            std::vector<wgpu::FeatureName> feats;
            for (auto f : {wgpu::FeatureName::TextureCompressionBC, wgpu::FeatureName::Float32Filterable,
                           wgpu::FeatureName::RG11B10UfloatRenderable})
                if (a.HasFeature(f)) feats.push_back(f);
            wgpu::Limits supported;
            a.GetLimits(&supported);
            wgpu::Limits req;
            req.maxTextureDimension2D = std::min<uint32_t>(8192, supported.maxTextureDimension2D);
            req.maxTextureArrayLayers = std::min<uint32_t>(256, supported.maxTextureArrayLayers);
            req.maxColorAttachmentBytesPerSample = std::min<uint32_t>(64, supported.maxColorAttachmentBytesPerSample);
            wgpu::DeviceDescriptor dd{};
            dd.requiredFeatureCount = feats.size();
            dd.requiredFeatures = feats.data();
            dd.requiredLimits = &req;
            dd.SetDeviceLostCallback(wgpu::CallbackMode::AllowSpontaneous,
                [](const wgpu::Device&, wgpu::DeviceLostReason r, wgpu::StringView m) {
                    printf("device lost (%d): %.*s\n", (int)r, (int)m.length, m.data);
                });
            dd.SetUncapturedErrorCallback([](const wgpu::Device&, wgpu::ErrorType t, wgpu::StringView m) {
                printf("WebGPU error (%d): %.*s\n", (int)t, (int)m.length, m.data);
            });
            a.RequestDevice(&dd, wgpu::CallbackMode::AllowSpontaneous,
                [](wgpu::RequestDeviceStatus st, wgpu::Device d, wgpu::StringView msg) {
                    if (st != wgpu::RequestDeviceStatus::Success) {
                        printf("RequestDevice failed: %.*s\n", (int)msg.length, msg.data);
                        return;
                    }
                    device = d;
                    queue = device.GetQueue();
                    qjs_hook_errors(device.Get());
                    g_onReady();
                });
        });
}

wgpu::ShaderModule shader(const char* label, const char* code) {
    wgpu::ShaderSourceWGSL src;
    src.code = code;
    wgpu::ShaderModuleDescriptor d{.nextInChain = &src, .label = label};
    return device.CreateShaderModule(&d);
}

wgpu::Buffer buffer(uint64_t size, wgpu::BufferUsage usage, const char* label) {
    wgpu::BufferDescriptor d{.label = label, .usage = usage, .size = (size + 3) & ~3ull};
    return device.CreateBuffer(&d);
}

wgpu::Texture texture(uint32_t w, uint32_t h, wgpu::TextureFormat fmt, wgpu::TextureUsage usage, uint32_t mips,
                      uint32_t layers, const char* label) {
    wgpu::TextureDescriptor d{.label = label, .usage = usage, .size = {w, h, layers}, .format = fmt, .mipLevelCount = mips};
    return device.CreateTexture(&d);
}

wgpu::TextureView view(const wgpu::Texture& t, wgpu::TextureViewDimension dim, uint32_t baseMip, uint32_t mipCount,
                       uint32_t baseLayer, uint32_t layerCount) {
    wgpu::TextureViewDescriptor d{.dimension = dim, .baseMipLevel = baseMip, .mipLevelCount = mipCount,
                                  .baseArrayLayer = baseLayer, .arrayLayerCount = layerCount};
    return t.CreateView(&d);
}

wgpu::Sampler sampler(wgpu::FilterMode f, wgpu::AddressMode a, float aniso, wgpu::CompareFunction cmp) {
    wgpu::SamplerDescriptor d{.addressModeU = a, .addressModeV = a, .addressModeW = a, .magFilter = f, .minFilter = f,
                              .mipmapFilter = f == wgpu::FilterMode::Linear ? wgpu::MipmapFilterMode::Linear
                                                                            : wgpu::MipmapFilterMode::Nearest,
                              .compare = cmp, .maxAnisotropy = (uint16_t)aniso};
    return device.CreateSampler(&d);
}

wgpu::BindGroupLayout bgl(std::initializer_list<LE> entries, const char* label) {
    std::vector<wgpu::BindGroupLayoutEntry> es;
    for (const LE& e : entries) {
        wgpu::BindGroupLayoutEntry x{.binding = e.binding, .visibility = e.vis};
        switch (e.kind) {
            case B::Uniform: x.buffer.type = wgpu::BufferBindingType::Uniform; break;
            case B::UniformDyn: x.buffer.type = wgpu::BufferBindingType::Uniform; x.buffer.hasDynamicOffset = true; break;
            case B::Storage: x.buffer.type = wgpu::BufferBindingType::ReadOnlyStorage; break;
            case B::StorageRW: x.buffer.type = wgpu::BufferBindingType::Storage; break;
            case B::Tex2D: x.texture.sampleType = wgpu::TextureSampleType::Float; break;
            case B::Tex2DArray:
                x.texture.sampleType = wgpu::TextureSampleType::Float;
                x.texture.viewDimension = wgpu::TextureViewDimension::e2DArray; break;
            case B::TexDepth: x.texture.sampleType = wgpu::TextureSampleType::Depth; break;
            case B::TexDepthArray:
                x.texture.sampleType = wgpu::TextureSampleType::Depth;
                x.texture.viewDimension = wgpu::TextureViewDimension::e2DArray; break;
            case B::TexUnfilt: x.texture.sampleType = wgpu::TextureSampleType::UnfilterableFloat; break;
            case B::Samp: x.sampler.type = wgpu::SamplerBindingType::Filtering; break;
            case B::SampCmp: x.sampler.type = wgpu::SamplerBindingType::Comparison; break;
            case B::SampNonFilt: x.sampler.type = wgpu::SamplerBindingType::NonFiltering; break;
        }
        es.push_back(x);
    }
    wgpu::BindGroupLayoutDescriptor d{.label = label, .entryCount = es.size(), .entries = es.data()};
    return device.CreateBindGroupLayout(&d);
}

wgpu::BindGroup bindGroup(const wgpu::BindGroupLayout& l, std::initializer_list<GE> entries, const char* label) {
    std::vector<wgpu::BindGroupEntry> es;
    for (const GE& e : entries) {
        wgpu::BindGroupEntry x{.binding = e.binding};
        if (e.buf) { x.buffer = e.buf; x.offset = e.offset; x.size = e.size ? e.size : wgpu::kWholeSize; }
        if (e.tv) x.textureView = e.tv;
        if (e.smp) x.sampler = e.smp;
        es.push_back(x);
    }
    wgpu::BindGroupDescriptor d{.label = label, .layout = l, .entryCount = es.size(), .entries = es.data()};
    return device.CreateBindGroup(&d);
}

wgpu::PipelineLayout pipelineLayout(std::initializer_list<wgpu::BindGroupLayout> layouts) {
    std::vector<wgpu::BindGroupLayout> v(layouts);
    wgpu::PipelineLayoutDescriptor d{.bindGroupLayoutCount = v.size(), .bindGroupLayouts = v.data()};
    return device.CreatePipelineLayout(&d);
}

wgpu::RenderPipeline pipeline(const PipelineDesc& p) {
    std::vector<wgpu::VertexAttribute> attrs;
    for (const VA& a : p.attrs) attrs.push_back({.format = a.fmt, .offset = a.offset, .shaderLocation = a.location});
    wgpu::VertexBufferLayout vbl{.stepMode = wgpu::VertexStepMode::Vertex, .arrayStride = p.stride,
                                 .attributeCount = attrs.size(), .attributes = attrs.data()};
    wgpu::BlendState add{.color = {.operation = wgpu::BlendOperation::Add, .srcFactor = wgpu::BlendFactor::One,
                                   .dstFactor = wgpu::BlendFactor::One},
                         .alpha = {.operation = wgpu::BlendOperation::Add, .srcFactor = wgpu::BlendFactor::One,
                                   .dstFactor = wgpu::BlendFactor::One}};
    std::vector<wgpu::ColorTargetState> targets;
    for (size_t i = 0; i < p.colors.size(); ++i) {
        wgpu::ColorTargetState t{.format = p.colors[i]};
        if (i < p.additive.size() && p.additive[i]) t.blend = &add;
        targets.push_back(t);
    }
    wgpu::FragmentState fs{.module = p.module, .entryPoint = p.fs, .targetCount = targets.size(), .targets = targets.data()};
    wgpu::DepthStencilState ds{.format = p.depth,
                               .depthWriteEnabled = p.depthWrite ? wgpu::OptionalBool::True : wgpu::OptionalBool::False,
                               .depthCompare = p.depthCmp, .depthBias = p.depthBias,
                               .depthBiasSlopeScale = p.slopeBias, .depthBiasClamp = p.biasClamp};
    wgpu::RenderPipelineDescriptor d{
        .label = p.label, .layout = p.layout,
        .vertex = {.module = p.module, .entryPoint = p.vs, .bufferCount = p.stride ? 1u : 0u, .buffers = &vbl},
        .primitive = {.topology = wgpu::PrimitiveTopology::TriangleList, .frontFace = wgpu::FrontFace::CCW,
                      .cullMode = p.cull, .unclippedDepth = p.unclippedDepth},
        .depthStencil = p.depth != wgpu::TextureFormat::Undefined ? &ds : nullptr,
        .fragment = p.fs ? &fs : nullptr};
    return device.CreateRenderPipeline(&d);
}

// ---------------- streaming ----------------
struct TexReq { std::function<void(LoadedTexture)> done; };
struct BytesReq { std::function<void(const uint8_t*, size_t)> done; };

void loadTexture(const std::string& url, bool srgb, std::function<void(LoadedTexture)> done) {
    ++g_pending;
    auto* r = new TexReq{std::move(done)};
    qjs_load_qtx(url.c_str(), device.Get(), srgb ? 1 : 0,
        [](WGPUTexture t, int w, int h, int layers, int mips, void* u) {
            std::unique_ptr<TexReq> req((TexReq*)u);
            --g_pending;
            LoadedTexture lt;
            if (t) { lt.tex = wgpu::Texture::Acquire(t); lt.w = w; lt.h = h; lt.layers = layers; lt.mips = mips; }
            req->done(lt);
        }, r);
}

void fetchBytes(const std::string& url, std::function<void(const uint8_t*, size_t)> done) {
    ++g_pending;
    auto* r = new BytesReq{std::move(done)};
    qjs_fetch(url.c_str(), [](uint8_t* p, int n, void* u) {
        std::unique_ptr<BytesReq> req((BytesReq*)u);
        --g_pending;
        req->done(p, (size_t)n);
        free(p);
    }, r);
}

int pendingLoads() { return g_pending; }

static wgpu::TextureView solid(uint32_t rgba) {
    auto t = texture(1, 1, wgpu::TextureFormat::RGBA8Unorm,
                     wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst);
    wgpu::TexelCopyTextureInfo dst{.texture = t};
    wgpu::TexelCopyBufferLayout lay{.bytesPerRow = 4, .rowsPerImage = 1};
    wgpu::Extent3D ext{1, 1, 1};
    queue.WriteTexture(&dst, &rgba, 4, &lay, &ext);
    return t.CreateView();
}
wgpu::TextureView whiteTex() { static auto v = solid(0xffffffffu); return v; }
wgpu::TextureView flatNormalTex() { static auto v = solid(0xffff8080u); return v; }

}  // namespace gpu
