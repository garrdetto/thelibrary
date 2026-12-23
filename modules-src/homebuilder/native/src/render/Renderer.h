#pragma once

#include <array>
#include <cstdint>
#include <vector>

#include <glm/glm.hpp>
#include <webgpu/webgpu_cpp.h>

#include "render/IndoorLight.h"
#include "render/Mesh.h"
#include "render/SkyIbl.h"
#include "render/TextureSets.h"

namespace hb {

class Device;
class Scene;

enum class Quality : uint32_t { Low = 0, High = 1, Ultra = 2 };

struct RenderStats {
  uint32_t draws = 0;
  uint32_t triangles = 0;
};

/** A photographed sky: the panorama's measured sun and ground, already scaled to the engine's light level. */
struct SkyDefinition {
  glm::vec3 sunDirection{0.0f, 1.0f, 0.0f};
  glm::vec3 sunIrradiance{0.0f};
  glm::vec3 groundRadiance{0.05f};
  /** Light on open level ground from the sky without its sun. */
  float skyIrradiance = 1.0f;
  glm::vec3 logLo{0.0f};
  glm::vec3 logHi{1.0f};
  float lowElevationDegrees = -10.0f;
};

class Renderer {
public:
  static constexpr uint32_t kMaxCascades = 4;
  static constexpr uint32_t kMaxLamps = 24;
  static constexpr uint32_t kMaxGrassTiles = 1024;

  bool create(const Device& device, const Scene& scene);
  void setQuality(const Device& device, Quality quality);
  void setExposure(float ev) { exposureEv_ = ev; }
  void setTime(float seconds) { timeSeconds_ = seconds; }
  void markLightingDirty() { lightingDirty_ = true; }
  /** Starts the frame history over, for a camera cut. */
  void resetHistory() { main_.historyValid = false; }
  RenderStats render(const Device& device, const Scene& scene, const wgpu::TextureView& target);
  /** Renders a still: several jittered frames averaged, so edges and fine texture resolve cleanly. */
  RenderStats renderOffscreen(const Device& device, const Scene& scene, const wgpu::TextureView& target, uint32_t width, uint32_t height,
    uint32_t samples);
  Quality quality() const { return quality_; }

  TextureSets& textures() { return textures_; }
  /** Uses a photographed sky; its panorama arrives separately through setSkyPanorama. */
  void defineSky(const SkyDefinition& sky);
  bool setSkyPanorama(const Device& device, int bitmap, uint32_t width, uint32_t height);
  void clearSky();
  bool hasSky() const { return skyActive_; }
  const SkyDefinition& sky() const { return skyDefinition_; }
  /** Word `word` of the texture sets the visible scene uses and that are not on the GPU yet, one bit per set index. */
  uint32_t wantedTextures(uint32_t word) const;
  /** Word `word` of the catalog models the document uses whose meshes are not on the GPU yet, one bit per model. */
  uint32_t wantedModels(const Scene& scene, uint32_t word) const;
  /** Takes a model's mesh file (see scripts/homebuilder/models.mjs). False when it does not match the catalog. */
  bool uploadModel(const Device& device, uint32_t model, const uint8_t* bytes, size_t size);
  bool modelLoaded(uint32_t model) const { return model < modelLoaded_.size() && modelLoaded_[model]; }

private:
  struct LampUniform {
    glm::vec4 position;
    glm::vec4 colour;
  };

  struct FrameUniforms {
    glm::mat4 viewProj;
    glm::mat4 invViewProj;
    glm::mat4 view;
    glm::mat4 prevViewProj;
    glm::vec4 cameraPos;
    glm::vec4 sunDir;
    glm::vec4 sunColor;
    glm::vec4 cascadeSplits;
    glm::vec4 cascadeTexel;
    glm::mat4 cascadeViewProj[kMaxCascades];
    glm::vec4 shadowParams;
    glm::vec4 viewport;
    glm::vec4 lighting;
    glm::vec4 jitter;
    glm::vec4 projection;
    glm::vec4 lot;
    glm::vec4 grass;
    glm::vec4 lawn;
    glm::vec4 terrain;
    glm::vec4 dig;
    glm::vec4 mow;
    glm::vec4 overlay;
    SkyParams sky;
    IndoorLight::Uniforms indoor;
    glm::vec4 lampState;
    LampUniform lamps[kMaxLamps];
  };

