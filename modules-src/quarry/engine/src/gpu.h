// Thin helpers over WebGPU (Dawn C++ API) used by every render system.
#pragma once
#include <webgpu/webgpu_cpp.h>
#include <glm/glm.hpp>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <string>
#include <vector>

namespace gpu {

extern wgpu::Instance instance;
extern wgpu::Device device;
extern wgpu::Queue queue;

// Requests adapter + device (BC compression, float32-filterable) and calls onReady when the device exists.
void init(void (*onReady)());

wgpu::ShaderModule shader(const char* label, const char* code);
wgpu::Buffer buffer(uint64_t size, wgpu::BufferUsage usage, const char* label = nullptr);
wgpu::Texture texture(uint32_t w, uint32_t h, wgpu::TextureFormat fmt, wgpu::TextureUsage usage,
                      uint32_t mips = 1, uint32_t layers = 1, const char* label = nullptr);
wgpu::TextureView view(const wgpu::Texture& t, wgpu::TextureViewDimension dim = wgpu::TextureViewDimension::e2D,
                       uint32_t baseMip = 0, uint32_t mipCount = 1, uint32_t baseLayer = 0, uint32_t layerCount = 1);
wgpu::Sampler sampler(wgpu::FilterMode filter, wgpu::AddressMode address, float maxAniso = 1,
                      wgpu::CompareFunction compare = wgpu::CompareFunction::Undefined);

// ---- bind group layout description ----
enum class B {
    Uniform, UniformDyn, Storage, StorageRW,
    Tex2D, Tex2DArray, TexDepth, TexDepthArray, TexUnfilt,
    Samp, SampCmp, SampNonFilt,
};
struct LE { uint32_t binding; B kind; wgpu::ShaderStage vis = wgpu::ShaderStage::Fragment; };
wgpu::BindGroupLayout bgl(std::initializer_list<LE> entries, const char* label = nullptr);

struct GE {  // bind group entry: exactly one of buffer/view/sampler set
    uint32_t binding;
    wgpu::Buffer buf = nullptr; uint64_t size = 0; uint64_t offset = 0;
    wgpu::TextureView tv = nullptr;
    wgpu::Sampler smp = nullptr;
    GE(uint32_t b, wgpu::Buffer bb, uint64_t sz = 0, uint64_t off = 0) : binding(b), buf(bb), size(sz), offset(off) {}
    GE(uint32_t b, wgpu::TextureView v) : binding(b), tv(v) {}
    GE(uint32_t b, wgpu::Sampler s) : binding(b), smp(s) {}
};
wgpu::BindGroup bindGroup(const wgpu::BindGroupLayout& l, std::initializer_list<GE> entries, const char* label = nullptr);
wgpu::PipelineLayout pipelineLayout(std::initializer_list<wgpu::BindGroupLayout> layouts);

// ---- render pipeline builder ----
struct VA { wgpu::VertexFormat fmt; uint32_t offset; uint32_t location; };
struct PipelineDesc {
    const char* label = nullptr;
    wgpu::ShaderModule module;
    const char* vs = "vs";
    const char* fs = "fs";            // nullptr = depth only
    wgpu::PipelineLayout layout;
    uint32_t stride = 0;              // 0 = no vertex buffer
    std::vector<VA> attrs;
    std::vector<wgpu::TextureFormat> colors;
    std::vector<bool> additive;       // per colour target
    wgpu::TextureFormat depth = wgpu::TextureFormat::Undefined;
    wgpu::CompareFunction depthCmp = wgpu::CompareFunction::Greater;  // reversed-Z
    bool depthWrite = true;
    wgpu::CullMode cull = wgpu::CullMode::Back;
    int32_t depthBias = 0; float slopeBias = 0; float biasClamp = 0;
    bool unclippedDepth = false;
};
wgpu::RenderPipeline pipeline(const PipelineDesc& d);

// ---- asset streaming (JS side, see lib_quarry.js) ----
struct LoadedTexture { wgpu::Texture tex; uint32_t w = 0, h = 0, layers = 0, mips = 0; };
void loadTexture(const std::string& url, bool srgb, std::function<void(LoadedTexture)> done);
void fetchBytes(const std::string& url, std::function<void(const uint8_t*, size_t)> done);  // data freed after callback
int pendingLoads();

// 1x1 placeholder textures until streamed data arrives
wgpu::TextureView whiteTex();
wgpu::TextureView flatNormalTex();

}  // namespace gpu
