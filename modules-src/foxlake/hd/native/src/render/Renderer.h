#pragma once

#include <array>
#include <string>
#include <vector>

#include <webgpu/webgpu_cpp.h>

#include "core/Math.h"
#include "gpu/Device.h"
#include "render/Materials.h"
#include "render/Sky.h"
#include "world/StreamWorld.h"

namespace fp {

struct Camera {
  Vec3 position{0, 2, 0};
  float yaw = 0;    // radians, 0 looks toward -z
  float pitch = 0;  // radians, up positive
  float fovY = 55.0f * kPi / 180.0f;
  Vec3 forward() const { return {-std::sin(yaw) * std::cos(pitch), std::sin(pitch), -std::cos(yaw) * std::cos(pitch)}; }
};

enum class Quality : uint32_t { Low = 0, High = 1, Ultra = 2 };

struct RenderStats {
  uint32_t draws = 0;
  uint32_t triangles = 0;
  uint32_t chunksDrawn = 0;
  uint32_t instances = 0;
  uint32_t gpuMeshes = 0;
  uint64_t gpuBytes = 0;
};

/** Mirrors struct Frame in shaders/common.wgsl. */
struct FrameUniforms {
  Mat4 viewProj, view, proj, invViewProj, invProj;
  Mat4 cascades[4];
  float cameraPos[4], sunDir[4], sunColor[4], fog[4], fogColor[4], splits[4], cascadeTexel[4], screen[4], params[4], ambient[4];
  uint32_t texReady[4];
};
static_assert(sizeof(FrameUniforms) == 752);

/**
 * The frame: cascaded shadow maps, a depth prepass for SSAO, the 4× MSAA forward PBR pass (static chunk meshes, one
 * draw per visible chunk; props instanced, one draw per prop kind and level of detail), the sky, then bloom and ACES
 * tone mapping into the canvas. Image-based lighting is regenerated on the GPU when the sun moves.
 */
class Renderer {
 public:
  bool create(Device& device, std::string& error);
  void resize(uint32_t width, uint32_t height);
  void setQuality(Quality q);
  void setSun(Vec3 dir) { sky_ = skyFor(dir); iblDirty_ = true; }

  void uploadChunk(ChunkMesh& mesh);
  void releaseChunk(int chunk, int lod);
  void setPropMesh(PropKind kind, int lod, const Mesh& mesh);
  void setSplat(const std::vector<uint8_t>& rgba, uint32_t size);
  bool uploadTexture(int32_t layer, bool detail, const uint8_t* data, size_t size, std::string& error);
  uint32_t textureFormat() const { return uint32_t(textures_.format()); }

  void render(const StreamWorld& world, const Camera& camera, float timeSeconds);
  /** Terrain splat weights from the vertex colours (Montello's ground cover) instead of the splat texture. */
  void setVertexSplat(bool on) { vertexSplat_ = on; }
  const RenderStats& stats() const { return stats_; }

 private:
  bool vertexSplat_ = false;
  struct GpuMesh {
    wgpu::Buffer vb, ib;
    uint32_t indices = 0;
    uint64_t bytes = 0;
  };
  GpuMesh upload(const Mesh& mesh, const char* label);
  void createTargets();
  void createShadowMap();
  void createBindGroups();
  void renderIbl(wgpu::CommandEncoder& encoder);
  void computeCascades(const Camera& camera, const Mat4& view, float aspect, FrameUniforms& f, std::array<Mat4, 4>& lightViewProj, std::array<Frustum, 4>& frusta);

  Device* device_ = nullptr;
  wgpu::Device gpu_;
  wgpu::Queue queue_;
  Quality quality_ = Quality::Low;
  uint32_t width_ = 0, height_ = 0;
  SkyState sky_;
  bool iblDirty_ = true;
  RenderStats stats_;

  // Geometry.
  std::vector<std::array<GpuMesh, kLods>> chunks_;
  std::array<std::array<GpuMesh, kPropLods>, PropCount> props_;
  wgpu::Buffer instanceBuffer_;
  uint64_t instanceCapacity_ = 0;
  std::vector<Instance> instanceScratch_;

  // Textures and targets.
  TextureArrays textures_;
  wgpu::Texture splatTex_;
  wgpu::TextureView splatView_;
  wgpu::Texture msaaColor_, msaaDepth_, hdr_, prepassDepth_, aoA_, aoB_, bloom_;
  wgpu::TextureView msaaColorView_, msaaDepthView_, hdrView_, prepassDepthView_, aoAView_, aoBView_, bloomView_;
  std::vector<wgpu::TextureView> bloomMips_;
  uint32_t bloomLevels_ = 0;
  wgpu::Texture shadowTex_;
  wgpu::TextureView shadowArrayView_;
  std::array<wgpu::TextureView, 4> shadowLayerViews_;
  uint32_t shadowSize_ = 0, cascadeCount_ = 0;
  float shadowDistance_ = 0;
  wgpu::Texture envTex_, irradianceTex_, specularTex_, brdfTex_;
  wgpu::TextureView envCubeView_, irradianceCubeView_, specularCubeView_, brdfView_;

  // Samplers.
  wgpu::Sampler linearClamp_, repeat_, shadowCompare_;

  // Uniforms.
  wgpu::Buffer frameBuffer_, materialBuffer_, depthViewBuffer_, envBuffer_, aoBuffer_, bloomBuffer_, postBuffer_;

  // Layouts, pipelines, groups.
  wgpu::BindGroupLayout mainLayout_, depthLayout_, envLayout_, aoLayout_, bloomLayout_, postLayout_;
  wgpu::RenderPipeline mainStatic_, mainInstanced_, sky_pipeline_, prepassStatic_, prepassInstanced_, shadowStatic_, shadowInstanced_;
  wgpu::RenderPipeline envPipeline_, irradiancePipeline_, prefilterPipeline_, brdfPipeline_, ssaoPipeline_, blurPipeline_;
  wgpu::RenderPipeline bloomPrefilter_, bloomDown_, bloomUp_, tonemap_;
  wgpu::BindGroup mainGroup_, depthGroup_, envGroup_, envSampleGroup_, aoGroup_, blurGroupA_, blurGroupB_, postGroup_;
  std::vector<wgpu::BindGroup> bloomGroups_;
  bool brdfReady_ = false;
};

}
