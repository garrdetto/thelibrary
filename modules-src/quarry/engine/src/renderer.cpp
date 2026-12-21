#include "renderer.h"
#include "imprint.h"
#include "cover.h"
#include "terrain.h"
#include "shaders.gen.h"
#include <emscripten/emscripten.h>
#include <glm/gtc/matrix_transform.hpp>
#include <algorithm>
#include <cmath>
#include <cstring>

extern "C" void qjs_canvas_size(int* w, int* h);
extern "C" void qjs_blit(const void* px, int w, int h, int bpr);

namespace {
using TF = wgpu::TextureFormat;
using TU = wgpu::TextureUsage;
using SS = wgpu::ShaderStage;
using gpu::B;

struct FrameU {
    glm::mat4 viewProj, view, proj, invViewProj, prevViewProj, viewProjNoJitter, invProj;
    glm::mat4 shadowVP[4];
    glm::vec4 camPos, sunDir, sunColor, jitter, screen, params, cascadeSplits, fog, shadowParams;
    glm::vec4 sh[9];
    glm::vec4 lights[Renderer::kMaxLights * 2];   // pos + range, colour + intensity
    glm::vec4 lightInfo;                          // x: light count
};
static_assert(sizeof(FrameU) == 992 + (Renderer::kMaxLights * 2 + 1) * 16);
struct ObjU { glm::mat4 model, prev; glm::vec4 tint, params, skin; };
constexpr uint32_t kMaxBones = 8192;
constexpr uint32_t kSlot = 256, kMaxInstances = 4096;

float halton(int i, int b) { float f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i /= b; } return r; }

glm::mat4 reversedInfinitePerspective(float fovY, float aspect, float n) {
    float f = 1.f / std::tan(fovY * 0.5f);
    glm::mat4 p(0.f);
    p[0][0] = f / aspect; p[1][1] = f; p[2][3] = -1.f; p[3][2] = n;
    return p;
}

glm::vec3 decodeRGB9E5(uint32_t v) {
    float s = std::ldexp(1.f, (int)(v >> 27) - 24);
    return glm::vec3(v & 511, (v >> 9) & 511, (v >> 18) & 511) * s;
}
glm::vec3 equirectDir(float u, float v) {
    float phi = (u - 0.5f) * 2.f * 3.14159265f, th = v * 3.14159265f;
    return {std::sin(th) * std::sin(phi), std::cos(th), -std::sin(th) * std::cos(phi)};
}
}  // namespace

glm::vec3 Camera::forward() const {
    return {-std::sin(yaw) * std::cos(pitch), std::sin(pitch), -std::cos(yaw) * std::cos(pitch)};
}
glm::mat4 Camera::view() const { return glm::lookAt(pos, pos + forward(), glm::vec3(0, 1, 0)); }

void Renderer::init(Terrain* t, const RenderSettings& s) {
    terrain_ = t; set_ = s;
    wgpu::EmscriptenSurfaceSourceCanvasHTMLSelector canvas;
    canvas.selector = "#canvas";
    wgpu::SurfaceDescriptor sd{.nextInChain = &canvas};
    offscreen_ = EM_ASM_INT({ return Module.offscreen ? 1 : 0; }) != 0;
    if (!offscreen_) surface_ = gpu::instance.CreateSurface(&sd);
    else swapFmt_ = TF::RGBA8Unorm;
    if (!offscreen_)
        swapFmt_ = EM_ASM_INT({ return navigator.gpu.getPreferredCanvasFormat() === 'rgba8unorm' ? 1 : 0; })
                       ? TF::RGBA8Unorm : TF::BGRA8Unorm;

    sLinearClamp_ = gpu::sampler(wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge);
    sAniso_ = gpu::sampler(wgpu::FilterMode::Linear, wgpu::AddressMode::Repeat, 16);
    sShadow_ = gpu::sampler(wgpu::FilterMode::Linear, wgpu::AddressMode::ClampToEdge, 1, wgpu::CompareFunction::LessEqual);
    sPoint_ = gpu::sampler(wgpu::FilterMode::Nearest, wgpu::AddressMode::ClampToEdge);

    frameBuf_ = gpu::buffer(sizeof(FrameU), wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst, "frame");
    shadowCamBuf_ = gpu::buffer(kSlot * 4, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst, "shadowcam");
    objBuf_ = gpu::buffer(kSlot * kMaxInstances, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst, "objects");
    boneBuf_ = gpu::buffer(64ull * kMaxBones, wgpu::BufferUsage::Storage | wgpu::BufferUsage::CopyDst, "bones");
    bloomParams_ = gpu::buffer(kSlot * 32, wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst, "bloom params");

    frameBgl_ = gpu::bgl({{0, B::Uniform, SS::Vertex | SS::Fragment}}, "frame");
    shadowCamBgl_ = gpu::bgl({{1, B::UniformDyn, SS::Vertex}}, "shadowcam");
    terrainMatBgl_ = gpu::bgl({{0, B::Tex2DArray}, {1, B::Tex2DArray}, {2, B::Tex2DArray}, {3, B::Samp}, {4, B::Tex2D}, {5, B::Samp}});
    meshMatBgl_ = gpu::bgl({{0, B::Tex2D}, {1, B::Tex2D}, {2, B::Tex2D}, {3, B::Samp}});
    objBgl_ = gpu::bgl({{0, B::UniformDyn, SS::Vertex | SS::Fragment}, {1, B::Storage, SS::Vertex}});
    emptyBgl_ = gpu::bgl({});
    ssaoBgl_ = gpu::bgl({{0, B::TexDepth}, {1, B::Tex2D}, {2, B::Tex2D}});
    lightBgl_ = gpu::bgl({{0, B::Tex2D}, {1, B::Tex2D}, {2, B::Tex2D}, {3, B::TexDepth}, {4, B::Tex2D},
                          {5, B::TexDepthArray}, {6, B::Tex2D}, {7, B::Samp}, {8, B::SampCmp}, {9, B::TexUnfilt}});
    taaBgl_ = gpu::bgl({{0, B::Tex2D}, {1, B::Tex2D}, {2, B::Tex2D}, {3, B::TexDepth}, {4, B::Samp}});
    bloomBgl_ = gpu::bgl({{0, B::Tex2D}, {1, B::Samp}, {2, B::UniformDyn}});
    toneBgl_ = gpu::bgl({{0, B::Tex2D}, {1, B::Tex2D}, {2, B::Samp}});

    frameBg_ = gpu::bindGroup(frameBgl_, {{0, frameBuf_}});
    shadowCamBg_ = gpu::bindGroup(shadowCamBgl_, {{1, shadowCamBuf_, 64}});
    objBg_ = gpu::bindGroup(objBgl_, {{0, objBuf_, sizeof(ObjU)}, {1, boneBuf_, 64ull * kMaxBones}});
    emptyBg_ = gpu::bindGroup(emptyBgl_, {});

    // shadow atlas: one layer per cascade
    uint32_t sr = (uint32_t)set_.shadowRes;
    shadow_ = gpu::texture(sr, sr, TF::Depth32Float, TU::RenderAttachment | TU::TextureBinding, 1, 4, "shadow");
    vShadowArr_ = gpu::view(shadow_, wgpu::TextureViewDimension::e2DArray, 0, 1, 0, 4);
    for (uint32_t i = 0; i < 4; ++i) vShadowLayer_.push_back(gpu::view(shadow_, wgpu::TextureViewDimension::e2D, 0, 1, i, 1));

    // placeholder terrain textures (grey) until the 4K scans stream in
    for (int i = 0; i < 3; ++i) {
        auto t = gpu::texture(4, 4, TF::RGBA8Unorm, TU::TextureBinding | TU::CopyDst, 1, M_TEX);
        std::vector<uint32_t> px(16 * M_TEX, i == 1 ? 0xffff8080u : (i == 0 ? 0x80607080u : 0xff00c0ffu));
        wgpu::TexelCopyTextureInfo dst{.texture = t};
        wgpu::TexelCopyBufferLayout lay{.bytesPerRow = 16, .rowsPerImage = 4};
        wgpu::Extent3D ext{4, 4, (uint32_t)M_TEX};
        gpu::queue.WriteTexture(&dst, px.data(), px.size() * 4, &lay, &ext);
        terrainTex_[i] = gpu::view(t, wgpu::TextureViewDimension::e2DArray, 0, 1, 0, M_TEX);
    }
    // tyre / track imprint map (micro-displacement for the terrain shader)
    imprint::init();
    imprintTex_ = gpu::texture(imprint::N, imprint::N, TF::RG8Unorm, TU::TextureBinding | TU::CopyDst, 1, 1, "imprints");
    vImprint_ = gpu::view(imprintTex_);
    uploadImprints();
    rebuildTerrainBg();
    cover::init();
    coverTex_ = gpu::texture(cover::N, cover::N, TF::R32Float, TU::TextureBinding | TU::CopyDst, 1, 1, "cover");
    vCover_ = gpu::view(coverTex_);
    uploadCover();
    {   // placeholder sky: flat blue
        sky_ = gpu::texture(1, 1, TF::RGBA16Float, TU::TextureBinding | TU::CopyDst);
        uint16_t px[4] = {0x3800, 0x3a00, 0x3c00, 0x3c00};
        wgpu::TexelCopyTextureInfo dst{.texture = sky_};
        wgpu::TexelCopyBufferLayout lay{.bytesPerRow = 8, .rowsPerImage = 1};
        wgpu::Extent3D ext{1, 1, 1};
        gpu::queue.WriteTexture(&dst, px, 8, &lay, &ext);
        vSky_ = sky_.CreateView();
        sh_[0] = glm::vec4(1.5f, 1.7f, 2.0f, 0) * 3.5449f;
    }
    createPipelines();
    loadSky();
    loadTerrainTextures();
}

