#pragma once

#include <array>
#include <cstdint>
#include <vector>

#include <glm/glm.hpp>
#include <webgpu/webgpu_cpp.h>

#include "render/Mesh.h"
#include "render/SkyIbl.h"

namespace hb {

class Device;
class Scene;

enum class Quality : uint32_t { Low = 0, High = 1, Ultra = 2 };

struct RenderStats {
  uint32_t draws = 0;
  uint32_t triangles = 0;
};

class Renderer {
public:
  static constexpr uint32_t kMaxCascades = 4;

  bool create(const Device& device, const Scene& scene);
  void setQuality(const Device& device, Quality quality);
  void setExposure(float ev) { exposureEv_ = ev; }
  void markLightingDirty() { lightingDirty_ = true; }
  RenderStats render(const Device& device, const Scene& scene, const wgpu::TextureView& target);
  RenderStats renderOffscreen(const Device& device, const Scene& scene, const wgpu::TextureView& target, uint32_t width, uint32_t height);
  Quality quality() const { return quality_; }

private:
  struct FrameUniforms {
    glm::mat4 viewProj;
    glm::mat4 invViewProj;
    glm::mat4 view;
    glm::vec4 cameraPos;
    glm::vec4 sunDir;
    glm::vec4 sunColor;
    glm::vec4 cascadeSplits;
    glm::vec4 cascadeTexel;
    glm::mat4 cascadeViewProj[kMaxCascades];
    glm::vec4 shadowParams;
    glm::vec4 viewport;
    glm::vec4 lighting;
  };

  struct InstanceData {
    glm::mat4 model;
    glm::uvec4 material;
  };

  struct DrawRange {
    uint32_t mesh;
    uint32_t first;
    uint32_t count;
  };

  struct Targets {
    wgpu::Texture hdr;
    wgpu::Texture depth;
    wgpu::Texture ldr;
    wgpu::TextureView hdrView;
    wgpu::TextureView depthView;
    wgpu::TextureView ldrView;
    wgpu::BindGroup skyGroup;
    wgpu::BindGroup tonemapGroup;
    wgpu::BindGroup fxaaGroup;
    uint32_t width = 0;
    uint32_t height = 0;
    bool groupsDirty = true;
  };

  RenderStats renderTo(const Device& device, const Scene& scene, const wgpu::TextureView& target, Targets& targets, uint32_t width, uint32_t height);
  void createPipelines(const Device& device);
  void createShadowMap(const wgpu::Device& device);
  void ensureTargets(const wgpu::Device& device, Targets& targets, uint32_t width, uint32_t height);
  void uploadMaterials(const wgpu::Device& device, const Scene& scene);
  void buildInstances(const wgpu::Device& device, const Scene& scene);
  void syncDynamicMeshes(const wgpu::Device& device, const Scene& scene);
  void fitCascades(const Scene& scene, float aspect, FrameUniforms& frame);
  wgpu::Buffer ensureStorage(const wgpu::Device& device, wgpu::Buffer& buffer, uint64_t& capacity, uint64_t bytes, const char* label);

  std::vector<GpuMesh> meshes_;
  std::vector<uint64_t> dynamicVersions_;
  SkyIbl ibl_;

  wgpu::BindGroupLayout sceneLayout_;
  wgpu::BindGroupLayout lightingLayout_;
  wgpu::BindGroupLayout shadowLayout_;
  wgpu::BindGroupLayout postLayout_;
  wgpu::RenderPipeline pbrPipeline_;
  wgpu::RenderPipeline skyPipeline_;
  wgpu::RenderPipeline shadowPipeline_;
  wgpu::RenderPipeline tonemapPipeline_;
  wgpu::RenderPipeline fxaaPipeline_;

  wgpu::Buffer frameBuffer_;
  wgpu::Buffer cascadeBuffer_;
  wgpu::Buffer materialBuffer_;
  wgpu::Buffer instanceBuffer_;
  wgpu::Buffer shadowInstanceBuffer_;
  uint64_t instanceCapacity_ = 0;
  uint64_t shadowInstanceCapacity_ = 0;
  uint32_t materialCount_ = 0;

  wgpu::Sampler linearClamp_;
  wgpu::Sampler shadowSampler_;
  wgpu::Texture shadowMap_;
  wgpu::TextureView shadowArrayView_;
  std::array<wgpu::TextureView, kMaxCascades> shadowLayerViews_;

  Targets main_;
  Targets offscreen_;

  wgpu::BindGroup sceneGroup_;
  wgpu::BindGroup shadowGroup_;
  wgpu::BindGroup lightingGroup_;
  bool groupsDirty_ = true;

  std::vector<DrawRange> drawRanges_;
  std::vector<DrawRange> shadowRanges_;

  wgpu::TextureFormat surfaceFormat_ = wgpu::TextureFormat::Undefined;
  Quality quality_ = Quality::High;
  uint32_t shadowSize_ = 2048;
  uint32_t cascadeCount_ = 4;
  float shadowDistance_ = 80.0f;
  float exposureEv_ = 0.0f;
  bool lightingDirty_ = true;
  glm::vec3 lastSunDirection_{0.0f};
};

}
