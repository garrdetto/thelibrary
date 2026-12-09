// Deferred HDR renderer: G-buffer -> SSAO -> deferred PBR lighting + CSM -> TAA -> bloom -> AgX.
#pragma once
#include "gpu.h"
#include <glm/glm.hpp>
#include <string>
#include <unordered_map>
#include <vector>

class Terrain;

struct Camera {
    glm::vec3 pos{0, 10, 30};
    float yaw = 0, pitch = -0.2f;   // radians; yaw 0 looks toward -Z
    float fovY = glm::radians(55.f);
    float nearZ = 0.1f;
    glm::vec3 forward() const;
    glm::mat4 view() const;
};

struct ModelLod { uint32_t firstIndex = 0, indexCount = 0; int32_t baseVertex = 0; };
struct Model {
    std::string name;
    wgpu::Buffer vb, ib;
    ModelLod lods[3];
    int lodCount = 0;
    glm::vec3 aabbMin{0}, aabbMax{0};
    wgpu::TextureView albedo, normal, arm;
    wgpu::BindGroup material;
    bool ready = false;
    bool skinned = false;   // qmesh version 2: joints + weights per vertex, drawn through the bone palette
};

struct RenderSettings {
    int shadowRes = 4096;        // per cascade ("4K shadows")
    bool ultraTextures = true;   // 4K terrain scan textures
    float renderScale = 1.0f;    // internal resolution vs canvas (canvas is native pixels: 4K on a 4K display)
    bool ssao = true, taa = true, bloom = true;
};

class Renderer {
public:
    void init(Terrain* t, const RenderSettings& s);
    int model(const std::string& name);    // load on first use, returns id
    // a model built in code (pos3 nrm3 tan4 uv2 per vertex, 12 floats), drawn with white textures and the instance tint
    int meshModel(const std::string& name, const std::vector<float>& verts, const std::vector<uint32_t>& idx);
    glm::vec3 modelAabbMax(int id) const { return id >= 0 && id < (int)models_.size() ? models_[id].aabbMax : glm::vec3(0); }
    const Model& modelInfo(int id) const { return models_[id]; }
    // recolor: 0 none; 1..8 = skin tone palette entry applied through the albedo alpha skin mask;
    // -1 = hair / facial hair: albedo becomes tint.rgb shaded by the texture's own brightness
    // outfit: packed sRGB vest / trim colours for the player body (0 = keep the texture's own); see mesh.wgsl
    void draw(int modelId, const glm::mat4& m, const glm::mat4& prev, glm::vec4 tint = glm::vec4(1), float dirt = 0, float recolor = 0,
              glm::vec2 outfit = glm::vec2(0), glm::ivec2 bones = glm::ivec2(-1), float glow = 0);
    // skinning matrices for this frame's palette; returns the first index (pass it and the previous frame's to draw)
    int bones(const glm::mat4* m, int n);
    void render(Camera& cam, float dt, float time);
    bool assetsReady() const;
    glm::vec3 sunDirection() const { return sunDir_; }
    glm::uvec2 renderSize() const { return {rw_, rh_}; }
    void setRenderScale(float s) { set_.renderScale = s; cw_ = ch_ = 0; }   // targets are rebuilt next frame
    int drawCalls() const { return drawCalls_; }
    // point lights for this frame (mine lamps, headlamp): position + range, colour + intensity. They light only what
    // is under rock (see cover.h), so a lamp in a tunnel never shines through the ground onto the surface above.
    static constexpr int kMaxLights = 24;
    void setWorld(float sun, float fog, glm::vec3 tint) { sunScale_ = sun; fogScale_ = fog; sunTint_ = tint; }
    void setLights(const std::vector<glm::vec4>& posRange, const std::vector<glm::vec4>& colour) { lightPos_ = posRange; lightCol_ = colour; }
    glm::mat4 lastViewProj;          // for picking / UI projection

private:
    struct Instance { int model; glm::mat4 m, prev; glm::vec4 tint; float dirt, recolor; glm::vec2 outfit; glm::ivec2 bones; float glow = 0; };
    void createTargets(uint32_t w, uint32_t h);
    void createPipelines();
    void loadSky();
    void loadTerrainTextures();
    void rebuildTerrainBg();
    void uploadImprints();
    void uploadCover();
    void updateShadows(const Camera& cam, const glm::mat4& view, float aspect);