void Renderer::createPipelines() {
    auto mTerrain = gpu::shader("terrain", shaders::terrain);
    auto mMesh = gpu::shader("mesh", shaders::mesh);
    auto mSsao = gpu::shader("ssao", shaders::ssao);
    auto mLight = gpu::shader("lighting", shaders::lighting);
    auto mTaa = gpu::shader("taa", shaders::taa);
    auto mBloom = gpu::shader("bloom", shaders::bloom);
    auto mTone = gpu::shader("tonemap", shaders::tonemap);
    const std::vector<TF> gb = {TF::RGBA8UnormSrgb, TF::RGBA16Float, TF::RGBA8Unorm, TF::RG16Float};
    std::vector<gpu::VA> tAttrs = {{wgpu::VertexFormat::Float32x3, 0, 0}, {wgpu::VertexFormat::Float32x3, 12, 1},
                                   {wgpu::VertexFormat::Unorm8x4, 24, 2}, {wgpu::VertexFormat::Unorm8x4, 28, 3}};
    std::vector<gpu::VA> mAttrs = {{wgpu::VertexFormat::Float32x3, 0, 0}, {wgpu::VertexFormat::Float32x3, 12, 1},
                                   {wgpu::VertexFormat::Float32x4, 24, 2}, {wgpu::VertexFormat::Float32x2, 40, 3}};
    pTerrain_ = gpu::pipeline({.label = "terrain gbuf", .module = mTerrain,
                               .layout = gpu::pipelineLayout({frameBgl_, terrainMatBgl_}),
                               .stride = 32, .attrs = tAttrs, .colors = gb, .depth = TF::Depth32Float,
                               .cull = wgpu::CullMode::None});
    pMesh_ = gpu::pipeline({.label = "mesh gbuf", .module = mMesh,
                            .layout = gpu::pipelineLayout({frameBgl_, meshMatBgl_, objBgl_}),
                            .stride = 48, .attrs = mAttrs, .colors = gb, .depth = TF::Depth32Float,
                            .cull = wgpu::CullMode::None});
    pTerrainShadow_ = gpu::pipeline({.label = "terrain shadow", .module = mTerrain, .vs = "vsShadow", .fs = nullptr,
                                     .layout = gpu::pipelineLayout({shadowCamBgl_}), .stride = 32, .attrs = tAttrs,
                                     .depth = TF::Depth32Float, .depthCmp = wgpu::CompareFunction::Less,
                                     .cull = wgpu::CullMode::None, .depthBias = 2, .slopeBias = 2.0f, .biasClamp = 0.01f});
    pMeshShadow_ = gpu::pipeline({.label = "mesh shadow", .module = mMesh, .vs = "vsShadow", .fs = nullptr,
                                  .layout = gpu::pipelineLayout({shadowCamBgl_, emptyBgl_, objBgl_}), .stride = 48,
                                  .attrs = mAttrs, .depth = TF::Depth32Float, .depthCmp = wgpu::CompareFunction::Less,
                                  .cull = wgpu::CullMode::None, .depthBias = 2, .slopeBias = 2.0f, .biasClamp = 0.01f});
    std::vector<gpu::VA> sAttrs = mAttrs;
    sAttrs.push_back({wgpu::VertexFormat::Uint8x4, 48, 4}); sAttrs.push_back({wgpu::VertexFormat::Unorm8x4, 52, 5});
    pMeshSkin_ = gpu::pipeline({.label = "mesh gbuf skinned", .module = mMesh, .vs = "vsSkin",
                                .layout = gpu::pipelineLayout({frameBgl_, meshMatBgl_, objBgl_}),
                                .stride = 56, .attrs = sAttrs, .colors = gb, .depth = TF::Depth32Float,
                                .cull = wgpu::CullMode::None});
    pMeshShadowSkin_ = gpu::pipeline({.label = "mesh shadow skinned", .module = mMesh, .vs = "vsShadowSkin", .fs = nullptr,
                                      .layout = gpu::pipelineLayout({shadowCamBgl_, emptyBgl_, objBgl_}), .stride = 56,
                                      .attrs = sAttrs, .depth = TF::Depth32Float, .depthCmp = wgpu::CompareFunction::Less,
                                      .cull = wgpu::CullMode::None, .depthBias = 2, .slopeBias = 2.0f, .biasClamp = 0.01f});
    auto fsLayout = gpu::pipelineLayout({frameBgl_, ssaoBgl_});
    pSsao_ = gpu::pipeline({.label = "ssao", .module = mSsao, .layout = fsLayout, .colors = {TF::R8Unorm}, .cull = wgpu::CullMode::None});
    pSsaoBlur_ = gpu::pipeline({.label = "ssao blur", .module = mSsao, .fs = "fsBlur", .layout = fsLayout, .colors = {TF::R8Unorm},
                                .cull = wgpu::CullMode::None});
    pLight_ = gpu::pipeline({.label = "lighting", .module = mLight, .layout = gpu::pipelineLayout({frameBgl_, lightBgl_}),
                             .colors = {TF::RGBA16Float}, .cull = wgpu::CullMode::None});
    pTaa_ = gpu::pipeline({.label = "taa", .module = mTaa, .layout = gpu::pipelineLayout({frameBgl_, taaBgl_}),
                           .colors = {TF::RGBA16Float}, .cull = wgpu::CullMode::None});
    auto bl = gpu::pipelineLayout({emptyBgl_, bloomBgl_});
    pBloomDown_ = gpu::pipeline({.label = "bloom down", .module = mBloom, .fs = "fsDown", .layout = bl,
                                 .colors = {TF::RGBA16Float}, .cull = wgpu::CullMode::None});
    pBloomUp_ = gpu::pipeline({.label = "bloom up", .module = mBloom, .fs = "fsUp", .layout = bl, .colors = {TF::RGBA16Float},
                               .additive = {true}, .cull = wgpu::CullMode::None});
    pTone_ = gpu::pipeline({.label = "tonemap", .module = mTone, .layout = gpu::pipelineLayout({frameBgl_, toneBgl_}),
                            .colors = {swapFmt_}, .cull = wgpu::CullMode::None});
}