  struct InstanceData {
    glm::mat4 model;
    glm::uvec4 material;
  };

  struct DrawRange {
    uint32_t mesh;
    int set;
    uint32_t first;
    uint32_t count;
    bool model = false;
  };

  /** How one pass draws its ranges: the pipeline for architecture and blocks, the one for model parts, and where each binds texture sets. */
  struct PassPipelines {
    wgpu::RenderPipeline normal;
    wgpu::RenderPipeline model;
    int normalSetGroup = -1;
    int modelSetGroup = -1;
    bool skipGround = false;
    bool count = false;
  };

  struct Targets {
    wgpu::Texture hdr;
    wgpu::Texture depth;
    wgpu::Texture normal;
    wgpu::Texture ao;
    std::array<wgpu::Texture, 2> history;
    wgpu::TextureView hdrView;
    wgpu::TextureView depthView;
    wgpu::TextureView normalView;
    wgpu::TextureView aoView;
    std::array<wgpu::TextureView, 2> historyView;
    wgpu::Buffer taaBuffer;
    wgpu::BindGroup lightingGroup;
    wgpu::BindGroup gtaoGroup;
    std::array<wgpu::BindGroup, 2> taaGroups;
    std::array<wgpu::BindGroup, 2> tonemapGroups;
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t historyIndex = 0;
    uint32_t frameIndex = 0;
    bool historyValid = false;
    bool groupsDirty = true;
    glm::mat4 prevViewProj{1.0f};
  };

  enum class HistoryMode { Blend, Reset, Accumulate };

  RenderStats renderTo(const Device& device, const Scene& scene, const wgpu::TextureView& target, Targets& targets, uint32_t width, uint32_t height,
    HistoryMode mode, float weight, glm::vec2 jitter);
  void createPipelines(const Device& device);
  void createShadowMap(const wgpu::Device& device);
  void ensureTargets(const wgpu::Device& device, Targets& targets, uint32_t width, uint32_t height);
  void packMaterials(const wgpu::Device& device, const Scene& scene);
  void buildInstances(const wgpu::Device& device, const Scene& scene);
  void buildGrassTiles(const wgpu::Device& device, const Scene& scene, const glm::mat4& viewProj);
  void syncDynamicMeshes(const wgpu::Device& device, const Scene& scene);
  void fitCascades(const Scene& scene, float aspect, FrameUniforms& frame);
  SkyParams skyParams(float sunAzimuth) const;
  glm::vec3 sunDirection(const Scene& scene) const;
  wgpu::Buffer ensureStorage(const wgpu::Device& device, wgpu::Buffer& buffer, uint64_t& capacity, uint64_t bytes, const char* label);
  const wgpu::TextureView& panoramaView() const;
  const GpuMesh* meshFor(uint32_t id) const;

  std::vector<GpuMesh> meshes_;
  std::vector<GpuMesh> modelMeshes_;
  std::vector<uint8_t> modelLoaded_;
  std::array<GpuMesh, 3> personMeshes_;
  uint64_t personVersion_ = 0;
  void syncPerson(const wgpu::Device& device, const Scene& scene);
  std::vector<uint64_t> dynamicVersions_;
  SkyIbl ibl_;
  IndoorLight indoor_;
  /** How far eyes have opened to the dark of a room (1 outdoors), and when they last moved. */
  float adapted_ = 1.0f;
  float adaptedAt_ = 0.0f;
  light::Daylight daylight(const Scene& scene) const;
  TextureSets textures_;