    Terrain* terrain_ = nullptr;
    RenderSettings set_;
    uint32_t rw_ = 0, rh_ = 0, cw_ = 0, ch_ = 0;
    bool offscreen_ = false, readbackPending_ = false;
    wgpu::Texture offTex_;
    wgpu::Buffer readBuf_;
    uint32_t readBpr_ = 0, readW_ = 0, readH_ = 0;
    wgpu::Surface surface_;
    wgpu::TextureFormat swapFmt_ = wgpu::TextureFormat::BGRA8Unorm;

    // targets
    wgpu::Texture gAlbedo_, gNormal_, gMaterial_, gVelocity_, depth_, hdr_, hist_[2], ao_[2], bloom_, shadow_;
    wgpu::TextureView vAlbedo_, vNormal_, vMaterial_, vVelocity_, vDepth_, vHdr_, vHist_[2], vAo_[2], vShadowArr_;
    std::vector<wgpu::TextureView> vBloomMip_, vShadowLayer_;
    int histIdx_ = 0;
    uint32_t bloomMips_ = 0;

    // layouts & pipelines
    wgpu::BindGroupLayout frameBgl_, shadowCamBgl_, terrainMatBgl_, meshMatBgl_, objBgl_, emptyBgl_,
        ssaoBgl_, lightBgl_, taaBgl_, bloomBgl_, toneBgl_;
    wgpu::RenderPipeline pTerrain_, pMesh_, pTerrainShadow_, pMeshShadow_, pSsao_, pSsaoBlur_, pLight_, pTaa_,
        pBloomDown_, pBloomUp_, pTone_, pMeshSkin_, pMeshShadowSkin_;
    wgpu::Buffer frameBuf_, shadowCamBuf_, objBuf_, bloomParams_, boneBuf_;
    std::vector<glm::mat4> bones_;
    wgpu::BindGroup frameBg_, shadowCamBg_, emptyBg_, terrainMatBg_, objBg_;
    wgpu::BindGroup ssaoBg_, ssaoBlurBg_, lightBg_, taaBg_[2], toneBg_[2];
    std::vector<wgpu::BindGroup> bloomDownBg_, bloomUpBg_;
    wgpu::Sampler sLinearClamp_, sAniso_, sShadow_, sPoint_;

    // assets
    wgpu::Texture sky_;
    wgpu::TextureView vSky_;
    wgpu::TextureView terrainTex_[3];
    wgpu::Texture imprintTex_;
    wgpu::TextureView vImprint_;
    wgpu::Texture coverTex_;
    wgpu::TextureView vCover_;
    std::vector<glm::vec4> lightPos_, lightCol_;
    float sunScale_ = 1.f, fogScale_ = 1.f;
    glm::vec3 sunTint_{1.f};
    int terrainTexLoaded_ = 0;
    bool skyReady_ = false;
    std::vector<Model> models_;
    std::unordered_map<std::string, int> modelIds_;
    std::vector<Instance> instances_;

    // lighting state
    glm::vec3 sunDir_{0.4f, 0.7f, 0.3f};
    glm::vec3 sunColor_{1.f};
    float sunE_ = 10.f;
    glm::vec4 sh_[9]{};
    glm::mat4 shadowVP_[4];
    float splits_[4] = {14.f, 40.f, 110.f, 320.f};
    glm::mat4 prevVP_{1.f};
    uint32_t frame_ = 0;
    int drawCalls_ = 0;
    float exposure_ = 1.f;
};