void Renderer::createTargets(uint32_t w, uint32_t h) {
    rw_ = w; rh_ = h;
    auto RT = TU::RenderAttachment | TU::TextureBinding;
    gAlbedo_ = gpu::texture(w, h, TF::RGBA8UnormSrgb, RT, 1, 1, "gAlbedo");
    gNormal_ = gpu::texture(w, h, TF::RGBA16Float, RT, 1, 1, "gNormal");
    gMaterial_ = gpu::texture(w, h, TF::RGBA8Unorm, RT, 1, 1, "gMaterial");
    gVelocity_ = gpu::texture(w, h, TF::RG16Float, RT, 1, 1, "gVelocity");
    depth_ = gpu::texture(w, h, TF::Depth32Float, RT, 1, 1, "depth");
    hdr_ = gpu::texture(w, h, TF::RGBA16Float, RT, 1, 1, "hdr");
    for (int i = 0; i < 2; ++i) {
        hist_[i] = gpu::texture(w, h, TF::RGBA16Float, RT, 1, 1, "taa hist");
        ao_[i] = gpu::texture(w, h, TF::R8Unorm, RT, 1, 1, "ao");
        vHist_[i] = hist_[i].CreateView(); vAo_[i] = ao_[i].CreateView();
    }
    vAlbedo_ = gAlbedo_.CreateView(); vNormal_ = gNormal_.CreateView(); vMaterial_ = gMaterial_.CreateView();
    vVelocity_ = gVelocity_.CreateView(); vDepth_ = depth_.CreateView(); vHdr_ = hdr_.CreateView();
    uint32_t bw = std::max(w / 2, 1u), bh = std::max(h / 2, 1u);
    bloomMips_ = std::min(6u, (uint32_t)std::floor(std::log2((float)std::min(bw, bh))) - 2);
    bloom_ = gpu::texture(bw, bh, TF::RGBA16Float, RT, bloomMips_, 1, "bloom");
    vBloomMip_.clear();
    for (uint32_t i = 0; i < bloomMips_; ++i) vBloomMip_.push_back(gpu::view(bloom_, wgpu::TextureViewDimension::e2D, i, 1));

    ssaoBg_ = gpu::bindGroup(ssaoBgl_, {{0, vDepth_}, {1, vNormal_}, {2, vAo_[1]}});
    ssaoBlurBg_ = gpu::bindGroup(ssaoBgl_, {{0, vDepth_}, {1, vNormal_}, {2, vAo_[0]}});
    lightBg_ = gpu::bindGroup(lightBgl_, {{0, vAlbedo_}, {1, vNormal_}, {2, vMaterial_}, {3, vDepth_}, {4, vAo_[1]},
                                          {5, vShadowArr_}, {6, vSky_}, {7, sLinearClamp_}, {8, sShadow_}, {9, vCover_}});
    for (int i = 0; i < 2; ++i) {
        taaBg_[i] = gpu::bindGroup(taaBgl_, {{0, vHdr_}, {1, vHist_[1 - i]}, {2, vVelocity_}, {3, vDepth_}, {4, sLinearClamp_}});
        toneBg_[i] = gpu::bindGroup(toneBgl_, {{0, vHist_[i]}, {1, vBloomMip_[0]}, {2, sLinearClamp_}});
    }
    // bloom: slot 0/1 = first downsample from each TAA history, then mips
    bloomDownBg_.clear(); bloomUpBg_.clear();
    for (int i = 0; i < 2; ++i) bloomDownBg_.push_back(gpu::bindGroup(bloomBgl_, {{0, vHist_[i]}, {1, sLinearClamp_}, {2, bloomParams_, 16}}));
    for (uint32_t i = 1; i < bloomMips_; ++i)
        bloomDownBg_.push_back(gpu::bindGroup(bloomBgl_, {{0, vBloomMip_[i - 1]}, {1, sLinearClamp_}, {2, bloomParams_, 16}}));
    for (uint32_t i = 0; i + 1 < bloomMips_; ++i)
        bloomUpBg_.push_back(gpu::bindGroup(bloomBgl_, {{0, vBloomMip_[i + 1]}, {1, sLinearClamp_}, {2, bloomParams_, 16}}));
    // params per pass
    std::vector<uint8_t> pb(kSlot * 32, 0);
    auto put = [&](int slot, glm::vec4 v) { std::memcpy(&pb[slot * kSlot], &v, 16); };
    put(0, {1.f / w, 1.f / h, 1, 1});
    for (uint32_t i = 1; i < bloomMips_; ++i) put(i, {1.f / std::max(bw >> (i - 1), 1u), 1.f / std::max(bh >> (i - 1), 1u), 0, 1});
    for (uint32_t i = 0; i + 1 < bloomMips_; ++i)
        put(16 + i, {1.f / std::max(bw >> (i + 1), 1u), 1.f / std::max(bh >> (i + 1), 1u), 0, 1.f});
    gpu::queue.WriteBuffer(bloomParams_, 0, pb.data(), pb.size());
    frame_ = 0;
}