  wgpu::BindGroupLayout sceneLayout_;
  wgpu::BindGroupLayout lightingLayout_;
  wgpu::BindGroupLayout shadowLayout_;
  wgpu::BindGroupLayout skyLayout_;
  wgpu::BindGroupLayout gtaoLayout_;
  wgpu::BindGroupLayout taaLayout_;
  wgpu::BindGroupLayout tonemapLayout_;
  wgpu::BindGroupLayout grassLayout_;
  wgpu::RenderPipeline prepassPipeline_;
  wgpu::RenderPipeline pbrPipeline_;
  wgpu::RenderPipeline ghostPipeline_;
  wgpu::RenderPipeline ghostModelPipeline_;
  wgpu::RenderPipeline skyPipeline_;
  wgpu::RenderPipeline shadowPipeline_;
  wgpu::RenderPipeline maskPipeline_;
  wgpu::RenderPipeline gtaoPipeline_;
  wgpu::RenderPipeline taaPipeline_;
  wgpu::RenderPipeline tonemapPipeline_;
  wgpu::RenderPipeline grassPipeline_;
  wgpu::RenderPipeline prepassModelPipeline_;
  wgpu::RenderPipeline pbrModelPipeline_;
  wgpu::RenderPipeline shadowModelPipeline_;
  // Water in two blended draws: what lies under it is dimmed by the light it lets through, then its reflection and glow are added.
  wgpu::RenderPipeline waterTransmitPipeline_;
  wgpu::RenderPipeline waterSurfacePipeline_;
  wgpu::RenderPipeline glassPipeline_;
  wgpu::BindGroupLayout emptyLayout_;
  wgpu::BindGroup emptyGroup_;

  wgpu::Buffer frameBuffer_;
  wgpu::Buffer cascadeBuffer_;
  wgpu::Buffer materialBuffer_;
  wgpu::Buffer instanceBuffer_;
  wgpu::Buffer shadowInstanceBuffer_;
  wgpu::Buffer grassTileBuffer_;
  uint64_t instanceCapacity_ = 0;
  uint64_t shadowInstanceCapacity_ = 0;
  uint32_t materialCount_ = 0;
  uint64_t packedTextureVersion_ = 0;
  std::vector<int> materialSets_;
  /** Texture sets the last frame's visible materials use, one bit per set. */
  std::array<uint32_t, TextureSets::kMaxSets / 32> usedSets_{};

  wgpu::Sampler linearClamp_;
  wgpu::Sampler shadowSampler_;
  wgpu::Texture shadowMap_;
  wgpu::TextureView shadowArrayView_;
  std::array<wgpu::TextureView, kMaxCascades> shadowLayerViews_;

  uint64_t groundVersion_ = 0;
  uint64_t digVersion_ = 0;
  wgpu::Texture heightMap_;
  wgpu::TextureView heightMapView_;
  glm::vec4 heightMapRect_{0.0f, 0.0f, 1.0f, 0.0f};
  wgpu::Texture digMap_;
  wgpu::TextureView digMapView_;
  glm::vec4 digRect_{0.0f, 0.0f, 1.0f, 1.0f};
  void syncGround(const wgpu::Device& device, const Scene& scene);

  wgpu::Texture grassMask_;
  wgpu::TextureView grassMaskView_;
  glm::vec4 grassMaskRect_{0.0f};

  wgpu::Texture panorama_;
  wgpu::TextureView panoramaView_;
  uint32_t panoramaWidth_ = 0;
  SkyDefinition skyDefinition_;
  bool skyDefined_ = false;
  bool skyActive_ = false;

  Targets main_;
  Targets offscreen_;

  wgpu::BindGroup sceneGroup_;
  wgpu::BindGroup shadowGroup_;
  wgpu::BindGroup maskGroup_;
  wgpu::BindGroup skyGroup_;
  wgpu::BindGroup grassGroup_;
  bool groupsDirty_ = true;

  std::vector<DrawRange> drawRanges_;
  std::vector<DrawRange> shadowRanges_;
  // Pool water: drawn after the opaque scene, out of the depth, shadow and grass passes.
  std::vector<DrawRange> waterRanges_;
  std::vector<DrawRange> ghostRanges_;
  /** Clear panes: see-through, so out of the depth and shadow passes too. */
  std::vector<DrawRange> glassRanges_;
  uint32_t grassTileCount_ = 0;

  wgpu::TextureFormat surfaceFormat_ = wgpu::TextureFormat::Undefined;
  Quality quality_ = Quality::High;
  uint32_t shadowSize_ = 2048;
  uint32_t cascadeCount_ = 4;
  float shadowDistance_ = 80.0f;
  float parallaxSteps_ = 16.0f;
  float aoSlices_ = 3.0f;
  uint32_t grassBlades_ = 1400;
  float grassRadius_ = 20.0f;
  float exposureEv_ = 0.0f;
  float timeSeconds_ = 0.0f;
  bool lightingDirty_ = true;
  glm::vec3 lastSunDirection_{0.0f};
};

}