void Renderer::loadSky() {
    gpu::fetchBytes("data/sky.qtx", [this](const uint8_t* p, size_t n) {
        if (!p || n < 24) return;
        uint32_t hdr[6]; std::memcpy(hdr, p, 24);
        uint32_t w = hdr[2], h = hdr[3], mips = hdr[5];
        sky_ = gpu::texture(w, h, TF::RGB9E5Ufloat, TU::TextureBinding | TU::CopyDst, mips, 1, "sky");
        size_t off = 24;
        std::vector<std::pair<size_t, glm::uvec2>> levels;
        for (uint32_t m = 0; m < mips; ++m) {
            uint32_t mw = std::max(w >> m, 1u), mh = std::max(h >> m, 1u);
            wgpu::TexelCopyTextureInfo dst{.texture = sky_, .mipLevel = m};
            wgpu::TexelCopyBufferLayout lay{.bytesPerRow = mw * 4, .rowsPerImage = mh};
            wgpu::Extent3D ext{mw, mh, 1};
            gpu::queue.WriteTexture(&dst, p + off, (size_t)mw * mh * 4, &lay, &ext);
            levels.push_back({off, {mw, mh}});
            off += (size_t)mw * mh * 4;
        }
        vSky_ = sky_.CreateView();
        // ---- extract the sun (direction, colour, illuminance) from mip 1 ----
        auto [o1, s1] = levels[std::min<size_t>(1, levels.size() - 1)];
        const uint32_t* px = (const uint32_t*)(p + o1);
        float maxL = 0; uint32_t mi = 0;
        double avg = 0;
        for (uint32_t i = 0; i < s1.x * s1.y; ++i) {
            float l = glm::dot(decodeRGB9E5(px[i]), glm::vec3(0.2126f, 0.7152f, 0.0722f));
            avg += l;
            if (l > maxL) { maxL = l; mi = i; }
        }
        avg /= (double)s1.x * s1.y;
        float thresh = std::max((float)avg * 30.f, maxL * 0.02f);
        glm::dvec3 sunSum(0), dirSum(0);
        for (uint32_t y = 0; y < s1.y; ++y) {
            float th = (y + 0.5f) / s1.y * 3.14159265f;
            float dw = (2.f * 3.14159265f / s1.x) * (3.14159265f / s1.y) * std::sin(th);
            for (uint32_t x = 0; x < s1.x; ++x) {
                glm::vec3 c = decodeRGB9E5(px[y * s1.x + x]);
                float l = glm::dot(c, glm::vec3(0.2126f, 0.7152f, 0.0722f));
                if (l > thresh) {
                    glm::vec3 d = equirectDir((x + 0.5f) / s1.x, (y + 0.5f) / s1.y);
                    sunSum += glm::dvec3(c) * (double)dw;
                    dirSum += glm::dvec3(d) * (double)(l * dw);
                }
            }
        }
        if (glm::length(dirSum) > 0) sunDir_ = glm::normalize(glm::vec3(dirSum));
        else sunDir_ = equirectDir((mi % s1.x + 0.5f) / s1.x, (mi / s1.x + 0.5f) / s1.y);
        sunDir_.y = std::max(sunDir_.y, 0.12f); sunDir_ = glm::normalize(sunDir_);
        glm::vec3 sc = glm::vec3(sunSum);
        sunE_ = glm::dot(sc, glm::vec3(0.2126f, 0.7152f, 0.0722f));
        sunColor_ = sunE_ > 0 ? sc / sunE_ : glm::vec3(1);
        // ---- SH9 irradiance of the sky with the sun clipped (mip ~512 wide) ----
        size_t li = 0;
        while (li + 1 < levels.size() && levels[li].second.x > 512) ++li;
        auto [o3, s3] = levels[li];
        const uint32_t* q = (const uint32_t*)(p + o3);
        glm::dvec3 c[9] = {};
        for (uint32_t y = 0; y < s3.y; ++y) {
            float th = (y + 0.5f) / s3.y * 3.14159265f;
            double dw = (2.0 * 3.14159265 / s3.x) * (3.14159265 / s3.y) * std::sin(th);
            for (uint32_t x = 0; x < s3.x; ++x) {
                glm::vec3 L = decodeRGB9E5(q[y * s3.x + x]);
                float l = glm::dot(L, glm::vec3(0.2126f, 0.7152f, 0.0722f));
                if (l > thresh) L *= thresh / l;
                glm::vec3 d = equirectDir((x + 0.5f) / s3.x, (y + 0.5f) / s3.y);
                if (d.y < 0) L = glm::vec3(0.16f, 0.14f, 0.12f) * (float)(avg * 0.6);   // ground hemisphere: dusty soil
                double Y[9] = {0.282095, 0.488603 * d.y, 0.488603 * d.z, 0.488603 * d.x, 1.092548 * d.x * d.y,
                               1.092548 * d.y * d.z, 0.315392 * (3 * d.z * d.z - 1), 1.092548 * d.x * d.z,
                               0.546274 * (d.x * d.x - d.y * d.y)};
                for (int k = 0; k < 9; ++k) c[k] += glm::dvec3(L) * Y[k] * dw;
            }
        }
        const double A[9] = {3.141593, 2.094395, 2.094395, 2.094395, 0.785398, 0.785398, 0.785398, 0.785398, 0.785398};
        for (int k = 0; k < 9; ++k) sh_[k] = glm::vec4(glm::vec3(c[k] * A[k]), 0);
        float ambUp = glm::dot(glm::vec3(sh_[0]) * 0.282095f + glm::vec3(sh_[1]) * 0.488603f, glm::vec3(0.2126f, 0.7152f, 0.0722f));
        exposure_ = 3.14159265f / (0.75f * sunE_ + ambUp) * 1.15f;
        printf("sky: sun dir (%.2f %.2f %.2f) E=%.1f amb=%.2f exposure=%.4f\n", sunDir_.x, sunDir_.y, sunDir_.z, sunE_, ambUp, exposure_);
        skyReady_ = true;
        if (rw_) createTargets(rw_, rh_);   // rebind sky view
    });
}

void Renderer::rebuildTerrainBg() {
    terrainMatBg_ = gpu::bindGroup(terrainMatBgl_, {{0, terrainTex_[0]}, {1, terrainTex_[1]}, {2, terrainTex_[2]}, {3, sAniso_},
                                                    {4, vImprint_}, {5, sLinearClamp_}});
}

void Renderer::uploadImprints() {
    auto& d = imprint::dirty;
    if (!d.any()) return;
    wgpu::TexelCopyTextureInfo dst{.texture = imprintTex_, .origin = {(uint32_t)d.x0, (uint32_t)d.y0, 0}};
    wgpu::TexelCopyBufferLayout lay{.offset = ((uint64_t)d.y0 * imprint::N + d.x0) * 2, .bytesPerRow = imprint::N * 2, .rowsPerImage = (uint32_t)(d.y1 - d.y0)};
    wgpu::Extent3D ext{(uint32_t)(d.x1 - d.x0), (uint32_t)(d.y1 - d.y0), 1};
    gpu::queue.WriteTexture(&dst, imprint::texels.data(), imprint::texels.size(), &lay, &ext);
    imprint::consumeDirty();
}

void Renderer::uploadCover() {
    auto& d = cover::dirty;
    if (!d.any()) return;
    wgpu::TexelCopyTextureInfo dst{.texture = coverTex_, .origin = {(uint32_t)d.x0, (uint32_t)d.y0, 0}};
    wgpu::TexelCopyBufferLayout lay{.offset = ((uint64_t)d.y0 * cover::N + d.x0) * 4, .bytesPerRow = cover::N * 4, .rowsPerImage = (uint32_t)(d.y1 - d.y0)};
    wgpu::Extent3D ext{(uint32_t)(d.x1 - d.x0), (uint32_t)(d.y1 - d.y0), 1};
    gpu::queue.WriteTexture(&dst, cover::roof.data(), cover::roof.size() * 4, &lay, &ext);
    cover::consumeDirty();
}

void Renderer::loadTerrainTextures() {
    const char* names[3] = {"albedo", "normal", "arm"};
    int res = set_.ultraTextures ? 4096 : 2048;
    for (int i = 0; i < 3; ++i) {
        std::string url = "data/terrain_" + std::string(names[i]) + "_" + std::to_string(res) + ".qtx";
        gpu::loadTexture(url, i == 0, [this, i](gpu::LoadedTexture lt) {
            if (!lt.tex) return;
            terrainTex_[i] = gpu::view(lt.tex, wgpu::TextureViewDimension::e2DArray, 0, lt.mips, 0, lt.layers);
            rebuildTerrainBg();
            ++terrainTexLoaded_;
        });
    }
}

int Renderer::model(const std::string& name) {
    auto it = modelIds_.find(name);
    if (it != modelIds_.end()) return it->second;
    int id = (int)models_.size();
    models_.push_back(Model{.name = name});
    modelIds_[name] = id;
    models_[id].material = gpu::bindGroup(meshMatBgl_, {{0, gpu::whiteTex()}, {1, gpu::flatNormalTex()}, {2, gpu::whiteTex()}, {3, sAniso_}});
    gpu::fetchBytes("data/models/" + name + ".qmesh", [this, id](const uint8_t* p, size_t n) {
        if (!p) return;
        Model& m = models_[id];
        uint32_t ver, lodCount; std::memcpy(&ver, p + 4, 4); std::memcpy(&lodCount, p + 8, 4);
        const uint32_t vs = ver >= 2 ? 56 : 48;
        m.skinned = ver >= 2;
        float aabb[6]; std::memcpy(aabb, p + 12, 24);
        m.aabbMin = {aabb[0], aabb[1], aabb[2]}; m.aabbMax = {aabb[3], aabb[4], aabb[5]};
        size_t off = 36;
        std::vector<std::pair<uint32_t, uint32_t>> counts(lodCount);
        for (uint32_t i = 0; i < lodCount; ++i) { std::memcpy(&counts[i], p + off, 8); off += 8; }
        uint64_t vtot = 0, itot = 0;
        for (auto& c : counts) { vtot += c.first; itot += c.second; }
        m.vb = gpu::buffer(vtot * vs, wgpu::BufferUsage::Vertex | wgpu::BufferUsage::CopyDst, "model vb");
        m.ib = gpu::buffer(itot * 4, wgpu::BufferUsage::Index | wgpu::BufferUsage::CopyDst, "model ib");
        uint64_t vo = 0, io = 0;
        for (uint32_t i = 0; i < lodCount && i < 3; ++i) {
            auto [vc, ic] = counts[i];
            gpu::queue.WriteBuffer(m.vb, vo * vs, p + off, (size_t)vc * vs); off += (size_t)vc * vs;
            gpu::queue.WriteBuffer(m.ib, io * 4, p + off, (size_t)ic * 4); off += (size_t)ic * 4;
            m.lods[i] = {(uint32_t)io, ic, (int32_t)vo};
            vo += vc; io += ic;
        }
        m.lodCount = std::min<int>(lodCount, 3);
        m.ready = true;
    });
    auto refresh = [this, id]() {
        Model& m = models_[id];
        m.material = gpu::bindGroup(meshMatBgl_, {{0, m.albedo ? m.albedo : gpu::whiteTex()},
                                                  {1, m.normal ? m.normal : gpu::flatNormalTex()},
                                                  {2, m.arm ? m.arm : gpu::whiteTex()}, {3, sAniso_}});
    };
    const char* kinds[3] = {"albedo", "normal", "arm"};
    for (int k = 0; k < 3; ++k)
        gpu::loadTexture("data/models/" + name + "_" + kinds[k] + ".qtx", k == 0, [this, id, k, refresh](gpu::LoadedTexture lt) {
            if (!lt.tex) return;
            auto v = gpu::view(lt.tex, wgpu::TextureViewDimension::e2D, 0, lt.mips);
            (k == 0 ? models_[id].albedo : k == 1 ? models_[id].normal : models_[id].arm) = v;
            refresh();
        });
    return id;
}

void Renderer::draw(int modelId, const glm::mat4& m, const glm::mat4& prev, glm::vec4 tint, float dirt, float recolor, glm::vec2 outfit,
                    glm::ivec2 bones, float glow) {
    if (instances_.size() < kMaxInstances) instances_.push_back({modelId, m, prev, tint, dirt, recolor, outfit, bones, glow});
}

int Renderer::meshModel(const std::string& name, const std::vector<float>& verts, const std::vector<uint32_t>& idx) {
    auto it = modelIds_.find(name);
    if (it != modelIds_.end()) return it->second;
    int id = (int)models_.size();
    models_.push_back(Model{.name = name});
    modelIds_[name] = id;
    Model& m = models_[id];
    m.material = gpu::bindGroup(meshMatBgl_, {{0, gpu::whiteTex()}, {1, gpu::flatNormalTex()}, {2, gpu::whiteTex()}, {3, sAniso_}});
    size_t vc = verts.size() / 12;
    glm::vec3 lo(1e9f), hi(-1e9f);
    for (size_t i = 0; i < vc; ++i) { glm::vec3 p(verts[i * 12], verts[i * 12 + 1], verts[i * 12 + 2]); lo = glm::min(lo, p); hi = glm::max(hi, p); }
    m.aabbMin = lo; m.aabbMax = hi;
    m.vb = gpu::buffer(std::max<size_t>(verts.size() * 4, 48), wgpu::BufferUsage::Vertex | wgpu::BufferUsage::CopyDst, "code vb");
    m.ib = gpu::buffer(std::max<size_t>(idx.size() * 4, 4), wgpu::BufferUsage::Index | wgpu::BufferUsage::CopyDst, "code ib");
    if (!verts.empty()) gpu::queue.WriteBuffer(m.vb, 0, verts.data(), verts.size() * 4);
    if (!idx.empty()) gpu::queue.WriteBuffer(m.ib, 0, idx.data(), idx.size() * 4);
    m.lods[0] = m.lods[1] = m.lods[2] = {0, (uint32_t)idx.size(), 0};
    m.lodCount = 1;
    m.ready = !idx.empty();
    return id;
}

int Renderer::bones(const glm::mat4* m, int n) {
    if (bones_.size() + n > kMaxBones) return -1;
    int base = (int)bones_.size();
    bones_.insert(bones_.end(), m, m + n);
    return base;
}

bool Renderer::assetsReady() const { return skyReady_ && terrainTexLoaded_ >= 3 && gpu::pendingLoads() == 0; }

void Renderer::updateShadows(const Camera& cam, const glm::mat4& view, float aspect) {
    glm::mat4 invView = glm::inverse(view);
    float prevSplit = cam.nearZ;
    float tanY = std::tan(cam.fovY * 0.5f), tanX = tanY * aspect;
    glm::vec3 L = sunDir_;
    for (int c = 0; c < 4; ++c) {
        float n = prevSplit, f = splits_[c];
        prevSplit = f;
        // bounding sphere of the frustum slice (stable under rotation)
        glm::vec3 corners[8]; int k = 0;
        for (float z : {n, f})
            for (int sy : {-1, 1})
                for (int sx : {-1, 1}) corners[k++] = glm::vec3(invView * glm::vec4(sx * tanX * z, sy * tanY * z, -z, 1));
        glm::vec3 center(0);
        for (auto& p : corners) center += p;
        center /= 8.f;
        float r = 0;
        for (auto& p : corners) r = std::max(r, glm::length(p - center));
        r = std::ceil(r * 16.f) / 16.f;
        glm::vec3 up = std::fabs(L.y) > 0.99f ? glm::vec3(1, 0, 0) : glm::vec3(0, 1, 0);
        glm::mat4 lv = glm::lookAt(glm::vec3(0), -L, up);
        // snap the centre to whole shadow texels in light space (no shimmering)
        float texel = 2.f * r / set_.shadowRes;
        glm::vec3 lc = glm::vec3(lv * glm::vec4(center, 1));
        lc.x = std::floor(lc.x / texel) * texel; lc.y = std::floor(lc.y / texel) * texel;
        glm::vec3 wc = glm::vec3(glm::inverse(lv) * glm::vec4(lc, 1));
        float back = 250.f;
        glm::mat4 v = glm::lookAt(wc + L * (r + back), wc, up);
        glm::mat4 p = glm::orthoRH_ZO(-r, r, -r, r, 0.f, 2 * r + back + 50.f);
        shadowVP_[c] = p * v;
    }
}

void Renderer::render(Camera& cam, float dt, float time) {
    int cw, ch;
    qjs_canvas_size(&cw, &ch);
    if (cw <= 0 || ch <= 0) return;
    if ((uint32_t)cw != cw_ || (uint32_t)ch != ch_) {
        cw_ = cw; ch_ = ch;
        if (!offscreen_) {
            wgpu::SurfaceConfiguration cfg{.device = gpu::device, .format = swapFmt_, .usage = TU::RenderAttachment,
                                           .width = (uint32_t)cw, .height = (uint32_t)ch, .alphaMode = wgpu::CompositeAlphaMode::Opaque};
            surface_.Configure(&cfg);
        } else {
            offTex_ = gpu::texture(cw, ch, TF::RGBA8Unorm, TU::RenderAttachment | TU::CopySrc, 1, 1, "offscreen");
            readBpr_ = ((uint32_t)cw * 4 + 255) & ~255u; readW_ = cw; readH_ = ch;
            readBuf_ = gpu::buffer((uint64_t)readBpr_ * ch, wgpu::BufferUsage::CopyDst | wgpu::BufferUsage::MapRead, "readback");
            readbackPending_ = false;
        }
        createTargets(std::max(1u, (uint32_t)(cw * set_.renderScale)), std::max(1u, (uint32_t)(ch * set_.renderScale)));
    }
    if (offscreen_ && readbackPending_) { instances_.clear(); bones_.clear(); return; }   // self-pace to the GPU in capture mode
    float aspect = (float)rw_ / rh_;
    glm::mat4 view = cam.view();
    glm::mat4 projNJ = reversedInfinitePerspective(cam.fovY, aspect, cam.nearZ);
    glm::mat4 proj = projNJ;
    glm::vec2 jit(0);
    if (set_.taa) {
        int hi = (int)(frame_ % 16) + 1;
        jit = glm::vec2(halton(hi, 2) - 0.5f, halton(hi, 3) - 0.5f) * glm::vec2(2.f / rw_, 2.f / rh_);
        proj[2][0] += jit.x; proj[2][1] += jit.y;
    }
    glm::mat4 vp = proj * view, vpNJ = projNJ * view;
    lastViewProj = vpNJ;
    if (frame_ == 0) prevVP_ = vpNJ;
    updateShadows(cam, view, aspect);
    uploadImprints();
    uploadCover();

    FrameU fu{};
    fu.viewProj = vp; fu.view = view; fu.proj = proj; fu.invViewProj = glm::inverse(vp);
    fu.prevViewProj = prevVP_; fu.viewProjNoJitter = vpNJ; fu.invProj = glm::inverse(proj);
    for (int i = 0; i < 4; ++i) fu.shadowVP[i] = shadowVP_[i];
    fu.camPos = glm::vec4(cam.pos, 1);
    fu.sunDir = glm::vec4(sunDir_, sunE_ * sunScale_);
    fu.sunColor = glm::vec4(sunColor_ * sunTint_, 1);
    fu.jitter = glm::vec4(jit, 0, 0);
    fu.screen = glm::vec4(rw_, rh_, 1.f / rw_, 1.f / rh_);
    fu.params = glm::vec4(time, dt, (float)frame_, exposure_);
    fu.cascadeSplits = glm::vec4(splits_[0], splits_[1], splits_[2], splits_[3]);
    fu.fog = glm::vec4(0.0012f * fogScale_, 0.035f, -14.f, 1.f);
    int dbg = EM_ASM_INT({ return Module.debugView | 0; });
    fu.shadowParams = glm::vec4((float)set_.shadowRes, 2.2f, (float)dbg, 0);
    if (dbg) fu.params.w = 1.f;
    for (int i = 0; i < 9; ++i) fu.sh[i] = sh_[i];
    int nl = std::min((int)std::min(lightPos_.size(), lightCol_.size()), kMaxLights);
    for (int i = 0; i < nl; ++i) { fu.lights[i * 2] = lightPos_[i]; fu.lights[i * 2 + 1] = lightCol_[i]; }
    fu.lightInfo = glm::vec4((float)nl, 0, 0, 0);
    gpu::queue.WriteBuffer(frameBuf_, 0, &fu, sizeof(fu));
    {
        uint8_t sc[kSlot * 4] = {};
        for (int i = 0; i < 4; ++i) std::memcpy(sc + i * kSlot, &shadowVP_[i], 64);
        gpu::queue.WriteBuffer(shadowCamBuf_, 0, sc, sizeof(sc));
    }
    // object uniforms
    static std::vector<uint8_t> ob;
    ob.assign(std::max<size_t>(instances_.size(), 1) * kSlot, 0);
    for (size_t i = 0; i < instances_.size(); ++i) {
        const Instance& in = instances_[i];
        ObjU o{in.m, in.prev, in.tint, glm::vec4(in.dirt, in.recolor, in.outfit.x, in.outfit.y),
               glm::vec4((float)std::max(in.bones.x, 0), (float)std::max(in.bones.y < 0 ? in.bones.x : in.bones.y, 0), in.glow, 0)};
        std::memcpy(&ob[i * kSlot], &o, sizeof(o));
    }
    if (!instances_.empty()) gpu::queue.WriteBuffer(objBuf_, 0, ob.data(), instances_.size() * kSlot);
    if (!bones_.empty()) gpu::queue.WriteBuffer(boneBuf_, 0, bones_.data(), bones_.size() * 64);

    // frustum planes (side planes only: infinite reversed projection)
    glm::vec4 planes[4];
    for (int i = 0; i < 4; ++i) {
        int row = i / 2; float s = (i % 2) ? -1.f : 1.f;
        planes[i] = glm::vec4(vpNJ[0][3] + s * vpNJ[0][row], vpNJ[1][3] + s * vpNJ[1][row], vpNJ[2][3] + s * vpNJ[2][row],
                              vpNJ[3][3] + s * vpNJ[3][row]);
    }
    auto visible = [&](glm::vec3 mn, glm::vec3 mx) {
        for (auto& p : planes) {
            glm::vec3 v(p.x > 0 ? mx.x : mn.x, p.y > 0 ? mx.y : mn.y, p.z > 0 ? mx.z : mn.z);
            if (glm::dot(glm::vec3(p), v) + p.w < 0) return false;
        }
        return true;
    };
    auto worldAabb = [](const glm::mat4& m, glm::vec3 mn, glm::vec3 mx, glm::vec3& omn, glm::vec3& omx) {
        omn = glm::vec3(1e9f); omx = glm::vec3(-1e9f);
        for (int i = 0; i < 8; ++i) {
            glm::vec3 c((i & 1) ? mx.x : mn.x, (i & 2) ? mx.y : mn.y, (i & 4) ? mx.z : mn.z);
            glm::vec3 w = glm::vec3(m * glm::vec4(c, 1));
            omn = glm::min(omn, w); omx = glm::max(omx, w);
        }
    };

    wgpu::TextureView swapView;
    if (offscreen_) swapView = offTex_.CreateView();
    else {
        wgpu::SurfaceTexture st;
        surface_.GetCurrentTexture(&st);
        if (st.status != wgpu::SurfaceGetCurrentTextureStatus::SuccessOptimal &&
            st.status != wgpu::SurfaceGetCurrentTextureStatus::SuccessSuboptimal) { instances_.clear(); bones_.clear(); return; }
        swapView = st.texture.CreateView();
    }
    wgpu::CommandEncoder enc = gpu::device.CreateCommandEncoder();
    drawCalls_ = 0;
    auto& chunks = terrain_->chunks();

    // ---------------- shadow cascades ----------------
    for (int c = 0; c < 4; ++c) {
        wgpu::RenderPassDepthStencilAttachment da{.view = vShadowLayer_[c], .depthLoadOp = wgpu::LoadOp::Clear,
                                                  .depthStoreOp = wgpu::StoreOp::Store, .depthClearValue = 1.f};
        wgpu::RenderPassDescriptor rp{.colorAttachmentCount = 0, .depthStencilAttachment = &da};
        auto pass = enc.BeginRenderPass(&rp);
        uint32_t off = c * kSlot;
        // cascade box in world space for culling: centre + radius from the ortho
        glm::mat4 inv = glm::inverse(shadowVP_[c]);
        glm::vec3 cmn(1e9f), cmx(-1e9f);
        for (int i = 0; i < 8; ++i) {
            glm::vec4 w = inv * glm::vec4((i & 1) ? 1 : -1, (i & 2) ? 1 : -1, (i & 4) ? 1 : 0, 1);
            glm::vec3 p = glm::vec3(w) / w.w; cmn = glm::min(cmn, p); cmx = glm::max(cmx, p);
        }
        pass.SetPipeline(pTerrainShadow_);
        pass.SetBindGroup(0, shadowCamBg_, 1, &off);
        for (auto& ch : chunks) {
            if (!ch.indexCount) continue;
            if (glm::any(glm::lessThan(cmx, ch.bmin)) || glm::any(glm::greaterThan(cmn, ch.bmax))) continue;
            pass.SetVertexBuffer(0, ch.vb);
            pass.SetIndexBuffer(ch.ib, wgpu::IndexFormat::Uint32);
            pass.DrawIndexed(ch.indexCount);
            ++drawCalls_;
        }
        pass.SetPipeline(pMeshShadow_);
        pass.SetBindGroup(0, shadowCamBg_, 1, &off);
        pass.SetBindGroup(1, emptyBg_);
        int skinPipe = 0;
        for (size_t i = 0; i < instances_.size(); ++i) {
            const Model& m = models_[instances_[i].model];
            if (!m.ready) continue;
            bool sk = m.skinned && instances_[i].bones.x >= 0;
            if (m.skinned && !sk) continue;
            glm::vec3 mn, mx; worldAabb(instances_[i].m, m.aabbMin, m.aabbMax, mn, mx);
            if (glm::any(glm::lessThan(cmx, mn)) || glm::any(glm::greaterThan(cmn, mx))) continue;
            if ((int)sk != skinPipe) {
                skinPipe = sk; pass.SetPipeline(sk ? pMeshShadowSkin_ : pMeshShadow_);
                pass.SetBindGroup(0, shadowCamBg_, 1, &off); pass.SetBindGroup(1, emptyBg_);
            }
            uint32_t oo = (uint32_t)(i * kSlot);
            pass.SetBindGroup(2, objBg_, 1, &oo);
            const ModelLod& l = m.lods[std::min(c >= 2 ? 1 : 0, m.lodCount - 1)];
            pass.SetVertexBuffer(0, m.vb);
            pass.SetIndexBuffer(m.ib, wgpu::IndexFormat::Uint32);
            pass.DrawIndexed(l.indexCount, 1, l.firstIndex, l.baseVertex);
            ++drawCalls_;
        }
        if (skinPipe) pass.SetPipeline(pMeshShadow_);
        pass.End();
    }

    // ---------------- G-buffer ----------------
    {
        wgpu::RenderPassColorAttachment ca[4] = {
            {.view = vAlbedo_, .loadOp = wgpu::LoadOp::Clear, .storeOp = wgpu::StoreOp::Store, .clearValue = {0, 0, 0, 1}},
            {.view = vNormal_, .loadOp = wgpu::LoadOp::Clear, .storeOp = wgpu::StoreOp::Store, .clearValue = {0, 1, 0, 1}},
            {.view = vMaterial_, .loadOp = wgpu::LoadOp::Clear, .storeOp = wgpu::StoreOp::Store, .clearValue = {0, 0, 0, 0}},
            {.view = vVelocity_, .loadOp = wgpu::LoadOp::Clear, .storeOp = wgpu::StoreOp::Store, .clearValue = {0, 0, 0, 0}}};
        wgpu::RenderPassDepthStencilAttachment da{.view = vDepth_, .depthLoadOp = wgpu::LoadOp::Clear,
                                                  .depthStoreOp = wgpu::StoreOp::Store, .depthClearValue = 0.f};
        wgpu::RenderPassDescriptor rp{.colorAttachmentCount = 4, .colorAttachments = ca, .depthStencilAttachment = &da};
        auto pass = enc.BeginRenderPass(&rp);
        pass.SetPipeline(pMesh_);
        pass.SetBindGroup(0, frameBg_);
        int skinPipe = 0;
        for (size_t i = 0; i < instances_.size(); ++i) {
            const Model& m = models_[instances_[i].model];
            if (!m.ready) continue;
            bool sk = m.skinned && instances_[i].bones.x >= 0;
            if (m.skinned && !sk) continue;
            glm::vec3 mn, mx; worldAabb(instances_[i].m, m.aabbMin, m.aabbMax, mn, mx);
            if (!visible(mn, mx)) continue;
            if ((int)sk != skinPipe) { skinPipe = sk; pass.SetPipeline(sk ? pMeshSkin_ : pMesh_); pass.SetBindGroup(0, frameBg_); }
            float d = glm::length(glm::clamp(cam.pos, mn, mx) - cam.pos);
            float size = glm::length(mx - mn);
            int lod = d < size * 6.f ? 0 : (d < size * 18.f ? 1 : 2);
            lod = std::min(lod, m.lodCount - 1);
            uint32_t oo = (uint32_t)(i * kSlot);
            pass.SetBindGroup(1, m.material);
            pass.SetBindGroup(2, objBg_, 1, &oo);
            pass.SetVertexBuffer(0, m.vb);
            pass.SetIndexBuffer(m.ib, wgpu::IndexFormat::Uint32);
            pass.DrawIndexed(m.lods[lod].indexCount, 1, m.lods[lod].firstIndex, m.lods[lod].baseVertex);
            ++drawCalls_;
        }
        pass.SetPipeline(pTerrain_);
        pass.SetBindGroup(0, frameBg_);
        pass.SetBindGroup(1, terrainMatBg_);
        for (auto& ch : chunks) {
            if (!ch.indexCount || !visible(ch.bmin, ch.bmax)) continue;
            pass.SetVertexBuffer(0, ch.vb);
            pass.SetIndexBuffer(ch.ib, wgpu::IndexFormat::Uint32);
            pass.DrawIndexed(ch.indexCount);
            ++drawCalls_;
        }
        pass.End();
    }
    auto fullscreenPass = [&](wgpu::TextureView target, wgpu::RenderPipeline p, std::initializer_list<wgpu::BindGroup> bgs,
                              std::vector<uint32_t> dyn = {}, bool load = false) {
        wgpu::RenderPassColorAttachment ca{.view = target, .loadOp = load ? wgpu::LoadOp::Load : wgpu::LoadOp::Clear,
                                           .storeOp = wgpu::StoreOp::Store, .clearValue = {0, 0, 0, 1}};
        wgpu::RenderPassDescriptor rp{.colorAttachmentCount = 1, .colorAttachments = &ca};
        auto pass = enc.BeginRenderPass(&rp);
        pass.SetPipeline(p);
        uint32_t idx = 0;
        for (auto& bg : bgs) {
            if (idx == 1 && !dyn.empty()) pass.SetBindGroup(idx, bg, dyn.size(), dyn.data());
            else pass.SetBindGroup(idx, bg);
            ++idx;
        }
        pass.Draw(3);
        pass.End();
    };
    // ---------------- SSAO ----------------
    fullscreenPass(vAo_[0], pSsao_, {frameBg_, ssaoBg_});
    fullscreenPass(vAo_[1], pSsaoBlur_, {frameBg_, ssaoBlurBg_});
    // ---------------- lighting ----------------
    fullscreenPass(vHdr_, pLight_, {frameBg_, lightBg_});
    // ---------------- TAA ----------------
    int cur = histIdx_;
    fullscreenPass(vHist_[cur], pTaa_, {frameBg_, taaBg_[cur]});
    // ---------------- bloom ----------------
    for (uint32_t i = 0; i < bloomMips_; ++i)
        fullscreenPass(vBloomMip_[i], pBloomDown_, {emptyBg_, i == 0 ? bloomDownBg_[cur] : bloomDownBg_[i + 1]}, {i * kSlot});
    for (int i = (int)bloomMips_ - 2; i >= 0; --i)
        fullscreenPass(vBloomMip_[i], pBloomUp_, {emptyBg_, bloomUpBg_[i]}, {(16u + i) * kSlot}, true);
    // ---------------- tonemap to the canvas ----------------
    fullscreenPass(swapView, pTone_, {frameBg_, toneBg_[cur]});

    bool doRead = offscreen_ && !readbackPending_;
    if (doRead) {
        wgpu::TexelCopyTextureInfo src{.texture = offTex_};
        wgpu::TexelCopyBufferInfo dst{.layout = {.bytesPerRow = readBpr_, .rowsPerImage = readH_}, .buffer = readBuf_};
        wgpu::Extent3D ext{readW_, readH_, 1};
        enc.CopyTextureToBuffer(&src, &dst, &ext);
    }
    wgpu::CommandBuffer cb = enc.Finish();
    gpu::queue.Submit(1, &cb);
    if (doRead) {
        readbackPending_ = true;
        wgpu::Buffer rb = readBuf_;
        uint32_t w = readW_, h = readH_, bpr = readBpr_;
        readBuf_.MapAsync(wgpu::MapMode::Read, 0, (uint64_t)bpr * h, wgpu::CallbackMode::AllowSpontaneous,
            [this, rb, w, h, bpr](wgpu::MapAsyncStatus st, wgpu::StringView msg) {
                if (st == wgpu::MapAsyncStatus::Success) {
                    qjs_blit(rb.GetConstMappedRange(0, (size_t)bpr * h), w, h, bpr);
                    rb.Unmap();
                }
                if (rb.Get() == readBuf_.Get()) readbackPending_ = false;
            });
    }
    histIdx_ = 1 - histIdx_;
    prevVP_ = vpNJ;
    ++frame_;
    instances_.clear();
    bones_.clear();
}
